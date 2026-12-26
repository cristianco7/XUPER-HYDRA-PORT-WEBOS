'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var mint = require('../tools/mint-seeds.js');
var now = Math.floor(Date.now() / 1000);
var seed = function (sn, token, mintedAt, exp) { return { sn: sn, userId: 'u' + sn, userToken: token, mintedAt: mintedAt, exp: exp }; };

test('minting the same session again does not give it more life', function () {
  var old = seed('a', 't1', now - 7200, now + 3600);
  var list = mint.merge([old], [seed('a', 't1', now, now + 57600)]);
  assert.equal(list.length, 1);
  assert.equal(list[0].exp, old.exp);
  assert.equal(list[0].mintedAt, old.mintedAt);
});
test('a new session of the same device replaces the old one', function () {
  var list = mint.merge([seed('a', 't1', now - 7200, now + 3600), seed('b', 't2', now - 60, now + 9000)],
    [seed('a', 't9', now, now + 57600)]);
  assert.deepEqual(list.map(function (s) { return s.sn + s.userToken; }), ['at9', 'bt2']);
  assert.equal(list[0].exp, now + 57600);
});
test('a proxy that already worked gets a second chance after one timeout', function () {
  assert.equal(mint.afterFailure({ proxied: true, made: 3, fails: 1, spare: 4, searches: 1 }, 'timeout acuñando la semilla'), 'retry');
  assert.equal(mint.afterFailure({ proxied: true, made: 3, fails: 2, spare: 4, searches: 1 }, 'timeout acuñando la semilla'), 'swap');
  assert.equal(mint.afterFailure({ proxied: true, made: 0, fails: 1, spare: 4, searches: 1 }, 'timeout acuñando la semilla'), 'swap');
  assert.equal(mint.afterFailure({ proxied: true, made: 3, fails: 1, spare: 4, searches: 1 }, 'zona bloqueada'), 'swap');
});
test('without spare proxies it looks for more instead of insisting on a dead one', function () {
  assert.equal(mint.afterFailure({ proxied: true, made: 0, fails: 2, spare: 0, searches: 1 }, 'timeout'), 'search');
  assert.equal(mint.afterFailure({ proxied: true, made: 0, fails: 2, spare: 0, searches: mint.MAX_SEARCHES }, 'timeout'), 'stop');
});
test('a direct connection keeps trying unless the region is blocked', function () {
  assert.equal(mint.afterFailure({ proxied: false, made: 0, fails: 5, spare: 0, searches: 0 }, 'timeout'), 'next');
  assert.equal(mint.afterFailure({ proxied: false, made: 0, fails: 1, spare: 0, searches: 0 }, 'portal100024'), 'stop');
});
test('each search checks proxies not checked before', function () {
  var all = []; for (var i = 0; i < 1000; i++) all.push('p' + i);
  var first = mint.pickCandidates(all), second = mint.pickCandidates(all);
  assert.equal(first.length, 300);
  assert.equal(second.length, 300);
  assert.equal(first.filter(function (p) { return second.indexOf(p) >= 0; }).length, 0);
});
