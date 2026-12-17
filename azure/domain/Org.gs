/* ============================ الإصدار 2.1: الجمعية والأقسام والتاريخ والترقيم والمشاركة والعرض ============================
 * ملف الجمعية ومعالج الجمعية الجديدة، إظهار وإخفاء الأقسام (للمالك فقط)، اسم المالك المعروض،
 * حماية البيانات التاريخية بتعديل موثق، الترقيم الآلي للقرارات، المشاركة الخارجية للملفات،
 * تفضيلات عرض المستخدم (أعمدة سجل القرارات)، ولوحة المعلومات بالفلاتر.
 */

/* ---------- ملف الجمعية ---------- */
var ORG_FIELDS = [['org.phone', 'الهاتف'], ['org.email', 'البريد الرسمي'], ['org.website', 'الموقع الإلكتروني'], ['org.address', 'العنوان'], ['org.city', 'المدينة'], ['org.license', 'رقم الترخيص']];
function orgInfo_() {
  var s = settings_(), o = {};
  ORG_FIELDS.forEach(function (f) { o[f[0].slice(4)] = s[f[0]] || ''; });
  return o;
}
function storageInfo_() {
  if (PLATFORM === 'microsoft') {
    var si = (typeof STORAGE_INFO !== 'undefined' && STORAGE_INFO) || {};
    return { platform: 'Microsoft 365', kind: /-my\.sharepoint\.com/i.test(si.siteUrl || '') ? 'OneDrive' : 'SharePoint', location: si.siteUrl || '', folder: si.root || '' };
  }
  var id = settings_().filesFolderId || '';
  return { platform: 'Google Workspace', kind: 'Google Drive', location: id ? 'https://drive.google.com/drive/folders/' + id : '', folder: 'نظام الاجتماعات والقرارات - بيانات / المرفقات' };
}
API_.orgProfile = function (c) {
  requireOwner_(c);
  var me = Db.get('Users', c.email, 'email') || {};
  return {
    orgName: settings_().orgName || '', info: orgInfo_(), fields: ORG_FIELDS, storage: storageInfo_(), platform: PLATFORM,
    owner: { email: c.email, name: me.name || '' }, graceDays: num_(settings_()['history.graceDays'], 7),
    sections: Db.all('Entities').sort(function (a, b) { return num_(a.sort) - num_(b.sort); }).map(function (e) {
      return { id: e.id, name: e.name, type: e.type, hidden: isTrue_(e.hidden), active: isTrue_(e.active), status: e.status || '',
        meetings: Db.find('Meetings', function (m) { return m.entityId === e.id && !isTrue_(m.deleted); }).length,
        decisions: Db.find('Decisions', function (d) { return d.entityId === e.id && !isTrue_(d.deleted); }).length };
    })
  };
};
API_.saveOrgProfile = function (c, p) {
  requireOwner_(c);
  var info = p.info || {}, before = orgInfo_();
  if (info.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(info.email)) throw new Error('البريد الرسمي غير صحيح');
  if (info.website && !/^https:\/\/[^\s]+$/i.test(info.website)) throw new Error('الموقع الإلكتروني يجب أن يبدأ بـ https://');
  if (info.phone && !/^[\d+\s\-()]{6,20}$/.test(info.phone)) throw new Error('رقم الهاتف غير صحيح');
  ORG_FIELDS.forEach(function (f) { var k = f[0].slice(4); if (info[k] !== undefined) setSetting_(f[0], String(info[k]).trim().slice(0, 300)); });
  if (p.orgName !== undefined) { if (!String(p.orgName).trim()) throw new Error('اسم الجمعية مطلوب'); setSetting_('orgName', String(p.orgName).trim()); }
  if (p.graceDays !== undefined) {
    var g = Number(p.graceDays);
    if (!(g >= 0 && g <= 90 && Math.floor(g) === g)) throw new Error('مدة السماح للتعديل بين 0 و90 يوماً');
    setSetting_('history.graceDays', String(g));
  }
  audit_('تعديل ملف الجمعية', 'Settings', 'org', '', '', before, orgInfo_());
  return API_.orgProfile(c);
};

/** معالج جمعية جديدة: يولّد ملف إعدادات النشر وملف الإعدادات المنقولة — النسخة الجديدة مستقلة تماماً ببياناتها ومستخدميها */
API_.newOrgKit = function (c, p) {
  requireOwner_(c);
  var key = String(p.orgKey || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9]{1,11}$/.test(key)) throw new Error('رمز الجمعية: أحرف إنجليزية صغيرة وأرقام (2 إلى 12)، يبدأ بحرف');
  var name = String(p.orgName || '').trim(); if (!name) throw new Error('اسم الجمعية مطلوب');
  var owner = lc_(p.ownerEmail); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(owner)) throw new Error('بريد مالك النظام غير صحيح');
  var site = String(p.siteUrl || '').trim();
  if (p.platform !== 'google' && !/^https:\/\/[a-z0-9\-]+(-my)?\.sharepoint\.com\/(sites|personal)\/[^\s]+$/i.test(site)) throw new Error('رابط موقع SharePoint أو OneDrive غير صحيح');
  var loc = String(p.location || 'uaenorth').trim();
  if (!/^[a-z0-9]+$/.test(loc)) throw new Error('منطقة Azure غير صحيحة');
  var mail = lc_(p.mailSender || '');
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) throw new Error('صندوق البريد المرسل غير صحيح');
  var q = function (v) { return '"' + String(v).replace(/["\\$`]/g, '') + '"'; };
  var env = '# إعدادات نسخة ' + name + ' — أُنشئت من معالج الجمعية الجديدة في ' + today_() + '\n' +
    'ORG_KEY=' + key + '\nORG_NAME=' + q(name) + '\nOWNER_EMAIL=' + owner + '\nSITE_URL=' + site + '\nROOT_PATH="نظام الاجتماعات والقرارات"\n' +
    'LOCATION=' + loc + '\nPERMISSION_MODE=selected\nMAIL_SENDER=' + mail + '\n';
  var cfg = API_.exportConfig(c);
  if (!p.includeIdentity) PORTABLE_SETTINGS.filter(function (k) { return /^brand\./.test(k); }).forEach(function (k) { delete cfg.settings[k]; });
  if (p.entities) cfg.entities = cfg.entities.filter(function (e) { return p.entities.indexOf(e.name) >= 0; });
  audit_('تجهيز ملفات جمعية جديدة', 'Settings', key, '', '', null, { orgName: name, ownerEmail: owner });
  return { env: env, envName: key + '.env', config: cfg };
};

/* ---------- إظهار وإخفاء الأقسام (المالك فقط) ---------- */
/** الإخفاء لا يحذف شيئاً: يمنع ظهور القسم وبياناته في القوائم واللوحة والتقارير والروابط المباشرة لجميع المستخدمين */
API_.setSectionVisibility = function (c, p) {
  requireOwner_(c);
  var e = Db.get('Entities', p.id); if (!e) throw new Error('القسم غير موجود');
  var hide = p.hidden === true || p.hidden === 'TRUE';
  if (isTrue_(e.hidden) === hide) return { id: e.id, hidden: hide };
  var visible = Db.all('Entities').filter(function (x) { return !isTrue_(x.hidden) && x.id !== e.id; }).length;
  if (hide && !visible) throw new Error('لا يمكن إخفاء كل الأقسام؛ يجب أن يبقى قسم واحد ظاهراً على الأقل');
  Db.update('Entities', e, { hidden: hide ? 'TRUE' : 'FALSE' });
  audit_(hide ? 'إخفاء قسم' : 'إظهار قسم', 'Entity', e.id, e.id, '', { hidden: !hide }, { hidden: hide, name: e.name });
  return { id: e.id, hidden: hide };
};
API_.addSection = function (c, p) {
  requireOwner_(c);
  var name = String(p.name || '').trim(); if (!name) throw new Error('اسم القسم مطلوب');
  if (ENTITY_TYPES.indexOf(p.type) < 0) throw new Error('نوع القسم غير صحيح');
  if (Db.first('Entities', function (e) { return normAr_(e.name) === normAr_(name); })) throw new Error('يوجد قسم بالاسم نفسه (قد يكون مخفياً؛ أظهره بدل إنشاء قسم جديد)');
  var e = Db.insert('Entities', { id: uid_('E'), name: name, type: p.type, sort: String(Db.all('Entities').length + 1), active: 'TRUE', status: 'نشطة', hidden: 'FALSE', createdAt: nowIso_(), createdBy: c.email, version: '1' });
  audit_('إضافة قسم', 'Entity', e.id, e.id, '', null, clean_(e));
  return clean_(e);
};

/* ---------- اسم المالك المعروض ---------- */
API_.setOwnerName = function (c, p) {
  requireOwner_(c);
  var name = String(p.name || '').trim();
  if (name.length < 2 || name.length > 80) throw new Error('الاسم بين حرفين و80 حرفاً');
  var u = Db.get('Users', c.email, 'email'); if (!u) throw new Error('حساب المالك غير موجود');
  var before = { name: u.name };
  Db.update('Users', u, { name: name, updatedAt: nowIso_() }); // البريد والدور والملكية لا تتغير
  audit_('تعديل اسم المالك المعروض', 'User', c.email, '', '', before, { name: name });
  return { email: c.email, name: name };
};

/* ---------- حماية البيانات التاريخية ---------- */
function graceDays_() { return num_(settings_()['history.graceDays'], 7); }
/** الاجتماع تاريخي بعد مرور مدة السماح على تاريخه (الافتراضي 7 أيام لإكمال بيانات الحضور والمحضر) */
function isHistoricalMeeting_(m) { return !!(m && m.date && String(m.date) < addDays_(today_(), -graceDays_())); }
function requireHistory_(c, entityId, reason, what) {
  if (!can_(c, entityId, 'history.edit')) throw new Error('DENIED: ' + (what || 'هذه البيانات') + ' تاريخية ومحمية. تعديلها يتطلب صلاحية «تعديل البيانات التاريخية» مع ذكر السبب.');
  if (String(reason || '').trim().length < 5) throw new Error('HISTORY: سبب تعديل البيانات التاريخية مطلوب (5 أحرف على الأقل)');
  return String(reason).trim().slice(0, 500);
}
function historyAudit_(what, objType, objId, entityId, before, after, reason) {
  var a = {}; Object.keys(after || {}).forEach(function (k) { a[k] = after[k]; }); a.reason = reason;
  audit_('تعديل تاريخي: ' + what, objType, objId, entityId, '', before, a);
}

/* ---------- الترقيم الآلي للقرارات: التسلسل_رقم الاجتماع_رقم الدورة ---------- */
function decisionSeqOf_(d) {
  if (d.seqNo && /^\d+$/.test(String(d.seqNo))) return Number(d.seqNo);
  var m = String(d.decisionNo || '').match(/^(\d+)/);
  return m ? Number(m[1]) : 0;
}
function formatDecisionNo_(seq, meeting) {
  return [String(seq), String(meeting.meetingNo || '').trim(), String(meeting.cycleNo || '').trim()].filter(String).join('_');
}
/** التسلسل التالي لا يعيد أي رقم سبق استخدامه في الاجتماع، حتى لقرار محذوف أو ملغى */
function nextDecisionSeq_(meeting) {
  var cur = String(meeting.decisionSeq || '') === '' ? -1 : num_(meeting.decisionSeq, -1);
  Db.all('Decisions').forEach(function (d) { if (d.meetingId === meeting.id) cur = Math.max(cur, decisionSeqOf_(d)); });
  return Math.max(cur, 0) + 1;
}
function assignDecisionNo_(meeting, entityId) {
  var seq = nextDecisionSeq_(meeting), no = formatDecisionNo_(seq, meeting);
  var taken = function (x) { return Db.first('Decisions', function (d) { return d.entityId === entityId && String(d.decisionNo) === x; }); };
  while (taken(no)) { seq++; no = formatDecisionNo_(seq, meeting); }
  Db.update('Meetings', meeting, { decisionSeq: String(seq) });
  return { seqNo: String(seq), decisionNo: no };
}

/* ---------- المشاركة الخارجية للملفات ---------- */
var SHARE_STATUS = { PENDING: 'جارٍ التنفيذ', ACTIVE: 'فعّالة', FAILED: 'فشلت', REVOKED: 'ملغاة', EXPIRED: 'منتهية' };
function shareGuidance_(msg) {
  var m = String(msg || '');
  if (/shar(ing|e).*(disabled|not allowed|policy)|external|guest|SharingDisabled|invitation.*disabled|ExternalSharing/i.test(m))
    return 'المشاركة الخارجية معطلة في إعدادات المؤسسة. الحل (للمدير العام، دون تكلفة): مركز إدارة SharePoint ← Policies ← Sharing ← اختر «New and existing guests» لـ SharePoint وOneDrive، ثم Sites ← Active sites ← موقع البيانات ← Sharing ← «New and existing guests». وتأكد من تفعيل «Email one-time passcode» في Entra ← External Identities ← All identity providers.';
  if (/accessDenied|403|Forbidden|insufficient/i.test(m))
    return 'صلاحية البرنامج على موقع البيانات لا تكفي للمشاركة. الحل: في Graph Explorer نفّذ POST على sites/<id>/permissions بالدور "fullcontrol" بدل "write" لتطبيق البرنامج نفسه، ثم أعد المحاولة.';
  if (/invalid.*email|recipient/i.test(m)) return 'البريد الإلكتروني غير مقبول لدى Microsoft؛ تحقق من كتابته.';
  return '';
}
function shareableAttachment_(c, id, role) {
  var a = Db.get('Attachments', id);
  if (!a || isTrue_(a.deleted)) throw new Error('المرفق غير موجود');
  var entityId = objEntity_(c, a.objType, a.objId);
  require_(c, entityId, 'share.external');
  if (role === 'write') require_(c, entityId, a.objType === 'Decision' ? 'decision.edit' : 'meeting.edit');
  if (isTrue_(a.internal)) throw new Error('المرفق داخلي ولا يُشارك خارجياً');
  if (!a.fileId) throw new Error('هذا المرفق رابط خارجي وليس ملفاً محفوظاً في البرنامج؛ شاركه من مكانه الأصلي (OneDrive أو Google Drive) بخاصية «أشخاص محددون».');
  return { a: a, entityId: entityId };
}
API_.listShares = function (c, p) {
  var a = Db.get('Attachments', p.attachmentId); if (!a) throw new Error('المرفق غير موجود');
  var entityId = objEntity_(c, a.objType, a.objId);
  require_(c, entityId, 'share.external');
  return { shares: Db.find('Shares', function (s) { return s.attachmentId === a.id; }).map(clean_).sort(function (x, y) { return y.createdAt.localeCompare(x.createdAt); }),
    platform: PLATFORM, canEdit: can_(c, entityId, a.objType === 'Decision' ? 'decision.edit' : 'meeting.edit') };
};
API_.shareAttachment = function (c, p) {
  var role = p.role === 'write' ? 'write' : 'read';
  var x = shareableAttachment_(c, p.attachmentId, role);
  var emails = (Array.isArray(p.emails) ? p.emails : String(p.emails || '').split(/[,\s;]+/)).map(lc_).filter(String);
  if (!emails.length) throw new Error('أدخل بريد العضو الخارجي');
  emails.forEach(function (e) { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('بريد غير صحيح: ' + e); });
  if (p.expiresAt && (!isDateStr_(p.expiresAt) || p.expiresAt <= today_())) throw new Error('تاريخ انتهاء الوصول يجب أن يكون في المستقبل');
  var active = Db.find('Shares', function (s) { return s.attachmentId === x.a.id && (s.status === SHARE_STATUS.ACTIVE || s.status === SHARE_STATUS.PENDING); }).map(function (s) { return s.email; });
  var out = [];
  emails.forEach(function (email) {
    if (active.indexOf(email) >= 0) throw new Error(email + ' لديه وصول فعّال لهذا الملف مسبقاً');
    var rec = { id: uid_('SH'), attachmentId: x.a.id, objType: x.a.objType, objId: x.a.objId, entityId: x.entityId, email: email, role: role, expiresAt: p.expiresAt || '',
      permissionId: '', status: SHARE_STATUS.PENDING, error: '', createdAt: nowIso_(), createdBy: c.email, revokedAt: '', revokedBy: '' };
    if (PLATFORM === 'google') {
      try {
        var f = DriveApp.getFileById(x.a.fileId);
        if (role === 'write') f.addEditor(email); else f.addViewer(email);
        rec.status = SHARE_STATUS.ACTIVE; rec.permissionId = email;
      } catch (e) { rec.status = SHARE_STATUS.FAILED; rec.error = String(e && e.message || e).slice(0, 300); }
    } else {
      ExtShare.invite({ shareId: rec.id, path: x.a.fileId, email: email, role: role, expiresAt: rec.expiresAt, message: String(p.message || '').slice(0, 500) });
    }
    Db.insert('Shares', rec);
    audit_('مشاركة ملف مع عضو خارجي', 'Attachment', x.a.id, x.entityId, '', null, { name: x.a.name, email: email, role: role === 'write' ? 'تحرير' : 'عرض', expiresAt: rec.expiresAt });
    var o = clean_(rec); o.guidance = shareGuidance_(rec.error); out.push(o);
  });
  return { shares: out, async: PLATFORM === 'microsoft' };
};
API_.revokeShare = function (c, p) {
  var s = Db.get('Shares', p.id); if (!s) throw new Error('المشاركة غير موجودة');
  var x = shareableAttachment_(c, s.attachmentId, 'read');
  if (s.status === SHARE_STATUS.REVOKED) throw new Error('المشاركة ملغاة مسبقاً');
  revokeShare_(s, x.a, c.email, false);
  return clean_(s);
};
function revokeShare_(s, a, by, expired) {
  var patch = { status: expired ? SHARE_STATUS.EXPIRED : SHARE_STATUS.REVOKED, revokedAt: nowIso_(), revokedBy: by };
  if (s.status === SHARE_STATUS.ACTIVE || s.status === SHARE_STATUS.PENDING) {
    if (PLATFORM === 'google') {
      try { var f = DriveApp.getFileById(a.fileId); if (s.role === 'write') f.removeEditor(s.email); else f.removeViewer(s.email); }
      catch (e) { patch.error = 'تعذر الإلغاء في Drive: ' + String(e && e.message || e).slice(0, 200); patch.status = SHARE_STATUS.FAILED; }
    } else if (s.permissionId) ExtShare.revoke({ shareId: s.id, path: a.fileId, permissionId: s.permissionId });
  }
  Db.update('Shares', s, patch);
  audit_(expired ? 'انتهاء وصول عضو خارجي' : 'إلغاء وصول عضو خارجي', 'Attachment', a.id, s.entityId, '', { status: SHARE_STATUS.ACTIVE }, { email: s.email, status: patch.status });
}
/** نتيجة المشاركة الفعلية في نسخة Microsoft بعد حفظ البيانات: [{shareId, ok, permissionId, error}] */
function markShares_(results) {
  (results || []).forEach(function (r) {
    var s = Db.get('Shares', r.shareId); if (!s) return;
    if (r.kind === 'revoke') { if (!r.ok) Db.update('Shares', s, { error: 'تعذر الإلغاء في Microsoft: ' + String(r.error || '').slice(0, 200) }); return; }
    if (r.ok) Db.update('Shares', s, { status: SHARE_STATUS.ACTIVE, permissionId: r.permissionId || '', error: '' });
    else Db.update('Shares', s, { status: SHARE_STATUS.FAILED, error: String(r.error || 'تعذرت المشاركة').slice(0, 300) });
  });
}
/** يُلغى الوصول المنتهي تلقائياً (المهمة كل ساعة) — يعمل على المنصتين */
function expireShares_() {
  var t = today_();
  Db.find('Shares', function (s) { return s.status === SHARE_STATUS.ACTIVE && s.expiresAt && s.expiresAt < t; }).forEach(function (s) {
    var a = Db.get('Attachments', s.attachmentId); if (a) revokeShare_(s, a, 'system', true);
  });
}

/* ---------- تفضيلات العرض لكل مستخدم ---------- */
var PREF_KEYS = ['decisionCols'];
API_.savePrefs = function (c, p) {
  if (PREF_KEYS.indexOf(p.key) < 0) throw new Error('إعداد عرض غير معروف');
  var u = Db.get('Users', c.email, 'email'); if (!u) throw new Error('المستخدم غير موجود');
  var prefs = {}; try { prefs = JSON.parse(u.prefs || '{}') || {}; } catch (e) { prefs = {}; }
  if (p.value === null) delete prefs[p.key];
  else {
    if (!Array.isArray(p.value) || p.value.length > 60) throw new Error('إعداد الأعمدة غير صحيح');
    prefs[p.key] = p.value.map(function (x) { return String(x).replace(/[^\w.\-]/g, '').slice(0, 40); }).filter(String);
  }
  var json = JSON.stringify(prefs);
  if (json.length > 4000) throw new Error('إعدادات العرض كبيرة جداً');
  Db.update('Users', u, { prefs: json }); // تفضيل عرض شخصي: لا يغيّر أي بيانات
  return prefs;
};
function prefsOf_(c) { var u = Db.get('Users', c.email, 'email'); try { return JSON.parse((u && u.prefs) || '{}') || {}; } catch (e) { return {}; } }

/* ---------- أعضاء الجهة مع مؤشراتها (صفحة الأعضاء) ---------- */
API_.entityOverview = function (c, p) {
  var e = Db.get('Entities', p.entityId); if (!e) throw new Error('الجهة غير موجودة');
  if (!can_(c, e.id, 'decision.view') && !can_(c, e.id, 'meeting.view')) throw new Error('DENIED: لا تملك صلاحية على هذه الجهة');
  var decs = can_(c, e.id, 'decision.view') ? visibleDecisions_(c).filter(function (d) { return d.entityId === e.id; }) : [];
  var st = stats_(decs);
  var members = Db.find('Members', function (m) { return m.entityId === e.id && isTrue_(m.active) && !m.endDate; });
  var pos = {}; Db.all('Positions').forEach(function (x) { pos[x.id] = x; });
  var rows = members.map(function (m) {
    var mine = decs.filter(function (d) { return m.personId && splitList_(d.ownerIds).indexOf(m.personId) >= 0 || normAr_(d.owner).indexOf(normAr_(m.name)) >= 0; });
    var s = stats_(mine);
    return { id: m.id, personId: m.personId, name: m.name, position: (pos[m.positionId] || {}).name || m.position || '', sort: num_((pos[m.positionId] || {}).sort, 99), startDate: m.startDate || '',
      decisions: s.total, completed: s.completed, late: s.late, rate: s.completionRate };
  }).sort(function (a, b) { return a.sort - b.sort || a.name.localeCompare(b.name, 'ar'); });
  return { entity: { id: e.id, name: e.name, type: e.type, status: e.status || '' }, members: rows, memberCount: rows.length,
    meetings: Db.find('Meetings', function (m) { return m.entityId === e.id && !isTrue_(m.deleted) && canSeeMeeting_(c, m); }).length,
    decisions: st.total, completed: st.completed, late: st.late, completionRate: st.completionRate };
};
