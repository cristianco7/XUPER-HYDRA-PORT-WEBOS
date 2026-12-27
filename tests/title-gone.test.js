'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var app = fs.readFileSync(path.join(__dirname, '..', 'webos/fidelity/js/app.js'), 'utf8');
function message(error, series) {
  var start = app.indexOf('  function resolveErrorText('), end = app.indexOf('  /* Fin: texto del error', start);
  assert.ok(start > 0 && end > start, 'missing resolveErrorText');
  var box = { x: function () { return series; } };
  vm.createContext(box);
  vm.runInContext(app.slice(start, end), box);
  return box.resolveErrorText({}, error);
}
test('a title the portal no longer has is explained without codes', function () {
  var gone = 'v10/startPlayVOD -> portal100008 节目不存在';
  assert.equal(message(gone, true), 'Este capítulo ya no está disponible en el servidor. Prueba con otro.');
  assert.equal(message(gone, false), 'Esta película ya no está disponible en el servidor. Prueba con otra.');
});
test('other errors keep their detail', function () {
  assert.equal(message('timeout', true), 'No se pudo resolver el título: timeout');
  assert.equal(message('', false), 'No se pudo resolver el título');
});
test('the player uses it and the report keeps the original error', function () {
  assert.match(app, /logVod\("sin señal", Ka\(svcError \|\| ""\)\),\s*\(X\.streamError = resolveErrorText\(e, svcError\)\)/);
});
