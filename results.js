// Contest results + compensation (extension and phone share this file).
// 1) recipients = members of the contest's group; 2) their COMPLETED trips that started after the contest was sent
// and were picked up inside the contest circle; 3) optional compensation (Driver / Add / Driver Bonus, one per trip).
// Real compensations are only created from the confirmation dialog (PKR.createAll is called by its "yes" button).
(function (g) {
  'use strict';
  var QUICK = { '15 min': 15, '30 min': 30, '45 min': 45, '1 hour': 60, '2 hours': 120, '4 hours': 240, 'Never': null };
  var TX_TYPE = 'Driver Bonus';
  var env = null, cur = null, running = false;

  function km(a, b) {
    var r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * 6371 * Math.asin(Math.sqrt(s));
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(ts) { var d = new Date(ts); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function money(n) { return (Math.round(n * 1000) / 1000).toString(); }

  // ---------- pure logic ----------
  function windowOf(c, mode, now) {
    var from = c.sent.ts, dur = QUICK[c.quick], to = now;
    if (mode !== 'now' && dur) to = Math.min(now, from + dur * 60000);
    return { from: from, to: to };
  }
  // trips of one driver -> the ones that count for the contest
  function qualify(c, trips, from, to) {
    var pt = { lat: +c.lat, lng: +c.lng }, r = Number(c.radius) || 2;
    return (trips || []).filter(function (t) {
      var ts = new Date(t.createdAt).getTime();
      return isFinite(ts) && ts >= from && ts <= to && isFinite(t.lat) && isFinite(t.lng) && km(pt, { lat: t.lat, lng: t.lng }) <= r;
    });
  }
  function summarize(reached, list, win, mode) {
    var trips = 0; list.forEach(function (x) { trips += x.t.length; });
    return { at: Date.now(), from: win.from, to: win.to, mode: mode, reached: reached, drivers: list.length, trips: trips, list: list };
  }
  function doneMap(c) { return (c.comp && c.comp.done) || {}; }
  function todoTrips(c) { // [{u,p,n}] not compensated yet
    var out = [], done = doneMap(c);
    ((c.res && c.res.list) || []).forEach(function (x) { x.t.forEach(function (n) { if (!done[n]) out.push({ u: x.u, p: x.p, n: n }); }); });
    return out;
  }
  function doneCount(c) { var n = 0, d = doneMap(c); Object.keys(d).forEach(function () { n++; }); return n; }
  function summaryText(c) {
    if (!c.res) return '';
    var t = 'وصلت ' + c.res.reached + ' كابتن · أنجز ' + c.res.drivers + ' · ' + c.res.trips + ' رحلة';
    var n = doneCount(c); if (n) t += ' · عُوّض ' + n + ' رحلة' + (c.comp && c.comp.total ? ' (' + money(c.comp.total) + ' دينار)' : '');
    return t;
  }
  function buildPayload(c, item, amount) {
    return { type: 'DRIVER', action: 'ADD', externalId: item.u, transactionType: TX_TYPE, amount: Number(amount), tripId: String(item.n), note: 'Peak contest ' + (c.group || '') };
  }

  // ---------- network steps ----------
  async function pool(items, n, fn) {
    var i = 0, out = new Array(items.length);
    async function worker() { while (i < items.length) { var k = i++; out[k] = await fn(items[k], k); } }
    var ws = []; for (var w = 0; w < Math.min(n, items.length); w++) ws.push(worker());
    await Promise.all(ws); return out;
  }
  async function computeResults(c, mode, onProgress) {
    var api = env.api, win = windowOf(c, mode, Date.now());
    var gid = c.sent && c.sent.groupId; if (!gid) throw new Error('لا يوجد رقم قروب لهذه المسابقة.');
    onProgress('جارٍ جلب أعضاء القروب…');
    var users = await api.groupUsers(gid), list = [], failed = 0, done = 0;
    var fromIso = new Date(win.from).toISOString(), toIso = new Date(win.to).toISOString();
    await pool(users, 8, async function (u) {
      try {
        var trips = await api.driverTrips(u.ext, fromIso, toIso), q = qualify(c, trips, win.from, win.to);
        if (q.length) list.push({ u: q[0].driverId || u.id, p: u.phone, t: q.map(function (t) { return t.number; }) });
      } catch (e) { if (e && e.code === 'NO_TOKEN') throw e; failed++; }
      done++; if (done % 10 === 0 || done === users.length) onProgress('فحص رحلات الكباتن: ' + done + ' / ' + users.length);
    });
    list.sort(function (a, b) { return b.t.length - a.t.length; });
    var res = summarize(users.length, list, win, mode); res.failed = failed;
    return res;
  }
  // skip trips that already have a DRIVER compensation for that captain on the dashboard
  async function findExisting(items, onProgress) {
    var found = {}, done = 0;
    await pool(items, 6, async function (it) {
      try {
        var cs = await env.api.compensationsForTrip(it.n);
        if (cs.some(function (x) { return x.type === 'DRIVER' && x.external_id === it.u; })) found[it.n] = true;
      } catch (e) { if (e && e.code === 'NO_TOKEN') throw e; found[it.n] = 'unknown'; }
      done++; if (done % 10 === 0 || done === items.length) onProgress('فحص التعويضات السابقة: ' + done + ' / ' + items.length);
    });
    return found;
  }

  // ---------- dialog ----------
  var $ = function (id) { return document.getElementById(id); };
  function build() {
    if ($('resModal')) return;
    var st = document.createElement('style');
    st.textContent = '.resT{width:100%;border-collapse:collapse;font-size:12.5px;margin:6px 0}.resT td,.resT th{padding:4px 3px;border-bottom:1px dashed #E3E2E9;text-align:right}.resT td:nth-child(2){direction:ltr;text-align:center}' +
      '.resBox{max-height:200px;overflow:auto;border:1px solid #E3E2E9;border-radius:8px;margin:6px 0}#resModal input[type=number],#resModal select{width:100%}.resWarn{color:#C70010;font-weight:700;font-size:13px;margin:6px 0;white-space:pre-line}';
    document.head.appendChild(st);
    var d = document.createElement('div');
    d.innerHTML =
      '<div id="resModal" class="modal" hidden><div class="dlg" role="dialog" aria-modal="true"><div class="dhead" id="resTitle">النتائج والتعويض</div><div class="dbody">' +
      '<div id="resInfo" class="summary"></div>' +
      '<label for="resMode">فترة حساب الرحلات</label><select id="resMode"><option value="duration">خلال مدة المسابقة</option><option value="now">من الإرسال حتى الآن</option></select>' +
      '<button class="btn block" id="resRun" type="button" style="margin-top:8px">احسب النتائج</button>' +
      '<div id="resProg" class="dmsg"></div><div id="resStats" class="count" hidden></div><div id="resList"></div>' +
      '<label for="resAmt">مبلغ التعويض لكل رحلة (دينار)</label><input id="resAmt" type="number" step="0.01" min="0" inputmode="decimal" placeholder="اكتب المبلغ">' +
      '<div id="resTotal" class="hint"></div>' +
      '<label class="chk" style="display:flex;gap:6px;align-items:center;font-weight:700;margin:6px 0"><input id="resOne" type="checkbox" style="width:auto"> تجربة: عوّض رحلة واحدة فقط</label>' +
      '</div><div class="dfoot"><button class="btn cta" id="resComp" type="button" disabled>تعويض الكباتن المنجزين…</button><button class="btn" id="resClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resConfirm" class="modal" hidden style="z-index:2100"><div class="dlg"><div class="dhead">تأكيد التعويض</div><div class="dbody"><div id="resCSum" class="summary"></div><div id="resCWarn" class="resWarn"></div><div id="resCMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="resYes" type="button">نعم، أنا متأكد، أنشئ التعويض</button><button class="btn" id="resNo" type="button">إلغاء</button></div></div></div>';
    while (d.firstChild) document.body.appendChild(d.firstChild);
    $('resClose').addEventListener('click', function () { if (!running) $('resModal').hidden = true; });
    $('resRun').addEventListener('click', onRun);
    $('resAmt').addEventListener('input', renderTotal);
    $('resOne').addEventListener('change', renderTotal);
    $('resComp').addEventListener('click', onComp);
    $('resNo').addEventListener('click', function () { if (!running) $('resConfirm').hidden = true; });
    $('resYes').addEventListener('click', onYes);
  }
  function renderInfo() {
    var c = cur, rows = [['المسابقة', esc(c.group + ' · ' + c.area)], ['أُرسلت', hhmm(c.sent.ts)], ['نصف القطر', esc(c.radius) + ' كم'], ['المكافأة المكتوبة', esc(c.amount + ' ' + c.unit) + ' لكل رحلة مكتملة']];
    $('resInfo').innerHTML = rows.map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
    $('resTitle').textContent = 'النتائج والتعويض · ' + c.group;
  }
  function renderStats() {
    var c = cur, r = c.res, box = $('resStats'), list = $('resList');
    if (!r) { box.hidden = true; list.innerHTML = ''; $('resComp').disabled = true; renderTotal(); return; }
    var left = todoTrips(c).length, done = doneCount(c);
    box.hidden = false;
    box.innerHTML = 'وصلت المسابقة إلى <b>' + r.reached + '</b> كابتن · أنجز <b>' + r.drivers + '</b> كابتن · <b>' + r.trips + '</b> رحلة في المنطقة' +
      (done ? '<br>عُوّض ' + done + ' رحلة' + (c.comp && c.comp.total ? ' (' + money(c.comp.total) + ' دينار)' : '') + ' · متبقٍ ' + left : '') +
      '<br><span style="font-weight:400;font-size:12px">حُسبت ' + hhmm(r.at) + ' · من ' + hhmm(r.from) + ' إلى ' + hhmm(r.to) + (r.failed ? ' · تعذّر فحص ' + r.failed + ' كابتن' : '') + '</span>';
    var done2 = doneMap(c);
    list.innerHTML = r.list.length ? '<div class="resBox"><table class="resT"><tr><th>الهاتف</th><th>رحلات</th><th>الحالة</th></tr>' +
      r.list.map(function (x) { var d = x.t.filter(function (n) { return done2[n]; }).length; return '<tr><td>' + esc(x.p || '—') + '</td><td>' + x.t.length + '</td><td>' + (d === x.t.length ? '✓ عُوّض' : d ? d + '/' + x.t.length + ' عُوّض' : '—') + '</td></tr>'; }).join('') + '</table></div>' : '<div class="hint">لا يوجد كباتن أنجزوا رحلة داخل المنطقة في هذه الفترة.</div>';
    renderTotal();
  }
  function renderTotal() {
    var a = parseFloat($('resAmt').value), left = todoTrips(cur).length, n = $('resOne').checked ? Math.min(1, left) : left;
    $('resTotal').textContent = left ? (a > 0 ? 'سيُنشأ ' + n + ' تعويض × ' + money(a) + ' = ' + money(a * n) + ' دينار' : 'اكتب المبلغ لعرض الإجمالي. المتبقي للتعويض: ' + left + ' رحلة.') : (cur.res ? 'لا يوجد رحلات متبقية للتعويض.' : '');
    $('resComp').disabled = running || !(a > 0) || !left;
  }
  async function onRun() {
    if (running) return; running = true; $('resRun').disabled = true; $('resComp').disabled = true; var prog = $('resProg'); prog.className = 'dmsg';
    try {
      var res = await computeResults(cur, $('resMode').value, function (t) { prog.textContent = t; });
      cur.res = res; await env.save(cur); prog.textContent = ''; renderStats();
    } catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر الحساب: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; $('resRun').disabled = false; renderTotal(); }
  }
  var plan = null;
  async function onComp() {
    if (running) return; var amount = parseFloat($('resAmt').value); if (!(amount > 0)) return;
    running = true; $('resComp').disabled = true; $('resRun').disabled = true; var prog = $('resProg'); prog.className = 'dmsg';
    try {
      var all = todoTrips(cur), found = await findExisting(all, function (t) { prog.textContent = t; });
      var items = all.filter(function (it) { return !found[it.n]; }), dup = all.length - items.length;
      Object.keys(found).forEach(function (n) { if (found[n] === true) { cur.comp = cur.comp || { done: {}, total: 0 }; cur.comp.done[n] = { at: Date.now(), existing: true }; } });
      if ($('resOne').checked) items = items.slice(0, 1);
      prog.textContent = '';
      plan = { amount: amount, items: items, dup: dup };
      var drivers = {}; items.forEach(function (it) { drivers[it.u] = 1; });
      $('resCSum').innerHTML = [['النوع', 'Driver · Add'], ['نوع المعاملة', TX_TYPE], ['عدد التعويضات', items.length + ' (رحلة واحدة لكل تعويض)'], ['عدد الكباتن', Object.keys(drivers).length], ['المبلغ لكل رحلة', money(amount) + ' دينار'], ['الإجمالي', '<b>' + money(amount * items.length) + ' دينار</b>']]
        .map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
      var warn = [];
      if (dup) warn.push('تم تخطي ' + dup + ' رحلة لوجود تعويض سابق لها في لوحة الإدارة.');
      if (amount >= 5) warn.push('تنبيه: المبلغ لكل رحلة ' + money(amount) + ' دينار، تأكد أنه صحيح.');
      if (amount * items.length >= 200) warn.push('تنبيه: الإجمالي كبير (' + money(amount * items.length) + ' دينار).');
      warn.push('هذا إنشاء تعويضات حقيقية في لوحة الإدارة (تظهر في Compensations). لا يمكن التراجع منها من هنا.');
      $('resCWarn').textContent = warn.join('\n'); $('resCMsg').textContent = ''; $('resCMsg').className = 'dmsg';
      $('resYes').disabled = !items.length; $('resYes').textContent = items.length ? 'نعم، أنا متأكد، أنشئ التعويض' : 'لا توجد رحلات للتعويض'; $('resNo').disabled = false; $('resNo').textContent = 'إلغاء';
      $('resConfirm').hidden = false;
      await env.save(cur); renderStats();
    } catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر التجهيز: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; $('resRun').disabled = false; renderTotal(); }
  }
  // the only place that creates real compensations
  async function createAll(c, p, onProgress) {
    var ok = 0, fail = 0, streak = 0, errs = [];
    c.comp = c.comp || { done: {}, total: 0 };
    for (var i = 0; i < p.items.length; i++) {
      var it = p.items[i];
      try {
        var r = await env.api.createCompensation(buildPayload(c, it, p.amount), { confirmed: true });
        c.comp.done[it.n] = { at: Date.now(), id: r && r.id || null, dup: !!(r && r.is_duplicate) }; c.comp.total = Math.round(((c.comp.total || 0) + p.amount) * 1000) / 1000; c.comp.last = { amount: p.amount, at: Date.now() };
        ok++; streak = 0; await env.save(c);
      } catch (e) {
        fail++; streak++; errs.push(String((e && e.message) || e).slice(0, 120));
        if (streak >= 3 || (e && e.code === 'NO_TOKEN')) break;
      }
      onProgress(ok, fail, i + 1, p.items.length);
    }
    return { ok: ok, fail: fail, errs: errs };
  }
  async function onYes() {
    if (running || !plan) return; running = true; $('resYes').disabled = true; $('resNo').disabled = true; var m = $('resCMsg'); m.className = 'dmsg'; m.textContent = 'جارٍ إنشاء التعويضات…';
    try {
      var r = await createAll(cur, plan, function (ok, fail, i, n) { m.textContent = 'جارٍ الإنشاء: ' + i + ' / ' + n + (fail ? ' (فشل ' + fail + ')' : ''); });
      m.className = 'dmsg ' + (r.fail ? 'err' : 'ok');
      m.textContent = 'تم إنشاء ' + r.ok + ' تعويض.' + (r.fail ? '\nفشل ' + r.fail + ': ' + r.errs[0] + '\nتحقق من صفحة Compensations قبل إعادة المحاولة.' : '\nتجده في Compensations (Pending أو Approved حسب الصلاحيات).');
    } catch (e) { m.className = 'dmsg err'; m.textContent = 'توقف: ' + ((e && e.message) || e); }
    finally { running = false; plan = null; $('resNo').disabled = false; $('resNo').textContent = 'إغلاق'; $('resYes').textContent = 'تم'; renderStats(); }
  }

  function open(id) {
    var c = env.getState().contests.filter(function (x) { return x.id === id; })[0];
    if (!c || !c.sent) { env.toast('هذه المسابقة لم تُرسل بعد'); return; }
    build(); cur = c; plan = null; $('resAmt').value = ''; $('resOne').checked = false; $('resProg').textContent = ''; $('resMode').value = (c.res && c.res.mode) || 'duration';
    $('resConfirm').hidden = true; renderInfo(); renderStats(); $('resModal').hidden = false;
  }
  function init(e) { env = e; }

  g.PKR = { init: init, open: open, windowOf: windowOf, qualify: qualify, summarize: summarize, todoTrips: todoTrips, summaryText: summaryText, buildPayload: buildPayload, computeResults: computeResults, createAll: createAll, findExisting: findExisting, _setEnv: init, doneCount: doneCount, TX_TYPE: TX_TYPE };
})(typeof self !== 'undefined' ? self : window);
