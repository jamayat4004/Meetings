/**
 * Domain.gs — الجهات، الأعضاء، الاجتماعات، القرارات، الترابط بين القرارات والاجتماعات،
 * الاعتماد والطلبات، متابعة التنفيذ، الملاحظات، المرفقات، المهام الفرعية، سلة المحذوفات.
 */

/* ============================ أدوات القرارات ============================ */
function dueInfo_(d, today, s) {
  s = s || settings_();
  var near = num_(s.nearDueDays, 7), longOpen = num_(s.longOpenDays, 180), stale = num_(s.staleUpdateDays, 60);
  var st = d.execStatus || '';
  var closed = CLOSED_STATUSES.indexOf(st) >= 0;
  var r = { dueState: '', isOverdue: false, isLate: false, isNearDue: false, daysLeft: null, isOpen: !closed, isLongOpen: false, isStale: false };
  if (isDateStr_(d.targetDate)) r.daysLeft = daysBetween_(today, d.targetDate);
  if (st === 'مكتمل') {
    r.dueState = (isDateStr_(d.actualDate) && isDateStr_(d.targetDate) && d.actualDate > d.targetDate) ? 'أُنجز بعد الموعد' : 'أُنجز';
  } else if (st === 'ملغى') {
    r.dueState = 'ملغى';
  } else if (st === 'مؤجل بقرار من المجلس') {
    r.dueState = 'مؤجل';
  } else if (!isDateStr_(d.targetDate)) {
    r.dueState = 'بلا موعد مستهدف';
  } else if (d.targetDate < today) {
    r.dueState = 'تجاوز الموعد'; r.isOverdue = true;
  } else if (r.daysLeft <= near) {
    r.dueState = 'قريب الاستحقاق'; r.isNearDue = true;
  } else {
    r.dueState = 'ضمن الموعد';
  }
  // المتأخر = تجاوز الموعد المستهدف أو حالة تنفيذ "متأخر"، ولا يشمل أبداً المكتمل أو الملغى
  r.isLate = !closed && (r.isOverdue || st === 'متأخر');
  var mt = d.meetingId ? maps_().mtgs[d.meetingId] : null;
  var since = d.issueDate || (mt && mt.date) || (d.createdAt || '').slice(0, 10);
  if (!closed && isDateStr_(since) && daysBetween_(since, today) > longOpen) r.isLongOpen = true;
  var lu = (d.updatedAt || '').slice(0, 10) || since;
  if (!closed && isDateStr_(lu) && daysBetween_(lu, today) > stale) r.isStale = true;
  return r;
}

function maps_() {
  if (MEMO_.__maps) return MEMO_.__maps;
  var ents = {}, mtgs = {}, links = {};
  Db.all('Entities').forEach(function (e) { ents[e.id] = e; });
  Db.all('Meetings').forEach(function (m) { mtgs[m.id] = m; });
  Db.all('DecisionMeetings').forEach(function (l) { (links[l.decisionId] = links[l.decisionId] || []).push(l); });
  var atts = {}; Db.all('Attachments').forEach(function (a) { if (a.objType === 'Decision' && !isTrue_(a.deleted)) atts[a.objId] = (atts[a.objId] || 0) + 1; });
  MEMO_.__maps = { ents: ents, mtgs: mtgs, links: links, atts: atts };
  return MEMO_.__maps;
}

function enrich_(d, today, s) {
  var M = maps_();
  var o = clean_(d);
  var m = M.mtgs[d.meetingId];
  o.entityName = (M.ents[d.entityId] || {}).name || '';
  o.meetingDate = m ? m.date : '';
  o.year = (d.issueDate || o.meetingDate || '').slice(0, 4);
  o.progressNum = d.execStatus === 'مكتمل' ? 100 : num_(d.progress, 0); // القرار المكتمل يُعرض 100% (القيمة المخزنة لا تتغير)
  o.due = dueInfo_(d, today || today_(), s);
  var ls = (M.links[d.id] || []);
  o.discussedCount = ls.filter(function (l) { return l.kind !== 'اجتماع الإصدار'; }).length;
  o.minutesLink = m ? (m.minutesLink || '') : '';
  o.minutesStatus = m ? (m.minutesStatus || '') : '';
  o.meetingCycle = m ? (m.cycleNo || '') : '';
  o.meetingType = m ? (m.meetingType || '') : '';
  o.attachmentsCount = M.atts[d.id] || 0;
  var dt0 = d.issueDate || o.meetingDate;
  o.ageDays = dt0 ? Math.max(0, Math.floor((new Date(today || today_()) - new Date(dt0)) / 86400000)) : ''; // عمر القرار بالأيام منذ صدوره
  delete o.importRaw;
  return o;
}

function decisionLabel_(d) { return (d.decisionNo ? 'قرار رقم ' + d.decisionNo : 'قرار') + ' — ' + String(d.text || '').slice(0, 80); }

function usersWithPerm_(entityId, perm) {
  var roles = {};
  Db.all('Roles').forEach(function (r) { roles[r.id] = r; });
  var active = {};
  Db.all('Users').forEach(function (u) { if (u.status === 'نشط') active[lc_(u.email)] = true; });
  var out = {};
  Db.find('UserRoles', function (ur) { return ur.entityId === entityId; }).forEach(function (ur) {
    var role = roles[ur.roleId]; if (!role) return;
    var e = lc_(ur.email); if (!active[e]) return;
    var has = splitList_(role.perms).concat(splitList_(ur.extraPerms)).indexOf(perm) >= 0 && splitList_(ur.deniedPerms).indexOf(perm) < 0;
    if (has) out[e] = true;
  });
  return Object.keys(out);
}

function logUpdate_(c, decisionId, kind, from, to, text, meetingId) {
  Db.insert('Updates', { id: uid_('U'), decisionId: decisionId, kind: kind, fromValue: from === undefined ? '' : from, toValue: to === undefined ? '' : to, text: text || '', meetingId: meetingId || '', at: nowIso_(), by: c.email });
}

function validateDecisionFields_(p) {
  if (p.execStatus && EXEC_STATUSES.indexOf(p.execStatus) < 0) throw new Error('حالة تنفيذ غير معتمدة: ' + p.execStatus);
  if (p.priority && PRIORITIES.indexOf(p.priority) < 0) throw new Error('درجة أولوية غير معتمدة: ' + p.priority);
  if (p.itemType && ITEM_TYPES.indexOf(p.itemType) < 0) throw new Error('نوع بند غير معتمد: ' + p.itemType);
  ['issueDate', 'startDate', 'targetDate', 'actualDate'].forEach(function (k) {
    if (p[k] && !isDateStr_(p[k])) throw new Error('صيغة التاريخ غير صحيحة في ' + k + ' (المطلوب YYYY-MM-DD)');
  });
  if (p.progress !== undefined && p.progress !== '') {
    var n = Number(p.progress);
    if (isNaN(n) || n < 0 || n > 100) throw new Error('نسبة الإنجاز يجب أن تكون بين 0 و100');
  }
  var cf = Db.all('CustomFields').filter(function (f) { return isTrue_(f.active) && isTrue_(f.required); });
  if (p.custom !== undefined) {
    var cu = typeof p.custom === 'string' ? JSON.parse(p.custom || '{}') : (p.custom || {});
    cf.forEach(function (f) { if (!String(cu[f.key] || '').trim()) throw new Error('الحقل الإضافي مطلوب: ' + f.label); });
  }
}

function dedupKey_(entityId, cycleNo, meetingNo, decisionNo) {
  if (!String(decisionNo || '').trim()) return '';
  return [entityId, normAr_(cycleNo), normAr_(meetingNo), normAr_(decisionNo)].join('|');
}

function findSimilar_(entityId, text, excludeId, threshold) {
  threshold = threshold || 0.8;
  var n = normAr_(text);
  var close = function (t) { return normAr_(t) === n || similarity_(t, text) >= threshold; };
  // المقارنة بالنص الحالي وبجميع النسخ السابقة المعتمدة للقرار
  var byVersion = {};
  Db.all('DecisionVersions').forEach(function (v) { if (close(v.text)) byVersion[v.decisionId] = true; });
  return Db.find('Decisions', function (d) {
    return d.entityId === entityId && !isTrue_(d.deleted) && d.id !== excludeId && (close(d.text) || byVersion[d.id]);
  });
}

/* ============================ الإشعارات ============================ */
function notify_(type, emails, title, body, link) {
  var s = settings_();
  if (type && !isTrue_(s['notify.' + type])) return 0;
  var c = MEMO_.__ctx;
  var uniq = {};
  emails.map(lc_).filter(String).forEach(function (e) { if (!c || e !== c.email) uniq[e] = true; });
  var list = Object.keys(uniq).filter(function (e) { var u = Db.get('Users', e, 'email'); return u && u.status === 'نشط'; });
  if (!list.length) return 0;
  if (isTrue_(s['notify.inApp'])) {
    Db.insertMany('Notifications', list.map(function (e) {
      return { id: uid_('N'), email: e, title: title, body: body || '', link: link || '', read: 'FALSE', at: nowIso_() };
    }));
  }
  if (isTrue_(s['notify.email'])) {
    var url = s.webAppUrl || '';
    var br = brand_(), oi = orgInfo_(), footer = [s.orgName, oi.phone, oi.email, oi.website].filter(String).join(' · ');
    list.forEach(function (e) {
      // طابور البريد: يُسجَّل كل إشعار بحالته (بانتظار الإرسال/مرسلة/فاشلة) ويُمنع تكرار الإشعار نفسه في اليوم نفسه
      enqueueMail_(e, '[' + (s.orgName || 'نظام الاجتماعات') + '] ' + title,
        '<div dir="rtl" style="font-family:Tahoma,Arial;font-size:14px;line-height:1.8">' +
        '<div style="background:' + br.color + ';color:#fff;padding:8px 12px;border-radius:6px 6px 0 0"><b>' + esc_(s.orgName || '') + '</b></div>' +
        '<h3 style="color:' + br.color + '">' + esc_(title) + '</h3><div>' + esc_(body || '').replace(/\n/g, '<br>') + '</div>' +
        (url ? '<p><a style="color:' + (br.accent || br.color) + '" href="' + url + (link ? '?' + link : '') + '">فتح في النظام</a></p>' : '') +
        (footer ? '<p style="color:#777;font-size:12px;border-top:1px solid #ddd;padding-top:6px">' + esc_(footer) + '</p>' : '') + '</div>',
        (type || 'general') + '|' + title + '|' + (link || ''));
    });
  }
  return list.length;
}
function esc_(s) { return String(s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }

/* ============================ الجهات والأعضاء ============================ */
API_.listEntities = function (c) {
  return Db.all('Entities').filter(function (e) { return c.isOwner || c.ent[e.id] || (c.isAdmin && adminCanEntity_(c, e.id)); }).map(clean_);
};

API_.saveEntity = function (c, p) {
  if (!c.isOwner && !(c.isAdmin && adminCanEntity_(c, p.id || '*new'))) requireOwner_(c);
  if (!String(p.name || '').trim()) throw new Error('اسم الجهة مطلوب');
  if (ENTITY_TYPES.indexOf(p.type) < 0) throw new Error('نوع الجهة غير صحيح');
  var dup = Db.first('Entities', function (e) { return normAr_(e.name) === normAr_(p.name) && e.id !== p.id; });
  if (dup) throw new Error('توجد جهة بالاسم نفسه');
  if (p.id) {
    var e = Db.get('Entities', p.id); if (!e) throw new Error('الجهة غير موجودة');
    var before = clean_(e);
    Db.update('Entities', e, Object.assign({ name: p.name.trim(), type: p.type, sort: p.sort || e.sort, active: p.active === false ? 'FALSE' : 'TRUE' }, formation_(p, e.id)), p.version);
    audit_('تعديل جهة', 'Entity', e.id, e.id, '', before, e);
    return clean_(e);
  }
  var nid = uid_('E');
  var n = Db.insert('Entities', Object.assign({ id: nid, name: p.name.trim(), type: p.type, sort: String(Db.all('Entities').length + 1), active: 'TRUE', createdAt: nowIso_(), createdBy: c.email, version: '1' }, formation_(p, nid)));
  audit_('إضافة جهة', 'Entity', n.id, n.id, '', null, n);
  return clean_(n);
};

/** بيانات التشكيل: الجهة التابعة لها، الحالة، فترة التشكيل، الرئيس والأمين من سجل الأشخاص */
function formation_(p, selfId) {
  var o = { status: ENTITY_STATUSES.indexOf(p.status) >= 0 ? p.status : 'نشطة' };
  if (!validDate_(p.formedFrom) || !validDate_(p.formedTo)) throw new Error('تاريخ التشكيل غير صحيح');
  if (p.formedFrom && p.formedTo && p.formedTo < p.formedFrom) throw new Error('تاريخ نهاية التشكيل قبل تاريخ بدايته');
  o.formedFrom = p.formedFrom || ''; o.formedTo = p.formedTo || '';
  var parent = p.parentId || '';
  if (parent) {
    if (parent === selfId) throw new Error('لا يمكن أن تتبع الجهة نفسها');
    var seen = {}, x = Db.get('Entities', parent);
    if (!x) throw new Error('الجهة التابعة لها غير موجودة');
    while (x && x.parentId && !seen[x.id]) { seen[x.id] = 1; if (x.parentId === selfId) throw new Error('هذا الاختيار يجعل التبعية دائرية'); x = Db.get('Entities', x.parentId); }
  }
  o.parentId = parent;
  ['chairPersonId', 'secretaryPersonId'].forEach(function (k) {
    if (p[k] && !Db.get('Persons', p[k])) throw new Error('الشخص المختار غير موجود في سجل الأشخاص');
    o[k] = p[k] || '';
  });
  if (o.chairPersonId && o.chairPersonId === o.secretaryPersonId) throw new Error('لا يكون الرئيس والأمين الشخص نفسه');
  return o;
}

API_.getEntity = function (c, p) {
  var e = Db.get('Entities', p.id); if (!e) throw new Error('الجهة غير موجودة');
  if (!c.isOwner && !c.ent[e.id]) throw new Error('DENIED: لا تملك صلاحية على هذه الجهة');
  var members = can_(c, e.id, 'meeting.view') || can_(c, e.id, 'members.manage') ?
    Db.find('Members', function (m) { return m.entityId === e.id && isTrue_(m.active); }).map(clean_) : [];
  var past = can_(c, e.id, 'meeting.view') || can_(c, e.id, 'members.manage') ?
    Db.find('Members', function (m) { return m.entityId === e.id && !isTrue_(m.active); }).map(clean_) : [];
  var pn = function (id) { var x = id ? Db.get('Persons', id) : null; return x ? x.name : ''; };
  var out = clean_(e); out.chairName = pn(e.chairPersonId); out.secretaryName = pn(e.secretaryPersonId);
  out.parentName = e.parentId ? (Db.get('Entities', e.parentId) || {}).name || '' : '';
  return { entity: out, members: members, pastMembers: past, canManage: can_(c, e.id, 'members.manage'), canEdit: c.isOwner || (c.isAdmin && adminCanEntity_(c, e.id)) };
};

API_.saveMember = function (c, p) {
  require_(c, p.entityId, 'members.manage');
  // العضو يُختار من سجل الأشخاص الموحد؛ الاسم والبريد يُؤخذان منه ولا يُكتبان يدوياً
  var person = p.personId ? Db.get('Persons', p.personId) : null;
  if (p.personId && !person) throw new Error('الشخص المختار غير موجود في سجل الأشخاص');
  if (!person && String(p.name || '').trim()) person = ensurePerson_(p.name, p.email, p.position, '', c.email); // توافق مع الإدخال بالاسم
  var name = person ? person.name : String(p.name || '').trim();
  if (!name) throw new Error('اختر العضو من سجل الأشخاص');
  var pos = p.positionId ? Db.get('Positions', p.positionId) : null;
  if (p.positionId && !pos) throw new Error('الصفة المختارة غير موجودة');
  if (!pos && String(p.position || '').trim()) pos = Db.get('Positions', ensureLookup_('Positions', p.position, c.email)); // صفة مكتوبة نصاً تُضاف إلى جدول الصفات
  var vals = { name: name, email: person ? person.email : lc_(p.email), position: pos ? pos.name : (p.position || ''), positionId: pos ? pos.id : '', personId: person ? person.id : '' };
  if (person) {
    var dupM = Db.first('Members', function (m) { return m.entityId === p.entityId && m.personId === person.id && isTrue_(m.active) && m.id !== p.id; });
    if (dupM) throw new Error(person.name + ' عضو في هذه الجهة مسبقاً');
  }
  if (p.id) {
    var m = Db.get('Members', p.id); if (!m || m.entityId !== p.entityId) throw new Error('العضو غير موجود');
    var before = clean_(m), histReason = '';
    if (m.endDate || !isTrue_(m.active)) histReason = requireHistory_(c, p.entityId, p.historyReason, 'العضوية المنتهية'); // سجل تاريخي محمي
    vals.active = p.active === false ? 'FALSE' : 'TRUE';
    if (p.startDate !== undefined) { if (!validDate_(p.startDate)) throw new Error('تاريخ بداية العضوية غير صحيح'); vals.startDate = p.startDate || ''; }
    if (p.active === false && !m.endDate) vals.endDate = today_();
    Db.update('Members', m, vals);
    if (histReason) historyAudit_('عضوية سابقة', 'Member', m.id, p.entityId, before, clean_(m), histReason);
    else audit_(p.active === false ? 'إزالة عضو' : 'تعديل عضو', 'Member', m.id, p.entityId, '', before, m);
    return clean_(m);
  }
  if (!validDate_(p.startDate)) throw new Error('تاريخ بداية العضوية غير صحيح');
  vals.id = uid_('M'); vals.entityId = p.entityId; vals.active = 'TRUE'; vals.startDate = p.startDate || ''; vals.endDate = '';
  var n = Db.insert('Members', vals);
  audit_('إضافة عضو', 'Member', n.id, p.entityId, '', null, n);
  return clean_(n);
};

/* ============================ الاجتماعات ============================ */
API_.listMeetings = function (c, p) {
  var M = maps_();
  var q = normAr_(p.q || '');
  var out = Db.all('Meetings').filter(function (m) {
    if (isTrue_(m.deleted) || !canSeeMeeting_(c, m)) return false;
    if (p.entityId && m.entityId !== p.entityId) return false;
    if (p.from && m.date < p.from) return false;
    if (p.to && m.date > p.to) return false;
    if (p.year && String(m.date).slice(0, 4) !== String(p.year)) return false;
    if (p.cycleNo && normAr_(m.cycleNo) !== normAr_(p.cycleNo)) return false;
    if (p.when === 'upcoming' && m.date < today_()) return false;
    if (p.when === 'past' && m.date >= today_()) return false;
    if (q && normAr_([m.meetingNo, m.location, m.chair, m.notes, m.agendaText, (M.ents[m.entityId] || {}).name].join(' ')).indexOf(q) < 0) return false;
    return true;
  }).map(function (m) {
    var o = clean_(m);
    o.entityName = (M.ents[m.entityId] || {}).name || '';
    if (!o.chair && m.chairId) o.chair = (Db.get('Persons', m.chairId) || {}).name || '';
    if (!o.secretary && m.secretaryId) o.secretary = (Db.get('Persons', m.secretaryId) || {}).name || '';
    var decs = Db.find('Decisions', function (d) { return d.meetingId === m.id && !isTrue_(d.deleted) && canSeeDecision_(c, d); });
    o.decisionsCount = decs.length;
    // موضوعات الاجتماع: بنود جدول الأعمال ثم موضوعات القرارات، دون تكرار
    var seen = {}, topics = [];
    var add = function (t, kind, id) { t = String(t || '').trim(); var k = normAr_(t).slice(0, 80); if (!t || seen[k]) return; seen[k] = 1; topics.push({ title: t.length > 160 ? t.slice(0, 160) + '…' : t, kind: kind, id: id || '' }); };
    if (scope_(c, m.entityId) === 'all') Db.find('Agenda', function (a) { return a.meetingId === m.id; }).sort(function (a, b) { return num_(a.sort) - num_(b.sort); }).forEach(function (a) { add(a.title, 'بند'); });
    decs.sort(function (a, b) { return String(a.decisionNo).localeCompare(String(b.decisionNo), 'ar', { numeric: true }); }).forEach(function (d) { add(d.subject || d.text, d.itemType || 'قرار', d.id); });
    o.topics = topics;
    return o;
  });
  out.sort(function (a, b) { return (b.date || '').localeCompare(a.date || '') || String(b.meetingNo).localeCompare(String(a.meetingNo), 'ar', { numeric: true }); });
  return out;
};

API_.calendar = function (c, p) {
  return API_.listMeetings(c, { from: p.from, to: p.to, entityId: p.entityId }).map(function (m) {
    return { id: m.id, date: m.date, time: m.time, entityName: m.entityName, meetingNo: m.meetingNo, mode: m.mode };
  });
};

API_.getMeeting = function (c, p) {
  var m = requireMeeting_(c, p.id);
  var today = today_(), s = settings_(), M = maps_();
  var full = scope_(c, m.entityId) === 'all';
  var decisions = Db.find('Decisions', function (d) { return d.meetingId === m.id && !isTrue_(d.deleted) && canSeeDecision_(c, d); })
    .map(function (d) { return enrich_(d, today, s); })
    .sort(function (a, b) { return String(a.decisionNo).localeCompare(String(b.decisionNo), 'ar', { numeric: true }); });
  var discussed = full ? Db.find('DecisionMeetings', function (l) { return l.meetingId === m.id && l.kind !== 'اجتماع الإصدار'; }).map(function (l) {
    var d = Db.get('Decisions', l.decisionId);
    if (!d || isTrue_(d.deleted) || !canSeeDecision_(c, d)) return null;
    return { link: clean_(l), decision: rediscussView_(c, d, today, s) };
  }).filter(Boolean) : [];
  var agenda = full ? Db.find('Agenda', function (a) { return a.meetingId === m.id; }).sort(function (a, b) { return num_(a.sort) - num_(b.sort); }).map(function (a) {
    var o = clean_(a);
    if (a.decisionId) { var d = Db.get('Decisions', a.decisionId); if (d && !isTrue_(d.deleted) && canSeeDecision_(c, d)) o.decision = rediscussView_(c, d, today, s); }
    return o;
  }) : [];
  var o = clean_(m);
  o.entityName = (M.ents[m.entityId] || {}).name || '';
  return {
    meeting: o,
    attendees: full ? Db.find('Attendees', function (a) { return a.meetingId === m.id; }).map(clean_) : [],
    agenda: agenda,
    decisions: decisions,
    discussed: discussed,
    attachments: attachmentsFor_(c, 'Meeting', m.id, m.entityId),
    notes: notesFor_(c, 'Meeting', m.id, m.entityId),
    prepSnapshots: full ? Db.find('PrepReports', function (r) { return r.meetingId === m.id; }).map(function (r) { return { id: r.id, generatedAt: r.generatedAt, generatedBy: r.generatedBy, trigger: r.trigger }; }) : [],
    can: permsFor_(c, m.entityId)
  };
};

/** عرض مختصر للقرار عند إعادة مناقشته: النص الأصلي المعتمد، الحالة، النسبة، آخر ملاحظات المسؤول */
function rediscussView_(c, d, today, s) {
  var o = enrich_(d, today, s);
  var v1 = Db.find('DecisionVersions', function (v) { return v.decisionId === d.id && v.status === APPROVAL.APPROVED; })
    .sort(function (a, b) { return num_(a.versionNo) - num_(b.versionNo); })[0];
  o.originalText = v1 ? v1.text : d.text;
  var owners = splitList_(d.ownerEmails).map(lc_);
  // الأحدث أولاً (مع الحفاظ على ترتيب الإدخال عند تساوي الوقت)
  var latest = function (list) { return list.map(function (x, i) { return [x, i]; }).sort(function (a, b) { return b[0].at.localeCompare(a[0].at) || b[1] - a[1]; }).map(function (x) { return x[0]; }); };
  var notes = latest(Db.find('Notes', function (n) { return n.objType === 'Decision' && n.objId === d.id && !isTrue_(n.deleted) && !isTrue_(n.internal); }));
  var ownerNote = notes.filter(function (n) { return owners.indexOf(lc_(n.by)) >= 0; })[0] || notes[0] || null;
  var upd = latest(Db.find('Updates', function (u) { return u.decisionId === d.id && u.text && ['إنشاء', 'اعتماد', 'ربط باجتماع', 'علاقة بقرار سابق', 'ملاحظة داخلية'].indexOf(u.kind) < 0; }))[0];
  o.lastOwnerNote = ownerNote ? { text: ownerNote.text, at: ownerNote.at, by: ownerNote.by } : (upd ? { text: upd.text, at: upd.at, by: upd.by } : null);
  return o;
}

function permsFor_(c, entityId) {
  var r = {};
  PERM_KEYS.forEach(function (k) { r[k] = can_(c, entityId, k); });
  r.scope = scope_(c, entityId);
  r.isOwner = c.isOwner;
  return r;
}

API_.saveMeeting = function (c, p) {
  var isNew = !p.id;
  var entityId = p.entityId;
  if (!Db.get('Entities', entityId)) throw new Error('الجهة غير موجودة');
  require_(c, entityId, isNew ? 'meeting.add' : 'meeting.edit');
  if (!isDateStr_(p.date)) throw new Error('تاريخ الاجتماع مطلوب بصيغة صحيحة');
  if (!String(p.meetingNo || '').trim()) throw new Error('رقم الاجتماع مطلوب');
  if (p.mode && MEETING_MODES.indexOf(p.mode) < 0) throw new Error('نوع مكان الاجتماع غير صحيح');
  if (p.meetingType && list_('list.meetingTypes').indexOf(p.meetingType) < 0) throw new Error('نوع الاجتماع غير موجود في القائمة');
  if (p.status && list_('list.meetingStatuses').indexOf(p.status) < 0) throw new Error('حالة الاجتماع غير موجودة في القائمة');
  if (p.time && !/^\d{2}:\d{2}$/.test(p.time)) throw new Error('وقت البداية غير صحيح');
  if (p.endTime && !/^\d{2}:\d{2}$/.test(p.endTime)) throw new Error('وقت النهاية غير صحيح');
  if (p.time && p.endTime && p.endTime <= p.time) throw new Error('وقت النهاية يجب أن يكون بعد وقت البداية');
  // الرئيس والأمين من سجل الأشخاص (يُحفظ المعرّف، والاسم للعرض فقط)
  var per = {};
  ['chairId', 'secretaryId'].forEach(function (k) {
    if (!p[k]) return;
    var x = Db.get('Persons', p[k]); if (!x) throw new Error('الشخص المختار غير موجود في سجل الأشخاص');
    per[k] = x;
  });
  if (p.chairId && p.chairId === p.secretaryId) throw new Error('لا يكون رئيس الاجتماع وأمينه الشخص نفسه');
  // التحقق من الحضور وجدول الأعمال قبل أي كتابة حتى لا يُحفظ اجتماع ناقص عند الخطأ
  if (p.attendees) checkAttendees_(p.attendees);
  if (p.agenda) checkAgenda_(p.agenda);
  var dup = Db.first('Meetings', function (m) {
    return !isTrue_(m.deleted) && m.entityId === entityId && m.id !== p.id && normAr_(m.cycleNo) === normAr_(p.cycleNo || '') && normAr_(m.meetingNo) === normAr_(p.meetingNo);
  });
  if (dup) throw new Error('DUPLICATE: يوجد اجتماع بالرقم نفسه في الدورة نفسها لهذه الجهة (بتاريخ ' + dup.date + ').');
  var fields = {
    entityId: entityId, cycleNo: String(p.cycleNo || '').trim(), meetingNo: String(p.meetingNo).trim(), date: p.date, time: p.time || '',
    mode: p.mode || '', location: p.location || '', onlineLink: p.onlineLink || '',
    chair: per.chairId ? per.chairId.name : (p.chairId === undefined ? p.chair || '' : ''), secretary: per.secretaryId ? per.secretaryId.name : (p.secretaryId === undefined ? p.secretary || '' : ''),
    chairId: p.chairId || '', secretaryId: p.secretaryId || '', meetingType: p.meetingType || '', endTime: p.endTime || '',
    agendaText: p.agendaText || '', agendaLink: String(p.agendaLink || '').trim(), minutesLink: p.minutesLink || '', notes: p.notes || '', status: p.status || (p.date >= today_() ? 'مجدول' : 'منعقد')
  };
  ['onlineLink', 'minutesLink', 'agendaLink'].forEach(function (k) { if (fields[k] && !/^https:\/\//i.test(fields[k])) throw new Error('الروابط يجب أن تبدأ بـ https://'); });
  var m, histReason = '';
  if (!isNew) {
    var m0 = Db.get('Meetings', p.id);
    if (m0 && !isTrue_(m0.deleted) && isHistoricalMeeting_(m0) && meetingChanged_(m0, fields, p))
      histReason = requireHistory_(c, m0.entityId, p.historyReason, 'بيانات هذا الاجتماع السابق');
  }
  if (isNew) {
    fields.id = uid_('MT'); fields.createdAt = nowIso_(); fields.createdBy = c.email; fields.updatedAt = fields.createdAt; fields.updatedBy = c.email; fields.version = '1'; fields.deleted = 'FALSE';
    m = Db.insert('Meetings', fields);
    audit_('إضافة اجتماع', 'Meeting', m.id, entityId, '', null, m);
  } else {
    m = Db.get('Meetings', p.id);
    if (!m || isTrue_(m.deleted)) throw new Error('الاجتماع غير موجود');
    if (m.entityId !== entityId) require_(c, m.entityId, 'meeting.edit');
    var before = clean_(m);
    fields.updatedAt = nowIso_(); fields.updatedBy = c.email;
    Db.update('Meetings', m, fields, p.version);
    var df = diff_(before, m);
    if (df.changed) { if (histReason) historyAudit_('اجتماع', 'Meeting', m.id, entityId, df.before, df.after, histReason); else audit_('تعديل اجتماع', 'Meeting', m.id, entityId, '', df.before, df.after); }
  }
  if (p.attendees) saveAttendees_(c, m, p.attendees);
  if (p.agenda) saveAgenda_(c, m, p.agenda);
  if (isNew) {
    // التقرير التحضيري التلقائي عند تحديد اجتماع جديد
    var rep = buildPrepReport_(c, m.id);
    Db.insert('PrepReports', { id: uid_('PR'), meetingId: m.id, generatedAt: rep.generatedAt, generatedBy: c.email, trigger: 'تلقائي عند إنشاء الاجتماع', data: JSON.stringify(rep) });
    var recips = usersWithPerm_(entityId, 'meeting.edit').concat(usersWithPerm_(entityId, 'decision.approve'));
    notify_('prepReport', recips, 'التقرير التحضيري جاهز: ' + (maps_().ents[entityId] || {}).name + ' — اجتماع ' + m.meetingNo,
      'القرارات المفتوحة: ' + rep.summary.remaining + '، المتأخرة: ' + rep.summary.late + '، نسبة الإنجاز: ' + rep.summary.completionRate + '%', 'm=' + m.id + '&prep=1');
  }
  return clean_(m);
};

/** هل يغيّر الطلب شيئاً فعلاً في الاجتماع أو حضوره أو جدول أعماله؟ (فتح النموذج وحفظه دون تغيير لا يُعد تعديلاً تاريخياً) */
function meetingChanged_(m, fields, p) {
  var changed = Object.keys(fields).some(function (k) {
    var a = String(m[k] === undefined ? '' : m[k]), b = String(fields[k] === undefined ? '' : fields[k]);
    if (a === b || (k === 'status' && !p.status)) return false;
    if ((k === 'agendaLink' || k === 'minutesLink') && !a) return false; // إضافة رابط ناقص لا تُعد تعديلاً تاريخياً
    return true;
  });
  if (changed) return true;
  if (p.attendees) {
    var cur = Db.find('Attendees', function (a) { return a.meetingId === m.id; }).map(function (a) { return [a.personId || a.name, a.status, a.note || ''].join('|'); });
    var nw = p.attendees.filter(function (a) { return a.personId || String(a.name || '').trim(); }).map(function (a) { return [a.personId || String(a.name).trim(), a.status || 'مدعو', String(a.note || '').slice(0, 300)].join('|'); });
    if (cur.join('\n') !== nw.join('\n')) return true;
  }
  if (p.agenda) {
    var ca = Db.find('Agenda', function (a) { return a.meetingId === m.id; }).sort(function (a, b) { return num_(a.sort) - num_(b.sort); }).map(function (a) { return [a.title, a.description || '', a.presenterId || ''].join('|'); });
    var na = p.agenda.filter(function (a) { return String(a.title || '').trim(); }).map(function (a) { return [a.title.trim(), a.description !== undefined ? String(a.description).slice(0, 4000) : '', a.presenterId || ''].join('|'); });
    if (ca.join('\n') !== na.join('\n')) return true;
  }
  return false;
}

function checkAttendees_(list) {
  var seen = {};
  list.forEach(function (a) {
    if (a.status && ATTENDANCE.indexOf(a.status) < 0) throw new Error('حالة حضور غير صحيحة: ' + a.status);
    if (!a.personId) return;
    var x = Db.get('Persons', a.personId); if (!x) throw new Error('شخص غير موجود في قائمة الحضور');
    if (seen[x.id]) throw new Error(x.name + ' مكرر في قائمة الحضور'); seen[x.id] = 1;
  });
}
function checkAgenda_(list) {
  var ds = list_('list.discussionStatuses');
  list.forEach(function (a) {
    if (a.presenterId && !Db.get('Persons', a.presenterId)) throw new Error('مقدم البند غير موجود في سجل الأشخاص');
    if (a.discussionStatus && ds.indexOf(a.discussionStatus) < 0) throw new Error('حالة مناقشة غير صحيحة: ' + a.discussionStatus);
  });
}

/** صفة الشخص في جهة الاجتماع يوم انعقاده */
function positionAt_(m, person) {
  if (!person) return '';
  var ms = Db.find('Members', function (x) { return x.entityId === m.entityId && x.personId === person.id && memberAt_(x, m.date || today_()); })[0];
  if (!ms) return '';
  var pos = ms.positionId ? Db.get('Positions', ms.positionId) : null;
  return pos ? pos.name : (ms.position || '');
}

function saveAttendees_(c, m, list) {
  var sh = sheet_('Attendees');
  var existing = Db.find('Attendees', function (a) { return a.meetingId === m.id; });
  var before = existing.map(clean_);
  // إعادة كتابة القائمة: تفريغ الصفوف السابقة (دون حذف صفوف تخص اجتماعات أخرى)
  existing.forEach(function (a) { sh.getRange(a._row, 1, 1, SCHEMA.Attendees.length).setValues([SCHEMA.Attendees.map(function () { return ''; })]); });
  delete MEMO_.Attendees;
  var seen = {};
  var rows = list.filter(function (a) { return a.personId || String(a.name || '').trim(); }).map(function (a) {
    if (a.status && ATTENDANCE.indexOf(a.status) < 0) throw new Error('حالة حضور غير صحيحة: ' + a.status);
    var x = a.personId ? Db.get('Persons', a.personId) : null;
    if (a.personId && !x) throw new Error('شخص غير موجود في قائمة الحضور');
    if (x) { if (seen[x.id]) throw new Error(x.name + ' مكرر في قائمة الحضور'); seen[x.id] = 1; }
    var prevA = x ? before.filter(function (b) { return b.personId === x.id; })[0] : null;
    return { id: uid_('AT'), meetingId: m.id, name: x ? (prevA ? prevA.name : x.name) : a.name.trim(), email: x ? x.email : lc_(a.email), status: a.status || 'مدعو', personId: x ? x.id : '', note: String(a.note || '').slice(0, 300),
      position: prevA && prevA.position ? prevA.position : positionAt_(m, x) }; // الاسم والصفة كما كانا وقت الاجتماع
  });
  Db.insertMany('Attendees', rows);
  if (JSON.stringify(before.map(function (x) { return [x.name, x.status]; })) !== JSON.stringify(rows.map(function (x) { return [x.name, x.status]; })))
    audit_('تحديث الحضور', 'Meeting', m.id, m.entityId, '', before, rows);
}

function saveAgenda_(c, m, list) {
  var sh = sheet_('Agenda');
  var existing = Db.find('Agenda', function (a) { return a.meetingId === m.id; });
  var before = existing.map(clean_);
  existing.forEach(function (a) { sh.getRange(a._row, 1, 1, SCHEMA.Agenda.length).setValues([SCHEMA.Agenda.map(function () { return ''; })]); });
  delete MEMO_.Agenda;
  var old = {}; before.forEach(function (a) { old[a.id] = a; });
  var ds = list_('list.discussionStatuses');
  var rows = list.filter(function (a) { return String(a.title || '').trim(); }).map(function (a, i) {
    var o = (a.id && old[a.id]) || {};
    if (a.presenterId && !Db.get('Persons', a.presenterId)) throw new Error('مقدم البند غير موجود في سجل الأشخاص');
    var st = a.discussionStatus !== undefined ? a.discussionStatus : (o.discussionStatus || '');
    if (st && ds.indexOf(st) < 0) throw new Error('حالة مناقشة غير صحيحة: ' + st);
    return { id: (a.id && old[a.id]) ? a.id : uid_('AG'), meetingId: m.id, sort: String(i + 1), title: a.title.trim(), decisionId: a.decisionId || '', source: a.source || 'يدوي', note: a.note || '',
      description: a.description !== undefined ? String(a.description).slice(0, 4000) : (o.description || ''),
      presenterId: a.presenterId !== undefined ? a.presenterId || '' : (o.presenterId || ''),
      discussion: a.discussion !== undefined ? String(a.discussion).slice(0, 20000) : (o.discussion || ''),
      discussionStatus: st };
  });
  Db.insertMany('Agenda', rows);
  // كل بند مرتبط بقرار سابق يُسجَّل في سجل الاجتماعات المرتبطة بالقرار دون إنشاء قرار مكرر
  rows.forEach(function (a) { if (a.decisionId) ensureLink_(c, a.decisionId, m.id, 'مدرج على جدول الأعمال', '', ''); });
  if (JSON.stringify(before.map(function (x) { return x.title; })) !== JSON.stringify(rows.map(function (x) { return x.title; })))
    audit_('تحديث جدول الأعمال', 'Meeting', m.id, m.entityId, '', before, rows);
}

API_.addToAgenda = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  require_(c, m.entityId, 'meeting.edit');
  var cur = Db.find('Agenda', function (a) { return a.meetingId === m.id; }).sort(function (a, b) { return num_(a.sort) - num_(b.sort); });
  var have = {}; cur.forEach(function (a) { if (a.decisionId) have[a.decisionId] = true; });
  var list = cur.map(function (a) { return { id: a.id, title: a.title, decisionId: a.decisionId, source: a.source, note: a.note }; });
  var added = 0;
  (p.decisionIds || []).forEach(function (id) {
    if (have[id]) return;
    var d = requireDecision_(c, id);
    list.push({ title: 'متابعة: ' + decisionLabel_(d), decisionId: d.id, source: p.source || 'مقترح من التقرير التحضيري', note: '' });
    added++;
  });
  saveAgenda_(c, m, list);
  return { added: added };
};

API_.deleteMeeting = function (c, p) {
  var m = Db.get('Meetings', p.id);
  if (!m || isTrue_(m.deleted)) throw new Error('الاجتماع غير موجود');
  require_(c, m.entityId, 'meeting.delete');
  var n = Db.find('Decisions', function (d) { return d.meetingId === m.id && !isTrue_(d.deleted); }).length;
  if (n) throw new Error('لا يمكن حذف اجتماع صدرت عنه قرارات (' + n + '). احذف القرارات أو انقلها أولاً.');
  var before = clean_(m);
  Db.update('Meetings', m, { deleted: 'TRUE', deletedAt: nowIso_(), deletedBy: c.email }, p.version);
  audit_('حذف اجتماع (إلى سلة المحذوفات)', 'Meeting', m.id, m.entityId, '', before, m);
  return true;
};


/** تأجيل الاجتماع: بتاريخ جديد (يبقى مجدولاً بالتاريخ الجديد) أو دون تاريخ (حالته «مؤجل»). البيانات المرتبطة لا تتغير */
API_.postponeMeeting = function (c, p) {
  var m = requireMeeting_(c, p.id);
  require_(c, m.entityId, 'meeting.edit');
  if (m.status === 'ملغى') throw new Error('لا يمكن تأجيل اجتماع ملغى');
  if (isHistoricalMeeting_(m)) requireHistory_(c, m.entityId, p.historyReason || p.reason, 'اجتماع سابق');
  var reason = String(p.reason || '').trim();
  if (!reason) throw new Error('سبب التأجيل مطلوب');
  if (p.newDate && !isDateStr_(p.newDate)) throw new Error('التاريخ الجديد غير صحيح');
  if (p.newTime && !/^\d{2}:\d{2}$/.test(p.newTime)) throw new Error('الوقت الجديد غير صحيح');
  var before = clean_(m);
  var patch = p.newDate
    ? { date: p.newDate, time: p.newTime || m.time, status: 'مجدول', statusReason: 'أُجّل من ' + m.date + ': ' + reason }
    : { status: 'مؤجل', statusReason: reason };
  patch.updatedAt = nowIso_(); patch.updatedBy = c.email;
  Db.update('Meetings', m, patch, p.version);
  audit_('تأجيل اجتماع', 'Meeting', m.id, m.entityId, '', before, clean_(m));
  return clean_(m);
};

/** إلغاء الاجتماع: يبقى السجل وقراراته وتوصياته ومرفقاته كما هي، ويُسجل السبب */
API_.cancelMeeting = function (c, p) {
  var m = requireMeeting_(c, p.id);
  require_(c, m.entityId, 'meeting.edit');
  if (m.status === 'ملغى') throw new Error('الاجتماع ملغى مسبقاً');
  if (isHistoricalMeeting_(m)) requireHistory_(c, m.entityId, p.historyReason || p.reason, 'اجتماع سابق');
  var reason = String(p.reason || '').trim();
  if (!reason) throw new Error('سبب الإلغاء مطلوب');
  var before = clean_(m);
  Db.update('Meetings', m, { status: 'ملغى', statusReason: reason, updatedAt: nowIso_(), updatedBy: c.email }, p.version);
  var linked = {
    decisions: Db.find('Decisions', function (d) { return d.meetingId === m.id && !isTrue_(d.deleted); }).length,
    attachments: Db.find('Attachments', function (a) { return a.objType === 'Meeting' && a.objId === m.id && !isTrue_(a.deleted); }).length
  };
  audit_('إلغاء اجتماع', 'Meeting', m.id, m.entityId, '', before, Object.assign(clean_(m), { linkedKept: linked }));
  return { meeting: clean_(m), linkedKept: linked };
};

/* ============================ القرارات ============================ */
API_.listDecisions = function (c, p) {
  var today = today_(), s = settings_(), M = maps_();
  var q = normAr_(p.q || '');
  var ownerQ = normAr_(p.owner || '');
  var personName = p.personId ? normAr_((Db.get('Persons', p.personId) || {}).name || '') : '';
  var res = Db.all('Decisions').filter(function (d) {
    if (isTrue_(d.deleted) || !canSeeDecision_(c, d)) return false;
    if (p.entityId && d.entityId !== p.entityId) return false;
    if (p.meetingId && d.meetingId !== p.meetingId) return false;
    if (p.decisionNo && normAr_(d.decisionNo) !== normAr_(p.decisionNo)) return false;
    if (p.meetingNo && normAr_(d.meetingNo) !== normAr_(p.meetingNo)) return false;
    if (p.cycleNo && normAr_(d.cycleNo) !== normAr_(p.cycleNo)) return false;
    if (p.execStatus && d.execStatus !== p.execStatus) return false;
    if (p.priority && d.priority !== p.priority) return false;
    if (p.itemType && d.itemType !== p.itemType) return false;
    if (p.approvalStatus && d.approvalStatus !== p.approvalStatus) return false;
    if (ownerQ && normAr_(d.owner + ' ' + d.ownerEmails + ' ' + d.department).indexOf(ownerQ) < 0) return false;
    if (p.personId) { var pn = personName; if (splitList_(d.ownerIds).indexOf(p.personId) < 0 && !(pn && normAr_(d.owner).indexOf(pn) >= 0)) return false; }
    if (q && normAr_([d.subject, d.text, d.decisionNo, d.owner, d.notes, d.department, (M.ents[d.entityId] || {}).name].join(' ')).indexOf(q) < 0) return false;
    return true;
  }).map(function (d) { return enrich_(d, today, s); }).filter(function (o) {
    if (p.year && o.year !== String(p.year)) return false;
    if (p.from && (o.issueDate || o.meetingDate) < p.from) return false;
    if (p.to && (o.issueDate || o.meetingDate) > p.to) return false;
    if (p.due === 'late' && !o.due.isLate) return false;
    if (p.due === 'near' && !o.due.isNearDue) return false;
    if (p.due === 'open' && !o.due.isOpen) return false;
    if (p.ageMin !== undefined && p.ageMin !== '') {
      var dt = o.issueDate || o.meetingDate; if (!o.due.isOpen || !dt) return false;
      var age = Math.max(0, Math.floor((new Date(today) - new Date(dt)) / 86400000));
      if (age < Number(p.ageMin) || (p.ageMax !== undefined && p.ageMax !== '' && age > Number(p.ageMax))) return false;
    }
    if (p.mine && !isAssigned_(c, o)) return false;
    return true;
  });
  res.sort(function (a, b) { return (b.issueDate || b.meetingDate || '').localeCompare(a.issueDate || a.meetingDate || '') || String(a.decisionNo).localeCompare(String(b.decisionNo), 'ar', { numeric: true }); });
  return res;
};
API_.searchDecisions = API_.listDecisions;

API_.similarDecisions = function (c, p) {
  require_(c, p.entityId, 'decision.view');
  return findSimilar_(p.entityId, p.text || '', p.excludeId || '', 0.6).filter(function (d) { return canSeeDecision_(c, d); })
    .slice(0, 10).map(function (d) { return enrich_(d); });
};

API_.getDecision = function (c, p) {
  var d = requireDecision_(c, p.id);
  var today = today_(), s = settings_(), M = maps_();
  var o = rediscussView_(c, d, today, s);
  var internal = can_(c, d.entityId, 'note.internal');
  // سجل الاجتماعات المرتبطة مرتباً زمنياً
  var links = Db.find('DecisionMeetings', function (l) { return l.decisionId === d.id; }).map(function (l) {
    var m = M.mtgs[l.meetingId] || {};
    return {
      id: l.id, meetingId: l.meetingId, kind: l.kind, discussion: l.discussion, outcome: l.outcome,
      meetingNo: m.meetingNo || '', cycleNo: m.cycleNo || '', date: m.date || '', entityName: (M.ents[m.entityId] || {}).name || '',
      minutesLink: m.minutesLink || '', meetingVisible: !!(m.id && canSeeMeeting_(c, m)),
      minutesFiles: m.id && canSeeMeeting_(c, m) ? Db.find('Attachments', function (a) { return a.objType === 'Meeting' && a.objId === m.id && !isTrue_(a.deleted) && /محضر/.test(a.name); }).map(function (a) { return { id: a.id, name: a.name }; }) : [],
      createdAt: l.createdAt, createdBy: l.createdBy, updatedAt: l.updatedAt
    };
  }).sort(function (a, b) { return (a.date || '').localeCompare(b.date || '') || a.createdAt.localeCompare(b.createdAt); });
  var rel = function (r, dir) {
    var other = Db.get('Decisions', dir === 'out' ? r.relatedId : r.decisionId);
    var visible = other && !isTrue_(other.deleted) && canSeeDecision_(c, other);
    return { id: r.id, relType: r.relType, note: r.note, direction: dir, createdAt: r.createdAt, createdBy: r.createdBy,
      other: visible ? { id: other.id, decisionNo: other.decisionNo, text: other.text, execStatus: other.execStatus, entityName: (M.ents[other.entityId] || {}).name, meetingDate: (M.mtgs[other.meetingId] || {}).date || '' } : { hidden: true } };
  };
  var relations = Db.find('DecisionRelations', function (r) { return r.decisionId === d.id; }).map(function (r) { return rel(r, 'out'); })
    .concat(Db.find('DecisionRelations', function (r) { return r.relatedId === d.id; }).map(function (r) { return rel(r, 'in'); }));
  var meeting = M.mtgs[d.meetingId];
  return {
    decision: o,
    meeting: meeting ? { id: meeting.id, meetingNo: meeting.meetingNo, cycleNo: meeting.cycleNo, date: meeting.date, mode: meeting.mode, entityName: o.entityName } : null,
    links: links,
    relations: relations,
    versions: Db.find('DecisionVersions', function (v) { return v.decisionId === d.id; }).map(clean_).sort(function (a, b) { return num_(a.versionNo) - num_(b.versionNo); }),
    updates: Db.find('Updates', function (u) { return u.decisionId === d.id; }).map(clean_).sort(function (a, b) { return a.at.localeCompare(b.at); }),
    subtasks: Db.find('Subtasks', function (t) { return t.decisionId === d.id; }).map(clean_),
    notes: notesFor_(c, 'Decision', d.id, d.entityId),
    attachments: attachmentsFor_(c, 'Decision', d.id, d.entityId),
    requests: Db.find('Requests', function (r) { return r.decisionId === d.id; }).map(clean_).sort(function (a, b) { return b.requestedAt.localeCompare(a.requestedAt); }),
    custom: (function () { try { return JSON.parse(d.custom || '{}'); } catch (e) { return {}; } })(),
    can: permsFor_(c, d.entityId),
    isAssigned: isAssigned_(c, d),
    showInternal: internal
  };
};

/**
 * المسؤولون والأقسام بمعرّفات ثابتة: ownerIds من سجل الأشخاص، departmentIds من جدول الأقسام.
 * تُشتق منها أسماء المسؤولين وبريدهم ونص القسم تلقائياً (للتوافق مع التقارير والإشعارات القائمة).
 */
function decisionPeople_(p, meetingId) {
  var ids = function (v) { return (Array.isArray(v) ? v : String(v || '').split(',')).map(function (x) { return String(x).trim(); }).filter(String); };
  if (p.ownerIds !== undefined) {
    var oi = ids(p.ownerIds), seen = {}, ppl = [];
    oi.forEach(function (id) { if (seen[id]) throw new Error('المسؤول مكرر'); seen[id] = 1; var x = Db.get('Persons', id); if (!x) throw new Error('المسؤول المختار غير موجود في سجل الأشخاص'); ppl.push(x); });
    p.ownerIds = oi.join(',');
    p.owner = ppl.map(function (x) { return x.name; }).join('، ');
    p.ownerEmails = ppl.map(function (x) { return lc_(x.email); }).filter(String).join(',');
  }
  if (p.departmentIds !== undefined) {
    var di = ids(p.departmentIds), seenD = {}, deps = [];
    di.forEach(function (id) { if (seenD[id]) throw new Error('القسم مكرر'); seenD[id] = 1; var x = Db.get('Departments', id); if (!x) throw new Error('القسم المختار غير موجود'); deps.push(x); });
    p.departmentIds = di.join(',');
    p.department = deps.map(function (x) { return x.name; }).join('، ');
  }
  if (p.agendaItemId) {
    var ag = Db.get('Agenda', p.agendaItemId);
    if (!ag || !meetingId || ag.meetingId !== meetingId) throw new Error('البند المختار لا يتبع اجتماع القرار');
  } else if (p.agendaItemId !== undefined) p.agendaItemId = '';
}

API_.saveDecision = function (c, p) {
  var isNew = !p.id;
  var meeting = null, entityId;
  if (isNew) {
    meeting = p.meetingId ? Db.get('Meetings', p.meetingId) : null;
    if (p.meetingId && (!meeting || isTrue_(meeting.deleted))) throw new Error('الاجتماع غير موجود');
    entityId = meeting ? meeting.entityId : p.entityId;
    if (!Db.get('Entities', entityId)) throw new Error('الجهة مطلوبة');
  } else {
    delete p.meetingId; delete p.entityId; // لا يُنقل القرار بين الجهات أو الاجتماعات بالتعديل
  }
  validateDecisionFields_(p);
  if (!String(p.text || '').trim() && isNew) throw new Error('نص القرار مطلوب');
  decisionPeople_(p, isNew ? (meeting ? meeting.id : '') : (Db.get('Decisions', p.id) || {}).meetingId);
  var editable = ['subject', 'decisionNo', 'itemType', 'issueDate', 'startDate', 'targetDate', 'priority', 'department', 'owner', 'ownerEmails',
    'nextAction', 'chairNotes', 'notes', 'link', 'followUp', 'needsDirection', 'agendaItemId', 'ownerIds', 'departmentIds'];
  if (p.link && !/^https:\/\//i.test(p.link)) throw new Error('رابط القرار يجب أن يبدأ بـ https://');
  if (isNew) {
    require_(c, entityId, 'decision.add');
    var cyc = meeting ? meeting.cycleNo : (p.cycleNo || ''), mno = meeting ? meeting.meetingNo : (p.meetingNo || '');
    if (meeting) delete p.decisionNo; // رقم القرار آلي: التسلسل_رقم الاجتماع_رقم الدورة
    var key = dedupKey_(entityId, cyc, mno, p.decisionNo);
    if (key && Db.first('Decisions', function (d) { return !isTrue_(d.deleted) && d.dedupKey === key; }))
      throw new Error('DUPLICATE: يوجد قرار بالرقم نفسه في الاجتماع نفسه. لإعادة مناقشته استخدم "ربط باجتماع" بدلاً من إنشاء قرار جديد.');
    if (!p.allowSimilar) {
      var sim = findSimilar_(entityId, p.text, '', 0.8).filter(function (d) { return canSeeDecision_(c, d); });
      if (sim.length) return { needsConfirm: true, similar: sim.slice(0, 5).map(function (d) { return enrich_(d); }) };
    }
    if (p.execStatus === 'مكتمل' && !can_(c, entityId, 'decision.close_approve')) throw new Error('DENIED: تسجيل القرار مكتملاً يتطلب صلاحية اعتماد الإغلاق.');
    var auto = null;
    if (meeting) { auto = assignDecisionNo_(meeting, entityId); p.decisionNo = auto.decisionNo; key = dedupKey_(entityId, cyc, mno, p.decisionNo); }
    var rec = {
      id: uid_('D'), entityId: entityId, meetingId: meeting ? meeting.id : '', cycleNo: cyc, meetingNo: mno,
      text: String(p.text).trim(), approvalStatus: APPROVAL.DRAFT, currentVersion: '1', execStatus: p.execStatus || 'لم يبدأ',
      progress: p.progress === undefined || p.progress === '' ? '0' : String(p.progress), actualDate: p.actualDate || '',
      custom: JSON.stringify(p.custom || {}), dedupKey: key, deleted: 'FALSE', seqNo: auto ? auto.seqNo : '',
      createdAt: nowIso_(), createdBy: c.email, updatedAt: nowIso_(), updatedBy: c.email, version: '1'
    };
    editable.forEach(function (k) { if (p[k] !== undefined) rec[k] = typeof p[k] === 'boolean' ? (p[k] ? 'TRUE' : 'FALSE') : String(p[k]); });
    rec.ownerEmails = splitList_(rec.ownerEmails).map(lc_).join(',');
    if (!rec.issueDate && meeting) rec.issueDate = meeting.date; // تاريخ صدور القرار = تاريخ الاجتماع الذي صدر فيه ما لم يحدَّد غيره
    var d = Db.insert('Decisions', rec);
    Db.insert('DecisionVersions', { id: uid_('V'), decisionId: d.id, versionNo: '1', text: d.text, status: APPROVAL.DRAFT, reason: 'النص الأصلي', createdAt: nowIso_(), createdBy: c.email });
    if (meeting) ensureLink_(c, d.id, meeting.id, 'اجتماع الإصدار', 'صدور القرار', d.itemType || 'قرار');
    logUpdate_(c, d.id, 'إنشاء', '', APPROVAL.DRAFT, 'تسجيل القرار', meeting ? meeting.id : '');
    audit_('إضافة قرار', 'Decision', d.id, entityId, d.decisionNo, null, d);
    if (p.relation && p.relation.relatedId) addRelation_(c, d, p.relation);
    if (rec.ownerEmails) notify_('assigned', splitList_(rec.ownerEmails), 'أُسند إليك قرار جديد', decisionLabel_(d), 'd=' + d.id);
    notify_('newDecision', usersWithPerm_(entityId, 'decision.approve'), 'قرار جديد بحاجة إلى مراجعة', decisionLabel_(d), 'd=' + d.id);
    return { saved: true, decision: enrich_(d) };
  }
  // تعديل
  var d0 = requireDecision_(c, p.id);
  require_(c, d0.entityId, 'decision.edit');
  var patch = {};
  editable.forEach(function (k) { if (p[k] !== undefined) patch[k] = typeof p[k] === 'boolean' ? (p[k] ? 'TRUE' : 'FALSE') : String(p[k]); });
  if (patch.ownerEmails !== undefined) patch.ownerEmails = splitList_(patch.ownerEmails).map(lc_).join(',');
  if (p.custom !== undefined) patch.custom = JSON.stringify(p.custom || {});
  if (p.text !== undefined && String(p.text).trim() !== d0.text) {
    if (d0.approvalStatus === APPROVAL.APPROVED)
      throw new Error('LOCKED: نص القرار المعتمد لا يُعدَّل مباشرة. قدّم "طلب تعديل النص" ليعتمده صاحب الصلاحية.');
    if (!String(p.text).trim()) throw new Error('نص القرار مطلوب');
    patch.text = String(p.text).trim();
  }
  if (patch.decisionNo !== undefined && patch.decisionNo === String(d0.decisionNo)) delete patch.decisionNo;
  var histReason = '';
  if (patch.decisionNo !== undefined) {
    // رقم القرار ثابت؛ تغييره استثناء بصلاحية مخولة وسبب موثق
    histReason = requireHistory_(c, d0.entityId, p.historyReason, 'رقم القرار');
    if (!String(patch.decisionNo).trim()) throw new Error('رقم القرار لا يكون فارغاً');
    var key2 = dedupKey_(d0.entityId, d0.cycleNo, d0.meetingNo, patch.decisionNo);
    if (key2 && Db.first('Decisions', function (x) { return !isTrue_(x.deleted) && x.dedupKey === key2 && x.id !== d0.id; })) throw new Error('DUPLICATE: رقم القرار مستخدم في الاجتماع نفسه.');
    patch.dedupKey = key2;
  }
  patch.updatedAt = nowIso_(); patch.updatedBy = c.email;
  var before = clean_(d0);
  var prevOwners = splitList_(d0.ownerEmails);
  Db.update('Decisions', d0, patch, p.version);
  if (patch.text) {
    var v = Db.first('DecisionVersions', function (x) { return x.decisionId === d0.id && x.versionNo === d0.currentVersion && x.status === APPROVAL.DRAFT; });
    if (v) Db.update('DecisionVersions', v, { text: patch.text });
  }
  var df = diff_(before, d0);
  if (df.changed) {
    if (histReason) historyAudit_('رقم قرار', 'Decision', d0.id, d0.entityId, df.before, df.after, histReason);
    else audit_('تعديل قرار', 'Decision', d0.id, d0.entityId, d0.decisionNo, df.before, df.after);
    logUpdate_(c, d0.id, 'تعديل بيانات', '', '', 'تعديل الحقول: ' + Object.keys(df.after).join('، '));
  }
  var newOwners = splitList_(d0.ownerEmails).filter(function (e) { return prevOwners.indexOf(e) < 0; });
  if (newOwners.length) notify_('assigned', newOwners, 'أُسند إليك قرار', decisionLabel_(d0), 'd=' + d0.id);
  return { saved: true, decision: enrich_(d0) };
};

API_.submitDecision = function (c, p) {
  var d = requireDecision_(c, p.id);
  if (!can_(c, d.entityId, 'decision.add') && !can_(c, d.entityId, 'decision.edit')) require_(c, d.entityId, 'decision.edit');
  if (d.approvalStatus !== APPROVAL.DRAFT) throw new Error('القرار ليس في حالة مسودة');
  Db.update('Decisions', d, { approvalStatus: APPROVAL.PENDING, updatedAt: nowIso_(), updatedBy: c.email }, p.version);
  logUpdate_(c, d.id, 'اعتماد', APPROVAL.DRAFT, APPROVAL.PENDING, 'إرسال للمراجعة والاعتماد');
  audit_('إرسال قرار للاعتماد', 'Decision', d.id, d.entityId, d.decisionNo, { approvalStatus: APPROVAL.DRAFT }, { approvalStatus: APPROVAL.PENDING });
  notify_('request', usersWithPerm_(d.entityId, 'decision.approve'), 'طلب اعتماد قرار', decisionLabel_(d), 'd=' + d.id);
  return enrich_(d);
};

API_.approveDecision = function (c, p) {
  var d = requireDecision_(c, p.id);
  require_(c, d.entityId, 'decision.approve');
  if (d.approvalStatus === APPROVAL.APPROVED) throw new Error('القرار معتمد مسبقاً');
  var v = Db.first('DecisionVersions', function (x) { return x.decisionId === d.id && x.versionNo === d.currentVersion; });
  if (v) Db.update('DecisionVersions', v, { status: APPROVAL.APPROVED, text: d.text, approvedAt: nowIso_(), approvedBy: c.email });
  var from = d.approvalStatus;
  Db.update('Decisions', d, { approvalStatus: APPROVAL.APPROVED, updatedAt: nowIso_(), updatedBy: c.email }, p.version);
  logUpdate_(c, d.id, 'اعتماد', from, APPROVAL.APPROVED, p.note || 'اعتماد القرار');
  audit_('اعتماد قرار', 'Decision', d.id, d.entityId, d.decisionNo, { approvalStatus: from }, { approvalStatus: APPROVAL.APPROVED, approvedBy: c.email });
  notify_('newDecision', [d.createdBy].concat(splitList_(d.ownerEmails)), 'تم اعتماد القرار', decisionLabel_(d), 'd=' + d.id);
  return enrich_(d);
};

API_.returnDecision = function (c, p) {
  var d = requireDecision_(c, p.id);
  require_(c, d.entityId, 'decision.approve');
  if (d.approvalStatus !== APPROVAL.PENDING) throw new Error('القرار ليس بانتظار الاعتماد');
  if (String(p.note || '').trim().length < 3) throw new Error('سبب الإعادة للمراجعة مطلوب');
  Db.update('Decisions', d, { approvalStatus: APPROVAL.DRAFT, updatedAt: nowIso_(), updatedBy: c.email }, p.version);
  logUpdate_(c, d.id, 'اعتماد', APPROVAL.PENDING, APPROVAL.DRAFT, 'إعادة للمراجعة: ' + (p.note || ''));
  audit_('إعادة قرار للمسودة', 'Decision', d.id, d.entityId, d.decisionNo, { approvalStatus: APPROVAL.PENDING }, { approvalStatus: APPROVAL.DRAFT, note: p.note || '' });
  notify_('request', [d.createdBy], 'أُعيد القرار للتعديل', (p.note || '') + '\n' + decisionLabel_(d), 'd=' + d.id);
  return enrich_(d);
};

/** تحديث حالة التنفيذ — لا يمس نص القرار المعتمد إطلاقاً */
API_.updateProgress = function (c, p) {
  var d = requireDecision_(c, p.id);
  require_(c, d.entityId, 'decision.progress');
  if (d.approvalStatus !== APPROVAL.APPROVED) throw new Error('لا يمكن تحديث تنفيذ قرار قبل اعتماده.');
  validateDecisionFields_(p);
  var patch = {};
  if (p.execStatus && p.execStatus !== d.execStatus) {
    if (p.execStatus === 'مكتمل' && !can_(c, d.entityId, 'decision.close_approve'))
      throw new Error('DENIED: إغلاق القرار كمكتمل يتطلب اعتماد الإغلاق. استخدم "طلب إغلاق القرار".');
    if ((p.execStatus === 'ملغى' || p.execStatus === 'مؤجل بقرار من المجلس') && !can_(c, d.entityId, 'decision.approve'))
      throw new Error('DENIED: الإلغاء أو التأجيل يتطلب صلاحية اعتماد القرارات.');
    if (d.execStatus === 'مكتمل' && !can_(c, d.entityId, 'decision.close_approve'))
      throw new Error('DENIED: إعادة فتح قرار مكتمل تتطلب صلاحية اعتماد الإغلاق.');
    patch.execStatus = p.execStatus;
  }
  ['progress', 'delayReason', 'nextAction', 'startDate', 'actualDate'].forEach(function (k) {
    if (p[k] !== undefined && String(p[k]) !== String(d[k])) patch[k] = String(p[k]);
  });
  if (patch.actualDate && !can_(c, d.entityId, 'decision.close_approve') && (patch.execStatus || d.execStatus) !== 'مكتمل') delete patch.actualDate;
  if ((patch.execStatus === 'مكتمل') && !patch.actualDate && !d.actualDate) patch.actualDate = today_();
  if (patch.execStatus === 'مكتمل') patch.progress = '100';
  if (!Object.keys(patch).length && !String(p.note || '').trim()) throw new Error('لا توجد تغييرات للحفظ');
  var before = clean_(d);
  patch.updatedAt = nowIso_(); patch.updatedBy = c.email;
  Db.update('Decisions', d, patch, p.version);
  var labels = { execStatus: 'حالة التنفيذ', progress: 'نسبة الإنجاز', delayReason: 'سبب التأخير', nextAction: 'الإجراء التالي', startDate: 'تاريخ بداية التنفيذ', actualDate: 'تاريخ الإنجاز الفعلي' };
  Object.keys(labels).forEach(function (k) { if (patch[k] !== undefined) logUpdate_(c, d.id, labels[k], before[k], patch[k], k === 'progress' || k === 'execStatus' ? (p.note || '') : '', p.meetingId || ''); });
  if (String(p.note || '').trim()) {
    Db.insert('Notes', { id: uid_('NT'), objType: 'Decision', objId: d.id, text: String(p.note).trim(), internal: 'FALSE', at: nowIso_(), by: c.email, deleted: 'FALSE' });
    if (patch.progress === undefined && patch.execStatus === undefined) logUpdate_(c, d.id, 'ملاحظة متابعة', '', '', String(p.note).trim());
  }
  var df = diff_(before, d);
  audit_('تحديث حالة التنفيذ', 'Decision', d.id, d.entityId, d.decisionNo, df.before, df.after);
  var watchers = usersWithPerm_(d.entityId, 'meeting.edit').concat([d.createdBy]);
  if (patch.execStatus === 'مكتمل') notify_('completed', watchers.concat(usersWithPerm_(d.entityId, 'decision.approve')), 'اكتمل تنفيذ قرار', decisionLabel_(d), 'd=' + d.id);
  else if (patch.progress !== undefined || patch.execStatus) notify_('progress', watchers, 'تحديث على تنفيذ قرار', decisionLabel_(d) + '\nالنسبة: ' + d.progress + '% — الحالة: ' + d.execStatus, 'd=' + d.id);
  return enrich_(d);
};

/* ============================ الترابط بين القرارات والاجتماعات ============================ */
function ensureLink_(c, decisionId, meetingId, kind, discussion, outcome) {
  var l = Db.first('DecisionMeetings', function (x) { return x.decisionId === decisionId && x.meetingId === meetingId; });
  if (l) return l;
  l = Db.insert('DecisionMeetings', { id: uid_('L'), decisionId: decisionId, meetingId: meetingId, kind: kind, discussion: discussion || '', outcome: outcome || '', createdAt: nowIso_(), createdBy: c.email, updatedAt: nowIso_(), updatedBy: c.email });
  if (kind !== 'اجتماع الإصدار') {
    var m = Db.get('Meetings', meetingId) || {};
    logUpdate_(c, decisionId, 'ربط باجتماع', '', 'اجتماع ' + (m.meetingNo || '') + ' (' + (m.date || '') + ')', kind, meetingId);
    var d = Db.get('Decisions', decisionId) || {};
    audit_('ربط قرار باجتماع', 'Decision', decisionId, d.entityId, d.decisionNo, null, { meetingId: meetingId, kind: kind });
  }
  return l;
}

/** ربط قرار سابق باجتماع لاحق ناقشه — دون إنشاء قرار مكرر */
API_.linkMeeting = function (c, p) {
  var d = requireDecision_(c, p.decisionId);
  var m = requireMeeting_(c, p.meetingId);
  if (!can_(c, m.entityId, 'meeting.edit') && !can_(c, d.entityId, 'decision.edit')) require_(c, m.entityId, 'meeting.edit');
  if (m.id === d.meetingId) throw new Error('هذا هو اجتماع إصدار القرار نفسه');
  var l = Db.first('DecisionMeetings', function (x) { return x.decisionId === d.id && x.meetingId === m.id; });
  if (l) {
    var before = clean_(l);
    Db.update('DecisionMeetings', l, { kind: p.kind || l.kind, discussion: p.discussion || '', outcome: p.outcome || '', updatedAt: nowIso_(), updatedBy: c.email });
    audit_('تحديث ما تم بشأن القرار في اجتماع', 'Decision', d.id, d.entityId, d.decisionNo, before, l);
  } else {
    l = ensureLink_(c, d.id, m.id, p.kind || 'إعادة مناقشة', p.discussion || '', p.outcome || '');
  }
  if (p.discussion || p.outcome) logUpdate_(c, d.id, 'ما تم في الاجتماع', '', p.outcome || '', p.discussion || '', m.id);
  return clean_(l);
};

API_.addRelation = function (c, p) {
  var d = requireDecision_(c, p.decisionId);
  require_(c, d.entityId, 'decision.edit');
  return addRelation_(c, d, p);
};

function addRelation_(c, d, p) {
  if (REL_TYPES.indexOf(p.relType) < 0) throw new Error('نوع العلاقة غير صحيح');
  var old = requireDecision_(c, p.relatedId);
  if (old.id === d.id) throw new Error('لا يمكن ربط القرار بنفسه');
  if (Db.first('DecisionRelations', function (r) { return r.decisionId === d.id && r.relatedId === old.id; })) throw new Error('العلاقة مسجلة مسبقاً');
  var r = Db.insert('DecisionRelations', { id: uid_('RL'), decisionId: d.id, relatedId: old.id, relType: p.relType, note: p.note || '', createdAt: nowIso_(), createdBy: c.email });
  logUpdate_(c, d.id, 'علاقة بقرار سابق', '', p.relType, (p.relType + ' للقرار ' + (old.decisionNo || old.id)));
  logUpdate_(c, old.id, 'صدور قرار لاحق مرتبط', '', p.relType, ('قرار لاحق (' + p.relType + '): ' + (d.decisionNo || d.id) + ' — ' + String(d.text).slice(0, 100)), d.meetingId);
  audit_('ربط قرار بقرار سابق', 'Decision', d.id, d.entityId, d.decisionNo, null, r);
  // نص القرار الأصلي لا يُمس أبداً؛ يمكن فقط تحديث حالة القرار السابق عند الإلغاء أو الإحلال بموافقة صريحة
  if ((p.relType === 'إلغاء' || p.relType === 'إحلال') && p.applyStatus) {
    require_(c, old.entityId, 'decision.approve');
    var before = { execStatus: old.execStatus, supersededBy: old.supersededBy };
    Db.update('Decisions', old, { execStatus: 'ملغى', supersededBy: d.id, updatedAt: nowIso_(), updatedBy: c.email });
    logUpdate_(c, old.id, 'حالة التنفيذ', before.execStatus, 'ملغى', 'بموجب ' + p.relType + ' بالقرار ' + (d.decisionNo || d.id));
    audit_('تحديث حالة قرار سابق بسبب ' + p.relType, 'Decision', old.id, old.entityId, old.decisionNo, before, { execStatus: 'ملغى', supersededBy: d.id });
  } else if (p.relType === 'إلغاء' || p.relType === 'إحلال' || p.relType === 'تعديل') {
    Db.update('Decisions', old, { supersededBy: old.supersededBy || (p.relType === 'تعديل' ? '' : d.id) });
  }
  return clean_(r);
}

/* ============================ الطلبات (تعديل النص، الحذف، الإغلاق، التصحيح) ============================ */
var REQUEST_KINDS = { edit_text: 'طلب تعديل نص القرار', delete: 'طلب حذف القرار', close: 'طلب إغلاق القرار', correction: 'طلب تصحيح' };

API_.requestChange = function (c, p) {
  var d = requireDecision_(c, p.decisionId);
  if (!REQUEST_KINDS[p.kind]) throw new Error('نوع الطلب غير صحيح');
  if (p.kind === 'edit_text') { if (!can_(c, d.entityId, 'decision.edit')) require_(c, d.entityId, 'decision.edit'); if (!String(p.newText || '').trim()) throw new Error('النص المقترح مطلوب'); }
  if (p.kind === 'delete') require_(c, d.entityId, 'decision.delete_request');
  if (p.kind === 'close') {
    require_(c, d.entityId, 'decision.progress');
    if (d.execStatus === 'مكتمل') throw new Error('القرار مكتمل مسبقاً');
    if (p.actualDate && !isDateStr_(p.actualDate)) throw new Error('تاريخ الإنجاز الفعلي غير صحيح');
  }
  if (!String(p.reason || '').trim()) throw new Error('سبب الطلب مطلوب');
  if (Db.first('Requests', function (r) { return r.decisionId === d.id && r.kind === p.kind && r.status === 'قيد الدراسة'; })) throw new Error('يوجد طلب مماثل قيد الدراسة');
  var payload = { newText: p.newText || '', actualDate: p.actualDate || '' };
  var r = Db.insert('Requests', { id: uid_('RQ'), decisionId: d.id, kind: p.kind, payload: JSON.stringify(payload), reason: p.reason, status: 'قيد الدراسة', requestedBy: c.email, requestedAt: nowIso_() });
  logUpdate_(c, d.id, REQUEST_KINDS[p.kind], '', 'قيد الدراسة', p.reason);
  audit_(REQUEST_KINDS[p.kind], 'Decision', d.id, d.entityId, d.decisionNo, null, r);
  var perm = p.kind === 'close' ? 'decision.close_approve' : (p.kind === 'correction' ? 'decision.edit' : 'decision.approve');
  notify_('request', usersWithPerm_(d.entityId, perm), REQUEST_KINDS[p.kind], decisionLabel_(d) + '\nالسبب: ' + p.reason, 'd=' + d.id);
  return clean_(r);
};

API_.decideRequest = function (c, p) {
  var r = Db.get('Requests', p.id);
  if (!r || r.status !== 'قيد الدراسة') throw new Error('الطلب غير موجود أو تم البت فيه');
  var d = Db.get('Decisions', r.decisionId);
  if (!d) throw new Error('القرار غير موجود');
  var perm = r.kind === 'close' ? 'decision.close_approve' : (r.kind === 'correction' ? 'decision.edit' : 'decision.approve');
  require_(c, d.entityId, perm);
  if (!p.approve && String(p.note || '').trim().length < 3) throw new Error('سبب الرفض مطلوب');
  var payload = JSON.parse(r.payload || '{}');
  var approve = !!p.approve;
  if (approve) {
    if (r.kind === 'edit_text') {
      if (d.approvalStatus === APPROVAL.APPROVED) {
        var vn = String(num_(d.currentVersion, 1) + 1);
        Db.insert('DecisionVersions', { id: uid_('V'), decisionId: d.id, versionNo: vn, text: payload.newText, status: APPROVAL.APPROVED, reason: r.reason, createdAt: r.requestedAt, createdBy: r.requestedBy, approvedAt: nowIso_(), approvedBy: c.email });
        var bt = d.text;
        Db.update('Decisions', d, { text: payload.newText, currentVersion: vn, updatedAt: nowIso_(), updatedBy: c.email });
        logUpdate_(c, d.id, 'تعديل النص المعتمد', 'الإصدار ' + (vn - 1), 'الإصدار ' + vn, r.reason);
        audit_('اعتماد تعديل نص القرار', 'Decision', d.id, d.entityId, d.decisionNo, { text: bt }, { text: payload.newText, versionNo: vn });
      } else {
        Db.update('Decisions', d, { text: payload.newText, updatedAt: nowIso_(), updatedBy: c.email });
      }
    } else if (r.kind === 'delete') {
      softDeleteDecision_(c, d, 'بناءً على طلب حذف معتمد: ' + r.reason);
    } else if (r.kind === 'close') {
      var b = { execStatus: d.execStatus, progress: d.progress, actualDate: d.actualDate };
      Db.update('Decisions', d, { execStatus: 'مكتمل', progress: '100', actualDate: payload.actualDate || d.actualDate || today_(), updatedAt: nowIso_(), updatedBy: c.email });
      logUpdate_(c, d.id, 'حالة التنفيذ', b.execStatus, 'مكتمل', 'اعتماد إغلاق القرار');
      audit_('اعتماد إغلاق قرار', 'Decision', d.id, d.entityId, d.decisionNo, b, { execStatus: 'مكتمل', progress: '100', actualDate: d.actualDate });
      notify_('completed', usersWithPerm_(d.entityId, 'meeting.edit').concat(splitList_(d.ownerEmails)), 'تم اعتماد إغلاق القرار', decisionLabel_(d), 'd=' + d.id);
    }
  }
  Db.update('Requests', r, { status: approve ? 'معتمد' : 'مرفوض', decidedBy: c.email, decidedAt: nowIso_(), decisionNote: p.note || '' });
  logUpdate_(c, d.id, REQUEST_KINDS[r.kind], 'قيد الدراسة', approve ? 'معتمد' : 'مرفوض', p.note || '');
  audit_((approve ? 'قبول ' : 'رفض ') + REQUEST_KINDS[r.kind], 'Request', r.id, d.entityId, d.decisionNo, null, { note: p.note || '' });
  notify_('request', [r.requestedBy], (approve ? 'تم قبول ' : 'تم رفض ') + REQUEST_KINDS[r.kind], decisionLabel_(d) + (p.note ? '\n' + p.note : ''), 'd=' + d.id);
  return clean_(r);
};

API_.listRequests = function (c) {
  return Db.find('Requests', function (r) { return r.status === 'قيد الدراسة'; }).map(function (r) {
    var d = Db.get('Decisions', r.decisionId);
    if (!d || isTrue_(d.deleted)) return null;
    var perm = r.kind === 'close' ? 'decision.close_approve' : (r.kind === 'correction' ? 'decision.edit' : 'decision.approve');
    var mine = lc_(r.requestedBy) === c.email;
    if (!can_(c, d.entityId, perm) && !mine) return null;
    var o = clean_(r); o.kindLabel = REQUEST_KINDS[r.kind]; o.canDecide = can_(c, d.entityId, perm); o.decision = enrich_(d);
    return o;
  }).filter(Boolean);
};

function softDeleteDecision_(c, d, reason) {
  var before = clean_(d);
  Db.update('Decisions', d, { deleted: 'TRUE', deletedAt: nowIso_(), deletedBy: c.email });
  logUpdate_(c, d.id, 'حذف', '', 'سلة المحذوفات', reason || '');
  audit_('حذف قرار (إلى سلة المحذوفات)', 'Decision', d.id, d.entityId, d.decisionNo, before, { deleted: 'TRUE', reason: reason || '' });
}

/** حذف مباشر لأصحاب صلاحية الاعتماد؛ غيرهم يقدّم طلب حذف */
API_.deleteDecision = function (c, p) {
  var d = requireDecision_(c, p.id);
  require_(c, d.entityId, 'decision.approve');
  if (!String(p.reason || '').trim()) throw new Error('سبب الحذف مطلوب');
  softDeleteDecision_(c, d, p.reason);
  return true;
};

/* ============================ الملاحظات والمرفقات والمهام الفرعية ============================ */
function notesFor_(c, objType, objId, entityId) {
  var internal = can_(c, entityId, 'note.internal');
  return Db.find('Notes', function (n) { return n.objType === objType && n.objId === objId && !isTrue_(n.deleted) && (!isTrue_(n.internal) || internal); })
    .map(clean_).sort(function (a, b) { return b.at.localeCompare(a.at); });
}
function attachmentsFor_(c, objType, objId, entityId) {
  var internal = can_(c, entityId, 'note.internal');
  return Db.find('Attachments', function (a) { return a.objType === objType && a.objId === objId && !isTrue_(a.deleted) && (!isTrue_(a.internal) || internal); })
    .map(function (a) { var o = clean_(a); delete o.fileId; o.hasFile = !!a.fileId; return o; });
}
function objEntity_(c, objType, objId) {
  if (objType === 'Decision') return requireDecision_(c, objId).entityId;
  if (objType === 'Meeting') return requireMeeting_(c, objId).entityId;
  if (objType === 'Agenda') { var ag = Db.get('Agenda', objId); if (!ag) throw new Error('البند غير موجود'); return requireMeeting_(c, ag.meetingId).entityId; }
  throw new Error('نوع غير معروف');
}

API_.addNote = function (c, p) {
  var entityId = objEntity_(c, p.objType, p.objId);
  require_(c, entityId, 'note.add');
  if (p.internal) require_(c, entityId, 'note.internal');
  if (!String(p.text || '').trim()) throw new Error('نص الملاحظة مطلوب');
  var n = Db.insert('Notes', { id: uid_('NT'), objType: p.objType, objId: p.objId, text: String(p.text).trim(), internal: p.internal ? 'TRUE' : 'FALSE', at: nowIso_(), by: c.email, deleted: 'FALSE' });
  if (p.objType === 'Decision') {
    var d = Db.get('Decisions', p.objId);
    logUpdate_(c, d.id, p.internal ? 'ملاحظة داخلية' : 'ملاحظة', '', '', p.internal ? '(ملاحظة داخلية)' : String(p.text).trim());
    Db.update('Decisions', d, { updatedAt: nowIso_(), updatedBy: c.email });
  }
  audit_('إضافة ملاحظة', p.objType, p.objId, entityId, '', null, n);
  return clean_(n);
};

var MAX_UPLOAD_ = 10 * 1024 * 1024;
/** أنواع الملفات المسموحة فقط (تمنع الملفات التنفيذية والسكربتات وصفحات HTML) */
var ATTACH_OK_ = /\.(pdf|docx?|xlsx?|xlsm|pptx?|odt|ods|odp|rtf|txt|csv|jpe?g|png|gif|webp|bmp|tiff?|zip|msg|eml)$/i;
API_.addAttachment = function (c, p) {
  var entityId = objEntity_(c, p.objType, p.objId);
  require_(c, entityId, 'attachment.add');
  if (p.internal) require_(c, entityId, 'note.internal');
  var rec = { id: uid_('F'), objType: p.objType, objId: p.objId, name: String(p.name || '').trim(), internal: p.internal ? 'TRUE' : 'FALSE', at: nowIso_(), by: c.email, deleted: 'FALSE' };
  if (!rec.name) throw new Error('اسم المرفق مطلوب');
  rec.description = String(p.description || '').slice(0, 500);
  if (p.base64 && !ATTACH_OK_.test(rec.name)) throw new Error('نوع الملف غير مسموح. المسموح: PDF وWord وExcel وPowerPoint والصور والنصوص وCSV وZIP.');
  if (p.url) {
    if (!/^https:\/\//i.test(p.url)) throw new Error('الرابط يجب أن يبدأ بـ https://');
    rec.url = p.url;
  } else if (p.base64) {
    var bytes = Utilities.base64Decode(p.base64);
    if (bytes.length > MAX_UPLOAD_) throw new Error('حجم الملف يتجاوز 10 ميجابايت');
    var folder = DriveApp.getFolderById(settings_().filesFolderId);
    var file = folder.createFile(Utilities.newBlob(bytes, p.mime || 'application/octet-stream', rec.name));
    rec.fileId = file.getId(); rec.mime = p.mime || ''; rec.size = String(bytes.length);
  } else throw new Error('أرفق ملفاً أو رابطاً');
  var a = Db.insert('Attachments', rec);
  if (p.objType === 'Decision') logUpdate_(c, p.objId, 'مرفق', '', rec.name, '');
  audit_('إضافة مرفق', p.objType, p.objId, entityId, '', null, { name: rec.name, url: rec.url || '', size: rec.size || '' });
  var o = clean_(a); delete o.fileId; return o;
};

/** تنزيل مرفق عبر الخادم بعد التحقق من الصلاحية — الملفات غير مشاركة في Drive */
API_.downloadAttachment = function (c, p) {
  var a = Db.get('Attachments', p.id);
  if (!a || isTrue_(a.deleted)) throw new Error('المرفق غير موجود');
  var entityId = objEntity_(c, a.objType, a.objId);
  if (isTrue_(a.internal)) require_(c, entityId, 'note.internal');
  if (!a.fileId) return { url: a.url };
  var blob = DriveApp.getFileById(a.fileId).getBlob();
  audit_('تنزيل مرفق', a.objType, a.objId, entityId, '', null, { name: a.name });
  return { name: a.name, mime: a.mime || blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
};

API_.removeAttachment = function (c, p) {
  var a = Db.get('Attachments', p.id);
  if (!a || isTrue_(a.deleted)) throw new Error('المرفق غير موجود');
  var entityId = objEntity_(c, a.objType, a.objId);
  require_(c, entityId, a.objType === 'Meeting' || a.objType === 'Agenda' ? 'meeting.edit' : 'decision.edit');
  Db.update('Attachments', a, { deleted: 'TRUE' });
  audit_('حذف مرفق (إلى سلة المحذوفات)', a.objType, a.objId, entityId, '', { name: a.name }, { deleted: 'TRUE' });
  return true;
};

API_.saveSubtask = function (c, p) {
  var d = requireDecision_(c, p.decisionId);
  if (p.id) {
    var t = Db.get('Subtasks', p.id); if (!t || t.decisionId !== d.id) throw new Error('المهمة غير موجودة');
    var mineTask = lc_(t.assigneeEmail) === c.email;
    if (!can_(c, d.entityId, 'decision.edit') && !(mineTask && can_(c, d.entityId, 'decision.progress'))) require_(c, d.entityId, 'decision.edit');
    var before = clean_(t);
    var patch = can_(c, d.entityId, 'decision.edit') ? { title: p.title || t.title, assignee: p.assignee || '', assigneeEmail: lc_(p.assigneeEmail), dueDate: p.dueDate || '', done: p.done ? 'TRUE' : 'FALSE' } : { done: p.done ? 'TRUE' : 'FALSE' };
    if (patch.dueDate && !isDateStr_(patch.dueDate)) throw new Error('تاريخ غير صحيح');
    Db.update('Subtasks', t, patch);
    if (before.done !== t.done) logUpdate_(c, d.id, 'مهمة فرعية', before.done === 'TRUE' ? 'منجزة' : 'مفتوحة', t.done === 'TRUE' ? 'منجزة' : 'مفتوحة', t.title);
    audit_('تحديث مهمة فرعية', 'Decision', d.id, d.entityId, d.decisionNo, before, t);
    return clean_(t);
  }
  require_(c, d.entityId, 'decision.edit');
  if (!String(p.title || '').trim()) throw new Error('عنوان المهمة مطلوب');
  if (p.dueDate && !isDateStr_(p.dueDate)) throw new Error('تاريخ غير صحيح');
  var n = Db.insert('Subtasks', { id: uid_('T'), decisionId: d.id, title: p.title.trim(), assignee: p.assignee || '', assigneeEmail: lc_(p.assigneeEmail), dueDate: p.dueDate || '', done: 'FALSE', createdAt: nowIso_(), createdBy: c.email });
  logUpdate_(c, d.id, 'مهمة فرعية', '', 'جديدة', n.title);
  audit_('إضافة مهمة فرعية', 'Decision', d.id, d.entityId, d.decisionNo, null, n);
  if (n.assigneeEmail) notify_('assigned', [n.assigneeEmail], 'أُسندت إليك مهمة فرعية', n.title + '\n' + decisionLabel_(d), 'd=' + d.id);
  return clean_(n);
};

/* ============================ متابعة التنفيذ (مهامي) ============================ */
API_.myTasks = function (c) {
  var today = today_(), s = settings_();
  var mine = Db.all('Decisions').filter(function (d) { return !isTrue_(d.deleted) && canSeeDecision_(c, d) && isAssigned_(c, d); })
    .map(function (d) { return enrich_(d, today, s); });
  var subtasks = Db.find('Subtasks', function (t) { return lc_(t.assigneeEmail) === c.email && !isTrue_(t.done); }).map(function (t) {
    var d = Db.get('Decisions', t.decisionId);
    if (!d || isTrue_(d.deleted)) return null;
    var o = clean_(t); o.decisionText = d.text; o.decisionNo = d.decisionNo; return o;
  }).filter(Boolean);
  var approvals = Db.all('Decisions').filter(function (d) { return !isTrue_(d.deleted) && d.approvalStatus === APPROVAL.PENDING && can_(c, d.entityId, 'decision.approve'); })
    .map(function (d) { return enrich_(d, today, s); });
  return { decisions: mine, subtasks: subtasks, approvals: approvals, requests: API_.listRequests(c) };
};

/* ============================ الإشعارات داخل البرنامج ============================ */
API_.listNotifications = function (c) {
  return Db.find('Notifications', function (n) { return lc_(n.email) === c.email; }).map(clean_)
    .sort(function (a, b) { return b.at.localeCompare(a.at); }).slice(0, 50);
};
API_.markNotificationsRead = function (c) {
  Db.find('Notifications', function (n) { return lc_(n.email) === c.email && !isTrue_(n.read); }).forEach(function (n) { Db.update('Notifications', n, { read: 'TRUE' }); });
  return true;
};

/* ============================ سلة المحذوفات ============================ */
API_.listTrash = function (c) {
  var M = maps_();
  var ds = Db.all('Decisions').filter(function (d) { return isTrue_(d.deleted) && (c.isOwner || can_(c, d.entityId, 'decision.approve')); })
    .map(function (d) { return { type: 'Decision', id: d.id, label: decisionLabel_(d), entityName: (M.ents[d.entityId] || {}).name, deletedAt: d.deletedAt, deletedBy: d.deletedBy }; });
  var ms = Db.all('Meetings').filter(function (m) { return isTrue_(m.deleted) && (c.isOwner || can_(c, m.entityId, 'meeting.delete')); })
    .map(function (m) { return { type: 'Meeting', id: m.id, label: 'اجتماع رقم ' + m.meetingNo + ' — ' + m.date, entityName: (M.ents[m.entityId] || {}).name, deletedAt: m.deletedAt, deletedBy: m.deletedBy }; });
  return ds.concat(ms).sort(function (a, b) { return String(b.deletedAt).localeCompare(String(a.deletedAt)); });
};

API_.restore = function (c, p) {
  var t = p.type === 'Decision' ? 'Decisions' : 'Meetings';
  var r = Db.get(t, p.id);
  if (!r || !isTrue_(r.deleted)) throw new Error('العنصر غير موجود في سلة المحذوفات');
  if (!c.isOwner) require_(c, r.entityId, p.type === 'Decision' ? 'decision.approve' : 'meeting.delete');
  if (p.type === 'Decision' && r.dedupKey && Db.first('Decisions', function (x) { return !isTrue_(x.deleted) && x.dedupKey === r.dedupKey && x.id !== r.id; }))
    throw new Error('لا يمكن الاستعادة: يوجد قرار نشط بالرقم نفسه في الاجتماع نفسه.');
  Db.update(t, r, { deleted: 'FALSE', deletedAt: '', deletedBy: '' });
  if (p.type === 'Decision') logUpdate_(c, r.id, 'استعادة', 'سلة المحذوفات', 'نشط', '');
  audit_('استعادة من سلة المحذوفات', p.type, r.id, r.entityId, r.decisionNo || '', { deleted: 'TRUE' }, { deleted: 'FALSE' });
  return true;
};

/** الحذف النهائي لمالك النظام فقط */
API_.purge = function (c, p) {
  requireOwner_(c);
  var t = p.type === 'Decision' ? 'Decisions' : 'Meetings';
  var r = Db.get(t, p.id);
  if (!r || !isTrue_(r.deleted)) throw new Error('الحذف النهائي متاح فقط لعناصر سلة المحذوفات');
  if (p.confirm !== 'حذف نهائي') throw new Error('اكتب عبارة التأكيد "حذف نهائي"');
  var snapshot = clean_(r);
  Db.hardDelete(t, r);
  audit_('حذف نهائي', p.type, snapshot.id, snapshot.entityId, snapshot.decisionNo || '', snapshot, null);
  return true;
};

/* ---------- القرارات غير المرتبطة باجتماع، وربطها باجتماع إصدارها ---------- */
API_.unlinkedDecisions = function (c, p) {
  require_(c, p.entityId, 'decision.view');
  return Db.all('Decisions').filter(function (d) { return d.entityId === p.entityId && !d.meetingId && !isTrue_(d.deleted) && canSeeDecision_(c, d); })
    .map(function (d) { return { id: d.id, version: d.version, decisionNo: d.decisionNo, subject: d.subject, text: String(d.text || '').slice(0, 300), meetingNo: d.meetingNo, cycleNo: d.cycleNo, issueDate: d.issueDate, execStatus: d.execStatus, owner: d.owner }; })
    .sort(function (a, b) { return String(a.issueDate || '').localeCompare(String(b.issueDate || '')) || String(a.decisionNo).localeCompare(String(b.decisionNo), 'ar', { numeric: true }); });
};
READ_ACTIONS.unlinkedDecisions = 1;
/** يملأ اجتماع الإصدار الناقص فقط؛ رقم القرار ونصه لا يتغيران، ويُسجل الربط في سجل التدقيق */
API_.linkDecisionsToMeeting = function (c, p) {
  var m = Db.get('Meetings', p.meetingId);
  if (!m || isTrue_(m.deleted)) throw new Error('الاجتماع غير موجود');
  require_(c, m.entityId, 'decision.edit');
  var ids = Array.isArray(p.ids) ? p.ids : [];
  if (!ids.length) throw new Error('اختر قراراً واحداً على الأقل');
  var list = ids.map(function (id) {
    var d = Db.get('Decisions', id);
    if (!d || isTrue_(d.deleted) || !canSeeDecision_(c, d)) throw new Error('NOTFOUND: قرار غير موجود');
    if (d.entityId !== m.entityId) throw new Error('القرار والاجتماع من جهتين مختلفتين');
    if (d.meetingId) throw new Error('القرار ' + (d.decisionNo || '') + ' مرتبط باجتماع مسبقاً؛ تغيير اجتماع الإصدار تعديل تاريخي من بطاقة القرار');
    return d;
  });
  list.forEach(function (d) {
    var before = { meetingId: '', meetingNo: d.meetingNo, cycleNo: d.cycleNo };
    var patch = { meetingId: m.id };
    if (!String(d.meetingNo || '').trim()) patch.meetingNo = m.meetingNo;
    if (!String(d.cycleNo || '').trim()) patch.cycleNo = m.cycleNo;
    if (!d.issueDate && m.date) patch.issueDate = m.date;
    patch.updatedAt = nowIso_(); patch.updatedBy = c.email;
    Db.update('Decisions', d, patch);
    ensureLink_(c, d.id, m.id, 'اجتماع الإصدار', 'صدور القرار', d.itemType || 'قرار');
    audit_('ربط قرار باجتماع الإصدار', 'Decision', d.id, d.entityId, d.decisionNo, before, { meetingId: m.id, meetingNo: patch.meetingNo || d.meetingNo, cycleNo: patch.cycleNo || d.cycleNo, issueDate: patch.issueDate || d.issueDate });
  });
  return { linked: list.length };
};
