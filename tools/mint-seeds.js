#!/usr/bin/env node
"use strict";

var fs = require("fs");
var path = require("path");

var SVC_DIR = path.join(
  __dirname,
  "..",
  "webos",
  "services",
  "com.webosflux.xuptertv.fidelity.service"
);

function arg(name, fallback) {
  var i = process.argv.indexOf("--" + name);
  if (i === -1 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}

var COUNT = Math.max(1, parseInt(arg("count", "30"), 10) || 30);
var MAX = Math.max(1, parseInt(arg("max", "200"), 10) || 200);
var TTL_HOURS = Math.max(1, parseFloat(arg("ttl-hours", "12")) || 12);
var POOL_FILE = path.resolve(arg("pool", path.join(__dirname, "..", "dist", "seeds", "seeds.json")));
var OUT_FILE = path.resolve(arg("out", POOL_FILE));

/* Presupuesto total del lote. El job de GitHub Actions tiene un límite duro
   (20 min) y con 45 semillas x 35 s de timeout el runner moría antes de
   publicar, tirando a la basura todo lo acuñado. Con presupuesto propio el
   script cierra a tiempo y escribe el pool parcial. */
var BUDGET_MS = Math.max(60000, parseInt(arg("budget-ms", "720000"), 10) || 720000);
var STARTED_AT = Date.now();
var batchClosed = false;

/* magis.js guarda su pool en /tmp; en un proceso nuevo queremos empezar limpio
   para no confundir semillas viejas con la activación real que vamos a probar. */
["/tmp/xuper-seeds.json", "/tmp/xuper-seeds-dead.json"].forEach(function (f) {
  try {
    fs.unlinkSync(f);
  } catch (e) {}
});

var magis = require(path.join(SVC_DIR, "magis.js"));
var upstream = require(path.join(SVC_DIR, "upstream.js"));
var https = require("https");
var http = require("http");
var net = require("net");

var backupProxies = [];

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function log(msg) {
  console.log("[mint] " + msg);
}

/* Cuantas veces se buscan proxies nuevos en un mismo lote. */
var MAX_SEARCHES = 5;
var CANDIDATES = 300;
var searches = 0;
var tried = {};
var route = { proxied: false, made: 0, fails: 0 };

function pickCandidates(list) {
  var out = [];
  for (var n = 0; n < list.length && out.length < CANDIDATES; n++)
    if (!tried[list[n]]) {
      tried[list[n]] = true;
      out.push(list[n]);
    }
  return out;
}

/* Que hacer tras un intento fallido. Antes, sin proxies de respaldo, se seguia
   insistiendo 35 s por intento con uno muerto hasta agotar el presupuesto. */
function afterFailure(state, message) {
  var blocked = /portal100024|zona bloqueada|aaa10002[78]/i.test(message);
  if (!state.proxied) return blocked ? "stop" : "next";
  if (!blocked && state.made > 0 && state.fails < 2) return "retry";
  if (state.spare > 0) return "swap";
  return state.searches < MAX_SEARCHES ? "search" : "stop";
}

function useProxy(proxy) {
  upstream.configure("http://" + proxy);
  route = { proxied: true, made: 0, fails: 0 };
  resetSession();
}

function resetSession() {
  var s = magis.session;
  s.ready = false;
  s.userId = "";
  s.userToken = "";
  s.snToken = "";
  s.seed = null;
  s.usesSeed = false;
  s.at = 0;
  s.lastError = "";
}

function fetchUrl(u, timeoutMs, cb) {
  var mod = u.indexOf("https:") === 0 ? https : http;
  var req = mod.get(u, { timeout: timeoutMs || 7000 }, function (res) {
    var d = "";
    res.on("data", function (c) { d += c; });
    res.on("end", function () { cb(null, d); });
  });
  req.on("error", cb);
  req.on("timeout", function () {
    try { req.abort(); } catch (e) {}
    cb(new Error("timeout"));
  });
}

function fetchLatamProxies(cb) {
  var urls = [
    "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt",
    "https://raw.githubusercontent.com/TheSpeedX/SOCKS-List/master/http.txt",
    "https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt",
    "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=7000&country=CO,MX,PE,EC,AR,CL,BR,BO,UY,PY,PA,CR,GT,DO&ssl=yes",
    "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=7000&country=CO,MX,PE,EC,AR,CL,BR,BO,UY,PY,PA,CR,GT,DO&ssl=all",
    "https://proxylist.geonode.com/api/proxy-list?country=CO&protocols=http%2Chttps&limit=30&sort_by=lastChecked&sort_type=desc",
    "https://proxylist.geonode.com/api/proxy-list?country=MX&protocols=http%2Chttps&limit=30&sort_by=lastChecked&sort_type=desc",
    "https://proxylist.geonode.com/api/proxy-list?country=PE&protocols=http%2Chttps&limit=25&sort_by=lastChecked&sort_type=desc",
    "https://proxylist.geonode.com/api/proxy-list?country=AR&protocols=http%2Chttps&limit=25&sort_by=lastChecked&sort_type=desc",
    "https://proxylist.geonode.com/api/proxy-list?country=CL&protocols=http%2Chttps&limit=25&sort_by=lastChecked&sort_type=desc",
    "https://proxylist.geonode.com/api/proxy-list?country=EC&protocols=http%2Chttps&limit=25&sort_by=lastChecked&sort_type=desc"
  ];
  var results = [];
  var pending = urls.length;

  urls.forEach(function (u) {
    fetchUrl(u, 7000, function (err, d) {
      if (!err && d) {
        if (d.trim().indexOf("{") === 0) {
          try {
            var j = JSON.parse(d);
            if (j && Array.isArray(j.data)) {
              j.data.forEach(function (x) {
                if (x && x.ip && x.port) results.push(x.ip + ":" + x.port);
              });
            }
          } catch (e) {}
        } else {
          var lines = d.split(/\r?\n/);
          lines.forEach(function (l) {
            var s = l.trim();
            if (s && /^[\d\.]+\:\d+$/.test(s)) results.push(s);
          });
        }
      }
      if (--pending === 0) {
        var seen = {};
        var unique = [];
        results.forEach(function (p) {
          if (!seen[p]) {
            seen[p] = true;
            unique.push(p);
          }
        });
        cb(null, unique);
      }
    });
  });
}

function testConnect(proxyStr, targetHost, targetPort, timeoutMs, cb) {
  var parts = proxyStr.split(":");
  var host = parts[0];
  var port = parseInt(parts[1], 10);
  if (!host || !port) return cb(new Error("invalid"));
  var done = false;
  var socket;
  function finish(err, ok) {
    if (done) return;
    done = true;
    if (socket) {
      try { socket.destroy(); } catch (e) {}
    }
    cb(err, ok);
  }
  var timer = setTimeout(function () {
    finish(new Error("timeout"));
  }, timeoutMs);

  try {
    socket = net.connect(port, host, function () {
      socket.write("CONNECT " + targetHost + ":" + targetPort + " HTTP/1.1\r\nHost: " + targetHost + ":" + targetPort + "\r\n\r\n");
    });
    socket.setTimeout(timeoutMs, function () {
      finish(new Error("timeout"));
    });
    socket.on("error", finish);
    socket.on("data", function (chunk) {
      var s = chunk.toString();
      if (/HTTP\/1\.[01]\s+200/i.test(s)) {
        clearTimeout(timer);
        finish(null, true);
      } else {
        finish(new Error("status " + s.slice(0, 20)));
      }
    });
  } catch (e) {
    finish(e);
  }
}

function probeProxy(proxy, cb) {
  upstream.configure("http://" + proxy);
  resetSession();
  var done = false;
  var timer = setTimeout(function () {
    if (done) return;
    done = true;
    cb(new Error("timeout"));
  }, 4000);

  magis.ensureSession(function (err) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (err) return cb(err);
    if (magis.session.usesSeed || !magis.session.userId) return cb(new Error("bloqueado"));
    cb(null, proxy);
  });
}

function ensureWorkingRoute(cb) {
  var forcedProxy = arg("proxy", "");
  if (forcedProxy) {
    log("usando proxy forzado por argumento: " + forcedProxy);
    upstream.configure(forcedProxy);
    return cb(null);
  }

  log("verificando conectividad directa con el portal...");
  resetSession();
  magis.ensureSession(function (err) {
    if (!err && !magis.session.usesSeed && magis.session.userId) {
      log("conexión directa funcional (zona no bloqueada)");
      return cb(null);
    }
    if (err && err.portalCode === "portal200001") {
      log("rechazo de versión del portal (portal200001): " + (err.message || "versión no aceptada"));
      return cb(err);
    }
    log("conexión directa bloqueada por región (portal100024); buscando proxy regional LatAm para GitHub Actions...");
    findProxy(cb);
  });
}

/* Si un grupo no da ninguno util se prueba con el siguiente, dentro del
   presupuesto del lote. */
function findProxy(cb) {
  searchProxies(function (err) {
    if (!err) return cb(null);
    log("búsqueda " + searches + "/" + MAX_SEARCHES + " sin resultado: " + (err.message || err));
    if (searches >= MAX_SEARCHES || Date.now() - STARTED_AT > BUDGET_MS) return cb(err);
    findProxy(cb);
  });
}

function searchProxies(cb) {
  searches++;
  fetchLatamProxies(function (err2, list) {
    if (!list || !list.length) {
      log("no se obtuvieron proxies de las listas");
      return cb(new Error("sin proxies disponibles"));
    }
    log("reunidos " + list.length + " proxies candidatos de LatAm. Filtrando TCP CONNECT en paralelo...");

    var candidates = pickCandidates(list);
    if (!candidates.length) return cb(new Error("sin proxies nuevos por probar"));
    var live = [];
    var tested = 0;
    candidates.forEach(function (p) {
      testConnect(p, "cloudflare.com", 443, 3500, function (err3, ok) {
        if (!err3 && ok) {
          live.push(p);
        }
        if (++tested === candidates.length) {
          log("proxies con túnel CONNECT activo: " + live.length);
          if (!live.length) {
            return cb(new Error("ningún proxy respondió al túnel CONNECT"));
          }
          var idx = 0;
          function tryNextLive() {
            if (Date.now() - STARTED_AT > BUDGET_MS) return cb(new Error("presupuesto agotado buscando proxy"));
            if (idx >= live.length) {
              return cb(new Error("ningún proxy activo logró activar sesión en Magis"));
            }
            var cand = live[idx++];
            probeProxy(cand, function (err4, ok) {
              if (!err4 && ok) {
                log("proxy LatAm activo y desbloqueado: " + ok);
                route = { proxied: true, made: 0, fails: 0 };
                backupProxies = live.slice(idx);
                if (backupProxies.length > 0) {
                  log("proxies de respaldo listos ante fallas: " + backupProxies.length);
                }
                return cb(null);
              }
              tryNextLive();
            });
          }
          tryNextLive();
        }
      });
    });
  });
}

/* Una semilla nueva: activación anónima real + catálogo real.
   Si el portal contesta portal100024 (zona bloqueada) o aaa100028 (sesión
   muerta), esta IP no sirve para acuñar y hay que abortar el lote. */
function mintOne(cb) {
  resetSession();
  var finished = false;
  var timer = setTimeout(function () {
    if (finished) return;
    finished = true;
    cb(new Error("timeout acuñando la semilla"));
  }, 35000);

  function finish(err, seed) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    cb(err, seed);
  }

  magis.ensureSession(function (err) {
    if (err) return finish(err);
    var s = magis.session;
    if (s.usesSeed) return finish(new Error("el portal devolvió una semilla en vez de activar (zona bloqueada)"));
    if (!s.userId || !s.userToken) return finish(new Error("activación incompleta"));
    magis.call("v3/searchByName", { value: "a", type: "0", pageSize: 5 }, { urgent: true }, function (err2, res) {
      if (err2) return finish(err2);
      var list =
        (res && res.searchItemList) ||
        (res && res.contents) ||
        (res && res.items) ||
        res;
      var n = (list && list.length) || 0;
      if (n < 1) return finish(new Error("la búsqueda de catálogo vino vacía: sesión sin acceso"));
      finish(null, {
        sn: String(s.sn || "").toLowerCase(),
        userId: String(s.userId),
        userToken: String(s.userToken),
        mintedAt: nowSec(),
        exp: nowSec() + Math.round(TTL_HOURS * 3600),
        items: n,
      });
    });
  });
}

function readPool() {
  try {
    var raw = JSON.parse(fs.readFileSync(POOL_FILE, "utf8"));
    var list = raw && raw.seeds ? raw.seeds : raw;
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function usable(entry, at) {
  if (!entry || !entry.userId || !entry.userToken || !entry.sn) return false;
  if (typeof entry.exp === "number" && entry.exp > 0 && entry.exp - at < 600) return false;
  return true;
}

function merge(oldList, fresh) {
  var at = nowSec();
  var bySn = {};
  var order = [];

  function add(e) {
    if (!usable(e, at)) return;
    var sn = String(e.sn).toLowerCase();
    if (!bySn[sn]) {
      order.push(sn);
      bySn[sn] = {
        sn: sn,
        userId: String(e.userId),
        userToken: String(e.userToken),
        mintedAt: e.mintedAt || at,
        exp: e.exp || at + Math.round(TTL_HOURS * 3600),
      };
    } else if (String(e.userToken) === bySn[sn].userToken) {
      /* Es la misma sesión acuñada otra vez: el portal no le da más vida. */
      bySn[sn].mintedAt = Math.min(bySn[sn].mintedAt, e.mintedAt || at);
      bySn[sn].exp = Math.min(bySn[sn].exp, e.exp || bySn[sn].exp);
    } else if ((e.mintedAt || 0) >= (bySn[sn].mintedAt || 0)) {
      bySn[sn] = {
        sn: sn,
        userId: String(e.userId),
        userToken: String(e.userToken),
        mintedAt: e.mintedAt || at,
        exp: e.exp || at + Math.round(TTL_HOURS * 3600),
      };
    }
  }

  fresh.forEach(add);
  oldList.forEach(add);

  var list = order.map(function (sn) {
    return bySn[sn];
  });
  /* Más nuevas primero; si sobran, se quedan las de vida más larga. */
  list.sort(function (a, b) {
    return (b.exp || 0) - (a.exp || 0) || (b.mintedAt || 0) - (a.mintedAt || 0);
  });
  return list.slice(0, MAX);
}

function writePool(seeds) {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify({ at: Date.now(), seeds: seeds }, null, 1) + "\n");
  log("pool escrito en " + OUT_FILE + " (" + seeds.length + " semillas)");
}


var fresh = [];
var i = 0;

function next() {
  if (batchClosed) return;
  if (i >= COUNT) return done();
  if (Date.now() - STARTED_AT > BUDGET_MS) {
    log("presupuesto de " + Math.round(BUDGET_MS / 60000) + " min agotado; publicando lo acuñado (" + fresh.length + ")");
    return done();
  }
  i++;
  var t0 = Date.now();
  mintOne(function (err, seed) {
    if (batchClosed) return;
    if (err) {
      log("intento " + i + "/" + COUNT + " FALLÓ: " + (err.message || err));
      route.fails++;
      var step = afterFailure(
        { proxied: route.proxied, made: route.made, fails: route.fails, spare: backupProxies.length, searches: searches },
        String(err.message || err)
      );
      if (step === "stop") return done(true);
      if (step !== "next") i--;
      if (step === "swap") {
        useProxy(backupProxies.shift());
        log("proxy actual falló; cambio a uno de respaldo (" + backupProxies.length + " restantes)");
      }
      if (step === "search") {
        log("sin proxies de respaldo; se buscan otros");
        return findProxy(function (err2) {
          if (batchClosed) return;
          if (err2) return done(true);
          next();
        });
      }
    } else {
      route.made++;
      route.fails = 0;
      fresh.push(seed);
      log("intento " + i + "/" + COUNT + " ok: sn=" + seed.sn.slice(0, 12) + " items=" + seed.items + " (" + (Date.now() - t0) + " ms)");
    }
    setTimeout(next, 700);
  });
}

var SOFT_FAIL = process.argv.indexOf("--soft-fail") !== -1;

function done(aborted) {
  if (batchClosed) return;
  batchClosed = true;
  if (!fresh.length) {
    log(aborted ? "ABORTADO: esta IP está bloqueada por el portal; no se acuñó ninguna semilla." : "sin semillas nuevas; el pool queda como estaba.");
    /* Si se pasa --soft-fail (usado en CI / GitHub Actions), un bloqueo de IP
       no rompe el pipeline: se conserva el pool anterior intacto y se sale con 0. */
    process.exitCode = SOFT_FAIL ? 0 : (aborted ? 2 : 1);
    return;
  }
  var seeds = merge(readPool(), fresh);
  writePool(seeds);
  log("nuevas: " + fresh.length + " / pool final: " + seeds.length);
  process.exitCode = 0;
}

module.exports = {
  merge: merge,
  afterFailure: afterFailure,
  pickCandidates: pickCandidates,
  MAX_SEARCHES: MAX_SEARCHES,
};

function main() {
  log("servicio: " + SVC_DIR);
  log("acuñando " + COUNT + " semillas (vida declarada " + TTL_HOURS + " h, presupuesto " + Math.round(BUDGET_MS / 60000) + " min)");

  /* Si el runner corta el proceso (timeout del step, cancelación del job),
     publicamos igual lo que se haya acuñado antes de morir. writePool es
     síncrono, así que alcanza a terminar. */
  ["SIGTERM", "SIGINT"].forEach(function (sig) {
    process.on(sig, function () {
      log("señal " + sig + " recibida; publicando pool parcial");
      try {
        done();
      } catch (e) {}
      process.exit(process.exitCode || 0);
    });
  });

  ensureWorkingRoute(function (err) {
    if (err) {
      log("No se pudo establecer ruta sin bloqueo: " + (err.message || err));
      return done(true);
    }
    next();
  });
}

if (require.main === module) main();
