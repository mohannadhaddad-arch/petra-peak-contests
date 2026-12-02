// Contest results + compensation-due report (extension and phone share this file).
// 1) recipients = members of the contest's group; 2) their COMPLETED trips that started after the contest was sent
// and were picked up inside the contest circle; 3) a report (Excel / print) with who qualified and how much is due,
// to hand to the department that does the compensation. This tool never creates compensations.
(function (g) {
  'use strict';
  var QUICK = { '15 min': 15, '30 min': 30, '45 min': 45, '1 hour': 60, '2 hours': 120, '4 hours': 240, 'Never': null };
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
  function r3(n) { return Math.round(n * 1000) / 1000; }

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
  // amount due per trip (typed by the user, stored with the results so it syncs)
  function amtOf(c) { var a = c && c.res && Number(c.res.amt); return a > 0 ? a : 0; }
  function dueTotal(c) { return r3(amtOf(c) * ((c.res && c.res.trips) || 0)); }
  // one row per captain: trips + amount due
  function dueRows(c) {
    var a = amtOf(c);
    return ((c.res && c.res.list) || []).map(function (x) { return { u: x.u, p: x.p, trips: x.t, tm: x.tm || [], n: x.t.length, amount: r3(a * x.t.length) }; });
  }
  function summaryText(c) {
    if (!c.res) return '';
    var t = 'وصلت ' + c.res.reached + ' كابتن · أنجز ' + c.res.drivers + ' · ' + c.res.trips + ' رحلة';
    if (amtOf(c) && c.res.trips) t += ' · المطلوب تعويضه ' + money(dueTotal(c)) + ' دينار';
    return t;
  }

  // ---------- network steps ----------
  async function pool(items, n, fn, pauseMs) {
    var i = 0, out = new Array(items.length);
    async function worker() { while (i < items.length) { var k = i++; out[k] = await fn(items[k], k); if (pauseMs) await new Promise(function (r) { setTimeout(r, pauseMs); }); } }
    var ws = []; for (var w = 0; w < Math.min(n, items.length); w++) ws.push(worker());
    await Promise.all(ws); return out;
  }
  async function computeResults(c, mode, onProgress) {
    var api = env.api, win = windowOf(c, mode, Date.now());
    var gid = c.sent && c.sent.groupId; if (!gid) throw new Error('لا يوجد رقم قروب لهذه المسابقة.');
    onProgress('جارٍ جلب أعضاء القروب…');
    var users = await api.groupUsers(gid), list = [], failed = 0, done = 0;
    var fromIso = new Date(win.from).toISOString(), toIso = new Date(win.to).toISOString();
    await pool(users, 3, async function (u) {
      try {
        var trips = await api.driverTrips(u.ext, fromIso, toIso), q = qualify(c, trips, win.from, win.to);
        if (q.length) list.push({ u: q[0].driverId || u.id, p: u.phone, t: q.map(function (t) { return t.number; }), tm: q.map(function (t) { return new Date(t.createdAt).getTime(); }) });
      } catch (e) { if (e && e.code === 'NO_TOKEN') throw e; failed++; }
      done++; if (done % 10 === 0 || done === users.length) onProgress('فحص رحلات الكباتن: ' + done + ' / ' + users.length);
    }, 150); // about 3 workers x ~5 requests/s at most, so a big group does not load the dashboard
    list.sort(function (a, b) { return b.t.length - a.t.length; });
    var res = summarize(users.length, list, win, mode); res.failed = failed;
    if (c.res && c.res.amt) res.amt = c.res.amt; // keep the amount already typed
    return res;
  }
  // compute (if needed) and store the amount typed for each contest, before exporting
  async function prepare(cs, amts, onProgress) {
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], a = parseFloat(amts[c.id]);
      if (!c.res) { onProgress('حساب نتائج ' + (c.group || '') + ' (' + (i + 1) + '/' + cs.length + ')…'); c.res = await computeResults(c, 'duration', onProgress); if (a > 0) c.res.amt = a; await env.save(c); }
      else if (a > 0 && a !== c.res.amt) { c.res.amt = a; await env.save(c); }
    }
  }

  // ---------- dialog ----------
  var $ = function (id) { return document.getElementById(id); };
  function build() {
    if ($('resModal')) return;
    var st = document.createElement('style');
    st.textContent = '.resT{width:100%;border-collapse:collapse;font-size:12.5px;margin:6px 0}.resT td,.resT th{padding:4px 3px;border-bottom:1px dashed #E3E2E9;text-align:right}.resT td:nth-child(1){direction:ltr;text-align:center}' +
      '.resBox{max-height:200px;overflow:auto;border:1px solid #E3E2E9;border-radius:8px;margin:6px 0}#resModal input[type=number],#resModal select{width:100%}';
    document.head.appendChild(st);
    var d = document.createElement('div');
    d.innerHTML =
      '<div id="resModal" class="modal" hidden><div class="dlg" role="dialog" aria-modal="true"><div class="dhead" id="resTitle">النتائج وتقرير التعويض</div><div class="dbody">' +
      '<div id="resInfo" class="summary"></div>' +
      '<label for="resMode">فترة حساب الرحلات</label><select id="resMode"><option value="duration">خلال مدة المسابقة</option><option value="now">من الإرسال حتى الآن</option></select>' +
      '<button class="btn block" id="resRun" type="button" style="margin-top:8px">احسب النتائج</button>' +
      '<div id="resProg" class="dmsg"></div><div id="resStats" class="count" hidden></div><div id="resList"></div>' +
      '<label for="resAmt">مبلغ التعويض لكل رحلة (دينار)</label><input id="resAmt" type="number" step="0.01" min="0" inputmode="decimal" placeholder="اكتب المبلغ" disabled>' +
      '<div id="resTotal" class="hint"></div>' +
      '<div class="hint">هذه الأداة لا تُنشئ تعويضات. التقرير (Excel أو طباعة) يُسلَّم للقسم المسؤول عن التعويض.</div>' +
      '</div><div class="dfoot"><button class="btn cta" id="resXlsx" type="button" disabled>تنزيل التقرير Excel</button><button class="btn" id="resPrint" type="button" disabled>طباعة التقرير</button><button class="btn" id="resClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resPick" class="modal" hidden style="z-index:2050"><div class="dlg"><div class="dhead">تقرير التعويضات المستحقة</div><div class="dbody"><div class="hint" style="margin:0 0 6px">اختر مسابقة واحدة أو أكثر أو الكل، واكتب مبلغ التعويض لكل رحلة. المسابقات التي لم تُحسب نتائجها تُحسب تلقائياً.</div><div id="pkList" class="resBox" style="max-height:320px"></div><div id="pkMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="pkXlsx" type="button">تنزيل Excel</button><button class="btn" id="pkPrint" type="button">طباعة</button><button class="btn" id="pkAll" type="button">تحديد الكل</button><button class="btn" id="pkClose" type="button">إغلاق</button></div></div></div>';
    while (d.firstChild) document.body.appendChild(d.firstChild);
    $('resClose').addEventListener('click', function () { if (!running) $('resModal').hidden = true; });
    $('resRun').addEventListener('click', onRun);
    $('resAmt').addEventListener('input', onAmt);
    $('resAmt').addEventListener('change', function () { if (cur && cur.res) env.save(cur); });
    $('resXlsx').addEventListener('click', function () { if (cur && !running) { $('resProg').textContent = 'جارٍ تجهيز ملف Excel…'; exportXlsx([cur], stampName('Compensations_' + (cur.group || 'contest'))); $('resProg').textContent = ''; } });
    $('resPrint').addEventListener('click', function () { if (cur && !running) printReport([cur]); });
    $('pkClose').addEventListener('click', function () { $('resPick').hidden = true; });
    $('pkAll').addEventListener('click', onPkAll);
    $('pkXlsx').addEventListener('click', onPkXlsx);
    $('pkPrint').addEventListener('click', onPkPrint);
  }
  function renderInfo() {
    var c = cur, rows = [['المسابقة', esc(c.group + ' · ' + c.area)], ['أُرسلت', hhmm(c.sent.ts)], ['نصف القطر', esc(c.radius) + ' كم'], ['المكافأة المكتوبة', esc(c.amount + ' ' + c.unit) + ' لكل رحلة مكتملة']];
    $('resInfo').innerHTML = rows.map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
    $('resTitle').textContent = 'النتائج وتقرير التعويض · ' + c.group;
  }
  function renderStats() {
    var c = cur, r = c.res, box = $('resStats'), list = $('resList');
    if (!r) { box.hidden = true; list.innerHTML = ''; $('resPrint').disabled = true; $('resXlsx').disabled = true; $('resAmt').disabled = true; $('resAmt').value = ''; renderTotal(); return; }
    $('resAmt').disabled = false; if (document.activeElement !== $('resAmt')) $('resAmt').value = amtOf(c) || '';
    $('resPrint').disabled = !r.trips; $('resXlsx').disabled = !r.trips; box.hidden = false;
    box.innerHTML = 'وصلت المسابقة إلى <b>' + r.reached + '</b> كابتن · أنجز <b>' + r.drivers + '</b> كابتن · <b>' + r.trips + '</b> رحلة في المنطقة' +
      '<br><span style="font-weight:400;font-size:12px">حُسبت ' + hhmm(r.at) + ' · من ' + hhmm(r.from) + ' إلى ' + hhmm(r.to) + (r.failed ? ' · تعذّر فحص ' + r.failed + ' كابتن' : '') + '</span>';
    var rows = dueRows(c), has = amtOf(c) > 0;
    list.innerHTML = rows.length ? '<div class="resBox"><table class="resT"><tr><th>الهاتف</th><th>رحلات</th><th>المستحق (دينار)</th></tr>' +
      rows.map(function (x) { return '<tr><td>' + esc(x.p || '—') + '</td><td>' + x.n + '</td><td>' + (has ? money(x.amount) : '—') + '</td></tr>'; }).join('') + '</table></div>' : '<div class="hint">لا يوجد كباتن أنجزوا رحلة داخل المنطقة في هذه الفترة.</div>';
    renderTotal();
  }
  function renderTotal() {
    var c = cur, n = (c.res && c.res.trips) || 0;
    $('resTotal').textContent = !c.res ? '' : !n ? 'لا توجد رحلات مؤهلة للتعويض.' : amtOf(c) ? 'المطلوب تعويضه: ' + n + ' رحلة × ' + money(amtOf(c)) + ' = ' + money(dueTotal(c)) + ' دينار' : 'اكتب المبلغ لعرض الإجمالي المطلوب تعويضه (' + n + ' رحلة).';
  }
  function onAmt() {
    if (!cur || !cur.res) return; var a = parseFloat($('resAmt').value);
    if (a > 0) cur.res.amt = a; else delete cur.res.amt;
    renderStats();
  }
  async function onRun() {
    if (running) return; running = true; $('resRun').disabled = true; var prog = $('resProg'); prog.className = 'dmsg';
    try {
      var res = await computeResults(cur, $('resMode').value, function (t) { prog.textContent = t; });
      cur.res = res; await env.save(cur); prog.textContent = ''; renderStats();
    } catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر الحساب: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; $('resRun').disabled = false; }
  }

  // ---------- printable report ----------
  function reportHTML(cs, now) {
    var grand = 0, grandTrips = 0, grandCap = 0;
    var secs = cs.map(function (c) {
      var rows = dueRows(c), r = c.res || {}, a = amtOf(c), tot = dueTotal(c), trips = r.trips || 0; grand += tot; grandTrips += trips; grandCap += rows.length;
      var body = rows.map(function (x, i) {
        return '<tr><td>' + (i + 1) + '</td><td dir="ltr">' + esc(x.p || '—') + '</td><td dir="ltr" class="tr">' + esc(x.trips.join(' ، ')) + '</td><td>' + x.n + '</td><td>' + (a ? money(x.amount) : '—') + '</td></tr>';
      }).join('');
      return '<section><h2>' + esc(c.group || '') + ' · ' + esc(c.area || '') + '</h2>' +
        '<div class="meta">أُرسلت: ' + esc(c.sent ? hhmm(c.sent.ts) : '—') + ' · نصف القطر ' + esc(c.radius) + ' كم · المكافأة المكتوبة ' + esc((c.amount || '') + ' ' + (c.unit || '')) + ' لكل رحلة مكتملة</div>' +
        '<div class="kpis"><div><b>' + esc(r.reached == null ? '—' : r.reached) + '</b><span>كابتن وصلتهم المسابقة</span></div><div><b>' + esc(r.drivers == null ? '—' : r.drivers) + '</b><span>كابتن أنجز</span></div><div><b>' + trips + '</b><span>رحلة مؤهلة</span></div><div><b>' + (a ? money(a) : '—') + '</b><span>دينار لكل رحلة</span></div><div><b>' + (a ? money(tot) : '—') + '</b><span>دينار المطلوب تعويضه</span></div></div>' +
        '<table><tr><th>#</th><th>رقم الهاتف</th><th>أرقام الرحلات</th><th>عدد الرحلات</th><th>المستحق (دينار)</th></tr>' + body + '<tr class="tot"><td colspan="3">الإجمالي</td><td>' + trips + '</td><td>' + (a ? money(tot) : '—') + '</td></tr></table></section>';
    }).join('');
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير التعويضات المستحقة لمسابقات الذروة</title><style>' +
      '@page{size:A4;margin:14mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      'section{padding:12px 18px;page-break-inside:avoid}h2{font-size:16px;color:#043CA1;margin:8px 0 2px}.meta{color:#464555;margin-bottom:8px}.kpis{display:flex;gap:8px;margin:8px 0}.kpis div{flex:1;border:1px solid #D5DEF3;background:#F3F6FD;border-radius:8px;padding:6px;text-align:center}.kpis b{display:block;font-size:18px;color:#043CA1}.kpis span{font-size:11px;color:#464555}' +
      'table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border:1px solid #C9CDDA;padding:4px 6px;text-align:center}th{background:#E8EEFB}td.tr{font-size:11px;word-break:break-all}tr.tot td{font-weight:800;background:#FDEBD3}.grand{margin:14px 18px;padding:10px;border:2px solid #043CA1;border-radius:10px;font-size:15px;font-weight:800}.sign{display:flex;gap:40px;margin:30px 18px 10px}.sign div{flex:1;border-top:1px solid #292935;padding-top:6px;text-align:center}.foot{color:#777;font-size:11px;margin:6px 18px}' +
      '@media print{.noprint{display:none}}</style></head><body><header><h1>تقرير التعويضات المستحقة لمسابقات الذروة</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      (secs || '<p style="padding:18px">لا توجد مسابقات في التقرير.</p>') +
      '<div class="grand">إجمالي المسابقات في هذا التقرير: ' + grandCap + ' كابتن · ' + grandTrips + ' رحلة · ' + money(r3(grand)) + ' دينار مطلوب تعويضها</div>' +
      '<div class="sign"><div>أعدّه</div><div>راجعه</div><div>اعتمده</div></div><div class="foot">رحلة مؤهلة = رحلة مكتملة لكابتن وصلته المسابقة، بدأت أثناء المسابقة وانطلقت من داخل نصف القطر. المبالغ بالدينار. التعويض ينفّذه القسم المختص.</div></body></html>';
  }
  // opens the printable report in a new tab (the window is opened inside the click, so popups are not blocked)
  function printReport(cs) {
    var w = window.open('', '_blank'); if (!w) { env.toast('اسمح بالنوافذ المنبثقة لطباعة التقرير'); return false; }
    w.document.open(); w.document.write(reportHTML(cs, Date.now())); w.document.close();
    setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 500);
    return true;
  }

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
  // sheets: 1) one row per qualifying trip  2) one row per captain (all chosen contests)  3) one row per contest
  function xlsxBytes(cs, now) {
    var H = function (t) { return { v: t, s: 1 }; };
    var trips = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('رقم الهاتف'), H('رقم الرحلة'), H('وقت الرحلة'), H('المبلغ المستحق (دينار)')]];
    var caps = {}, capOrder = [];
    var summary = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('نصف القطر (كم)'), H('المكافأة المكتوبة'), H('كباتن وصلتهم المسابقة'), H('كباتن أنجزوا'), H('رحلات مؤهلة'), H('المبلغ لكل رحلة'), H('المطلوب تعويضه (دينار)')]];
    var gTrips = 0, gTot = 0;
    cs.forEach(function (c) {
      var r = c.res || {}, a = amtOf(c), n = 0;
      (r.list || []).forEach(function (x) {
        var key = x.p || x.u;
        if (!caps[key]) { caps[key] = { p: x.p || '', n: 0, amt: 0, cs: [] }; capOrder.push(key); }
        var cp = caps[key]; if (cp.cs.indexOf(c.group) < 0) cp.cs.push(c.group);
        x.t.forEach(function (t, i) {
          n++; cp.n++; cp.amt += a;
          trips.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), x.p || '', String(t), tstamp(x.tm && x.tm[i]), a ? { v: a, s: 2 } : '']);
        });
      });
      var tot = r3(a * n); gTrips += n; gTot += tot;
      summary.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), Number(c.radius) || '', (c.amount || '') + ' ' + (c.unit || ''), r.reached == null ? '' : r.reached, r.drivers == null ? '' : r.drivers, n, a ? { v: a, s: 2 } : '', a ? { v: tot, s: 2 } : '']);
    });
    gTot = r3(gTot);
    summary.push([{ v: 'الإجمالي', s: 3 }, '', '', '', '', '', '', { v: gTrips, s: 3 }, '', { v: gTot, s: 3 }]);
    trips.push([{ v: 'الإجمالي', s: 3 }, '', '', '', { v: gTrips + ' رحلة', s: 3 }, '', { v: gTot, s: 3 }]);
    var capRows = [[H('رقم الهاتف'), H('عدد الرحلات'), H('المستحق (دينار)'), H('المسابقات')]];
    capOrder.sort(function (a, b) { return caps[b].n - caps[a].n; }).forEach(function (k) { var cp = caps[k]; capRows.push([cp.p, cp.n, { v: r3(cp.amt), s: 2 }, cp.cs.join(' ، ')]); });
    capRows.push([{ v: 'الإجمالي (' + capOrder.length + ' كابتن)', s: 3 }, { v: gTrips, s: 3 }, { v: gTot, s: 3 }, '']);
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>';
    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="الرحلات" sheetId="1" r:id="rId1"/><sheet name="لكل كابتن" sheetId="2" r:id="rId2"/><sheet name="الملخص" sheetId="3" r:id="rId3"/></sheets></workbook>';
    var wbr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    return zipStore([{ name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rels }, { name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: wbr }, { name: 'xl/styles.xml', data: STYLES },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml(trips, [14, 22, 17, 17, 16, 17, 18]) }, { name: 'xl/worksheets/sheet2.xml', data: sheetXml(capRows, [20, 12, 16, 30]) }, { name: 'xl/worksheets/sheet3.xml', data: sheetXml(summary, [14, 22, 17, 12, 16, 16, 12, 12, 14, 18]) }]);
  }
  function downloadBytes(bytes, name, type) {
    var blob = new Blob([bytes], { type: type }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function exportXlsx(cs, name) {
    downloadBytes(xlsxBytes(cs, Date.now()), name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  function stampName(prefix) { var d = new Date(); return prefix + '_' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.xlsx'; }

  // ---------- choose which contests go into the report ----------
  function pkSent() { return env.getState().contests.filter(function (c) { return c.sent; }); }
  function pkChosen() {
    var ids = {}; [].forEach.call($('pkList').querySelectorAll('input[type=checkbox]'), function (b) { if (b.checked) ids[b.dataset.id] = 1; });
    return pkSent().filter(function (c) { return ids[c.id]; });
  }
  function pkAmts() {
    var m = {}; [].forEach.call($('pkList').querySelectorAll('input[data-amt]'), function (b) { m[b.dataset.amt] = b.value; }); return m;
  }
  function pick() {
    build(); var cs = pkSent(), box = $('pkList'); $('pkMsg').textContent = ''; $('pkMsg').className = 'dmsg';
    if (!cs.length) { env.toast('لا توجد مسابقات مُرسلة بعد'); return; }
    box.innerHTML = cs.map(function (c) {
      var r = c.res, tag = r ? (r.trips ? r.trips + ' رحلة · ' + r.drivers + ' كابتن' : 'لا رحلات مؤهلة') : 'النتائج ستُحسب تلقائياً';
      return '<div style="display:flex;gap:8px;align-items:center;padding:7px 8px;border-bottom:1px dashed #E3E2E9"><input type="checkbox" data-id="' + esc(c.id) + '"' + (r && r.trips ? ' checked' : '') + ' style="width:auto"><span style="flex:1"><b>' + esc(c.group || '') + '</b> · ' + esc(c.area || '') + '<br><small style="color:#464555">' + esc(hhmm(c.sent.ts)) + ' · ' + esc(tag) + '</small></span>' +
        '<input type="number" data-amt="' + esc(c.id) + '" step="0.01" min="0" inputmode="decimal" placeholder="دينار/رحلة" value="' + (amtOf(c) || '') + '" style="width:96px"></div>';
    }).join('');
    $('pkAll').textContent = 'تحديد الكل'; $('resPick').hidden = false;
  }
  function onPkAll() {
    var boxes = [].slice.call($('pkList').querySelectorAll('input[type=checkbox]')), allOn = boxes.every(function (b) { return b.checked; });
    boxes.forEach(function (b) { b.checked = !allOn; }); $('pkAll').textContent = allOn ? 'تحديد الكل' : 'إلغاء التحديد';
  }
  async function pkGo(kind) {
    var cs = pkChosen(), msg = $('pkMsg'); if (!cs.length) { msg.className = 'dmsg err'; msg.textContent = 'اختر مسابقة واحدة على الأقل.'; return; }
    if (running) return; running = true; $('pkXlsx').disabled = true; $('pkPrint').disabled = true; msg.className = 'dmsg'; msg.textContent = 'جارٍ التجهيز…';
    var w = null;
    if (kind === 'print') { w = window.open('', '_blank'); if (!w) { env.toast('اسمح بالنوافذ المنبثقة لطباعة التقرير'); running = false; $('pkXlsx').disabled = false; $('pkPrint').disabled = false; msg.textContent = ''; return; } }
    try {
      await prepare(cs, pkAmts(), function (t) { msg.textContent = t; });
      var noAmt = cs.filter(function (c) { return !amtOf(c) && c.res && c.res.trips; }).map(function (c) { return c.group; });
      if (kind === 'xlsx') exportXlsx(cs, cs.length === 1 ? stampName('Compensations_' + (cs[0].group || 'contest')) : stampName('Compensations_' + cs.length + '_contests'));
      else { w.document.open(); w.document.write(reportHTML(cs, Date.now())); w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 500); }
      msg.className = 'dmsg ' + (noAmt.length ? '' : 'ok'); msg.textContent = (kind === 'xlsx' ? 'تم تنزيل الملف' : 'فُتح التقرير للطباعة') + ' (' + cs.length + ' مسابقة).' + (noAmt.length ? '\nلم يُكتب مبلغ لـ: ' + noAmt.join('، ') + ' (ستظهر المبالغ فارغة).' : '');
    } catch (e) {
      if (w) { try { w.close(); } catch (x) {} }
      msg.className = 'dmsg err'; msg.textContent = 'تعذّر: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e);
    } finally { running = false; $('pkXlsx').disabled = false; $('pkPrint').disabled = false; }
  }
  function onPkXlsx() { return pkGo('xlsx'); }
  function onPkPrint() { return pkGo('print'); }

  // ---------- status of a contest's results (for the log) ----------
  function status(c) {
    if (!c || !c.sent) return null;
    if (!c.res) return { k: 'unk', text: 'النتائج لم تُحسب', bg: '#EEF0F6', fg: '#464555' };
    if (!c.res.trips) return { k: 'none0', text: 'لا رحلات مؤهلة', bg: '#EEF0F6', fg: '#464555' };
    if (amtOf(c)) return { k: 'ready', text: 'المطلوب تعويضه ' + money(dueTotal(c)) + ' دينار', bg: '#E3F4E3', fg: '#1C8E1C' };
    return { k: 'ready', text: c.res.trips + ' رحلة مؤهلة · المبلغ غير محدد', bg: '#FDEBD3', fg: '#9a5200' };
  }
  function chip(c) { var s = status(c); return s ? '<span class="chip" style="background:' + s.bg + ';color:' + s.fg + '">' + esc(s.text) + '</span>' : ''; }
  function matches(c, f) {
    if (!f || f === 'all') return true; var s = status(c); if (!s) return false;
    if (f === 'unk') return s.k === 'unk'; if (f === 'yes') return s.k === 'ready'; if (f === 'none') return s.k === 'none0'; return true;
  }

  function open(id) {
    var c = env.getState().contests.filter(function (x) { return x.id === id; })[0];
    if (!c || !c.sent) { env.toast('هذه المسابقة لم تُرسل بعد'); return; }
    build(); cur = c; $('resProg').textContent = ''; $('resMode').value = (c.res && c.res.mode) || 'duration';
    renderInfo(); renderStats(); $('resModal').hidden = false;
  }
  function init(e) { env = e; }

  g.PKR = { status: status, chip: chip, matches: matches, pick: pick, xlsxBytes: xlsxBytes, reportHTML: reportHTML, dueRows: dueRows, dueTotal: dueTotal, init: init, open: open, windowOf: windowOf, qualify: qualify, summarize: summarize, summaryText: summaryText, computeResults: computeResults, prepare: prepare, _setEnv: init };
})(typeof self !== 'undefined' ? self : window);
