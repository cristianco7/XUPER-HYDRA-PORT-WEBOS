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
function run(answers) {
  var shown = [], pings = 0;
  var box = {
    APP_VERSION: '3.1.180', X: { screen: 'home' }, document: { hidden: false },
    window: { DialogManager: { isOpen: function () { return false; } } },
    setTimeout: function (fn) { pings < 5 && fn(); },
    P: function (method, _p, cb) { assert.equal(method, 'ping'); var a = answers[Math.min(pings++, answers.length - 1)]; a ? cb(null, { version: a }) : cb('sin respuesta'); },
    openStaleServiceDialog: function (v) { shown.push(v); }
  };
  vm.createContext(box);
  vm.runInContext(cut('  function aa(', '  function na(') + cut('  function serviceIsOlder(', '  function openStaleServiceDialog('), box);
  box.checkStaleService();
  return shown;
}

test('an old service left running after an update is reported once', function () {
  assert.deepEqual(run(['3.1.6', '3.1.6']), ['3.1.6']);
});
test('no notice when versions match, the service is newer, just restarting or silent', function () {
  assert.deepEqual(run(['3.1.180']), []);
  assert.deepEqual(run(['3.1.181']), []);
  assert.deepEqual(run(['3.1.179', '3.1.180']), []);
  assert.deepEqual(run([null]), []);
});
test('the support report names the old service and what to do', function () {
  var line = cut('t.push("Versión: "', 'Xa.reason');
  assert.match(line, /serviceIsOlder\(e\.version\)/);
  assert.match(line, /SERVICIO DESACTUALIZADO/);
});
