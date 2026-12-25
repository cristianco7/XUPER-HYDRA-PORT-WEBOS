"use strict";
/* The CDN only honours the newest credential of a session. A channel that was
   already replaced must not renew: that would cut the channel on screen. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const service = path.join(__dirname, "..", "webos/services/com.webosflux.xuptertv.fidelity.service");
const dnsx = require(path.join(service, "dnsx.js"));
const proxy = require(path.join(service, "proxy.js"));
dnsx.cached = (host) => (host === "cdn.test" ? { ips: ["127.0.0.1"] } : null);

const get = (url) =>
  new Promise((resolve, reject) => {
    http.get(url, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); }).on("error", reject);
  });

(async () => {
  let valid = "";
  let issued = 0;
  const renewals = { old: 0, current: 0, late: 0 };
  const cdn = http.createServer((req, res) => {
    const ok = req.headers["content-auth"] === valid;
    res.writeHead(ok ? 200 : 409, { "Content-Type": "application/x-mpegurl" });
    res.end(ok ? "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:5,\na.ts\n" : "");
  });
  await new Promise((resolve) => cdn.listen(0, "127.0.0.1", resolve));
  const url = "http://cdn.test:" + cdn.address().port + "/live/ch.m3u8";
  const credential = () => (valid = "cred-" + ++issued);
  const sign = (who, cred) => ({
    headers: () => ({ "Content-Auth": cred }),
    refresh: (cb) => {
      renewals[who]++;
      const next = credential();
      cb(null, { url, headers: {}, backupUrls: [], sign: sign(who, next) });
    },
  });
  const open = (who, turn) => proxy.add(url, {}, 0, "127.0.0.1", [], true, false, sign(who, credential()), false, turn);
  const play = (token) => get(proxy.baseUrl() + "/media/" + token + "/stream.m3u8");
  await new Promise((resolve, reject) => proxy.start((err) => (err ? reject(err) : resolve())));

  const lateTurn = proxy.liveTurn();
  const old = open("old", proxy.liveTurn());
  assert.equal(await play(old), 200);
  // A channel asked for earlier that answers late does not replace the wanted one.
  const late = open("late", lateTurn);
  assert.equal(await play(old), 200, "the wanted channel recovers");
  assert.equal(renewals.old, 1);
  await play(late);
  assert.equal(renewals.late, 0, "an outdated answer must not renew");

  // While the next channel is being opened the old one must stay quiet.
  const failed = proxy.liveTurn();
  credential();
  await play(old);
  assert.equal(renewals.old, 1, "no renewal while another channel opens");
  // If that channel never opened, the old one may recover.
  proxy.liveTurnFailed(failed);
  assert.equal(await play(old), 200);
  assert.equal(renewals.old, 2);

  const current = open("current", proxy.liveTurn());
  for (let i = 0; i < 3; i++) {
    await play(old);
    assert.equal(await play(current), 200);
  }
  assert.deepEqual(renewals, { old: 2, current: 0, late: 0 });
  assert.ok(proxy.stats().live.replaced >= 3);
  // The channel on screen still recovers from a real rejection.
  credential();
  assert.equal(await play(current), 200);
  assert.equal(renewals.current, 1);
  process.exit(0);
})().catch((err) => { console.error(err && err.stack ? err.stack : err); process.exit(1); });
