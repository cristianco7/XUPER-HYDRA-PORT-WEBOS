"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const service = path.join(__dirname, "..", "webos/services/com.webosflux.xuptertv.fidelity.service");

function run(code, mode) {
  const out = spawnSync(process.execPath, [path.join(__dirname, "live-refused-scenario.js"), code, mode || ""], { encoding: "utf8", timeout: 20000 });
  assert.equal(out.status, 0, out.stderr + out.stdout);
  return JSON.parse(out.stdout.trim().split("\n").pop());
}
test("a viewer refused after every renewal gets one new session", () => {
  const r = run("403");
  assert.equal(r.asked.filter(Boolean).length, 1, "only one new session in ten minutes");
  assert.equal(r.asked[0], false, "the first rejection keeps the session");
  assert.equal(r.fresh, 1);
  assert.ok(r.refused >= 2, "still refused with the new session");
});
test("the new session plays and clears the count", () => {
  const r = run("403", "cures");
  assert.equal(r.got[r.got.length - 1], 200);
  assert.equal(r.refused, 0);
});
test("a 409 never changes the session", () => {
  const r = run("409");
  assert.equal(r.asked.some(Boolean), false);
  assert.equal(r.refused, 0);
});
test("the new session drops the old one, except the viewer's own", () => {
  const src = fs.readFileSync(path.join(service, "magis.js"), "utf8").replace(/\r\n/g, "\n");
  const cut = (name) => {
    const at = src.indexOf("function " + name + "(");
    assert.ok(at > 0, "missing " + name);
    return src.slice(at, src.indexOf("\n}\n", at) + 3);
  };
  const box = { session: { manual: true, userId: "u", userToken: "t", ready: true, isShared: true }, carriedLiveSeed: { seed: 1 }, liveResolveCache: {}, liveRotations: { a: 1 }, clearStoredSession() { box.cleared = true; } };
  vm.createContext(box);
  vm.runInContext(cut("resetSessionAfterLiveFailure") + cut("renewLiveIdentity"), box);
  box.renewLiveIdentity();
  assert.equal(box.session.userToken, "t");
  box.session.manual = false;
  box.renewLiveIdentity();
  assert.equal(box.session.userToken, "");
  assert.equal(box.session.isShared, false);
  assert.equal(box.carriedLiveSeed, null);
  assert.equal(box.cleared, true);
  assert.match(fs.readFileSync(path.join(service, "index.js"), "utf8"), /newSession && magis\.renewLiveIdentity\(\)/);
});
