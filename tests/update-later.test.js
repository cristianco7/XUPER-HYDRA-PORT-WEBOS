"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const src = fs.readFileSync(require.resolve("../webos/fidelity/js/app.js"), "utf8").replace(/\r\n/g, "\n");
const part = (a, b) => {
  const start = src.indexOf(a);
  const end = src.indexOf(b, start);
  assert.ok(start > 0 && end > start, "missing " + a);
  return src.slice(start, end);
};
function harness(latest) {
  const store = new Map();
  let shown = 0;
  const ctx = {
    APP_VERSION: "3.1.189",
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    Bt: false,
    P: (m, p, cb) => cb(null, { updateAvailable: true, latestVersion: latest, ipkUrl: "http://x/a.ipk" }),
    Zt: () => shown++,
    Yt: () => {},
    ra: () => {},
    window: {},
  };
  vm.runInNewContext(
    part("  function J(e, t) {", "  function Y() {") + part("  var UPDATE_LATER_KEY", "  function sa(returnFocus)"),
    ctx,
  );
  return { ctx, shown: () => shown };
}
test("choosing later hides the update dialog on the next start for that version only", () => {
  const h = harness("3.1.190");
  h.ctx.rememberUpdateLater("3.1.190");
  h.ctx.oa(true);
  assert.equal(h.shown(), 0, "auto check hides the deferred version");
  h.ctx.oa(false);
  assert.equal(h.shown(), 1, "manual check still offers the update");
  const newer = harness("3.1.191");
  newer.ctx.rememberUpdateLater("3.1.190");
  newer.ctx.oa(true);
  assert.equal(newer.shown(), 1, "a newer version is offered on startup");
});
test("the Later button remembers the offered version", () => {
  assert.match(src, /u\._activate = function \(\) \{\s*\(\(Bt = !0\),\s*rememberUpdateLater\(Ft && Ft\.latestVersion\),/);
});
