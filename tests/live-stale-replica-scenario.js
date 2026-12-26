"use strict";
/* A CDN replica that fell far behind comes back with old segments, and a player
   cancels requests while changing channels. Runs in its own process because
   proxy.start keeps an HTTP server open. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const proxy = require(path.join(
  __dirname,
  "..",
  "webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"
));

const get = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      })
      .on("error", reject);
  });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (from, count) => Array.from({ length: count }, (_, i) => from + i);
const list = (sequence, ids, timed) =>
  "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:" + sequence + "\n" +
  ids
    .map((id) => (timed ? "#EXT-SEGMENT:0-9/rd=" + id * 5000 + "\n" : "") + "#EXTINF:5.000,\nch_" + id + ".ts\n")
    .join("");
const read = (body) => ({
  sequence: Number(/MEDIA-SEQUENCE:(\d+)/.exec(body)[1]),
  ids: [...body.matchAll(/\/hls\/[a-f0-9]+\/([\w-]+)/g)].map((m) =>
    Number(/_(\d+)\.ts/.exec(Buffer.from(m[1], "base64url").toString())[1])
  ),
});

(async () => {
  let body = "";
  let hits = 0;
  let delay = 0;
  const cdn = http.createServer((req, res) => {
    hits++;
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      res.end(body);
    }, delay);
  });
  await new Promise((r) => cdn.listen(0, "127.0.0.1", r));
  await new Promise((resolve, reject) => proxy.start((err) => (err ? reject(err) : resolve())));
  const origin = "http://127.0.0.1:" + cdn.address().port;
  const open = (live) =>
    proxy.baseUrl() + "/media/" +
    proxy.add(origin + "/live/ch.m3u8", {}, 0, "", [], live, false, null) + "/stream.m3u8";
  const feed = async (url, text) => {
    body = text;
    return read((await get(url)).body);
  };

  // Healthy replica A at 1821; replica B is 100 s behind and returns with a hole.
  let url = open(true);
  const steps = [
    [1821, run(1000, 6)],
    [1822, run(1001, 6)],
    [1449, [...run(980, 5), 1006]],
    [1448, run(979, 6)],
    [1823, run(1002, 6)],
    [1450, [...run(981, 4), 1006, 1007]],
    [1451, [...run(982, 3), 1006, 1007, 1008]],
    [1824, run(1003, 6)],
    [1825, run(1004, 6)],
  ];
  const seen = [];
  for (const [sequence, ids] of steps) seen.push(await feed(url, list(sequence, ids, true)));
  assert.deepEqual(
    seen.map((s) => s.sequence),
    [1821, 1822, 1822, 1822, 1823, 1823, 1823, 1824, 1825]
  );
  seen.forEach((s) =>
    assert.deepEqual(s.ids, run(s.sequence - 821, 6), "old or missing segments: " + s.ids)
  );

  // A real jump ahead is accepted at once.
  assert.deepEqual((await feed(url, list(1900, run(1080, 6), true))).ids, run(1080, 6));

  // An encoder that restarts its clock is accepted after the wait, not frozen.
  const realNow = Date.now;
  assert.deepEqual((await feed(url, list(1, run(1, 6), true))).ids, run(1080, 6));
  Date.now = () => realNow() + 21000;
  assert.deepEqual((await feed(url, list(1, run(1, 6), true))).ids, run(1, 6));
  Date.now = realNow;

  // Lists without segment times keep the previous behaviour.
  url = open(true);
  await feed(url, list(50, run(500, 6), false));
  assert.deepEqual((await feed(url, list(9, run(90, 6), false))).ids, run(90, 6));

  // A request cancelled by the player is neither repeated nor counted.
  url = open(true);
  body = list(10, run(10, 6), true);
  await get(url);
  const before = proxy.stats().errors;
  hits = 0;
  delay = 400;
  const cancelled = http.get(url);
  cancelled.on("error", () => {});
  await wait(150);
  cancelled.destroy();
  await wait(700);
  assert.equal(hits, 1, "a cancelled request must not reach the CDN again");
  assert.equal(proxy.stats().errors, before);
  delay = 0;
  assert.equal((await get(url)).status, 200);

  process.exit(0);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
