/**
 * Reports.gs — لوحة المعلومات، التقرير التحضيري التلقائي، التقارير الإدارية، المحضر، سجل التدقيق، التصدير.
 * جميع الأرقام محسوبة مباشرة من البيانات الفعلية المخزنة، دون قيم افتراضية أو تقديرات.
 */

function rate_(done, total) { return total > 0 ? Math.round(done / total * 1000) / 10 : 0; }

/** إحصاءات موحدة تُستخدم في كل التقارير حتى تتطابق الأرقام */
function stats_(list) {
  var s = { total: list.length, completed: 0, cancelled: 0, remaining: 0, late: 0, notStarted: 0, inProgress: 0, stopped: 0, postponed: 0, nearDue: 0, progressSum: 0 };
  list.forEach(function (d) {
    var st = d.execStatus;
    if (st === 'مكتمل') s.completed++;
    else if (st === 'ملغى') s.cancelled++;
    else s.remaining++;
    if (st === 'لم يبدأ') s.notStarted++;
    if (st === 'قيد التنفيذ') s.inProgress++;
    if (st === 'متوقف') s.stopped++;
    if (st === 'مؤجل بقرار من المجلس') s.postponed++;
    if (d.due.isLate) s.late++;
    if (d.due.isNearDue) s.nearDue++;
    if (d.due.isOpen) s.progressSum += d.progressNum;
  });
  s.completionRate = rate_(s.completed, s.total - s.cancelled);
  s.avgOpenProgress = s.remaining ? Math.round(s.progressSum / s.remaining * 10) / 10 : 0;
  delete s.progressSum;
  return s;
}

function visibleDecisions_(c, perm) {
  var today = today_(), st = settings_();
  return Db.all('Decisions').filter(function (d) {
    return !isTrue_(d.deleted) && canSeeDecision_(c, d) && (!perm || can_(c, d.entityId, perm));
  }).map(function (d) { return enrich_(d, today, st); });
}

/* ============================ لوحة المعلومات ============================ */
API_.dashboard = function (c, p) {
  p = p || {};
  var M = maps_(), today = today_();
  var ownerQ = normAr_(p.owner || '');
  // الفلاتر: السنة، الدورة، الجهة، الاجتماع، المسؤول، حالة القرار — كلها على البيانات الفعلية وضمن صلاحيات المستخدم
  var all = visibleDecisions_(c);
  var list = all.filter(function (d) {
    if (p.entityId && d.entityId !== p.entityId) return false;
    if (p.cycleNo && normAr_(d.cycleNo) !== normAr_(p.cycleNo)) return false;
    if (p.meetingId && d.meetingId !== p.meetingId) return false;
    if (p.year && d.year !== String(p.year)) return false;
    if (p.execStatus && d.execStatus !== p.execStatus) return false;
    if (p.ownerId && splitList_(d.ownerIds).indexOf(p.ownerId) < 0) return false;
    if (ownerQ && normAr_(d.owner).indexOf(ownerQ) < 0) return false;
    return true;
  });
  var meetingsAll = Db.all('Meetings').filter(function (m) { return !isTrue_(m.deleted) && canSeeMeeting_(c, m); });
  var meetings = meetingsAll.filter(function (m) {
    if (p.entityId && m.entityId !== p.entityId) return false;
    if (p.cycleNo && normAr_(m.cycleNo) !== normAr_(p.cycleNo)) return false;
    if (p.meetingId && m.id !== p.meetingId) return false;
    if (p.year && String(m.date).slice(0, 4) !== String(p.year)) return false;
    return true;
  });
  var byEnt = {}, byOwner = {}, byYear = {};
  list.forEach(function (d) {
    (byEnt[d.entityId] = byEnt[d.entityId] || []).push(d);
    var ids = splitList_(d.ownerIds), names = d.owner ? String(d.owner).split(/[،,]\s*/) : [];
    if (!names.length) names = ['(غير محدد)'];
    names.forEach(function (o, i) { var k = o.trim(); (byOwner[k] = byOwner[k] || { list: [], id: ids[i] || '' }).list.push(d); });
    var y = d.year || '(بلا تاريخ)'; (byYear[y] = byYear[y] || []).push(d);
  });
  // عمر القرارات المفتوحة بالأيام منذ الإصدار
  var ageBuckets = [['أقل من 3 أشهر', 0, 90], ['3 إلى 6 أشهر', 91, 180], ['6 إلى 12 شهراً', 181, 365], ['أكثر من سنة', 366, 1e9]].map(function (b) { return { label: b[0], min: b[1], max: b[2], count: 0 }; });
  var noDate = 0;
  list.filter(function (d) { return d.due.isOpen; }).forEach(function (d) {
    var dt = d.issueDate || d.meetingDate;
    if (!dt) { noDate++; return; }
    var age = Math.max(0, Math.floor((new Date(today) - new Date(dt)) / 86400000)); // تاريخ إصدار لاحق لليوم يُعد عمره صفراً
    ageBuckets.forEach(function (b) { if (age >= b.min && age <= b.max) b.count++; });
  });
  // اكتمال البيانات: نسبة القرارات التي سُجل لها المسؤول والتاريخ المستهدف وتاريخ الإصدار والحالة
  var chk = [['owner', 'المسؤول'], ['targetDate', 'التاريخ المستهدف'], ['issueDate', 'تاريخ الإصدار'], ['execStatus', 'حالة التنفيذ'], ['meetingId', 'الاجتماع']];
  var completeness = chk.map(function (k) { var n = list.filter(function (d) { return String(d[k[0]] || '').trim(); }).length; return { field: k[0], label: k[1], filled: n, rate: rate_(n, list.length) }; });
  var cells = list.length * chk.length, filledAll = completeness.reduce(function (a, x) { return a + x.filled; }, 0);
  var opts = {
    years: uniqSorted_(all.map(function (d) { return d.year; }).concat(meetingsAll.map(function (m) { return String(m.date).slice(0, 4); }))).reverse(),
    cycles: uniqSorted_(all.map(function (d) { return d.cycleNo; }).concat(meetingsAll.map(function (m) { return m.cycleNo; }))),
    meetings: meetingsAll.filter(function (m) { return !p.entityId || m.entityId === p.entityId; }).sort(function (a, b) { return b.date.localeCompare(a.date); })
      .map(function (m) { return { id: m.id, label: (M.ents[m.entityId] || {}).name + ' — اجتماع ' + m.meetingNo + (m.cycleNo ? ' / دورة ' + m.cycleNo : '') + ' (' + m.date + ')' }; }),
    owners: Object.keys(byOwner).filter(function (k) { return k !== '(غير محدد)'; }).sort(function (a, b) { return a.localeCompare(b, 'ar'); }),
    statuses: EXEC_STATUSES
  };
  return {
    filters: p, options: opts,
    totals: stats_(list),
    meetingsTotal: meetings.length,
    completeness: { rate: rate_(filledAll, cells), fields: completeness },
    upcoming: meetings.filter(function (m) { return m.date >= today; }).sort(function (a, b) { return a.date.localeCompare(b.date); }).slice(0, 6)
      .map(function (m) { return { id: m.id, date: m.date, time: m.time, meetingNo: m.meetingNo, entityName: (M.ents[m.entityId] || {}).name }; }),
    byEntity: Object.keys(byEnt).map(function (id) {
      var s = stats_(byEnt[id]); s.name = (M.ents[id] || {}).name; s.id = id;
      s.meetings = meetings.filter(function (m) { return m.entityId === id; }).length;
      s.members = Db.find('Members', function (m) { return m.entityId === id && isTrue_(m.active) && !m.endDate; }).length;
      return s;
    }).sort(function (a, b) { return num_((M.ents[a.id] || {}).sort) - num_((M.ents[b.id] || {}).sort); }),
    byOwner: Object.keys(byOwner).map(function (o) { var s = stats_(byOwner[o].list); s.name = o; s.personId = byOwner[o].id; return s; }).sort(function (a, b) { return b.total - a.total; }).slice(0, 25),
    byYear: Object.keys(byYear).sort().map(function (y) { var s = stats_(byYear[y]); s.year = y; return s; }),
    ageBuckets: ageBuckets, openWithoutDate: noDate,
    missingFields: cells - filledAll,
    cyclesCount: uniqSorted_(meetings.map(function (m) { return m.cycleNo; }).filter(String)).length,
    // تصنيف القرارات حسب نوع البند، وآلية الاجتماع محسوبة لكل اجتماع مرة واحدة
    byItemType: (function () { var o = {}; list.forEach(function (d) { var k = d.itemType === 'قرار' || d.itemType === 'توصية' ? d.itemType : 'غير مصنف'; o[k] = (o[k] || 0) + 1; }); return ['قرار', 'توصية', 'غير مصنف'].map(function (k) { return { label: k, count: o[k] || 0 }; }); })(),
    byMode: (function () { var o = {}; meetings.forEach(function (m) { var k = String(m.mode || '').trim() || 'غير محدد'; o[k] = (o[k] || 0) + 1; }); return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).map(function (k) { return { label: k, count: o[k] }; }); })(),
    // للعرض في الاجتماع القادم: القرارات المفتوحة ذات التاريخ المعروف، الأقدم أولاً
    agendaCandidates: list.filter(function (d) { return d.due.isOpen && (d.issueDate || d.meetingDate); }).sort(function (a, b) { return (a.issueDate || a.meetingDate).localeCompare(b.issueDate || b.meetingDate); }).slice(0, 200)
      .map(function (d) { return { id: d.id, decisionNo: d.decisionNo, text: String(d.text || '').slice(0, 160), entityName: d.entityName, owner: d.owner, execStatus: d.execStatus, ageDays: d.ageDays, date: d.issueDate || d.meetingDate, isLate: d.due.isLate }; }),
    notStartedList: list.filter(function (d) { return d.execStatus === 'لم يبدأ' && d.due.isOpen; }).sort(function (a, b) { return (a.issueDate || a.meetingDate || '').localeCompare(b.issueDate || b.meetingDate || ''); }).slice(0, 15),
    nearDue: list.filter(function (d) { return d.due.isNearDue; }).sort(function (a, b) { return a.targetDate.localeCompare(b.targetDate); }).slice(0, 10),
    lateList: list.filter(function (d) { return d.due.isLate; }).sort(function (a, b) { return (a.targetDate || '9').localeCompare(b.targetDate || '9'); }).slice(0, 10),
    pendingApprovals: list.filter(function (d) { return d.approvalStatus === APPROVAL.PENDING && can_(c, d.entityId, 'decision.approve'); }).length,
    myOpen: list.filter(function (d) { return d.due.isOpen && isAssigned_(c, d); }).length,
    meetingKpis: (function () {
      var y = today.slice(0, 4), full = meetings.filter(function (m) { return scope_(c, m.entityId) === 'all'; });
      return { thisYear: meetings.filter(function (m) { return String(m.date).slice(0, 4) === y; }).length,
        held: meetings.filter(function (m) { return m.status === 'منعقد' || (m.date < today && m.status !== 'ملغى' && m.status !== 'مؤجل'); }).length,
        upcoming: meetings.filter(function (m) { return m.date >= today && m.status !== 'ملغى'; }).length,
        postponed: meetings.filter(function (m) { return m.status === 'مؤجل'; }).length, cancelled: meetings.filter(function (m) { return m.status === 'ملغى'; }).length,
        minutesPending: full.filter(function (m) { return m.date < today && m.status !== 'ملغى' && m.status !== 'مؤجل' && m.minutesStatus !== 'معتمد'; }).length };
    })()
  };
};
function uniqSorted_(arr) { var o = {}; arr.forEach(function (x) { x = String(x || '').trim(); if (x) o[x] = 1; }); return Object.keys(o).sort(function (a, b) { return a.localeCompare(b, 'ar', { numeric: true }); }); }

/* ============================ التقرير التحضيري ============================ */
function buildPrepReport_(c, meetingId) {
  var m = Db.get('Meetings', meetingId);
  if (!m || isTrue_(m.deleted)) throw new Error('الاجتماع غير موجود');
  var today = today_(), st = settings_(), M = maps_();
  var ent = M.ents[m.entityId] || {};
  var all = Db.all('Decisions').filter(function (d) { return d.entityId === m.entityId && !isTrue_(d.deleted); })
    .map(function (d) { return enrich_(d, today, st); });
  // القرارات السابقة: المعتمدة الصادرة قبل تاريخ الاجتماع (أو بلا تاريخ) وليست صادرة عن هذا الاجتماع
  var prev = all.filter(function (d) {
    if (d.meetingId === m.id) return false;
    if (d.approvalStatus !== APPROVAL.APPROVED) return false;
    var dt = d.issueDate || d.meetingDate;
    return !dt || !m.date || dt < m.date;
  });
  var drafts = all.filter(function (d) { return d.meetingId !== m.id && d.approvalStatus !== APPROVAL.APPROVED; }).length;
  var open = prev.filter(function (d) { return d.due.isOpen; });
  var pick = function (d) {
    return {
      id: d.id, decisionNo: d.decisionNo, subject: d.subject, text: d.text, meetingNo: d.meetingNo, meetingDate: d.meetingDate, issueDate: d.issueDate,
      owner: d.owner, department: d.department, execStatus: d.execStatus, progress: d.progressNum, targetDate: d.targetDate,
      dueState: d.due.dueState, daysLeft: d.due.daysLeft, delayReason: d.delayReason, nextAction: d.nextAction,
      lastUpdate: (d.updatedAt || '').slice(0, 10), lastUpdateBy: d.updatedBy, discussedCount: d.discussedCount,
      priority: d.priority, followUp: isTrue_(d.followUp), needsDirection: isTrue_(d.needsDirection)
    };
  };
  var byTarget = function (a, b) { return (a.targetDate || '9999').localeCompare(b.targetDate || '9999'); };
  var sec1 = {
    notStarted: open.filter(function (d) { return d.execStatus === 'لم يبدأ'; }).sort(byTarget).map(pick),
    inProgress: open.filter(function (d) { return d.execStatus === 'قيد التنفيذ'; }).sort(byTarget).map(pick),
    stopped: open.filter(function (d) { return d.execStatus === 'متوقف'; }).sort(byTarget).map(pick),
    late: open.filter(function (d) { return d.due.isLate; }).sort(byTarget).map(pick),
    longOpen: open.filter(function (d) { return d.due.isLongOpen; }).sort(function (a, b) { return (a.issueDate || a.meetingDate || '').localeCompare(b.issueDate || b.meetingDate || ''); }).map(pick),
    other: open.filter(function (d) { return ['لم يبدأ', 'قيد التنفيذ', 'متوقف'].indexOf(d.execStatus) < 0; }).sort(byTarget).map(pick)
  };
  var owners = open.slice().sort(function (a, b) { return String(a.owner).localeCompare(String(b.owner), 'ar') || byTarget(a, b); }).map(pick);
  var sec3 = {
    discussedNotClosed: open.filter(function (d) { return d.discussedCount > 0; }).map(pick),
    needsDirection: open.filter(function (d) { return isTrue_(d.needsDirection) || d.execStatus === 'متوقف' || d.execStatus === 'مؤجل بقرار من المجلس'; }).map(pick),
    overdue: open.filter(function (d) { return d.due.isOverdue; }).sort(byTarget).map(pick),
    followUp: open.filter(function (d) { return isTrue_(d.followUp); }).map(pick)
  };
  var summary = stats_(prev);
  summary.draftsExcluded = drafts;
  // المقارنة بالفترات السابقة: حسب السنة، وحسب الدورة، وحسب آخر الاجتماعات، ومقارنة بآخر تقرير تحضيري محفوظ
  var group = function (keyFn) {
    var g = {};
    all.filter(function (d) { return d.approvalStatus === APPROVAL.APPROVED; }).forEach(function (d) { var k = keyFn(d) || '(غير محدد)'; (g[k] = g[k] || []).push(d); });
    return Object.keys(g).sort().map(function (k) { var s = stats_(g[k]); return { key: k, total: s.total, completed: s.completed, remaining: s.remaining, late: s.late, completionRate: s.completionRate }; });
  };
  var prevMeetings = Db.all('Meetings').filter(function (x) { return x.entityId === m.entityId && !isTrue_(x.deleted) && x.id !== m.id && (!m.date || x.date < m.date); })
    .sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 6).map(function (x) {
      var ds = all.filter(function (d) { return d.meetingId === x.id && d.approvalStatus === APPROVAL.APPROVED; });
      var s = stats_(ds);
      return { meetingNo: x.meetingNo, date: x.date, total: s.total, completed: s.completed, remaining: s.remaining, late: s.late, completionRate: s.completionRate };
    });
  var lastSnap = Db.all('PrepReports').filter(function (r) {
    var mm = M.mtgs[r.meetingId]; return mm && mm.entityId === m.entityId && r.meetingId !== m.id && (!m.date || mm.date < m.date);
  }).sort(function (a, b) { return b.generatedAt.localeCompare(a.generatedAt); })[0];
  var lastSummary = null;
  if (lastSnap) { try { var js = JSON.parse(lastSnap.data); lastSummary = { generatedAt: lastSnap.generatedAt, meetingNo: js.meeting.meetingNo, completionRate: js.summary.completionRate, late: js.summary.late, remaining: js.summary.remaining }; } catch (e) { } }
  // المقترحات لجدول الأعمال
  var onAgenda = {};
  Db.find('Agenda', function (a) { return a.meetingId === m.id && a.decisionId; }).forEach(function (a) { onAgenda[a.decisionId] = true; });
  var sugg = {};
  var add = function (list, reason) { list.forEach(function (d) { (sugg[d.id] = sugg[d.id] || { d: d, reasons: [] }).reasons.push(reason); }); };
  add(open.filter(function (d) { return d.due.isLate; }), 'متأخر');
  add(open.filter(function (d) { return d.discussedCount > 0; }), 'نوقش سابقاً ولم يُحسم');
  add(open.filter(function (d) { return isTrue_(d.followUp); }), 'طُلبت متابعته');
  add(open.filter(function (d) { return isTrue_(d.needsDirection) || d.execStatus === 'متوقف'; }), 'يحتاج توجيهاً');
  var suggestions = Object.keys(sugg).map(function (k) { var x = pick(sugg[k].d); x.reasons = sugg[k].reasons; x.onAgenda = !!onAgenda[k]; return x; })
    .sort(function (a, b) { return b.reasons.length - a.reasons.length || byTarget(a, b); });
  return {
    orgName: st.orgName, entityName: ent.name, entityId: m.entityId,
    meeting: { id: m.id, meetingNo: m.meetingNo, cycleNo: m.cycleNo, date: m.date, time: m.time, mode: m.mode, location: m.location, chair: m.chair, secretary: m.secretary },
    generatedAt: nowIso_(), generatedBy: c ? c.email : 'system', asOf: today,
    basis: 'القرارات المعتمدة لهذه الجهة الصادرة قبل تاريخ الاجتماع، محسوبة من قاعدة البيانات بتاريخ إعداد التقرير. المتأخر = تجاوز التاريخ المستهدف أو حالة "متأخر"، ولا يشمل المكتمل أو الملغى.',
    section1: sec1, owners: owners, section3: sec3, summary: summary,
    comparison: { byYear: group(function (d) { return d.year; }), byCycle: group(function (d) { return d.cycleNo; }), lastMeetings: prevMeetings, lastSnapshot: lastSummary },
    suggestions: suggestions
  };
}

function requirePrepAccess_(c, m) {
  if (!can_(c, m.entityId, 'report.view') || scope_(c, m.entityId) !== 'all') {
    if (!can_(c, m.entityId, 'meeting.edit')) throw new Error('DENIED: التقرير التحضيري متاح لأمين الجهة ورئيس الاجتماع ومن لديهم صلاحية عرض التقارير على هذه الجهة.');
  }
}

API_.prepReport = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  requirePrepAccess_(c, m);
  var r = buildPrepReport_(c, m.id);
  r.canEditAgenda = can_(c, m.entityId, 'meeting.edit');
  r.canExport = can_(c, m.entityId, 'data.export');
  return r;
};

API_.savePrepSnapshot = function (c, p) {
  var m = requireMeeting_(c, p.meetingId);
  requirePrepAccess_(c, m);
  var r = buildPrepReport_(c, m.id);
  var s = Db.insert('PrepReports', { id: uid_('PR'), meetingId: m.id, generatedAt: r.generatedAt, generatedBy: c.email, trigger: 'يدوي', data: JSON.stringify(r) });
  audit_('حفظ نسخة من التقرير التحضيري', 'Meeting', m.id, m.entityId, '', null, { snapshot: s.id });
  return { id: s.id, generatedAt: s.generatedAt };
};

API_.getPrepSnapshot = function (c, p) {
  var s = Db.get('PrepReports', p.id);
  if (!s) throw new Error('النسخة غير موجودة');
  var m = requireMeeting_(c, s.meetingId);
  requirePrepAccess_(c, m);
  var r = JSON.parse(s.data); r.snapshot = true; r.canEditAgenda = false; r.canExport = can_(c, m.entityId, 'data.export');
  return r;
};

/* ============================ التقارير الإدارية ============================ */
var REPORT_TYPES = {
  meetings_board: 'تقرير اجتماعات مجلس الإدارة',
  meetings_assembly: 'تقرير اجتماعات الجمعية العمومية',
  meetings_entity: 'تقرير اجتماعات لجنة',
  decisions_period: 'تقرير القرارات الصادرة خلال فترة',
  incomplete: 'تقرير القرارات غير المكتملة',
  late: 'تقرير القرارات المتأخرة',
  owner_performance: 'تقرير أداء المسؤولين عن التنفيذ',
  entity_completion: 'تقرير نسبة الإنجاز لكل جهة',
  by_priority: 'تقرير القرارات حسب الأولوية',
  board_history: 'تقرير تاريخي لجميع قرارات المجلس',
  closed_period: 'تقرير القرارات المغلقة خلال فترة',
  not_started: 'تقرير القرارات التي لم يبدأ تنفيذها',
  repeated: 'تقرير القرارات التي تكررت مناقشتها دون إغلاق',
  cycle_kpi: 'مؤشرات الأداء لكل جهة ولكل دورة',
  meetings_period: 'تقرير الاجتماعات حسب الفترة أو اللجنة',
  meetings_status: 'تقرير حالات الاجتماعات (المنعقدة والمؤجلة والملغاة)',
  attendance: 'تقرير الحضور والغياب',
  minutes_pending: 'تقرير المحاضر غير المعتمدة',
  recommendations: 'تقرير التوصيات',
  by_department: 'تقرير المهام حسب القسم',
  users_activity: 'تقرير المستخدمين والعمليات',
  meetings_by_entity: 'تقرير عدد الاجتماعات لكل جهة'
};

var DEC_COLS = [['entityName', 'الجهة'], ['cycleNo', 'الدورة'], ['meetingNo', 'رقم الاجتماع'], ['meetingDate', 'تاريخ الاجتماع'], ['decisionNo', 'رقم القرار'],
  ['itemType', 'النوع'], ['subject', 'الموضوع'], ['text', 'نص القرار'], ['owner', 'المسؤول'], ['department', 'الإدارة'], ['priority', 'الأولوية'], ['execStatus', 'حالة التنفيذ'],
  ['progress', 'نسبة الإنجاز'], ['targetDate', 'التاريخ المستهدف'], ['actualDate', 'تاريخ الإنجاز'], ['dueState', 'حالة الموعد'], ['delayReason', 'سبب التأخير']];

API_.report = function (c, p) {
  if (!REPORT_TYPES[p.type]) throw new Error('نوع تقرير غير معروف');
  var M = maps_();
  var ents = Db.all('Entities');
  var boardIds = ents.filter(function (e) { return e.type === 'مجلس إدارة'; }).map(function (e) { return e.id; });
  var asmIds = ents.filter(function (e) { return e.type === 'جمعية عمومية'; }).map(function (e) { return e.id; });
  var f = p.filters || {};
  var out = { title: REPORT_TYPES[p.type], type: p.type, generatedAt: nowIso_(), orgName: settings_().orgName, filters: f };

  if (p.type === 'users_activity') {
    if (!c.isAdmin) throw new Error('DENIED: تقرير المستخدمين لمالك النظام ومدير النظام.');
    var au = Db.all('Audit').filter(function (a) { var d = String(a.at).slice(0, 10); return (!f.from || d >= f.from) && (!f.to || d <= f.to); });
    var roles = Db.all('UserRoles');
    out.columns = [['name', 'المستخدم'], ['email', 'البريد'], ['status', 'الحالة'], ['globalRole', 'الدور العام'], ['entities', 'عدد الجهات'], ['lastLoginAt', 'آخر دخول'], ['operations', 'العمليات في الفترة'], ['denied', 'محاولات مرفوضة']];
    out.rows = Db.all('Users').filter(function (u) { return userVisible_(c, u); }).map(function (u) {
      var mine = au.filter(function (a) { return lc_(a.user) === lc_(u.email); });
      return { name: u.name, email: u.email, status: u.status, globalRole: ({ owner: 'مالك النظام', admin: 'مدير نظام', user: 'مستخدم' })[u.globalRole] || u.globalRole, entities: roles.filter(function (r) { return lc_(r.email) === lc_(u.email); }).length,
        lastLoginAt: String(u.lastLoginAt || '').replace('T', ' ').slice(0, 16), operations: mine.filter(function (a) { return !/مرفوضة|^دخول$/.test(a.action); }).length, denied: mine.filter(function (a) { return /مرفوضة/.test(a.action); }).length };
    }).sort(function (a, b) { return b.operations - a.operations; });
    out.summary = { users: out.rows.length, operations: out.rows.reduce(function (a, r) { return a + r.operations; }, 0), denied: out.rows.reduce(function (a, r) { return a + r.denied; }, 0) };
    return out;
  }
  var meetingsIn = function () {
    return Db.all('Meetings').filter(function (m) {
      return !isTrue_(m.deleted) && can_(c, m.entityId, 'report.view') && canSeeMeeting_(c, m) && (!f.entityId || m.entityId === f.entityId) &&
        (!f.year || String(m.date).slice(0, 4) === String(f.year)) && (!f.cycleNo || normAr_(m.cycleNo) === normAr_(f.cycleNo)) &&
        (!f.from || m.date >= f.from) && (!f.to || m.date <= f.to);
    }).sort(function (a, b) { return a.date.localeCompare(b.date); });
  };
  if (p.type === 'meetings_status' || p.type === 'minutes_pending') {
    var td = today_();
    var ms = meetingsIn();
    if (p.type === 'minutes_pending') ms = ms.filter(function (m) { return scope_(c, m.entityId) === 'all' && m.date <= td && m.status !== 'ملغى' && m.status !== 'مؤجل' && m.minutesStatus !== 'معتمد'; });
    out.columns = [['entityName', 'الجهة'], ['cycleNo', 'الدورة'], ['meetingNo', 'رقم الاجتماع'], ['date', 'التاريخ'], ['meetingType', 'النوع'], ['status', 'الحالة'], ['statusReason', 'السبب'], ['minutesStatus', 'حالة المحضر']];
    out.rows = ms.map(function (m) { return { id: m.id, entityName: (M.ents[m.entityId] || {}).name, cycleNo: m.cycleNo, meetingNo: m.meetingNo, date: m.date, meetingType: m.meetingType, status: m.status, statusReason: m.statusReason, minutesStatus: m.minutesStatus || 'لم يُعد' }; });
    var bySt = {}; out.rows.forEach(function (r) { bySt[r.status] = (bySt[r.status] || 0) + 1; });
    out.summary = { meetings: out.rows.length, byStatus: bySt };
    out.groups = Object.keys(bySt).map(function (k) { return { name: k, total: bySt[k] }; });
    return out;
  }
  if (p.type === 'meetings_by_entity') {
    var gm = {};
    meetingsIn().forEach(function (m) {
      var nm = (M.ents[m.entityId] || {}).name || m.entityId;
      var r = gm[nm] || (gm[nm] = { name: nm, meetings: 0, held: 0, scheduled: 0, postponed: 0, cancelled: 0, minutesApproved: 0 });
      r.meetings++;
      if (m.status === 'ملغى') r.cancelled++; else if (m.status === 'مؤجل') r.postponed++; else if (m.status === 'منعقد' || m.date < today_()) r.held++; else r.scheduled++;
      if (m.minutesStatus === 'معتمد') r.minutesApproved++;
    });
    out.columns = [['name', 'الجهة'], ['meetings', 'الاجتماعات'], ['held', 'منعقدة'], ['scheduled', 'مجدولة'], ['postponed', 'مؤجلة'], ['cancelled', 'ملغاة'], ['minutesApproved', 'محاضر معتمدة']];
    out.rows = Object.keys(gm).map(function (k) { return gm[k]; }).sort(function (a, b) { return b.meetings - a.meetings; });
    out.summary = { meetings: out.rows.reduce(function (a, r) { return a + r.meetings; }, 0) };
    return out;
  }
  if (p.type === 'attendance') {
    var mids = {}; meetingsIn().filter(function (m) { return scope_(c, m.entityId) === 'all' && m.status !== 'ملغى'; }).forEach(function (m) { mids[m.id] = 1; });
    var per = {};
    Db.all('Attendees').filter(function (a) { return mids[a.meetingId]; }).forEach(function (a) {
      var k = a.personId || normAr_(a.name);
      var r = per[k] || (per[k] = { name: a.name, present: 0, excused: 0, absent: 0, total: 0 });
      r.total++; if (a.status === 'حاضر') r.present++; else if (a.status === 'معتذر') r.excused++; else r.absent++;
    });
    out.columns = [['name', 'الاسم'], ['total', 'الاجتماعات'], ['present', 'حاضر'], ['excused', 'معتذر'], ['absent', 'غائب'], ['rate', 'نسبة الحضور %']];
    out.rows = Object.keys(per).map(function (k) { var r = per[k]; r.rate = r.total ? Math.round(r.present * 100 / r.total) : 0; return r; }).sort(function (a, b) { return b.rate - a.rate || a.name.localeCompare(b.name, 'ar'); });
    out.summary = { meetings: Object.keys(mids).length, persons: out.rows.length };
    return out;
  }
  if (p.type === 'meetings_period') p.type = 'meetings_entity_any';
  if (/^meetings_/.test(p.type)) {
    var ids = p.type === 'meetings_board' ? boardIds : p.type === 'meetings_assembly' ? asmIds : (f.entityId ? [f.entityId] : null);
    if (p.type === 'meetings_entity' && !f.entityId) throw new Error('اختر الجهة أو اللجنة');
    if (p.type === 'meetings_entity_any') { out.type = 'meetings_period'; p.type = 'meetings_period'; }
    var mt = Db.all('Meetings').filter(function (m) {
      return !isTrue_(m.deleted) && (!ids || ids.indexOf(m.entityId) >= 0) && can_(c, m.entityId, 'report.view') && canSeeMeeting_(c, m) &&
        (!f.year || String(m.date).slice(0, 4) === String(f.year)) && (!f.cycleNo || normAr_(m.cycleNo) === normAr_(f.cycleNo)) &&
        (!f.meetingNo || normAr_(m.meetingNo) === normAr_(f.meetingNo)) &&
        (!f.from || m.date >= f.from) && (!f.to || m.date <= f.to);
    }).sort(function (a, b) { return a.date.localeCompare(b.date); });
    var vis = visibleDecisions_(c, 'report.view');
    out.columns = [['entityName', 'الجهة'], ['cycleNo', 'الدورة'], ['meetingNo', 'رقم الاجتماع'], ['date', 'التاريخ'], ['mode', 'المكان'], ['chair', 'رئيس الاجتماع'],
      ['present', 'الحضور'], ['decisions', 'عدد القرارات'], ['completed', 'المكتملة'], ['late', 'المتأخرة'], ['completionRate', 'نسبة الإنجاز %']];
    out.rows = mt.map(function (m) {
      var ds = vis.filter(function (d) { return d.meetingId === m.id; });
      var s = stats_(ds);
      return { id: m.id, entityName: (M.ents[m.entityId] || {}).name, cycleNo: m.cycleNo, meetingNo: m.meetingNo, date: m.date, mode: m.mode, chair: m.chair,
        present: Db.find('Attendees', function (a) { return a.meetingId === m.id && a.status === 'حاضر'; }).length,
        decisions: s.total, completed: s.completed, late: s.late, completionRate: s.completionRate };
    });
    out.summary = { meetings: out.rows.length, decisions: out.rows.reduce(function (a, r) { return a + r.decisions; }, 0) };
    return out;
  }

  var list = visibleDecisions_(c, 'report.view').filter(function (d) {
    if (f.entityId && d.entityId !== f.entityId) return false;
    if (f.year && d.year !== String(f.year)) return false;
    if (f.cycleNo && normAr_(d.cycleNo) !== normAr_(f.cycleNo)) return false;
    if (f.meetingNo && normAr_(d.meetingNo) !== normAr_(f.meetingNo)) return false;
    if (f.owner && normAr_(d.owner + ' ' + d.ownerEmails).indexOf(normAr_(f.owner)) < 0) return false;
    if (f.execStatus && d.execStatus !== f.execStatus) return false;
    if (f.priority && d.priority !== f.priority) return false;
    return true;
  });
  var inPeriod = function (dt) { return dt && (!f.from || dt >= f.from) && (!f.to || dt <= f.to); };
  var rows;
  switch (p.type) {
    case 'decisions_period': rows = list.filter(function (d) { return inPeriod(d.issueDate || d.meetingDate); }); break;
    case 'incomplete': rows = list.filter(function (d) { return d.due.isOpen; }); break;
    case 'late': rows = list.filter(function (d) { return d.due.isLate; }); break;
    case 'not_started': rows = list.filter(function (d) { return d.execStatus === 'لم يبدأ'; }); break;
    case 'closed_period': rows = list.filter(function (d) { return d.execStatus === 'مكتمل' && (!f.from && !f.to || inPeriod(d.actualDate)); }); break;
    case 'board_history': rows = list.filter(function (d) { return boardIds.indexOf(d.entityId) >= 0; }); break;
    case 'by_priority': rows = list.slice().sort(function (a, b) { return PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority); }); break;
    case 'recommendations': rows = list.filter(function (d) { return d.itemType === 'توصية' && (!f.from && !f.to || inPeriod(d.issueDate || d.meetingDate)); }); break;
    case 'repeated': rows = list.filter(function (d) { return d.due.isOpen && d.discussedCount >= 1; }).sort(function (a, b) { return b.discussedCount - a.discussedCount; }); break;
  }
  if (rows) {
    if (['decisions_period', 'board_history', 'incomplete', 'late', 'not_started', 'repeated', 'recommendations'].indexOf(p.type) >= 0)
      rows.sort(function (a, b) { return (a.issueDate || a.meetingDate || '').localeCompare(b.issueDate || b.meetingDate || '') || String(a.decisionNo).localeCompare(String(b.decisionNo), 'ar', { numeric: true }); });
    out.columns = DEC_COLS.slice();
    if (p.type === 'repeated') out.columns.push(['discussedCount', 'مرات إعادة المناقشة']);
    out.rows = rows.map(function (d) { var o = {}; out.columns.forEach(function (cl) { o[cl[0]] = cl[0] === 'dueState' ? d.due.dueState : (cl[0] === 'progress' ? d.progressNum : d[cl[0]]); }); o.id = d.id; return o; });
    out.summary = stats_(rows);
    if (p.type === 'by_priority') {
      out.groups = PRIORITIES.concat(['']).map(function (pr) { var g = rows.filter(function (d) { return (d.priority || '') === pr; }); var s = stats_(g); s.name = pr || '(غير محدد)'; return s; }).filter(function (g) { return g.total; });
    }
    return out;
  }
  // تقارير التجميع
  var groupBy = function (keyFn) {
    var g = {};
    list.forEach(function (d) { keyFn(d).forEach(function (k) { (g[k] = g[k] || []).push(d); }); });
    return g;
  };
  var g, cols = [['name', ''], ['total', 'الإجمالي'], ['completed', 'المكتملة'], ['remaining', 'المتبقية'], ['late', 'المتأخرة'], ['notStarted', 'لم يبدأ'], ['avgOpenProgress', 'متوسط إنجاز المفتوحة %'], ['completionRate', 'نسبة الإنجاز %']];
  if (p.type === 'owner_performance') { g = groupBy(function (d) { var o = splitList_(d.owner); return o.length ? o : ['(غير محدد)']; }); cols[0][1] = 'المسؤول'; }
  if (p.type === 'entity_completion') { g = groupBy(function (d) { return [d.entityName]; }); cols[0][1] = 'الجهة'; }
  if (p.type === 'by_department') { g = groupBy(function (d) { var o = String(d.department || '').split(/[،,]/).map(function (x) { return x.trim(); }).filter(String); return o.length ? o : ['(غير محدد)']; }); cols[0][1] = 'القسم'; }
  if (p.type === 'cycle_kpi') { g = groupBy(function (d) { return [d.entityName + ' — الدورة ' + (d.cycleNo || '(غير محددة)')]; }); cols[0][1] = 'الجهة / الدورة'; }
  out.columns = cols;
  out.rows = Object.keys(g).map(function (k) { var s = stats_(g[k]); s.name = k; return s; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'ar'); });
  out.summary = stats_(list);
  return out;
};

/* ============================ المحضر الرسمي ============================ */
API_.minutes = function (c, p) {
  var r = API_.getMeeting(c, { id: p.meetingId });
  r.orgName = settings_().orgName;
  r.generatedAt = nowIso_();
  return r;
};

/* ============================ سجل التدقيق ============================ */
API_.listAudit = function (c, p) {
  if (!c.isAdmin) throw new Error('DENIED: سجل التدقيق متاح لمالك النظام ومدير النظام.');
  if (!c.isOwner) requireCap_(c, 'audit');
  var allowed = c.isOwner ? null : c.admin.entities;
  var q = normAr_(p.q || '');
  var res = Db.all('Audit').filter(function (a) {
    if (allowed && allowed.indexOf('*') < 0 && allowed.indexOf(a.entityId) < 0 && lc_(a.user) !== c.email) return false;
    if (p.user && lc_(a.user).indexOf(lc_(p.user)) < 0) return false;
    if (p.action && a.action.indexOf(p.action) < 0) return false;
    if (p.entityId && a.entityId !== p.entityId) return false;
    if (p.from && a.at.slice(0, 10) < p.from) return false;
    if (p.to && a.at.slice(0, 10) > p.to) return false;
    if (p.decisionNo && normAr_(a.decisionNo) !== normAr_(p.decisionNo)) return false;
    if (q && normAr_(a.action + ' ' + a.before + ' ' + a.after + ' ' + a.objId).indexOf(q) < 0) return false;
    return true;
  }).map(clean_).sort(function (a, b) { return b.at.localeCompare(a.at); });
  return { total: res.length, rows: res.slice(0, num_(p.limit, 500)) };
};

/* ============================ تصدير البيانات ============================ */
API_.exportAll = function (c, p) {
  var ids = Db.all('Entities').filter(function (e) { return can_(c, e.id, 'data.export') && (!p.entityId || p.entityId === e.id); }).map(function (e) { return e.id; });
  if (!ids.length) throw new Error('DENIED: لا تملك صلاحية تصدير البيانات.');
  var M = maps_(), today = today_(), st = settings_();
  var ds = Db.all('Decisions').filter(function (d) { return ids.indexOf(d.entityId) >= 0 && !isTrue_(d.deleted) && canSeeDecision_(c, d); });
  var dIds = {}; ds.forEach(function (d) { dIds[d.id] = true; });
  var mts = Db.all('Meetings').filter(function (m) { return ids.indexOf(m.entityId) >= 0 && !isTrue_(m.deleted) && canSeeMeeting_(c, m); });
  audit_('تصدير البيانات', 'system', '', p.entityId || '', '', null, { entities: ids.length, decisions: ds.length });
  return {
    Entities: Db.all('Entities').filter(function (e) { return ids.indexOf(e.id) >= 0; }).map(clean_),
    Meetings: mts.map(function (m) { var o = clean_(m); o.entityName = (M.ents[m.entityId] || {}).name; return o; }),
    Decisions: ds.map(function (d) { var o = enrich_(d, today, st); o.dueState = o.due.dueState; o.isLate = o.due.isLate ? 'نعم' : 'لا'; delete o.due; return o; }),
    DecisionMeetings: Db.all('DecisionMeetings').filter(function (l) { return dIds[l.decisionId]; }).map(clean_),
    DecisionRelations: Db.all('DecisionRelations').filter(function (l) { return dIds[l.decisionId]; }).map(clean_),
    DecisionVersions: Db.all('DecisionVersions').filter(function (l) { return dIds[l.decisionId]; }).map(clean_),
    Updates: Db.all('Updates').filter(function (l) { return dIds[l.decisionId]; }).map(clean_)
  };
};
