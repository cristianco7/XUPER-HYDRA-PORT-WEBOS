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
var MIN = 6e4;
function tv(mode) {
  var box = { now: 1e12, tick: null, log: [], notice: '', toast: '',
    X: { screen: 'player', playerMode: mode || 'vod', playerItem: { type: 'teleplay' } },
    x: function (e) { return e.type === 'teleplay'; },
    setInterval: function (fn) { box.tick = fn; return 1; }, clearInterval: function () { box.tick = null; },
    Yt: function (t) { box.toast = t; } };
  box.Date = { now: function () { return box.now; } };
  vm.createContext(box);
  vm.runInContext(cut('  /* Temporizador para dormir', '  /* Fin: temporizador para dormir'), box);
  box.showSleepNotice = function (t) { box.notice = t; };
  box.showSleepLabels = function () {};
  box.stopForSleep = function () { box.log.push('stop'); box.asleep = true; };
  box.wakeFromSleep = function () { box.log.push('wake'); box.asleep = false; };
  box.pass = function (ms) { box.now += ms; box.tick && box.tick(); };
  return box;
}
test('the options go 30, 60, 90, end of the episode and off', function () {
  var box = tv(), seen = [box.sleepLabel()];
  for (var i = 0; i < 5; i++) { box.nextSleep(); seen.push(box.sleepLabel()); }
  assert.deepEqual(seen, ['Dormir: No', 'Dormir: 30 min', 'Dormir: 60 min', 'Dormir: 90 min', 'Dormir: fin del episodio', 'Dormir: No']);
  assert.equal(box.tick, null);
  box.X.playerItem = { type: 'movie' };
  for (i = 0; i < 4; i++) box.nextSleep();
  assert.equal(box.sleepLabel(), 'Dormir: al terminar');
  var live = tv('live');
  for (i = 0; i < 4; i++) live.nextSleep();
  assert.equal(live.sleepLabel(), 'Dormir: No', 'a channel has no end');
});
test('it warns in the last minute and then stops', function () {
  var box = tv(); box.nextSleep();
  box.pass(20 * MIN); assert.equal(box.sleepLabel(), 'Dormir: 10 min'); assert.equal(box.notice, '');
  box.pass(9 * MIN + 15000); assert.match(box.notice, /45 s/); assert.deepEqual(box.log, []);
  box.pass(45000); assert.deepEqual(box.log, ['stop']); assert.equal(box.notice, ''); assert.equal(box.tick, null);
});
test('any key in the last minute gives 30 more minutes and does nothing else', function () {
  var box = tv(); box.nextSleep();
  assert.equal(box.sleepKey(), false, 'keys work as usual before the warning');
  box.pass(29.5 * MIN); assert.equal(box.sleepKey(), true);
  assert.equal(box.notice, ''); assert.equal(box.sleepLabel(), 'Dormir: 30 min'); assert.match(box.toast, /30/);
  assert.equal(box.sleepKey(), false);
  box.pass(29 * MIN); assert.deepEqual(box.log, []);
});
test('once stopped the first key only wakes the screen', function () {
  var box = tv(); box.nextSleep(); box.pass(30 * MIN);
  assert.equal(box.sleepKey(), true); assert.deepEqual(box.log, ['stop', 'wake']);
  assert.equal(box.sleepKey(), false);
});
test('a TV that was off when the time came does not stop on the next day', function () {
  var box = tv(); box.nextSleep(); box.pass(12 * 60 * MIN);
  assert.deepEqual(box.log, []); assert.equal(box.sleepLabel(), 'Dormir: No');
});
test('at the end of the episode it stops instead of going on', function () {
  var end = cut('  function Qn() {', '    if (index < 0 && openSeason');
  assert.ok(end.indexOf('sleepMinutes < 0') > end.indexOf('if (endPremature)'), 'a cut is not an end');
  assert.ok(end.indexOf('sleepMinutes < 0') < end.indexOf('xNextCancelled &&'));
  assert.match(cut('  function xNextCardUpdate(', '  function xNextCardPlay('), /sleepMinutes < 0 \|\|/);
  assert.match(app, /xe\.onended = function \(\) \{[\s\S]{0,260}sleepMinutes < 0/);
});
test('the remote reaches it: menu button, green key and every key first', function () {
  var keys = app.slice(app.indexOf('  function ut(e) {'));
  assert.ok(keys.indexOf('sleepKey()') < keys.indexOf('"welcome" === X.screen'));
  assert.match(keys, /404 === t/);
  assert.match(app, /"psv-btn-sleep": function/);
});
