"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const updater = require(path.join(root, "webos/services/com.webosflux.xuptertv.fidelity.service/updater.js"));
const app = fs.readFileSync(path.join(root, "webos/fidelity/js/app.js"), "utf8").replace(/\r\n/g, "\n");

/* The real script runs in sh against a fake launcher that refuses the first
   `refusals` attempts, and the package.json the service can see. */
function runScript(t, onDisk, current, refusals) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xuper-reopen-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (onDisk) fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version: onDisk }, null, 2));
  fs.writeFileSync(
    path.join(dir, "launcher"),
    '#!/bin/sh\nprintf "%s\\n" "$*" >> launched\nif [ $(wc -l < launched) -gt ' + (refusals || 0) +
      " ]; then echo '{\"returnValue\": true}'; else echo '{\"returnValue\": false}'; fi\n",
    { mode: 0o755 },
  );
  const script = updater.reopenScript(current, "package.json", "./launcher", 2, 0);
  fs.writeFileSync(path.join(dir, "reopen.sh"), script);
  const run = spawnSync("sh", ["reopen.sh"], { cwd: dir, encoding: "utf8", timeout: 20000 });
  assert.equal(run.status, 0, run.stderr);
  const out = path.join(dir, "launched");
  return fs.existsSync(out) ? fs.readFileSync(out, "utf8").trim().split("\n") : [];
}

test("the app is reopened once when the previous version is gone", (t) => {
  const launched = runScript(t, "3.1.187", "3.1.186");
  assert.equal(launched.length, 1);
  assert.match(launched[0], /applicationManager\/launch.*"id":"com\.webosflux\.xuptertv\.fidelity"/);
  assert.equal(runScript(t, "", "3.1.186").length, 1, "webOS may leave the old folder empty");
});

test("it tries again while the TV refuses to open the app, five times at most", (t) => {
  assert.equal(runScript(t, "3.1.187", "3.1.186", 2).length, 3);
  assert.equal(runScript(t, "3.1.187", "3.1.186", 99).length, 5);
});

test("the app is not reopened when the previous version is still installed", (t) => {
  assert.equal(runScript(t, "3.1.186", "3.1.186").length, 0);
});

test("a version that is not a plain number never reaches the shell", () => {
  assert.equal(updater.reopenScript("3.1.186; reboot", "a", "x", 1, 0), "");
  assert.equal(updater.reopenScript("", "a", "x", 1, 0), "");
});

function dialog(installing, errorText) {
  const start = app.indexOf("  function updateFailureText(");
  const end = app.indexOf("  function Zt(", start);
  assert.ok(start > 0 && end > start, "missing updateFailureText");
  const box = {};
  vm.createContext(box);
  vm.runInContext(app.slice(start, end), box);
  return box.updateFailureText(errorText, installing);
}

test("every update error is shown, with the TV closing the service told apart", () => {
  assert.match(dialog(false, "Error en la descarga: timeout"), /^Error: Error en la descarga: timeout/);
  assert.match(dialog(true, "Error en instalación: La TV rechazó la instalación"), /^Error: .*rechazó/);
  assert.match(dialog(false, "Denied method call"), /Desenchufa la TV 30 segundos/);
  assert.match(dialog(true, "service exited"), /^La TV está terminando de instalar/);
});

test("the dialog always offers Cerrar and warns before the TV closes the app", () => {
  const block = app.slice(app.indexOf("onFailure: function (t) {\n                      zt = !1;"));
  const body = block.slice(0, block.indexOf("} catch (e) {"));
  assert.ok(body.length > 50);
  assert.match(body, /updateFailureText\(/);
  assert.match(body, /"Cerrar"/);
  assert.doesNotMatch(body, /\.test\(/);
  assert.match(app, /XuperTV se cerrará y volverá a abrirse sola/);
});
