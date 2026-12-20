"use strict";
/* Prueba de la auditoría (webos/fidelity/js/audit.js) con un reproductor simulado.
   Uso: node tests/audit-soporte.test.js   (sin dependencias; sale con 1 si algo falla) */
var fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
var SRC = fs.readFileSync(path.join(__dirname, "..", "webos", "fidelity", "js", "audit.js"), "utf8");

function makeEnv() {
  var now = 1700000000000, store = {}, intervals = [], timeouts = [], handlers = { w: {}, v: {}, d: {} };
  var video = {
    currentTime: 0, paused: false, seeking: false, ended: false, videoWidth: 0, videoHeight: 0,
    readyState: 0, networkState: 0, error: null,
    canPlayType: function () { return "probably"; },
    addEventListener: function (n, f) { handlers.v[n] = f; }
  };
  function FakeDate() { return arguments.length ? new (Function.prototype.bind.apply(Date, [null].concat([].slice.call(arguments))))() : new Date(now); }
  FakeDate.now = function () { return now; };
  var win = {
    localStorage: {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
      setItem: function (k, v) { store[k] = String(v); }
    },
    addEventListener: function (n, f) { handlers.w[n] = f; }
  };
  var doc = {
    hidden: false,
    getElementById: function () { return video; },
    addEventListener: function (n, f) { handlers.d[n] = f; }
  };
  var sandbox = {
    window: win, document: doc, screen: { width: 1920, height: 1080 }, Date: FakeDate,
    setInterval: function (f) { intervals.push(f); return intervals.length; },
    setTimeout: function (f, ms) { timeouts.push({ f: f, at: now + (ms || 0) }); return timeouts.length; }
  };
  vm.runInNewContext(SRC, sandbox);
  return {
    audit: win.XuperAudit, win: win, store: store, video: video, handlers: handlers,
    tick: function (ms) { now += ms; },
    sample: function () { intervals.forEach(function (f) { f(); }); },
    runTimeouts: function () { var t = timeouts.splice(0); t.forEach(function (x) { if (x.at <= now) x.f(); else timeouts.push(x); }); },
    rows: function () { return JSON.parse(store["xuper.audit.v1"] || "[]"); }
  };
}

function setup(ctxOverrides) {
  var env = makeEnv(), ctx = {
    screen: "player", visible: true, mode: "normal", container: "-", exit: null, frames: 10, dropped: 0,
    dialog: false, reason: "", error: false, retryAt: 0, codec: "hevc"
  };
  var sent = [], asked = [], toasts = [], sendOk = true, pend = [];
  var hooks = {
    send: function (text, cb) { sent.push(text); pend.push(cb); },
    ask: function (msg, accept) { asked.push({ msg: msg, accept: accept }); return true; },
    toast: function (m) { toasts.push(m); }
  };
  for (var k in (ctxOverrides || {})) ctx[k] = ctxOverrides[k];
  env.audit.init("3.1.137", function () { return ctx; }, hooks);
  env.audit.device({ modelName: "OLED55C1", sdkVersion: "6.0", firmwareVersion: "03.20.40", ddrSize: "2G", screenWidth: 3840, screenHeight: 2160 });
  return { env: env, ctx: ctx, sent: sent, asked: asked, toasts: toasts, setSendOk: function (v) { sendOk = v; },
    settle: function () { var p = pend.splice(0); p.forEach(function (cb) { cb(sendOk); }); } };
}
function kinds(env) { env.tick(2000); env.runTimeouts(); return env.rows().map(function (r) { return r.kind; }); }
var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

test("fallo de códec: aviso al instante y modal solo al salir del reproductor", function () {
  var s = setup();
  s.env.handlers.v.loadstart();
  s.env.video.error = { code: 4 };
  s.env.handlers.v.error();
  s.ctx.error = true;
  s.env.tick(7000); s.env.sample(); s.env.runTimeouts();
  assert.ok(kinds(s.env).indexOf("reproduccion_fallida") >= 0, "debe registrar reproduccion_fallida");
  assert.strictEqual(s.sent.length, 0, "un fallo de reproducción no se envía solo");
  assert.strictEqual(s.asked.length, 0, "no abre modal sobre el reproductor");
  assert.ok(s.toasts.some(function (t) { return /reporte a soporte/.test(t); }), "aviso inmediato");
  s.ctx.screen = "home"; s.ctx.visible = false; s.env.tick(1000); s.env.sample();
  assert.strictEqual(s.asked.length, 1, "modal al salir del reproductor");
  assert.ok(/códec/.test(s.asked[0].msg) && /No incluye el título/.test(s.asked[0].msg));
  s.asked[0].accept();
  assert.strictEqual(s.sent.length, 1, "Aceptar envía");
  var rep = s.sent[0];
  assert.ok(/SOPORTE CONFIRMADO · reproduccion_fallida \(4\)/.test(rep), rep);
  assert.ok(/formato no soportado/.test(rep) && /OLED55C1/.test(rep) && /AVC sí · HEVC sí/.test(rep) && /códec hevc/.test(rep), rep);
  assert.ok(!/https?:|token|Claude/i.test(rep), "sin enlaces, tokens ni nombres ajenos");
});

test("si el vídeo se recupera antes de 6 s no hay fallo final", function () {
  var s = setup();
  s.env.handlers.v.loadstart();
  s.env.video.error = { code: 3 }; s.env.handlers.v.error();
  s.env.tick(2000); s.env.handlers.v.loadstart(); s.env.handlers.v.playing();
  s.ctx.error = false; s.env.tick(8000); s.env.sample();
  assert.ok(kinds(s.env).indexOf("reproduccion_fallida") < 0);
  assert.strictEqual(s.asked.length + s.sent.length, 0);
});

test("TV en vivo no genera fallo final de reproducción", function () {
  var s = setup({ mode: "live" });
  s.env.handlers.v.loadstart(); s.env.video.error = { code: 2 }; s.env.handlers.v.error();
  s.ctx.error = true; s.env.tick(7000); s.env.sample();
  assert.ok(kinds(s.env).indexOf("reproduccion_fallida") < 0);
});

test("cambios automáticos de modo quedan registrados", function () {
  var s = setup({ mode: "fluido" });
  s.ctx.reason = "auto_novideo"; s.env.sample();
  s.ctx.retryAt = 1234; s.env.sample();
  var k = kinds(s.env);
  assert.ok(k.indexOf("modo_auto_novideo") >= 0 && k.indexOf("fluido_no_respondio") >= 0, k.join(","));
  assert.strictEqual(s.sent.length, 0, "informativos: no se envían");
});

test("fallo grave del servicio se envía solo, una vez", function () {
  var s = setup();
  s.env.audit.service("ping", null, { version: "3.1.137", node: "v0.12.2", auditExceptions: 1 }, 20);
  assert.strictEqual(s.sent.length, 1);
  assert.ok(/SOPORTE AUTO · servicio_excepcion/.test(s.sent[0]) && /Node v0\.12\.2/.test(s.sent[0]));
  s.env.audit.service("ping", null, { version: "3.1.137", node: "v0.12.2", auditExceptions: 2 }, 20);
  assert.strictEqual(s.sent.length, 1, "no repite el mismo tipo en la sesión");
});

test("el envío automático se puede desactivar", function () {
  var s = setup();
  s.env.store["xuper.audit.auto.v1"] = "0";
  s.env.audit.service("ping", null, { version: "3.1.137", node: "v0.12.2", auditExceptions: 1 }, 20);
  assert.strictEqual(s.sent.length, 0);
});

test("límite de frecuencia: máximo 3 envíos automáticos por hora", function () {
  var s = setup();
  s.env.audit.service("ping", null, { auditExceptions: 1, loadErrors: { a: "x" }, relayAvailable: false }, 5);
  s.env.audit.service("x", "Denied method call", null, 5);
  s.env.audit.service("y", "Unknown method \"y\" for category \"/\"", null, 5);
  assert.strictEqual(s.sent.length, 3, "hubo " + s.sent.length);
});

test("si el envío falla queda en cola y se reintenta cuando el servicio responde", function () {
  var s = setup();
  s.setSendOk(false);
  s.env.audit.service("ping", null, { auditExceptions: 1 }, 5);
  s.settle();
  assert.strictEqual(JSON.parse(s.env.store["xuper.audit.outbox.v1"]).length, 1);
  s.setSendOk(true); s.env.tick(61000);
  s.env.audit.service("ping", null, { auditExceptions: 1 }, 5);
  s.settle();
  assert.strictEqual(s.sent.length, 2, "reintento");
  assert.strictEqual(JSON.parse(s.env.store["xuper.audit.outbox.v1"]).length, 0, "cola vacía");
});

test("el propio sendReport no se audita (sin bucles)", function () {
  var s = setup();
  var before = s.env.rows().length;
  s.env.audit.service("sendReport", "no se pudo enviar", null, 5);
  assert.strictEqual(s.env.rows().length, before);
});

test("aviso informativo de envío automático: una sola vez, en el inicio", function () {
  var s = setup({ screen: "home", visible: false });
  s.env.sample(); s.env.sample();
  assert.strictEqual(s.toasts.filter(function (t) { return /envía fallos graves/.test(t); }).length, 1);
});

var failed = 0;
tests.forEach(function (t) {
  try { t.fn(); console.log("OK    " + t.name); }
  catch (e) { failed++; console.log("FALLO " + t.name + "\n      " + (e && e.message || e)); }
});
console.log(failed ? "\n" + failed + " prueba(s) fallaron" : "\nTodas las pruebas pasaron (" + tests.length + ")");
process.exit(failed ? 1 : 0);
