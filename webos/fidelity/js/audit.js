/* Observador ES5. No guarda mensajes, URLs ni payloads de Luna en su registro.
   Clasifica la gravedad y avisa a soporte sin duplicar lo que ya hace la app:
   - errores JS/promesas: la app los captura una sola vez (xNoteError) y los
     comunica con XuperAudit.error(); aquí solo se cuentan;
   - graves/crash: se envían solos al Telegram de soporte (límite de frecuencia,
     un mismo tipo como mucho cada 6 h, desactivable en Ajustes → Auditoría);
   - fallos de reproducción y de catálogo: aviso al instante y, al salir del
     reproductor, un modal "Aceptar y enviar" / "Ahora no";
   - envío manual: uno solo, Diagnóstico → "Enviar reporte", que incluye
     digest() de esta auditoría.
   El envío real lo hace la app por el método Luna sendReport (hooks.send). */
(function (w) {
  "use strict";
  var key = "xuper.audit.v1", autoKey = "xuper.audit.auto.v1",
    sentKey = "xuper.audit.sent.v1", outKey = "xuper.audit.outbox.v1",
    noticeKey = "xuper.audit.notice.v1",
    rows = [], timer = 0, volatileOnly = false, ready = false, early = [],
    profile = {}, version = "", video = null, read = null, start = 0, played = false,
    lastTime = -1, unchanged = 0, zero = 0, exitAt = 0, previous = {},
    active = false, seen = {}, session = [], hooks = {},
    failedAt = 0, failedCode = 0, lastReason = "", retrySeen = 0,
    counts = {}, pendingAsk = null, askedCount = 0, lastAskAt = 0,
    flushing = false, lastFlushAt = 0;

  /* Eventos que se envían solos. El número es cuántas veces deben ocurrir en
     la sesión antes de enviar (evita avisar por un fallo aislado). */
  var AUTO = {
    servicio_excepcion: 1, modulos_error: 1, ffmpeg_error: 1,
    luna_denegado: 1, luna_metodo: 1, servicio_timeout: 2,
    javascript: 3, promesa: 3
  };
  /* Eventos que piden confirmación al espectador antes de enviar. */
  var ASK = { reproduccion_fallida: 1, catalogo_error: 3, sesion_error: 3 };
  var ASK_TEXT = {
    reproduccion_fallida: "No se pudo reproducir el último contenido en tu TV. " +
      "Puede ser un formato o códec que tu televisor no admite, o un fallo de la fuente. " +
      "¿Quieres enviar un reporte técnico a soporte? No incluye el título ni enlaces.",
    catalogo_error: "El catálogo no está cargando bien. ¿Quieres enviar un reporte técnico " +
      "a soporte? No incluye datos personales ni enlaces.",
    sesion_error: "La sesión con el servidor está fallando. ¿Quieres enviar un reporte técnico " +
      "a soporte? No incluye datos personales ni enlaces."
  };
  var ERR_HINT = { 1: "abortado", 2: "red", 3: "decodificación", 4: "formato no soportado" };
  var HOUR = 3600000, DAY = 86400000, SAME_KIND = 6 * HOUR;

  function num(n) {
    return Math.max(0, Math.min(99999999, Math.round(Number(n) || 0)));
  }
  function label(v) {
    return /^[a-z0-9._ -]{1,36}$/i.test(String(v || "")) ? String(v) : "?";
  }
  function get(k) {
    try { return w.localStorage.getItem(k); } catch (ignore) { return null; }
  }
  function put(k, v) {
    try { w.localStorage.setItem(k, v); } catch (ignore) {}
  }
  function list(k) {
    try {
      var v = JSON.parse(get(k));
      return Array.isArray(v) ? v : [];
    } catch (ignore) { return []; }
  }
  function context() {
    try { return (read && read()) || {}; } catch (ignore) { return {}; }
  }
  function autoOn() { return get(autoKey) !== "0"; }
  function device(d) {
    if (!d) return;
    var sw = (w.screen && w.screen.width) || 0, sh = (w.screen && w.screen.height) || 0;
    profile.model = label(d.modelName || profile.model);
    profile.os = label(d.sdkVersion || d.platformVersion || d.version || profile.os);
    profile.firmware = label(d.firmwareVersion || profile.firmware);
    profile.ram = label(d.ddrSize || profile.ram);
    profile.panel = num(d.screenWidth || sw) + "x" + num(d.screenHeight || sh);
  }
  function save() {
    timer = 0;
    try {
      w.localStorage.setItem(key, JSON.stringify(rows));
      volatileOnly = false;
    } catch (ignore) { volatileOnly = true; }
  }
  function safe(fn) {
    return function () {
      try { return fn.apply(null, arguments); } catch (ignore) {}
    };
  }

  /* ---------- Reporte para soporte: sin títulos, enlaces ni tokens ---------- */
  function hhmmss(t) { return new Date(t).toTimeString().slice(0, 8); }
  function yn(v) { return v ? "sí" : "no"; }
  function summary() {
    var os = String(profile.os || "").match(/^\d{1,2}(?:\.\d{1,2})?/);
    var report = { version: version, os: os ? os[0] : "?",
      panel: parseInt(profile.panel, 10) >= 3840 ? "UHD" :
        parseInt(profile.panel, 10) >= 1920 ? "FHD" : "HD",
      avc: profile.avc, hevc: profile.hevc, counts: {} };
    session.forEach(function (r) {
      var name = r.mode + "/" + r.container + "/" + r.kind;
      if (r.kind === "video_error" || r.kind === "reproduccion_fallida")
        name += "_" + Math.min(9, r.value);
      if (/^ms_/.test(r.kind)) name += r.value < 3000 ? "_rapido" : r.value < 15000 ? "_medio" : "_lento";
      report.counts[name] = (report.counts[name] || 0) + 1;
    });
    return report;
  }
  function eventLines(n) {
    return session.slice(-n).reverse().map(function (r) {
      return hhmmss(r.at) + " " + r.mode + "/" + r.container + " " + r.kind + " " + r.value;
    });
  }
  function countsLine() {
    var c = summary().counts, k, parts = [];
    for (k in c) parts.push(k + "=" + c[k]);
    return "Resumen: " + (parts.join(" ") || "sin eventos");
  }
  /* Mensajes de error de la app ya saneados por ella (Ka): una sola fuente. */
  function appErrors() {
    var out = [];
    try { out = hooks.errors ? hooks.errors() || [] : []; } catch (ignore) {}
    return out.slice(-5).map(function (m) { return String(m).slice(0, 150); });
  }
  function report(kind, value, how) {
    var ctx = context(), lines = [], errs = appErrors();
    lines.push("SOPORTE " + how + " · " + kind + (value ? " (" + value + ")" : ""));
    lines.push("App " + version + " · servicio " + (profile.service || "?") + " · Node " + (profile.node || "?"));
    lines.push("TV " + profile.model + " · webOS " + profile.os + " · fw " + profile.firmware +
      " · " + profile.panel + " · RAM " + profile.ram);
    lines.push("AVC " + yn(profile.avc) + " · HEVC " + yn(profile.hevc) +
      (profile.heap ? " · JS " + profile.heap + " MB" : ""));
    lines.push("Modo " + (ctx.mode || "?") + "/" + (ctx.container || "-") +
      (ctx.reason ? " · motivo " + label(ctx.reason) : "") +
      (ctx.codec ? " · códec " + label(ctx.codec) : ""));
    if (video) {
      var code = num(video.error && video.error.code);
      lines.push("Vídeo " + num(video.videoWidth) + "x" + num(video.videoHeight) +
        " · readyState " + num(video.readyState) + " · network " + num(video.networkState) +
        (code ? " · error " + code + " (" + (ERR_HINT[code] || "?") + ")" : ""));
    }
    if (errs.length) {
      lines.push("", "Errores de la app:");
      lines = lines.concat(errs);
    }
    lines.push("", "Últimos eventos:");
    lines = lines.concat(eventLines(14));
    lines.push("", countsLine());
    return lines.join("\n").slice(0, 3500);
  }
  /* Resumen para el reporte de Diagnóstico (que ya trae TV, webOS y errores
     de la app): solo lo que aporta la auditoría. */
  function digest() {
    var lines = ["AUDITORÍA: envío automático " + (autoOn() ? "activado" : "desactivado") +
      " · " + session.length + " eventos en esta sesión · AVC " + yn(profile.avc) +
      " · HEVC " + yn(profile.hevc)];
    lines = lines.concat(eventLines(10).map(function (l) { return "  " + l; }));
    lines.push("  " + countsLine());
    return lines.join("\n");
  }

  /* ---------- Envío: cola de reintento y límite de frecuencia ---------- */
  function budget(kind) {
    var now = Date.now(), sent = list(sentKey).map(function (e) {
      return typeof e === "number" ? { t: e, k: "" } : e;
    }).filter(function (e) {
      return e && typeof e.t === "number" && now - e.t < DAY;
    });
    var hour = sent.filter(function (e) { return now - e.t < HOUR; }).length;
    var same = sent.some(function (e) { return e.k === kind && now - e.t < SAME_KIND; });
    if (hour >= 3 || sent.length >= 8 || same) return false;
    sent.push({ t: now, k: kind });
    put(sentKey, JSON.stringify(sent));
    return true;
  }
  function enqueue(text) {
    var q = list(outKey).filter(function (i) {
      return i && typeof i.text === "string" && Date.now() - i.at < 2 * DAY;
    });
    q.push({ at: Date.now(), text: text });
    put(outKey, JSON.stringify(q.slice(-3)));
  }
  function deliver(text, done) {
    if (!hooks.send) { if (done) done(false); return; }
    var finished = false;
    var finish = safe(function (ok) {
      if (finished) return;
      finished = true;
      if (!ok) enqueue(text);
      if (done) done(!!ok);
    });
    try { hooks.send(text, finish); } catch (ignore) { finish(false); }
  }
  function flush() {
    var q = list(outKey), item;
    if (flushing || !hooks.send || !q.length) return;
    flushing = true;
    lastFlushAt = Date.now();
    item = q.shift();
    put(outKey, JSON.stringify(q));
    var finished = false;
    var finish = safe(function (ok) {
      if (finished) return;
      finished = true;
      flushing = false;
      if (!ok) {
        q = list(outKey);
        q.unshift(item);
        put(outKey, JSON.stringify(q.slice(0, 3)));
      } else if (q.length) setTimeout(safe(flush), 2000);
    });
    try { hooks.send(item.text, finish); } catch (ignore) { finish(false); }
  }
  function autoSend(kind, value) {
    if (!autoOn() || !hooks.send || !budget(kind)) return;
    deliver(report(kind, value, "AUTO"));
  }
  function queueAsk(kind, value) {
    if (pendingAsk || askedCount >= 3 || !hooks.ask) return;
    pendingAsk = { kind: kind, value: value };
    if (hooks.toast) hooks.toast(kind === "reproduccion_fallida" ?
      "No se pudo reproducir. Al salir podrás enviar un reporte a soporte." :
      "Hay un problema técnico. Podrás enviar un reporte a soporte.");
  }
  function triage(kind, value) {
    counts[kind] = (counts[kind] || 0) + 1;
    if (AUTO[kind] && counts[kind] === AUTO[kind]) autoSend(kind, value);
    else if (ASK[kind] && counts[kind] === ASK[kind]) queueAsk(kind, value);
  }
  function askNow(ctx) {
    if (!pendingAsk || !hooks.ask || ctx.screen === "player" || ctx.dialog ||
      Date.now() - lastAskAt < 300000) return;
    var p = pendingAsk;
    if (hooks.ask(ASK_TEXT[p.kind] || ASK_TEXT.catalogo_error, safe(function () {
      deliver(report(p.kind, p.value, "CONFIRMADO"), function (ok) {
        if (hooks.toast) hooks.toast(ok ? "Reporte enviado a soporte. ¡Gracias!" :
          "No se pudo enviar ahora; se reintentará solo.");
      });
    }))) {
      pendingAsk = null;
      askedCount++;
      lastAskAt = Date.now();
    }
  }

  /* ---------- Registro ---------- */
  function record(kind, value, once) {
    if (once && seen[kind]) return;
    if (once) seen[kind] = true;
    var ctx = context(), v = video || {};
    rows.push({
      at: Date.now(), version: version, kind: kind, value: num(value),
      mode: ctx.mode || "app", container: ctx.container || "-",
      width: num(v.videoWidth), height: num(v.videoHeight),
      ready: num(v.readyState), network: num(v.networkState)
    });
    if (rows.length > 120) rows.shift();
    session.push(rows[rows.length - 1]);
    if (session.length > 120) session.shift();
    if (!timer) timer = setTimeout(save, 1500);
    triage(kind, value);
  }
  /* Punto único de entrada de errores JS: lo llama xNoteError de la app.
     Antes de init() se guardan en espera para no perder fallos del arranque. */
  function error(tag) {
    var kind = tag === "promise" ? "promesa" : "javascript";
    if (!ready) {
      if (early.length < 10) early.push(kind);
      return;
    }
    record(kind, 0);
  }
  function sample() {
    if (!video) return;
    var ctx = context(), n = video.currentTime;
    if (ctx.exit && ctx.exit.at > exitAt) {
      exitAt = ctx.exit.at;
      record(/timeout/.test(ctx.exit.reason) ? "fluido_timeout" : "fluido_salida", ctx.exit.frames);
    }
    /* Cambios automáticos de modo (la app decide sola pasar a Fluido o volver a Normal). */
    if ((ctx.reason || "") !== lastReason) {
      lastReason = ctx.reason || "";
      if (/^auto_(error|novideo|audio)$/.test(lastReason)) record("modo_" + lastReason, 0);
    }
    if (ctx.retryAt && ctx.retryAt > retrySeen) {
      retrySeen = ctx.retryAt;
      record("fluido_no_respondio", 0);
    }
    /* Fallo final de reproducción: hubo error del <video>, no se recuperó en
       6 s (ningún reintento ni cambio de modo lo arregló) y la app mostró error. */
    if (failedAt && Date.now() - failedAt >= 6000 && ctx.error) {
      failedAt = 0;
      if (ctx.mode !== "live") record("reproduccion_fallida", failedCode, true);
    }
    if (!get(noticeKey) && ctx.screen === "home" && autoOn() && hooks.toast) {
      put(noticeKey, "1");
      hooks.toast("XuperTV envía fallos graves a soporte (sin datos personales). " +
        "Puedes desactivarlo en Ajustes → Auditoría.");
    }
    askNow(ctx);
    if (!active || document.hidden || video.ended || !ctx.visible) return;
    if (!played && Date.now() - start >= 15000) record("inicio_lento", 15, true);
    if (video.paused || video.seeking || !played) {
      unchanged = zero = 0;
      return;
    }
    unchanged = n === lastTime ? unchanged + 1 : 0;
    lastTime = n;
    if (unchanged >= 3) record("sin_avance", unchanged * 4, true);
    zero = !video.videoWidth || ctx.frames === 0 ? zero + 1 : 0;
    if (zero >= 3) record("posible_sin_imagen", zero * 4, true);
    if (ctx.dropped > 0 && !seen.descartados) record("descartados", ctx.dropped, true);
    if (w.performance && w.performance.memory)
      profile.heap = num(w.performance.memory.usedJSHeapSize / 1048576);
  }
  function service(method, err, data, ms) {
    if (!ready || method === "sendReport") return;
    var d = data || {}, ps = d.proxyStats, k, diff, text = String(err || d.errorText || "");
    if (err || d.returnValue === false) {
      var code = text.match(/portal\d{6}|aaa\d{6}|\b[45]\d\d\b/i);
      record(/denied|permission/i.test(text) ? "luna_denegado" :
        /unknown method/i.test(text) ? "luna_metodo" :
        /tiempo|timeout|no respondi/i.test(text) ? "servicio_timeout" :
        /home|search|detail|liveChannels|liveCategories/.test(method) ? "catalogo_error" :
        /prewarm|setSession/.test(method) ? "sesion_error" :
        /resolve/.test(method) ? "fuente_error" : "servicio_error",
        code ? code[0].replace(/\D/g, "") : 0);
    }
    if (/^(resolveSmooth|resolveLive|resolve|home|ping)$/.test(method))
      record("ms_" + method, ms);
    if (method === "ping" && data) {
      profile.node = label(d.node);
      profile.service = label(d.version);
      if (d.auditExceptions > (previous.exceptions || 0))
        record("servicio_excepcion", d.auditExceptions - (previous.exceptions || 0));
      previous.exceptions = num(d.auditExceptions);
      if (d.loadErrors && Object.keys(d.loadErrors).length) record("modulos_error", Object.keys(d.loadErrors).length);
      if (d.relayAvailable === false) record("ffmpeg_error");
      if (d.session && d.session.lastError) record("sesion_error");
      /* El servicio respondió: es buen momento para reenviar lo que quedó en cola. */
      if (Date.now() - lastFlushAt > 60000) flush();
    }
    if (method === "netdiag" && d.verdict && d.verdict !== "ok") record("red_aviso");
    if (ps) {
      for (k in { errors: 1, timeouts: 1, badStatus: 1 }) {
        diff = num(ps[k]) - (previous[k] || 0);
        if (diff > 0) record("cdn_" + k, diff);
        previous[k] = num(ps[k]);
      }
      if (ps.hls && ps.hls.length) {
        var h = ps.hls[ps.hls.length - 1];
        if (h.at !== previous.at) {
          previous.at = h.at;
          if (h.l247 && h.out < 3 || !h.l247 && !h.end && h.out !== h.segs)
            record("hls_aviso", h.out);
        }
      }
    }
  }
  function listen(target, name, fn) {
    try { if (target && target.addEventListener) target.addEventListener(name, fn, false); } catch (ignore) {}
  }
  function init(v, ctxFn, h) {
    if (ready) return;
    version = v;
    read = ctxFn;
    hooks = h || {};
    video = document.getElementById("player-video");
    try {
      var saved = JSON.parse(w.localStorage.getItem(key));
      if (Array.isArray(saved)) rows = saved.filter(function (r) {
        return r && typeof r.kind === "string" && typeof r.at === "number";
      }).slice(-120);
    } catch (ignore) {}
    device({});
    try { device(JSON.parse(w.PalmSystem.deviceInfo)); } catch (ignore2) {}
    try {
      profile.avc = !!(video && video.canPlayType('video/mp4; codecs="avc1.42E01E"'));
      profile.hevc = !!(video && video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"'));
    } catch (ignore3) {}
    listen(w, "pagehide", save);
    listen(document, "visibilitychange", safe(function () {
      unchanged = zero = 0;
      if (document.hidden) save();
    }));
    listen(video, "loadstart", safe(function () {
      start = Date.now();
      active = true;
      played = false;
      seen = {};
      unchanged = zero = 0;
      lastTime = -1;
      failedAt = 0;
      record("inicio");
    }));
    listen(video, "playing", safe(function () {
      if (active && !played) record("ms_reproduccion", Date.now() - start);
      played = true;
      failedAt = 0;
      unchanged = 0;
    }));
    listen(video, "waiting", safe(function () {
      if (played && !video.seeking) record("espera", video.readyState);
    }));
    listen(video, "error", safe(function () {
      active = false;
      failedCode = num(video.error && video.error.code);
      failedAt = Date.now();
      record("video_error", failedCode);
    }));
    listen(video, "emptied", function () { active = false; });
    setInterval(safe(sample), 4000);
    setTimeout(safe(flush), 30000);
    ready = true;
    record("apertura");
    var pending = early;
    early = [];
    pending.forEach(function (kind) { record(kind, 0); });
  }
  function panel(box, make, position) {
    var page = 0, confirm = "", until = 0, auto;
    function add(cls, text, x, y, width, height) {
      var el = make("div", cls, text);
      box.appendChild(position(el, x, y, width, height));
      return el;
    }
    var header = add("dg-summary", "", 52, 112, 1380, 78);
    var log = add("dg-report", "", 52, 298, 1320, 380);
    var info = add("dg-foot", "", 52, 745, 1380, 140);
    function draw() {
      var lines = [], total = Math.max(1, Math.ceil(rows.length / 9));
      page = (page + total) % total;
      header.textContent = profile.model + " · webOS " + profile.os + " · firmware " +
        profile.firmware + " · " + profile.panel + " · RAM " + profile.ram +
        " · Node " + (profile.node || "?") + " · servicio " + (profile.service || "?") +
        "\nAVC " + (profile.avc ? "sí" : "?") + " · HEVC " + (profile.hevc ? "sí" : "?") +
        (profile.heap ? " · JS " + profile.heap + " MB" : "") +
        " · " + rows.length + "/120 eventos · página " + (page + 1) + "/" + total +
        (volatileOnly ? " · solo en memoria" : "");
      header.style.whiteSpace = "pre-line";
      lines.push("Fecha y hora      App       Modo/formato     Evento y valor      Vídeo   RS/NS");
      rows.slice().reverse().slice(page * 9, page * 9 + 9).forEach(function (r) {
        var date = new Date(r.at);
        lines.push((date.getMonth() + 1) + "/" + date.getDate() + " " +
          date.toTimeString().slice(0, 8) + "  " + r.version + "  " + r.mode + "/" +
          r.container + "  " + r.kind + " " + r.value + "  " + r.width + "x" + r.height +
          "  " + r.ready + "/" + r.network);
      });
      log.textContent = lines.join("\n");
      info.textContent = "Registro local. RS/NS indican estado de vídeo y red. Los tiempos ms_ están en milisegundos. " +
        (autoOn() ? "Los fallos graves se envían solos a soporte (Telegram), sin títulos ni enlaces. " :
          "Envío automático desactivado: solo se envía si tú lo confirmas. ") +
        "Para enviar un reporte completo usa Diagnóstico → Enviar reporte (incluye esta auditoría).";
    }
    function button(title, left, action) {
      var b = add("dg-btn focusable", title, left, 204, 262, 64);
      b._activate = safe(action);
      return b;
    }
    function ask(name, message) {
      if (confirm === name && Date.now() < until) { confirm = ""; return true; }
      confirm = name;
      until = Date.now() + 12000;
      info.textContent = message + " Pulsa otra vez en 12 s para confirmar.";
      return false;
    }
    function autoLabel() { return "Envío auto: " + (autoOn() ? "Sí" : "No"); }
    button("Más recientes", 52, function () { confirm = ""; page = 0; draw(); });
    button("Página siguiente", 326, function () { confirm = ""; page++; draw(); });
    button("Borrar registro", 600, function () {
      if (!ask("clear", "Se borrarán los eventos locales de auditoría.")) return;
      rows = []; session = []; page = 0;
      save(); draw();
    });
    auto = button(autoLabel(), 874, function () {
      confirm = "";
      put(autoKey, autoOn() ? "0" : "1");
      auto.textContent = autoLabel();
      draw();
    });
    box.updateAudit = safe(function () { if (!confirm) draw(); });
    box.refreshAudit = safe(function () { confirm = ""; page = 0; draw(); });
    return box;
  }
  w.XuperAudit = {
    init: safe(init), service: safe(service), device: safe(device),
    error: safe(error), digest: safe(digest), panel: panel
  };
})(window);
