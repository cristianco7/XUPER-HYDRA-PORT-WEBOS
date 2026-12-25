'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', 'webos', 'fidelity');
var app = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
var html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function between(from, to) {
  var start = app.indexOf(from);
  var end = app.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, 'missing block ' + from);
  return app.slice(start, end);
}

function sandbox(source, extra) {
  var box = extra || {};
  vm.createContext(box);
  vm.runInContext(source, box);
  return box;
}

var fold = between('  function o(e) {', '  var s = [');

test('any scroll, wheel included, asks for the posters that came into view', function () {
  var asked = 0;
  var box = sandbox(between('  function loadPostersOnScroll(', '  function wt('), {
    Ct: null, wt: function () { asked++; box.Ct = 1; }
  });
  box.loadPostersOnScroll();
  box.loadPostersOnScroll();
  assert.equal(asked, 1, 'a long scroll does not keep pushing the load back');
  box.Ct = null;
  box.loadPostersOnScroll();
  assert.equal(asked, 2);
  assert.match(app, /addEventListener\("scroll", loadPostersOnScroll, !0\)/);
});

test('only a machine with memory to spare keeps every poster', function () {
  var source = between('  function hasRoomyMemory(', '  function loadPostersOnScroll(');
  var ask = function (nav) { return sandbox(source, { window: { navigator: {} } }).hasRoomyMemory(nav); };
  assert.equal(ask({ deviceMemory: 8 }), true);
  assert.equal(ask({ deviceMemory: 2 }), false);
  assert.equal(ask({}), false);
  assert.equal(ask({ deviceMemory: 8, userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV)' }), false);
});

test('words match in any order, with or without accents and symbols', function () {
  var box = sandbox(fold + between('  function searchWords(', '  function Pa()'));
  var score = function (title, query, alias) {
    return box.searchScore({ title: title, alias: alias }, query);
  };
  var hp = 'Harry Potter y la piedra filosofal';
  assert.ok(score(hp, 'piedra harry') > 0);
  assert.ok(score('Spider-Man: Sin camino a casa', 'spider man') > 0);
  assert.ok(score('Pokémon', 'pokemon') > 0);
  assert.ok(score('El niño', 'niño') > 0);
  assert.ok(score('Otra', 'sorcerer', 'The Sorcerer') > 0);
  assert.equal(score(hp, 'piedra batman'), 0);
  assert.equal(score(hp, '   '), 0);
  assert.ok(score('Harry', 'harry') > score('Harry Potter', 'harry'));
  assert.ok(score('Harry Potter', 'harry') > score('Conociendo a Harry', 'harry'));
  assert.ok(score('Harry Potter', 'harry potter') > score('Potter, Harry', 'harry potter'));
});

function results() {
  function classes() {
    var set = {};
    return { add: function (c) { set[c] = 1; }, remove: function (c) { delete set[c]; }, contains: function (c) { return !!set[c]; } };
  }
  var grid = { children: [], scrollTop: 0, clientHeight: 900, scrollHeight: 0, appendChild: function (c) { grid.children.push(c); } };
  var box = {
    X: { screen: 'search', searchQuery: 'a', focus: null },
    pe: { classList: classes() }, ue: { classList: classes() }, ve: { classList: classes() }, he: grid,
    loads: 0, title: {}, count: {}, emptyTitle: {},
    t: function (id) { return { 'search-title': box.title, 'search-count': box.count, 'search-empty-title': box.emptyTitle }[id]; },
    a: function (el) { el.children = []; },
    T: function (item) { return item; },
    ka: function (item, index) {
      var poster = { item: item };
      return { index: index, poster: poster, querySelector: function () { return poster; } };
    },
    n: function () { return null; }, ot: function () { return null; }, rt: function () {},
    wt: function () { box.loads++; }
  };
  return sandbox(between('  var SEARCH_BATCH', '  function Va()'), box);
}
function titles(count, from) {
  var out = [];
  for (var i = 0; i < count; i++) out.push({ id: String((from || 0) + i) });
  return out;
}

test('results load their posters and keep growing instead of being paged', function () {
  var box = results();
  box.qa(titles(45));
  assert.equal(box.he.children.length, 20);
  assert.ok(box.loads > 0, 'posters were requested');
  assert.equal(box.count.textContent, '45 títulos');
  box.he.children[5].poster._onFocus();
  assert.equal(box.he.children.length, 20, 'nothing extra while far from the end');
  box.he.children[12].poster._onFocus();
  assert.equal(box.he.children.length, 40);
  box.he.scrollHeight = 2000;
  box.he.scrollTop = 1000;
  box.he.onscroll();
  assert.equal(box.he.children.length, 45);
  assert.deepEqual(box.he.children.map(function (c) { return c.index; }).slice(-2), [43, 44]);
});

test('late portal results are added without redrawing what is on screen', function () {
  var box = results();
  var first = titles(3);
  box.qa(first);
  var drawn = box.he.children[0];
  box.qa(first.concat(titles(4, 100)), true);
  assert.equal(box.he.children[0], drawn);
  assert.equal(box.he.children.length, 7);
  assert.equal(box.count.textContent, '7 títulos');
});

test('an empty list says whether it is still looking', function () {
  var box = results();
  box.X.searching = true;
  box.qa([]);
  assert.equal(box.emptyTitle.textContent, 'Buscando…');
  box.X.searching = false;
  box.qa([]);
  assert.match(box.emptyTitle.textContent, /No encontramos/);
  assert.equal(box.count.textContent, '');
});

test('the keyboard has every letter once, the numbers and labelled actions', function () {
  var box = sandbox(between('  var SEARCH_KEYS', '  function _a()'));
  assert.equal(box.SEARCH_KEYS.join(''), 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ1234567890');
  var screen = between('  function _a()', '  function ka(');
  assert.match(screen, /"Espacio"/);
  assert.match(screen, /"Borrar"/);
  assert.match(screen, /"Limpiar"/);
  assert.doesNotMatch(screen, /Feedback/);
  var markup = html.slice(html.indexOf('id="screen-search"'), html.indexOf('id="screen-section"'));
  assert.doesNotMatch(markup, /Actualizar|Total:/);
});

test('closing a notice with nothing to return to falls back to a visible control', function () {
  var box = sandbox(between('  function firstFocusable()', '  function smoothScroll('), {
    it: function () { return ['first', 'second']; }
  });
  assert.equal(box.firstFocusable(), 'first');
  box.it = function () { return []; };
  assert.equal(box.firstFocusable(), null);
});
