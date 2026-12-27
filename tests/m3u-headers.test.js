'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var service = path.join(__dirname, '..', 'webos', 'services', 'com.webosflux.xuptertv.fidelity.service');
var magis = require(path.join(service, 'magis.js'));
var UA = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0';

test('a comma inside the attributes does not break the channel name', function () {
  var list = magis.parseM3u([
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="a" tvg-logo="http://l/a.png" http-user-agent="' + UA + '" group-title="Sports",ESPN 5 Latin America (720p)',
    '#EXTVLCOPT:http-user-agent=' + UA,
    'http://a/1.m3u8'
  ].join('\n'));
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'ESPN 5 Latin America (720p)');
  assert.equal(list[0].group, 'Sports');
  assert.equal(list[0].logo, 'http://l/a.png');
  assert.equal(list[0].ua, UA);
});
test('the required browser and origin are read from either form', function () {
  var list = magis.parseM3u([
    '#EXTINF:-1 http-referrer="https://web.tv/" group-title="News",A24 (720p)', 'http://a/2.m3u8',
    '#EXTINF:-1,Uno', '#EXTVLCOPT:http-referrer=https://uno.tv/', '#EXTVLCOPT:http-user-agent=Otro/1', 'http://a/3.m3u8'
  ].join('\r\n'));
  assert.deepEqual([list[0].name, list[0].ref, list[0].ua], ['A24 (720p)', 'https://web.tv/', undefined]);
  assert.deepEqual([list[1].name, list[1].ref, list[1].ua], ['Uno', 'https://uno.tv/', 'Otro/1']);
});
test('plain lists keep giving the same channels', function () {
  var list = magis.parseM3u([
    '#EXTINF:-1 tvg-name="Dos",', 'http://a/4.m3u8',
    '#EXTINF:-1 tvg-logo="x" group-title="G",Canal, con coma', 'http://a/5.m3u8',
    '#EXTINF:-1', '#EXTGRP:Otros', 'http://a/6.m3u8',
    '#EXTINF:-1 tvg-logo="roto group-title=G,Roto', 'http://a/7.m3u8'
  ].join('\n'));
  assert.deepEqual(list.map(function (c) { return c.name; }), ['Dos', 'Canal, con coma', 'Canal 3', 'Roto']);
  assert.equal(list[2].group, 'Otros');
  assert.deepEqual(Object.keys(list[1]).sort(), ['channelCode', 'fav', 'group', 'index', 'isAddon', 'logo', 'name', 'now', 'streamUrl', 'url']);
});
test('a header the list writes wrong is never sent', function () {
  assert.deepEqual(magis.streamHeaders({ streamUa: 'Bueno/1', streamRef: 'https://web.tv/' }),
    { 'User-Agent': 'Bueno/1', Referer: 'https://web.tv/' });
  assert.deepEqual(magis.streamHeaders({}), {});
  assert.deepEqual(magis.streamHeaders({ streamUa: 'Malo\r\nX: 1', streamRef: 'ñandú ☆' }), {});
});
test('the public channel is opened with those headers', function () {
  var index = fs.readFileSync(path.join(service, 'index.js'), 'utf8');
  assert.match(index, /proxy\.add\(a, magis\.streamHeaders\(e\.payload \|\| \{\}\), 0, r, null, !0, is247, null, wantsTs\)/);
  var app = fs.readFileSync(path.join(__dirname, '..', 'webos/fidelity/js/app.js'), 'utf8');
  assert.equal(app.split('streamUa: ').length - 1, 2, 'player and preview');
});
