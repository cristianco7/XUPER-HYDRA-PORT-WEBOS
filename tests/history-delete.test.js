"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "../webos/fidelity/js/app.js"), "utf8").replace(/\r\n/g, "\n");
function setup() {
  const start = app.indexOf("  function removeHistory(");
  const end = app.indexOf("  function ja() {", start);
  assert.ok(start > 0 && end > start, "missing removeHistory");
  const box = { $: "profile", saved: [], ln: { id: 2 }, drawn: 0,
    Q: { history: [{ id: 1 }, { id: "2" }, { id: 3 }], favs: { 1: { id: 1 }, 2: { id: 2 } }, liveFavorites: { a: 1 } } };
  box.K = (key, value) => box.saved.push([key, JSON.parse(JSON.stringify(value))]);
  
  vm.createContext(box);
  vm.runInContext(app.slice(start, end), box);
  box.dropHistoryRail = () => box.drawn++;
  return box;
}

test("removing one title keeps the others, the favorites and saves it", () => {
  const box = setup();
  box.removeHistory(2);
  assert.deepEqual(Array.from(box.Q.history, (h) => h.id), [1, 3]);
  assert.equal(box.saved.length, 1);
  assert.deepEqual(box.saved[0][1].history.map((h) => h.id), [1, 3]);
  assert.deepEqual(Object.keys(box.saved[0][1].favs), ["1", "2"]);
  assert.equal(box.ln, null, "the removed title does not resume from its old minute");
  assert.equal(box.drawn, 1, "the home row is drawn again");
});

test("removing everything empties only the history", () => {
  const box = setup();
  box.removeHistory();
  assert.equal(box.Q.history.length, 0);
  assert.equal(box.saved[0][1].history.length, 0);
  assert.deepEqual(Object.keys(box.saved[0][1].favs), ["1", "2"]);
  assert.deepEqual(box.saved[0][1].liveFavorites, { a: 1 });
});

test("deleting all needs a second press and the buttons live only in Historia", () => {
  const panel = app.slice(app.indexOf("  function ja() {"), app.indexOf("  function Wa() {"));
  assert.match(panel, /"history" === We && r\.length/);
  assert.match(app, /if \(armed\) \{[\s\S]{0,80}removeHistory\(\);/);
  assert.match(app, /¿Borrar todo\? Pulsa OK otra vez/);
});
