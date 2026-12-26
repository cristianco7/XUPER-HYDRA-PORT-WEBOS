"use strict";
/* The CDN refuses a signature whose start_moment is older than the last one it
   accepted, and its replicas may answer with an older playlist. Runs in its own
   process because proxy.start keeps an HTTP server open. */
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
const playlist = (first, count, end) => {
  let text = "#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:" + first + "\n";
  for (let i = first; i < first + count; i++) text += "#EXTINF:5,\nseg" + i + ".ts\n";
  return text + (end ? "#EXT-X-ENDLIST\n" : "");
};
const sequence = (body) => Number(/MEDIA-SEQUENCE:(\d+)/.exec(body)[1]);

(async () => {
  let body = "";
  let dateShift = 0;
  let refuse = false;
  let holdNext = null;
  let marks = [];
  let refreshCalls = 0;
  const cdn = http.createServer((req, res) => {
    marks.push(Number(req.headers["content-auth"]));
    const code = refuse ? 409 : 200;
    refuse = false;
    const send = () => {
      res.writeHead(code, {
        "Content-Type": "application/vnd.apple.mpegurl",
        Date: new Date(Date.now() + dateShift).toUTCString(),
      });
      res.end(body);
    };
    if (holdNext) {
      const wait = holdNext;
      holdNext = null;
      return wait(send);
    }
    send();
  });
  await new Promise((r) => cdn.listen(0, "127.0.0.1", r));
  await new Promise((resolve, reject) =>
    proxy.start((err) => (err ? reject(err) : resolve()))
  );
  const origin = "http://127.0.0.1:" + cdn.address().port;
  const makeSign = () => ({
    headers: (url, now) => ({ "Content-Auth": String(now) }),
    refresh: (cb) => {
      refreshCalls++;
      cb(new Error("not expected"));
    },
  });
  const open = (live, name) => {
    const token = proxy.add(
      origin + "/live/" + name + ".m3u8", {}, 0, "", [], live, false, live ? makeSign() : null
    );
    return () => get(proxy.baseUrl() + "/media/" + token + "/stream.m3u8");
  };

  // The CDN clock header drops: the signed moment must not follow it back.
  body = playlist(100, 6);
  let read = open(true, "clock");
  await read();
  dateShift = 0;
  await read();
  dateShift = -5000;
  await read();
  await read();
  assert.ok(marks[2] >= marks[1] && marks[3] >= marks[2], "signed moment went back: " + marks);

  // Same with an earlier request still waiting for its answer.
  marks = [];
  dateShift = 0;
  read = open(true, "flight");
  await read();
  await read();
  let release;
  const arrived = new Promise((resolve) => {
    holdNext = (send) => {
      release = send;
      resolve();
    };
  });
  const slow = read();
  await arrived;
  dateShift = -5000;
  await read();
  await read();
  const last = marks[marks.length - 1];
  assert.ok(last >= marks[2], "signed moment went back with a request in flight: " + marks);
  release();
  await slow;

  // A clock that was wrong and got refused can still be corrected downwards.
  marks = [];
  dateShift = 7200e3;
  await open(true, "ahead-calibrate")();
  marks = [];
  dateShift = 0;
  refuse = true;
  const corrected = await open(true, "ahead")();
  assert.equal(corrected.status, 200);
  assert.equal(marks.length, 2);
  assert.ok(marks[1] < marks[0] - 3600e3, "a refused moment must not be kept");
  assert.equal(refreshCalls, 0);

  // A replica that is behind must not send the player back.
  read = open(true, "replica");
  const seen = [];
  for (const first of [200, 201, 200, 201, 202, 201, 203]) {
    body = playlist(first, 6);
    seen.push((await read()).body);
  }
  assert.deepEqual(seen.map(sequence), [200, 201, 201, 201, 202, 202, 203]);
  assert.equal(seen[2], seen[1], "the last good playlist is repeated whole");
  body = playlist(203, 5);
  assert.equal((await read()).body, seen[6], "the newest segment must not disappear");

  // If the channel only offers the older list, it is not frozen forever.
  const realNow = Date.now;
  body = playlist(201, 6);
  Date.now = () => realNow() + 21000;
  assert.equal(sequence((await read()).body), 201);
  Date.now = realNow;

  // Finished playlists and films are never held.
  read = open(true, "ended");
  body = playlist(300, 6);
  await read();
  body = playlist(299, 6, true);
  assert.equal(sequence((await read()).body), 299);
  read = open(false, "film");
  body = playlist(300, 6);
  await read();
  body = playlist(299, 6);
  assert.equal(sequence((await read()).body), 299);

  process.exit(0);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
