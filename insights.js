// Shared analysis helpers (extension + phone): zone summary and advice, impact tracking of sent contests,
// duplicate guard, short history of cells and recurring morning peaks. No network, no storage here.
(function (g) {
  'use strict';
  var MARKS = [15, 30, 60], MARK_WINDOW = 25 * 60000, HIST_MIN = 180, HIST_GAP = 150000;

  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function km(a, b) {
    var r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * 6371 * Math.asin(Math.sqrt(s));
  }
  function cen(h) {
    var ring = h && h.boundary && h.boundary.coordinates && h.boundary.coordinates[0]; if (!ring || !ring.length) return null;
    var x = 0, y = 0; ring.forEach(function (p) { x += p[0]; y += p[1]; }); return { lat: y / ring.length, lng: x / ring.length };
  }
  function localDay(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  // ---- summary of a set of cells ----
  function sumCells(list) {
    var o = { cells: list.length, score: 0, active: 0, accepted: 0, avail: 0, unavail: 0, unfulfilled: 0, eta: 0 }, uw = 0, un = 0, ue = 0, uc = 0, ec = 0;
    list.forEach(function (h) {
      var a = num(h.activeRequests);
      o.score = Math.max(o.score, num(h.score)); o.active += a; o.accepted += num(h.acceptedRequests); o.avail += num(h.availableDrivers); o.unavail += num(h.unavailableDrivers);
      if (h.unfulfilledRatio != null) { uw += num(h.unfulfilledRatio) * a; un += a; ue += num(h.unfulfilledRatio); uc++; }
      if (h.etaStress != null) { o.eta += num(h.etaStress); ec++; }
    });
    o.unfulfilled = un > 0 ? uw / un : (uc ? ue / uc : 0); o.eta = ec ? o.eta / ec : 0; o.gap = o.active - o.avail;
    return o;
  }
  function aggregate(hexes, pt, rKm) {
    return sumCells((hexes || []).filter(function (h) { var c = cen(h); return c && km(pt, c) <= rKm; }));
  }
  function level(a) {
    if (!a || !a.cells) return 'none';
    if (a.unfulfilled >= 0.5 || a.gap >= 5 || a.score >= 100) return 'high';
    if (a.gap > 0 || a.unfulfilled >= 0.25 || a.score >= 70) return 'mid';
    return 'low';
  }
  // several selected cells -> one point and a radius that covers them (never below 2 km)
  function combine(list) {
    var a = sumCells(list), w = 0, la = 0, ln = 0, pts = [];
    list.forEach(function (h) { var c = cen(h); if (!c) return; var s = Math.max(1, num(h.score)); w += s; la += c.lat * s; ln += c.lng * s; pts.push(c); });
    if (!w) return null;
    var center = { lat: la / w, lng: ln / w }, far = 0; pts.forEach(function (p) { far = Math.max(far, km(center, p)); });
    a.center = center; a.radius = Math.max(2, Math.ceil((far + 0.5) * 2) / 2);
    return a;
  }

  // ---- impact of contests ----
  function upliftOf(c) {
    var s = c && c.sent; if (!s || !s.before || !s.after) return null;
    var a = s.after.m30 || s.after.m15 || s.after.m60; if (!a) return null;
    return a.avail - s.before.avail;
  }
  function measureDue(state, hexes, now) {
    var changed = false;
    (state.contests || []).forEach(function (c) {
      var s = c.sent; if (!s || !s.before || !s.ts || c.lat == null || c.lng == null) return;
      s.after = s.after || {};
      MARKS.forEach(function (m) {
        var k = 'm' + m; if (s.after[k]) return; var due = s.ts + m * 60000; if (now < due || now > due + MARK_WINDOW) return;
        var a = aggregate(hexes, { lat: +c.lat, lng: +c.lng }, num(c.radius) || 2); a.ts = now; s.after[k] = a; changed = true;
      });
    });
    return changed;
  }
  function hasPending(state, now) {
    return (state.contests || []).some(function (c) {
      var s = c.sent; if (!s || !s.before || !s.ts) return false; var af = s.after || {};
      return MARKS.some(function (m) { return !af['m' + m] && now <= s.ts + m * 60000 + MARK_WINDOW; });
    });
  }
  // ---- impact of notification-only sends: same 15/30/60 minute marks, plus a control (all cells OUTSIDE the radius) so the normal drift of the hour is not credited to the notification ----
  function snap(hexes, pt, rKm) {
    var inn = [], out = [];
    (hexes || []).forEach(function (h) { var c = cen(h); if (!c) return; (km(pt, c) <= rKm ? inn : out).push(h); });
    var a = sumCells(inn), o = sumCells(out); a.ctl = { avail: o.avail, active: o.active, unfulfilled: o.unfulfilled, cells: o.cells };
    return a;
  }
  function measureNotifs(list, hexes, now) {
    var changed = false;
    (list || []).forEach(function (x) {
      if (!x || !x.before || !x.ts || x.lat == null || x.lng == null) return;
      x.after = x.after || {};
      MARKS.forEach(function (m) {
        var k = 'm' + m; if (x.after[k]) return; var due = x.ts + m * 60000; if (now < due || now > due + MARK_WINDOW) return;
        var a = snap(hexes, { lat: +x.lat, lng: +x.lng }, num(x.radius) || 2); a.ts = now; x.after[k] = a; changed = true;
      });
    });
    return changed;
  }
  function hasPendingNotifs(list, now) {
    return (list || []).some(function (x) {
      if (!x || !x.before || !x.ts) return false; var af = x.after || {};
      return MARKS.some(function (m) { return !af['m' + m] && now <= x.ts + m * 60000 + MARK_WINDOW; });
    });
  }
  // two copies of the same log (page / service worker): keep every measured mark from either
  function mergeNotifImpact(primary, other) {
    var byId = {}; (other || []).forEach(function (x) { if (x && x.id) byId[x.id] = x; });
    var changed = false;
    (primary || []).forEach(function (x) {
      var y = x && byId[x.id]; if (!y) return;
      if (!x.before && y.before) { x.before = y.before; changed = true; }
      if (y.after) { x.after = x.after || {}; Object.keys(y.after).forEach(function (k) { if (!x.after[k]) { x.after[k] = y.after[k]; changed = true; } }); }
    });
    return changed;
  }
  // inside change in available drivers minus the change outside the radius, in percentage points (null when it cannot be told)
  function notifEffect(x, mark) {
    var b = x && x.before, a = x && x.after && x.after[mark]; if (!b || !a) return null;
    var inB = num(b.avail), inA = num(a.avail), res = { dAvail: inA - inB, dActive: num(a.active) - num(b.active), dUnf: Math.round((num(a.unfulfilled) - num(b.unfulfilled)) * 100), rel: null };
    if (b.ctl && a.ctl && num(b.ctl.avail) > 0 && inB > 0) res.rel = Math.round(((inA - inB) / inB - (num(a.ctl.avail) - num(b.ctl.avail)) / num(b.ctl.avail)) * 1000) / 10;
    return res;
  }
  function notifText(x) {
    if (!x || !x.before) return '';
    var rows = [];
    MARKS.forEach(function (m) {
      var e = notifEffect(x, 'm' + m); if (!e) return;
      rows.push('بعد ' + m + ' د: المتاحون ' + sign(e.dAvail) + ' (' + x.before.avail + '←' + x.after['m' + m].avail + ')' + (e.rel != null ? ' · مقابل باقي المدينة ' + sign(e.rel) + ' نقطة' : ''));
    });
    return rows.length ? rows.join(' | ') : 'قياس الأثر: يبدأ بعد 15 دقيقة (تلقائي، لا يحتاج منك شيئاً).';
  }
  function sign(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n); }
  function impactText(c) {
    var s = c && c.sent; if (!s || !s.before) return '';
    var rows = [];
    MARKS.forEach(function (m) {
      var a = s.after && s.after['m' + m]; if (!a) return;
      var d = a.avail - s.before.avail, dp = Math.round((a.unfulfilled - s.before.unfulfilled) * 100);
      rows.push('بعد ' + m + ' د: المتاحون ' + sign(d) + ' (' + s.before.avail + '←' + a.avail + ') · الطلبات النشطة ' + sign(a.active - s.before.active) + ' · غير المنفّذ ' + sign(dp) + '%');
    });
    if (!rows.length) return 'قياس الأثر: يبدأ بعد 15 دقيقة من الإرسال (يلزم بقاء الإضافة أو الصفحة تعمل).';
    return rows.join('\n');
  }
  function amountHint(contests, area) {
    var sent = (contests || []).filter(function (c) { return c.sent && c.amount != null && c.amount !== ''; });
    var last = sent.filter(function (c) { return c.area === area; })[0] || sent[0] || null, by = {}, total = 0;
    sent.forEach(function (c) { var u = upliftOf(c); if (u == null) return; var k = c.amount + '|' + c.unit; total++; by[k] = by[k] || { amount: c.amount, unit: c.unit, sum: 0, n: 0 }; by[k].sum += u; by[k].n++; });
    var best = null; Object.keys(by).forEach(function (k) { var b = by[k]; b.avg = b.sum / b.n; if (!best || b.avg > best.avg) best = b; });
    if (total < 2 || Object.keys(by).length < 2) best = null;
    return { last: last ? { amount: last.amount, unit: last.unit, same: last.area === area } : null, best: best };
  }

  // ---- duplicate guard (no daily cap) ----
  function guard(state, c, st, now) {
    var msgs = [], dup = st && st.dupMin != null ? num(st.dupMin) : 60, near = null;
    (state.contests || []).forEach(function (x) {
      if (x.id === c.id || !x.sent || !x.sent.ts) return;
      var age = (now - x.sent.ts) / 60000;
      if (dup > 0 && age < dup && ((x.area && x.area === c.area) || (x.lat != null && c.lat != null && km({ lat: +x.lat, lng: +x.lng }, { lat: +c.lat, lng: +c.lng }) <= 1.5))) { if (!near || age < near.age) near = { age: age, area: x.area }; }
    });
    if (near) msgs.push('أُرسلت مسابقة قريبة (' + near.area + ') قبل ' + Math.max(1, Math.round(near.age)) + ' دقيقة.');
    return msgs;
  }

  // ---- short history of cells (last 3 hours) ----
  function recordHist(store, hexes, now) {
    if (!store.cells) store.cells = {}; if (!store.t) store.t = 0;
    if (now - store.t < HIST_GAP) return false;
    var mnow = Math.round(now / 60000), cut = mnow - HIST_MIN;
    (hexes || []).forEach(function (h) {
      var id = h.hexagonId; if (!id) return; var s = num(h.score), arr = store.cells[id];
      if (s < 40 && !arr) return;
      if (!arr) arr = store.cells[id] = [];
      arr.push([mnow, Math.round(s), num(h.availableDrivers), num(h.activeRequests)]);
    });
    Object.keys(store.cells).forEach(function (id) {
      var a = store.cells[id].filter(function (p) { return p[0] >= cut; });
      if (a.length) store.cells[id] = a; else delete store.cells[id];
    });
    store.t = now; return true;
  }
  function trend(points, now) {
    if (!points || points.length < 2) return null; var mnow = Math.round(now / 60000), last = points[points.length - 1], ref = null;
    for (var i = points.length - 2; i >= 0; i--) { if (mnow - points[i][0] >= 20) { ref = points[i]; break; } }
    if (!ref) ref = points[0]; var mins = last[0] - ref[0]; if (mins < 5) return null;
    return { delta: last[1] - ref[1], mins: mins };
  }
  function spark(points, thr) {
    if (!points || points.length < 2) return '';
    var W = 260, H = 54, x0 = points[0][0], x1 = points[points.length - 1][0] || x0 + 1, ymax = Math.max(thr || 70, Math.max.apply(null, points.map(function (p) { return p[1]; }))) * 1.1, ymin = 0;
    function X(t) { return x1 === x0 ? 0 : (t - x0) / (x1 - x0) * (W - 4) + 2; } function Y(v) { return H - 3 - (v - ymin) / (ymax - ymin) * (H - 8); }
    var pts = points.map(function (p) { return X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1); }).join(' ');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" style="display:block">' +
      '<line x1="0" x2="' + W + '" y1="' + Y(thr || 70).toFixed(1) + '" y2="' + Y(thr || 70).toFixed(1) + '" stroke="#EC7C01" stroke-dasharray="4 3" stroke-width="1"/>' +
      '<polyline fill="none" stroke="#043CA1" stroke-width="2" points="' + pts + '"/></svg>';
  }

  // ---- recurring morning peaks ----
  function recordRecur(store, hexes, now, minScore, h0, h1) {
    h0 = h0 == null ? 6 : h0; h1 = h1 == null ? 10 : h1; var hr = new Date(now).getHours(), ch = false;
    if (!store.cells) store.cells = {};
    if (hr >= h0 && hr < h1) {
      var day = localDay(now);
      (hexes || []).forEach(function (h) {
        var s = num(h.score); if (s < minScore || !h.hexagonId) return; var c = cen(h); if (!c) return;
        var e = store.cells[h.hexagonId] || (store.cells[h.hexagonId] = { lat: c.lat, lng: c.lng, days: {} });
        if (!(e.days[day] >= s)) { e.days[day] = Math.round(s); ch = true; }
      });
    }
    var cutoff = localDay(now - 14 * 86400000);
    Object.keys(store.cells).forEach(function (id) {
      var e = store.cells[id]; Object.keys(e.days).forEach(function (d) { if (d < cutoff) { delete e.days[d]; ch = true; } });
      if (!Object.keys(e.days).length) { delete store.cells[id]; ch = true; }
    });
    return ch;
  }
  function recurring(store, places, now, o) {
    o = o || {}; var minDays = o.minDays || 3, win = localDay(now - ((o.windowDays || 7) - 1) * 86400000), nearKm = o.nearKm || 2.5, out = [];
    Object.keys((store && store.cells) || {}).forEach(function (id) {
      var e = store.cells[id], ds = Object.keys(e.days).filter(function (d) { return d >= win; }); if (ds.length < minDays) return;
      var pt = { lat: e.lat, lng: e.lng };
      if ((places || []).some(function (p) { return p.lat != null && km(pt, { lat: +p.lat, lng: +p.lng }) <= nearKm; })) return;
      if ((store.ignored || []).some(function (q) { return km(pt, q) <= 2; })) return;
      var sum = 0; ds.forEach(function (d) { sum += e.days[d]; });
      out.push({ id: id, lat: e.lat, lng: e.lng, days: ds.length, avg: Math.round(sum / ds.length), max: Math.max.apply(null, ds.map(function (d) { return e.days[d]; })) });
    });
    out.sort(function (a, b) { return b.days - a.days || b.avg - a.avg; });
    var kept = []; out.forEach(function (p) { if (!kept.some(function (q) { return km(p, q) <= 2; })) kept.push(p); });
    return kept.slice(0, 8);
  }

  // ---- HTML of the advice box (zone summary + suggested amount) ----
  var LV = { high: ['ضغط عالٍ', '#C70010'], mid: ['ضغط متوسط', '#B35F00'], low: ['ضغط منخفض', '#1C8E1C'], none: ['لا بيانات', '#464555'] };
  function pct(v) { return Math.round(v * 100) + '%'; }
  function insightHTML(a, o) {
    o = o || {}; var r = o.radius || 2;
    if (!a || !a.cells) return '<div class="ins"><div class="insN">لا توجد خلايا ضمن ' + esc(r) + ' كم لتحليلها.</div></div>';
    var lv = level(a), L = LV[lv];
    var rows = [[o.cellsLabel || ('خلايا ضمن ' + r + ' كم'), a.cells], ['أعلى تقييم', Math.round(a.score)], ['الطلبات النشطة', a.active], ['السائقون المتاحون', a.avail],
      ['العجز التقريبي', Math.max(0, a.gap)], ['غير المنفّذ', pct(a.unfulfilled)], ['ضغط الوصول (ETA)', a.eta.toFixed(2)], ['غير المتاحين', a.unavail]];
    var h = '<div class="ins"><div class="insH" style="color:' + L[1] + '">' + L[0] + (o.title ? ' · ' + esc(o.title) : '') + '</div><div class="insG">' +
      rows.map(function (x) { return '<div><b>' + esc(x[0]) + '</b><span>' + esc(x[1]) + '</span></div>'; }).join('') + '</div>';
    if (lv === 'low') h += '<div class="insN">الضغط منخفض الآن: قد لا تحتاج مسابقة في هذه المنطقة.</div>';
    if (o.amt) {
      var parts = [];
      if (o.amt.last) parts.push('<button type="button" class="btn small" data-amt="' + esc(o.amt.last.amount) + '" data-unit="' + esc(o.amt.last.unit) + '">آخر مبلغ' + (o.amt.last.same ? ' لهذه المنطقة' : '') + ': ' + esc(o.amt.last.amount + ' ' + o.amt.last.unit) + '</button>');
      if (o.amt.best) parts.push('<button type="button" class="btn small" data-amt="' + esc(o.amt.best.amount) + '" data-unit="' + esc(o.amt.best.unit) + '">الأفضل أثراً: ' + esc(o.amt.best.amount + ' ' + o.amt.best.unit) + ' (متوسط ' + sign(Math.round(o.amt.best.avg * 10) / 10) + ' متاح، ' + o.amt.best.n + ' مسابقة)</button>');
      if (parts.length) h += '<div class="insA">' + parts.join('') + '</div>';
    }
    h += '<div class="insN">تقدير استرشادي من بيانات الخريطة اللحظية، وليس ضماناً للنتيجة.</div></div>';
    return h;
  }

  g.PKI = {
    MARKS: MARKS, num: num, km: km, cen: cen, sumCells: sumCells, aggregate: aggregate, level: level, combine: combine,
    snap: snap, measureNotifs: measureNotifs, hasPendingNotifs: hasPendingNotifs, mergeNotifImpact: mergeNotifImpact, notifEffect: notifEffect, notifText: notifText,
    upliftOf: upliftOf, measureDue: measureDue, hasPending: hasPending, impactText: impactText, amountHint: amountHint, guard: guard,
    recordHist: recordHist, trend: trend, spark: spark, recordRecur: recordRecur, recurring: recurring, insightHTML: insightHTML, localDay: localDay
  };
})(typeof self !== 'undefined' ? self : window);
