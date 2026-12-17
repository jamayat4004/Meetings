/* ============================ محضر الاجتماع ============================
 * المحضر مرتبط بالاجتماع نفسه: بياناته، الحضور والمعتذرون والغائبون، بنود جدول الأعمال مع ملخص
 * المناقشة وحالتها لكل بند، والقرارات والتوصيات الصادرة عن كل بند، والملاحظات، والمرفقات، ووقت الانتهاء.
 * يُعتمد المحضر ممن يملك صلاحية الاعتماد؛ ولا يُعدَّل المحضر المعتمد إلا بعد إلغاء اعتماده بسبب مسجَّل.
 */
var MINUTES = { DRAFT: 'مسودة', APPROVED: 'معتمد' };
function userName_(email) { var u = email ? Db.get('Users', lc_(email), 'email') : null; return u ? u.name : (email || ''); }

API_.getMinutes = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  if (scope_(c, m.entityId) !== 'all') throw new Error('DENIED: المحضر متاح لمن يملك صلاحية على كامل الجهة');
  var M = maps_(), today = today_(), s = settings_();
  var pn = function (id) { var x = id ? Db.get('Persons', id) : null; return x ? x.name : ''; };
  var att = Db.find('Attachments', function (a) { return a.objType === 'Agenda' && !isTrue_(a.deleted); });
  var internal = can_(c, m.entityId, 'note.internal');
  var decisions = Db.find('Decisions', function (d) { return d.meetingId === m.id && !isTrue_(d.deleted) && canSeeDecision_(c, d); })
    .map(function (d) { return enrich_(d, today, s); })
    .sort(function (a, b) { return String(a.decisionNo).localeCompare(String(b.decisionNo), 'ar', { numeric: true }); });
  var agenda = Db.find('Agenda', function (a) { return a.meetingId === m.id; }).sort(function (a, b) { return num_(a.sort) - num_(b.sort); }).map(function (a) {
    var o = clean_(a);
    o.presenterName = pn(a.presenterId);
    o.decisions = decisions.filter(function (d) { return d.agendaItemId === a.id; });
    o.attachments = att.filter(function (f) { return f.objId === a.id && (!isTrue_(f.internal) || internal); }).map(function (f) { var x = clean_(f); delete x.fileId; x.hasFile = !!f.fileId; return x; });
    return o;
  });
  var linked = {}; agenda.forEach(function (a) { a.decisions.forEach(function (d) { linked[d.id] = 1; }); });
  var mo = clean_(m);
  mo.entityName = (M.ents[m.entityId] || {}).name || '';
  mo.chairName = pn(m.chairId) || m.chair; mo.secretaryName = pn(m.secretaryId) || m.secretary;
  mo.minutesApprovedByName = m.minutesApprovedBy ? userName_(m.minutesApprovedBy) : '';
  return {
    meeting: mo,
    attendees: Db.find('Attendees', function (a) { return a.meetingId === m.id; }).map(clean_),
    agenda: agenda,
    otherDecisions: decisions.filter(function (d) { return !linked[d.id]; }),
    meetingFiles: attachmentsFor_(c, 'Meeting', m.id, m.entityId),
    brand: brand_(),
    discussionStatuses: list_('list.discussionStatuses'),
    can: { edit: can_(c, m.entityId, 'meeting.edit') && m.minutesStatus !== MINUTES.APPROVED, approve: can_(c, m.entityId, 'decision.approve'), export: can_(c, m.entityId, 'data.export') || c.isOwner }
  };
};

/** حفظ المحضر: المناقشة وحالتها لكل بند، والحضور، والملخص، ووقت الانتهاء */
API_.saveMinutes = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  require_(c, m.entityId, 'meeting.edit');
  if (m.minutesStatus === MINUTES.APPROVED) throw new Error('LOCKED: المحضر معتمد؛ ألغِ اعتماده (بسبب مسجّل) قبل تعديله.');
  if (p.endTime && !/^\d{2}:\d{2}$/.test(p.endTime)) throw new Error('وقت الانتهاء غير صحيح');
  if (p.endTime && m.time && p.endTime <= m.time) throw new Error('وقت انتهاء الاجتماع يجب أن يكون بعد وقت بدايته');
  var ds = list_('list.discussionStatuses');
  var items = p.items || [];
  items.forEach(function (it) {
    var a = Db.get('Agenda', it.id); if (!a || a.meetingId !== m.id) throw new Error('بند غير موجود في هذا الاجتماع');
    if (it.discussionStatus && ds.indexOf(it.discussionStatus) < 0) throw new Error('حالة مناقشة غير صحيحة');
  });
  (p.attendance || []).forEach(function (x) {
    var a = Db.get('Attendees', x.id); if (!a || a.meetingId !== m.id) throw new Error('حاضر غير موجود في هذا الاجتماع');
    if (ATTENDANCE.indexOf(x.status) < 0) throw new Error('حالة حضور غير صحيحة');
  });
  var before = { summary: m.minutesSummary, endTime: m.endTime, items: [], attendance: [] }, after = { items: [], attendance: [] };
  items.forEach(function (it) {
    var a = Db.get('Agenda', it.id);
    var patch = { discussion: String(it.discussion || '').slice(0, 20000), discussionStatus: it.discussionStatus || '' };
    if (patch.discussion !== (a.discussion || '') || patch.discussionStatus !== (a.discussionStatus || '')) {
      before.items.push({ id: a.id, discussion: a.discussion, discussionStatus: a.discussionStatus });
      Db.update('Agenda', a, patch); after.items.push({ id: a.id, discussion: patch.discussion, discussionStatus: patch.discussionStatus });
    }
  });
  (p.attendance || []).forEach(function (x) {
    var a = Db.get('Attendees', x.id);
    if (a.status !== x.status || (a.note || '') !== String(x.note || '')) {
      before.attendance.push({ name: a.name, status: a.status, note: a.note });
      Db.update('Attendees', a, { status: x.status, note: String(x.note || '').slice(0, 300) }); after.attendance.push({ name: a.name, status: x.status, note: x.note || '' });
    }
  });
  var mp = { minutesSummary: String(p.summary || '').slice(0, 20000), minutesStatus: m.minutesStatus || MINUTES.DRAFT, updatedAt: nowIso_(), updatedBy: c.email };
  if (p.endTime !== undefined) mp.endTime = p.endTime || '';
  after.summary = mp.minutesSummary; after.endTime = mp.endTime;
  Db.update('Meetings', m, mp, p.version);
  audit_('تحديث محضر الاجتماع', 'Meeting', m.id, m.entityId, '', before, after);
  return clean_(m);
};

API_.approveMinutes = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  require_(c, m.entityId, 'decision.approve');
  if (m.minutesStatus === MINUTES.APPROVED) throw new Error('المحضر معتمد مسبقاً');
  if (m.status === 'ملغى') throw new Error('لا يُعتمد محضر اجتماع ملغى');
  var before = { minutesStatus: m.minutesStatus || MINUTES.DRAFT };
  Db.update('Meetings', m, { minutesStatus: MINUTES.APPROVED, minutesApprovedAt: nowIso_(), minutesApprovedBy: c.email }, p.version);
  audit_('اعتماد محضر الاجتماع', 'Meeting', m.id, m.entityId, '', before, { minutesStatus: MINUTES.APPROVED });
  notify_('request', usersWithPerm_(m.entityId, 'meeting.edit'), 'اعتُمد محضر الاجتماع رقم ' + m.meetingNo, (maps_().ents[m.entityId] || {}).name || '', 'm=' + m.id);
  return clean_(m);
};

API_.unapproveMinutes = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  require_(c, m.entityId, 'decision.approve');
  if (m.minutesStatus !== MINUTES.APPROVED) throw new Error('المحضر غير معتمد');
  var reason = String(p.reason || '').trim(); if (!reason) throw new Error('سبب إلغاء الاعتماد مطلوب');
  Db.update('Meetings', m, { minutesStatus: MINUTES.DRAFT, minutesApprovedAt: '', minutesApprovedBy: '' }, p.version);
  audit_('إلغاء اعتماد محضر الاجتماع', 'Meeting', m.id, m.entityId, '', { minutesStatus: MINUTES.APPROVED }, { minutesStatus: MINUTES.DRAFT, reason: reason });
  return clean_(m);
};
