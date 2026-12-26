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
function pin(saved) {
  var box = { Q: { id: 'TV-1', adultPin: saved || '' }, $: 'p', K: function () {}, title: '', error: '', closed: 0, done: 0 };
  vm.createContext(box);
  vm.runInContext(cut('  /* Clave de contenido adulto', '  /* Fin: clave de contenido adulto'), box);
  box.showPin = function (title, typed, error) { box.title = title; box.typed = typed; box.error = error; };
  box.closePin = function () { box.closed++; box.pinState = null; };
  box.type = function (text) { text.split('').forEach(function (d) { box.pinDigit(Number(d)); }); };
  return box;
}
test('the first time the key is created twice before enabling', function () {
  var box = pin(); box.unlockAdult(function () { box.done++; });
  assert.match(box.title, /Crea/); box.type('1234');
  assert.match(box.title, /Repite/); assert.equal(box.done, 0);
  box.type('1235'); assert.match(box.error, /No coincide/); assert.equal(box.done, 0);
  box.type('1234'); assert.equal(box.done, 1); assert.equal(box.closed, 1);
  assert.ok(box.Q.adultPin); assert.equal(String(box.Q.adultPin).indexOf('1234'), -1, 'not stored as typed');
});
test('later the key is asked, and a wrong one never enables', function () {
  var box = pin(); box.unlockAdult(function () {}); box.type('12341234');
  var kid = pin(box.Q.adultPin); kid.unlockAdult(function () { kid.done++; });
  assert.match(kid.title, /Escribe/);
  kid.type('0000'); assert.equal(kid.done, 0); assert.match(kid.error, /incorrecta/); assert.equal(kid.typed, 0);
  kid.type('12'); kid.pinErase(); assert.equal(kid.typed, 1); kid.type('234'); assert.equal(kid.done, 1);
});
test('changing the key asks for the current one first', function () {
  var box = pin(); box.changePin(function () {}); box.type('11111111');
  var old = box.Q.adultPin; box.changePin(function () { box.done++; });
  assert.match(box.title, /actual/); box.type('9999'); assert.equal(box.Q.adultPin, old);
  box.type('1111'); box.type('22222222');
  assert.equal(box.done, 1); assert.notEqual(box.Q.adultPin, old);
});
test('the switch only turns on through the key', function () {
  var panel = cut('(ze.parent = (function', '(ze.display = (function');
  assert.match(panel, /X\.adultEnabled \? setAdult\(!1\) : unlockAdult\(/);
});

function last(options) {
  var o = options || {};
  var box = { X: { screen: 'home', tab: 0, channel: 0, adultEnabled: !!o.adult, playback: { openLive: o.off ? 0 : 1 } },
    Q: { liveChannel: o.key || 'k2', liveLast: o.saved || null }, opened: [], F: o.list || [{ k: 'k1' }, { k: 'k2', name: 'Dos' }],
    liveChannelKey: function (c) { return c.k || c.streamUrl; }, isAdultLiveChannel: function (c) { return !!c.adult; },
    DialogManager: { isOpen: function () { return !!o.dialog; } }, Yr: function (m) { box.opened.push(m + box.X.channel); } };
  vm.createContext(box);
  vm.runInContext(cut('  /* Abrir la app en el último canal', '  /* Fin: abrir en el último canal'), box);
  return box;
}
test('with the option on, the app opens the last channel once', function () {
  var box = last(); box.openLastLive(); box.openLastLive();
  assert.deepEqual(box.opened, ['live1']);
  assert.deepEqual(last({ off: true }).opened, []);
  var off = last({ off: true }); off.openLastLive(); assert.deepEqual(off.opened, []);
});
test('it waits for the list and the home screen, and gives up if the viewer moves', function () {
  var box = last({ list: [{ k: 'k1' }] }); box.openLastLive(); assert.deepEqual(box.opened, []);
  box.F.push({ k: 'k2' }); box.X.screen = 'welcome'; box.openLastLive(); assert.deepEqual(box.opened, []);
  box.X.screen = 'home'; box.openLastLive(); assert.deepEqual(box.opened, ['live1']);
  var moved = last(); moved.lastLiveOver = true; moved.openLastLive(); assert.deepEqual(moved.opened, []);
  var busy = last({ dialog: true }); busy.openLastLive(); assert.deepEqual(busy.opened, []);
});
test('a public channel opens even though the portal list does not have it', function () {
  var box = last({ key: 'm3u_5', saved: { name: 'A24', streamUrl: 'http://a24', channelCode: 'm3u_5' } });
  box.openLastLive();
  assert.deepEqual(box.opened, ['live2']); assert.equal(box.F[2].name, 'A24');
});
test('a hidden adult channel is not opened', function () {
  var box = last({ list: [{ k: 'k2', adult: true }] }); box.openLastLive(); assert.deepEqual(box.opened, []);
});
test('every key counts as moving, and the choice is saved with the rest', function () {
  assert.match(app.slice(app.indexOf('  function ut(e) {'), app.indexOf('  function ut(e) {') + 900), /lastLiveOver = !0/);
  assert.match(cut('      playback: {', '      crOn'), /openLive: 0/);
  assert.match(cut('  function rememberLiveChannel(', '  /* Canal anterior y número directo'), /Q\.liveLast = /);
});
