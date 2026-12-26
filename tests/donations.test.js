'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..', 'webos', 'fidelity');
var read = function (f) { return fs.readFileSync(path.join(root, f), 'utf8'); };

test('donations offer Binance, Mercado Pago and Bre-B, without PayPal', function () {
  var html = read('index.html');
  var dialog = html.slice(html.indexOf('id="dialog-donaciones"'), html.indexOf('id="dialog-addons"'));
  var methods = (dialog.match(/<\/span>[^<]+<\/div>/g) || []).map(function (m) { return m.slice(7, -6); });
  assert.deepEqual(methods, ['Binance', 'Mercado Pago', 'Bre-B']);
  var images = dialog.match(/images\/donations\/[\w-]+\.png/g);
  assert.equal(images.length, 3);
  images.forEach(function (f) { assert.ok(fs.statSync(path.join(root, f)).size > 0, f); });
  assert.match(read('js/app.js'), /Apoyá el proyecto \(Binance, Mercado Pago, Bre-B\)/);
  [html, read('js/app.js'), read('css/style.css')].forEach(function (s) { assert.doesNotMatch(s, /paypal|@cristiancogames/i); });
});

test('the donations notice shows once after each update', function () {
  var app = read('js/app.js').replace(/\r\n/g, '\n');
  var from = app.indexOf('var DONATIONS_SEEN_KEY');
  var code = app.slice(from, app.indexOf('function openDonationsDialog', from)) +
    app.slice(app.indexOf('function maybeShowDonationsNotice'), app.indexOf('/*', app.indexOf('function maybeShowDonationsNotice')));
  var store = { xuper_donations_notice_v1: '1' };
  var start = function (version) {
    var shown = 0;
    var seen = new Function('APP_VERSION', 'localStorage', 'X', 'window', 'openDonationsDialog',
      code + 'maybeShowDonationsNotice(); return donationsMarkSeen;')(
      version,
      { getItem: function (k) { return store[k] || null; }, setItem: function (k, v) { store[k] = v; } },
      { screen: 'home' }, {}, function () { shown++; });
    if (shown) seen();
    return shown;
  };
  assert.equal(start('3.1.183'), 1, 'a TV that saw the old notice sees it after updating');
  assert.equal(start('3.1.183'), 0, 'not on every start');
  assert.equal(start('3.1.184'), 1);
  store = {};
  assert.equal(start('3.1.184'), 1, 'new installs still see it');
});
