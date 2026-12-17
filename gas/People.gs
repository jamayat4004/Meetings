/* ============================ الأشخاص والصفات والأقسام ============================
 * سجل موحد للأشخاص بمعرّف ثابت (Person ID) يُستخدم في اللجان والاجتماعات والقرارات،
 * وجدولان مستقلان للصفات والأقسام بدلاً من الكتابة الحرة.
 */
var DEFAULT_POSITIONS = ['الرئيس', 'نائب الرئيس', 'أمين المجلس', 'أمين الصندوق', 'المدير التنفيذي', 'عضو مجلس الإدارة', 'عضو', 'مستشار', 'مراقب', 'أخرى'];
var OLD_DEFAULT_POSITIONS = ['الرئيس', 'نائب الرئيس', 'عضو مجلس الإدارة', 'أمين المجلس', 'أمين الصندوق', 'المدير التنفيذي', 'عضو', 'مراقب', 'مستشار', 'أخرى'];
var PERSON_STATUSES = ['نشط', 'غير نشط'];

/** من يدير الأشخاص والصفات والأقسام: المالك، ومدير النظام، ومن يملك «إدارة أعضاء اللجنة» على أي جهة */
function canManagePeople_(c) {
  if (c.isOwner || c.isAdmin) return true;
  return Object.keys(c.ent).some(function (id) { return c.ent[id].perms['members.manage']; });
}
function requirePeople_(c) { if (!canManagePeople_(c)) throw new Error('DENIED: إدارة الأشخاص والصفات والأقسام تتطلب صلاحية «إدارة أعضاء اللجنة» أو إدارة النظام.'); }

function normMobile_(m) {
  var d = String(m || '').replace(/[٠-٩]/g, function (x) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(x)); }).replace(/[^\d+]/g, '');
  if (!d) return '';
  if (/^\+?9665\d{8}$/.test(d)) return '05' + d.replace(/^\+?966/, '').slice(1);
  if (/^009665\d{8}$/.test(d)) return '05' + d.slice(6);
  if (/^5\d{8}$/.test(d)) return '0' + d;
  return d;
}
function validMobile_(m) { return !m || /^05\d{8}$/.test(m) || /^\+\d{8,15}$/.test(m); }

function lookupList_(name) {
  return Db.all(name).map(clean_).sort(function (a, b) { return num_(a.sort, 999) - num_(b.sort, 999) || a.name.localeCompare(b.name, 'ar'); });
}
function findLookupByName_(name, text) {
  var n = normAr_(text);
  return n ? Db.first(name, function (r) { return normAr_(r.name) === n; }) : null;
}
function ensureLookup_(name, text, by) {
  var t = String(text || '').trim();
  if (!t) return '';
  var ex = findLookupByName_(name, t);
  if (ex) return ex.id;
  var r = Db.insert(name, { id: uid_(name === 'Positions' ? 'PS' : 'DP'), name: t, sort: String(Db.all(name).length + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: by || 'migration', version: '1' });
  return r.id;
}

/** البحث عن أشخاص مشابهين قبل الإضافة: البريد أو الجوال نفسه = مكرر مؤكد، والاسم المتطابق أو المتقارب = يحتاج مراجعة */
function similarPersons_(p, exceptId) {
  var email = lc_(p.email), mobile = normMobile_(p.mobile), n = normAr_(p.name);
  var exact = [], similar = [];
  Db.all('Persons').forEach(function (x) {
    if (x.id === exceptId) return;
    if ((email && lc_(x.email) === email) || (mobile && x.mobile === mobile)) { exact.push(x); return; }
    var xn = normAr_(x.name);
    if (!n || !xn) return;
    if (xn === n) { similar.push(x); return; }
    var a = n.split(' '), b = xn.split(' ');
    // الاسم الأول والأخير متطابقان (مثل «علي صالح الدخيل» و«علي الدخيل»)
    if (a.length > 1 && b.length > 1 && a[0] === b[0] && a[a.length - 1] === b[b.length - 1]) similar.push(x);
  });
  return { exact: exact.map(clean_), similar: similar.map(clean_) };
}

function personOut_(x, full) {
  var o = { id: x.id, name: x.name, positionId: x.positionId, departmentId: x.departmentId, status: x.status };
  if (full) { o.mobile = x.mobile; o.email = x.email; o.notes = x.notes; o.version = x.version; o.updatedAt = x.updatedAt; }
  return o;
}

/** ترحيل البيانات إلى الإصدار 2: إنشاء السجل الموحد من الأعضاء والمستخدمين دون حذف أي شيء */
function migrateData_(from) {
  var rep = { positions: 0, departments: 0, persons: 0, linkedMembers: 0, linkedUsers: 0, review: [] };
  var v = num_(from, 1);
  if (v < 2) migrateV2_(rep);
  if (v < 3) migrateV3_(rep);
  if (v < 4) migrateV4_(rep);
  if (v < 5) migrateV5_(rep);
  if (v < 6) migrateV6_(rep);
  if (v < 7) migrateV7_(rep);
  if (v < 8) rep.v8 = 'أُضيف حقل «رابط جدول الأعمال» للاجتماعات (فارغ للاجتماعات الحالية)';
  if (v < 9) migrateV9_(rep);
  if (v < 10) migrateV10_(rep);
  backfillLookups_(rep);
  return rep;
}

/** الإصدار 2: إنشاء السجل الموحد من الأعضاء والمستخدمين دون حذف أي شيء */
function migrateV2_(rep) {
  var by = 'ترقية تلقائية';
  if (!Db.all('Positions').length) DEFAULT_POSITIONS.forEach(function (n) { ensureLookup_('Positions', n, by); rep.positions++; });
  // الصفات والأقسام الموجودة في البيانات تُضاف كما هي (لا افتراض لقيم غير موجودة)
  Db.all('Members').forEach(function (m) { if (m.position && !findLookupByName_('Positions', m.position)) { ensureLookup_('Positions', m.position, by); rep.positions++; } });
  Db.all('Users').forEach(function (u) { if (u.department && !findLookupByName_('Departments', u.department)) { ensureLookup_('Departments', u.department, by); rep.departments++; } });
  Db.all('Decisions').forEach(function (d) { if (d.department && !findLookupByName_('Departments', d.department)) { ensureLookup_('Departments', d.department, by); rep.departments++; } });

  var byEmail = {}, byName = {};
  function index(p) { if (p.email) byEmail[lc_(p.email)] = p; byName[normAr_(p.name)] = p; }
  Db.all('Persons').forEach(index);
  function getOrCreate(name, email, positionText, deptText) {
    var e = lc_(email), n = normAr_(name);
    if (!n) return null;
    var p = (e && byEmail[e]) || (!e && byName[n]) || null;
    if (!p && e && byName[n] && !byName[n].email) { p = byName[n]; Db.update('Persons', p, { email: e }); byEmail[e] = p; }
    if (p) return p;
    p = Db.insert('Persons', { id: uid_('P'), name: String(name).trim(), mobile: '', email: e, positionId: positionText ? (findLookupByName_('Positions', positionText) || {}).id || '' : '',
      departmentId: deptText ? (findLookupByName_('Departments', deptText) || {}).id || '' : '', status: 'نشط', notes: '', createdAt: nowIso_(), createdBy: by, updatedAt: '', updatedBy: '', version: '1' });
    rep.persons++; index(p);
    return p;
  }
  Db.all('Users').forEach(function (u) {
    if (u.personId) return;
    var p = getOrCreate(u.name, u.email, '', u.department);
    if (p) { Db.update('Users', u, { personId: p.id }); rep.linkedUsers++; }
  });
  Db.all('Members').forEach(function (m) {
    if (m.personId) return;
    var p = getOrCreate(m.name, m.email, m.position, '');
    if (!p) return;
    var pos = m.position ? findLookupByName_('Positions', m.position) : null;
    Db.update('Members', m, { personId: p.id, positionId: pos ? pos.id : '' });
    rep.linkedMembers++;
  });
  // أسماء متشابهة غير متطابقة تُعرض للمراجعة ولا تُدمج تلقائياً
  var seen = {};
  Db.all('Persons').forEach(function (x) {
    var s = similarPersons_(x, x.id).similar;
    s.forEach(function (y) { var k = [x.id, y.id].sort().join('|'); if (!seen[k] && normAr_(x.name) !== normAr_(y.name)) { seen[k] = 1; rep.review.push(x.name + ' ↔ ' + y.name); } });
  });
}


/** يربط اسماً/بريداً بسجل الأشخاص: بالبريد أولاً، ثم بالاسم المطابق لشخص بلا بريد؛ وإلا يُنشئ شخصاً جديداً */
function ensurePerson_(name, email, positionText, deptText, by) {
  var e = lc_(email), n = normAr_(name);
  if (!n && !e) return null;
  var p = e ? Db.first('Persons', function (x) { return lc_(x.email) === e; }) : null;
  if (!p && n) p = Db.first('Persons', function (x) { return normAr_(x.name) === n && (!x.email || !e); });
  if (p) { if (e && !p.email) Db.update('Persons', p, { email: e }); return p; }
  if (!n) return null;
  var pos = positionText ? findLookupByName_('Positions', positionText) : null;
  var dep = deptText ? findLookupByName_('Departments', deptText) : null;
  if (deptText && !dep) dep = Db.get('Departments', ensureLookup_('Departments', deptText, by));
  return Db.insert('Persons', { id: uid_('P'), name: String(name).trim(), mobile: '', email: e, positionId: pos ? pos.id : '', departmentId: dep ? dep.id : '',
    status: 'نشط', notes: '', createdAt: nowIso_(), createdBy: by || 'system', updatedAt: '', updatedBy: '', version: '1' });
}

/* ---------- واجهات البرنامج ---------- */
API_.lookups = function (c) {
  return {
    positions: lookupList_('Positions'), departments: lookupList_('Departments'),
    people: Db.all('Persons').filter(function (x) { return x.status !== 'غير نشط'; }).map(function (x) { return personOut_(x, false); }),
    canManage: canManagePeople_(c)
  };
};

API_.listPeople = function (c, p) {
  requirePeople_(c);
  var q = normAr_(p.q || '');
  var usage = {};
  Db.all('Members').forEach(function (m) { if (m.personId && isTrue_(m.active)) (usage[m.personId] = usage[m.personId] || []).push(m.entityId); });
  var users = {};
  Db.all('Users').forEach(function (u) { if (u.personId) users[u.personId] = u.email; });
  var rows = Db.all('Persons').filter(function (x) { return !q || normAr_(x.name + ' ' + x.email + ' ' + x.mobile).indexOf(q) >= 0; })
    .map(function (x) { var o = personOut_(x, true); o.entities = usage[x.id] || []; o.userEmail = users[x.id] || ''; return o; })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
  return { people: rows, positions: lookupList_('Positions'), departments: lookupList_('Departments'), statuses: PERSON_STATUSES };
};

API_.checkPerson = function (c, p) { requirePeople_(c); return similarPersons_(p, p.id || ''); };

API_.savePerson = function (c, p) {
  requirePeople_(c);
  var name = String(p.name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('الاسم الكامل مطلوب');
  var mobile = normMobile_(p.mobile), email = lc_(p.email);
  if (!validMobile_(mobile)) throw new Error('رقم الجوال غير صحيح. اكتبه مثل 0501234567 أو بالصيغة الدولية +9665…');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('البريد الإلكتروني غير صحيح');
  if (p.positionId && !Db.get('Positions', p.positionId)) throw new Error('الصفة المختارة غير موجودة');
  if (p.departmentId && !Db.get('Departments', p.departmentId)) throw new Error('القسم المختار غير موجود');
  var status = PERSON_STATUSES.indexOf(p.status) >= 0 ? p.status : 'نشط';
  var dup = similarPersons_({ name: name, email: email, mobile: mobile }, p.id || '');
  if (dup.exact.length) throw new Error('يوجد شخص مسجل بنفس البريد أو الجوال: ' + dup.exact.map(function (x) { return x.name; }).join('، ') + '. اختره بدلاً من إضافة شخص جديد.');
  if (dup.similar.length && !p.confirmSimilar) return { needsConfirm: true, similar: dup.similar.map(function (x) { return personOut_(x, false); }) };
  var vals = { name: name, mobile: mobile, email: email, positionId: p.positionId || '', departmentId: p.departmentId || '', status: status, notes: String(p.notes || '').slice(0, 2000) };
  if (p.id) {
    var x = Db.get('Persons', p.id); if (!x) throw new Error('الشخص غير موجود');
    var before = clean_(x);
    vals.updatedAt = nowIso_(); vals.updatedBy = c.email;
    Db.update('Persons', x, vals, p.version);
    // تعديل الاسم أو البريد ينعكس على كل السجلات المرتبطة بالشخص
    Db.find('Members', function (m) { return m.personId === x.id; }).forEach(function (m) { Db.update('Members', m, { name: x.name, email: x.email || m.email }); });
    audit_('تعديل شخص', 'Person', x.id, '', '', before, clean_(x));
    return { person: personOut_(x, true) };
  }
  vals.id = uid_('P'); vals.createdAt = nowIso_(); vals.createdBy = c.email; vals.version = '1';
  var n = Db.insert('Persons', vals);
  audit_('إضافة شخص', 'Person', n.id, '', '', null, clean_(n));
  return { person: personOut_(n, true) };
};

var LOOKUP_TABLES = { position: ['Positions', 'الصفة', 'PS'], department: ['Departments', 'القسم', 'DP'] };

API_.saveLookup = function (c, p) {
  requirePeople_(c);
  var t = LOOKUP_TABLES[p.kind]; if (!t) throw new Error('نوع غير معروف');
  var name = String(p.name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('اسم ' + t[1] + ' مطلوب');
  var same = findLookupByName_(t[0], name);
  if (same && same.id !== p.id) throw new Error(t[1] + ' «' + name + '» موجودة مسبقاً');
  if (p.id) {
    var r = Db.get(t[0], p.id); if (!r) throw new Error(t[1] + ' غير موجودة');
    var before = clean_(r);
    Db.update(t[0], r, { name: name, sort: String(p.sort || r.sort || ''), active: p.active === false ? 'FALSE' : 'TRUE' });
    if (p.kind === 'position') Db.find('Members', function (m) { return m.positionId === r.id; }).forEach(function (m) { Db.update('Members', m, { position: name }); });
    audit_('تعديل ' + t[1], t[0], r.id, '', '', before, clean_(r));
    return clean_(r);
  }
  var n = Db.insert(t[0], { id: uid_(t[2]), name: name, sort: String(p.sort || Db.all(t[0]).length + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: c.email, version: '1' });
  audit_('إضافة ' + t[1], t[0], n.id, '', '', null, clean_(n));
  return clean_(n);
};

/** الحذف مسموح فقط إذا لم تكن القيمة مستخدمة؛ وإلا تُعطَّل بدلاً من الحذف */
API_.deleteLookup = function (c, p) {
  requirePeople_(c);
  var t = LOOKUP_TABLES[p.kind]; if (!t) throw new Error('نوع غير معروف');
  var r = Db.get(t[0], p.id); if (!r) throw new Error(t[1] + ' غير موجودة');
  var key = p.kind === 'position' ? 'positionId' : 'departmentId';
  var used = Db.find('Persons', function (x) { return x[key] === r.id; }).length + (p.kind === 'position' ? Db.find('Members', function (m) { return m.positionId === r.id; }).length : 0);
  if (used) throw new Error('لا يمكن حذف ' + t[1] + ' «' + r.name + '» لأنها مرتبطة بـ ' + used + ' سجل. عطّلها بدلاً من حذفها، أو غيّر السجلات المرتبطة أولاً.');
  var before = clean_(r);
  Db.hardDelete(t[0], r);
  audit_('حذف ' + t[1], t[0], before.id, '', '', before, null);
  return true;
};

/** الإصدار 3: ترتيب الصفات الافتراضية حسب الحوكمة (الرئيس، النائب، الأمين، أمين الصندوق، ثم الأعضاء)، فقط إن لم يغيّره المستخدم */
/** في كل ترقية: استكمال الصفات والأقسام الموجودة نصاً في البيانات وغير المسجلة في جداولها، وربط الأعضاء بصفاتهم، وقائمة الأسماء المتشابهة للمراجعة */
function backfillLookups_(rep) {
  var by = 'ترقية تلقائية';
  Db.all('Members').forEach(function (m) {
    if (!m.position) return;
    var pos = findLookupByName_('Positions', m.position);
    if (!pos) { pos = Db.get('Positions', ensureLookup_('Positions', m.position, by)); rep.positions++; }
    if (!m.positionId) Db.update('Members', m, { positionId: pos.id });
  });
  Db.all('Users').concat(Db.all('Decisions')).forEach(function (r) { if (r.department && !findLookupByName_('Departments', r.department)) { ensureLookup_('Departments', r.department, by); rep.departments++; } });
  if (!rep.review.length) {
    var seen = {};
    Db.all('Persons').forEach(function (x) {
      similarPersons_(x, x.id).similar.forEach(function (y) { var k = [x.id, y.id].sort().join('|'); if (!seen[k] && normAr_(x.name) !== normAr_(y.name)) { seen[k] = 1; rep.review.push(x.name + ' ↔ ' + y.name); } });
    });
  }
}

function migrateV3_(rep) {
  var list = lookupList_('Positions');
  var firstTen = list.slice(0, OLD_DEFAULT_POSITIONS.length).map(function (x) { return x.name; });
  if (firstTen.join('|') === OLD_DEFAULT_POSITIONS.join('|')) {
    list.forEach(function (x) {
      var i = DEFAULT_POSITIONS.indexOf(x.name);
      Db.update('Positions', Db.get('Positions', x.id), { sort: String(i >= 0 ? i + 1 : num_(x.sort, 999)) });
    });
    rep.positionsReordered = true;
  }
}

/**
 * الإصدار 4: تشكيل الجهات. الحالة من حالة التفعيل الحالية، والرئيس والأمين يُستنتجان من صفات الأعضاء
 * فقط إذا وُجد عضو واحد بالصفة؛ وإلا يُتركان فارغين ويُذكران في التقرير (لا افتراض).
 */
function migrateV4_(rep) {
  rep.formation = [];
  Db.all('Entities').forEach(function (e) {
    var patch = {};
    if (!e.status) patch.status = isTrue_(e.active) ? 'نشطة' : 'متوقفة';
    var cur = Db.find('Members', function (m) { return m.entityId === e.id && isTrue_(m.active) && m.personId; });
    var role = function (test) { var c = cur.filter(function (m) { return test(normAr_(m.position)); }); return c.length === 1 ? c[0].personId : (c.length > 1 ? 'MANY' : ''); };
    var ch = role(function (t) { return /رييس/.test(t) && !/نايب/.test(t); });
    var se = role(function (t) { return /امين/.test(t) && !/صندوق/.test(t); });
    if (!e.chairPersonId && ch && ch !== 'MANY') patch.chairPersonId = ch;
    if (!e.secretaryPersonId && se && se !== 'MANY') patch.secretaryPersonId = se;
    if (ch === 'MANY' || se === 'MANY') rep.formation.push(e.name + ': أكثر من عضو بصفة ' + (ch === 'MANY' ? 'رئيس' : 'أمين') + ' — يُحدد يدوياً');
    if (Object.keys(patch).length) Db.update('Entities', e, patch);
  });
}

/** الإصدار 5: ربط رئيس الاجتماع وأمينه والحضور بسجل الأشخاص (النص الأصلي يبقى كما هو) */
function migrateV5_(rep) {
  var by = 'ترقية تلقائية';
  rep.meetingsLinked = 0; rep.attendeesLinked = 0;
  Db.all('Meetings').forEach(function (m) {
    var patch = {};
    if (m.chair && !m.chairId) { var a = ensurePerson_(m.chair, '', '', '', by); if (a) patch.chairId = a.id; }
    if (m.secretary && !m.secretaryId) { var b = ensurePerson_(m.secretary, '', '', '', by); if (b) patch.secretaryId = b.id; }
    if (Object.keys(patch).length) { Db.update('Meetings', m, patch); rep.meetingsLinked++; }
  });
  Db.all('Attendees').forEach(function (a) {
    if (a.personId || !a.name) return;
    var x = ensurePerson_(a.name, a.email, '', '', by);
    if (x) { Db.update('Attendees', a, { personId: x.id }); rep.attendeesLinked++; }
  });
}

/** الإصدار 6: المحاضر والحوكمة وAPI — أعمدة وجداول جديدة فقط، ولا يُفترض أي محتوى للبيانات القديمة */
function migrateV6_(rep) {
  // اجتماعات أُدخلت بعد الإصدار 5 بأسماء نصية فقط (مثل الاستيراد من Excel) تُربط بسجل الأشخاص بالقاعدة نفسها
  if (!rep.hasOwnProperty('meetingsLinked')) migrateV5_(rep);
  rep.v6 = 'أُضيفت جداول سجل الإشعارات ومفاتيح API وسجل استخدامها، وحقول المحضر وبنود الجدول؛ تبدأ سلسلة سلامة سجل التدقيق من هذه الترقية';
}

/** الإصدار 7 (2.1): صلاحيتان جديدتان لدور «مدير الجهة»، وصفة كل حاضر وقت الاجتماع تُحفظ مع الحضور السابق */
function migrateV7_(rep) {
  if (!rep.hasOwnProperty('meetingsLinked')) migrateV5_(rep); // ربط الأسماء النصية الفارغة المعرّف فقط، كما في الإصدار 6
  var r = Db.get('Roles', 'R_ADMIN');
  if (r) {
    var perms = splitList_(r.perms);
    ['history.edit', 'share.external'].forEach(function (k) { if (perms.indexOf(k) < 0) perms.push(k); });
    Db.update('Roles', r, { perms: perms.join(',') });
  }
  // الصفة وقت الاجتماع: تُستنتج من العضوية السارية في تاريخ الاجتماع؛ لا تُغيّر أي قيمة مسجلة
  var mt = {}; Db.all('Meetings').forEach(function (m) { mt[m.id] = m; });
  var mem = Db.all('Members'), pos = {}; Db.all('Positions').forEach(function (x) { pos[x.id] = x.name; });
  var filled = 0;
  Db.all('Attendees').forEach(function (a) {
    if (a.position || !a.personId || !mt[a.meetingId]) return;
    var m = mt[a.meetingId];
    var ms = mem.filter(function (x) { return x.entityId === m.entityId && x.personId === a.personId && memberAt_(x, m.date || today_()); })[0];
    var name = ms ? (pos[ms.positionId] || ms.position || '') : '';
    if (name) { Db.update('Attendees', a, { position: name }); filled++; }
  });
  rep.v7 = 'صلاحيتا تعديل البيانات التاريخية والمشاركة الخارجية لدور مدير الجهة؛ صفة الحضور وقت الاجتماع لـ ' + filled + ' سجل';
}

/** تغيير ترتيب صفة أو قسم (يحدد ترتيب عرض الأعضاء: الرئيس أولاً…) */
API_.moveLookup = function (c, p) {
  requirePeople_(c);
  var t = LOOKUP_TABLES[p.kind]; if (!t) throw new Error('نوع غير معروف');
  var list = lookupList_(t[0]), i = -1;
  list.forEach(function (x, j) { if (x.id === p.id) i = j; });
  var k = i + (p.dir === 'up' ? -1 : 1);
  if (i < 0 || k < 0 || k >= list.length) return true;
  var tmp = list[i]; list[i] = list[k]; list[k] = tmp;
  list.forEach(function (x, j) { var r = Db.get(t[0], x.id); if (String(r.sort) !== String(j + 1)) Db.update(t[0], r, { sort: String(j + 1) }); });
  audit_('تغيير ترتيب ' + t[1], t[0], p.id, '', '', null, { order: list.map(function (x) { return x.name; }) });
  return true;
};

/* ---------- تشكيل الجهات وتاريخ العضويات ---------- */
function validDate_(d) { return !d || /^\d{4}-\d{2}-\d{2}$/.test(String(d)); }
function memberAt_(m, date) {
  // عضو في التاريخ: بدأت عضويته قبله أو في يومه (أو تاريخ البداية غير مسجل)، ولم تنتهِ قبله
  if (m.startDate && String(m.startDate) > date) return false;
  if (m.endDate) return String(m.endDate) >= date;
  return isTrue_(m.active);
}

/** أعضاء الجهة في تاريخ معين (لمعرفة من كان عضواً يوم اجتماع سابق) */
API_.membersAt = function (c, p) {
  var e = Db.get('Entities', p.entityId); if (!e) throw new Error('الجهة غير موجودة');
  if (!c.isOwner && !(can_(c, e.id, 'meeting.view') || can_(c, e.id, 'members.manage'))) throw new Error('DENIED: لا تملك صلاحية على هذه الجهة');
  if (!p.date || !validDate_(p.date)) throw new Error('اختر تاريخاً صحيحاً');
  var rows = Db.find('Members', function (m) { return m.entityId === e.id && memberAt_(m, String(p.date)); }).map(clean_);
  var unknownEnd = Db.find('Members', function (m) { return m.entityId === e.id && !isTrue_(m.active) && !m.endDate; }).length;
  return { date: p.date, members: rows, unknownEnd: unknownEnd };
};

/** إنهاء عضوية دون حذفها: تبقى في تاريخ الجهة بتاريخ الانتهاء وسببه */
API_.endMembership = function (c, p) {
  require_(c, p.entityId, 'members.manage');
  var m = Db.get('Members', p.id); if (!m || m.entityId !== p.entityId) throw new Error('العضو غير موجود');
  if (!isTrue_(m.active)) throw new Error('عضوية ' + m.name + ' منتهية مسبقاً');
  var end = p.endDate || today_();
  if (!validDate_(end)) throw new Error('تاريخ الانتهاء غير صحيح');
  if (m.startDate && end < String(m.startDate)) throw new Error('تاريخ الانتهاء قبل تاريخ بداية العضوية');
  var before = clean_(m);
  Db.update('Members', m, { active: 'FALSE', endDate: end, endReason: String(p.reason || '').slice(0, 300) });
  var e = Db.get('Entities', p.entityId), patch = {};
  if (e.chairPersonId && e.chairPersonId === m.personId) patch.chairPersonId = '';
  if (e.secretaryPersonId && e.secretaryPersonId === m.personId) patch.secretaryPersonId = '';
  if (Object.keys(patch).length) Db.update('Entities', e, patch);
  audit_('إنهاء عضوية', 'Member', m.id, p.entityId, '', before, clean_(m));
  return clean_(m);
};

/**
 * الإصدار 9: نظام الصلاحيات المطوّر — دون تغيير أي صلاحية فعلية:
 * - مديرو النظام الحاليون يأخذون ما يملكونه اليوم فقط: إدارة المستخدمين، منح الأدوار، الاطلاع على السجل
 * - الأدوار الأساسية تأخذ أسماءها وأوصافها المعتمدة إن لم يغيّر المالك اسمها؛ صلاحياتها كما هي
 * - لا تُنشأ قواعد «جميع الجهات» ولا تخصيصات؛ فالصلاحيات الفعلية قبل وبعد متطابقة
 */
var OLD_ROLE_NAMES = { R_ADMIN: 'مدير الجهة (صلاحية كاملة)', R_SECRETARY: 'أمين المجلس / سكرتير اللجنة', R_CHAIR: 'رئيس / معتمد', R_MEMBER: 'عضو المجلس أو اللجنة', R_IMPLEMENTER: 'مسؤول عن التنفيذ', R_VIEWER: 'عرض فقط' };
function migrateV9_(rep) {
  var v9 = { admins: [], renamedRoles: [], review: [] };
  Db.all('Users').forEach(function (u) {
    if (!u.email || u.globalRole !== 'admin' || u.adminCaps) return;
    Db.update('Users', u, { adminCaps: 'users,grant,audit' });
    v9.admins.push(u.email);
  });
  Db.all('Roles').forEach(function (r) {
    if (!r.id) return;
    var patch = {};
    if (!r.active) patch.active = 'TRUE';
    var info = ROLE_INFO[r.id];
    if (info) {
      if (r.name === OLD_ROLE_NAMES[r.id] && r.name !== info.name) { patch.name = info.name; v9.renamedRoles.push(r.name + ' ← ' + info.name); }
      if (!r.description) patch.description = info.desc;
      if (!r.sort) patch.sort = info.sort;
    }
    if (Object.keys(patch).length) Db.update('Roles', r, patch);
  });
  // حالات للمراجعة: أكثر من دور للمستخدم في الجهة نفسها (تبقى كما هي)
  var seen = {};
  Db.all('UserRoles').forEach(function (r) { if (!r.id) return; var k = lc_(r.email) + '|' + r.entityId; seen[k] = (seen[k] || 0) + 1; });
  Object.keys(seen).forEach(function (k) { if (seen[k] > 1) v9.review.push({ user: k.split('|')[0], entity: k.split('|')[1], roles: seen[k], note: 'أكثر من دور في الجهة نفسها؛ تُجمع صلاحياتها كما كانت' }); });
  rep.v9 = v9;
}

/**
 * الإصدار 10 (2.3): وحدة التصويت. الجداول الجديدة تُنشأ فارغة.
 * يُطبَّق توزيع صلاحيات التصويت المعتمد (16 ديسمبر 2026) على الدورين الأساسيين فقط،
 * ولا تُضاف أي صلاحية غير صلاحيات التصويت، ولا يُغيَّر أي دور آخر.
 */
function migrateV10_(rep) {
  var v10 = { addedVotePerms: [] };
  Object.keys(VOTE_ROLE_ADDS).forEach(function (id) {
    var r = Db.get('Roles', id); if (!r) return;
    var cur = splitList_(r.perms), add = VOTE_ROLE_ADDS[id].filter(function (p) { return cur.indexOf(p) < 0; });
    if (!add.length) return;
    Db.update('Roles', r, { perms: cur.concat(add).join(',') });
    v10.addedVotePerms.push(r.name + ': ' + add.join('، '));
  });
  rep.v10 = v10;
}
