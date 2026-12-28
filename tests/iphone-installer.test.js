"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const guide = path.join(__dirname, "..", "docs", "instalar");
const read = (name) => fs.readFileSync(path.join(guide, name), "utf8").replace(/\r\n/g, "\n");
const IPK = "fake package";
const SHA = crypto.createHash("sha256").update(IPK).digest("hex");
const BASE = "https://example.test/instalar";

/* Runs a real script in sh, with the programs it calls replaced by fakes that
   write down their arguments in `calls`. */
function run(t, script, args, fakes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xuper-iphone-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "bin"));
  for (const name of Object.keys(fakes))
    fs.writeFileSync(
      path.join(dir, "bin", name),
      '#!/bin/sh\necho "' + name + ' $*" >> calls\nfor last; do :; done\n' + fakes[name] + "\n",
      { mode: 0o755 },
    );
  fs.writeFileSync(path.join(dir, "script.sh"), read(script));
  const out = spawnSync("sh", ["-c", 'PATH="$PWD/bin:$PATH"; export PATH; exec sh script.sh "$@"', "sh", ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, XUPER_DIR: "." },
  });
  const calls = path.join(dir, "calls");
  return {
    status: out.status,
    text: out.stdout + out.stderr,
    calls: fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : "",
    files: fs.readdirSync(dir),
    dir,
  };
}

/* --- iphone.sh: runs inside a-Shell ------------------------------------- */
const SAVE = 'while [ $# -gt 1 ]; do [ "$1" = -o ] && f=$2; shift; done; ';
const phone = {
  curl: SAVE + 'case "$last" in *webos_rsa) echo "BEGIN RSA PRIVATE KEY" > "$f";; *) echo "tv script" > "$f";; esac',
  "ssh-keygen": "exit 0",
  ssh: "cat > received; exit 42",
};
const runPhone = (t, fakes) => run(t, "iphone.sh", ["192.168.1.10", "A1B2C3", "3.1.186", SHA, BASE], { ...phone, ...fakes });

test("the phone unlocks the TV key and sends it the installer with the version and its checksum", (t) => {
  const r = runPhone(t);
  assert.equal(r.status, 0, r.text);
  assert.match(r.calls, /curl .*http:\/\/192\.168\.1\.10:9991\/webos_rsa/);
  assert.match(r.calls, /ssh-keygen -p -P A1B2C3 -N /);
  assert.match(r.calls, new RegExp("ssh .*-p 9922 .*prisoner@192\\.168\\.1\\.10 sh -s 3\\.1\\.186 " + SHA));
  assert.equal(fs.readFileSync(path.join(r.dir, "received"), "utf8"), "tv script\n");
  assert.match(r.text, /LISTO:/);
});

test("the unlocked key never stays on the phone", (t) => {
  for (const fakes of [{}, { "ssh-keygen": "exit 1" }, { ssh: "exit 255" }]) {
    const r = runPhone(t, fakes);
    assert.deepEqual(r.files.filter((f) => /^xupertv/.test(f)), [], r.text);
  }
});

test("each failure on the phone says what to do and never claims success", (t) => {
  const cases = [
    [{ curl: "exit 7" }, /Key Server/],
    [{ curl: SAVE + 'echo "<html>404" > "$f"' }, /Key Server/],
    [{ curl: 'case "$last" in *tv.sh) exit 6;; esac; ' + phone.curl }, /internet/],
    [{ "ssh-keygen": "exit 1" }, /c[oó]digo/i],
    [{ ssh: "exit 255" }, /Developer Mode/],
    [{ ssh: "exit 0" }, /no termin/i],
    [{ ssh: "exit 1" }, /no termin/i],
  ];
  for (const [fakes, advice] of cases) {
    const r = runPhone(t, fakes);
    assert.equal(r.status, 1, r.text);
    assert.match(r.text, advice);
    assert.doesNotMatch(r.text, /LISTO:/);
  }
});

/* --- tv.sh: runs inside the TV ------------------------------------------ */
const tv = {
  curl: SAVE + "printf '" + IPK + "' > \"$f\"",
  "luna-send-pub": 'case "$*" in *dev/install*) echo \'{ "details": { "state": "installed" } }\';; esac',
};
const runTv = (t, fakes, sha) => run(t, "tv.sh", ["3.1.186", sha || SHA], { ...tv, ...fakes });

test("the TV downloads that release, checks it, installs it, opens it and cleans up", (t) => {
  const r = runTv(t);
  assert.equal(r.status, 42, r.text);
  assert.match(r.calls, /curl .*releases\/download\/v3\.1\.186\/com\.webosflux\.xuptertv\.fidelity_3\.1\.186_all\.ipk/);
  assert.match(r.calls, /dev\/install .*"ipkUrl":"[^"]*xupertv-install\.ipk"/);
  assert.match(r.calls, /applicationManager\/launch .*com\.webosflux\.xuptertv\.fidelity/);
  assert.deepEqual(r.files.filter((f) => /^xupertv/.test(f)), []);
});

test("a damaged download is never installed", (t) => {
  const r = runTv(t, {}, "0".repeat(64));
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.calls, /dev\/install/);
  assert.match(r.text, /incompleta|dañada/);
  assert.deepEqual(r.files.filter((f) => /^xupertv/.test(f)), []);
});

test("a TV without internet says so and installs nothing", (t) => {
  const r = runTv(t, { curl: "exit 6" });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.calls, /dev\/install/);
  assert.match(r.text, /internet/);
});

test("when webOS refuses the package, its answer is shown and nothing is opened", (t) => {
  const r = runTv(t, { "luna-send-pub": 'echo \'{ "details": { "state": "install failed", "reason": "FAILED_IPKG_INSTALL" } }\'' });
  assert.equal(r.status, 1);
  assert.match(r.text, /FAILED_IPKG_INSTALL/);
  assert.doesNotMatch(r.calls, /launch/);
});

/* --- iphone.html --------------------------------------------------------- */
function page() {
  const code = read("iphone.html").match(/<script>([\s\S]*?)<\/script>/)[1];
  const context = vm.createContext({});
  vm.runInContext(code, context);
  return context;
}
const release = { version: "3.1.186", sha256: SHA };

test("the button hands a-Shell one plain command per line", () => {
  const link = page().installLink("192.168.1.10", "A1B2C3", release, BASE);
  assert.match(link, /^ashell:[^\s]+$/);
  assert.deepEqual(decodeURIComponent(link.slice(7)).split("\n"), [
    "cd ~/Documents",
    "rm -f xupertv.txt",
    "curl -fsSL -o xupertv.txt " + BASE + "/iphone.sh",
    "dash xupertv.txt 192.168.1.10 A1B2C3 3.1.186 " + SHA + " " + BASE,
  ]);
});

test("the page explains a wrong address or code instead of opening a-Shell", () => {
  const p = page();
  for (const ip of ["", "192.168.1", "192.168.1.300", "192.168.1.10;ls", "8.8.8.8"]) assert.match(p.inputError(ip, "A1B2C3"), /IP/, ip);
  for (const code of ["", "A1B2C", "A1B2C3D", "A1B2C;"]) assert.match(p.inputError("192.168.1.10", code), /código/, code);
  for (const ip of ["192.168.1.10", "10.0.0.5", "172.16.4.2"]) assert.equal(p.inputError(ip, "A1B2C3"), "");
});

test("the comma of the Spanish iPhone keypad counts as the dot of the address", () => {
  const p = page();
  assert.equal(p.cleanIp("192,168,1,10"), "192.168.1.10");
  assert.equal(p.cleanIp(" 192.168,1.10 "), "192.168.1.10");
  assert.equal(p.cleanIp("192,"), "192.");
  assert.match(read("iphone.html"), /ip\.oninput = /);
});

test("a release file that is not a version and a checksum is never turned into a command", () => {
  const p = page();
  assert.equal(p.validRelease(release), true);
  for (const bad of [null, {}, { version: "3.1.186; ls", sha256: SHA }, { version: "3.1.186", sha256: "abc" }]) assert.equal(p.validRelease(bad), false);
});

test("the main guide links to the iPhone page", () => {
  assert.match(read("index.html"), /href="iphone\.html"/);
});
