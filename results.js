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
      '</div><div class="dfoot"><button class="btn cta" id="resComp" type="button" disabled>تعويض الكباتن المنجزين…</button><button class="btn cta" id="resXlsx" type="button" disabled>تنزيل التقرير Excel</button><button class="btn" id="resPrint" type="button" disabled>طباعة التقرير</button><button class="btn" id="resClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resPick" class="modal" hidden style="z-index:2050"><div class="dlg"><div class="dhead">تقرير التعويضات</div><div class="dbody"><div class="hint" style="margin:0 0 6px">اختر مسابقة واحدة أو أكثر أو الكل:</div><div id="pkList" class="resBox" style="max-height:320px"></div><div id="pkMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="pkXlsx" type="button">تنزيل Excel</button><button class="btn" id="pkPrint" type="button">طباعة</button><button class="btn" id="pkAll" type="button">تحديد الكل</button><button class="btn" id="pkClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resConfirm" class="modal" hidden style="z-index:2100"><div class="dlg"><div class="dhead">تأكيد التعويض</div><div class="dbody"><div id="resCSum" class="summary"></div><div id="resCWarn" class="resWarn"></div><div id="resCMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="resYes" type="button">نعم، أنا متأكد، أنشئ التعويض</button><button class="btn" id="resNo" type="button">إلغاء</button></div></div></div>';
    while (d.firstChild) document.body.appendChild(d.firstChild);
    $('resClose').addEventListener('click', function () { if (!running) $('resModal').hidden = true; });
    $('resRun').addEventListener('click', onRun);
    $('resAmt').addEventListener('input', renderTotal);
    $('resOne').addEventListener('change', renderTotal);
    $('resComp').addEventListener('click', onComp);
    $('resXlsx').addEventListener('click', function () { if (cur && !running) { $('resProg').textContent = 'جارٍ تجهيز ملف Excel…'; exportXlsx([cur], stampName('Compensations_' + (cur.group || 'contest')), function (t) { $('resProg').textContent = t; }).then(function () { $('resProg').textContent = ''; }); } });
    $('resPrint').addEventListener('click', function () { if (cur && !running) printReport([cur], function (t) { $('resProg').textContent = t; }).then(function () { $('resProg').textContent = ''; }); });
    $('pkClose').addEventListener('click', function () { $('resPick').hidden = true; });
    $('pkAll').addEventListener('click', onPkAll);
    $('pkXlsx').addEventListener('click', onPkXlsx);
    $('pkPrint').addEventListener('click', onPkPrint);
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
    if (!r) { box.hidden = true; list.innerHTML = ''; $('resComp').disabled = true; $('resPrint').disabled = true; $('resXlsx').disabled = true; renderTotal(); return; }
    var left = todoTrips(c).length, done = doneCount(c);
    $('resPrint').disabled = !done; $('resXlsx').disabled = !done; box.hidden = false;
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
        c.comp.done[it.n] = { at: Date.now(), id: r && r.id || null, dup: !!(r && r.is_duplicate), amount: p.amount }; c.comp.total = Math.round(((c.comp.total || 0) + p.amount) * 1000) / 1000; c.comp.last = { amount: p.amount, at: Date.now() };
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


  // ---------- printable compensation report ----------
  var STATE_AR = { APPROVED: 'معتمد', PENDING: 'قيد الاعتماد', REJECTED: 'مرفوض' };
  function compRows(c) {
    var done = doneMap(c), rows = [], dflt = c.comp && c.comp.last && c.comp.last.amount;
    ((c.res && c.res.list) || []).forEach(function (x) {
      var tr = x.t.filter(function (n) { return done[n]; }); if (!tr.length) return;
      var amt = 0, own = 0;
      tr.forEach(function (n) { var d = done[n]; if (d.existing) return; own++; amt += Number(d.amount != null ? d.amount : dflt) || 0; });
      rows.push({ u: x.u, p: x.p, trips: tr, own: own, existing: tr.length - own, amount: Math.round(amt * 1000) / 1000 });
    });
    rows.sort(function (a, b) { return b.amount - a.amount; });
    return rows;
  }
  function reportHTML(cs, states, now) {
    states = states || {}; var grand = 0, grandTrips = 0, hasState = Object.keys(states).length > 0;
    var secs = cs.map(function (c) {
      var rows = compRows(c), tot = 0, trips = 0; rows.forEach(function (x) { tot += x.amount; trips += x.own; }); tot = Math.round(tot * 1000) / 1000; grand += tot; grandTrips += trips;
      var r = c.res || {};
      var body = rows.map(function (x, i) {
        var sts = x.trips.map(function (n) { var s = states[n]; return s ? (STATE_AR[s] || s) : (hasState ? '—' : ''); });
        var uniq = sts.filter(function (v, k) { return sts.indexOf(v) === k; }).join(' / ');
        return '<tr><td>' + (i + 1) + '</td><td dir="ltr">' + esc(x.p || '—') + '</td><td dir="ltr" class="tr">' + esc(x.trips.join(' ، ')) + '</td><td>' + x.own + (x.existing ? ' (+' + x.existing + ' سابقاً)' : '') + '</td><td>' + money(x.amount) + '</td>' + (hasState ? '<td>' + esc(uniq || '—') + '</td>' : '') + '</tr>';
      }).join('');
      return '<section><h2>' + esc(c.group || '') + ' · ' + esc(c.area || '') + '</h2>' +
        '<div class="meta">أُرسلت: ' + esc(c.sent ? hhmm(c.sent.ts) : '—') + ' · نصف القطر ' + esc(c.radius) + ' كم · المكافأة المكتوبة ' + esc((c.amount || '') + ' ' + (c.unit || '')) + ' لكل رحلة مكتملة</div>' +
        '<div class="kpis"><div><b>' + esc(r.reached == null ? '—' : r.reached) + '</b><span>كابتن وصلتهم المسابقة</span></div><div><b>' + esc(r.drivers == null ? '—' : r.drivers) + '</b><span>كابتن أنجز</span></div><div><b>' + esc(r.trips == null ? '—' : r.trips) + '</b><span>رحلة مؤهلة</span></div><div><b>' + trips + '</b><span>رحلة عُوّضت</span></div><div><b>' + money(tot) + '</b><span>دينار إجمالي التعويض</span></div></div>' +
        '<table><tr><th>#</th><th>رقم الهاتف</th><th>أرقام الرحلات المعوَّضة</th><th>عدد</th><th>المبلغ (دينار)</th>' + (hasState ? '<th>الحالة في اللوحة</th>' : '') + '</tr>' + body + '<tr class="tot"><td colspan="3">الإجمالي</td><td>' + trips + '</td><td>' + money(tot) + '</td>' + (hasState ? '<td></td>' : '') + '</tr></table></section>';
    }).join('');
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير تعويضات مسابقات الذروة</title><style>' +
      '@page{size:A4;margin:14mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      'section{padding:12px 18px;page-break-inside:avoid}h2{font-size:16px;color:#043CA1;margin:8px 0 2px}.meta{color:#464555;margin-bottom:8px}.kpis{display:flex;gap:8px;margin:8px 0}.kpis div{flex:1;border:1px solid #D5DEF3;background:#F3F6FD;border-radius:8px;padding:6px;text-align:center}.kpis b{display:block;font-size:18px;color:#043CA1}.kpis span{font-size:11px;color:#464555}' +
      'table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border:1px solid #C9CDDA;padding:4px 6px;text-align:center}th{background:#E8EEFB}td.tr{font-size:11px;word-break:break-all}tr.tot td{font-weight:800;background:#FDEBD3}.grand{margin:14px 18px;padding:10px;border:2px solid #043CA1;border-radius:10px;font-size:15px;font-weight:800}.sign{display:flex;gap:40px;margin:30px 18px 10px}.sign div{flex:1;border-top:1px solid #292935;padding-top:6px;text-align:center}.foot{color:#777;font-size:11px;margin:6px 18px}' +
      '@media print{.noprint{display:none}}</style></head><body><header><h1>تقرير تعويضات مسابقات الذروة</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      (secs || '<p style="padding:18px">لا توجد تعويضات مسجّلة.</p>') +
      '<div class="grand">إجمالي كل المسابقات في هذا التقرير: ' + grandTrips + ' تعويض · ' + money(Math.round(grand * 1000) / 1000) + ' دينار</div>' +
      '<div class="sign"><div>أعدّه</div><div>راجعه</div><div>اعتمده</div></div><div class="foot">النوع: Driver · Add · Driver Bonus. المبالغ بالدينار. «الحالة في اللوحة» من صفحة Compensations وقت إعداد التقرير.</div></body></html>';
  }
  async function loadStates(cs, onProgress) {
    var items = [], states = {};
    cs.forEach(function (c) { var d = doneMap(c); ((c.res && c.res.list) || []).forEach(function (x) { x.t.forEach(function (n) { if (d[n]) items.push({ u: x.u, n: n }); }); }); });
    var done = 0;
    await pool(items, 6, async function (it) {
      try { var l = await env.api.compensationsForTrip(it.n), m = l.filter(function (z) { return z.type === 'DRIVER' && z.action === 'ADD' && z.external_id === it.u; })[0]; if (m && m.state) states[it.n] = m.state; }
      catch (e) { /* leave empty */ }
      done++; if (onProgress && (done % 10 === 0 || done === items.length)) onProgress('جلب حالة التعويضات من اللوحة: ' + done + ' / ' + items.length);
    });
    return states;
  }
  // opens the printable report in a new tab (the window is opened first, inside the click, so popups are not blocked)
  async function printReport(cs, onProgress) {
    var w = window.open('', '_blank'); if (!w) { env.toast('اسمح بالنوافذ المنبثقة لطباعة التقرير'); return false; }
    try { w.document.write('<p style="font:16px Tahoma;padding:20px" dir="rtl">جارٍ تجهيز التقرير…</p>'); } catch (e) {}
    var states = {}; try { states = await loadStates(cs, onProgress); } catch (e) { states = {}; }
    var html = reportHTML(cs, states, Date.now());
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 500);
    return true;
  }
  function withComp() { return env.getState().contests.filter(function (c) { return c.comp && doneCount(c) > 0 && c.res; }); }
  function printAll() { pick(); }


  // ---------- Excel (.xlsx) report: tiny zip + SpreadsheetML writer, no libraries ----------
  var CRC_T = null;
  function crc32(u8) {
    if (!CRC_T) { CRC_T = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) crc = CRC_T[(crc ^ u8[i]) & 255] ^ (crc >>> 8); return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0;
    function u16(v) { return [v & 255, (v >> 8) & 255]; } function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      var lh = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(lh), name, data);
      central.push({ name: name, crc: crc, size: data.length, off: offset }); offset += lh.length + name.length + data.length;
    });
    var cdStart = offset, cdSize = 0;
    central.forEach(function (c) {
      var h = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(c.crc), u32(c.size), u32(c.size), u16(c.name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(c.off));
      parts.push(new Uint8Array(h), c.name); cdSize += h.length + c.name.length;
    });
    parts.push(new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cdSize), u32(cdStart), u16(0))));
    var total = 0; parts.forEach(function (p) { total += p.length; }); var out = new Uint8Array(total), pos = 0; parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }
  function xe(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); }
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  // rows: array of arrays; a cell is a string, a number, or {v, s} with style 1 header / 2 amount / 3 bold total
  function sheetXml(rows, widths) {
    var x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>' +
      widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols><sheetData>';
    rows.forEach(function (r, ri) {
      x += '<row r="' + (ri + 1) + '">';
      r.forEach(function (cell, ci) {
        var v = cell, s = 0; if (cell && typeof cell === 'object') { v = cell.v; s = cell.s || 0; }
        var ref = colName(ci) + (ri + 1), sa = s ? ' s="' + s + '"' : '';
        if (v === '' || v == null) x += '<c r="' + ref + '"' + sa + '/>';
        else if (typeof v === 'number') x += '<c r="' + ref + '"' + sa + '><v>' + v + '</v></c>';
        else x += '<c r="' + ref + '"' + sa + ' t="inlineStr"><is><t xml:space="preserve">' + xe(v) + '</t></is></c>';
      });
      x += '</row>';
    });
    return x + '</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>';
  }
  var STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.000"/></numFmts>' +
    '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF043CA1"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDEBD3"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  function tstamp(ts) { if (!ts) return ''; var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function xlsxBytes(cs, states, now) {
    states = states || {};
    var H = function (t) { return { v: t, s: 1 }; };
    var detail = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('رقم الهاتف'), H('رقم الرحلة'), H('المبلغ (دينار)'), H('وقت التعويض'), H('الحالة في اللوحة'), H('ملاحظة')]];
    var summary = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('نصف القطر (كم)'), H('المكافأة المكتوبة'), H('كباتن وصلتهم المسابقة'), H('كباتن أنجزوا'), H('رحلات مؤهلة'), H('رحلات عُوّضت'), H('إجمالي التعويض (دينار)')]];
    var gTrips = 0, gTot = 0;
    cs.forEach(function (c) {
      var done = doneMap(c), dflt = c.comp && c.comp.last && c.comp.last.amount, r = c.res || {}, tot = 0, n = 0;
      ((r.list) || []).forEach(function (x) {
        x.t.forEach(function (t) {
          var d = done[t]; if (!d) return; var amt = d.existing ? 0 : (Number(d.amount != null ? d.amount : dflt) || 0);
          if (!d.existing) { tot += amt; n++; }
          var st = states[t] ? (STATE_AR[states[t]] || states[t]) : '';
          detail.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), x.p || '', String(t), d.existing ? '' : { v: amt, s: 2 }, tstamp(d.at), st, d.existing ? 'عُوّضت سابقاً (لم تُحتسب هنا)' : '']);
        });
      });
      tot = Math.round(tot * 1000) / 1000; gTrips += n; gTot += tot;
      summary.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), Number(c.radius) || '', (c.amount || '') + ' ' + (c.unit || ''), r.reached == null ? '' : r.reached, r.drivers == null ? '' : r.drivers, r.trips == null ? '' : r.trips, n, { v: tot, s: 2 }]);
    });
    gTot = Math.round(gTot * 1000) / 1000;
    summary.push([{ v: 'الإجمالي', s: 3 }, '', '', '', '', '', '', '', { v: gTrips, s: 3 }, { v: gTot, s: 3 }]);
    detail.push([{ v: 'الإجمالي', s: 3 }, '', '', '', { v: gTrips + ' رحلة', s: 3 }, { v: gTot, s: 3 }, '', '', '']);
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>';
    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="التعويضات" sheetId="1" r:id="rId1"/><sheet name="الملخص" sheetId="2" r:id="rId2"/></sheets></workbook>';
    var wbr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    return zipStore([{ name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rels }, { name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: wbr }, { name: 'xl/styles.xml', data: STYLES },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml(detail, [14, 22, 17, 17, 16, 14, 17, 16, 30]) }, { name: 'xl/worksheets/sheet2.xml', data: sheetXml(summary, [14, 22, 17, 12, 16, 16, 12, 12, 12, 16]) }]);
  }
  function downloadBytes(bytes, name, type) {
    var blob = new Blob([bytes], { type: type }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  async function exportXlsx(cs, name, onProgress) {
    var states = {}; try { states = await loadStates(cs, onProgress); } catch (e) { states = {}; }
    downloadBytes(xlsxBytes(cs, states, Date.now()), name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  function stampName(prefix) { var d = new Date(); return prefix + '_' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.xlsx'; }
  function xlsxAll() { pick(); }


  // ---------- choose which contests go into the report ----------
  function pkSent() { return env.getState().contests.filter(function (c) { return c.sent; }); }
  function pkChosen() {
    var ids = {}; [].forEach.call($('pkList').querySelectorAll('input[type=checkbox]'), function (b) { if (b.checked) ids[b.dataset.id] = 1; });
    return pkSent().filter(function (c) { return ids[c.id]; });
  }
  function pick() {
    build(); var cs = pkSent(), box = $('pkList'); $('pkMsg').textContent = ''; $('pkMsg').className = 'dmsg';
    if (!cs.length) { env.toast('لا توجد مسابقات مُرسلة بعد'); return; }
    box.innerHTML = cs.map(function (c) {
      var n = doneCount(c), tag = n ? 'عُوّض ' + n + ' رحلة' : (c.res ? 'بدون تعويض بعد' : 'لم تُحسب النتائج');
      return '<label style="display:flex;gap:8px;align-items:center;padding:7px 8px;border-bottom:1px dashed #E3E2E9;cursor:pointer"><input type="checkbox" data-id="' + esc(c.id) + '"' + (n ? ' checked' : '') + ' style="width:auto"><span style="flex:1"><b>' + esc(c.group || '') + '</b> · ' + esc(c.area || '') + '<br><small style="color:#464555">' + esc(c.sent ? hhmm(c.sent.ts) : '') + ' · ' + esc(tag) + '</small></span></label>';
    }).join('');
    $('pkAll').textContent = 'تحديد الكل'; $('resPick').hidden = false;
  }
  function onPkAll() {
    var boxes = [].slice.call($('pkList').querySelectorAll('input[type=checkbox]')), allOn = boxes.every(function (b) { return b.checked; });
    boxes.forEach(function (b) { b.checked = !allOn; }); $('pkAll').textContent = allOn ? 'تحديد الكل' : 'إلغاء التحديد';
  }
  async function onPkXlsx() {
    var cs = pkChosen(); if (!cs.length) { $('pkMsg').className = 'dmsg err'; $('pkMsg').textContent = 'اختر مسابقة واحدة على الأقل.'; return; }
    if (running) return; running = true; $('pkXlsx').disabled = true; $('pkMsg').className = 'dmsg'; $('pkMsg').textContent = 'جارٍ تجهيز ملف Excel…';
    try { await exportXlsx(cs, cs.length === 1 ? stampName('Compensations_' + (cs[0].group || 'contest')) : stampName('Compensations_' + cs.length + '_contests'), function (t) { $('pkMsg').textContent = t; }); $('pkMsg').className = 'dmsg ok'; $('pkMsg').textContent = 'تم تنزيل الملف (' + cs.length + ' مسابقة).'; }
    catch (e) { $('pkMsg').className = 'dmsg err'; $('pkMsg').textContent = 'تعذّر التنزيل: ' + ((e && e.message) || e); }
    finally { running = false; $('pkXlsx').disabled = false; }
  }
  function onPkPrint() {
    var cs = pkChosen(); if (!cs.length) { $('pkMsg').className = 'dmsg err'; $('pkMsg').textContent = 'اختر مسابقة واحدة على الأقل.'; return; }
    printReport(cs, function (t) { $('pkMsg').className = 'dmsg'; $('pkMsg').textContent = t; }).then(function () { $('pkMsg').textContent = ''; });
  }


  // ---------- compensation status of a contest (for the log) ----------
  function status(c) {
    if (!c || !c.sent) return null;
    if (!c.res) return { k: 'unk', text: 'النتائج لم تُحسب', bg: '#EEF0F6', fg: '#464555' };
    var done = doneCount(c), left = todoTrips(c).length;
    if (done > 0 && left === 0) return { k: 'full', text: 'تم التعويض ✓', bg: '#E3F4E3', fg: '#1C8E1C' };
    if (done > 0) return { k: 'part', text: 'عُوّض جزئياً ' + done + '/' + (done + left), bg: '#FDEBD3', fg: '#9a5200' };
    if (!c.res.trips) return { k: 'none0', text: 'لا رحلات للتعويض', bg: '#EEF0F6', fg: '#464555' };
    return { k: 'zero', text: 'لم يُعوَّض', bg: '#FDECEA', fg: '#C70010' };
  }
  function chip(c) { var s = status(c); return s ? '<span class="chip" style="background:' + s.bg + ';color:' + s.fg + '">' + esc(s.text) + '</span>' : ''; }
  function matches(c, f) {
    if (!f || f === 'all') return true; var s = status(c); if (!s) return false;
    if (f === 'no') return s.k === 'zero' || s.k === 'unk'; if (f === 'part') return s.k === 'part'; if (f === 'yes') return s.k === 'full'; return true;
  }

  function open(id) {
    var c = env.getState().contests.filter(function (x) { return x.id === id; })[0];
    if (!c || !c.sent) { env.toast('هذه المسابقة لم تُرسل بعد'); return; }
    build(); cur = c; plan = null; $('resAmt').value = ''; $('resOne').checked = false; $('resProg').textContent = ''; $('resMode').value = (c.res && c.res.mode) || 'duration';
    $('resConfirm').hidden = true; renderInfo(); renderStats(); $('resModal').hidden = false;
  }
  function init(e) { env = e; }

  g.PKR = { status: status, chip: chip, matches: matches, pick: pick, xlsxAll: xlsxAll, xlsxBytes: xlsxBytes, printAll: printAll, reportHTML: reportHTML, compRows: compRows, init: init, open: open, windowOf: windowOf, qualify: qualify, summarize: summarize, todoTrips: todoTrips, summaryText: summaryText, buildPayload: buildPayload, computeResults: computeResults, createAll: createAll, findExisting: findExisting, _setEnv: init, doneCount: doneCount, TX_TYPE: TX_TYPE };
})(typeof self !== 'undefined' ? self : window);
