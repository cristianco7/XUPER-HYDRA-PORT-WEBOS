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
function element(tag, cls, text) {
  var node = { className: cls || '', textContent: text || '', children: [] };
  node.appendChild = function (c) { node.children.push(c); };
  node.removeChild = function (c) { node.children.splice(node.children.indexOf(c), 1); };
  return node;
}
var NOW = 1e12, FREEZE = 'TV en vivo: se congela o se corta', BLACK = 'TV en vivo: no abre o queda en negro';
function setup(extra) {
  var box = { Xa: {}, e: element, i: function (el) { return el; }, rt: function (el) { box.focus = el; }, Ka: String, K: function () {},
    Date: { now: function () { return box.now; } }, now: NOW, F: [], X: {}, opened: [], liveTwin: function () { return box.twin || null; },
    openReportChannel: function (n) { box.opened.push(n); }, openLiveList: function () { box.opened.push('list'); } };
  for (var k in extra) box[k] = extra[k];
  vm.createContext(box);
  vm.runInContext(cut('  /* Canales que su servidor no entrega', '  /* Fin: canales caídos') + cut('  var REPORT_REASONS = [', '  function openReportChannel(') + cut('  function xReportEvents(', '  function Ka('), box);
  return box;
}
var chv = { name: 'CHV HD', channelCode: 'a' };
function seg(ms, err) { return { k: 'ts', code: 200, len: 15e5, ms: ms, err: err || '', at: NOW - 6e4 }; }
var slow = { seg: [seg(5477), seg(4981), seg(1341, 'cortado')], hls: [{ tgt: 5 }] };

test('a channel its server does not have is reported as down', function () {
  var box = setup();
  box.noteChannelMissing(chv);
  assert.equal(box.reportVerdict(BLACK, null, []).label, 'CANAL CAIDO: CHV HD');
  assert.equal(box.reportVerdict(FREEZE + '; ' + BLACK, null, []).kind, 'down');
});
test('it is not called down when it works again, when it is old, or when many fail at once', function () {
  var box = setup();
  box.noteChannelMissing(chv);
  box.forgetChannelMissing(chv);
  assert.equal(box.reportVerdict(BLACK, null, []).kind, 'check');
  box.noteChannelMissing(chv);
  box.now += 16 * 6e4;
  assert.equal(box.reportVerdict(BLACK, null, []).kind, 'check');
  ['x', 'y', 'z'].forEach(function (c) { box.noteChannelMissing({ name: c, channelCode: c }); });
  assert.equal(box.reportVerdict(BLACK, null, []).kind, 'check', 'three portal channels may be our fault');
});
test('public channels can be many and still be their servers', function () {
  var box = setup();
  ['x', 'y', 'z', 'w'].forEach(function (c) { box.noteChannelMissing({ name: c, streamUrl: 'http://' + c + '/a.m3u8' }); });
  assert.equal(box.reportVerdict(BLACK, null, []).kind, 'down');
});
test('any other reason, or a freeze in a different channel, is always for review', function () {
  var box = setup();
  box.noteChannelMissing(chv);
  assert.equal(box.reportVerdict(BLACK + '; La app va lenta o se cierra', null, []).kind, 'check');
  assert.equal(box.reportVerdict('Película o serie: no abre o queda en negro', slow, []).kind, 'check');
  assert.equal(box.reportVerdict(FREEZE, null, [{ ev: 'congelado', ch: 'ESPN', frz: 12, at: NOW - 6e4 }]).kind, 'check');
});
test('segments that take as long to arrive as to watch mean a slow download', function () {
  var box = setup();
  assert.equal(box.reportVerdict(FREEZE, slow, []).label, 'DESCARGA LENTA');
  assert.equal(box.reportVerdict(FREEZE, { seg: [seg(700), seg(900)], hls: [{ tgt: 5 }] }, []).kind, 'check');
  assert.equal(box.reportVerdict(FREEZE, { seg: [seg(5000)], hls: [{ tgt: 5 }] }, []).kind, 'check', 'one is not enough');
  assert.equal(box.reportVerdict(FREEZE, { seg: slow.seg, hls: [{ tgt: 5 }] }, [{ ev: 'congelado', ch: 'A', frz: 600, ahead: 30, at: NOW - 6e4 }]).kind, 'check', 'frozen with video loaded is ours');
});
var refused = { live: { refused: 3, fresh: 1 }, auth: [{ code: 403, at: NOW - 6e4 }] };
function ev(name, ch, ago, more) { var o = { ev: name, ch: ch, at: NOW - ago * 1e3 }; for (var k in more) o[k] = more[k]; return o; }
var fine = [ev('zap', 'DAZN 1 HD', 191), ev('play', 'DAZN 1 HD', 191)];
test('a viewer the video server refuses, even with a new session, is told so', function () {
  var box = setup();
  assert.equal(box.reportVerdict(BLACK, refused, []).label, 'CONEXION RECHAZADA');
  assert.equal(box.reportVerdict(BLACK, { live: { refused: 3, fresh: 0 }, auth: refused.auth }, []).kind, 'check', 'the new session was not tried');
  assert.equal(box.reportVerdict(BLACK, { live: { refused: 0, fresh: 1 }, auth: refused.auth }, []).kind, 'check', 'it plays again');
  assert.equal(box.reportVerdict(BLACK, { live: refused.live, auth: [{ code: 403, at: NOW - 16 * 6e4 }] }, []).kind, 'check', 'old');
  assert.equal(box.reportVerdict('La app va lenta o se cierra', refused, []).kind, 'check');
});
test('channels that all opened and never stopped are reported as without cuts', function () {
  var box = setup(), v = box.reportVerdict(FREEZE + '; ' + BLACK, null, fine);
  assert.equal(v.label, 'SIN CORTES REGISTRADOS');
  assert.equal(v.channel, 'DAZN 1 HD');
  assert.equal(box.reportVerdict(FREEZE, slow, fine).kind, 'slow');
});
test('any trace of a failure, or no channel opened, is still for review', function () {
  var box = setup();
  [ev('congelado', 'A', 60, { frz: 3 }), ev('stall2', 'A', 60), ev('recover3', 'A', 60), ev('gone404', 'A', 60), ev('play', 'A', 60, { err: 3 }), ev('vista-stall', 'A', 60), ev('ts', 'A', 60)].forEach(function (bad) {
    assert.equal(box.reportVerdict(FREEZE, null, fine.concat([bad])).kind, 'check', bad.ev);
  });
  assert.equal(box.reportVerdict(FREEZE, null, []).kind, 'check');
  assert.equal(box.reportVerdict(FREEZE, null, [ev('play', 'A', 1000)]).kind, 'check', 'too old');
  assert.equal(box.reportVerdict(BLACK, null, fine.concat([ev('zap', 'ESPN', 60)])).kind, 'check', 'the last channel never opened');
  assert.equal(box.reportVerdict(BLACK, null, [ev('zap', 'ESPN', 90)].concat([ev('zap', 'A', 60), ev('play', 'A', 58)])).kind, 'check', 'left after 30 s without opening');
  assert.equal(box.reportVerdict(FREEZE, null, [ev('zap', 'ESPN', 62), ev('zap', 'A', 60), ev('play', 'A', 58)]).kind, 'clean', 'just passing by');
  assert.equal(box.reportVerdict(FREEZE, { live: { refused: 1 } }, fine).kind, 'check');
});
test('"something else" on its own asks for an explanation', function () {
  var box = setup();
  assert.equal(box.reportVerdict('Otro problema: Es otra cosa', null, []).label, 'SIN EXPLICACION');
  assert.equal(box.reportVerdict('Otro problema: Es otra cosa; ' + BLACK, null, []).kind, 'check');
  assert.equal(box.reportVerdict('Otro problema: No me deja iniciar sesión', null, []).kind, 'check');
});
function notice(box, reason, stats, events) {
  var ui = { panel: element('div'), back: element('div'), sent: 0 };
  box.Xa.reason = reason;
  box.xReportCheck(ui.panel, ui.back, function () { ui.sent++; }, stats, events || []);
  ui.buttons = function () { return ui.panel.children[0].children.filter(function (c) { return /focusable/.test(c.className); }); };
  return ui;
}
test('the notice offers the other signal, the list, and sending last', function () {
  var box = setup({ twin: { name: 'CHV FHD', channelCode: 'b' }, F: [chv, { name: 'CHV FHD', channelCode: 'b' }] });
  box.noteChannelMissing(chv);
  var ui = notice(box, BLACK);
  assert.deepEqual(ui.buttons().map(function (b) { return b.textContent; }), ['Ver CHV FHD', 'Elegir otro canal', 'Enviar igual']);
  assert.equal(box.focus.textContent, 'Ver CHV FHD');
  assert.equal(ui.sent, 0);
  box.focus._onMove('down'); box.focus._onMove('down'); box.focus._onMove('down');
  assert.equal(box.focus.textContent, 'Enviar igual');
  box.focus._activate();
  assert.equal(ui.sent, 1);
  assert.equal(ui.panel.children.length, 0);
  notice(box, BLACK).buttons()[0]._activate();
  notice(box, BLACK).buttons()[1]._activate();
  assert.deepEqual(box.opened, [1, 'list']);
  var back = notice(box, BLACK); back.buttons()[0]._cancel();
  assert.equal(back.panel.children.length, 0);
  assert.equal(box.focus, back.back);
});
function labels(ui) { return ui.buttons().map(function (b) { return b.textContent; }); }
test('each new notice explains itself and always lets the viewer send', function () {
  var box = setup({ F: [chv, { name: 'DAZN 1 HD', channelCode: 'd' }] }), ui = notice(box, FREEZE, null, fine);
  assert.deepEqual(labels(ui), ['Volver al canal', 'Enviar igual']);
  ui.buttons()[0]._activate();
  assert.deepEqual(box.opened, [1]);
  assert.deepEqual(labels(notice(setup(), FREEZE, null, fine)), ['Entendido', 'Enviar igual']);
  ui = notice(box, BLACK, refused);
  assert.deepEqual(labels(ui), ['Entendido', 'Enviar igual']);
  assert.match(ui.panel.children[0].children.map(function (c) { return c.textContent; }).join(' '), /VPN/);
  ui = notice(box, 'Otro problema: Es otra cosa');
  assert.deepEqual(labels(ui), ['Elegir otro motivo', 'Enviar igual']);
  ui.buttons()[0]._activate();
  assert.match(ui.panel.children[0].children[0].textContent, /Qué te pasó/);
  assert.equal(ui.sent, 0);
});
test('a report for review is sent straight away', function () {
  var ui = notice(setup(), 'Otro problema');
  assert.equal(ui.sent, 1);
  assert.equal(ui.panel.children.length, 0);
});
test('the report starts with the verdict and only a confirmed answer marks a channel', function () {
  assert.match(app, /t\.push\("RESULTADO: " \+ Ka\(Xa\.verdict\)\),\s*t\.push\("REPORTE DE SOPORTE XUPERTV"\)/);
  assert.equal(app.split('noteChannelMissing(').length - 1, 2, 'one place and the function');
  assert.match(app, /status > 0 && noteChannelMissing\(F\[X\.channel\]\);\s*liveChannelFailed\(F\[X\.channel\], !0\)/);
  assert.match(app, /noteChannelUp\(F\[X\.channel\]\), forgetChannelMissing\(F\[X\.channel\]\)/);
});
test('the network check never takes the focus from the report questions', function () {
  assert.match(cut('  function Za(t, i, n) {', '((Xa.report = a), Ja(i, n, a))'), /indexOf\("is-active"\) &&\s*-1 === t\.parentNode\.className\.indexOf\("is-asking"\) &&\s*rt\(t\)/);
});
