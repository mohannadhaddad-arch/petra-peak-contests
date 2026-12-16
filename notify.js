// "Notification only": send a message to the captains around a point, WITHOUT a contest (same as the admin's
// Drivers Location > Pick point for group campaign > Add drivers to group & notify, group "Notification", address "عمان").
// Shared by the extension and the phone page. The text is typed once (it fills the English and the Arabic fields), and it is checked
// for spelling / typing mistakes before it can be sent (a built-in checker + the browser's own spell check), then shown again in the confirm dialog.
(function (g) {
  'use strict';
  var GROUP = 'Notification', ADDRESS = 'عمان', LIM = { title: 65, body: 240 }, LOGK = 'pk_notify_log', PIN_N = 5, IGNK = 'pk_notify_ignore';

  // five pinned texts: always visible, synced between PC and phone, never part of the (trimmed) send log. Slots never saved fall back to these.
  var PIN_DEFAULTS = [
    { t: "🔥 الذروة الصباحية بدأت", b: "كل المكافآت في رحلة واحدة ذروة + مسابقات صباحية + مسابقات المناطق + مسابقة الضمان + تعويض المسافات البعيدة، كلها في رحلة وحدة 🚗 📍 الجبيهة • تلاع العلي • الجامعة • خلدا 💙" },
    { t: "🚗 توجد رحلات قريبة منك!", b: "ابقَ متاحاً لاستقبال الرحلات في منطقتك، واغتنم فرصة الذروة الصباحية لزيادة عدد رحلاتك وأرباحك. 🌅" },
    { t: "لا تفوّتوا فرصة الذروة الصباحية! 🚗", b: "توجّهوا إلى المناطق الحيوية: 📍 الجبيهة 📍 دوار المدينة الرياضية 📍 تلاع العلي كونوا بالقرب من مناطق الطلب لزيادة فرص استقبال الرحلات وتحقيق دخل أفضل." },
    { t: "🚗 توجد رحلات قريبة منك!", b: "ابقَ متاحاً لاستقبال الرحلات في منطقتك، واغتنم فرصة الذروة المسائية لزيادة عدد رحلاتك وأرباحك." },
    null
  ];

  // ---------- text checks (pure, tested in node) ----------
  var AR_FIX = {
    'اشعار': 'إشعار', 'اشعارات': 'إشعارات', 'انشاء': 'إنشاء', 'اذا': 'إذا', 'الى': 'إلى', 'لاكن': 'لكن', 'هاذا': 'هذا', 'هاذه': 'هذه', 'هاذي': 'هذي',
    'ذالك': 'ذلك', 'كذالك': 'كذلك', 'اللذي': 'الذي', 'اللتي': 'التي', 'الذى': 'الذي', 'التى': 'التي', 'الان': 'الآن', 'ألان': 'الآن',
    'اكثر': 'أكثر', 'اقل': 'أقل', 'اكبر': 'أكبر', 'اعلى': 'أعلى', 'افضل': 'أفضل', 'احسن': 'أحسن', 'اسرع': 'أسرع',
    'اسبوع': 'أسبوع', 'اسبوعي': 'أسبوعي', 'اضافي': 'إضافي', 'اضافية': 'إضافية', 'اضافيه': 'إضافية', 'اضافة': 'إضافة', 'اعلان': 'إعلان', 'اجازة': 'إجازة',
    'اجراء': 'إجراء', 'ارجو': 'أرجو', 'ارجوا': 'أرجو', 'ارسال': 'إرسال', 'ارسل': 'أرسل', 'ادارة': 'إدارة', 'اداره': 'إدارة', 'امكانية': 'إمكانية',
    'مكافاة': 'مكافأة', 'مكافاه': 'مكافأة', 'مكافأه': 'مكافأة', 'مكافات': 'مكافآت', 'مسابقه': 'مسابقة', 'منطقه': 'منطقة', 'رحله': 'رحلة', 'مكتمله': 'مكتملة',
    'ذروه': 'ذروة', 'فرصه': 'فرصة', 'ساعه': 'ساعة', 'دقيقه': 'دقيقة', 'ثانيه': 'ثانية', 'حاله': 'حالة', 'خدمه': 'خدمة', 'بدايه': 'بداية', 'نهايه': 'نهاية',
    'جديده': 'جديدة', 'يوميه': 'يومية', 'زياده': 'زيادة', 'اسعار': 'أسعار', 'ارباح': 'أرباح', 'اوقات': 'أوقات', 'اهلا': 'أهلاً', 'انتم': 'أنتم', 'انت': 'أنت', 'انا': 'أنا',
    'اول': 'أول', 'اولا': 'أولاً', 'ايضا': 'أيضاً', 'ايام': 'أيام', 'اين': 'أين', 'ايها': 'أيها', 'اتمنى': 'أتمنى', 'اود': 'أود', 'اريد': 'أريد', 'اصبح': 'أصبح',
    'رجاءا': 'رجاءً', 'رجاءاً': 'رجاءً', 'مساءا': 'مساءً', 'مساءاً': 'مساءً', 'اليكم': 'إليكم', 'اخواني': 'إخواني'
  };
  var EN_FIX = { recieve: 'receive', tommorow: 'tomorrow', tomorow: 'tomorrow', tommorrow: 'tomorrow', adress: 'address', definately: 'definitely', seperate: 'separate', occured: 'occurred', untill: 'until', wich: 'which', becuase: 'because', thier: 'their', teh: 'the', acheive: 'achieve', begining: 'beginning', mesage: 'message', notifcation: 'notification', notificaton: 'notification', captian: 'captain', captin: 'captain', bonous: 'bonus', avalible: 'available', availible: 'available', accomodate: 'accommodate' };
  var PREFIX = ['', 'و', 'ف', 'ب', 'ل', 'ك', 'ال', 'وال', 'فال', 'بال', 'كال', 'لل'];
  var PHRASE_RE = /(^|\s)((?:ا|إ)?نشاء\s*الله|ان\s*شاء\s*الله|ان\s*شاءالله)(?=\s|$|[.,،!؟?])/g, PHRASE_OK = 'إن شاء الله';

  function clean(s) {   // invisible marks out, one space between words, trimmed lines
    return String(s == null ? '' : s).normalize('NFC').replace(/[​-‏‪-‮⁦-⁩﻿]/g, '').replace(/ـ/g, '').replace(/ /g, ' ')
      .split(/\r?\n/).map(function (l) { return l.replace(/[ \t]{2,}/g, ' ').trim(); }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  function stripMarks(w) { return w.replace(/[ً-ٰٟ]/g, ''); }
  function wordFix(w) {   // -> corrected word or null
    var bare = stripMarks(w), lw = bare.toLowerCase();
    if (/^[A-Za-z']+$/.test(bare)) { var e = EN_FIX[lw]; if (!e) return null; return bare[0] === bare[0].toUpperCase() && bare.length > 1 && bare !== bare.toUpperCase() ? e[0].toUpperCase() + e.slice(1) : e; }
    for (var i = 0; i < PREFIX.length; i++) {
      var p = PREFIX[i]; if (p && bare.indexOf(p) !== 0) continue; var rest = bare.slice(p.length);
      if (rest && Object.prototype.hasOwnProperty.call(AR_FIX, rest)) return p + AR_FIX[rest];
    }
    return null;
  }
  // text -> [{sev:'err'|'warn', code, msg, from, to, at}]  (err blocks the sending; ignore = {word:true})
  function check(text, kind, ignore) {
    ignore = ignore || {}; var out = [], t = String(text == null ? '' : text), c = clean(t), lim = LIM[kind];
    if (!c) { out.push({ sev: 'err', code: 'empty', msg: kind === 'title' ? 'اكتب العنوان' : 'اكتب نص الإشعار' }); return out; }
    if (lim && c.length > lim) out.push({ sev: 'err', code: 'len', msg: 'أطول من ' + lim + ' حرفاً (الآن ' + c.length + ')' });
    if (c !== t.trim() || /[ \t]{2,}/.test(t)) out.push({ sev: 'warn', code: 'ws', msg: 'مسافات زائدة أو رموز مخفية (تُنظَّف تلقائياً عند الإرسال)', fix: 'clean' });
    var re = /[ء-يً-ٰٟ]+|[A-Za-z']+/g, m, prev = null, prevEnd = 0;
    while ((m = re.exec(c))) {
      var w = m[0], key = stripMarks(w).toLowerCase();
      var f = ignore[key] ? null : wordFix(w);
      if (f && f !== w) out.push({ sev: 'err', code: 'word', msg: '«' + w + '» ← الصحيح: «' + f + '»', from: w, to: f, at: m.index });
      if (prev !== null && prev.toLowerCase() === key && w.length > 1 && !ignore['dup:' + key] && /^\s+$/.test(c.slice(prevEnd, m.index))) out.push({ sev: 'err', code: 'dup', msg: 'كلمة مكررة: «' + w + ' ' + w + '»', from: c.slice(prevEnd - w.length, m.index + w.length), to: w, at: prevEnd - w.length, ignoreKey: 'dup:' + key });
      prev = key; prevEnd = m.index + w.length;
    }
    var px; PHRASE_RE.lastIndex = 0; while ((px = PHRASE_RE.exec(c))) { out.push({ sev: 'err', code: 'word', msg: '«' + px[2] + '» ← الصحيح: «' + PHRASE_OK + '»', from: px[2], to: PHRASE_OK, at: px.index + px[1].length }); }
    var sp = c.match(/\s[،,.؟?!:؛](?!\d)/); if (sp) out.push({ sev: 'warn', code: 'sp1', msg: 'مسافة قبل علامة الترقيم', fix: 'punct' });
    if (/[،؛:](?=[ء-يً-ٰٟA-Za-z])/.test(c) || /[.؟?!](?=[ء-يً-ٰٟ])/.test(c)) out.push({ sev: 'warn', code: 'sp2', msg: 'علامة ترقيم بلا مسافة بعدها', fix: 'punct' });
    if (/([!؟?،])\1/.test(c) || /\.{4,}/.test(c)) out.push({ sev: 'warn', code: 'rep', msg: 'علامات ترقيم مكررة', fix: 'punct' });
    var ar = /[٠-٩]/.test(c), la = /[0-9]/.test(c); if (ar && la) out.push({ sev: 'warn', code: 'digits', msg: 'خلط بين الأرقام العربية (٠١٢) والإنجليزية (012)' });
    var o1 = (c.match(/\(/g) || []).length, o2 = (c.match(/\)/g) || []).length; if (o1 !== o2) out.push({ sev: 'err', code: 'paren', msg: 'قوس غير مغلق ( )' });
    var q = (c.match(/"/g) || []).length; if (q % 2) out.push({ sev: 'err', code: 'quote', msg: 'علامة اقتباس غير مغلقة' });
    return out;
  }
  function fixPunct(c) {
    return c.replace(/\s+([،,.؟?!:؛])(?!\d)/g, '$1').replace(/([،؛:])(?=[ء-يً-ٰٟA-Za-z])/g, '$1 ').replace(/([.؟?!])(?=[ء-يً-ٰٟ])/g, '$1 ').replace(/([!؟?،])\1+/g, '$1').replace(/(\.)\1{3,}/g, '...');
  }
  // applies the suggested corrections; ignore = words the user said are correct. Returns the new text.
  function autoFix(text, ignore) {
    var c = fixPunct(clean(text));
    c = c.replace(PHRASE_RE, function (all, lead) { return lead + PHRASE_OK; });
    c = c.replace(/[ء-يً-ٰٟ]+|[A-Za-z']+/g, function (w) { if ((ignore || {})[stripMarks(w).toLowerCase()]) return w; var f = wordFix(w); return f || w; });
    c = c.replace(/([ء-يً-ٰٟA-Za-z']{2,})(\s+\1)+(?=\s|$|[.,،!؟?])/g, function (all, w) { return (ignore || {})['dup:' + w.toLowerCase()] ? all : w; });
    return c;
  }
  function payloadFor(o) {   // o: {lat,lng,radius,group:{id,name},statuses,title,body,stay}
    var title = clean(o.title), body = clean(o.body);
    var p = { point: { lat: +o.lat, lng: +o.lng }, address: ADDRESS, radius: Number(o.radius), groupId: o.group.id, groupName: o.group.name, statuses: o.statuses, recencySeconds: 15 * 60, maxDrivers: 5000,
      notification: { title: title, description: body, titleArabic: title, descriptionArabic: body } };
    if (o.stay) p.expiryMinutes = o.stay;
    return p;
  }

  // ---------- screen ----------
  var STAY = { '15 min': 15, '30 min': 30, '45 min': 45, '1 hour': 60, '2 hours': 120, '4 hours': 240, 'Never': null };
  var env = null, root = null, map = null, layer = null, pin = null, circle = null, pt = null, busy = false, dlg = { est: null, ready: false };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function ls(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
  function ign() { return ls(IGNK) || {}; }
  function logList() { return ls(LOGK) || []; }
  function stamp(ts) { var d = new Date(ts), p = function (n) { return (n < 10 ? '0' : '') + n; }; return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function statuses() { var a = []; if ($('ntAv').checked) a.push('AVAILABLE'); if ($('ntUn').checked) a.push('UNAVAILABLE'); return a; }

  var CSS = '.ntPin{width:30px;height:30px;background:#043CA1;border:3px solid #fff;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 8px rgba(0,0,0,.45);position:relative;margin:-30px 0 0 -15px}.ntPin:after{content:"";position:absolute;width:10px;height:10px;background:#fff;border-radius:50%;top:7px;left:7px}' +
    '#ntMap{height:340px;border:1px solid #D5DEF3;border-radius:14px;margin:8px 0;overflow:hidden;background:#EEF1F7}.ntIss{margin:6px 0;display:grid;gap:5px}.ntIss div{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:13px;padding:5px 8px;border-radius:8px}' +
    '.ntIss .err{background:#FBE0E3;color:#8c0b17;font-weight:700}.ntIss .warn{background:#FFF3DC;color:#7a4b00}.ntIss .ok{background:#DFF3DF;color:#14631a;font-weight:700}.ntIss button{border:1px solid currentColor;background:#fff;border-radius:7px;padding:2px 9px;font:inherit;font-size:12px;cursor:pointer;color:inherit}' +
    '.ntPrev{border:2px solid #043CA1;border-radius:10px;padding:8px 10px;margin:6px 0;background:#F7FAFF;white-space:pre-wrap;word-break:break-word;font-size:16px;line-height:1.6}.ntPrev small{display:block;color:#464555;font-size:11px;margin-bottom:2px}' +
    '.ntPins{display:grid;gap:8px}.ntPins .pn{border:2px solid #043CA1;border-radius:12px;padding:8px 10px;background:#F7FAFF}.ntPins .pn.empty{border:2px dashed #B8C4E0;background:#fff}.ntPins .pn b{display:block}.ntPins .pn .tx{white-space:pre-wrap;word-break:break-word;font-size:13px;margin:3px 0 6px}.ntPins .pn .ab{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.ntPins .pn .no{font-size:11px;color:#464555;margin-inline-end:auto}.ntChips{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.ntChips button{border:1px solid #D5DEF3;background:#fff;border-radius:999px;padding:4px 11px;font:inherit;font-size:12px;cursor:pointer}.ntLog{display:grid;gap:6px;margin-top:6px}.ntLog div{border:1px solid #E3E2E9;border-radius:9px;padding:6px 8px;font-size:12px}';

  function build() {
    root.innerHTML = '<style>' + CSS + '</style>' +
      '<div class="card"><h2>📌 نصوص مثبّتة (٥)</h2><div class="hint block">نصوص جاهزة تبقى دائماً هنا ولا تختفي من السجل، وتظهر على الكمبيوتر والهاتف معاً. «استخدم» يملأ العنوان والنص أدناه، و«احفظ هنا» يحفظ ما كتبته الآن في هذه الخانة.</div><div id="ntPins" class="ntPins"></div></div>' +
      '<div class="card"><h2>إرسال إشعار فقط (بدون مسابقة)</h2>' +
      '<div class="hint block">١) اضغط على الخريطة أو اسحب الدبوس لتحديد النقطة (الدبوس يتحرك بحرية) · ٢) حدّد نصف القطر · ٣) اكتب العنوان والنص مرة واحدة (يُملأ الحقلان الإنجليزي والعربي تلقائياً) · ٤) راجع التدقيق ثم أرسل. القروب دائماً <b>Notification</b> والعنوان <b>عمان</b>.</div>' +
      '<div id="ntChips" class="ntChips"></div>' +
      '<div style="display:flex;gap:6px"><input id="ntQ" placeholder="ابحث عن مكان بالاسم (اختياري)" style="flex:1"><button class="btn" id="ntFind" type="button">بحث</button></div><div id="ntRes" class="list"></div>' +
      '<div id="ntMap"></div><div id="ntCo" class="hint" dir="ltr" style="text-align:right">لم تُحدَّد نقطة بعد</div>' +
      '<div class="row2"><div><label for="ntRad">نصف القطر (كم)</label><input id="ntRad" type="number" step="0.5" min="0.5" value="3" inputmode="decimal"></div>' +
      '<div><label for="ntStay">مدة البقاء في القروب</label><select id="ntStay" dir="ltr"><option>15 min</option><option>30 min</option><option>45 min</option><option selected>1 hour</option><option>2 hours</option><option>4 hours</option><option>Never</option></select></div></div>' +
      '<div style="margin:6px 0"><label style="display:block;margin-bottom:4px">الكباتن المستهدفون</label><div style="display:flex;gap:18px;flex-wrap:wrap"><label style="display:flex;align-items:center;gap:6px;font-weight:600"><input type="checkbox" id="ntAv" checked style="width:auto"> متاح (Available)</label><label style="display:flex;align-items:center;gap:6px;font-weight:600"><input type="checkbox" id="ntUn" checked style="width:auto"> غير متاح (Unavailable)</label></div></div>' +
      '<label for="ntTitle">عنوان الإشعار <span class="hint" id="ntTc"></span></label><input id="ntTitle" maxlength="200" spellcheck="true" lang="ar" autocomplete="off">' +
      '<label for="ntBody" style="margin-top:6px">نص الإشعار <span class="hint" id="ntBc"></span></label><textarea id="ntBody" rows="4" spellcheck="true" lang="ar"></textarea>' +
      '<div id="ntIss" class="ntIss"></div>' +
      '<div class="actions"><button class="btn" id="ntFix" type="button">تصحيح تلقائي</button><button class="btn" id="ntEst" type="button">فحص عدد الكباتن</button><button class="btn cta" id="ntSend" type="button" disabled>إرسال الإشعار…</button></div>' +
      '<div id="ntOut" class="hint block"></div></div>' +
      '<div class="card"><h2>آخر الإشعارات المرسلة من هنا</h2><div class="actions"><button class="btn small" id="ntAllX" type="button">تقرير Excel لكل الإشعارات</button></div><div id="ntLog" class="ntLog"></div></div>' +
      '<div id="ntModal" class="modal" hidden style="z-index:2100"><div class="dlg" role="dialog" aria-modal="true"><div class="dhead">تأكيد إرسال إشعار</div><div class="dbody">' +
      '<div class="hint block">اقرأ النص حرفاً حرفاً كما سيصل للكباتن:</div><div class="ntPrev"><small>العنوان</small><span id="ntPT"></span></div><div class="ntPrev"><small>النص</small><span id="ntPB"></span></div>' +
      '<div id="ntSum" class="summary"></div><div id="ntPvMap" class="minimap"></div><div id="ntPvInfo" class="hint"></div><div id="ntCnt" class="count">جارٍ حساب عدد الكباتن…</div><div id="ntWarn" class="warn"></div>' +
      '<label class="chk" style="display:flex;gap:6px;align-items:flex-start;font-weight:700;margin:6px 0"><input type="checkbox" id="ntOk" style="width:auto;margin-top:3px"> راجعت العنوان والنص وهما خاليان من الأخطاء الإملائية</label>' +
      '<label id="ntDupW" class="chk" hidden style="display:flex;gap:6px;align-items:flex-start;font-weight:700;margin:6px 0;color:#C70010"><input type="checkbox" id="ntDup" style="width:auto;margin-top:3px"><span id="ntDupT"></span></label>' +
      '<div id="ntMsg" class="dmsg"></div></div><div class="dfoot"><button class="btn cta" id="ntYes" disabled>نعم، أرسل الإشعار</button><button class="btn" id="ntNo">إلغاء</button></div></div></div>';
    $('ntFind').addEventListener('click', find); $('ntQ').addEventListener('keydown', function (e) { if (e.key === 'Enter') find(); });
    $('ntRad').addEventListener('input', function () { draw(true); refresh(); });
    ['ntTitle', 'ntBody'].forEach(function (id) { $(id).addEventListener('input', refresh); });
    $('ntAv').addEventListener('change', refresh); $('ntUn').addEventListener('change', refresh);
    $('ntFix').addEventListener('click', function () { var ig = ign(); $('ntTitle').value = autoFix($('ntTitle').value, ig); $('ntBody').value = autoFix($('ntBody').value, ig); refresh(); });
    $('ntIss').addEventListener('click', onIssue);
    $('ntEst').addEventListener('click', estimate); $('ntSend').addEventListener('click', openConfirm);
    $('ntOk').addEventListener('change', syncYes); $('ntDup').addEventListener('change', syncYes);
    $('ntNo').addEventListener('click', function () { if (!busy) $('ntModal').hidden = true; });
    $('ntYes').addEventListener('click', doSend);
    $('ntAllX').addEventListener('click', function () { exportX(null); });
    $('ntPins').addEventListener('click', onPin);
    $('ntLog').addEventListener('click', function (e) { var pb = e.target.closest('button[data-pin]'); if (pb) { pinFromLog(+pb.dataset.pin); return; } var xb = e.target.closest('button[data-x]'); if (xb) { exportX(+xb.dataset.x); return; } var b = e.target.closest('button[data-i]'); if (!b) return; var x = logList()[+b.dataset.i]; if (x) { $('ntTitle').value = x.title; $('ntBody').value = x.body; refresh(); env.toast('تم تحميل النص'); } });
    var pl = (env.places && env.places()) || [];
    $('ntChips').innerHTML = pl.filter(function (p) { return p.lat != null && p.lng != null; }).map(function (p, i) { return '<button type="button" data-i="' + i + '">' + esc(p.name) + '</button>'; }).join('');
    $('ntChips').addEventListener('click', function (e) { var b = e.target.closest('button[data-i]'); if (!b) return; var p = pl.filter(function (q) { return q.lat != null && q.lng != null; })[+b.dataset.i]; if (p) { setPt(+p.lat, +p.lng, true); } });
    renderPins(); renderLog(); refresh(); try { if (env.logChanged) env.logChanged(logList()); } catch (e) {}
  }

  // ---------- map ----------
  function ensureMap() {
    if (map || typeof L === 'undefined' || !$('ntMap')) return;
    map = L.map('ntMap').setView([31.96, 35.91], 11);
    var esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/', o = { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles © Esri' };
    L.tileLayer(esri + 'World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', o).addTo(map);
    L.tileLayer(esri + 'World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', o).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.on('click', function (e) { setPt(e.latlng.lat, e.latlng.lng, false); });
    if (pt) draw(true);
  }
  function radius() { var r = parseFloat($('ntRad').value); return r > 0 ? r : 0; }
  function setPt(lat, lng, fit) { pt = { lat: lat, lng: lng }; ensureMap(); draw(fit !== false); refresh(); }
  function draw(fit) {
    if (!map || !pt) { coText(); return; }
    var ll = [pt.lat, pt.lng], r = radius() * 1000;
    if (!pin) {
      pin = L.marker(ll, { draggable: true, icon: L.divIcon({ className: '', html: '<div class="ntPin"></div>', iconSize: [0, 0] }), keyboard: false }).addTo(layer);
      circle = L.circle(ll, { radius: r, color: '#EC7C01', weight: 2, fillColor: '#EC7C01', fillOpacity: 0.15, interactive: false }).addTo(layer);
      pin.on('drag', function (e) { var p = e.target.getLatLng(); pt = { lat: p.lat, lng: p.lng }; circle.setLatLng(p); coText(); });
      pin.on('dragend', function () { refresh(); });
    } else { pin.setLatLng(ll); circle.setLatLng(ll); circle.setRadius(r); }
    if (fit && r > 0) map.fitBounds(circle.getBounds(), { padding: [14, 14] });
    coText();
  }
  function coText() { $('ntCo').textContent = pt ? pt.lat.toFixed(5) + ', ' + pt.lng.toFixed(5) + ' · اسحب الدبوس لتغيير المكان' : 'لم تُحدَّد نقطة بعد: اضغط على الخريطة'; }
  async function find() {
    var q = $('ntQ').value.trim(), box = $('ntRes'); if (!q) { env.toast('اكتب الاسم أولاً'); return; }
    if (!env.search) { env.toast('البحث بالاسم غير متاح هنا'); return; }
    box.innerHTML = '<div class="empty">جارٍ البحث…</div>';
    try {
      var items = await env.search(q); box.innerHTML = '';
      if (!items.length) { box.innerHTML = '<div class="empty">لا توجد نتائج</div>'; return; }
      items.slice(0, 5).forEach(function (p) {
        var it = document.createElement('div'); it.className = 'item';
        it.innerHTML = '<div style="font-weight:700">' + esc(p.name) + '</div><div class="meta" style="font-size:12px;color:#464555">' + esc(p.address || '') + '</div><div class="actions"><button class="btn small cta" type="button">اختيار</button></div>';
        it.querySelector('button').addEventListener('click', async function () {
          try { var x = p; if (!isFinite(x.lat)) x = Object.assign({}, p, await env.geocode(p.placeId)); setPt(x.lat, x.lng, true); box.innerHTML = ''; } catch (e) { env.toast('تعذّر تحديد الموقع: ' + env.errMsg(e)); }
        });
        box.appendChild(it);
      });
    } catch (e) { box.innerHTML = '<div class="empty">' + esc(env.errMsg(e)) + '</div>'; }
  }

  // ---------- checks on screen ----------
  function issuesNow() {
    var ig = ign(), t = check($('ntTitle').value, 'title', ig), b = check($('ntBody').value, 'body', ig), out = [];
    t.forEach(function (x) { x.f = 'title'; out.push(x); }); b.forEach(function (x) { x.f = 'body'; out.push(x); });
    return out;
  }
  function refresh() {
    var tl = clean($('ntTitle').value).length, bl = clean($('ntBody').value).length;
    $('ntTc').textContent = tl + '/' + LIM.title; $('ntBc').textContent = bl + '/' + LIM.body;
    var is = issuesNow(), box = $('ntIss'), nm = { title: 'العنوان', body: 'النص' }, errs = is.filter(function (x) { return x.sev === 'err'; });
    box.innerHTML = is.map(function (x, i) {
      var btn = x.code === 'word' || x.code === 'dup' ? '<button type="button" data-a="fix" data-i="' + i + '">صحّح</button><button type="button" data-a="ign" data-i="' + i + '">تجاهل (الكلمة صحيحة)</button>' : x.fix ? '<button type="button" data-a="auto" data-i="' + i + '">صحّح</button>' : '';
      return '<div class="' + x.sev + '"><span>' + nm[x.f] + ': ' + esc(x.msg) + '</span>' + btn + '</div>';
    }).join('') || (tl || bl ? '<div class="ok">لا أخطاء ظاهرة. راجع النص بنفسك مرة أخيرة قبل الإرسال.</div>' : '');
    box._is = is;
    var ok = !errs.length && pt && radius() > 0 && statuses().length && tl && bl;
    $('ntSend').disabled = !ok || busy;
    $('ntSend').title = ok ? '' : !pt ? 'حدّد النقطة على الخريطة' : errs.length ? 'صحّح الأخطاء أولاً' : '';
  }
  function onIssue(e) {
    var b = e.target.closest('button[data-a]'); if (!b) return; var x = $('ntIss')._is[+b.dataset.i]; if (!x) return; var el = $(x.f === 'title' ? 'ntTitle' : 'ntBody');
    if (b.dataset.a === 'ign') { var ig = ign(); ig[x.ignoreKey || stripMarks(x.from).toLowerCase()] = true; ls(IGNK, ig); }
    else if (b.dataset.a === 'fix') { var c = clean(el.value); el.value = c.slice(0, x.at) + x.to + c.slice(x.at + x.from.length); }
    else el.value = autoFix(el.value, ign());
    refresh();
  }

  // ---------- estimate / confirm / send ----------
  function est() { return env.estimate({ lat: pt.lat, lng: pt.lng, radius: radius(), statuses: statuses(), recencyMinutes: 15 }); }
  function bs(o) { var p = Object.keys(o || {}).map(function (k) { return k.toLowerCase() + '=' + o[k]; }); return p.length ? ' (' + p.join(' · ') + ')' : ''; }
  async function estimate() {
    if (!pt) { env.toast('حدّد النقطة أولاً'); return; } $('ntOut').textContent = 'جارٍ العدّ…';
    try { var r = await est(); $('ntOut').textContent = 'عدد الكباتن المتوقع: ' + r.total + bs(r.byStatus); } catch (e) { $('ntOut').textContent = 'تعذّر العدّ: ' + env.errMsg(e); }
  }
  function dupOf(title, body) { var now = Date.now(); return logList().filter(function (x) { return now - x.ts < 3600000 && x.title === title && x.body === body; })[0]; }
  // map preview of what this notification will reach (circle + heat cells + neighbourhoods); the circle shows at once, the rest fills in when loaded
  function showPrev(d) {
    try {
      var el = $('ntPvMap'), p = { lat: pt.lat, lng: pt.lng, km: radius(), hexes: [], areas: [] };
      var res = window.PKV && PKV.render(el, p); $('ntPvInfo').textContent = res ? PKV.info(res) : '';
      if (!window.PKV || !env.previewData) return;
      env.previewData().then(function (x) { if (dlg !== d || $('ntModal').hidden) return; var r2 = PKV.render(el, { lat: p.lat, lng: p.lng, km: p.km, hexes: x.hexes, areas: x.areas }); $('ntPvInfo').textContent = r2 ? PKV.info(r2) : ''; }).catch(function () {});
    } catch (e) { /* preview is optional */ }
  }
  async function openConfirm() {
    if (busy || $('ntSend').disabled) return;
    var title = clean($('ntTitle').value), body = clean($('ntBody').value);
    $('ntPT').textContent = title; $('ntPB').textContent = body;
    $('ntSum').innerHTML = [['القروب', 'Notification'], ['العنوان (Address)', ADDRESS], ['النقطة', '<bdi>' + pt.lat.toFixed(5) + ', ' + pt.lng.toFixed(5) + '</bdi>'], ['نصف القطر', '<bdi>' + radius() + '</bdi> كم'], ['الكباتن', statuses().length > 1 ? 'Available + Unavailable' : statuses()[0] === 'AVAILABLE' ? 'Available فقط' : 'Unavailable فقط'], ['البقاء في القروب', '<bdi>' + esc($('ntStay').value) + '</bdi>']].map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
    $('ntOk').checked = false; $('ntDup').checked = false; var d = dupOf(title, body);
    $('ntDupW').hidden = !d; if (d) $('ntDupT').textContent = 'هذا النص نفسه أُرسل قبل ' + Math.max(1, Math.round((Date.now() - d.ts) / 60000)) + ' دقيقة. أرسله مرة ثانية رغم ذلك';
    $('ntCnt').textContent = 'جارٍ حساب عدد الكباتن…'; $('ntWarn').textContent = ''; $('ntMsg').textContent = ''; $('ntMsg').className = 'dmsg';
    $('ntYes').disabled = true; $('ntYes').textContent = 'نعم، أرسل الإشعار'; $('ntNo').disabled = false; $('ntNo').textContent = 'إلغاء'; $('ntModal').hidden = false; dlg = { est: null, ready: false, title: title, body: body }; showPrev(dlg);
    try {
      var r = await est(); dlg.est = r; $('ntCnt').textContent = 'سيصل الإشعار إلى ' + r.total + ' كابتن تقريباً' + bs(r.byStatus);
      if (r.total > 2000) $('ntWarn').textContent = 'العدد كبير (' + r.total + '). تأكد أن هذا هو المقصود.';
    } catch (e) { $('ntCnt').textContent = 'تعذّر حساب عدد الكباتن: ' + env.errMsg(e); }
    $('ntWarn').textContent = ($('ntWarn').textContent ? $('ntWarn').textContent + '\n' : '') + 'هذا إرسال حقيقي: الإشعار يصل إلى الكباتن ولا يمكن التراجع عنه.';
    dlg.ready = true; syncYes();
  }
  function syncYes() { $('ntYes').disabled = busy || !(dlg.ready && $('ntOk').checked && ($('ntDupW').hidden || $('ntDup').checked)); }
  async function doSend() {
    if (busy || !dlg.ready) return; busy = true; dlg.ready = false; $('ntYes').disabled = true; $('ntNo').disabled = true; $('ntYes').textContent = 'جارٍ الإرسال…';
    var msg = $('ntMsg'); msg.className = 'dmsg'; msg.textContent = 'جارٍ البحث عن قروب Notification…';
    try {
      // re-check the final text (it was verified before the dialog, but the fields could have changed)
      var title = clean($('ntTitle').value), body = clean($('ntBody').value);
      if (title !== dlg.title || body !== dlg.body) throw new Error('تغيّر النص أثناء التأكيد. أغلق النافذة وراجعه من جديد.');
      var before = null; try { if (env.previewData && g.PKI) { var pv = await env.previewData(); if (pv && pv.hexes && pv.hexes.length) { before = g.PKI.snap(pv.hexes, { lat: pt.lat, lng: pt.lng }, radius() || 2); before.ts = Date.now(); } } } catch (e0) { before = null; }   // for the automatic impact measurement
      var gp = await env.findGroup(GROUP); if (!gp) throw new Error('لم أجد قروب باسم «' + GROUP + '» في لوحة الإدارة (يجب أن يكون موجوداً مسبقاً).');
      msg.textContent = 'جارٍ إرسال الإشعار…';
      var payload = payloadFor({ lat: pt.lat, lng: pt.lng, radius: radius(), group: { id: gp.id, name: gp.name }, statuses: statuses(), title: title, body: body, stay: STAY[$('ntStay').value] });
      await env.send(payload);
      var l = logList(), ent = { id: 'n' + Date.now().toString(36), ts: Date.now(), title: title, body: body, lat: pt.lat, lng: pt.lng, radius: radius(), total: dlg.est ? dlg.est.total : null, bs: dlg.est ? dlg.est.byStatus || null : null, st: statuses(), stay: $('ntStay').value }; if (before) ent.before = before; l.unshift(ent); saveLog(l.slice(0, 100)); renderLog(); watchSheet(ent.id, ent.ts);
      msg.className = 'dmsg ok'; msg.textContent = 'تم إرسال الإشعار.'; $('ntYes').textContent = 'تم'; $('ntNo').textContent = 'إغلاق'; $('ntOk').disabled = true;
    } catch (e) {
      msg.className = 'dmsg err'; msg.textContent = 'فشل الإرسال: ' + env.errMsg(e) + '\nتأكد من لوحة الإدارة (Last campaign sheet) قبل إعادة المحاولة حتى لا يصل الإشعار مرتين.'; $('ntYes').textContent = 'نعم، أرسل الإشعار';
    } finally { busy = false; $('ntNo').disabled = false; $('ntOk').disabled = false; refresh(); }
  }
  // ---------- Excel report per notification (and for all of them) ----------
  function saveLog(l) { ls(LOGK, l); try { if (env.logChanged) env.logChanged(l); } catch (e) {} }   // the team dashboard reads the log through env.logChanged
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function fmt(ts) { if (!ts) return ''; var d = new Date(ts); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function stName(st) { st = st || []; return st.length > 1 ? 'Available + Unavailable' : st[0] === 'AVAILABLE' ? 'Available فقط' : st[0] === 'UNAVAILABLE' ? 'Unavailable فقط' : ''; }
  function bsText(o) { return Object.keys(o || {}).map(function (k) { return k.toLowerCase() + '=' + o[k]; }).join(' · '); }
  function fresh(x) { return x.sheet && x.sheet.downloadUrl && Date.now() - (x.sheet.at || x.ts) < 55 * 60000; }
  function mapLink(x) { return x.lat != null ? 'https://www.google.com/maps?q=' + (+x.lat).toFixed(5) + ',' + (+x.lng).toFixed(5) : ''; }
  // one sheet row per notification
  function reportRows(list) {
    var H = function (t) { return { v: t, s: 1 }; };
    var rows = [[H('وقت الإرسال'), H('العنوان'), H('النص'), H('القروب'), H('العنوان (Address)'), H('نصف القطر (كم)'), H('الكباتن المستهدفون'), H('مدة البقاء'), H('العدد المتوقع'), H('توزيع الحالات'), H('كباتن الشيت'), H('أُضيفوا للقروب'), H('أُشعروا'), H('بلا رقم'), H('الموقع (خريطة)'), H('شيت الكباتن (رابط صالح ساعة)')]];
    list.forEach(function (x) {
      var s = x.sheet || {};
      rows.push([fmt(x.ts), x.title || '', x.body || '', GROUP, ADDRESS, x.radius == null ? '' : +x.radius, stName(x.st), x.stay || '', x.total == null ? '' : x.total, bsText(x.bs), s.totalDrivers == null ? '' : +s.totalDrivers, s.addedToGroup == null ? '' : +s.addedToGroup, s.notified == null ? '' : +s.notified, s.unresolved == null ? '' : +s.unresolved, mapLink(x), fresh(x) ? s.downloadUrl : '']);
    });
    return rows;
  }
  function exportX(i) {
    var R = g.PKR; if (!R || !R.packXlsx) { env.toast('وحدة التقارير غير جاهزة بعد'); return; }
    var l = logList(), one = i != null ? l[i] : null; if (i != null && !one) return; if (i == null && !l.length) { env.toast('لا إشعارات بعد'); return; }
    var H = function (t) { return { v: t, s: 1 }; }, sheets;
    if (one) {
      var s = one.sheet || {};
      var kv = [[H('البند'), H('القيمة')], ['وقت الإرسال', fmt(one.ts)], ['العنوان', one.title || ''], ['النص', one.body || ''], ['القروب', GROUP], ['العنوان (Address)', ADDRESS], ['النقطة', one.lat == null ? '' : (+one.lat).toFixed(5) + ', ' + (+one.lng).toFixed(5)], ['الموقع على الخريطة', mapLink(one)], ['نصف القطر (كم)', one.radius == null ? '' : +one.radius], ['الكباتن المستهدفون', stName(one.st)], ['مدة البقاء في القروب', one.stay || ''],
        ['العدد المتوقع قبل الإرسال', one.total == null ? '' : one.total], ['توزيع الحالات المتوقع', bsText(one.bs)],
        ['كباتن الشيت (فعلياً)', s.totalDrivers == null ? 'لم يصل الشيت بعد' : +s.totalDrivers], ['أُضيفوا للقروب', s.addedToGroup == null ? '' : +s.addedToGroup], ['أُشعروا', s.notified == null ? '' : +s.notified], ['بلا رقم', s.unresolved == null ? '' : +s.unresolved], ['وقت إعداد الشيت', fmt(s.generatedAt)],
        ['شيت الكباتن (رابط صالح ساعة من الإرسال)', fresh(one) ? s.downloadUrl : 'انتهت صلاحية الرابط: نزّله من لوحة الإدارة (Last campaign sheet)']];
      sheets = [{ name: 'الإشعار', rows: kv, widths: [36, 90] }];
    } else sheets = [{ name: 'الإشعارات', rows: reportRows(l), widths: [17, 28, 50, 14, 14, 12, 22, 12, 12, 26, 12, 12, 12, 10, 40, 40] }];
    var d = new Date(one ? one.ts : Date.now());
    R.downloadBytes(R.packXlsx(sheets), (one ? 'Notification_' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '_' + p2(d.getHours()) + p2(d.getMinutes()) : 'Notifications_' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())) + '.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  // after a send: pick up the admin's "last campaign" numbers + sheet link for this notification (same polling as contests)
  function watchSheet(id, sentTs) {
    if (!env.last) return; var tries = 0;
    (function tick() {
      tries++;
      env.last().then(function (L) {
        if (L && L.generatedAt && new Date(L.generatedAt).getTime() >= sentTs - 60000) {
          var l = logList(), x = l.filter(function (y) { return y.id === id; })[0];
          if (x) { x.sheet = { totalDrivers: L.totalDrivers, addedToGroup: L.addedToGroup, notified: L.notified, unresolved: L.unresolved, generatedAt: L.generatedAt, downloadUrl: L.downloadUrl || null, at: Date.now() }; saveLog(l); renderLog(); }
          if (L.downloadUrl) return;
        }
        if (tries < 12) setTimeout(tick, 10000);
      }).catch(function () { if (tries < 12) setTimeout(tick, 15000); });
    })();
  }
  // ---------- pinned texts ----------
  function pinAt(i) { var a = (env.pins && env.pins()) || [], s = a[i]; if (s) return (s.t || s.b) ? s : null; return PIN_DEFAULTS[i] || null; }   // a cleared slot ({t:'',b:''}) stays empty
  function renderPins() {
    var box = $('ntPins'); if (!box || !env) return;
    var h = '';
    for (var i = 0; i < PIN_N; i++) {
      var s = pinAt(i), n = '<span class="no">' + (i + 1) + '</span>';
      h += s ? '<div class="pn"><b>' + esc(s.t) + '</b><div class="tx">' + esc(s.b) + '</div><div class="ab">' + n + '<button class="btn small cta" type="button" data-use="' + i + '">استخدم</button><button class="btn small" type="button" data-save="' + i + '">استبدل بالنص الحالي</button><button class="btn small" type="button" data-clr="' + i + '">مسح</button></div></div>'
        : '<div class="pn empty"><div class="tx hint">خانة فارغة</div><div class="ab">' + n + '<button class="btn small" type="button" data-save="' + i + '">احفظ هنا النص الحالي</button></div></div>';
    }
    box.innerHTML = h;
  }
  function setPin(i, t, b) {
    var a = ((env.pins && env.pins()) || []).slice(); while (a.length < PIN_N) a.push(null);
    a[i] = { t: t, b: b, u: Date.now() }; env.setPins(a); renderPins();
  }
  function onPin(e) {
    var bt = e.target.closest('button'); if (!bt) return;
    if (bt.dataset.use != null) { var s = pinAt(+bt.dataset.use); if (s) { $('ntTitle').value = s.t; $('ntBody').value = s.b; refresh(); env.toast('تم تحميل النص المثبّت'); try { $('ntTitle').scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (x) {} } return; }
    if (bt.dataset.save != null) {
      var i = +bt.dataset.save, t = clean($('ntTitle').value), b = clean($('ntBody').value);
      if (!t || !b) { env.toast('اكتب العنوان والنص أولاً في الحقلين أدناه'); return; }
      if (pinAt(i) && !confirm('استبدال النص المثبّت رقم ' + (i + 1) + ' بالنص الحالي؟')) return;
      setPin(i, t, b); env.toast('تم التثبيت في الخانة ' + (i + 1)); return;
    }
    if (bt.dataset.clr != null) { var j = +bt.dataset.clr; if (confirm('مسح النص المثبّت رقم ' + (j + 1) + '؟')) { setPin(j, '', ''); } }
  }
  function pinFromLog(i) {
    var x = logList()[i]; if (!x) return;
    for (var k = 0; k < PIN_N; k++) if (!pinAt(k)) { setPin(k, x.title, x.body); env.toast('تم التثبيت في الخانة ' + (k + 1)); return; }
    env.toast('الخانات الخمس ممتلئة، امسح واحدة أو استبدلها من قسم المثبّتة');
  }

  // measurements made elsewhere (the extension's background, another tab) are copied into this copy of the log
  function mergeImpact(other) {
    if (!g.PKI || !other) return; var l = logList(); if (g.PKI.mergeNotifImpact(l, other)) { ls(LOGK, l); if ($('ntLog')) renderLog(); }
  }
  function renderLog() {
    var l = logList(); $('ntLog').innerHTML = l.length ? l.slice(0, 8).map(function (x, i) { return '<div><b>' + esc(x.title) + '</b><br>' + esc(x.body) + '<br><span class="hint">' + stamp(x.ts) + ' · ' + (x.total != null ? x.total + ' كابتن · ' : '') + x.radius + ' كم</span>' + (x.before && g.PKI ? '<br><span class="hint" style="color:#14631a">' + esc(g.PKI.notifText(x)) + '</span>' : '') + ' <button class="btn small" type="button" data-i="' + i + '">استخدم النص</button> <button class="btn small" type="button" data-x="' + i + '">تقرير Excel</button> <button class="btn small" type="button" data-pin="' + i + '">📌 ثبّت</button></div>'; }).join('') : '<div class="hint">لا إشعارات بعد.</div>';
  }

  // env: { root, toast, errMsg, findGroup(name), estimate(p), send(payload), last?(), search?(q), geocode?(placeId), places?() }
  function init(e) { env = e; root = e.root; build(); }
  function show() { ensureMap(); if (map) setTimeout(function () { map.invalidateSize(); if (pt) draw(false); }, 60); }
  g.PKN = { mergeImpact: mergeImpact, reloadLog: function () { if ($('ntLog')) renderLog(); }, renderPins: renderPins, pinAt: pinAt, PIN_DEFAULTS: PIN_DEFAULTS, init: init, show: show, setPoint: setPt, check: check, autoFix: autoFix, clean: clean, payloadFor: payloadFor, wordFix: wordFix, GROUP: GROUP, ADDRESS: ADDRESS, reportRows: reportRows };
})(typeof self !== 'undefined' ? self : window);
