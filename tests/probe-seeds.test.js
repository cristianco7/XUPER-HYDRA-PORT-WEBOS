"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { classify, probeSeeds, prune } = require("../tools/probe-seeds.js");

const seeds = ["a", "b", "c", "d"].map((sn) => ({ sn, userId: "u" + sn, userToken: "t" }));
const coded = (portalCode) => Object.assign(new Error("portal"), { portalCode });
const probe = (answers, options) =>
  new Promise((resolve) =>
    probeSeeds(
      seeds,
      Object.assign({ ask: (seed, cb) => answers[seed.sn] && answers[seed.sn](cb) }, options),
      resolve
    )
  );

test("only an explicit session refusal rejects a seed", () => {
  assert.equal(classify(null, { channelList: [{}] }), "ok");
  assert.equal(classify(coded("aaa100027")), "rejected");
  assert.equal(classify(coded("aaa100028")), "rejected");
  assert.equal(classify(coded("portal100024")), "unknown");
  assert.equal(classify(coded("portal200001")), "unknown");
  assert.equal(classify(new Error("ECONNRESET")), "unknown");
  assert.equal(classify(null, { channelList: [] }), "unknown");
});

test("a seed that never answers is unknown and does not stop the rest", async () => {
  const result = await probe(
    {
      a: (cb) => cb(null, { channelList: [{}] }),
      b: (cb) => cb(coded("aaa100027")),
      d: (cb) => cb(null, { channelList: [{}] }),
    },
    { timeoutMs: 20 }
  );
  assert.deepEqual(result, ["ok", "rejected", "unknown", "ok"]);
});

test("when the time budget ends the remaining seeds stay unknown", async () => {
  const result = await probe({ a: (cb) => cb(coded("aaa100027")) }, { timeoutMs: 40, budgetMs: 20 });
  assert.deepEqual(result, ["rejected", "unknown", "unknown", "unknown"]);
});

test("rejected seeds leave the pool, unverified ones stay", () => {
  assert.deepEqual(
    prune(seeds, ["ok", "rejected", "unknown", "rejected"]).map((s) => s.sn),
    ["a", "c"]
  );
});

test("the pool is kept whole when no seed was accepted", () => {
  assert.equal(prune(seeds, ["rejected", "rejected", "unknown", "rejected"]), seeds);
});
