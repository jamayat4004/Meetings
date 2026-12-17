/**
 * نظام إدارة اجتماعات المجلس واللجان ومتابعة القرارات
 * Core.gs — المخطط، طبقة البيانات، الهوية والصلاحيات، سجل التدقيق، أدوات عامة
 *
 * مبدأ الأمان: التطبيق يُنشر بصلاحية "تنفيذ باسم: أنا (المالك)" وجدول البيانات
 * ومجلدات Drive غير مشاركة مع أحد. لا يصل المستخدم إلى أي بيانات إلا عبر الدالة
 * api() التي تتحقق من هويته وحالته وصلاحيته على الجهة المعنية في كل طلب.
 * الدوال التي تنتهي بـ _ لا يمكن استدعاؤها من المتصفح (قاعدة Apps Script).
 */

var APP_VERSION = '2.3.0';
/* المنصة: google (Apps Script) أو microsoft (Azure + SharePoint). تحددها طبقة التشغيل قبل تحميل هذا الملف */
var PLATFORM = (typeof PLATFORM_NAME !== 'undefined') ? PLATFORM_NAME : 'google';

/* ============================ المخطط ============================ */
var SCHEMA = {
  Settings: ['key', 'value'],
  Entities: ['id', 'name', 'type', 'sort', 'active', 'createdAt', 'createdBy', 'version', 'parentId', 'status', 'formedFrom', 'formedTo', 'chairPersonId', 'secretaryPersonId', 'hidden'],
  Users: ['email', 'name', 'status', 'globalRole', 'department', 'adminEntities', 'adminGrantable', 'createdAt', 'createdBy', 'updatedAt', 'version', 'personId', 'lastLoginAt', 'prefs',
    'adminCaps', 'substituteOf', 'adminExpiresAt', 'adminExpiredLogged', 'appointedBy'],
  Roles: ['id', 'name', 'perms', 'builtin', 'defaultScope', 'version', 'description', 'active', 'sort', 'scopeAdmin', 'createdBy', 'createdAt'],
  UserRoles: ['id', 'email', 'entityId', 'roleId', 'extraPerms', 'deniedPerms', 'scope', 'createdAt', 'createdBy', 'expiresAt',
    'note', 'ruleScope', 'ruleOwner', 'reason', 'updatedAt', 'updatedBy', 'expiredLogged'],
  RolePerms: ['id', 'roleId', 'entityId', 'perms', 'defaultScope', 'updatedAt', 'updatedBy', 'reason'],
  Members: ['id', 'entityId', 'name', 'email', 'position', 'active', 'personId', 'positionId', 'startDate', 'endDate', 'endReason'],
  Meetings: ['id', 'entityId', 'cycleNo', 'meetingNo', 'date', 'time', 'mode', 'location', 'onlineLink', 'chair', 'secretary',
    'agendaText', 'minutesLink', 'notes', 'status', 'deleted', 'deletedAt', 'deletedBy', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'version',
    'chairId', 'secretaryId', 'meetingType', 'endTime', 'statusReason', 'minutesStatus', 'minutesApprovedAt', 'minutesApprovedBy', 'minutesSummary', 'decisionSeq', 'agendaLink'],
  Attendees: ['id', 'meetingId', 'name', 'email', 'status', 'personId', 'note', 'position'],
  Agenda: ['id', 'meetingId', 'sort', 'title', 'decisionId', 'source', 'note', 'description', 'presenterId', 'discussion', 'discussionStatus'],
  Decisions: ['id', 'entityId', 'meetingId', 'cycleNo', 'meetingNo', 'decisionNo', 'itemType', 'text', 'approvalStatus', 'currentVersion',
    'execStatus', 'issueDate', 'startDate', 'targetDate', 'actualDate', 'progress', 'priority', 'department', 'owner', 'ownerEmails',
    'delayReason', 'nextAction', 'chairNotes', 'notes', 'link', 'followUp', 'needsDirection', 'supersededBy', 'custom', 'dedupKey',
    'importRaw', 'deleted', 'deletedAt', 'deletedBy', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'version', 'subject',
    'agendaItemId', 'ownerIds', 'departmentIds', 'seqNo'],
  DecisionVersions: ['id', 'decisionId', 'versionNo', 'text', 'status', 'reason', 'createdAt', 'createdBy', 'approvedAt', 'approvedBy'],
  DecisionMeetings: ['id', 'decisionId', 'meetingId', 'kind', 'discussion', 'outcome', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy'],
  DecisionRelations: ['id', 'decisionId', 'relatedId', 'relType', 'note', 'createdAt', 'createdBy'],
  Updates: ['id', 'decisionId', 'kind', 'fromValue', 'toValue', 'text', 'meetingId', 'at', 'by'],
  Subtasks: ['id', 'decisionId', 'title', 'assignee', 'assigneeEmail', 'dueDate', 'done', 'createdAt', 'createdBy'],
  Notes: ['id', 'objType', 'objId', 'text', 'internal', 'at', 'by', 'deleted'],
  Attachments: ['id', 'objType', 'objId', 'name', 'fileId', 'url', 'mime', 'size', 'internal', 'at', 'by', 'deleted', 'description'],
  Requests: ['id', 'decisionId', 'kind', 'payload', 'reason', 'status', 'requestedBy', 'requestedAt', 'decidedBy', 'decidedAt', 'decisionNote'],
  Notifications: ['id', 'email', 'title', 'body', 'link', 'read', 'at'],
  PrepReports: ['id', 'meetingId', 'generatedAt', 'generatedBy', 'trigger', 'data'],
  CustomFields: ['key', 'label', 'type', 'options', 'required', 'active', 'sort'],
  Audit: ['id', 'at', 'user', 'action', 'objType', 'objId', 'entityId', 'decisionNo', 'before', 'after', 'prevHash', 'hash'],
  Persons: ['id', 'name', 'mobile', 'email', 'positionId', 'departmentId', 'status', 'notes', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'version'],
  Positions: ['id', 'name', 'sort', 'active', 'createdAt', 'createdBy', 'version'],
  Departments: ['id', 'name', 'sort', 'active', 'createdAt', 'createdBy', 'version'],
  NotifyLog: ['id', 'at', 'channel', 'to', 'subject', 'html', 'status', 'attempts', 'error', 'sentAt', 'dedupKey'],
  ApiKeys: ['id', 'name', 'description', 'hash', 'prefix', 'entityIds', 'tables', 'createdAt', 'createdBy', 'expiresAt', 'revoked', 'revokedAt', 'lastUsedAt', 'uses'],
  ApiLog: ['id', 'at', 'keyId', 'path', 'status', 'rows', 'ms', 'error'],
  Shares: ['id', 'attachmentId', 'objType', 'objId', 'entityId', 'email', 'role', 'expiresAt', 'permissionId', 'status', 'error', 'createdAt', 'createdBy', 'revokedAt', 'revokedBy'],
  // وحدة التصويت (الإصدار 2.3)
  Votes: ['id', 'seq', 'entityId', 'decisionId', 'title', 'text', 'status', 'startAt', 'endAt', 'createdAt', 'createdBy', 'openedAt', 'openedBy',
    'closedAt', 'closedBy', 'resultJson', 'resultHash', 'remindedAt', 'completedNotified', 'version', 'updatedAt', 'updatedBy'],
  VoteTargets: ['id', 'voteId', 'email', 'name', 'personId', 'addedAt'],
  Ballots: ['id', 'voteId', 'email', 'name', 'choice', 'at', 'voided', 'voidedAt', 'updatedAt'],
  BallotCorrections: ['id', 'ballotId', 'voteId', 'email', 'fromChoice', 'toChoice', 'reason', 'by', 'at', 'kind']
};
/** رقم إصدار مخطط البيانات: عند ارتفاعه تُرقّى قاعدة البيانات تلقائياً بعد نسخة احتياطية */
var SCHEMA_VERSION = '10';

/* القيم المعتمدة */
var EXEC_STATUSES = ['لم يبدأ', 'قيد التنفيذ', 'متوقف', 'مكتمل', 'متأخر', 'ملغى', 'مؤجل بقرار من المجلس'];
var CLOSED_STATUSES = ['مكتمل', 'ملغى'];
var PRIORITIES = ['عاجل', 'مرتفع', 'متوسط', 'منخفض'];
var ITEM_TYPES = ['قرار', 'توصية', 'تكليف', 'توجيه', 'موضوع للمناقشة'];
var MEETING_MODES = ['حضوري', 'عن بُعد', 'مختلط'];
/** قوائم قابلة للتخصيص من الإعدادات؛ الحالات الأساسية لا تُحذف لأن البرنامج يعتمد عليها */
var CORE_MEETING_STATUSES = ['مجدول', 'منعقد', 'مؤجل', 'ملغى'];
var DEFAULT_LISTS = {
  'list.meetingTypes': ['اجتماع عادي', 'اجتماع استثنائي', 'اجتماع طارئ'],
  'list.meetingStatuses': ['مجدول', 'قيد التحضير', 'منعقد', 'مكتمل', 'مؤجل', 'ملغى'],
  'list.discussionStatuses': ['لم يُناقش', 'نوقش', 'أُجّل', 'سُحب']
};
function list_(key) {
  var v = settings_()[key];
  try { var a = JSON.parse(v); if (Array.isArray(a) && a.length) return a.map(String); } catch (e) { }
  return DEFAULT_LISTS[key].slice();
}
var ATTENDANCE = ['مدعو', 'حاضر', 'معتذر', 'غائب'];
var REL_TYPES = ['استكمال', 'تعديل', 'إلغاء', 'إحلال'];
var APPROVAL = { DRAFT: 'مسودة', PENDING: 'بانتظار الاعتماد', APPROVED: 'معتمد' };
var ENTITY_TYPES = ['جمعية عمومية', 'مجلس إدارة', 'لجنة'];
var ENTITY_STATUSES = ['نشطة', 'متوقفة', 'منتهية'];

/* العمليات الست عشرة القابلة للتخصيص لكل جهة (+ الملاحظات الداخلية) */
var PERMS = [
  ['meeting.view', 'عرض الاجتماعات'],
  ['meeting.add', 'إضافة اجتماع'],
  ['meeting.edit', 'تعديل اجتماع'],
  ['meeting.delete', 'حذف اجتماع'],
  ['decision.view', 'عرض القرارات'],
  ['decision.add', 'إضافة قرار'],
  ['decision.edit', 'تعديل قرار'],
  ['decision.delete_request', 'طلب حذف قرار'],
  ['decision.approve', 'اعتماد قرار'],
  ['decision.progress', 'تحديث حالة التنفيذ'],
  ['note.add', 'إضافة ملاحظات'],
  ['attachment.add', 'إضافة مرفقات'],
  ['decision.close_approve', 'اعتماد إغلاق القرار'],
  ['report.view', 'عرض التقارير'],
  ['data.export', 'تصدير البيانات'],
  ['members.manage', 'إدارة أعضاء اللجنة'],
  ['note.internal', 'الاطلاع على الملاحظات الداخلية'],
  ['history.edit', 'تعديل البيانات التاريخية (بسبب موثق)'],
  ['share.external', 'مشاركة الملفات مع أعضاء من خارج الجمعية'],
  ['vote.create', 'إنشاء تصويت وتحديد المستهدفين'],
  ['vote.control', 'فتح التصويت وإغلاقه وإرسال التذكيرات'],
  ['vote.results', 'الاطلاع على لوحة التصويت والنتائج بالأسماء'],
  ['vote.export', 'تصدير نتائج التصويت وطباعتها'],
  ['vote.wording', 'تعديل صياغة القرار قبل فتح التصويت'],
  ['vote.correct', 'تصحيح صوت أو إلغاؤه (بسبب موثق)']
];
var VOTE_PERMS = ['vote.create', 'vote.control', 'vote.results', 'vote.export', 'vote.wording', 'vote.correct'];
var PERM_KEYS = PERMS.map(function (p) { return p[0]; });

/** مجموعات الصلاحيات كما تُعرض في دليل الأدوار؛ كل صلاحية مرتبطة بإجراء فعلي في البرنامج */
var PERM_GROUPS = [
  ['meetings', 'إدارة الاجتماعات وجدول الأعمال', ['meeting.view', 'meeting.add', 'meeting.edit', 'meeting.delete']],
  ['decisions', 'إدارة القرارات', ['decision.view', 'decision.add', 'decision.edit', 'decision.delete_request']],
  ['approve', 'اعتماد القرارات وإغلاقها', ['decision.approve', 'decision.close_approve']],
  ['progress', 'متابعة تنفيذ القرارات', ['decision.progress']],
  ['files', 'المرفقات والمشاركة', ['attachment.add', 'share.external']],
  ['notes', 'عرض البيانات والملاحظات', ['note.add', 'note.internal']],
  ['reports', 'التقارير وتصدير البيانات', ['report.view', 'data.export']],
  ['members', 'أعضاء الجهة', ['members.manage']],
  ['history', 'البيانات التاريخية', ['history.edit']],
  ['voting', 'التصويت الإلكتروني', ['vote.create', 'vote.control', 'vote.results', 'vote.export', 'vote.wording', 'vote.correct']]
];
/** صلاحيات مدير النظام المفوض الإدارية (يحددها المالك لكل مدير) */
var ADMIN_CAPS = [
  ['users', 'إضافة المستخدمين وتعديل بياناتهم وإيقافهم'],
  ['grant', 'منح الأدوار للمستخدمين'],
  ['roles.edit', 'تخصيص صلاحيات الأدوار في جهاته'],
  ['roles.create', 'إنشاء أدوار جديدة لنطاقه'],
  ['audit', 'الاطلاع على سجل التغييرات في نطاقه'],
  ['substitute', 'إنشاء مدير بديل واحد']
];
var ADMIN_CAP_KEYS = ADMIN_CAPS.map(function (x) { return x[0]; });
var ROLE_NONE = '__none';
/** الأسماء والأوصاف المعتمدة للأدوار الأساسية (الصلاحيات نفسها لا تتغير) */
var ROLE_INFO = {
  R_ADMIN: { name: 'مدير الجهة', desc: 'جميع صلاحيات أعمال الجهة: الاجتماعات والقرارات والمرفقات والتقارير. لا يشمل إدارة المستخدمين.', sort: '1' },
  R_SECRETARY: { name: 'أمين المجلس / مقرر اللجنة', desc: 'إدارة الاجتماعات وجدول الأعمال والقرارات ورفع المرفقات والتقارير.', sort: '2' },
  R_CHAIR: { name: 'رئيس المجلس / المعتمد', desc: 'الاطلاع واعتماد القرارات وإغلاقها والتقارير.', sort: '3' },
  R_MEMBER: { name: 'عضو المجلس / اللجنة', desc: 'الاطلاع على البيانات وإضافة الملاحظات.', sort: '4' },
  R_IMPLEMENTER: { name: 'مسؤول التنفيذ', desc: 'متابعة القرارات المسندة إليه وتحديث حالة تنفيذها.', sort: '5' },
  R_VIEWER: { name: 'عرض فقط', desc: 'الاطلاع دون إضافة أو تعديل أو حذف.', sort: '6' },
  R_VOTE_OFFICER: { name: 'مسؤول متابعة التصويت', desc: 'إنشاء التصويت وتحديد المستهدفين وفتحه وإغلاقه والتذكير ومتابعة النتائج وتصديرها.', sort: '7' },
  R_VOTER: { name: 'مخوّل بالتصويت', desc: 'التصويت على القرارات المستهدف بها والاطلاع على نتائجها فقط.', sort: '8' }
}; // استثناء «بلا صلاحية» لجهة ضمن قاعدة «جميع الجهات»

var BUILTIN_ROLES = [
  { id: 'R_ADMIN', name: 'مدير الجهة (صلاحية كاملة)', perms: PERM_KEYS.filter(function (k) { return VOTE_PERMS.indexOf(k) < 0; }).join(','), defaultScope: 'all' },
  { id: 'R_SECRETARY', name: 'أمين المجلس / سكرتير اللجنة', perms: 'meeting.view,meeting.add,meeting.edit,decision.view,decision.add,decision.edit,decision.delete_request,decision.progress,note.add,attachment.add,report.view,data.export', defaultScope: 'all' },
  { id: 'R_CHAIR', name: 'رئيس / معتمد', perms: 'meeting.view,decision.view,decision.approve,decision.close_approve,note.add,note.internal,report.view,data.export', defaultScope: 'all' },
  { id: 'R_MEMBER', name: 'عضو المجلس أو اللجنة', perms: 'meeting.view,decision.view,note.add,report.view', defaultScope: 'all' },
  { id: 'R_IMPLEMENTER', name: 'مسؤول عن التنفيذ', perms: 'decision.view,decision.progress,note.add,attachment.add', defaultScope: 'assigned' },
  { id: 'R_VIEWER', name: 'عرض فقط', perms: 'meeting.view,decision.view,report.view', defaultScope: 'all' },
  // توزيع صلاحيات التصويت المعتمد (16 ديسمبر 2026)
  { id: 'R_VOTE_OFFICER', name: 'مسؤول متابعة التصويت', perms: 'meeting.view,decision.view,vote.create,vote.control,vote.results,vote.export', defaultScope: 'all' },
  { id: 'R_VOTER', name: 'مخوّل بالتصويت', perms: '', defaultScope: 'all' }
];
var VOTE_ROLE_ADDS = { R_CHAIR: ['vote.control', 'vote.results', 'vote.export', 'vote.wording'], R_MEMBER: ['vote.results'] };

var DEFAULT_SETTINGS = {
  'auth.otp': 'TRUE', 'auth.sessionHours': '12',
  orgName: 'الجهة',
  nearDueDays: '7',
  longOpenDays: '180',
  staleUpdateDays: '60',
  'notify.email': 'TRUE',
  'notify.inApp': 'TRUE',
  'notify.newDecision': 'TRUE',
  'notify.assigned': 'TRUE',
  'notify.nearDue': 'TRUE',
  'notify.overdue': 'TRUE',
  'notify.progress': 'TRUE',
  'notify.completed': 'TRUE',
  'notify.request': 'TRUE',
  'notify.weekly': 'TRUE',
  'weekly.day': '5',
  'history.graceDays': '7',
  'weekly.hour': '9',
  'notify.prepReport': 'TRUE',
  'notify.vote': 'TRUE', 'vote.allowSelfChange': 'FALSE', 'vote.reminderHours': '24',
  backupKeep: '30',
  backupFolderId: '',
  filesFolderId: '',
  originalsFolderId: '',
  'brand.color': '#1f3a5f',
  'feature.qibla': 'TRUE',
  'brand.logo': '',
  OWNER_EMAIL: '',
  webAppUrl: ''
};

/* ============================ طبقة البيانات ============================ */
var MEMO_ = {};
var SS_ = null;

function ss_() {
  if (SS_) return SS_;
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  SS_ = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!SS_) throw new Error('لم يتم ربط جدول البيانات. شغّل الدالة setup من محرر Apps Script.');
  return SS_;
}

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error('ورقة البيانات غير موجودة: ' + name + ' — شغّل setup');
  return sh;
}

function cellToStr_(v) {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  }
  return String(v);
}

function table_(name) {
  if (MEMO_[name]) return MEMO_[name];
  var cols = SCHEMA[name];
  var sh = sheet_(name);
  var last = sh.getLastRow();
  var rows = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      var o = { _row: i + 2 };
      var empty = true;
      for (var c = 0; c < cols.length; c++) {
        o[cols[c]] = cellToStr_(vals[i][c]);
        if (o[cols[c]] !== '') empty = false;
      }
      if (!empty) rows.push(o);
    }
  }
  MEMO_[name] = { name: name, cols: cols, rows: rows };
  return MEMO_[name];
}

function clearMemo_() { MEMO_ = {}; }

var Db = {
  all: function (name) { return table_(name).rows; },
  find: function (name, pred) { return table_(name).rows.filter(pred); },
  first: function (name, pred) {
    var r = table_(name).rows;
    for (var i = 0; i < r.length; i++) if (pred(r[i])) return r[i];
    return null;
  },
  get: function (name, id, key) {
    key = key || 'id';
    return Db.first(name, function (r) { return r[key] === id; });
  },
  toRow_: function (cols, o) {
    return cols.map(function (c) {
      var v = o[c];
      if (v === null || v === undefined) return '';
      if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
      if (typeof v === 'object') return JSON.stringify(v);
      var s = String(v);
      return s.length > 45000 ? s.slice(0, 45000) + '…' : s;
    });
  },
  touch_: function (name) { if (name === 'Meetings' || name === 'Entities' || name === 'DecisionMeetings' || name === 'Attachments') delete MEMO_.__maps; },
  insert: function (name, obj) {
    Db.touch_(name);
    var t = table_(name);
    var sh = sheet_(name);
    var row = Db.toRow_(t.cols, obj);
    var r = sh.getLastRow() + 1;
    sh.getRange(r, 1, 1, t.cols.length).setValues([row]);
    var o = { _row: r };
    t.cols.forEach(function (c, i) { o[c] = row[i]; });
    t.rows.push(o);
    return o;
  },
  insertMany: function (name, objs) {
    if (!objs.length) return [];
    Db.touch_(name);
    var t = table_(name);
    var sh = sheet_(name);
    var rows = objs.map(function (o) { return Db.toRow_(t.cols, o); });
    var r = sh.getLastRow() + 1;
    sh.getRange(r, 1, rows.length, t.cols.length).setValues(rows);
    return rows.map(function (row, k) {
      var o = { _row: r + k };
      t.cols.forEach(function (c, i) { o[c] = row[i]; });
      t.rows.push(o);
      return o;
    });
  },
  /** تحديث سجل مع فحص رقم الإصدار لمنع الكتابة فوق تعديل مستخدم آخر */
  INTERNAL_: { 'Meetings.decisionSeq': 1, 'Users.prefs': 1, 'Users.lastLoginAt': 1 },
  update: function (name, rec, patch, expectedVersion) {
    Db.touch_(name);
    var t = table_(name);
    if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== '' &&
      t.cols.indexOf('version') >= 0 && String(rec.version || '1') !== String(expectedVersion)) {
      throw new Error('CONFLICT: تم تعديل هذا السجل من مستخدم آخر بعد فتحك له. أعد تحميل الصفحة ثم أعد المحاولة.');
    }
    var merged = {};
    t.cols.forEach(function (c) { merged[c] = rec[c]; });
    Object.keys(patch).forEach(function (k) { if (t.cols.indexOf(k) >= 0) merged[k] = patch[k]; });
    // عداد داخلي (مثل تسلسل أرقام القرارات) لا يُعد تعديلاً من المستخدم ولا يغيّر رقم إصدار السجل
    var internalOnly = Object.keys(patch).every(function (k) { return Db.INTERNAL_[name + '.' + k]; });
    if (t.cols.indexOf('version') >= 0 && !internalOnly) merged.version = String((parseInt(rec.version, 10) || 1) + 1);
    var row = Db.toRow_(t.cols, merged);
    sheet_(name).getRange(rec._row, 1, 1, t.cols.length).setValues([row]);
    t.cols.forEach(function (c, i) { rec[c] = row[i]; });
    return rec;
  },
  /** حذف نهائي فعلي للصف (لمالك النظام فقط عبر سلة المحذوفات) */
  hardDelete: function (name, rec) {
    sheet_(name).deleteRow(rec._row);
    delete MEMO_[name];
  }
};

/* ============================ أدوات عامة ============================ */
function tz_() { return Session.getScriptTimeZone() || 'Asia/Riyadh'; }
function nowIso_() { return Utilities.formatDate(new Date(), tz_(), "yyyy-MM-dd'T'HH:mm:ss"); }
function today_() { return Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd'); }
function uid_(p) { return (p || '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12); }
function isTrue_(v) { return v === true || String(v).toUpperCase() === 'TRUE' || v === '1' || v === 'نعم'; }
function num_(v, d) { var n = parseFloat(v); return isNaN(n) ? (d === undefined ? 0 : d) : n; }
function lc_(s) { return String(s || '').trim().toLowerCase(); }
function splitList_(s) { return String(s || '').split(/[,;،\n]/).map(function (x) { return x.trim(); }).filter(String); }
function daysBetween_(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000); }
function isDateStr_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
function addDays_(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
function clean_(o) { var r = {}; Object.keys(o).forEach(function (k) { if (k !== '_row') r[k] = o[k]; }); return r; }

/** توحيد النص العربي للمقارنة والبحث ومنع التكرار */
function normAr_(s) {
  return String(s || '')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[یې]/g, 'ي').replace(/ک/g, 'ك').replace(/[ھۀہ]/g, 'ه')
    .replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
    .replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); })
    .replace(/[^؀-ۿa-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
function similarity_(a, b) {
  var A = normAr_(a).split(' ').filter(function (w) { return w.length > 1; });
  var B = normAr_(b).split(' ').filter(function (w) { return w.length > 1; });
  if (!A.length || !B.length) return 0;
  var sa = {}, sb = {}, inter = 0, uni = 0;
  A.forEach(function (w) { sa[w] = 1; }); B.forEach(function (w) { sb[w] = 1; });
  Object.keys(sa).forEach(function (w) { if (sb[w]) inter++; });
  uni = Object.keys(sa).length + Object.keys(sb).length - inter;
  return uni ? inter / uni : 0;
}

/* ============================ الإعدادات ============================ */
function settings_() {
  if (MEMO_.__settings) return MEMO_.__settings;
  var s = {};
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { s[k] = DEFAULT_SETTINGS[k]; });
  Db.all('Settings').forEach(function (r) { s[r.key] = r.value; });
  MEMO_.__settings = s;
  return s;
}
function setSetting_(key, value) {
  var r = Db.get('Settings', key, 'key');
  if (r) Db.update('Settings', r, { value: String(value) });
  else Db.insert('Settings', { key: key, value: String(value) });
  delete MEMO_.__settings;
}

/* ============================ الهوية والصلاحيات ============================ */
function activeEmail_() {
  var e = '';
  // بعد «تسجيل الخروج» في نسخة Google يتجاهل البرنامج حساب Google المفتوح في المتصفح ويطلب الدخول بالرمز
  var codeOnly = PLATFORM === 'google' && REQ_CODE_ONLY_ && typeof otpEnabled_ === 'function' && otpEnabled_();
  if (!codeOnly) { try { e = Session.getActiveUser().getEmail(); } catch (x) { e = ''; } }
  // دون هوية Google (حساب Gmail شخصي): الهوية من جلسة الدخول برمز البريد
  if (!e && PLATFORM === 'google' && typeof sessionEmail_ === 'function') { e = sessionEmail_(); if (e) MEMO_.__viaCode = true; }
  return lc_(e);
}

/**
 * يبني سياق المستخدم الحالي: صلاحياته لكل جهة على حدة.
 * لا توجد صلاحية موروثة بين الجهات؛ كل جهة لها سجل مستقل في UserRoles.
 */
function ctx_() {
  if (MEMO_.__ctx) return MEMO_.__ctx;
  var email = activeEmail_();
  if (!email) throw new Error('AUTH: تعذر التعرف على حسابك. سجّل الدخول بحساب الجهة المؤسسي.');
  var u = Db.get('Users', email, 'email') || Db.first('Users', function (r) { return lc_(r.email) === email; });
  if (!u) throw new Error('AUTH: حسابك (' + email + ') غير مسجل في النظام. تواصل مع مالك النظام.');
  if (u.status !== 'نشط') throw new Error('AUTH: حسابك موقوف. تواصل مع مالك النظام.');
  var owner = lc_(settings_().OWNER_EMAIL) === email || u.globalRole === 'owner';
  var roles = {};
  Db.all('Roles').forEach(function (r) { roles[r.id] = r; });
  var ent = {}; // entityId -> {perms:{}, scope:'all'|'assigned'}
  if (!owner) {
      ent = effectiveEntityPerms_(email, roles);
  }
  var hidden = {}; // الأقسام التي أخفاها المالك: لا تظهر بياناتها لأي مستخدم حتى يعيد إظهارها
  Db.all('Entities').forEach(function (e) { if (isTrue_(e.hidden)) hidden[e.id] = true; });
  var admin = !owner && u.globalRole === 'admin' ? adminProfile_(u) : null;
  var c = {
    email: email, name: u.name || email, user: u, hidden: hidden,
    isOwner: owner,
    isAdmin: owner || !!admin, admin: admin,
    globalRole: owner ? 'owner' : (u.globalRole || 'user'),
    ent: ent
  };
  MEMO_.__ctx = c;
  return c;
}

/**
 * الصلاحيات الفعلية لمستخدم في كل جهة:
 * - سطر الجهة الصريح يتقدم على قاعدة «جميع الجهات» (وهو استثناء الجهة، ومنه «بلا صلاحية»)
 * - صلاحيات الدور = تخصيص الدور لتلك الجهة إن وجد، وإلا الدور الأساسي
 * - الصلاحية المنتهية لا تمنح شيئاً ولا تُعد استثناءً
 */
function effectiveEntityPerms_(email, roles) {
  var today = today_(), ent = {};
  if (!roles) { roles = {}; Db.all('Roles').forEach(function (r) { roles[r.id] = r; }); }
  var ov = {}; Db.all('RolePerms').forEach(function (x) { if (x.roleId) ov[x.roleId + '|' + x.entityId] = x; });
  var rows = Db.find('UserRoles', function (r) { return r.id && lc_(r.email) === email && !(r.expiresAt && String(r.expiresAt) < today); });
  var explicit = {}; rows.forEach(function (r) { if (r.entityId !== '*') explicit[r.entityId] = true; });
  var apply = function (ur, eid) {
    var role = roles[ur.roleId]; if (!role) return; // «بلا صلاحية» أو دور محذوف
    var o = ov[ur.roleId + '|' + eid];
    var e = ent[eid] || (ent[eid] = { perms: {}, scope: 'assigned' });
    var denied = splitList_(ur.deniedPerms);
    splitList_(o ? o.perms : role.perms).concat(splitList_(ur.extraPerms)).forEach(function (p) { if (PERM_KEYS.indexOf(p) >= 0 && denied.indexOf(p) < 0) e.perms[p] = true; });
    var sc = ur.scope || (o && o.defaultScope) || role.defaultScope || 'all';
    if (sc === 'all') e.scope = 'all'; // أوسع نطاق بين أدوار المستخدم في الجهة نفسها فقط
  };
  var ents = null;
  rows.forEach(function (ur) {
    if (ur.entityId !== '*') { apply(ur, ur.entityId); return; }
    ents = ents || Db.all('Entities');
    var sc = splitList_(ur.ruleScope || '*');
    ents.forEach(function (e) { if (!explicit[e.id] && (sc.indexOf('*') >= 0 || sc.indexOf(e.id) >= 0)) apply(ur, e.id); });
  });
  return ent;
}
/** ملف مدير النظام المفوض: نطاقه وسقف صلاحياته وصلاحياته الإدارية؛ البديل يأخذ ملف مديره الأصلي */
function adminProfile_(u) {
  var today = today_();
  if (u.adminExpiresAt && String(u.adminExpiresAt) < today) return null;
  var src = u, orig = '';
  if (u.substituteOf) {
    orig = lc_(u.substituteOf);
    src = Db.get('Users', orig, 'email') || Db.first('Users', function (r) { return lc_(r.email) === orig; });
    // البديل يستمر إذا أُوقف الأصلي، ويتوقف إذا أُلغي تفويض الأصلي أو انتهى
    if (!src || src.globalRole !== 'admin' || src.substituteOf || (src.adminExpiresAt && String(src.adminExpiresAt) < today)) return null;
  }
  var caps = splitList_(src.adminCaps).filter(function (x) { return ADMIN_CAP_KEYS.indexOf(x) >= 0; });
  if (orig) caps = caps.filter(function (x) { return x !== 'substitute'; });
  return { entities: splitList_(src.adminEntities), grantable: splitList_(src.adminGrantable), caps: caps, original: orig, team: orig || lc_(u.email) };
}
function hasCap_(c, cap) { return c.isOwner || !!(c.admin && c.admin.caps.indexOf(cap) >= 0); }
function requireCap_(c, cap) {
  if (hasCap_(c, cap)) return;
  var lbl = (ADMIN_CAPS.filter(function (x) { return x[0] === cap; })[0] || [cap, cap])[1];
  throw new Error('DENIED: لا تملك صلاحية «' + lbl + '». يحددها مالك النظام.');
}

function can_(c, entityId, perm) {
  if (c.hidden && c.hidden[entityId]) return false;
  if (c.isOwner) return true;
  var e = c.ent[entityId];
  return !!(e && e.perms[perm]);
}
function scope_(c, entityId) {
  if (c.hidden && c.hidden[entityId]) return 'none';
  if (c.isOwner) return 'all';
  var e = c.ent[entityId];
  return e ? e.scope : 'none';
}
function require_(c, entityId, perm) {
  if (!can_(c, entityId, perm)) {
    var label = (PERMS.filter(function (p) { return p[0] === perm; })[0] || [perm, perm])[1];
    throw new Error('DENIED: لا تملك صلاحية "' + label + '" على هذه الجهة.');
  }
}
function requireOwner_(c) { if (!c.isOwner) throw new Error('DENIED: هذه العملية لمالك النظام فقط.'); }
function visibleEntityIds_(c, perm) {
  return Db.all('Entities').filter(function (e) { return can_(c, e.id, perm || 'decision.view') || (!perm && can_(c, e.id, 'meeting.view')); })
    .map(function (e) { return e.id; });
}

/** هل القرار مسند لهذا المستخدم (مسؤول رئيسي أو مسؤول مهمة فرعية) */
function isAssigned_(c, d) {
  if (splitList_(d.ownerEmails).map(lc_).indexOf(c.email) >= 0) return true;
  return !!Db.first('Subtasks', function (s) { return s.decisionId === d.id && lc_(s.assigneeEmail) === c.email; });
}
function canSeeDecision_(c, d) {
  if (!d || isTrue_(d.deleted) && !c.isOwner) return false;
  if (!can_(c, d.entityId, 'decision.view')) return false;
  if (scope_(c, d.entityId) === 'assigned') return isAssigned_(c, d);
  return true;
}
function requireDecision_(c, id) {
  var d = Db.get('Decisions', id);
  if (!d || isTrue_(d.deleted)) throw new Error('NOTFOUND: القرار غير موجود.');
  if (!canSeeDecision_(c, d)) throw new Error('DENIED: لا تملك صلاحية الاطلاع على هذا القرار.');
  return d;
}
function canSeeMeeting_(c, m) {
  if (!m || isTrue_(m.deleted)) return false;
  if (!can_(c, m.entityId, 'meeting.view') && !can_(c, m.entityId, 'decision.view')) return false;
  if (scope_(c, m.entityId) === 'assigned') {
    return !!Db.first('Decisions', function (d) { return d.meetingId === m.id && !isTrue_(d.deleted) && isAssigned_(c, d); });
  }
  return can_(c, m.entityId, 'meeting.view');
}
function requireMeeting_(c, id) {
  var m = Db.get('Meetings', id);
  if (!m || isTrue_(m.deleted)) throw new Error('NOTFOUND: الاجتماع غير موجود.');
  if (!canSeeMeeting_(c, m)) throw new Error('DENIED: لا تملك صلاحية الاطلاع على هذا الاجتماع.');
  return m;
}

/* ============================ سجل التدقيق ============================ */
function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
var AUDIT_HASH_FIELDS = ['id', 'at', 'user', 'action', 'objType', 'objId', 'entityId', 'decisionNo', 'before', 'after'];
/** سلسلة تجزئة: كل سجل يحمل تجزئة السجل السابق؛ أي تعديل أو حذف لاحق يكسر السلسلة ويظهر في «فحص سلامة السجل» */
function auditHash_(row, prev) { return sha256Hex_(prev + '|' + AUDIT_HASH_FIELDS.map(function (k) { return String(row[k] === undefined ? '' : row[k]); }).join('|')); }
function audit_(action, objType, objId, entityId, decisionNo, before, after) {
  var c = MEMO_.__ctx;
  var row = {
    id: uid_('A'), at: nowIso_(), user: MEMO_.__auditUser || (c ? c.email : (activeEmail_() || 'system')),
    action: action, objType: objType || '', objId: objId || '', entityId: entityId || '', decisionNo: decisionNo || '',
    before: before ? JSON.stringify(Array.isArray(before) ? before : clean_(before)) : '',
    after: after ? JSON.stringify(Array.isArray(after) ? after : clean_(after)) : ''
  };
  var chain = SCHEMA.Audit.indexOf('hash') >= 0 && settings_().schemaVersion === SCHEMA_VERSION;
  if (chain) {
    var prev = settings_()['audit.lastHash'] || 'GENESIS';
    row.prevHash = prev; row.hash = auditHash_(row, prev);
    setSetting_('audit.lastHash', row.hash);
  }
  Db.insert('Audit', row);
}
function diff_(before, after) {
  var b = {}, a = {};
  Object.keys(after).forEach(function (k) {
    if (k === '_row' || k === 'version' || k === 'updatedAt' || k === 'updatedBy') return;
    if (String(before[k] === undefined ? '' : before[k]) !== String(after[k] === undefined ? '' : after[k])) { b[k] = before[k]; a[k] = after[k]; }
  });
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

/* ============================ التهيئة ============================ */
/**
 * شغّل هذه الدالة مرة واحدة من محرر Apps Script (بحساب مالك النظام).
 * تنشئ أوراق البيانات والإعدادات والجهات الافتراضية والأدوار والمشغلات الزمنية والمجلدات.
 */
function setup() {
  var eff = lc_(Session.getEffectiveUser().getEmail());
  var act = activeEmail_();
  if (act && eff && act !== eff) throw new Error('setup يُشغَّل من المحرر بحساب المالك فقط.');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss) PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  SS_ = null; clearMemo_();
  ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = ss.getSheetByName(name);
    var cols = SCHEMA[name];
    if (!sh) {
      sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1, cols.length).setValues([cols]);
      sh.setFrozenRows(1);
      if (sh.setRightToLeft) sh.setRightToLeft(true);
    } else {
      // ترقية آمنة: إضافة أعمدة جديدة في النهاية دون المساس بالبيانات الموجودة
      var lastCol = Math.max(sh.getLastColumn(), 1);
      var existing = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
      for (var i = 0; i < cols.length; i++) {
        if (existing[i] !== cols[i]) {
          if (existing.indexOf(cols[i]) >= 0) throw new Error('ترتيب أعمدة الورقة ' + name + ' لا يطابق المخطط؛ لا تعدّل ترتيب الأعمدة يدوياً.');
          if (existing[i] && existing[i] !== '') throw new Error('عمود غير متوقع في ' + name + ': ' + existing[i]);
          sh.getRange(1, i + 1).setValues([[cols[i]]]);
        }
      }
    }
    // جميع الخلايا نصية لمنع تحويل التواريخ والأرقام تلقائياً
    sh.getRange(1, 1, Math.max(sh.getMaxRows ? sh.getMaxRows() : 1000, 2), cols.length).setNumberFormat('@');
  });
  clearMemo_();
  var s = settings_();
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
    if (!Db.get('Settings', k, 'key')) Db.insert('Settings', { key: k, value: DEFAULT_SETTINGS[k] });
  });
  if (!settings_().OWNER_EMAIL) setSetting_('OWNER_EMAIL', eff);
  var owner = lc_(settings_().OWNER_EMAIL);
  if (!Db.get('Users', owner, 'email')) {
    Db.insert('Users', { email: owner, name: 'مالك النظام', status: 'نشط', globalRole: 'owner', createdAt: nowIso_(), createdBy: 'setup', version: '1' });
  }
  BUILTIN_ROLES.forEach(function (r) {
    if (!Db.get('Roles', r.id)) Db.insert('Roles', { id: r.id, name: ROLE_INFO[r.id].name, perms: r.perms, builtin: 'TRUE', defaultScope: r.defaultScope, version: '1', description: ROLE_INFO[r.id].desc, active: 'TRUE', sort: ROLE_INFO[r.id].sort });
  });
  if (!Db.all('Entities').length) {
    [['الجمعية العمومية', 'جمعية عمومية'], ['مجلس الإدارة', 'مجلس إدارة'], ['اللجنة التنفيذية', 'لجنة'],
     ['لجنة التدقيق والمراجعة', 'لجنة'], ['لجنة الاستثمار', 'لجنة'], ['لجنة البرامج', 'لجنة']].forEach(function (e, i) {
      Db.insert('Entities', { id: uid_('E'), name: e[0], type: e[1], sort: String(i + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: 'setup', version: '1' });
    });
  }
  ensureFolders_();
  installTriggers_();
  // قاعدة بيانات جديدة فارغة: لا حاجة لنسخة احتياطية قبل الترقية؛ وإلا تُنشأ النسخة أولاً
  upgradeSchema_(!Db.all('Meetings').length && !Db.all('Decisions').length && !Db.all('Members').length);
  audit_('تهيئة النظام', 'system', '', '', '', null, { version: APP_VERSION });
  return 'تمت التهيئة. مالك النظام: ' + owner;
}

function ensureFolders_() {
  var s = settings_();
  var root;
  ['filesFolderId', 'backupFolderId', 'originalsFolderId'].forEach(function (k) {
    var ok = false;
    if (s[k]) { try { DriveApp.getFolderById(s[k]); ok = true; } catch (e) { ok = false; } }
    if (!ok) {
      if (!root) root = DriveApp.createFolder('نظام الاجتماعات والقرارات - بيانات');
      var name = { filesFolderId: 'المرفقات', backupFolderId: 'النسخ الاحتياطية', originalsFolderId: 'ملفات Excel الأصلية' }[k];
      setSetting_(k, root.createFolder(name).getId());
    }
  });
}

function installTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['jobDaily', 'jobWeekly', 'jobHourly'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('jobDaily').timeBased().everyDays(1).atHour(6).create();
  // كل ساعة: إرسال البريد المتبقي وإعادة المحاولة، والملخص الأسبوعي في اليوم والساعة المحددين في الإعدادات
  ScriptApp.newTrigger('jobHourly').timeBased().everyHours(1).create();
}

/* ============================ نقطة الدخول ============================ */
function doGet(e) {
  var t = HtmlService.createTemplateFromFile('Index');
  var prm = (e && e.parameter) || {}, safe = {};
  ['d', 'm', 'prep', 'v', 'vote'].forEach(function (k) { if (prm[k] && /^[A-Za-z0-9_-]{1,40}$/.test(prm[k])) safe[k] = prm[k]; });
  t.deepLink = JSON.stringify(safe);
  var b = {};
  try { clearMemo_(); b = brand_(); } catch (err) { b = {}; }
  t.brand = JSON.stringify(b).replace(/</g, '\\u003c');
  return t.evaluate()
    .setTitle('نظام اجتماعات المجلس واللجان')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}
function include(name) { return HtmlService.createHtmlOutputFromFile(name).getContent(); }

/** الإجراءات التي تغيّر البيانات تُنفذ تحت قفل لمنع التعارض بين المستخدمين المتزامنين */
var READ_ACTIONS = {
  bootstrap: 1, dashboard: 1, listMeetings: 1, getMeeting: 1, listDecisions: 1, getDecision: 1, searchDecisions: 1,
  myTasks: 1, prepReport: 1, report: 1, listUsers: 1, listAudit: 1, getSettings: 1, listTrash: 1, listBackups: 1,
  downloadAttachment: 1, exportAll: 1, calendar: 1, importPreview: 1, listNotifications: 1, minutes: 1, listRequests: 1,
  similarDecisions: 1, listEntities: 1, getPrepSnapshot: 1, lookups: 1, listPeople: 1, checkPerson: 1, membersAt: 1,
  getMinutes: 1, usersDashboard: 1, listNotifyLog: 1, apiOverview: 1, apiOpenApi: 1, brandHistory: 1, orgProfile: 1, listShares: 1, entityOverview: 1,
  voteDashboard: 1, getVote: 1, voteCandidates: 1
};

/** نقطة الاستدعاء الوحيدة من المتصفح */
function api(action, payload) {
  var lock = null;
  REQ_TOKEN_ = ''; REQ_CODE_ONLY_ = false;
  if (payload && typeof payload === 'object' && payload.__t !== undefined) { REQ_TOKEN_ = String(payload.__t || ''); delete payload.__t; }
  if (payload && typeof payload === 'object' && payload.__c !== undefined) { REQ_CODE_ONLY_ = !!payload.__c; delete payload.__c; }
  try {
    clearMemo_();
    if (!API_[action]) throw new Error('إجراء غير معروف: ' + action);
    if (PUBLIC_ACTIONS[action]) {
      // إجراءات الدخول بالرمز: لا تحتاج هوية، وتُنفذ تحت قفل لأنها تكتب
      if (action !== 'authInfo') { lock = LockService.getScriptLock(); if (!lock.tryLock(30000)) throw new Error('BUSY: النظام مشغول، أعد المحاولة بعد لحظات.'); clearMemo_(); }
      return JSON.stringify({ ok: true, data: API_[action](null, payload || {}) });
    }
    if (!READ_ACTIONS[action]) {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(30000)) throw new Error('BUSY: النظام مشغول بحفظ تعديل آخر، أعد المحاولة بعد لحظات.');
      clearMemo_(); // قراءة أحدث البيانات بعد الحصول على القفل
    }
    if (settings_().schemaVersion !== SCHEMA_VERSION) {
      if (!lock) { lock = LockService.getScriptLock(); if (!lock.tryLock(30000)) throw new Error('BUSY: النظام مشغول، أعد المحاولة بعد لحظات.'); clearMemo_(); }
      upgradeSchema_();
    }
    var c = ctx_();
    var data = API_[action](c, payload || {});
    if (MEMO_.__mailQueued) processMailQueue_(50);
    if (lock) SpreadsheetApp.flush && SpreadsheetApp.flush();
    return JSON.stringify({ ok: true, data: data });
  } catch (err) {
    var msg = String(err && err.message || err);
    // في Google لا يوجد تراجع فيُسجَّل هنا؛ في Microsoft يسجله الخادم في معاملة مستقلة بعد التراجع
    if (PLATFORM === 'google' && /^(DENIED|AUTH)/.test(msg)) logDenied_(action, msg);
    return JSON.stringify({ ok: false, error: msg });
  } finally {
    if (lock) try { lock.releaseLock(); } catch (e) { }
  }
}

var API_ = {}; // تُعبأ في الملفات الأخرى

/**
 * ترقية قاعدة البيانات دون فقد أي بيانات:
 * 1) نسخة احتياطية كاملة قبل أي تغيير  2) إضافة الجداول والأعمدة الجديدة في النهاية فقط
 * 3) ترحيل البيانات (إضافة روابط جديدة دون حذف القديم)  4) تسجيل العملية في سجل التدقيق
 */
function upgradeSchema_(skipBackup) {
  if (settings_().schemaVersion === SCHEMA_VERSION) return false;
  var from = settings_().schemaVersion || '1';
  if (!skipBackup && settings_().backupFolderId) backupNow_('قبل ترقية قاعدة البيانات'); // إن فشلت النسخة تتوقف الترقية ولا يتغير شيء
  var ss = ss_();
  Object.keys(SCHEMA).forEach(function (name) {
    var cols = SCHEMA[name], sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name); sh.getRange(1, 1, 1, cols.length).setValues([cols]); if (sh.setFrozenRows) sh.setFrozenRows(1); return; }
    var existing = sh.getRange(1, 1, 1, cols.length).getValues()[0].map(String);
    for (var i = 0; i < cols.length; i++) {
      if (existing[i] === cols[i]) continue;
      if (existing[i]) throw new Error('ترتيب أعمدة الورقة ' + name + ' لا يطابق المخطط؛ أُوقفت الترقية دون أي تغيير.');
      sh.getRange(1, i + 1).setValues([[cols[i]]]);
    }
  });
  clearMemo_();
  var report = (typeof migrateData_ === 'function') ? migrateData_(from) : {};
  setSetting_('schemaVersion', SCHEMA_VERSION);
  audit_('ترقية قاعدة البيانات', 'Settings', 'schema', '', '', { schemaVersion: from }, { schemaVersion: SCHEMA_VERSION, report: report });
  return true;
}
