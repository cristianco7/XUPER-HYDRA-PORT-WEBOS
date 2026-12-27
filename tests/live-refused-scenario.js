"use strict";
/* The video server answers 403 to every playlist of one viewer although each
   renewal succeeds. After that, one renewal must ask for a new session, and
   only one every ten minutes. Runs in its own process because proxy.start
   keeps an HTTP server open. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const service = path.join(__dirname, "..", "webos/services/com.webosflux.xuptertv.fidelity.service");
const dnsx = require(path.join(service, "dnsx.js"));
const proxy = require(path.join(service, "proxy.js"));
dnsx.cached = () => ({ ips: ["127.0.0.1"] });
const code = Number(process.argv[2]), cures = process.argv[3] === "cures";

const get = (url) =>
  new Promise((resolve, reject) => {
    http.get(url, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    }).on("error", reject);
  });

(async () => {
  const asked = [];
  let session = "old";
  const cdn = http.createServer((req, res) => {
    if (req.headers["content-auth"] === "new" && cures) {
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      return res.end("#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:5,\na.ts\n");
    }
    res.writeHead(code);
    res.end("Forbidden");
  });
  await new Promise((r) => cdn.listen(0, "127.0.0.1", r));
  const url = "http://cdn.test:" + cdn.address().port + "/live/ch.m3u8";
  const sign = () => ({
    headers: () => ({ "Content-Auth": session }),
    refresh: (cb, newSession) => {
      asked.push(!!newSession);
      if (newSession) session = "new";
      cb(null, { url, headers: {}, backupUrls: [], sign: sign() });
    },
  });
  await new Promise((resolve, reject) => proxy.start((err) => (err ? reject(err) : resolve())));
  const token = proxy.add(url, {}, 0, "", [], true, false, sign());
  const list = proxy.baseUrl() + "/media/" + token;
  const got = [];
  for (let n = 0; n < 6; n++) got.push(await get(list));
  const live = proxy.stats().live;
  console.log(JSON.stringify({ got, asked, refused: live.refused, fresh: live.fresh }));
  process.exit(0);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
