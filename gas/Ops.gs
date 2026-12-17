/**
 * Ops.gs — بدء الجلسة، المستخدمون والصلاحيات، الأدوار، الإعدادات والحقول الإضافية،
 * النسخ الاحتياطي والاستعادة، استيراد Excel، المهام المجدولة (الإشعارات اليومية والأسبوعية).
 */

/* ============================ بدء الجلسة ============================ */
API_.bootstrap = function (c) {
  var s = settings_();
  var ents = Db.all('Entities').filter(function (e) { return isTrue_(e.active) && !isTrue_(e.hidden) && (c.isOwner || c.ent[e.id] || (c.isAdmin && adminCanEntity_(c, e.id))); })
    .sort(function (a, b) { return num_(a.sort) - num_(b.sort); })
    .map(function (e) { var o = clean_(e); o.can = permsFor_(c, e.id); return o; });
  audit_('دخول', 'session', '', '', '', null, null);
  try { trackLogin_(c); } catch (e) { }
  var url = '';
  try { url = ScriptApp.getService().getUrl(); } catch (e) { }
  if (url && c.isOwner && s.webAppUrl !== url) setSetting_('webAppUrl', url);
  return {
    me: { email: c.email, name: c.name, isOwner: c.isOwner, isAdmin: c.isAdmin, globalRole: c.globalRole, prefs: prefsOf_(c), viaCode: !!MEMO_.__viaCode }, org: orgInfo_(),
    orgName: s.orgName, entities: ents, perms: PERMS, lists: { exec: EXEC_STATUSES, priorities: PRIORITIES, itemTypes: ITEM_TYPES, modes: MEETING_MODES, attendance: ATTENDANCE, relTypes: REL_TYPES, entityTypes: ENTITY_TYPES, entityStatuses: ENTITY_STATUSES, meetingTypes: list_('list.meetingTypes'), meetingStatuses: list_('list.meetingStatuses'), discussionStatuses: list_('list.discussionStatuses') },
    customFields: Db.all('CustomFields').filter(function (f) { return isTrue_(f.active); }).map(clean_).sort(function (a, b) { return num_(a.sort) - num_(b.sort); }),
    unread: Db.find('Notifications', function (n) { return lc_(n.email) === c.email && !isTrue_(n.read); }).length,
    reportTypes: REPORT_TYPES, webAppUrl: url || s.webAppUrl, nearDueDays: num_(s.nearDueDays, 7), version: APP_VERSION,
    platform: PLATFORM, brand: brand_(), features: { qibla: s['feature.qibla'] !== 'FALSE', api: PLATFORM === 'microsoft' && canManageApi_(c) }, graceDays: num_(s['history.graceDays'], 7), weekly: { day: num_(s['weekly.day'], 5), hour: num_(s['weekly.hour'], 9), lastSent: c.isOwner ? (s['weekly.lastSent'] || '') : '' }, lookups: API_.lookups(c),
    users: Db.all('Users').filter(function (u) { return u.status === 'نشط'; }).map(function (u) { return { email: u.email, name: u.name, department: u.department }; })
  };
};

/* ============================ المستخدمون والصلاحيات ============================ */
/* إدارة المستخدمين والأدوار والصلاحيات في الملف Perms.gs */

API_.transferOwnership = function (c, p) {
  requireOwner_(c);
  var u = Db.get('Users', lc_(p.email), 'email');
  if (!u || u.status !== 'نشط') throw new Error('المستخدم الجديد يجب أن يكون مسجلاً ونشطاً');
  if (p.confirm !== 'نقل الملكية') throw new Error('اكتب عبارة التأكيد "نقل الملكية"');
  var old = Db.get('Users', c.email, 'email');
  setSetting_('OWNER_EMAIL', u.email);
  Db.update('Users', u, { globalRole: 'owner' });
  if (old) Db.update('Users', old, { globalRole: 'admin', adminEntities: '*', adminGrantable: '*', adminCaps: ADMIN_CAP_KEYS.join(','), substituteOf: '' });
  audit_('نقل ملكية النظام', 'User', u.email, '', '', { owner: c.email }, { owner: u.email });
  return true;
};

/* ============================ الإعدادات والحقول الإضافية ============================ */
API_.getSettings = function (c) {
  if (!c.isAdmin) throw new Error('DENIED');
  var s = settings_();
  var out = {};
  Object.keys(s).forEach(function (k) { out[k] = s[k]; });
  return { settings: out, customFields: Db.all('CustomFields').map(clean_), canEdit: c.isOwner };
};

var EDITABLE_SETTINGS = ['orgName', 'nearDueDays', 'longOpenDays', 'staleUpdateDays', 'backupKeep', 'backupFolderId',
  'notify.email', 'notify.inApp', 'notify.newDecision', 'notify.assigned', 'notify.nearDue', 'notify.overdue', 'notify.progress',
  'notify.completed', 'notify.request', 'notify.weekly', 'notify.prepReport', 'feature.qibla',
  'list.meetingTypes', 'list.meetingStatuses', 'list.discussionStatuses', 'weekly.day', 'weekly.hour',
  'notify.vote', 'vote.allowSelfChange', 'vote.reminderHours'];

API_.saveSettings = function (c, p) {
  requireOwner_(c);
  var before = {}, after = {};
  Object.keys(p.settings || {}).forEach(function (k) {
    if (EDITABLE_SETTINGS.indexOf(k) < 0) return;
    var v = String(p.settings[k]);
    if (['nearDueDays', 'longOpenDays', 'staleUpdateDays', 'backupKeep'].indexOf(k) >= 0 && !(num_(v, -1) >= 1)) throw new Error('قيمة رقمية غير صحيحة: ' + k);
    if (k === 'feature.qibla' && v !== 'TRUE' && v !== 'FALSE') throw new Error('قيمة غير صحيحة لإظهار اتجاه القبلة');
    if ((k === 'vote.allowSelfChange' || k === 'notify.vote') && v !== 'TRUE' && v !== 'FALSE') throw new Error('قيمة غير صحيحة');
    if (k === 'vote.reminderHours' && !(/^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 168)) throw new Error('مدة التذكير بالساعات بين 1 و168');
    if (k === 'weekly.day' && !/^[0-6]$/.test(v)) throw new Error('يوم الملخص الأسبوعي غير صحيح');
    if (k === 'weekly.hour' && !(/^\d{1,2}$/.test(v) && Number(v) <= 23)) throw new Error('ساعة الملخص الأسبوعي غير صحيحة (0 إلى 23)');
    if (k.indexOf('list.') === 0) {
      var arr = Array.isArray(p.settings[k]) ? p.settings[k] : String(p.settings[k]).split(/\n|،|,/);
      arr = arr.map(function (x) { return String(x).trim(); }).filter(String).filter(function (x, i, a) { return a.indexOf(x) === i; });
      if (!arr.length) throw new Error('القائمة لا يمكن أن تكون فارغة');
      if (arr.some(function (x) { return x.length > 40; })) throw new Error('عنصر طويل جداً في القائمة');
      if (k === 'list.meetingStatuses') CORE_MEETING_STATUSES.forEach(function (x) { if (arr.indexOf(x) < 0) throw new Error('الحالة «' + x + '» أساسية ولا يمكن حذفها من حالات الاجتماع'); });
      v = JSON.stringify(arr);
    }
    if (k === 'backupFolderId' && v) { try { DriveApp.getFolderById(v); } catch (e) { throw new Error('معرّف مجلد النسخ الاحتياطي غير صحيح أو لا تملك الوصول إليه'); } }
    if (settings_()[k] !== v) { before[k] = settings_()[k]; after[k] = v; setSetting_(k, v); }
  });
  if (Object.keys(after).length) audit_('تعديل الإعدادات', 'Settings', '', '', '', before, after);
  return settings_();
};

API_.saveCustomField = function (c, p) {
  requireOwner_(c);
  var key = String(p.key || '').trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]{1,30}$/.test(key)) throw new Error('المعرّف البرمجي للحقل: أحرف لاتينية وأرقام فقط');
  if (!String(p.label || '').trim()) throw new Error('عنوان الحقل مطلوب');
  if (['text', 'number', 'date', 'select', 'textarea'].indexOf(p.type) < 0) throw new Error('نوع الحقل غير صحيح');
  var rec = { key: key, label: p.label.trim(), type: p.type, options: p.options || '', required: p.required ? 'TRUE' : 'FALSE', active: p.active === false ? 'FALSE' : 'TRUE', sort: String(p.sort || '') };
  var f = Db.get('CustomFields', key, 'key');
  if (f) { var b = clean_(f); Db.update('CustomFields', f, rec); audit_('تعديل حقل إضافي', 'CustomField', key, '', '', b, f); return clean_(f); }
  var n = Db.insert('CustomFields', rec);
  audit_('إضافة حقل إضافي', 'CustomField', key, '', '', null, n);
  return clean_(n);
};

/* ============================ النسخ الاحتياطي والاستعادة ============================ */
function backupNow_(by) {
  var s = settings_();
  var folder = DriveApp.getFolderById(s.backupFolderId);
  var name = 'نسخة احتياطية - ' + Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH-mm');
  var file = DriveApp.getFileById(ss_().getId()).makeCopy(name, folder);
  // الإبقاء على آخر N نسخة فقط (تُنقل الأقدم إلى سلة Drive وتبقى قابلة للاسترجاع 30 يوماً)
  var keep = num_(s.backupKeep, 30), files = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); if (/^نسخة احتياطية - /.test(f.getName())) files.push(f); }
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(keep).forEach(function (f) { f.setTrashed(true); });
  audit_('نسخ احتياطي', 'Backup', file.getId(), '', '', null, { name: name, by: by || 'تلقائي' });
  return { id: file.getId(), name: name };
}

API_.backupNow = function (c) { requireOwner_(c); return backupNow_(c.email); };

API_.listBackups = function (c) {
  requireOwner_(c);
  var folder = DriveApp.getFolderById(settings_().backupFolderId), out = [], it = folder.getFiles();
  while (it.hasNext()) { var f = it.next(); out.push({ id: f.getId(), name: f.getName(), created: Utilities.formatDate(f.getDateCreated(), tz_(), 'yyyy-MM-dd HH:mm'), size: f.getSize() }); }
  return out.sort(function (a, b) { return b.created.localeCompare(a.created); });
};

/** فحص سلامة نسخة احتياطية قبل الاستعادة */
function verifyBackup_(fileId) {
  var bss = SpreadsheetApp.openById(fileId);
  var report = { ok: true, sheets: [], errors: [] };
  Object.keys(SCHEMA).forEach(function (n) {
    var sh = bss.getSheetByName(n);
    if (!sh) { report.ok = false; report.errors.push('ورقة مفقودة: ' + n); return; }
    var cols = SCHEMA[n];
    var lastCol = Math.max(sh.getLastColumn(), 1);
    var head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    for (var i = 0; i < head.length && i < cols.length; i++) {
      if (head[i] && head[i] !== cols[i]) { report.ok = false; report.errors.push('ترويسة غير مطابقة في ' + n + ': ' + head[i]); break; }
    }
    var rows = Math.max(sh.getLastRow() - 1, 0);
    var info = { name: n, rows: rows };
    if (n === 'Decisions' || n === 'Meetings' || n === 'Users') {
      var keyCol = n === 'Users' ? 0 : 0;
      var ids = rows ? sh.getRange(2, keyCol + 1, rows, 1).getValues().map(function (r) { return String(r[0]); }).filter(String) : [];
      var seen = {}, dup = 0; ids.forEach(function (x) { if (seen[x]) dup++; seen[x] = 1; });
      if (dup) { report.ok = false; report.errors.push('معرّفات مكررة في ' + n + ': ' + dup); }
      info.records = ids.length;
    }
    report.sheets.push(info);
  });
  if (report.ok) {
    var us = bss.getSheetByName('Users');
    if (us.getLastRow() < 2) { report.ok = false; report.errors.push('لا يوجد مستخدمون في النسخة'); }
  }
  return report;
}

API_.verifyBackup = function (c, p) { requireOwner_(c); return verifyBackup_(p.id); };

API_.restoreBackup = function (c, p) {
  requireOwner_(c);
  if (p.confirm !== 'استعادة') throw new Error('اكتب عبارة التأكيد "استعادة"');
  var rep = verifyBackup_(p.id);
  if (!rep.ok) throw new Error('النسخة لم تجتز فحص السلامة: ' + rep.errors.join(' | '));
  var safety = backupNow_(c.email + ' (قبل الاستعادة)');
  var keepSettings = {};
  ['OWNER_EMAIL', 'backupFolderId', 'filesFolderId', 'originalsFolderId', 'webAppUrl', 'audit.lastHash'].forEach(function (k) { keepSettings[k] = settings_()[k]; });
  var bss = SpreadsheetApp.openById(p.id);
  Object.keys(SCHEMA).forEach(function (n) {
    if (n === 'Audit') return; // سجل التدقيق لا يُستبدل أبداً
    var src = bss.getSheetByName(n), dst = sheet_(n), cols = SCHEMA[n].length;
    var srcRows = Math.max(src.getLastRow(), 1);
    var vals = src.getRange(1, 1, srcRows, cols).getValues().map(function (r) { return r.map(cellToStr_); });
    vals[0] = SCHEMA[n].slice();
    dst.clearContents();
    dst.getRange(1, 1, vals.length, cols).setValues(vals);
  });
  clearMemo_();
  Object.keys(keepSettings).forEach(function (k) { setSetting_(k, keepSettings[k]); });
  audit_('استعادة نسخة احتياطية', 'Backup', p.id, '', '', { safetyBackup: safety.name }, { restoredFrom: p.id, sheets: rep.sheets });
  return { restored: true, safetyBackup: safety.name, report: rep };
};

/* ============================ استيراد Excel ============================ */
var IMPORT_FIELDS = [
  ['entityName', 'اسم الجهة أو اللجنة', ['الجهه', 'اللجنه', 'اسم الجهه', 'اسم اللجنه', 'الجهه او اللجنه', 'المجلس']],
  ['cycleNo', 'رقم الدورة', ['الدوره', 'رقم الدوره']],
  ['meetingNo', 'رقم الاجتماع', ['رقم الاجتماع', 'الاجتماع', 'رقم الجلسه', 'الجلسه', 'اسم الاجتماع']],
  ['chair', 'رئيس الاجتماع', ['رييس الاجتماع', 'رييس الجلسه', 'رييس المجلس', 'الرييس']],
  ['secretary', 'أمين الاجتماع', ['امين الاجتماع', 'امين السر', 'امين المجلس', 'مقرر الاجتماع']],
  ['decisionNo', 'رقم القرار', ['رقم القرار', 'م القرار']],
  ['subject', 'الموضوع', ['الموضوع', 'موضوع القرار', 'البند']],
  ['text', 'نص القرار', ['نص القرار', 'القرار', 'قرارات الاجتماع', 'القرارات', 'نص القرار او الموضوع', 'القرار او الموضوع', 'التوصيات', 'التوصيه', 'القرار او التوصيه', 'القرارات والتوصيات', 'نص التوصيه']],
  ['meetingDate', 'تاريخ الاجتماع', ['تاريخ الاجتماع', 'التاريخ']],
  ['owner', 'المسؤول عن التنفيذ', ['المسؤول', 'المسوول', 'المسؤول عن التنفيذ', 'المسوول عن التنفيذ', 'جهه التنفيذ', 'المكلف بالتنفيذ', 'المكلف']],
  ['mode', 'مكان الاجتماع', ['مكان الاجتماع', 'المكان', 'نوع الاجتماع']],
  ['execStatus', 'حالة التنفيذ', ['حاله التنفيذ', 'الحاله']],
  ['notes', 'الملاحظات', ['الملاحظات', 'ملاحظات']],
  ['link', 'رابط القرار أو المستندات', ['الرابط', 'رابط القرار', 'المرفقات', 'رابط المستندات', 'رابط او مسار المرفق']],
  ['issueDate', 'تاريخ صدور القرار', ['تاريخ صدور القرار', 'تاريخ القرار']],
  ['startDate', 'تاريخ بداية التنفيذ', ['تاريخ بدايه التنفيذ']],
  ['targetDate', 'التاريخ المستهدف للإنجاز', ['التاريخ المستهدف', 'تاريخ الانجاز المستهدف', 'الموعد النهايي', 'التاريخ المستهدف للانجاز', 'تاريخ التنفيذ']],
  ['actualDate', 'تاريخ الإنجاز الفعلي', ['تاريخ الانجاز الفعلي', 'تاريخ الانجاز']],
  ['progress', 'نسبة الإنجاز', ['نسبه الانجاز', 'الانجاز']],
  ['priority', 'درجة الأولوية', ['الاولويه', 'درجه الاولويه']],
  ['itemType', 'نوع البند', ['نوع البند', 'النوع']],
  ['department', 'الإدارة أو القسم المسؤول', ['الاداره', 'القسم', 'الاداره او القسم المسؤول']],
  ['delayReason', 'سبب التأخير', ['سبب التاخير', 'اسباب عدم التنفيذ', 'اسباب التاخير']],
  ['lastUpdate', 'آخر تحديث على القرار', ['اخر تحديث']],
  ['updatedBy', 'الشخص الذي قام بالتحديث', ['المحدث', 'الشخص الذي قام بالتحديث']],
  ['nextAction', 'الإجراء المطلوب التالي', ['الاجراء التالي', 'الاجراء المطلوب التالي', 'الاجراء المطلوب']],
  ['chairNotes', 'ملاحظات رئيس المجلس أو رئيس اللجنة', ['ملاحظات الرييس', 'ملاحظات رييس المجلس']]
];

/** order: 'DMY' (يوم/شهر/سنة، الافتراضي) أو 'MDY' (شهر/يوم/سنة كما في Excel الأمريكي) */
function parseDate_(v, order) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return { v: '' };
  var m;
  if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return okDate_(+m[1], +m[2], +m[3], s);
  if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/))) return order === 'MDY' ? okDate_(+m[3], +m[1], +m[2], s) : okDate_(+m[3], +m[2], +m[1], s);
  if (/^\d{5}(\.\d+)?$/.test(s)) { var d = new Date(Math.round((parseFloat(s) - 25569) * 86400000)); return { v: d.toISOString().slice(0, 10) }; }
  return { v: '', warn: 'تاريخ بصيغة غير معروفة: "' + s + '" (حُفظ في البيانات الأصلية دون تحويل)' };
}
function okDate_(y, mo, d, raw) {
  if (y >= 1300 && y < 1600) return { v: '', warn: 'تاريخ هجري "' + raw + '" — لم يُحوَّل تلقائياً، وحُفظ في البيانات الأصلية' };
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return { v: '', warn: 'تاريخ غير صالح: "' + raw + '"' };
  return { v: y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2) };
}
function matchList_(v, list) {
  var n = normAr_(v);
  if (!n) return { v: '' };
  for (var i = 0; i < list.length; i++) if (normAr_(list[i]) === n) return { v: list[i] };
  return { v: '', warn: 'قيمة غير مطابقة للقائمة المعتمدة: "' + v + '" (حُفظت في البيانات الأصلية)' };
}

/** يحلل الصفوف ويُرجع خطة الاستيراد والتقرير دون كتابة أي شيء */
function planImport_(c, rows, createEntities, opts) {
  opts = opts || {};
  var statusMap = {};
  Object.keys(opts.statusMap || {}).forEach(function (k) { statusMap[normAr_(k)] = opts.statusMap[k]; });
  var ents = {};
  Db.all('Entities').forEach(function (e) { ents[normAr_(e.name)] = e; });
  // «لا يوجد» و«-» في أعمدة الأرقام تعني عدم وجود رقم، وليست رقماً
  var none_ = function (v) { v = String(v === undefined || v === null ? '' : v).trim(); return /^(لا ?يوجد|لايوجد|غير محدد|بدون|-+|—|0)$/.test(v) ? '' : v; };
  var mtgByKey = {}, mtgByDate = {}, agendaHas = {};
  Db.all('Meetings').filter(function (m) { return !isTrue_(m.deleted); }).forEach(function (m) {
    mtgByKey[m.entityId + '|' + normAr_(none_(m.cycleNo)) + '|' + normAr_(none_(m.meetingNo))] = m;
    (mtgByDate[m.entityId + '|' + m.date] = mtgByDate[m.entityId + '|' + m.date] || []).push(m);
  });
  Db.all('Agenda').forEach(function (a) { agendaHas[a.meetingId + '|' + normAr_(a.title)] = 1; });
  var subjectAs = opts.subjectAs === 'decision' ? 'decision' : 'agenda';
  var agendaPlan = [];
  var existingKeys = {}, existingText = {};
  Db.all('Decisions').filter(function (d) { return !isTrue_(d.deleted); }).forEach(function (d) {
    if (d.dedupKey) existingKeys[d.dedupKey] = d;
    existingText[d.entityId + '|' + normAr_(none_(d.cycleNo)) + '|' + normAr_(none_(d.meetingNo)) + '|' + normAr_(d.text)] = d;
  });
  var newEntities = {}, newMeetings = {}, fileKeys = {};
  var plan = [], report = { total: rows.length, toImport: 0, agendaItems: 0, meetingsOnly: 0, duplicatesInFile: 0, existing: 0, errors: 0, warnings: 0, newEntities: [], newMeetings: 0, rows: [] };
  rows.forEach(function (r, i) {
    var line = { rowNo: r.__row || (i + 2), sheet: r.__sheet || '', status: '', messages: [] };
    var warn = function (m) { if (m) { line.messages.push(m); report.warnings++; } };
    var entName = String(r.entityName || '').trim();
    var text = String(r.text || '').trim();
    var subj0 = String(r.subject || '').trim();
    var asTopic = !text && subj0; // صف فيه موضوع دون نص قرار
    if (asTopic && subjectAs === 'decision') { text = subj0; }
    var meetingOnly = !text && !asTopic; // اجتماع لم يصدر عنه قرار ولا موضوع: يُحفظ الاجتماع وحده
    if (!entName) { line.status = 'خطأ'; line.messages.push('اسم الجهة فارغ'); }
    if ((meetingOnly || (asTopic && subjectAs === 'agenda')) && !none_(r.meetingNo) && !String(r.meetingDate || '').trim()) { line.status = 'خطأ'; line.messages.push('صف بلا نص قرار ولا رقم اجتماع: إن كان الصف لاجتماع بلا قرارات فطابق عمود «رقم الاجتماع»، وإن كان لقرار فطابق عمود «نص القرار»'); }
    if (line.status === 'خطأ') { report.errors++; report.rows.push(line); return; }
    var ent = ents[normAr_(entName)];
    var entKey = ent ? ent.id : 'NEW:' + normAr_(entName);
    if (!ent) {
      if (!createEntities) { line.status = 'خطأ'; line.messages.push('جهة غير موجودة في النظام: ' + entName); report.errors++; report.rows.push(line); return; }
      newEntities[normAr_(entName)] = entName;
    }
    var rec = { entityKey: entKey, entityName: entName, cycleNo: none_(r.cycleNo), meetingNo: none_(r.meetingNo), decisionNo: none_(r.decisionNo), text: text, subject: String(r.subject || '').trim() };
    ['meetingDate', 'issueDate', 'startDate', 'targetDate', 'actualDate', 'lastUpdate'].forEach(function (k) { var pd = parseDate_(r[k], opts.dateOrder); rec[k] = pd.v; warn(pd.warn); });
    var rawSt = String(r.execStatus === undefined ? '' : r.execStatus).trim();
    var mapped = statusMap[normAr_(rawSt)];
    if (mapped !== undefined && mapped !== '' && EXEC_STATUSES.indexOf(mapped) < 0) throw new Error('حالة غير معتمدة في جدول المطابقة: ' + mapped);
    var st = mapped ? { v: mapped } : matchList_(rawSt, EXEC_STATUSES); rec.execStatus = st.v; warn(st.warn);
    var pr = matchList_(r.priority, PRIORITIES); rec.priority = pr.v; warn(pr.warn);
    var it = matchList_(r.itemType, ITEM_TYPES); rec.itemType = it.v; warn(it.warn);
    var modeRaw = String(r.mode || '').trim();
    var md = matchList_(modeRaw.replace(/عن بعد/, 'عن بُعد'), MEETING_MODES); rec.mode = md.v; if (modeRaw && !md.v) warn('مكان اجتماع غير مطابق: "' + modeRaw + '" (حُفظ في الملاحظات الأصلية)');
    var pg = String(r.progress === undefined ? '' : r.progress).replace('%', '').replace('٪', '').trim();
    if (pg !== '') { var pn = Number(pg); if (isNaN(pn) || pn < 0 || pn > 100) { warn('نسبة إنجاز غير صالحة: "' + r.progress + '"'); pg = ''; } }
    rec.progress = pg;
    ['owner', 'notes', 'department', 'delayReason', 'updatedBy', 'nextAction', 'chairNotes'].forEach(function (k) { rec[k] = String(r[k] === undefined ? '' : r[k]).trim(); });
    rec.link = String(r.link || '').trim();
    if (rec.link && !/^https:\/\//i.test(rec.link)) { warn('الرابط لا يبدأ بـ https:// وحُفظ ضمن الملاحظات الأصلية'); rec.link = ''; }
    rec.raw = r.__raw || r;
    var mKey = entKey + '|' + normAr_(rec.cycleNo) + '|' + normAr_(rec.meetingNo);
    var byDate = !rec.meetingNo && rec.meetingDate ? (mtgByDate[entKey + '|' + rec.meetingDate] || []) : [];
    if (!rec.meetingNo && byDate.length === 1) {
      // بلا رقم اجتماع: يُطابق باجتماع الجهة الوحيد في التاريخ نفسه
      var em = byDate[0]; mKey = em.entityId + '|' + normAr_(none_(em.cycleNo)) + '|' + normAr_(none_(em.meetingNo)); mtgByKey[mKey] = em;
      rec.meetingId = em.id; warn('لا يوجد رقم اجتماع؛ رُبط باجتماع الجهة بتاريخ ' + rec.meetingDate);
    } else if (!rec.meetingNo && rec.meetingDate) {
      mKey = entKey + '|' + normAr_(rec.cycleNo) + '|@' + rec.meetingDate;
      if (!newMeetings[mKey]) { newMeetings[mKey] = { entityKey: entKey, cycleNo: rec.cycleNo, meetingNo: '', date: rec.meetingDate, mode: rec.mode, chair: String(r.chair || '').trim(), secretary: String(r.secretary || '').trim() }; warn('لا يوجد رقم اجتماع؛ سيُنشأ اجتماع بلا رقم بتاريخ ' + rec.meetingDate + ' (يمكن إضافة رقمه لاحقاً)'); }
    } else if (!rec.meetingNo) warn('لا يوجد رقم اجتماع ولا تاريخ؛ سيُسجل القرار دون ربطه باجتماع');
    if (rec.meetingNo && !mtgByKey[mKey]) {
      if (!newMeetings[mKey]) { newMeetings[mKey] = { entityKey: entKey, cycleNo: rec.cycleNo, meetingNo: rec.meetingNo, date: rec.meetingDate, mode: rec.mode, chair: String(r.chair || '').trim(), secretary: String(r.secretary || '').trim() }; if (!rec.meetingDate) warn('اجتماع جديد بلا تاريخ: رقم ' + rec.meetingNo); }
      else if (rec.meetingDate && newMeetings[mKey].date && newMeetings[mKey].date !== rec.meetingDate) warn('تاريخ مختلف للاجتماع نفسه (' + newMeetings[mKey].date + ' / ' + rec.meetingDate + ')؛ اعتُمد الأول');
      else if (!newMeetings[mKey].date && rec.meetingDate) newMeetings[mKey].date = rec.meetingDate;
    }
    rec.meetingKey = rec.meetingNo || rec.meetingId || newMeetings[mKey] ? mKey : '';
    if (!rec.meetingId && mtgByKey[mKey]) rec.meetingId = mtgByKey[mKey].id;
    if (asTopic && subjectAs === 'agenda') {
      // الموضوع بلا نص قرار يُضاف بنداً في جدول أعمال اجتماعه، ولا يُنشأ قرار
      var ak = (rec.meetingId || mKey) + '|' + normAr_(subj0);
      if ((rec.meetingId && agendaHas[rec.meetingId + '|' + normAr_(subj0)]) || agendaHas[ak]) { line.status = 'موجود مسبقاً'; line.messages.push('الموضوع موجود في جدول أعمال الاجتماع'); report.existing++; report.rows.push(line); return; }
      agendaHas[ak] = 1;
      agendaPlan.push({ meetingId: rec.meetingId || '', meetingKey: rec.meetingKey, title: subj0, rowNo: line.rowNo, sheet: line.sheet });
      line.status = 'بند جدول أعمال'; line.messages.push('موضوع بلا نص قرار: يُضاف بنداً في جدول أعمال الاجتماع'); report.agendaItems++; report.rows.push(line); return;
    }
    if (asTopic) warn('نص القرار مأخوذ من عمود «الموضوع» لأن عمود النص فارغ');
    if (meetingOnly) {
      line.status = mtgByKey[mKey] ? 'موجود مسبقاً' : 'اجتماع بلا قرارات';
      line.messages.push(mtgByKey[mKey] ? 'الاجتماع موجود؛ لا قرارات في هذا الصف' : 'سيُنشأ الاجتماع دون قرارات');
      report.meetingsOnly = (report.meetingsOnly || 0) + 1; report.rows.push(line); return;
    }
    var key = rec.decisionNo ? [entKey, normAr_(rec.cycleNo), normAr_(rec.meetingNo), normAr_(rec.decisionNo)].join('|') : '';
    var tkey = entKey + '|' + normAr_(rec.cycleNo) + '|' + normAr_(rec.meetingNo) + '|' + normAr_(text);
    rec.dedupKey = key;
    if ((key && existingKeys[key]) || existingText[tkey]) { line.status = 'موجود مسبقاً'; line.messages.push('القرار موجود في النظام؛ لن يُكرر'); report.existing++; report.rows.push(line); return; }
    if ((key && fileKeys[key]) || fileKeys[tkey]) { line.status = 'مكرر في الملف'; line.messages.push('مكرر مع الصف ' + (fileKeys[key] || fileKeys[tkey])); report.duplicatesInFile++; report.rows.push(line); return; }
    if (key) fileKeys[key] = line.rowNo; fileKeys[tkey] = line.rowNo;
    line.status = 'سيُستورد'; report.toImport++;
    rec.rowNo = line.rowNo; rec.sheet = line.sheet;
    plan.push(rec); report.rows.push(line);
  });
  report.newEntities = Object.keys(newEntities).map(function (k) { return newEntities[k]; });
  report.newMeetings = Object.keys(newMeetings).length;
  return { plan: plan, agendaPlan: agendaPlan, report: report, newEntities: newEntities, newMeetings: newMeetings };
}

function requireImport_(c) {
  if (!c.isOwner) throw new Error('DENIED: الاستيراد الجماعي لمالك النظام فقط.');
}

API_.importPreview = function (c, p) {
  requireImport_(c);
  var r = planImport_(c, p.rows || [], !!p.createEntities, p);
  r.report.byEntity = {};
  r.plan.forEach(function (x) { r.report.byEntity[x.entityName] = (r.report.byEntity[x.entityName] || 0) + 1; });
  return r.report;
};

API_.importCommit = function (c, p) {
  requireImport_(c);
  var P = planImport_(c, p.rows || [], !!p.createEntities, p);
  if (p.expectedCount !== undefined && Number(p.expectedCount) !== P.report.toImport) throw new Error('تغيرت البيانات منذ المعاينة؛ أعد المعاينة قبل التنفيذ.');
  var original = null;
  if (p.fileBase64 && p.fileName) {
    var blob = Utilities.newBlob(Utilities.base64Decode(p.fileBase64), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH-mm') + ' - ' + p.fileName);
    original = DriveApp.getFolderById(settings_().originalsFolderId).createFile(blob).getId();
  }
  var entIds = {};
  Db.all('Entities').forEach(function (e) { entIds['E:' + e.id] = e.id; });
  Object.keys(P.newEntities).forEach(function (k) {
    var e = Db.insert('Entities', { id: uid_('E'), name: P.newEntities[k], type: 'لجنة', sort: String(Db.all('Entities').length + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: c.email + ' (استيراد)', version: '1' });
    entIds['NEW:' + k] = e.id;
    audit_('إضافة جهة (استيراد)', 'Entity', e.id, e.id, '', null, e);
  });
  var resolveEnt = function (key) { return key.indexOf('NEW:') === 0 ? entIds[key] : key; };
  var mtgIds = {};
  Db.all('Meetings').filter(function (m) { return !isTrue_(m.deleted); }).forEach(function (m) { mtgIds[m.entityId + '|' + normAr_(m.cycleNo) + '|' + normAr_(m.meetingNo)] = m; });
  var newMtgRows = Object.keys(P.newMeetings).map(function (k) {
    var nm = P.newMeetings[k];
    var pid = function (n) { if (!n) return ''; var hit = Db.find('Persons', function (x) { return normAr_(x.name) === normAr_(n); }); return hit.length === 1 ? hit[0].id : ''; }; // ربط بالاسم المطابق تماماً فقط
    return { k: k, row: { id: uid_('MT'), entityId: resolveEnt(nm.entityKey), cycleNo: nm.cycleNo, meetingNo: nm.meetingNo, date: nm.date || '', mode: nm.mode || '', chair: nm.chair || '', chairId: pid(nm.chair), secretary: nm.secretary || '', secretaryId: pid(nm.secretary), status: 'منعقد', deleted: 'FALSE', notes: 'أُنشئ من استيراد Excel', createdAt: nowIso_(), createdBy: c.email, updatedAt: nowIso_(), updatedBy: c.email, version: '1' } };
  });
  Db.insertMany('Meetings', newMtgRows.map(function (x) { return x.row; }));
  newMtgRows.forEach(function (x) { mtgIds[x.k] = x.row; });
  var resolveMtg = function (mk, mid) { if (mid) return Db.get('Meetings', mid); if (!mk) return null; var parts = mk.split('|'); var real = resolveEnt(parts[0]) + '|' + parts[1] + '|' + parts[2]; return mtgIds[real] || mtgIds[mk] || null; };
  var decs = [], vers = [], links = [], now = nowIso_(), seqs = {};
  P.plan.forEach(function (r) {
    var entityId = resolveEnt(r.entityKey);
    var m = resolveMtg(r.meetingKey, r.meetingId);
    var id = uid_('D');
    if (m && !r.decisionNo) {
      // قرار بلا رقم في الملف: يُرقَّم آلياً بالصيغة نفسها، والأرقام الموجودة في الملف تبقى كما هي
      if (seqs[m.id] === undefined) seqs[m.id] = nextDecisionSeq_(m) - 1;
      decs.filter(function (x) { return x.meetingId === m.id; }).forEach(function (x) { seqs[m.id] = Math.max(seqs[m.id], decisionSeqOf_(x)); });
      seqs[m.id]++; r.seqNo = String(seqs[m.id]); r.decisionNo = formatDecisionNo_(seqs[m.id], m);
    }
    decs.push({
      id: id, entityId: entityId, meetingId: m ? m.id : '', cycleNo: r.cycleNo, meetingNo: r.meetingNo, decisionNo: r.decisionNo, seqNo: r.seqNo || '', itemType: r.itemType, text: r.text, subject: r.subject,
      approvalStatus: APPROVAL.APPROVED, currentVersion: '1', execStatus: r.execStatus, issueDate: r.issueDate, startDate: r.startDate, targetDate: r.targetDate,
      actualDate: r.actualDate, progress: r.progress, priority: r.priority, department: r.department, owner: r.owner, ownerEmails: '',
      delayReason: r.delayReason, nextAction: r.nextAction, chairNotes: r.chairNotes, notes: r.notes, link: r.link, followUp: 'FALSE', needsDirection: 'FALSE',
      custom: '{}', dedupKey: r.dedupKey ? [entityId].concat(r.dedupKey.split('|').slice(1)).join('|') : '',
      importRaw: JSON.stringify({ sheet: r.sheet, row: r.rowNo, data: r.raw }), deleted: 'FALSE',
      createdAt: now, createdBy: c.email + ' (استيراد)', updatedAt: r.lastUpdate || '', updatedBy: r.updatedBy || '', version: '1'
    });
    vers.push({ id: uid_('V'), decisionId: id, versionNo: '1', text: r.text, status: APPROVAL.APPROVED, reason: 'مستورد من Excel كما ورد في الملف', createdAt: now, createdBy: c.email, approvedAt: now, approvedBy: 'استيراد' });
    if (m) links.push({ id: uid_('L'), decisionId: id, meetingId: m.id, kind: 'اجتماع الإصدار', discussion: 'صدور القرار', outcome: r.itemType || '', createdAt: now, createdBy: c.email, updatedAt: now, updatedBy: c.email });
  });
  Db.insertMany('Decisions', decs);
  var agRows = [], agCount = {};
  (P.agendaPlan || []).forEach(function (a) {
    var m = resolveMtg(a.meetingKey, a.meetingId); if (!m) return;
    if (agCount[m.id] === undefined) agCount[m.id] = Db.find('Agenda', function (x) { return x.meetingId === m.id; }).length;
    agCount[m.id]++;
    agRows.push({ id: uid_('AG'), meetingId: m.id, sort: String(agCount[m.id]), title: a.title, decisionId: '', source: 'استيراد Excel', note: (a.sheet ? a.sheet + ' — ' : '') + 'صف ' + a.rowNo, description: '', presenterId: '', discussion: '', discussionStatus: '' });
  });
  if (agRows.length) Db.insertMany('Agenda', agRows);
  Db.insertMany('DecisionVersions', vers);
  Db.insertMany('DecisionMeetings', links);
  Object.keys(seqs).forEach(function (mid) { var mm = Db.get('Meetings', mid); if (mm) Db.update('Meetings', mm, { decisionSeq: String(seqs[mid]) }); });
  audit_('استيراد من Excel', 'Import', original || '', '', '', null, { file: p.fileName || '', imported: decs.length, agenda: (P.agendaPlan || []).length, meetings: newMtgRows.length, entities: Object.keys(P.newEntities).length, skippedExisting: P.report.existing, skippedDuplicates: P.report.duplicatesInFile, errors: P.report.errors });
  P.report.imported = decs.length; P.report.meetingsCreated = newMtgRows.length; P.report.agendaImported = agRows.length;
  P.report.originalFileId = original;
  return P.report;
};

API_.importFields = function () { return IMPORT_FIELDS; };
READ_ACTIONS.importFields = 1;
READ_ACTIONS.verifyBackup = 1;
READ_ACTIONS.getEntity = 1;

/* ============================ المهام المجدولة ============================ */
function jobGuard_() {
  var a = activeEmail_(), e = lc_(Session.getEffectiveUser().getEmail());
  if (a && e && a !== e) throw new Error('غير مسموح');
}

/** يومياً: نسخة احتياطية + تنبيه المسؤولين بالقرارات القريبة من الاستحقاق والمتأخرة */
function jobDaily() {
  jobGuard_();
  clearMemo_();
  var s = settings_();
  try { backupNow_('تلقائي'); } catch (e) { audit_('فشل النسخ الاحتياطي التلقائي', 'Backup', '', '', '', null, { error: String(e) }); }
  try { if (PLATFORM === 'google') cleanupSessions_(); } catch (e) { }
  // تنظيف الإشعارات المقروءة الأقدم من 90 يوماً حتى لا يكبر حجم قاعدة البيانات
  var cutoff = addDays_(today_(), -90);
  var shN = sheet_('Notifications'), blank = SCHEMA.Notifications.map(function () { return ''; });
  Db.find('Notifications', function (n) { return isTrue_(n.read) && String(n.at).slice(0, 10) < cutoff; }).forEach(function (n) { shN.getRange(n._row, 1, 1, blank.length).setValues([blank]); });
  delete MEMO_.Notifications;
  var today = today_();
  var byOwner = {};
  Db.all('Decisions').filter(function (d) { return !isTrue_(d.deleted) && d.approvalStatus === APPROVAL.APPROVED; }).forEach(function (d) {
    var due = dueInfo_(d, today, s);
    if (!due.isNearDue && !due.isLate) return;
    var emails = splitList_(d.ownerEmails);
    Db.find('Subtasks', function (t) { return t.decisionId === d.id && !isTrue_(t.done) && t.assigneeEmail; }).forEach(function (t) { emails.push(t.assigneeEmail); });
    emails.forEach(function (e) { e = lc_(e); (byOwner[e] = byOwner[e] || { near: [], late: [] })[due.isLate ? 'late' : 'near'].push(d); });
  });
  Object.keys(byOwner).forEach(function (e) {
    var x = byOwner[e];
    if (x.late.length) notify_('overdue', [e], 'لديك ' + x.late.length + ' قرار متأخر', x.late.map(function (d) { return '• ' + decisionLabel_(d) + ' (المستهدف: ' + (d.targetDate || '—') + ')'; }).join('\n'), 'v=tasks');
    if (x.near.length) notify_('nearDue', [e], 'لديك ' + x.near.length + ' قرار يقترب موعد إنجازه', x.near.map(function (d) { return '• ' + decisionLabel_(d) + ' (المستهدف: ' + d.targetDate + ')'; }).join('\n'), 'v=tasks');
  });
  processMailQueue_(100);
}

/** أسبوعياً: ملخص بالقرارات الجديدة والمكتملة والمتأخرة لكل مستخدم ضمن الجهات المصرح له بها */
function jobWeekly() {
  jobGuard_();
  clearMemo_();
  var s = settings_();
  if (!isTrue_(s['notify.weekly'])) return;
  var today = today_(), weekAgo = addDays_(today, -7);
  Db.all('Users').filter(function (u) { return u.status === 'نشط'; }).forEach(function (u) {
    MEMO_.__ctx = null;
    var c;
    try { c = ctxFor_(u.email); } catch (e) { return; }
    var list = Db.all('Decisions').filter(function (d) { return !isTrue_(d.deleted) && canSeeDecision_(c, d) && can_(c, d.entityId, 'report.view'); })
      .map(function (d) { return enrich_(d, today, s); });
    if (!list.length) return;
    var nw = list.filter(function (d) { return (d.createdAt || '').slice(0, 10) >= weekAgo; });
    var done = list.filter(function (d) { return d.execStatus === 'مكتمل' && d.actualDate >= weekAgo; });
    var late = list.filter(function (d) { return d.due.isLate; });
    var body = 'خلال الأسبوع الماضي:\n• قرارات جديدة: ' + nw.length + '\n• قرارات مكتملة: ' + done.length + '\n• القرارات المتأخرة حالياً: ' + late.length +
      (late.length ? '\n\nأبرز المتأخرة:\n' + late.slice(0, 10).map(function (d) { return '- ' + d.entityName + ': ' + decisionLabel_(d); }).join('\n') : '');
    MEMO_.__ctx = null;
    notify_('weekly', [u.email], 'الملخص الأسبوعي للقرارات', body, 'v=dashboard');
  });
  processMailQueue_(100);
}

/** سياق صلاحيات مستخدم آخر (للمهام المجدولة فقط) */
function ctxFor_(email) {
  var saved = MEMO_.__ctx;
  var orig = activeEmail_;
  activeEmail_ = function () { return lc_(email); };
  try { MEMO_.__ctx = null; return ctx_(); } finally { activeEmail_ = orig; MEMO_.__ctx = saved; }
}


/* ============================ الهوية البصرية ============================ */
var BRAND_FONTS = ['', 'Tahoma', 'Segoe UI', 'Arial', 'Noto Kufi Arabic', 'Noto Naskh Arabic', 'IBM Plex Sans Arabic', 'Cairo', 'Tajawal', 'Sakkal Majalla', 'Traditional Arabic'];
var BRAND_DEFAULT = { color: '#1f3a5f', accent: '', bg: '', font: '', headingSize: '' };
function hexOk_(x) { return /^#[0-9a-fA-F]{6}$/.test(x || ''); }
/** سلامة الشعار: يُفك ترميزه ويُتحقق من بداية الصورة ونهايتها (صورة مقطوعة أو تالفة = علامة صورة مكسورة) */
function logoIntegrity_(uri) {
  var m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+\/=]+)$/.exec(uri || '');
  if (!m) return 'صيغة الشعار غير مدعومة';
  var b; try { b = Utilities.base64Decode(m[2]); } catch (e) { return 'ترميز الشعار تالف'; }
  var u = function (i) { return (b[i] + 256) % 256; }, n = b.length;
  if (n < 60) return 'ملف الشعار صغير جداً أو فارغ';
  if (m[1] === 'png') {
    if (!(u(0) === 0x89 && u(1) === 0x50 && u(2) === 0x4E && u(3) === 0x47)) return 'الملف ليس صورة PNG صحيحة';
    if (!(u(n - 8) === 0x49 && u(n - 7) === 0x45 && u(n - 6) === 0x4E && u(n - 5) === 0x44)) return 'صورة PNG مقطوعة (ناقصة النهاية)';
  } else if (m[1] === 'jpeg') {
    if (!(u(0) === 0xFF && u(1) === 0xD8)) return 'الملف ليس صورة JPG صحيحة';
    var end = n - 1; while (end > 2 && u(end) === 0) end--;
    if (!(u(end - 1) === 0xFF && u(end) === 0xD9)) return 'صورة JPG مقطوعة (ناقصة النهاية)';
  } else {
    if (!(u(0) === 0x52 && u(1) === 0x49 && u(2) === 0x46 && u(3) === 0x46)) return 'الملف ليس صورة WEBP صحيحة';
    var size = u(4) + u(5) * 256 + u(6) * 65536 + u(7) * 16777216;
    if (size + 8 > n) return 'صورة WEBP مقطوعة';
  }
  return '';
}
function brand_() {
  var s = settings_();
  var logo = s['brand.logo'] || '';
  var logoError = logo ? logoIntegrity_(logo) : '';
  if (logoError) logo = ''; // شعار محفوظ تالفاً أو مقطوعاً (مثل إصدار سابق قصّ الخلية): لا يُعرض مكسوراً، ويُنبَّه المالك لإعادة رفعه
  return { orgName: s.orgName || '', color: hexOk_(s['brand.color']) ? s['brand.color'] : BRAND_DEFAULT.color, logo: logo,
    accent: hexOk_(s['brand.accent']) ? s['brand.accent'] : '', bg: hexOk_(s['brand.bg']) ? s['brand.bg'] : '',
    font: BRAND_FONTS.indexOf(s['brand.font'] || '') > 0 ? s['brand.font'] : '', headingSize: /^\d{2}$/.test(s['brand.headingSize'] || '') ? s['brand.headingSize'] : '', logoError: logoError };
}
function brandHistory_() { try { var h = JSON.parse(settings_()['brand.history'] || '[]'); return Array.isArray(h) ? h : []; } catch (e) { return []; } }
API_.saveBranding = function (c, p) {
  requireOwner_(c);
  var before = brand_();
  if (p.orgName !== undefined && !String(p.orgName).trim()) throw new Error('اسم الجمعية مطلوب');
  ['color', 'accent', 'bg'].forEach(function (k) { if (p[k] !== undefined && p[k] !== '' && !hexOk_(p[k])) throw new Error('اللون يجب أن يكون بصيغة #RRGGBB'); });
  if (p.color === '') throw new Error('اللون الرئيسي مطلوب');
  if (p.font !== undefined && BRAND_FONTS.indexOf(p.font) < 0) throw new Error('الخط غير مدعوم');
  if (p.headingSize !== undefined && p.headingSize !== '' && !(/^\d{2}$/.test(String(p.headingSize)) && Number(p.headingSize) >= 14 && Number(p.headingSize) <= 30)) throw new Error('حجم العناوين بين 14 و30');
  if (p.logo !== undefined) {
    if (p.logo && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(p.logo)) throw new Error('الشعار يجب أن يكون صورة PNG أو JPG أو WEBP');
    if (p.logo.length > 44000) throw new Error('حجم الشعار كبير بعد الضغط؛ جرّب صورة أبسط أو أصغر.');
    var le = p.logo ? logoIntegrity_(p.logo) : '';
    if (le) throw new Error('الشعار لم يُحفظ: ' + le + '. أعد اختيار الصورة.');
  }
  // سجل الإصدارات السابقة (دون الشعار لحدود حجم الخلية) للتراجع
  var hist = brandHistory_();
  hist.unshift({ at: nowIso_(), by: c.email, orgName: before.orgName, color: before.color, accent: before.accent, bg: before.bg, font: before.font, headingSize: before.headingSize });
  setSetting_('brand.history', JSON.stringify(hist.slice(0, 10)));
  if (p.orgName !== undefined) setSetting_('orgName', String(p.orgName).trim());
  ['color', 'accent', 'bg', 'font'].forEach(function (k) { if (p[k] !== undefined) setSetting_('brand.' + k, p[k]); });
  if (p.headingSize !== undefined) setSetting_('brand.headingSize', String(p.headingSize));
  if (p.logo !== undefined) setSetting_('brand.logo', p.logo || '');
  var after = brand_();
  var strip = function (b) { var o = Object.assign({}, b); o.logo = b.logo ? '(شعار)' : ''; return o; };
  audit_(p.reset ? 'استعادة الهوية البصرية الافتراضية' : p.rollback ? 'التراجع عن تعديل الهوية البصرية' : 'تعديل الهوية البصرية', 'Settings', '', '', '', strip(before), strip(after));
  return after;
};
API_.brandHistory = function (c) { requireOwner_(c); return { history: brandHistory_(), fonts: BRAND_FONTS.slice(1), defaults: BRAND_DEFAULT }; };
API_.rollbackBranding = function (c, p) {
  requireOwner_(c);
  var hEntry = brandHistory_()[num_(p.index, -1)];
  if (!hEntry) throw new Error('الإصدار المطلوب غير موجود');
  return API_.saveBranding(c, { orgName: hEntry.orgName, color: hEntry.color, accent: hEntry.accent || '', bg: hEntry.bg || '', font: hEntry.font || '', headingSize: hEntry.headingSize || '', rollback: true });
};
API_.resetBranding = function (c) {
  requireOwner_(c);
  return API_.saveBranding(c, { color: BRAND_DEFAULT.color, accent: '', bg: '', font: '', headingSize: '', reset: true });
};

/* ============================ استيراد أعضاء اللجان ============================ */
API_.importMembers = function (c, p) {
  requireImport_(c);
  var ents = {};
  Db.all('Entities').forEach(function (e) { ents[normAr_(e.name)] = e; });
  var existing = {};
  Db.all('Members').filter(function (m) { return isTrue_(m.active); }).forEach(function (m) { existing[m.entityId + '|' + normAr_(m.name)] = true; });
  var report = { total: 0, imported: 0, existing: 0, errors: 0, newEntities: [], rows: [] };
  var toAdd = [], newEnts = {};
  (p.rows || []).forEach(function (r, i) {
    var en = String(r.entityName || '').trim(), nm = String(r.name || '').trim();
    if (!en && !nm) return;
    report.total++;
    var line = { rowNo: r.__row || i + 2, status: '', messages: [] };
    if (!en || !nm) { line.status = 'خطأ'; line.messages.push(!en ? 'اسم الجهة فارغ' : 'اسم العضو فارغ'); report.errors++; report.rows.push(line); return; }
    var e = ents[normAr_(en)];
    var key = e ? e.id : 'NEW:' + normAr_(en);
    if (!e) {
      if (!p.createEntities) { line.status = 'خطأ'; line.messages.push('جهة غير موجودة: ' + en); report.errors++; report.rows.push(line); return; }
      newEnts[normAr_(en)] = en;
    }
    if (existing[key + '|' + normAr_(nm)]) { line.status = 'موجود مسبقاً'; report.existing++; report.rows.push(line); return; }
    existing[key + '|' + normAr_(nm)] = true;
    toAdd.push({ key: key, name: nm, position: String(r.position || '').trim(), email: lc_(r.email) });
    line.status = 'سيُستورد'; report.imported++; report.rows.push(line);
  });
  report.newEntities = Object.keys(newEnts).map(function (k) { return newEnts[k]; });
  if (!p.commit) return report;
  var ids = {};
  Object.keys(newEnts).forEach(function (k) {
    var e = Db.insert('Entities', { id: uid_('E'), name: newEnts[k], type: 'لجنة', sort: String(Db.all('Entities').length + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: c.email + ' (استيراد)', version: '1' });
    ids['NEW:' + k] = e.id;
  });
  Db.insertMany('Members', toAdd.map(function (m) {
    var per = ensurePerson_(m.name, m.email, m.position, '', c.email);
    var pos = m.position ? findLookupByName_('Positions', m.position) : null;
    if (m.position && !pos) pos = Db.get('Positions', ensureLookup_('Positions', m.position, c.email));
    return { id: uid_('M'), entityId: ids[m.key] || m.key, name: m.name, email: m.email, position: m.position, active: 'TRUE', personId: per ? per.id : '', positionId: pos ? pos.id : '' };
  }));
  audit_('استيراد أعضاء اللجان', 'Import', '', '', '', null, { imported: toAdd.length, newEntities: report.newEntities });
  return report;
};
READ_ACTIONS.listEntities = 1;
