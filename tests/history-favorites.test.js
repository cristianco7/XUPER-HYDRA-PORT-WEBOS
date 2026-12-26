'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var root = path.join(__dirname, '..', 'webos', 'fidelity');
var app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8').replace(/\r\n/g, '\n');
var css = fs.readFileSync(path.join(root, 'css/clean.css'), 'utf8').replace(/\r\n/g, '\n');
function cut(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}
function favs(saved, catalog, portal) {
  var box = { X: { favs: saved }, Q: {}, $: 'p', saves: 0, l: catalog || [], asked: [], now: 5000,
    K: function () { box.saves++; }, x: function (e) { return e.type === 'teleplay'; },
    T: function (e) { return { id: e.id, title: '', type: '' }; },
    H: function (e, item) { for (var k in item) e[k] = item[k]; },
    P: function (name, payload, cb) { box.asked.push(payload.contentId); var it = (portal || {})[payload.contentId]; cb(it ? null : 'no', it && { item: it }); } };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext(cut('  function favoriteRecord(', '  function liveChannelKey('), box);
  return box;
}
test('the history keeps 100 titles, newest first, without repeats', function () {
  var box = { X: { playerItem: {} }, Q: { history: [] }, $: 'p', K: function () {}, an: 0, x: function () { return true; } };
  box.xLoaded = function () { return { item: box.item, episode: null }; };
  vm.createContext(box);
  vm.runInContext(cut('  var HISTORY_MAX', '  var ln = null;'), box);
  for (var i = 1; i <= 130; i++) { box.item = { id: i, title: 'S' + i }; box.sn(60, 100, true); }
  box.item = { id: 100, title: 'S100' }; box.sn(70, 100, true);
  assert.equal(box.Q.history.length, 100);
  assert.deepEqual(Array.from(box.Q.history.slice(0, 3), function (h) { return h.title; }), ['S100', 'S130', 'S129']);
});
test('the whole list can be reached: the grid scrolls and draws every title', function () {
  var panel = cut('  function ja() {', '  function Wa() {');
  assert.match(panel, /"history-grid scrollable"/);
  assert.doesNotMatch(panel, /c < 30/);
  assert.match(cut('  function nt(e) {', '  function rt('), /contains\("history-grid"\)/);
  assert.match(css, /\.history-grid \{[^}]*overflow-y: auto/);
});
test('a favorite keeps its own title and does not need the catalog', function () {
  var box = favs({}, []);
  assert.equal(box.Z({ id: 7, title: 'Dark', poster: 'p.jpg', type: 'teleplay' }), true);
  box.now = 9000; box.Z({ id: 8, title: 'Up', cover: 'c.jpg', type: 'movie' });
  assert.deepEqual(JSON.parse(JSON.stringify(box.favoriteList())).map(function (f) { return [f.id, f.title, f.poster, f.series]; }),
    [['8', 'Up', 'c.jpg', false], ['7', 'Dark', 'p.jpg', true]]);
  assert.equal(box.Z({ id: 7 }), false);
  assert.equal(box.favoriteList().length, 1);
  assert.equal(box.saves, 3);
});
test('favorites saved by older versions are completed from the catalog or the portal', function () {
  var box = favs({ 1: true, 2: true, 3: true }, [{ id: 1, title: 'En catálogo', type: 'movie' }], { 2: { title: 'Del portal', poster: 'x', type: 'teleplay' } }), done = 0;
  var list = box.favoriteList();
  assert.equal(list.length, 3);
  assert.equal(box.X.favs[1].title, 'En catálogo');
  box.completeFavorites(function () { done++; });
  assert.deepEqual(box.asked, ['2', '3']);
  assert.equal(box.X.favs[2].title, 'Del portal');
  assert.equal(box.X.favs[2].series, true);
  assert.equal(box.X.favs[3], true, 'an unanswered one is kept for next time');
  assert.equal(done, 1);
  box.completeFavorites(function () { done++; });
  assert.deepEqual(box.asked, ['2', '3'], 'asked once per session');
});
