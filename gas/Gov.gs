/* ============================ الحوكمة والرقابة والتكامل ============================
 * محاولات الوصول المرفوضة، فحص سلامة سجل التدقيق (تجزئة متسلسلة)، لوحة المستخدمين، تتبع الدخول،
 * طابور البريد مع حالة الإرسال وإعادة المحاولة، الملخص الأسبوعي المجدول، مفاتيح API وواجهة القراءة،
 * وتصدير/استيراد الإعدادات لنقل البرنامج إلى جمعية أخرى.
 */

/* ---------- محاولات الوصول المرفوضة ---------- */
function logDenied_(action, message, userEmail) {
  try {
    var c = MEMO_.__ctx;
    var user = userEmail || (c ? c.email : (activeEmail_() || 'غير معروف'));
    var unknown = /^AUTH/.test(message);
    MEMO_.__auditUser = user;
    try { audit_(unknown ? 'محاولة دخول مرفوضة' : 'محاولة وصول مرفوضة', 'Security', action || '', '', '', null, { user: user, action: action || '', message: String(message).slice(0, 300) }); } finally { delete MEMO_.__auditUser; }
  } catch (e) { /* التسجيل لا يُفشل الرد */ }
}

/* ---------- سلامة سجل التدقيق ---------- */
/**
 * يتتبع السلسلة من آخر تجزئة محفوظة رجوعاً، ويعيد حساب تجزئة كل سجل.
 * أي سجل عُدّل أو حُذف أو أُدرج لاحقاً يظهر كمشكلة. السجلات الأقدم من بدء السلسلة تُعرض كعدد فقط.
 */
API_.verifyAudit = function (c) {
  if (!c.isAdmin) throw new Error('DENIED: فحص سجل التدقيق لمالك النظام ومدير النظام.');
  var rows = Db.all('Audit').map(clean_);
  var chained = rows.filter(function (r) { return r.hash; });
  var byHash = {}; chained.forEach(function (r) { byHash[r.hash] = r; });
  var problems = [];
  chained.forEach(function (r) { if (auditHash_(r, r.prevHash) !== r.hash) problems.push('تعديل في السجل ' + r.id + ' (' + r.action + ' — ' + r.at + ')'); });
  var last = settings_()['audit.lastHash'] || '';
  var visited = {}, cur = last;
  while (cur && byHash[cur] && !visited[cur]) { visited[cur] = 1; cur = byHash[cur].prevHash; }
  if (last && !byHash[last] && chained.length) problems.push('آخر سجل في السلسلة غير موجود (حُذف، أو تعذر حفظ سجل آخر عملية)');
  var startMissing = cur && cur !== 'GENESIS' && cur !== last;
  if (startMissing) problems.push('سجلات مفقودة قبل بداية الجزء المتاح من السلسلة' + (PLATFORM === 'microsoft' ? ' (يُقرأ آخر 24 شهراً فقط؛ إن كان السجل أقدم من ذلك فهذا متوقع)' : ''));
  var orphans = chained.filter(function (r) { return !visited[r.hash]; });
  if (orphans.length) problems.push(orphans.length + ' سجل خارج السلسلة (سجل قبله محذوف أو سجل مُدرج يدوياً)');
  audit_('فحص سلامة سجل التدقيق', 'Audit', '', '', '', null, { ok: !problems.length, chained: chained.length, problems: problems.length });
  return { ok: !problems.length, total: rows.length, chained: chained.length, unchainedOld: rows.length - chained.length, problems: problems, checkedAt: nowIso_() };
};

/* ---------- الدخول ولوحة المستخدمين ---------- */
/** يُسجَّل آخر دخول (مرة كل ساعة كحد أقصى لتقليل الكتابة) */
function trackLogin_(c) {
  var u = Db.get('Users', c.email, 'email');
  if (!u) return;
  var last = String(u.lastLoginAt || '');
  if (last && (new Date(nowIso_()) - new Date(last)) < 3600 * 1000) return;
  Db.update('Users', u, { lastLoginAt: nowIso_() });
}

API_.usersDashboard = function (c) {
  if (!c.isAdmin) throw new Error('DENIED');
  var users = Db.all('Users').filter(function (u) { return userVisible_(c, u); }).map(clean_);
  var visE = {}; users.forEach(function (u) { visE[lc_(u.email)] = 1; });
  var since30 = addDays_(today_(), -30), in14 = addDays_(today_(), 14), today = today_();
  var audit = Db.all('Audit').filter(function (a) { return c.isOwner || visE[lc_(a.user)] || visE[lc_(a.objId)] || (a.entityId && adminCanEntity_(c, a.entityId)); }).map(clean_).sort(function (a, b) { return b.at.localeCompare(a.at); });
  var perm = audit.filter(function (a) { return /صلاحية|دور عام|مدير نظام/.test(a.action); });
  var denied = audit.filter(function (a) { return /مرفوضة/.test(a.action) && a.at.slice(0, 10) >= since30; });
  var expiring = Db.all('UserRoles').filter(function (r) { return r.id && visE[lc_(r.email)] && r.expiresAt && r.expiresAt >= today && r.expiresAt <= in14; }).map(clean_);
  var expired = Db.all('UserRoles').filter(function (r) { return r.id && visE[lc_(r.email)] && r.expiresAt && r.expiresAt < today; }).length;
  var pending = Db.all('Requests').filter(function (r) { return r.status === 'بانتظار الاعتماد' || r.status === 'قيد المراجعة' || r.status === 'جديد'; }).length;
  return {
    counts: { total: users.length, active: users.filter(function (u) { return u.status === 'نشط'; }).length, suspended: users.filter(function (u) { return u.status !== 'نشط'; }).length,
      newUsers: users.filter(function (u) { return String(u.createdAt).slice(0, 10) >= since30; }).length, denied30: denied.length, pendingRequests: pending, expiredDelegations: expired },
    lastLogins: users.filter(function (u) { return u.lastLoginAt; }).sort(function (a, b) { return String(b.lastLoginAt).localeCompare(String(a.lastLoginAt)); }).slice(0, 15)
      .map(function (u) { return { email: u.email, name: u.name, lastLoginAt: u.lastLoginAt }; }),
    neverLoggedIn: users.filter(function (u) { return !u.lastLoginAt && u.status === 'نشط'; }).map(function (u) { return { email: u.email, name: u.name }; }),
    newUsers: users.filter(function (u) { return String(u.createdAt).slice(0, 10) >= since30; }).map(function (u) { return { email: u.email, name: u.name, createdAt: u.createdAt }; }),
    permChanges: perm.slice(0, 15).map(function (a) { return { at: a.at, user: a.user, action: a.action, objId: a.objId }; }),
    deniedByUser: (function () { var m = {}; denied.forEach(function (a) { var x = {}; try { x = JSON.parse(a.after || '{}'); } catch (e) { } var u = x.user || a.user; m[u] = (m[u] || 0) + 1; });
      return Object.keys(m).map(function (u) { return { user: u, count: m[u] }; }).sort(function (a, b) { return b.count - a.count; }); })(),
    denied: denied.slice(0, 20).map(function (a) { var x = {}; try { x = JSON.parse(a.after || '{}'); } catch (e) { } return { at: a.at, user: x.user || a.user, action: a.action, message: x.message || '' }; }),
    expiring: expiring
  };
};

/* ---------- طابور البريد: حالة الإرسال، منع التكرار، إعادة المحاولة ---------- */
var MAIL_STATUS = { PENDING: 'بانتظار الإرسال', SENT: 'مرسلة', FAILED: 'فاشلة' };
function enqueueMail_(to, subject, html, dedupKey) {
  var key = dedupKey ? lc_(to) + '|' + dedupKey + '|' + today_() : '';
  if (key && Db.first('NotifyLog', function (r) { return r.dedupKey === key; })) return false; // الإشعار نفسه أُرسل اليوم
  MEMO_.__mailQueued = true;
  Db.insert('NotifyLog', { id: uid_('NL'), at: nowIso_(), channel: 'email', to: lc_(to), subject: String(subject).slice(0, 300), html: String(html).slice(0, 40000),
    status: MAIL_STATUS.PENDING, attempts: '0', error: '', sentAt: '', dedupKey: key });
  return true;
}
/** في Google يُرسل البريد فوراً بعد إدراجه؛ في Microsoft يتولاه الخادم بعد حفظ البيانات (azure/src/runtime.js) */
function processMailQueue_(limit) {
  var n = 0;
  if (PLATFORM === 'microsoft') {
    // يُرسَل بعد حفظ البيانات، ثم تُسجَّل النتيجة في معاملة مستقلة (markMails_)
    Db.find('NotifyLog', function (r) { return r.status === MAIL_STATUS.PENDING && num_(r.attempts, 0) < 3; }).slice(0, limit || 50).forEach(function (r) {
      Db.update('NotifyLog', r, { attempts: String(num_(r.attempts, 0) + 1) });
      MailApp.sendEmail({ to: r.to, subject: r.subject, htmlBody: r.html, _id: r.id }); n++;
    });
    return n;
  }
  Db.find('NotifyLog', function (r) { return r.status === MAIL_STATUS.PENDING && num_(r.attempts, 0) < 3; }).slice(0, limit || 50).forEach(function (r) {
    try {
      MailApp.sendEmail({ to: r.to, subject: r.subject, htmlBody: r.html });
      Db.update('NotifyLog', r, { status: MAIL_STATUS.SENT, sentAt: nowIso_(), attempts: String(num_(r.attempts, 0) + 1), error: '' }); n++;
    } catch (e) {
      var att = num_(r.attempts, 0) + 1;
      Db.update('NotifyLog', r, { attempts: String(att), error: String(e && e.message || e).slice(0, 300), status: att >= 3 ? MAIL_STATUS.FAILED : MAIL_STATUS.PENDING });
    }
  });
  return n;
}
/** نتيجة الإرسال الفعلي في نسخة Microsoft: [{id, ok, error}] */
function markMails_(results) {
  (results || []).forEach(function (x) {
    var r = Db.get('NotifyLog', x.id); if (!r) return;
    if (x.ok) Db.update('NotifyLog', r, { status: MAIL_STATUS.SENT, sentAt: nowIso_(), error: '' });
    else Db.update('NotifyLog', r, { error: String(x.error || 'تعذر الإرسال').slice(0, 300), status: (x.final || num_(r.attempts, 0) >= 3) ? MAIL_STATUS.FAILED : MAIL_STATUS.PENDING });
  });
}
API_.listNotifyLog = function (c, p) {
  if (!c.isAdmin) throw new Error('DENIED');
  var mob = {}; Db.all('Persons').forEach(function (x) { if (x.email && x.mobile) mob[lc_(x.email)] = x.mobile; });
  var all = Db.all('NotifyLog').map(function (r) { var o = clean_(r); delete o.html; delete o.dedupKey; o.mobile = mob[lc_(r.to)] || ''; return o; })
    .filter(function (r) { return (!p.status || r.status === p.status) && (!p.q || String(r.subject).indexOf(p.q) >= 0 || r.to.indexOf(lc_(p.q)) >= 0); })
    .sort(function (a, b) { return b.at.localeCompare(a.at); });
  var counts = {}; Db.all('NotifyLog').forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
  var s = settings_();
  return { rows: all.slice(0, 300), total: all.length, counts: counts, mailEnabled: isTrue_(s['notify.email']), platform: PLATFORM };
};
API_.retryNotify = function (c, p) {
  if (!c.isAdmin) throw new Error('DENIED');
  var ids = p.ids || [], n = 0;
  Db.find('NotifyLog', function (r) { return r.status === MAIL_STATUS.FAILED && (!ids.length || ids.indexOf(r.id) >= 0); }).forEach(function (r) {
    Db.update('NotifyLog', r, { status: MAIL_STATUS.PENDING, attempts: '0', error: '' }); n++;
  });
  audit_('إعادة محاولة إرسال الإشعارات', 'NotifyLog', '', '', '', null, { count: n });
  processMailQueue_(100);
  return { requeued: n };
};

/* ---------- الملخص الأسبوعي المجدول (اليوم والساعة من الإعدادات) ---------- */
function jobHourly() {
  jobGuard_();
  clearMemo_();
  processMailQueue_(100);
  try { expireShares_(); } catch (e) { }
  try { expirePermissions_(); } catch (e) { }
  try { votesJob_(); } catch (e) { }
  var s = settings_();
  if (!isTrue_(s['notify.weekly'])) return;
  var now = new Date(), d = Utilities.formatDate(now, tz_(), 'yyyy-MM-dd');
  var day = new Date(d + 'T12:00:00Z').getUTCDay(); // 0=الأحد … 5=الجمعة
  var hour = Number(Utilities.formatDate(now, tz_(), 'HH'));
  var wantDay = num_(s['weekly.day'], 5), wantHour = num_(s['weekly.hour'], 9);
  if (day !== wantDay || hour < wantHour) return;
  if (s['weekly.lastSent'] === today_()) return;
  setSetting_('weekly.lastSent', today_());
  jobWeekly();
}

/* ---------- واجهة API للقراءة فقط (نسخة Microsoft) ---------- */
var API_VERSION = 'v1';
var API_TABLES = {
  entities: { sheet: 'Entities', fields: ['id', 'name', 'type', 'parentId', 'status', 'formedFrom', 'formedTo', 'chairPersonId', 'secretaryPersonId', 'active', 'createdAt'], entity: function (r) { return r.id; } },
  meetings: { sheet: 'Meetings', fields: ['id', 'entityId', 'cycleNo', 'meetingNo', 'meetingType', 'date', 'time', 'endTime', 'mode', 'location', 'status', 'statusReason', 'chairId', 'secretaryId', 'minutesStatus', 'createdAt', 'updatedAt'],
    entity: function (r) { return r.entityId; }, keep: function (r) { return !isTrue_(r.deleted); } },
  decisions: { sheet: 'Decisions', fields: ['id', 'entityId', 'meetingId', 'agendaItemId', 'cycleNo', 'meetingNo', 'decisionNo', 'itemType', 'subject', 'text', 'approvalStatus', 'execStatus', 'issueDate', 'startDate', 'targetDate', 'actualDate', 'progress', 'priority', 'ownerIds', 'owner', 'departmentIds', 'department', 'createdAt', 'updatedAt'],
    entity: function (r) { return r.entityId; }, keep: function (r) { return !isTrue_(r.deleted); } },
  agenda: { sheet: 'Agenda', fields: ['id', 'meetingId', 'sort', 'title', 'description', 'presenterId', 'discussionStatus', 'decisionId'], entity: function (r) { var m = Db.get('Meetings', r.meetingId); return m && !isTrue_(m.deleted) ? m.entityId : null; } },
  attendees: { sheet: 'Attendees', fields: ['id', 'meetingId', 'personId', 'name', 'status'], entity: function (r) { var m = Db.get('Meetings', r.meetingId); return m && !isTrue_(m.deleted) ? m.entityId : null; } },
  members: { sheet: 'Members', fields: ['id', 'entityId', 'personId', 'positionId', 'position', 'startDate', 'endDate', 'active'], entity: function (r) { return r.entityId; } },
  persons: { sheet: 'Persons', fields: ['id', 'name', 'positionId', 'departmentId', 'status', 'createdAt', 'updatedAt'], entity: null },
  positions: { sheet: 'Positions', fields: ['id', 'name', 'sort', 'active'], entity: null },
  departments: { sheet: 'Departments', fields: ['id', 'name', 'sort', 'active'], entity: null },
  decision_meetings: { sheet: 'DecisionMeetings', fields: ['id', 'decisionId', 'meetingId', 'kind', 'outcome', 'createdAt'], entity: function (r) { var d = Db.get('Decisions', r.decisionId); return d && !isTrue_(d.deleted) ? d.entityId : null; } },
  updates: { sheet: 'Updates', fields: ['id', 'decisionId', 'kind', 'fromValue', 'toValue', 'text', 'meetingId', 'at'], entity: function (r) { var d = Db.get('Decisions', r.decisionId); return d && !isTrue_(d.deleted) ? d.entityId : null; } }
};
var API_RELATIONS = [
  ['meetings.entityId', 'entities.id'], ['decisions.entityId', 'entities.id'], ['decisions.meetingId', 'meetings.id'], ['decisions.agendaItemId', 'agenda.id'],
  ['agenda.meetingId', 'meetings.id'], ['attendees.meetingId', 'meetings.id'], ['attendees.personId', 'persons.id'], ['members.entityId', 'entities.id'],
  ['members.personId', 'persons.id'], ['members.positionId', 'positions.id'], ['persons.positionId', 'positions.id'], ['persons.departmentId', 'departments.id'],
  ['meetings.chairId', 'persons.id'], ['meetings.secretaryId', 'persons.id'], ['entities.parentId', 'entities.id'], ['decision_meetings.decisionId', 'decisions.id'],
  ['decision_meetings.meetingId', 'meetings.id'], ['updates.decisionId', 'decisions.id'], ['decisions.ownerIds', 'persons.id (قائمة مفصولة بفواصل)'], ['decisions.departmentIds', 'departments.id (قائمة مفصولة بفواصل)']
];
function apiFieldType_(f) {
  if (f === 'progress' || f === 'sort') return 'number';
  if (/(Date|^date)$/.test(f) || f === 'formedFrom' || f === 'formedTo') return 'date';
  if (/At$|^at$/.test(f)) return 'date-time';
  if (f === 'active') return 'boolean';
  return 'string';
}
function apiIncField_(t) { var f = API_TABLES[t].fields; return f.indexOf('updatedAt') >= 0 ? 'updatedAt' : (f.indexOf('createdAt') >= 0 ? 'createdAt' : (f.indexOf('at') >= 0 ? 'at' : '')); }
function apiBaseUrl_() { var s = settings_(); return String(s.webAppUrl || '').replace(/\/+$/, '') + '/api/' + API_VERSION; }
function canManageApi_(c) { return c.isOwner || splitList_(settings_()['api.managers']).map(lc_).indexOf(c.email) >= 0; }
function requireApi_(c) { if (!canManageApi_(c)) throw new Error('DENIED: إدارة API لمالك النظام أو من يفوضه صراحةً.'); }

/** بيانات صفحة «إدارة API والتكامل» مستخرجة من المخطط وقاعدة البيانات الفعلية */
API_.apiOverview = function (c) {
  requireApi_(c);
  var keys = Db.all('ApiKeys').map(function (k) { var o = clean_(k); delete o.hash; return o; });
  var logs = Db.all('ApiLog').map(clean_).sort(function (a, b) { return b.at.localeCompare(a.at); });
  var tables = Object.keys(API_TABLES).map(function (t) {
    var d = API_TABLES[t];
    var count = Db.all(d.sheet).filter(function (r) { return !d.keep || d.keep(r); }).length;
    return { name: t, url: apiBaseUrl_() + '/' + t, rows: count, incremental: apiIncField_(t), entityScoped: !!d.entity,
      fields: d.fields.map(function (f) { return { name: f, type: apiFieldType_(f), key: f === 'id' }; }) };
  });
  return {
    available: PLATFORM === 'microsoft', platform: PLATFORM, baseUrl: apiBaseUrl_(), version: API_VERSION, status: PLATFORM === 'microsoft' ? 'تعمل' : 'غير متاحة في نسخة Google',
    auth: ['مفتاح API في المعامل api_key (يدعمه Power BI Service بنوع «Web API»)', 'أو في الترويسة X-API-Key'],
    tables: tables, relations: API_RELATIONS, keys: keys,
    lastUse: logs.length ? logs[0].at : '', errors: logs.filter(function (l) { return Number(l.status) >= 400; }).slice(0, 20), recent: logs.slice(0, 30),
    limits: { pageSizeMax: 1000, perMinute: 60 }, managers: splitList_(settings_()['api.managers']), canGrant: c.isOwner
  };
};

API_.createApiKey = function (c, p) {
  requireApi_(c);
  if (PLATFORM !== 'microsoft') throw new Error('واجهة API متاحة في نسخة Microsoft 365 فقط');
  var name = String(p.name || '').trim(); if (!name) throw new Error('اسم النظام المرتبط مطلوب');
  var ents = Array.isArray(p.entityIds) ? p.entityIds : String(p.entityIds || '').split(',');
  ents = ents.map(String).filter(String);
  if (!ents.length) throw new Error('حدد الجهات المسموح بقراءتها');
  if (ents.indexOf('*') < 0) ents.forEach(function (id) { if (!Db.get('Entities', id)) throw new Error('جهة غير موجودة'); });
  var tables = (Array.isArray(p.tables) ? p.tables : String(p.tables || '').split(',')).map(String).filter(String);
  if (!tables.length) tables = Object.keys(API_TABLES);
  tables.forEach(function (t) { if (!API_TABLES[t]) throw new Error('جدول غير معروف: ' + t); });
  if (!p.expiresAt || !isDateStr_(p.expiresAt) || p.expiresAt <= today_()) throw new Error('تاريخ انتهاء صالح (في المستقبل) مطلوب');
  var secret = 'mk_' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  var rec = { id: uid_('K'), name: name, description: String(p.description || '').slice(0, 500), hash: sha256Hex_(secret), prefix: secret.slice(0, 9),
    entityIds: ents.join(','), tables: tables.join(','), createdAt: nowIso_(), createdBy: c.email, expiresAt: p.expiresAt, revoked: 'FALSE', revokedAt: '', lastUsedAt: '', uses: '0' };
  Db.insert('ApiKeys', rec);
  audit_('إنشاء مفتاح API', 'ApiKey', rec.id, '', '', null, { name: name, entityIds: rec.entityIds, tables: rec.tables, expiresAt: rec.expiresAt, prefix: rec.prefix });
  var out = clean_(rec); delete out.hash; out.secret = secret; // يُعرض مرة واحدة فقط ولا يُخزَّن
  return out;
};
API_.revokeApiKey = function (c, p) {
  requireApi_(c);
  var k = Db.get('ApiKeys', p.id); if (!k) throw new Error('المفتاح غير موجود');
  if (isTrue_(k.revoked)) throw new Error('المفتاح ملغى مسبقاً');
  Db.update('ApiKeys', k, { revoked: 'TRUE', revokedAt: nowIso_() });
  audit_('إلغاء مفتاح API', 'ApiKey', k.id, '', '', null, { name: k.name, prefix: k.prefix });
  return true;
};
API_.renewApiKey = function (c, p) {
  requireApi_(c);
  var k = Db.get('ApiKeys', p.id); if (!k || isTrue_(k.revoked)) throw new Error('المفتاح غير موجود أو ملغى');
  if (!p.expiresAt || !isDateStr_(p.expiresAt) || p.expiresAt <= today_()) throw new Error('تاريخ انتهاء صالح مطلوب');
  var before = { expiresAt: k.expiresAt };
  Db.update('ApiKeys', k, { expiresAt: p.expiresAt });
  audit_('تجديد مفتاح API', 'ApiKey', k.id, '', '', before, { expiresAt: p.expiresAt });
  var o = clean_(k); delete o.hash; return o;
};
API_.setApiManagers = function (c, p) {
  requireOwner_(c);
  var list = (p.emails || []).map(lc_).filter(String);
  list.forEach(function (e) { var u = Db.get('Users', e, 'email'); if (!u || u.globalRole !== 'admin') throw new Error(e + ' ليس مدير نظام'); });
  var before = settings_()['api.managers'] || '';
  setSetting_('api.managers', list.join(','));
  audit_('تفويض إدارة API', 'Settings', 'api.managers', '', '', { managers: before }, { managers: list.join(',') });
  return true;
};

/**
 * تنفيذ طلب قراءة من الخارج (يستدعيه خادم Microsoft مباشرةً لمسار /api/v1/...).
 * يعيد { status, body } — لا يكشف أي بيانات خارج نطاق المفتاح.
 */
function apiRequest_(req) {
  var t0 = Date.now(), status = 200, rows = 0, err = '', keyRec = null, body;
  var path = String(req.path || '').replace(/^\/+|\/+$/g, '');
  try {
    var secret = String(req.key || '');
    if (!secret) { status = 401; throw new Error('مفتاح API مطلوب (المعامل api_key أو الترويسة X-API-Key)'); }
    var h = sha256Hex_(secret);
    keyRec = Db.first('ApiKeys', function (k) { return k.hash === h; });
    if (!keyRec || isTrue_(keyRec.revoked)) { status = 401; keyRec = null; throw new Error('مفتاح API غير صحيح أو ملغى'); }
    if (keyRec.expiresAt && keyRec.expiresAt < today_()) { status = 401; throw new Error('انتهت صلاحية مفتاح API في ' + keyRec.expiresAt + '؛ جدّده من صفحة إدارة API'); }
    var minuteAgo = new Date(Date.now() - 60000).toISOString();
    var recent = Db.all('ApiLog').filter(function (l) { return l.keyId === keyRec.id && String(l.at) >= minuteAgo; }).length;
    if (recent >= 60) { status = 429; throw new Error('تجاوزت حد الطلبات (60 طلباً في الدقيقة)؛ أعد المحاولة بعد دقيقة'); }
    if (!path || path === 'ping') { body = { ok: true, version: API_VERSION, key: keyRec.name, tables: splitList_(keyRec.tables), expiresAt: keyRec.expiresAt }; }
    else if (path === 'openapi.json') { body = openApiSpec_(); }
    else {
      var t = API_TABLES[path];
      if (!t) { status = 404; throw new Error('الجدول غير موجود: ' + path); }
      if (splitList_(keyRec.tables).indexOf(path) < 0) { status = 403; throw new Error('هذا المفتاح لا يملك صلاحية قراءة ' + path); }
      var q = req.query || {};
      var allowed = splitList_(keyRec.entityIds), all = allowed.indexOf('*') >= 0;
      var hiddenEnts = {}; Db.all('Entities').forEach(function (x) { if (isTrue_(x.hidden)) hiddenEnts[x.id] = 1; }); // الأقسام المخفية لا تُقرأ عبر الواجهة
      var since = q.since ? String(q.since) : '', inc = apiIncField_(path);
      if (since && !/^\d{4}-\d{2}-\d{2}/.test(since)) { status = 400; throw new Error('المعامل since يجب أن يكون تاريخاً بصيغة YYYY-MM-DD أو ISO'); }
      var top = Math.min(1000, Math.max(1, num_(q.$top || q.top, 500))), skip = Math.max(0, num_(q.$skip || q.skip, 0));
      var filters = {}; ['entityId', 'meetingId', 'decisionId', 'status', 'execStatus', 'approvalStatus', 'itemType'].forEach(function (f) { if (q[f] && t.fields.indexOf(f) >= 0) filters[f] = String(q[f]); });
      var list = Db.all(t.sheet).filter(function (r) {
        if (t.keep && !t.keep(r)) return false;
        if (t.entity) { var e = t.entity(r); if (!e || hiddenEnts[e] || (!all && allowed.indexOf(e) < 0)) return false; }
        if (since && inc && String(r[inc] || r.createdAt || '') < since) return false;
        return Object.keys(filters).every(function (f) { return String(r[f]) === filters[f]; });
      }).sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
      var page = list.slice(skip, skip + top).map(function (r) {
        var o = {}; t.fields.forEach(function (f) { var v = r[f]; o[f] = apiFieldType_(f) === 'number' ? (v === '' ? null : Number(v)) : apiFieldType_(f) === 'boolean' ? isTrue_(v) : (v === undefined ? '' : String(v)); }); return o;
      });
      rows = page.length;
      body = { '@odata.count': list.length, value: page };
      if (skip + top < list.length) {
        var qs = Object.keys(q).filter(function (k) { return ['$skip', 'skip', 'api_key'].indexOf(k) < 0; }).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(q[k]); });
        qs.push('$skip=' + (skip + top));
        body['@odata.nextLink'] = apiBaseUrl_() + '/' + path + '?' + qs.join('&');
      }
    }
  } catch (e) { if (status === 200) status = 500; err = String(e && e.message || e); body = { error: { code: status, message: err } }; }
  try {
    Db.insert('ApiLog', { id: uid_('L'), at: nowIso_(), keyId: keyRec ? keyRec.id : '', path: path.slice(0, 80), status: String(status), rows: String(rows), ms: String(Date.now() - t0), error: err.slice(0, 200) });
    if (keyRec) Db.update('ApiKeys', keyRec, { lastUsedAt: nowIso_(), uses: String(num_(keyRec.uses, 0) + 1) });
    var logs = Db.all('ApiLog');
    if (logs.length > 5000) { var sh = sheet_('ApiLog'), blank = SCHEMA.ApiLog.map(function () { return ''; }); logs.slice(0, logs.length - 5000).forEach(function (l) { sh.getRange(l._row, 1, 1, blank.length).setValues([blank]); }); delete MEMO_.ApiLog; }
  } catch (e) { }
  return { status: status, body: body };
}

/** ملف OpenAPI 3 مولَّد من تعريف الجداول الفعلي */
function openApiSpec_() {
  var paths = {}, schemas = {};
  var commonParams = [
    { name: '$top', in: 'query', schema: { type: 'integer', maximum: 1000, default: 500 }, description: 'عدد السجلات في الصفحة' },
    { name: '$skip', in: 'query', schema: { type: 'integer', default: 0 }, description: 'تجاوز عدد من السجلات (للصفحات)' },
    { name: 'since', in: 'query', schema: { type: 'string' }, description: 'التحديث التدريجي: السجلات المعدلة أو المضافة منذ هذا التاريخ' },
    { name: 'entityId', in: 'query', schema: { type: 'string' }, description: 'تصفية حسب الجهة' }
  ];
  Object.keys(API_TABLES).forEach(function (t) {
    var props = {};
    API_TABLES[t].fields.forEach(function (f) { var ty = apiFieldType_(f); props[f] = ty === 'date' ? { type: 'string', format: 'date' } : ty === 'date-time' ? { type: 'string', format: 'date-time' } : { type: ty }; });
    schemas[t] = { type: 'object', properties: props };
    paths['/' + t] = { get: { summary: 'قراءة ' + t, parameters: commonParams, security: [{ apiKeyQuery: [] }, { apiKeyHeader: [] }],
      responses: { '200': { description: 'نجاح', content: { 'application/json': { schema: { type: 'object', properties: { '@odata.count': { type: 'integer' }, '@odata.nextLink': { type: 'string' }, value: { type: 'array', items: { $ref: '#/components/schemas/' + t } } } } } } },
        '401': { description: 'مفتاح غير صحيح أو منتهٍ' }, '403': { description: 'خارج نطاق المفتاح' }, '429': { description: 'تجاوز حد الطلبات' } } } };
  });
  paths['/ping'] = { get: { summary: 'اختبار الاتصال', security: [{ apiKeyQuery: [] }, { apiKeyHeader: [] }], responses: { '200': { description: 'يعمل' } } } };
  return { openapi: '3.0.3', info: { title: 'نظام الاجتماعات والقرارات — واجهة القراءة', version: API_VERSION, description: 'قراءة فقط. لا توجد عمليات إضافة أو تعديل أو حذف.' },
    servers: [{ url: apiBaseUrl_() }], paths: paths,
    components: { schemas: schemas, securitySchemes: { apiKeyQuery: { type: 'apiKey', in: 'query', name: 'api_key' }, apiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' } } } };
}
API_.apiOpenApi = function (c) { requireApi_(c); return openApiSpec_(); };

/** اختبار الاتصال من لوحة المالك: يُنفَّذ الطلب داخلياً بالمفتاح المُدخل ولا يُخزَّن المفتاح */
API_.apiTest = function (c, p) {
  requireApi_(c);
  if (PLATFORM !== 'microsoft') throw new Error('واجهة API متاحة في نسخة Microsoft 365 فقط');
  var r = apiRequest_({ key: p.key, path: p.path || 'ping', query: { $top: '3' } });
  return { status: r.status, body: r.body };
};

/* ---------- تصدير واستيراد الإعدادات (نقل البرنامج إلى جمعية أخرى) ---------- */
var PORTABLE_SETTINGS = ['nearDueDays', 'longOpenDays', 'staleUpdateDays', 'backupKeep', 'feature.qibla', 'list.meetingTypes', 'list.meetingStatuses', 'list.discussionStatuses',
  'notify.email', 'notify.inApp', 'notify.newDecision', 'notify.assigned', 'notify.nearDue', 'notify.overdue', 'notify.progress', 'notify.completed', 'notify.request', 'notify.weekly', 'notify.prepReport', 'weekly.day', 'weekly.hour', 'brand.color', 'brand.accent', 'brand.bg', 'brand.font', 'brand.headingSize'];
API_.exportConfig = function (c) {
  requireOwner_(c);
  var s = settings_(), set = {};
  PORTABLE_SETTINGS.forEach(function (k) { if (s[k] !== undefined) set[k] = s[k]; });
  audit_('تصدير إعدادات النظام', 'Settings', '', '', '', null, null);
  return { kind: 'meetings-system-config', version: APP_VERSION, exportedAt: nowIso_(), settings: set,
    positions: lookupList_('Positions').map(function (x) { return { name: x.name, sort: x.sort, active: x.active }; }),
    departments: lookupList_('Departments').map(function (x) { return { name: x.name, sort: x.sort, active: x.active }; }),
    entities: Db.all('Entities').map(function (e) { return { name: e.name, type: e.type, sort: e.sort }; }),
    roles: Db.all('Roles').filter(function (r) { return !/^R_/.test(r.id); }).map(function (r) { return { name: r.name, perms: r.perms, defaultScope: r.defaultScope }; }),
    customFields: Db.all('CustomFields').map(function (f) { var o = clean_(f); delete o.id; return o; }) };
};
/** الاستيراد يضيف ما ليس موجوداً فقط ولا يحذف أو يغيّر بيانات قائمة (معاينة أولاً ثم تنفيذ) */
API_.importConfig = function (c, p) {
  requireOwner_(c);
  var cfg = p.config || {};
  if (cfg.kind !== 'meetings-system-config') throw new Error('الملف ليس ملف إعدادات لهذا النظام');
  var plan = { settings: [], positions: [], departments: [], entities: [], roles: [] };
  Object.keys(cfg.settings || {}).forEach(function (k) { if (PORTABLE_SETTINGS.indexOf(k) >= 0 && settings_()[k] !== String(cfg.settings[k])) plan.settings.push(k); });
  (cfg.positions || []).forEach(function (x) { if (x.name && !findLookupByName_('Positions', x.name)) plan.positions.push(x.name); });
  (cfg.departments || []).forEach(function (x) { if (x.name && !findLookupByName_('Departments', x.name)) plan.departments.push(x.name); });
  (cfg.entities || []).forEach(function (x) { if (x.name && ENTITY_TYPES.indexOf(x.type) >= 0 && !Db.first('Entities', function (e) { return normAr_(e.name) === normAr_(x.name); })) plan.entities.push(x.name); });
  (cfg.roles || []).forEach(function (x) { if (x.name && !Db.first('Roles', function (r) { return normAr_(r.name) === normAr_(x.name); })) plan.roles.push(x.name); });
  if (!p.apply) return { preview: plan };
  plan.settings.forEach(function (k) { setSetting_(k, String(cfg.settings[k])); });
  plan.positions.forEach(function (n) { ensureLookup_('Positions', n, c.email); });
  plan.departments.forEach(function (n) { ensureLookup_('Departments', n, c.email); });
  (cfg.entities || []).filter(function (x) { return plan.entities.indexOf(x.name) >= 0; }).forEach(function (x) {
    Db.insert('Entities', { id: uid_('E'), name: x.name, type: x.type, sort: String(x.sort || Db.all('Entities').length + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: c.email, version: '1', status: 'نشطة' });
  });
  (cfg.roles || []).filter(function (x) { return plan.roles.indexOf(x.name) >= 0; }).forEach(function (x) {
    var perms = splitList_(x.perms).filter(function (k) { return PERM_KEYS.indexOf(k) >= 0; }).join(',');
    Db.insert('Roles', { id: uid_('R'), name: x.name, perms: perms, defaultScope: x.defaultScope === 'assigned' ? 'assigned' : 'all' });
  });
  audit_('استيراد إعدادات النظام', 'Settings', '', '', '', null, plan);
  return { applied: plan };
};
