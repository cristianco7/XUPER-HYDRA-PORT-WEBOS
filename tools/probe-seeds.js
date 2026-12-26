#!/usr/bin/env node
"use strict";

/* Prueba cada semilla del pool contra el portal.
   La fecha `exp` es una vida declarada por nosotros: el portal puede cerrar la
   sesión horas antes (aaa100027) y el pool parecía sano con todas rechazadas.

   Uso:
     node tools/probe-seeds.js --pool pool/seeds.json           (solo informa)
     node tools/probe-seeds.js --pool pool/seeds.json --prune   (saca las rechazadas)
*/

var fs = require("fs");
var path = require("path");

var TIMEOUT_MS = 8000;
var BUDGET_MS = 240000;

/* portal200001 (versión) y portal100024 (región) no son culpa de la semilla. */
var REJECTED = /^aaa1000(27|28|80|82|83)$/;

function classify(err, data) {
  if (err) return REJECTED.test(String(err.portalCode || "")) ? "rejected" : "unknown";
  return data && data.channelList && data.channelList.length ? "ok" : "unknown";
}

/* Pide la primera página de canales con la sesión de la semilla. `manual`
   evita que magis cambie de identidad por su cuenta si la rechazan. */
function askPortal(seed, cb) {
  var magis = require(path.join(
    __dirname,
    "..",
    "webos/services/com.webosflux.xuptertv.fidelity.service/magis.js"
  ));
  Object.assign(magis.session, {
    userId: String(seed.userId),
    userToken: String(seed.userToken),
    sn: String(seed.sn).toLowerCase(),
    snToken: "",
    ready: true,
    manual: true,
    usesSeed: false,
    seed: null,
    at: Date.now(),
  });
  magis.call(
    "v6/getLiveData",
    { columnId: 76182, dataVersion: "", pageSize: 5, pageNum: 1, expireTimeStr: "" },
    { _sessionRetried: true },
    cb
  );
}

/* De a una: magis tiene una sola sesión activa por proceso. */
function probeSeeds(seeds, options, cb) {
  var ask = options.ask || askPortal;
  var timeoutMs = options.timeoutMs || TIMEOUT_MS;
  var endAt = Date.now() + (options.budgetMs || BUDGET_MS);
  var result = seeds.map(function () {
    return "unknown";
  });
  (function next(i) {
    if (i >= seeds.length || Date.now() >= endAt) return cb(result);
    var over = false;
    var end = function (err, data) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      result[i] = classify(err, data);
      setImmediate(next, i + 1);
    };
    var timer = setTimeout(function () {
      end(new Error("timeout"));
    }, timeoutMs);
    ask(seeds[i], end);
  })(0);
}

/* Si ninguna fue aceptada el fallo puede ser de la prueba: no se vacía el pool. */
function prune(seeds, result) {
  if (result.indexOf("ok") === -1) return seeds;
  return seeds.filter(function (seed, i) {
    return result[i] !== "rejected";
  });
}

function count(result, status) {
  return result.filter(function (r) {
    return r === status;
  }).length;
}

module.exports = { classify: classify, probeSeeds: probeSeeds, prune: prune, count: count };

if (require.main === module) {
  var at = process.argv.indexOf("--pool");
  var file = at === -1 ? "" : process.argv[at + 1];
  if (!file) {
    console.error("falta --pool <archivo>");
    process.exit(1);
  }
  var pool = JSON.parse(fs.readFileSync(file, "utf8"));
  probeSeeds(pool.seeds, {}, function (result) {
    console.log(
      "[probe] aceptadas: " + count(result, "ok") +
        " | rechazadas: " + count(result, "rejected") +
        " | sin comprobar: " + count(result, "unknown") +
        " | total: " + result.length
    );
    if (process.argv.indexOf("--prune") !== -1) {
      var kept = prune(pool.seeds, result);
      if (kept.length < pool.seeds.length) {
        fs.writeFileSync(file, JSON.stringify({ at: pool.at, seeds: kept }, null, 1) + "\n");
        console.log("[probe] pool sin rechazadas: " + kept.length + " semillas");
      } else console.log("[probe] pool sin cambios");
    }
    process.exit(0);
  });
}
