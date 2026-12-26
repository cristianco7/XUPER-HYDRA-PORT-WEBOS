'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
function cut(from, to) {
  var start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, 'missing ' + from);
  return app.slice(start, end);
}
var DAY = 864e5;
function tv(store) {
  var box = { store: store || {}, now: 1e12, navigator: { onLine: true },
    J: function (k, d) { return box.store[k] ? JSON.parse(box.store[k]) : d; },
    K: function (k, v) { box.store[k] = JSON.stringify(v); },
    isAdultLiveChannel: function (c) { return /xxx/i.test(c.name); },
    CURATED_DIRECTV_ESPN: [{ name: 'ESPN 3', streamUrl: 'tvplus:espn3', channelCode: 'P3' }, { name: 'ESPN 3 México', streamUrl: 'tvplus:espn3mexico', channelCode: 'P3' }] };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext('function o(e){return String(e).toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g,"");}' +
    cut('  /* Salud de los canales públicos', '  /* Fin: salud de los canales públicos'), box);
  return box;
}
var ch = function (n) { return { name: 'C' + n, streamUrl: 'http://s/' + n + '.m3u8?t=1' }; };

test('a public channel that fails is marked and goes last, keeping its number', function () {
  var box = tv(), list = [1, 2, 3, 4].map(ch);
  list.forEach(function (c, i) { c.index = i + 1; });
  assert.equal(box.noteChannelDown(list[1]), true);
  assert.equal(box.isDeadChannel({ streamUrl: 'http://s/2.m3u8?t=99' }), true, 'the changing part of the address is ignored');
  assert.deepEqual(Array.from(box.deadLast(list), function (c) { return c.index; }), [1, 3, 4, 2]);
  assert.equal(tv(box.store).isDeadChannel(list[1]), true, 'remembered after reopening');
});
test('the mark expires by itself, later each time, and goes away when it works', function () {
  var box = tv(), c = ch(1);
  [1, 3, 7, 7].forEach(function (days) {
    box.noteChannelDown(c);
    box.now += days * DAY - 1000; assert.equal(box.isDeadChannel(c), true, days + ' days');
    box.now += 2000; assert.equal(box.isDeadChannel(c), false);
  });
  box.noteChannelDown(c); box.noteChannelUp(c);
  assert.equal(box.isDeadChannel(c), false);
  box.now += DAY; box.noteChannelDown(c);
  box.now += DAY + 1; assert.equal(box.isDeadChannel(c), false, 'starts again with one day');
});
test('when several fail in a row the connection is to blame, not the channels', function () {
  var box = tv();
  box.noteChannelDown(ch(1)); box.noteChannelDown(ch(2));
  assert.equal(box.noteChannelDown(ch(3)), false);
  assert.equal(box.noteChannelDown(ch(4)), false);
  [1, 2, 3, 4].forEach(function (n) { assert.equal(box.isDeadChannel(ch(n)), false); });
  box.noteChannelUp({ channelCode: 'portal' });
  assert.equal(box.noteChannelDown(ch(5)), true);
});
test('portal channels are never marked, nor anything while offline', function () {
  var box = tv();
  assert.equal(box.noteChannelDown({ name: 'P', channelCode: 'x' }), false);
  box.navigator.onLine = false;
  assert.equal(box.noteChannelDown(ch(1)), false);
  assert.equal(box.isDeadChannel(ch(1)), false);
});
test('the same channel is found under another name', function () {
  var box = tv();
  box.notePortalChannels([{ name: 'CARACOL COL HD', channelCode: 'c1' }, { name: 'Azteca 1 HD', channelCode: 'a1' }, { name: 'WIN Sports HD', channelCode: 'w1' }, { name: 'XXX HD', channelCode: 'no' }]);
  var twin = function (name, url) { var t = box.liveTwin({ name: name, streamUrl: url || 'http://x' }); return t && (t.streamUrl || t.channelCode); };
  assert.equal(twin('ESPN 3 Latin America (1080p)'), 'tvplus:espn3');
  assert.equal(twin('ESPN 3 Latin America Mexico'), 'tvplus:espn3mexico');
  assert.equal(twin('Caracol TV (1080p)'), 'c1');
  assert.equal(twin('Azteca Uno (1080p) [Geo-blocked]'), 'a1');
  assert.equal(twin('Win Sports (1080p)'), 'w1');
  assert.equal(twin('XXX'), null); assert.equal(twin('Canal Desconocido'), null); assert.equal(twin(''), null);
  assert.equal(box.liveTwin({ name: 'Win Sports', channelCode: 'w9' }), null, 'only for public channels');
  assert.equal(box.liveTwin({ name: 'ESPN 3', streamUrl: 'tvplus:espn3', channelCode: 'P3' }).channelCode, 'P3');
  assert.equal(box.liveTwin({ name: 'ESPN 3', streamUrl: 'tvplus:espn3', channelCode: 'P3' }).streamUrl, '');
});
test('the lists, the failures and the playback use it', function () {
  assert.match(cut('  function showLoadedChannels(', '  function loadAddonCategory('), /deadLast\(/);
  assert.equal(app.split('isDeadChannel(F[').length - 1, 2, 'both channel lists show the mark');
  assert.equal(app.split('liveChannelFailed(').length - 1, 4, 'three failures and the function');
  assert.match(app, /noteLivePlaying\(\), noteChannelUp\(F\[X\.channel\]\)/);
});
test('with the notice open the remote drives the notice, and Back still closes it', function () {
  var log = [], open = true;
  var box = { DialogManager: { isOpen: function (n) { return n === 'liveTwin' && open; } }, st: function (w) { log.push(w); }, pt: function () { log.push('ok'); } };
  vm.createContext(box);
  vm.runInContext(cut('  function twinKey(', '  function useLiveTwin('), box);
  [37, 39, 13, 427].forEach(function (k) { assert.equal(box.twinKey(k, ''), true); });
  assert.deepEqual(log, ['left', 'right', 'ok'], 'channel keys do nothing');
  assert.equal(box.twinKey(461, ''), false);
  open = false;
  assert.equal(box.twinKey(39, ''), false);
});
