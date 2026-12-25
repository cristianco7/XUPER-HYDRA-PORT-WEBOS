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
