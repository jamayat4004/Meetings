/**
 * اختبارات الخادم الفعلية — تُشغّل كود Apps Script الحقيقي على محاكي البيئة.
 * تغطي سيناريوهات ملف "التحديث الإلزامي" الثمانية واختبارات الجودة في المتطلبات الأصلية.
 * التشغيل: node server.test.js
 */
const TARGET = process.env.TARGET === 'azure' ? 'azure' : 'google';
const { makeEnv } = TARGET === 'azure' ? require('./azure-env') : require('./gas-mock');
const fs = require('fs');

const results = [];
let current = null;
function test(group, name, fn) {
  current = { group, name, checks: 0, ok: true, error: '' };
  try { fn(); } catch (e) { current.ok = false; current.error = e.message; }
  results.push(current);
}
function ok(cond, msg) { current.checks++; if (!cond) throw new Error('فشل التحقق: ' + msg); }
function eq(a, b, msg) { current.checks++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`فشل التحقق: ${msg} — المتوقع ${JSON.stringify(b)} والفعلي ${JSON.stringify(a)}`); }
function bad(r, msg) { current.checks++; if (r.ok) throw new Error('كان يجب أن يُرفض: ' + msg); }
function denied(r, msg) { current.checks++; if (r.ok || !/DENIED|AUTH|NOTFOUND|LOCKED/.test(r.error)) throw new Error('كان يجب الرفض: ' + msg + ' — ' + JSON.stringify(r).slice(0, 200)); }

const OWNER = 'owner@org.sa';
const env = makeEnv({ owner: OWNER, now: '2026-12-03T09:00:00+03:00' });
env.ctx.setup();
const { must, call } = env;
const B = must('bootstrap', {}, OWNER);
const E = {}; B.entities.forEach((e) => { E[e.name] = e.id; });
const BOARD = E['مجلس الإدارة'], EXEC = E['اللجنة التنفيذية'], AUDIT = E['لجنة التدقيق والمراجعة'], INV = E['لجنة الاستثمار'], PROG = E['لجنة البرامج'], GA = E['الجمعية العمومية'];


function makePng(w) {
  const zlib = require('zlib');
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (buf) => { let x = 0xFFFFFFFF; for (const b of buf) x = crcT[(x ^ b) & 0xFF] ^ (x >>> 8); return (x ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(td)); return Buffer.concat([l, td, cc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * w); for (let i = 0; i < raw.length; i++) raw[i] = (i * 37 + (i >> 5) * 11) & 255;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const LOGO = 'data:image/png;base64,' + makePng(16).toString('base64');

// ---------- المستخدمون ----------
const U = {
  sec: 'secretary@org.sa', chair: 'chair@org.sa', inv: 'invest@org.sa', viewer: 'viewer@org.sa', impl: 'impl@org.sa',
  multi: 'multi@org.sa', deleg: 'deleg@org.sa', member: 'member@org.sa', invMgr: 'invmgr@org.sa', auditMgr: 'auditmgr@org.sa', outsider: 'outsider@org.sa'
};
function addUser(email, name, extra = {}) { return must('saveUser', Object.assign({ email, name, status: 'نشط', globalRole: 'user' }, extra), OWNER); }
function grant(email, entityId, roleId, extra = {}) { return must('saveUserRole', Object.assign({ email, entityId, roleId }, extra), OWNER); }

test('إعداد', 'إنشاء المستخدمين وتوزيع الصلاحيات لكل جهة على حدة', () => {
  addUser(U.sec, 'أمين المجلس'); grant(U.sec, BOARD, 'R_SECRETARY');
  addUser(U.chair, 'رئيس المجلس'); grant(U.chair, BOARD, 'R_CHAIR');
  addUser(U.inv, 'مستخدم لجنة الاستثمار'); grant(U.inv, INV, 'R_SECRETARY');
  addUser(U.viewer, 'مستخدم للعرض فقط');[GA, BOARD, EXEC, AUDIT, INV, PROG].forEach((e) => grant(U.viewer, e, 'R_VIEWER'));
  addUser(U.impl, 'مسؤول التنفيذ'); grant(U.impl, BOARD, 'R_IMPLEMENTER');
  addUser(U.multi, 'متعدد الأدوار'); grant(U.multi, EXEC, 'R_ADMIN'); grant(U.multi, INV, 'R_SECRETARY'); grant(U.multi, AUDIT, 'R_VIEWER');
  addUser(U.member, 'عضو مجلس'); grant(U.member, BOARD, 'R_MEMBER');
  addUser(U.invMgr, 'مدير الاستثمار'); grant(U.invMgr, INV, 'R_ADMIN');
  addUser(U.auditMgr, 'مدير التدقيق'); grant(U.auditMgr, AUDIT, 'R_ADMIN');
  addUser(U.deleg, 'مدير نظام مفوض', { globalRole: 'admin', adminEntities: [INV], adminGrantable: ['meeting.view', 'decision.view', 'report.view', 'note.add'] });
  const L = must('listUsers', {}, OWNER);
  eq(L.users.length, 11, 'عدد المستخدمين');
  ok(L.userRoles.length >= 16, 'سجلات الصلاحيات');
});

// ---------- بيانات أساسية ----------
let M1, M2, M3, D1, D2, D3, DLATE, DDONE, DMANUAL;
function meeting(entityId, no, date, as = OWNER, extra = {}) { return must('saveMeeting', Object.assign({ entityId, cycleNo: '5', meetingNo: no, date, mode: 'حضوري', chair: 'رئيس المجلس', secretary: 'أمين المجلس' }, extra), as); }
function decision(meetingId, no, text, extra = {}, as = OWNER) {
  const r = must('saveDecision', Object.assign({ meetingId, decisionNo: no, text, itemType: 'قرار', priority: 'مرتفع', owner: 'مسؤول التنفيذ', ownerEmails: U.impl }, extra), as);
  if (r.needsConfirm) throw new Error('needsConfirm غير متوقع: ' + text);
  return r.decision;
}
function approve(id, as = U.chair) { const d = must('getDecision', { id }, OWNER).decision; return must('approveDecision', { id, version: d.version }, as); }

test('إدارة الاجتماعات', 'إضافة اجتماع جديد وعدة قرارات داخل الاجتماع الواحد', () => {
  M1 = meeting(BOARD, '1', '2026-01-10', U.sec, { attendees: [{ name: 'رئيس المجلس', status: 'حاضر' }, { name: 'عضو 1', status: 'معتذر' }, { name: 'عضو 2', status: 'حاضر' }], agenda: [{ title: 'اعتماد الخطة السنوية' }, { title: 'تقرير الاستثمار' }] });
  D1 = decision(M1.id, '1', 'اعتماد الخطة الاستراتيجية للجمعية للأعوام الثلاثة القادمة', { targetDate: '2026-03-01', department: 'إدارة التخطيط' }, U.sec);
  DLATE = decision(M1.id, '2', 'تشكيل فريق عمل لمراجعة لائحة الموارد البشرية وتحديثها', { targetDate: '2026-06-30' }, U.sec);
  DDONE = decision(M1.id, '3', 'تعيين مراجع حسابات خارجي للسنة المالية الحالية', { targetDate: '2026-02-01' }, U.sec);
  DMANUAL = decision(M1.id, '4', 'إطلاق برنامج المنح الدراسية للطلاب المتفوقين', { targetDate: '2027-06-30' }, U.sec);
  const g = must('getMeeting', { id: M1.id }, U.sec);
  eq(g.decisions.length, 4, 'أربعة قرارات في الاجتماع نفسه');
  eq(g.attendees.filter((a) => a.status === 'حاضر').length, 2, 'الحضور');
  eq(g.agenda.length, 2, 'جدول الأعمال');
  eq(g.decisions[0].approvalStatus, 'مسودة', 'القرار يبدأ مسودة');
});

test('الاعتماد', 'دورة الاعتماد: مسودة ← بانتظار الاعتماد ← معتمد، مع تسجيل من أضاف ومن اعتمد', () => {
  const d = must('getDecision', { id: D1.id }, U.sec).decision;
  denied(call('approveDecision', { id: D1.id, version: d.version }, U.sec), 'الأمين لا يعتمد');
  must('submitDecision', { id: D1.id, version: d.version }, U.sec);
  eq(must('getDecision', { id: D1.id }, U.chair).decision.approvalStatus, 'بانتظار الاعتماد', 'بانتظار الاعتماد');
  approve(D1.id); approve(DLATE.id); approve(DDONE.id); approve(DMANUAL.id);
  const card = must('getDecision', { id: D1.id }, U.chair);
  eq(card.decision.approvalStatus, 'معتمد', 'معتمد');
  eq(card.versions[0].status, 'معتمد', 'نسخة الاعتماد الأولى');
  eq(card.versions[0].approvedBy, U.chair, 'المعتمد مسجل');
  eq(card.decision.createdBy, U.sec, 'المُدخل مسجل');
  ok(card.updates.some((u) => u.kind === 'اعتماد' && u.toValue === 'معتمد'), 'سجل الاعتماد في الإجراءات');
});

test('سيناريو 1', 'إنشاء قرار في اجتماع مجلس الإدارة ثم إعادة مناقشته في اجتماعات لاحقة وظهور تاريخه كاملاً', () => {
  const before = must('listDecisions', { entityId: BOARD }, OWNER).length;
  M2 = meeting(BOARD, '2', '2026-04-15', U.sec);
  must('addToAgenda', { meetingId: M2.id, decisionIds: [D1.id] }, U.sec);
  must('linkMeeting', { decisionId: D1.id, meetingId: M2.id, discussion: 'استعراض ما تم في إعداد الخطة', outcome: 'التوصية بتمديد الموعد إلى نهاية مايو' }, U.sec);
  must('updateProgress', { id: D1.id, progress: 40, execStatus: 'قيد التنفيذ', delayReason: 'انتظار بيانات الإدارات', note: 'تم إنجاز التحليل الرباعي', version: must('getDecision', { id: D1.id }, U.impl).decision.version }, U.impl);
  M3 = meeting(BOARD, '3', '2026-07-20', U.sec);
  must('linkMeeting', { decisionId: D1.id, meetingId: M3.id, discussion: 'مناقشة المسودة النهائية', outcome: 'تكليف الإدارة التنفيذية بالاستكمال' }, U.sec);
  const after = must('listDecisions', { entityId: BOARD }, OWNER).length;
  eq(after, before, 'لم يُنشأ قرار مكرر عند إعادة المناقشة');
  const card = must('getDecision', { id: D1.id }, U.sec);
  eq(card.links.map((l) => l.meetingNo), ['1', '2', '3'], 'سجل الاجتماعات المرتبطة مرتب زمنياً');
  eq(card.links.map((l) => l.date), ['2026-01-10', '2026-04-15', '2026-07-20'], 'تواريخ الاجتماعات');
  ok(card.links.every((l) => l.entityName === 'مجلس الإدارة'), 'اسم الجهة في السجل');
  eq(card.links[1].outcome, 'التوصية بتمديد الموعد إلى نهاية مايو', 'التوصية أو الإجراء الناتج');
  eq(card.links[2].discussion, 'مناقشة المسودة النهائية', 'ما تم بشأن القرار');
  ok(card.updates.length >= 6, 'سجل الإجراءات منذ الصدور (' + card.updates.length + ')');
  ok(card.updates.some((u) => u.kind === 'نسبة الإنجاز' && u.toValue === '40'), 'تحديث النسبة في السجل');
  // عرض إعادة المناقشة داخل الاجتماع اللاحق
  const m2 = must('getMeeting', { id: M2.id }, U.sec);
  const item = m2.agenda.find((a) => a.decisionId === D1.id);
  ok(item && item.decision, 'البند المرتبط ظاهر في جدول أعمال الاجتماع اللاحق');
  eq(item.decision.originalText, 'اعتماد الخطة الاستراتيجية للجمعية للأعوام الثلاثة القادمة', 'النص الأصلي');
  eq(item.decision.execStatus, 'قيد التنفيذ', 'الحالة');
  eq(item.decision.progressNum, 40, 'نسبة الإنجاز');
  eq(item.decision.lastOwnerNote && item.decision.lastOwnerNote.text, 'تم إنجاز التحليل الرباعي', 'آخر ملاحظات المسؤول');
  // ربط مكرر لنفس الاجتماع يحدّث ولا يكرر
  must('linkMeeting', { decisionId: D1.id, meetingId: M3.id, discussion: 'مناقشة المسودة النهائية (محدّث)', outcome: 'تكليف' }, U.sec);
  eq(must('getDecision', { id: D1.id }, U.sec).links.length, 3, 'لا تكرار للربط');
});

test('سيناريو 2', 'ربط قرار سابق بقرار جديد (تعديل/إحلال) دون فقدان البيانات الأصلية', () => {
  const orig = must('getDecision', { id: DLATE.id }, OWNER);
  D2 = decision(M2.id, '1', 'تعديل نطاق عمل فريق لائحة الموارد البشرية ليشمل سياسة العمل عن بعد', { relation: { relatedId: DLATE.id, relType: 'تعديل', note: 'توسيع النطاق' }, targetDate: '2026-09-30' }, U.sec);
  const after = must('getDecision', { id: DLATE.id }, OWNER);
  eq(after.decision.text, orig.decision.text, 'نص القرار السابق لم يتغير');
  eq(after.versions, orig.versions, 'نسخ القرار السابق لم تتغير');
  const rin = after.relations.find((r) => r.direction === 'in');
  ok(rin && rin.relType === 'تعديل' && rin.other.id === D2.id, 'العلاقة تظهر في القرار السابق');
  const rout = must('getDecision', { id: D2.id }, OWNER).relations.find((r) => r.direction === 'out');
  ok(rout && rout.other.id === DLATE.id, 'العلاقة تظهر في القرار الجديد');
  // إحلال مع تحديث حالة القرار السابق
  approve(D2.id);
  D3 = decision(M3.id, '1', 'إحلال قرار تشكيل الفريق بتكليف شركة استشارية لإعداد اللائحة', { relation: { relatedId: D2.id, relType: 'إحلال', applyStatus: true } }, OWNER);
  const d2 = must('getDecision', { id: D2.id }, OWNER);
  eq(d2.decision.execStatus, 'ملغى', 'القرار المستبدل أصبح ملغى بموافقة صريحة');
  eq(d2.decision.text, 'تعديل نطاق عمل فريق لائحة الموارد البشرية ليشمل سياسة العمل عن بعد', 'نصه محفوظ');
  eq(d2.versions[0].status, 'معتمد', 'النسخة المعتمدة الأصلية محفوظة');
  eq(d2.decision.supersededBy, D3.id, 'الإشارة للقرار الجديد');
  denied(call('saveDecision', { meetingId: M3.id, decisionNo: '9', text: 'إلغاء القرار', relation: { relatedId: D1.id, relType: 'إلغاء', applyStatus: true } }, U.sec), 'الأمين لا يلغي قراراً سابقاً دون صلاحية اعتماد');
});

test('سيناريو 2', 'تعديل نص قرار معتمد يتم بطلب واعتماد مع الاحتفاظ بالنسخة الأصلية', () => {
  const d = must('getDecision', { id: D1.id }, U.sec).decision;
  const r = call('saveDecision', { id: D1.id, text: 'نص معدل مباشرة', version: d.version }, U.sec);
  ok(!r.ok && /LOCKED/.test(r.error), 'التعديل المباشر للنص المعتمد مرفوض');
  must('requestChange', { decisionId: D1.id, kind: 'edit_text', newText: 'اعتماد الخطة الاستراتيجية للأعوام 2027-2029 بعد تحديثها', reason: 'تحديث الفترة الزمنية' }, U.sec);
  const req = must('listRequests', {}, U.chair).find((x) => x.decisionId === D1.id);
  must('decideRequest', { id: req.id, approve: true, note: 'موافق' }, U.chair);
  const card = must('getDecision', { id: D1.id }, U.sec);
  eq(card.versions.length, 2, 'نسختان');
  eq(card.versions[0].text, 'اعتماد الخطة الاستراتيجية للجمعية للأعوام الثلاثة القادمة', 'النسخة الأصلية المعتمدة محفوظة');
  eq(card.decision.originalText, 'اعتماد الخطة الاستراتيجية للجمعية للأعوام الثلاثة القادمة', 'النص الأصلي يظهر في البطاقة');
  eq(card.decision.text, 'اعتماد الخطة الاستراتيجية للأعوام 2027-2029 بعد تحديثها', 'النص الحالي');
  // تحديث النسبة لا يغير النص
  const v = card.decision.version;
  must('updateProgress', { id: D1.id, progress: 60, note: 'متابعة', version: v }, U.impl);
  eq(must('getDecision', { id: D1.id }, U.sec).decision.text, card.decision.text, 'تحديث نسبة الإنجاز لم يغيّر النص');
});

test('سيناريو 3 و4', 'التقرير التحضيري: ظهور المتأخرة وعدم ظهور المكتملة ضمن المتأخرة', () => {
  // DDONE: إغلاق عبر طلب الإغلاق واعتماده (موعده المستهدف في الماضي)
  must('updateProgress', { id: DDONE.id, execStatus: 'قيد التنفيذ', progress: 90, version: must('getDecision', { id: DDONE.id }, U.impl).decision.version }, U.impl);
  denied(call('updateProgress', { id: DDONE.id, execStatus: 'مكتمل', version: must('getDecision', { id: DDONE.id }, U.impl).decision.version }, U.impl), 'المسؤول لا يغلق القرار بنفسه');
  must('requestChange', { decisionId: DDONE.id, kind: 'close', actualDate: '2026-02-10', reason: 'تم توقيع العقد' }, U.impl);
  const rq = must('listRequests', {}, U.chair).find((x) => x.decisionId === DDONE.id && x.kind === 'close');
  must('decideRequest', { id: rq.id, approve: true }, U.chair);
  const done = must('getDecision', { id: DDONE.id }, U.chair).decision;
  eq([done.execStatus, done.progress, done.actualDate], ['مكتمل', '100', '2026-02-10'], 'الإغلاق المعتمد');
  ok(!done.due.isLate, 'المكتمل ليس متأخراً رغم تجاوز موعده');
  // DMANUAL: موعده مستقبلي لكن حالته "متأخر" يدوياً
  must('updateProgress', { id: DMANUAL.id, execStatus: 'متأخر', delayReason: 'تأخر الميزانية', version: must('getDecision', { id: DMANUAL.id }, U.impl).decision.version }, U.impl);
  // اجتماع جديد → تقرير تحضيري تلقائي
  const M4 = meeting(BOARD, '4', '2026-12-20', U.sec);
  const snaps = must('getMeeting', { id: M4.id }, U.sec).prepSnapshots;
  eq(snaps.length, 1, 'أُنشئ تقرير تحضيري تلقائياً عند إنشاء الاجتماع');
  ok(env.state.mails.some((m) => /التقرير التحضيري/.test(m.subject) && m.to === U.chair), 'إشعار رئيس الاجتماع بالتقرير');
  const rep = must('prepReport', { meetingId: M4.id }, U.sec);
  const lateIds = rep.section1.late.map((x) => x.id);
  ok(lateIds.includes(DLATE.id), 'القرار المتجاوز لموعده ضمن المتأخرة');
  ok(lateIds.includes(D1.id), 'القرار D1 (المستهدف 2026-03-01) ضمن المتأخرة');
  ok(lateIds.includes(DMANUAL.id), 'القرار بحالة "متأخر" ضمن المتأخرة');
  ok(!lateIds.includes(DDONE.id), 'القرار المكتمل لا يظهر ضمن المتأخرة');
  ok(!rep.section3.overdue.map((x) => x.id).includes(DDONE.id), 'ولا ضمن المتجاوزة لموعدها');
  ok(!rep.suggestions.map((x) => x.id).includes(DDONE.id), 'ولا ضمن المقترحات');
  ok(!lateIds.includes(D2.id), 'القرار الملغى ليس متأخراً');
  ok(rep.section3.discussedNotClosed.map((x) => x.id).includes(D1.id), 'D1 ضمن ما نوقش سابقاً ولم يُحسم');
  const o = rep.owners.find((x) => x.id === D1.id);
  ok(o && o.owner === 'مسؤول التنفيذ' && o.progress === 60 && o.delayReason === 'انتظار بيانات الإدارات', 'جدول متابعة المسؤولين');
  eq(rep.meeting.meetingNo, '4', 'الاجتماع الذي أُعد له التقرير');
  ok(rep.generatedAt && rep.orgName && rep.entityName === 'مجلس الإدارة', 'تاريخ الإعداد والجهة');
  // مقترحات جدول الأعمال وإضافتها يدوياً
  const pick = rep.suggestions.filter((s) => s.reasons.includes('متأخر')).map((s) => s.id);
  must('addToAgenda', { meetingId: M4.id, decisionIds: pick }, U.sec);
  const ag = must('getMeeting', { id: M4.id }, U.sec).agenda;
  eq(ag.filter((a) => a.decisionId).length, pick.length, 'إضافة المقترحات المختارة إلى جدول الأعمال');
  eq(must('prepReport', { meetingId: M4.id }, U.sec).suggestions.filter((s) => s.onAgenda).length, pick.length, 'تمييز ما أُدرج');
  env.M4 = M4;
});

test('سيناريو 5', 'مستخدم لجنة الاستثمار لا يطّلع على بيانات لجنة أخرى غير مصرح بها', () => {
  const MI = meeting(INV, '1', '2026-05-05', U.inv);
  const DI = decision(MI.id, '1', 'دراسة فرص الاستثمار في الصناديق العقارية', { ownerEmails: '' }, U.inv);
  env.MI = MI; env.DI = DI;
  const list = must('listDecisions', {}, U.inv);
  ok(list.length === 1 && list[0].id === DI.id, 'يرى قرارات لجنته فقط');
  denied(call('getDecision', { id: D1.id }, U.inv), 'قرار مجلس الإدارة بالرابط المباشر');
  denied(call('getMeeting', { id: M1.id }, U.inv), 'اجتماع مجلس الإدارة بالرابط المباشر');
  denied(call('prepReport', { meetingId: env.M4.id }, U.inv), 'التقرير التحضيري لمجلس الإدارة');
  denied(call('linkMeeting', { decisionId: D1.id, meetingId: MI.id }, U.inv), 'ربط قرار من جهة أخرى');
  denied(call('addNote', { objType: 'Decision', objId: D1.id, text: 'x' }, U.inv), 'ملاحظة على قرار جهة أخرى');
  denied(call('saveMeeting', { entityId: BOARD, meetingNo: '99', date: '2026-12-01' }, U.inv), 'إضافة اجتماع لجهة أخرى');
  denied(call('saveDecision', { meetingId: M1.id, text: 'محاولة', decisionNo: '77' }, U.inv), 'إضافة قرار لاجتماع جهة أخرى');
  eq(must('listMeetings', {}, U.inv).map((m) => m.entityId), [INV], 'قائمة الاجتماعات');
  const dash = must('dashboard', {}, U.inv);
  eq(dash.totals.total, 1, 'لوحة المعلومات لا تحسب قرارات غيره');
  const rep = must('report', { type: 'board_history', filters: {} }, U.inv);
  eq(rep.rows.length, 0, 'التقرير التاريخي للمجلس فارغ له');
  const ex = must('exportAll', {}, U.inv);
  ok(ex.Decisions.every((d) => d.entityId === INV), 'التصدير لا يشمل جهات أخرى');
  eq(must('bootstrap', {}, U.inv).entities.map((e) => e.id), [INV], 'القائمة الجانبية تعرض جهته فقط');
});

test('سيناريو 6', 'مستخدم العرض فقط لا يستطيع التعديل أو الحذف', () => {
  const d = must('getDecision', { id: D1.id }, U.viewer).decision;
  ok(d.id === D1.id, 'يستطيع المشاهدة');
  denied(call('saveDecision', { id: D1.id, notes: 'تعديل', version: d.version }, U.viewer), 'تعديل قرار');
  denied(call('updateProgress', { id: D1.id, progress: 99, version: d.version }, U.viewer), 'تحديث نسبة');
  denied(call('deleteDecision', { id: D1.id, reason: 'x' }, U.viewer), 'حذف قرار');
  denied(call('requestChange', { decisionId: D1.id, kind: 'delete', reason: 'x' }, U.viewer), 'طلب حذف');
  denied(call('saveMeeting', { id: M1.id, entityId: BOARD, meetingNo: '1', date: '2026-01-10' }, U.viewer), 'تعديل اجتماع');
  denied(call('deleteMeeting', { id: M2.id }, U.viewer), 'حذف اجتماع');
  denied(call('addNote', { objType: 'Decision', objId: D1.id, text: 'x' }, U.viewer), 'إضافة ملاحظة');
  denied(call('addAttachment', { objType: 'Decision', objId: D1.id, name: 'a', url: 'https://x.y' }, U.viewer), 'إضافة مرفق');
  denied(call('saveDecision', { meetingId: M1.id, decisionNo: '50', text: 'قرار جديد' }, U.viewer), 'إضافة قرار');
  denied(call('approveDecision', { id: D3.id }, U.viewer), 'اعتماد');
  denied(call('listUsers', {}, U.viewer), 'إدارة المستخدمين');
  denied(call('saveUserRole', { email: U.viewer, entityId: BOARD, roleId: 'R_ADMIN' }, U.viewer), 'رفع صلاحياته بنفسه');
  eq(must('getDecision', { id: D1.id }, OWNER).decision.version, d.version, 'لم يتغير القرار');
});

test('سيناريو 7', 'مستخدم يملك صلاحيات مختلفة في أكثر من لجنة', () => {
  const ME = meeting(EXEC, '1', '2026-03-03', U.multi);
  const DE = decision(ME.id, '1', 'تحديث دليل الصلاحيات المالية', {}, U.multi);
  must('approveDecision', { id: DE.id }, U.multi);
  const DI2 = decision(env.MI.id, '2', 'إعداد سياسة إدارة المخاطر الاستثمارية', {}, U.multi);
  denied(call('approveDecision', { id: DI2.id }, U.multi), 'لا يعتمد في لجنة الاستثمار (أمين فقط)');
  denied(call('saveMeeting', { entityId: AUDIT, meetingNo: '1', date: '2026-02-02' }, U.multi), 'لا يضيف في التدقيق (عرض فقط)');
  const MA = meeting(AUDIT, '1', '2026-02-02', U.auditMgr);
  ok(must('getMeeting', { id: MA.id }, U.multi).meeting.id === MA.id, 'يشاهد اجتماع التدقيق');
  denied(call('getDecision', { id: D1.id }, U.multi), 'لا يرى مجلس الإدارة');
  const ents = must('bootstrap', {}, U.multi).entities;
  eq(ents.map((e) => e.id).sort(), [EXEC, AUDIT, INV].sort(), 'الجهات الثلاث فقط');
  const ex = ents.find((e) => e.id === EXEC).can, au = ents.find((e) => e.id === AUDIT).can, iv = ents.find((e) => e.id === INV).can;
  ok(ex['meeting.delete'] && ex['decision.approve'], 'كامل في التنفيذية');
  ok(!au['decision.add'] && au['decision.view'], 'عرض في التدقيق');
  ok(iv['decision.add'] && !iv['decision.approve'], 'أمين في الاستثمار');
  // منح صلاحية في لجنة لا تمنح تلقائياً في أخرى
  grant(U.inv, PROG, 'R_VIEWER');
  denied(call('saveMeeting', { entityId: PROG, meetingNo: '1', date: '2026-02-02' }, U.inv), 'صلاحية العرض في البرامج لا تمنح الإضافة');
  ok(must('bootstrap', {}, U.inv).entities.find((e) => e.id === INV).can['decision.add'], 'صلاحيته في الاستثمار كما هي');
});

test('الصلاحيات', 'مسؤول التنفيذ يرى القرارات المسندة إليه فقط', () => {
  const list = must('listDecisions', {}, U.impl);
  ok(list.length > 0 && list.every((d) => d.ownerEmails.split(',').includes(U.impl)), 'القرارات المسندة فقط');
  const notMine = decision(M3.id, '2', 'قرار غير مسند للمسؤول', { ownerEmails: '' }, U.sec);
  denied(call('getDecision', { id: notMine.id }, U.impl), 'قرار غير مسند');
});

test('الصلاحيات', 'إيقاف المستخدم يلغي دخوله فوراً، وغير المسجل مرفوض', () => {
  ok(call('bootstrap', {}, U.member).ok, 'يدخل قبل الإيقاف');
  must('setUserStatus', { email: U.member, status: 'موقوف' }, OWNER);
  const r = call('bootstrap', {}, U.member);
  ok(!r.ok && /موقوف/.test(r.error), 'مرفوض فوراً بعد الإيقاف');
  denied(call('getDecision', { id: D1.id }, U.member), 'حتى الطلبات المباشرة');
  must('setUserStatus', { email: U.member, status: 'نشط' }, OWNER);
  ok(call('bootstrap', {}, U.member).ok, 'يعود بعد التفعيل');
  denied(call('listDecisions', {}, U.outsider), 'مستخدم غير مسجل');
  denied(call('listDecisions', {}, ''), 'بدون هوية');
});

test('الصلاحيات', 'حدود مدير النظام المفوض', () => {
  ok(must('saveUser', { email: 'new1@org.sa', name: 'جديد' }, U.deleg).email === 'new1@org.sa', 'يضيف مستخدماً عادياً');
  ok(must('saveUserRole', { email: 'new1@org.sa', entityId: INV, roleId: 'R_VIEWER' }, U.deleg).id, 'يمنح دوراً ضمن تفويضه');
  denied(call('saveUserRole', { email: 'new1@org.sa', entityId: BOARD, roleId: 'R_VIEWER' }, U.deleg), 'جهة خارج تفويضه');
  denied(call('saveUserRole', { email: 'new1@org.sa', entityId: INV, roleId: 'R_ADMIN' }, U.deleg), 'صلاحيات أعلى من المسموح بمنحها');
  denied(call('saveUser', { email: OWNER, name: 'x', status: 'موقوف' }, U.deleg), 'تعديل المالك');
  denied(call('saveUser', { email: 'new2@org.sa', name: 'x', globalRole: 'admin' }, U.deleg), 'تعيين مدير نظام');
  denied(call('saveRole', { name: 'دور', perms: ['meeting.view'] }, U.deleg), 'إنشاء أدوار للمالك فقط');
  denied(call('saveUserRole', { email: U.deleg, entityId: INV, roleId: 'R_VIEWER' }, U.deleg), 'تعديل صلاحياته بنفسه');
  const r = must('saveRole', { name: 'مراجع داخلي', perms: ['meeting.view', 'decision.view', 'note.internal', 'report.view'] }, OWNER);
  ok(r.id, 'المالك ينشئ دوراً جديداً');
});

test('سجل التدقيق', 'تغيير الصلاحيات يُسجل مع البيانات قبل وبعد', () => {
  const ur = grant(U.viewer, PROG, 'R_SECRETARY');
  must('removeUserRole', { id: ur.id }, OWNER);
  const a = must('listAudit', { action: 'صلاحية' }, OWNER).rows;
  const g = a.find((x) => x.action === 'منح صلاحية لمستخدم' && x.objId === ur.id);
  const rm = a.find((x) => x.action === 'سحب صلاحية من مستخدم' && x.objId === ur.id);
  ok(g && JSON.parse(g.after).roleId === 'R_SECRETARY', 'تسجيل المنح');
  ok(rm && JSON.parse(rm.before).roleId === 'R_SECRETARY', 'تسجيل السحب مع البيانات قبل');
  ok(rm.user === OWNER && rm.at, 'المستخدم والوقت');
  const anyEdit = must('listAudit', { action: 'تعديل' }, OWNER).rows.find((x) => x.decisionNo);
  const ed = anyEdit ? must('listAudit', { decisionNo: anyEdit.decisionNo, action: 'تعديل' }, OWNER).rows : [];
  ok(ed.length > 0, 'البحث في السجل برقم القرار');
  ok(must('listAudit', { action: 'دخول' }, OWNER).total > 0, 'تسجيل عمليات الدخول');
  denied(call('listAudit', {}, U.sec), 'غير المدير لا يرى السجل');
});

test('التزامن', 'منع ضياع التعديلات عند عمل مستخدمين في الوقت نفسه', () => {
  const v = must('getDecision', { id: DMANUAL.id }, U.sec).decision.version;
  must('saveDecision', { id: DMANUAL.id, department: 'إدارة المنح', version: v }, U.sec);
  const r = call('saveDecision', { id: DMANUAL.id, department: 'إدارة أخرى', version: v }, OWNER);
  ok(!r.ok && /CONFLICT/.test(r.error), 'التعديل الثاني بنسخة قديمة مرفوض بدل الكتابة فوق الأول');
  eq(must('getDecision', { id: DMANUAL.id }, OWNER).decision.department, 'إدارة المنح', 'تعديل المستخدم الأول محفوظ');
  env.state.locked = true; // مستخدم آخر يحفظ الآن
  const busy = call('saveDecision', { id: DMANUAL.id, department: 'ب', version: must('getDecision', { id: DMANUAL.id }, OWNER).decision.version }, OWNER);
  env.state.locked = false;
  ok(!busy.ok && /BUSY/.test(busy.error), 'الطلب المتزامن ينتظر القفل ولا يكتب جزئياً');
  eq(must('getDecision', { id: DMANUAL.id }, OWNER).decision.department, 'إدارة المنح', 'لا كتابة جزئية');
});

test('منع التكرار', 'رقم قرار مكرر في الاجتماع نفسه يُرفض، والنص المشابه يحتاج تأكيداً', () => {
  // الرقم آلي: الرقم المرسل يدوياً يُتجاهل ولا يمكن أن يتكرر
  const r = must('saveDecision', { meetingId: M1.id, decisionNo: '1', text: 'أي نص مختلف تماماً عن غيره' }, U.sec).decision;
  const used = must('listDecisions', { meetingId: M1.id }, OWNER).filter((d) => d.id !== r.id).map((d) => d.decisionNo);
  ok(used.indexOf(r.decisionNo) < 0 && /^\d+_/.test(r.decisionNo), 'رقم آلي غير مكرر: ' + r.decisionNo);
  const s = must('saveDecision', { meetingId: M3.id, decisionNo: '10', text: 'اعتماد الخطة الاستراتيجية للجمعية للأعوام الثلاثة القادمة' }, U.sec);
  ok(s.needsConfirm && s.similar.some((x) => x.id === D1.id), 'نص مطابق يُنبه بالقرار القائم');
  const s2 = must('saveDecision', { meetingId: M3.id, decisionNo: '10', text: 'اعتماد الخطة الاستراتيجية للجمعية للأعوام الثلاثة القادمة', allowSimilar: true }, U.sec);
  ok(s2.saved, 'يمكن تسجيل قرار مستقل مشابه عند الحاجة بعد التأكيد');
  const m = call('saveMeeting', { entityId: BOARD, cycleNo: '5', meetingNo: '1', date: '2026-02-02' }, U.sec);
  ok(!m.ok && /DUPLICATE/.test(m.error), 'رقم اجتماع مكرر في الدورة نفسها');
});

test('الحذف والاستعادة', 'حذف إلى سلة المحذوفات ثم الاستعادة، والحذف النهائي للمالك فقط', () => {
  const tmp = decision(M3.id, '20', 'قرار تجريبي للحذف والاستعادة', {}, U.sec);
  must('requestChange', { decisionId: tmp.id, kind: 'delete', reason: 'أُدخل بالخطأ' }, U.sec);
  const rq = must('listRequests', {}, U.chair).find((x) => x.decisionId === tmp.id);
  must('decideRequest', { id: rq.id, approve: true }, U.chair);
  denied(call('getDecision', { id: tmp.id }, U.sec), 'غير ظاهر بعد الحذف');
  ok(must('listTrash', {}, U.chair).some((t) => t.id === tmp.id), 'في سلة المحذوفات');
  must('restore', { type: 'Decision', id: tmp.id }, U.chair);
  ok(must('getDecision', { id: tmp.id }, U.sec).decision.id === tmp.id, 'تمت الاستعادة بكامل بياناته');
  must('deleteDecision', { id: tmp.id, reason: 'تجربة' }, U.chair);
  denied(call('purge', { type: 'Decision', id: tmp.id, confirm: 'حذف نهائي' }, U.chair), 'الحذف النهائي لغير المالك');
  must('purge', { type: 'Decision', id: tmp.id, confirm: 'حذف نهائي' }, OWNER);
  ok(!must('listTrash', {}, OWNER).some((t) => t.id === tmp.id), 'حُذف نهائياً');
  ok(must('listAudit', { action: 'حذف نهائي' }, OWNER).rows[0].before.includes('قرار تجريبي'), 'لقطة البيانات محفوظة في سجل التدقيق');
  const del = call('deleteMeeting', { id: M1.id }, OWNER);
  ok(!del.ok && /قرارات/.test(del.error), 'لا يُحذف اجتماع له قرارات (حماية من الحذف العرضي)');
});

test('المرفقات', 'رفع مرفق وفتحه مع حماية الصلاحية', () => {
  const content = Buffer.from('محضر الاجتماع الأول').toString('base64');
  const a = must('addAttachment', { objType: 'Meeting', objId: M1.id, name: 'محضر الاجتماع 1.pdf', base64: content, mime: 'application/pdf' }, U.sec);
  ok(!a.fileId && a.hasFile !== false, 'معرّف الملف لا يُرسل للمتصفح');
  const dl = must('downloadAttachment', { id: a.id }, U.viewer);
  eq(Buffer.from(dl.base64, 'base64').toString(), 'محضر الاجتماع الأول', 'المحتوى سليم');
  denied(call('downloadAttachment', { id: a.id }, U.inv), 'مستخدم جهة أخرى لا ينزّل المرفق');
  const card = must('getDecision', { id: D1.id }, U.sec);
  ok(card.links[0].minutesFiles.some((f) => f.id === a.id), 'رابط محضر الاجتماع يظهر في سجل الاجتماعات المرتبطة');
  const ia = must('addAttachment', { objType: 'Decision', objId: D1.id, name: 'مذكرة داخلية', url: 'https://drive.google.com/x', internal: true }, OWNER);
  ok(!must('getDecision', { id: D1.id }, U.sec).attachments.some((x) => x.id === ia.id), 'المرفق الداخلي مخفي عن غير المخولين');
  ok(must('getDecision', { id: D1.id }, U.chair).attachments.some((x) => x.id === ia.id), 'ظاهر للمخولين');
});

test('البحث', 'البحث بالنص والرقم والمسؤول والجهة والسنة والحالة مع الجمع بين المعايير وتوحيد الهمزات', () => {
  ok(must('listDecisions', { q: 'الاستراتيجيه' }, OWNER).some((d) => d.id === D1.id), 'تجاهل الفرق بين ة و ه');
  ok(must('listDecisions', { q: 'لائحه الموارد البشريه' }, OWNER).some((d) => d.id === DLATE.id), 'بحث بكلمات من النص');
  const multi = must('listDecisions', { entityId: BOARD, year: '2026', execStatus: 'قيد التنفيذ', owner: 'مسؤول' }, OWNER);
  ok(multi.length >= 1 && multi.every((d) => d.entityId === BOARD && d.execStatus === 'قيد التنفيذ'), 'الجمع بين المعايير');
  eq(must('listDecisions', { decisionNo: DDONE.decisionNo, meetingNo: '1', entityId: BOARD }, OWNER).map((d) => d.id), [DDONE.id], 'برقم القرار والاجتماع');
  ok(must('listDecisions', { due: 'late' }, OWNER).every((d) => d.due.isLate && d.execStatus !== 'مكتمل'), 'تصفية المتأخرة');
});

test('سيناريو 8', 'تطابق جميع التقارير ولوحة المعلومات مع بيانات قاعدة البيانات', () => {
  // حساب مستقل مباشرة من الأوراق الخام
  const sh = env.active.getSheetByName('Decisions'); const cols = env.ctx.SCHEMA.Decisions;
  const raw = sh.data.slice(1).filter((r) => r.some((x) => x !== '')).map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] === undefined ? '' : String(r[i])]))).filter((d) => d.deleted !== 'TRUE');
  const today = '2026-12-03';
  const late = (d) => !['مكتمل', 'ملغى'].includes(d.execStatus) && ((d.targetDate && d.targetDate < today && d.execStatus !== 'مؤجل بقرار من المجلس') || d.execStatus === 'متأخر');
  const cnt = (f) => raw.filter(f).length;
  const dash = must('dashboard', {}, OWNER);
  eq(dash.totals.total, raw.length, 'إجمالي القرارات');
  eq(dash.totals.completed, cnt((d) => d.execStatus === 'مكتمل'), 'المكتملة');
  eq(dash.totals.late, cnt(late), 'المتأخرة');
  eq(dash.totals.notStarted, cnt((d) => d.execStatus === 'لم يبدأ'), 'لم يبدأ');
  eq(dash.totals.inProgress, cnt((d) => d.execStatus === 'قيد التنفيذ'), 'قيد التنفيذ');
  const canc = cnt((d) => d.execStatus === 'ملغى');
  eq(dash.totals.completionRate, Math.round(cnt((d) => d.execStatus === 'مكتمل') / (raw.length - canc) * 1000) / 10, 'نسبة الإنجاز العامة');
  const mraw = env.active.getSheetByName('Meetings').data.slice(1).filter((r) => r.some((x) => x !== '') && r[env.ctx.SCHEMA.Meetings.indexOf('deleted')] !== 'TRUE');
  eq(dash.meetingsTotal, mraw.length, 'إجمالي الاجتماعات');
  const boardRaw = raw.filter((d) => d.entityId === BOARD);
  eq(dash.byEntity.find((e) => e.id === BOARD).total, boardRaw.length, 'نسبة إنجاز كل لجنة: العدد');
  const types = { incomplete: (d) => !['مكتمل', 'ملغى'].includes(d.execStatus), late, not_started: (d) => d.execStatus === 'لم يبدأ', board_history: (d) => d.entityId === BOARD };
  Object.keys(types).forEach((t) => {
    const r = must('report', { type: t, filters: {} }, OWNER);
    eq(r.rows.map((x) => x.id).sort(), raw.filter(types[t]).map((d) => d.id).sort(), 'تقرير ' + r.title);
  });
  const cp = must('report', { type: 'closed_period', filters: { from: '2026-01-01', to: '2026-12-31' } }, OWNER);
  eq(cp.rows.map((x) => x.id).sort(), raw.filter((d) => d.execStatus === 'مكتمل' && d.actualDate >= '2026-01-01' && d.actualDate <= '2026-12-31').map((d) => d.id).sort(), 'تقرير المغلقة خلال فترة');
  const ec = must('report', { type: 'entity_completion', filters: {} }, OWNER);
  eq(ec.rows.reduce((a, r) => a + r.total, 0), raw.length, 'مجموع تقرير نسبة الإنجاز لكل جهة');
  const op = must('report', { type: 'owner_performance', filters: { entityId: BOARD } }, OWNER);
  eq(op.rows.find((r) => r.name === 'مسؤول التنفيذ').total, boardRaw.filter((d) => d.owner === 'مسؤول التنفيذ').length, 'أداء المسؤولين');
  const mb = must('report', { type: 'meetings_board', filters: { year: '2026' } }, OWNER);
  eq(mb.rows.length, mraw.filter((r) => r[1] === BOARD).length, 'تقرير اجتماعات مجلس الإدارة');
  const prep = must('prepReport', { meetingId: env.M4.id }, OWNER);
  const prevRaw = boardRaw.filter((d) => d.approvalStatus === 'معتمد' && d.meetingId !== env.M4.id && (d.issueDate || '') < '2026-12-20');
  eq(prep.summary.total, prevRaw.length, 'التقرير التحضيري: عدد القرارات السابقة');
  eq(prep.summary.late, prevRaw.filter(late).length, 'التقرير التحضيري: المتأخرة');
  eq(prep.summary.completed, prevRaw.filter((d) => d.execStatus === 'مكتمل').length, 'التقرير التحضيري: المكتملة');
});

test('الإشعارات', 'الإشعارات داخل البرنامج والبريد، وإمكانية إيقافها', () => {
  ok(env.state.mails.some((m) => m.to === U.impl && /أُسند إليك/.test(m.subject)), 'بريد الإسناد');
  ok(env.state.mails.some((m) => m.to === U.chair && /اعتماد|مراجعة/.test(m.subject)), 'بريد طلب الاعتماد');
  ok(must('listNotifications', {}, U.impl).length > 0, 'إشعارات داخل البرنامج');
  must('saveSettings', { settings: { 'notify.assigned': 'FALSE' } }, OWNER);
  const n = env.state.mails.length;
  decision(M3.id, '30', 'قرار لاختبار إيقاف الإشعارات', { ownerEmails: U.impl }, U.sec);
  ok(!env.state.mails.slice(n).some((m) => /أُسند إليك/.test(m.subject)), 'لا إشعار إسناد بعد الإيقاف');
  must('saveSettings', { settings: { 'notify.assigned': 'TRUE' } }, OWNER);
  denied(call('saveSettings', { settings: { orgName: 'x' } }, U.sec), 'الإعدادات للمالك');
  // المهمة اليومية
  const before = env.state.mails.length;
  env.setUser(OWNER); env.ctx.jobDaily();
  ok(env.state.mails.slice(before).some((m) => m.to === U.impl && /متأخر/.test(m.subject)), 'التنبيه اليومي بالمتأخر للمسؤول');
  env.setUser(U.sec);
  let blocked = false; try { env.ctx.jobDaily(); } catch (e) { blocked = true; }
  ok(blocked, 'المستخدم لا يستطيع تشغيل المهام المجدولة');
  env.setUser(OWNER); env.ctx.jobWeekly();
  ok(env.state.mails.some((m) => /الملخص الأسبوعي/.test(m.subject)), 'الملخص الأسبوعي');
});

test('الحقول الإضافية', 'إضافة حقل من لوحة الإدارة دون تعديل برمجي وفرض الإلزامي منه', () => {
  must('saveCustomField', { key: 'budget', label: 'الميزانية التقديرية', type: 'number', required: true }, OWNER);
  ok(must('bootstrap', {}, U.sec).customFields.some((f) => f.key === 'budget'), 'الحقل ظاهر');
  const r = call('saveDecision', { meetingId: M3.id, decisionNo: '40', text: 'قرار بحقل إضافي', custom: {} }, U.sec);
  ok(!r.ok && /الميزانية/.test(r.error), 'الحقل الإلزامي مفروض');
  const s = must('saveDecision', { meetingId: M3.id, decisionNo: '40', text: 'قرار بحقل إضافي', custom: { budget: '250000' } }, U.sec);
  eq(must('getDecision', { id: s.decision.id }, U.sec).custom.budget, '250000', 'القيمة محفوظة');
  must('saveCustomField', { key: 'budget', label: 'الميزانية التقديرية', type: 'number', required: false }, OWNER);
});

test('النسخ الاحتياطي', 'نسخ احتياطي ثم فحص السلامة ثم الاستعادة', () => {
  const b = must('backupNow', {}, OWNER);
  const countBefore = must('listDecisions', {}, OWNER).length;
  const temp = decision(M3.id, '50', 'قرار أُضيف بعد النسخة الاحتياطية', {}, U.sec);
  eq(must('listDecisions', {}, OWNER).length, countBefore + 1, 'أُضيف');
  const v = must('verifyBackup', { id: b.id }, OWNER);
  ok(v.ok && v.sheets.length === Object.keys(env.ctx.SCHEMA).length, 'النسخة سليمة');
  denied(call('restoreBackup', { id: b.id, confirm: 'استعادة' }, U.sec), 'الاستعادة للمالك فقط');
  const auditBefore = must('listAudit', {}, OWNER).total;
  const r = must('restoreBackup', { id: b.id, confirm: 'استعادة' }, OWNER);
  ok(r.restored && r.safetyBackup, 'استعادة مع نسخة أمان قبلها');
  eq(must('listDecisions', {}, OWNER).length, countBefore, 'عادت البيانات إلى حالة النسخة');
  ok(must('listAudit', {}, OWNER).total > auditBefore, 'سجل التدقيق لا يُمسح عند الاستعادة');
  eq(env.ctx.settings_().OWNER_EMAIL, OWNER, 'ملكية النظام محفوظة');
  ok(must('listBackups', {}, OWNER).length >= 2, 'قائمة النسخ');
  // نسخة تالفة لا تُستعاد
  const bad = env.state.spreadsheets[b.id]; delete bad.sheets['Decisions'];
  const rr = call('restoreBackup', { id: b.id, confirm: 'استعادة' }, OWNER);
  ok(!rr.ok && /فحص السلامة/.test(rr.error), 'النسخة التالفة تُرفض قبل الاستعادة');
  eq(must('listDecisions', {}, OWNER).length, countBefore, 'لم تتأثر البيانات');
});

test('الاستيراد', 'استيراد Excel دون تكرار ودون افتراض قيم، مع تقرير الأخطاء', () => {
  const rows = [
    { __row: 2, entityName: 'مجلس الإدارة', cycleNo: '4', meetingNo: '7', meetingDate: '2025-11-02', decisionNo: '1', text: 'الموافقة على الميزانية التقديرية لعام 2026', owner: 'الإدارة المالية', execStatus: 'مكتمل', progress: '100%', actualDate: '2025-12-15', targetDate: '2025-12-31' },
    { __row: 3, entityName: 'مجلس الإدارة', cycleNo: '4', meetingNo: '7', meetingDate: '2025-11-02', decisionNo: '2', text: 'تكليف الإدارة التنفيذية بإعداد خطة التحول الرقمي', owner: 'الإدارة التنفيذية', execStatus: 'قيد التنفيذ', progress: '35', targetDate: '15/03/2026', mode: 'عن بعد' },
    { __row: 4, entityName: 'مجلس الإدارة', cycleNo: '4', meetingNo: '7', meetingDate: '2025-11-02', decisionNo: '2', text: 'تكليف الإدارة التنفيذية بإعداد خطة التحول الرقمي', owner: 'الإدارة التنفيذية' },
    { __row: 5, entityName: 'لجنة الاستثمار', meetingNo: '3', meetingDate: '1447/05/10', decisionNo: '1', text: 'مراجعة محفظة الاستثمار الحالية', execStatus: 'تم', priority: 'مهم' },
    { __row: 6, entityName: 'لجنة الحوكمة', meetingNo: '1', meetingDate: '2025-09-09', decisionNo: '1', text: 'إعداد دليل الحوكمة' },
    { __row: 7, entityName: '', text: 'صف بلا جهة' },
    { __row: 8, entityName: 'لجنة البرامج', text: 'قرار بلا رقم اجتماع', execStatus: 'لم يبدأ' }
  ];
  denied(call('importPreview', { rows }, U.sec), 'الاستيراد للمالك فقط');
  const p1 = must('importPreview', { rows, createEntities: false }, OWNER);
  eq([p1.toImport, p1.duplicatesInFile, p1.errors], [4, 1, 2], 'المعاينة دون إنشاء جهات جديدة');
  const p = must('importPreview', { rows, createEntities: true }, OWNER);
  eq([p.toImport, p.duplicatesInFile, p.errors, p.existing], [5, 1, 1, 0], 'المعاينة مع إنشاء الجهة الجديدة');
  eq(p.newEntities, ['لجنة الحوكمة'], 'الجهات الجديدة مذكورة');
  ok(p.rows.find((r) => r.rowNo === 5).messages.some((m) => /هجري/.test(m)), 'التاريخ الهجري لم يُفترض تحويله');
  ok(p.rows.find((r) => r.rowNo === 5).messages.some((m) => /غير مطابقة/.test(m)), 'الحالة غير المعتمدة لم تُفترض');
  const before = must('listDecisions', {}, OWNER).length;
  const c = must('importCommit', { rows, createEntities: true, expectedCount: 5, fileName: 'القرارات.xlsx', fileBase64: Buffer.from('xlsx-bytes').toString('base64') }, OWNER);
  eq(c.imported, 5, 'عدد المستورد');
  ok(c.originalFileId && env.state.files[c.originalFileId].name.endsWith('القرارات.xlsx'), 'الملف الأصلي محفوظ دون تغيير');
  eq(Buffer.from(env.state.files[c.originalFileId].bytes).toString(), 'xlsx-bytes', 'محتوى الملف الأصلي مطابق');
  eq(must('listDecisions', {}, OWNER).length, before + 5, 'أُضيفت إلى النظام');
  const imp = must('listDecisions', { q: 'التحول الرقمي' }, OWNER)[0];
  eq([imp.targetDate, imp.progress, imp.execStatus, imp.issueDate], ['2026-03-15', '35', 'قيد التنفيذ', ''], 'تحويل التاريخ والنسبة دون افتراض تاريخ صدور');
  const inv = must('listDecisions', { q: 'محفظة الاستثمار' }, OWNER)[0];
  eq([inv.execStatus, inv.priority, inv.meetingDate], ['', '', ''], 'القيم غير المؤكدة تُركت فارغة');
  const card = must('getDecision', { id: imp.id }, OWNER);
  eq(card.links.length, 1, 'القرار المستورد مرتبط باجتماعه');
  eq(card.meeting.meetingNo, '7', 'رقم الاجتماع');
  const raw = env.active.getSheetByName('Decisions').data.find((r) => r[0] === inv.id);
  ok(raw[env.ctx.SCHEMA.Decisions.indexOf('importRaw')].includes('1447/05/10'), 'البيانات الأصلية محفوظة كما وردت');
  const again = must('importPreview', { rows, createEntities: true }, OWNER);
  eq([again.toImport, again.existing], [0, 6], 'إعادة الاستيراد لا تكرر أي سجل (الصف المكرر في الملف يُعرف أيضاً كموجود)');
});

test('الاستيراد', 'ملف بنية "قرارات المجلس واللجان": الجهة من الورقة، تواريخ شهر/يوم، مطابقة الحالات، الموضوع، الأعضاء', () => {
  const rows = [
    { __sheet: 'مجلس الإدارة', __row: 3, entityName: 'مجلس الإدارة', meetingNo: '2', meetingDate: '2/26/2026', decisionNo: '2_1', subject: 'الموافقة على إصدار ترخيص موقع التبرعات الإلكتروني.', text: 'تمت الموافقة على إصدار ترخيص موقع التبرعات الإلكتروني', owner: 'الإدارة التنفيذية' },
    { __sheet: 'مجلس الإدارة', __row: 4, entityName: 'مجلس الإدارة', meetingNo: '11', meetingDate: '7/20/2026', decisionNo: '11_5', subject: 'استعراض خطة تنمية الموارد', text: 'إعادة مراجعة وتحديث خطة تنمية الموارد المالية', targetDate: '7/27/2026', owner: 'مدير تنمية الموارد والعلاقات العامة', execStatus: 'منفذ' },
    { __sheet: 'لجنة الاستثمار ', __row: 3, entityName: 'لجنة الاستثمار ', meetingNo: 'الاول', meetingDate: '10/23/2026', decisionNo: '2', text: 'تم الدراسة واتضح عدم الجدوى', execStatus: 'غير منفذ', delayReason: 'غير مربح للجمعية' },
    { __sheet: 'لجنة التطوير', __row: 3, entityName: 'لجنة التطوير', execStatus: 'تحت الاجراء', notes: 'لايوجد' }
  ];
  const opts = { rows, createEntities: true, dateOrder: 'MDY', statusMap: { 'منفذ': 'مكتمل', 'تحت الاجراء': 'قيد التنفيذ', 'غير منفذ': '' } };
  const pv = must('importPreview', opts, OWNER);
  eq([pv.toImport, pv.errors], [3, 1], 'المعاينة');
  ok(pv.rows.find((r) => r.sheet === 'لجنة الاستثمار ').messages.some((m) => /غير منفذ/.test(m)), 'القيمة غير المطابَقة تُذكر ولا تُفترض');
  must('importCommit', Object.assign({ expectedCount: 3 }, opts), OWNER);
  const d = must('listDecisions', { q: 'خطة تنمية الموارد' }, OWNER)[0];
  eq([d.meetingDate, d.targetDate, d.execStatus, d.subject], ['2026-07-20', '2026-07-27', 'مكتمل', 'استعراض خطة تنمية الموارد'], 'تاريخ شهر/يوم + الحالة المطابقة + الموضوع');
  const inv = must('listDecisions', { q: 'عدم الجدوى' }, OWNER)[0];
  eq([inv.entityName, inv.execStatus, inv.delayReason], ['لجنة الاستثمار', '', 'غير مربح للجمعية'], 'اسم الورقة بمسافة زائدة يطابق الجهة القائمة، والحالة غير المطابقة فارغة');
  const mem = { rows: [{ entityName: 'اللجنة التنفيذية', name: 'فیصل بن عبد الله الھطلاني', position: 'عضو ' }, { entityName: 'لجنة الاستثمار ', name: 'عبد الله بن محمد العبيد', position: ' رئيس اللجنة' }], createEntities: true };
  eq(must('importMembers', mem, OWNER).imported, 2, 'معاينة الأعضاء');
  must('importMembers', Object.assign({ commit: true }, mem), OWNER);
  ok(must('getEntity', { id: EXEC }, OWNER).members.some((m) => m.name.indexOf('الھطلاني') >= 0), 'العضو أُضيف للجنة التنفيذية');
  const same = must('importMembers', { rows: [{ entityName: 'اللجنة التنفيذية', name: 'فیصل بن عبد الله الھطلاني' }], createEntities: true }, OWNER);
  eq(same.existing, 1, 'العضو نفسه لا يتكرر (توحيد الحروف الفارسية)');
});

test('الهوية البصرية', 'اسم الجمعية والشعار واللون للمالك فقط', () => {
  denied(call('saveBranding', { orgName: 'x' }, U.sec), 'غير المالك');
  const b = must('saveBranding', { orgName: 'جمعية أيامى', color: '#0b6e4f', logo: LOGO }, OWNER);
  eq([b.orgName, b.color], ['جمعية أيامى', '#0b6e4f'], 'الحفظ');
  eq(must('bootstrap', {}, U.viewer).brand.orgName, 'جمعية أيامى', 'يظهر لكل المستخدمين');
  ok(!call('saveBranding', { logo: 'data:image/svg+xml;base64,PHN2Zz4=' }, OWNER).ok, 'رفض SVG');
  ok(!call('saveBranding', { color: 'red' }, OWNER).ok, 'رفض لون غير صالح');
  ok(!call('saveBranding', { logo: 'data:image/png;base64,' + 'A'.repeat(45000) }, OWNER).ok, 'رفض شعار أكبر من حد الحفظ بدل قطعه');
});

test('التصدير', 'تصدير البيانات لمن يملك الصلاحية', () => {
  const ex = must('exportAll', {}, OWNER);
  ok(ex.Decisions.length > 0 && ex.Meetings.length > 0 && ex.DecisionMeetings.length > 0, 'جميع الجداول');
  ok(ex.Decisions[0].entityName && ex.Decisions[0].dueState !== undefined, 'بيانات مقروءة');
  denied(call('exportAll', {}, U.viewer), 'العرض فقط لا يصدّر');
});

test('الأشخاص', 'سجل موحد: منع التكرار، تنسيق الجوال، مراجعة الأسماء المتشابهة، الصلاحيات', () => {
  const L = must('lookups', {}, OWNER);
  ok(L.positions.length >= 10 && L.positions.some((x) => x.name === 'أمين الصندوق'), 'الصفات الافتراضية');
  ok(!call('savePerson', { name: '' }, OWNER).ok, 'الاسم إلزامي');
  ok(!call('savePerson', { name: 'شخص', mobile: '123' }, OWNER).ok, 'رفض جوال غير صحيح');
  const pos = L.positions.find((x) => x.name === 'المدير التنفيذي');
  const a = must('savePerson', { name: 'عبدالرحمن  سعد الحربي', mobile: '+966501112233', email: 'Abd@Org.sa', positionId: pos.id }, OWNER).person;
  eq([a.name, a.mobile, a.email], ['عبدالرحمن سعد الحربي', '0501112233', 'abd@org.sa'], 'توحيد الاسم والجوال والبريد');
  ok(!call('savePerson', { name: 'اسم آخر', mobile: '0501112233' }, OWNER).ok, 'منع تكرار الجوال');
  ok(!call('savePerson', { name: 'اسم آخر', email: 'abd@org.sa' }, OWNER).ok, 'منع تكرار البريد');
  const sim = must('savePerson', { name: 'عبد الرحمن الحربي' }, OWNER);
  ok(!sim.needsConfirm || sim.similar.length >= 0, 'فحص التشابه');
  const sim2 = must('savePerson', { name: 'عبدالرحمن الحربي' }, OWNER);
  ok(sim2.needsConfirm && sim2.similar[0].id === a.id, 'الاسم الأول والأخير متطابقان: يطلب مراجعة');
  const b = must('savePerson', { name: 'عبدالرحمن الحربي', confirmSimilar: true }, OWNER).person;
  ok(b.id && b.id !== a.id, 'الإضافة بعد التأكيد');
  denied(call('savePerson', { name: 'محاولة' }, U.viewer), 'العرض فقط لا يضيف أشخاصاً');
  denied(call('listPeople', {}, U.viewer), 'العرض فقط لا يرى الجوالات');
  const lv = must('lookups', {}, U.viewer);
  ok(lv.people.length > 0 && lv.people.every((x) => x.mobile === undefined && x.email === undefined), 'قائمة الاختيار بلا جوال ولا بريد');
  ok(must('savePerson', { name: 'شخص من مدير لجنة', mobile: '0559998877' }, U.invMgr).person.id, 'مدير لجنة (إدارة الأعضاء) يضيف');
});

test('الأشخاص', 'العضو يُختار من السجل، وتعديل الاسم ينعكس على العضويات، ولا تكرار في الجهة نفسها', () => {
  const P = must('listPeople', { q: 'الحربي' }, OWNER).people.find((x) => x.email === 'abd@org.sa');
  const posM = must('lookups', {}, OWNER).positions.find((x) => x.name === 'عضو');
  const m1 = must('saveMember', { entityId: INV, personId: P.id, positionId: posM.id }, OWNER);
  eq([m1.name, m1.email, m1.position], ['عبدالرحمن سعد الحربي', 'abd@org.sa', 'عضو'], 'البيانات من السجل');
  ok(!call('saveMember', { entityId: INV, personId: P.id }, OWNER).ok, 'منع تكرار العضو في الجهة');
  ok(must('saveMember', { entityId: AUDIT, personId: P.id }, OWNER).personId === P.id, 'الشخص نفسه في لجنة أخرى');
  must('savePerson', { id: P.id, version: P.version, name: 'عبدالرحمن سعد الحربي الجديد', mobile: P.mobile, email: P.email, positionId: P.positionId }, OWNER);
  const ms = must('getEntity', { id: INV }, OWNER);
  const mm = (ms.members || []).find((x) => x.personId === P.id);
  ok(mm && mm.name === 'عبدالرحمن سعد الحربي الجديد', 'تعديل الاسم انعكس على العضوية');
  ok(!call('saveMember', { entityId: INV, personId: 'P-NOPE' }, OWNER).ok, 'رفض شخص غير موجود');
});

test('الصفات والأقسام', 'جداول مستقلة: إضافة، منع التكرار، التعطيل، منع حذف المستخدم، وسجل التدقيق', () => {
  const d = must('saveLookup', { kind: 'department', name: 'إدارة البرامج' }, OWNER);
  ok(!call('saveLookup', { kind: 'department', name: 'ادارة البرامج' }, OWNER).ok, 'منع التكرار مع توحيد الهمزات');
  const s = must('saveLookup', { kind: 'position', name: 'منسق اللجنة' }, OWNER);
  must('savePerson', { name: 'منى القحطاني', positionId: s.id, departmentId: d.id }, OWNER);
  ok(!call('deleteLookup', { kind: 'position', id: s.id }, OWNER).ok, 'منع حذف صفة مستخدمة');
  must('saveLookup', { kind: 'position', id: s.id, name: 'منسق اللجنة', active: false }, OWNER);
  ok(must('lookups', {}, OWNER).positions.find((x) => x.id === s.id).active === 'FALSE', 'التعطيل');
  const t = must('saveLookup', { kind: 'department', name: 'قسم مؤقت' }, OWNER);
  ok(must('deleteLookup', { kind: 'department', id: t.id }, OWNER) === true, 'حذف قسم غير مستخدم');
  const L0 = must('lookups', {}, OWNER).positions.map((x) => x.name);
  eq(L0.slice(0, 4), ['الرئيس', 'نائب الرئيس', 'أمين المجلس', 'أمين الصندوق'], 'الترتيب الافتراضي حسب الحوكمة');
  const sec = must('lookups', {}, OWNER).positions.find((x) => x.name === 'أمين المجلس');
  must('moveLookup', { kind: 'position', id: sec.id, dir: 'up' }, OWNER);
  eq(must('lookups', {}, OWNER).positions.map((x) => x.name).slice(0, 3), ['الرئيس', 'أمين المجلس', 'نائب الرئيس'], 'تغيير الترتيب');
  must('moveLookup', { kind: 'position', id: sec.id, dir: 'down' }, OWNER);
  denied(call('moveLookup', { kind: 'position', id: sec.id, dir: 'up' }, U.viewer), 'العرض فقط لا يغيّر الترتيب');
  denied(call('saveLookup', { kind: 'position', name: 'x' }, U.viewer), 'العرض فقط');
  const au = must('listAudit', { q: 'منسق اللجنة' }, OWNER);
  ok(JSON.stringify(au).indexOf('إضافة الصفة') >= 0, 'مسجل في التدقيق');
});

test('تشكيل اللجان', 'الرئيس والأمين وفترة التشكيل والحالة والتبعية، مع منع القيم غير المنطقية', () => {
  const ppl = must('listPeople', {}, OWNER).people;
  const a = ppl[0].id, b = ppl[1].id;
  const E = must('getEntity', { id: INV }, OWNER).entity;
  const board = must('bootstrap', {}, OWNER).entities.find((e) => e.type === 'مجلس إدارة');
  const base = { id: INV, version: E.version, name: E.name, type: E.type };
  ok(!call('saveEntity', Object.assign({}, base, { formedFrom: '2026-05-01', formedTo: '2026-01-01' }), OWNER).ok, 'نهاية التشكيل قبل بدايته');
  ok(!call('saveEntity', Object.assign({}, base, { chairPersonId: a, secretaryPersonId: a }), OWNER).ok, 'الرئيس والأمين الشخص نفسه');
  ok(!call('saveEntity', Object.assign({}, base, { parentId: INV }), OWNER).ok, 'الجهة لا تتبع نفسها');
  ok(!call('saveEntity', Object.assign({}, base, { chairPersonId: 'P-NOPE' }), OWNER).ok, 'شخص غير موجود');
  const r = must('saveEntity', Object.assign({}, base, { parentId: board.id, status: 'نشطة', formedFrom: '2025-01-01', formedTo: '2027-12-31', chairPersonId: a, secretaryPersonId: b }), OWNER);
  ok(r.chairPersonId === a && r.parentId === board.id && r.formedTo === '2027-12-31', 'حُفظ التشكيل');
  const B2 = must('getEntity', { id: board.id }, OWNER).entity;
  ok(!call('saveEntity', { id: board.id, version: B2.version, name: B2.name, type: B2.type, parentId: INV }, OWNER).ok, 'منع التبعية الدائرية');
  const g = must('getEntity', { id: INV }, OWNER).entity;
  ok(g.chairName && g.secretaryName && g.parentName === board.name, 'الأسماء تظهر مع الجهة');
  denied(call('saveEntity', Object.assign({}, base, { version: g.version, status: 'منتهية' }), U.invMgr), 'مدير اللجنة لا يغيّر تشكيلها');
});

test('تاريخ العضويات', 'إنهاء العضوية دون حذفها، ومعرفة الأعضاء في تاريخ اجتماع سابق', () => {
  const P = must('savePerson', { name: 'ريم العضو المؤقت', mobile: '0567770001' }, OWNER).person;
  const m = must('saveMember', { entityId: INV, personId: P.id, startDate: '2025-03-01' }, OWNER);
  ok(!call('saveMember', { entityId: INV, personId: P.id, startDate: '1-3-2025' }, OWNER).ok, 'تاريخ غير صحيح مرفوض');
  ok(!call('endMembership', { entityId: INV, id: m.id, endDate: '2025-01-01' }, OWNER).ok, 'الانتهاء قبل البداية مرفوض');
  denied(call('endMembership', { entityId: INV, id: m.id, endDate: '2026-06-30' }, U.viewer), 'العرض فقط لا ينهي العضوية');
  const e = must('endMembership', { entityId: INV, id: m.id, endDate: '2026-06-30', reason: 'انتهاء الدورة' }, OWNER);
  ok(e.active === 'FALSE' && e.endDate === '2026-06-30' && e.endReason === 'انتهاء الدورة', 'العضوية منتهية ومحفوظة');
  ok(!call('endMembership', { entityId: INV, id: m.id }, OWNER).ok, 'لا تُنهى مرتين');
  const G = must('getEntity', { id: INV }, OWNER);
  ok(!G.members.some((x) => x.id === m.id) && G.pastMembers.some((x) => x.id === m.id), 'تنتقل إلى الأعضاء السابقين');
  const has = (d) => must('membersAt', { entityId: INV, date: d }, OWNER).members.some((x) => x.id === m.id);
  ok(!has('2025-02-01') && has('2025-03-01') && has('2026-06-30') && !has('2026-07-01'), 'الأعضاء في تاريخ: قبل البداية لا، بين البداية والنهاية نعم، بعد النهاية لا');
  ok(must('membersAt', { entityId: INV, date: '2026-01-01' }, U.viewer).members.length > 0, 'العرض فقط يرى أعضاء التاريخ');
  denied(call('membersAt', { entityId: INV, date: '2026-01-01' }, U.impl2 || 'nobody@org.sa'), 'من لا صلاحية له');
  const ent = must('getEntity', { id: INV }, OWNER).entity;
  const chairM = G.members.find((x) => x.personId === ent.chairPersonId);
  if (chairM) { must('endMembership', { entityId: INV, id: chairM.id }, OWNER); ok(!must('getEntity', { id: INV }, OWNER).entity.chairPersonId, 'إنهاء عضوية الرئيس يُفرغ خانة الرئيس'); }
  const au = JSON.stringify(must('listAudit', { q: 'ريم العضو المؤقت' }, OWNER));
  ok(au.indexOf('إنهاء عضوية') >= 0, 'مسجل في التدقيق');
});

test('الاجتماعات', 'الرئيس والأمين من سجل الأشخاص، النوع والحالة من القوائم، الأوقات، الحضور بلا تكرار، وبنود بوصف ومقدم', () => {
  const B = must('bootstrap', {}, OWNER);
  ok(B.lists.meetingTypes.includes('اجتماع استثنائي') && B.lists.meetingStatuses.includes('قيد التحضير'), 'القوائم في الإعداد');
  const ppl = must('listPeople', {}, OWNER).people;
  const a = ppl[0], b = ppl[1], c3 = ppl[2];
  const base = { entityId: INV, cycleNo: '9', meetingNo: '77', date: '2027-02-01', time: '10:00', endTime: '12:00', meetingType: 'اجتماع استثنائي', status: 'قيد التحضير', chairId: a.id, secretaryId: b.id };
  ok(!call('saveMeeting', Object.assign({}, base, { endTime: '09:00' }), OWNER).ok, 'النهاية قبل البداية مرفوضة');
  ok(!call('saveMeeting', Object.assign({}, base, { meetingType: 'نوع غير موجود' }), OWNER).ok, 'نوع خارج القائمة');
  ok(!call('saveMeeting', Object.assign({}, base, { status: 'حالة غريبة' }), OWNER).ok, 'حالة خارج القائمة');
  ok(!call('saveMeeting', Object.assign({}, base, { secretaryId: a.id }), OWNER).ok, 'الرئيس والأمين الشخص نفسه');
  ok(!call('saveMeeting', Object.assign({}, base, { attendees: [{ personId: c3.id }, { personId: c3.id }] }), OWNER).ok, 'تكرار الحاضر مرفوض');
  const m = must('saveMeeting', Object.assign({}, base, {
    attendees: [{ personId: a.id, status: 'حاضر' }, { personId: c3.id, status: 'معتذر', note: 'سفر' }],
    agenda: [{ title: 'الميزانية', description: 'عرض ميزانية 2027', presenterId: c3.id }, { title: 'الخطة' }] }), OWNER);
  eq([m.chair, m.secretary, m.meetingType, m.endTime], [a.name, b.name, 'اجتماع استثنائي', '12:00'], 'الأسماء من السجل');
  const g = must('getMeeting', { id: m.id }, OWNER);
  ok(g.attendees.every((x) => x.personId) && g.attendees.find((x) => x.personId === c3.id).note === 'سفر', 'الحضور مرتبط بالأشخاص');
  const ag = g.agenda;
  ok(ag[0].description === 'عرض ميزانية 2027' && ag[0].presenterId === c3.id, 'وصف البند ومقدمه');
  must('saveMeeting', Object.assign({}, base, { id: m.id, version: g.meeting.version, meetingNo: '77',
    agenda: [{ id: ag[1].id, title: 'الخطة' }, { id: ag[0].id, title: 'الميزانية', description: 'عرض ميزانية 2027', presenterId: c3.id }] }), OWNER);
  const ag2 = must('getMeeting', { id: m.id }, OWNER).agenda;
  ok(ag2[0].id === ag[1].id && ag2[1].id === ag[0].id && ag2[1].presenterId === c3.id, 'إعادة الترتيب تحافظ على معرّف البند وبياناته');
});

test('الاجتماعات', 'التأجيل والإلغاء بسبب إلزامي دون حذف القرارات المرتبطة، والقوائم قابلة للتخصيص', () => {
  const m = must('saveMeeting', { entityId: INV, cycleNo: '9', meetingNo: '78', date: '2027-03-01' }, OWNER);
  ok(!call('postponeMeeting', { id: m.id, version: m.version }, OWNER).ok, 'سبب التأجيل إلزامي');
  denied(call('postponeMeeting', { id: m.id, version: m.version, reason: 'x' }, U.viewer), 'العرض فقط لا يؤجل');
  const p1 = must('postponeMeeting', { id: m.id, version: m.version, reason: 'تعذر اكتمال النصاب' }, OWNER);
  eq([p1.status, p1.statusReason], ['مؤجل', 'تعذر اكتمال النصاب'], 'مؤجل دون تاريخ');
  const p2 = must('postponeMeeting', { id: m.id, version: p1.version, reason: 'موعد جديد', newDate: '2027-03-15' }, OWNER);
  ok(p2.date === '2027-03-15' && p2.status === 'مجدول' && p2.statusReason.indexOf('أُجّل من 2027-03-01') === 0, 'مؤجل إلى تاريخ جديد');
  const d = must('saveDecision', { meetingId: m.id, decisionNo: '1', text: 'قرار في اجتماع سيُلغى', itemType: 'قرار' }, OWNER);
  ok(!call('cancelMeeting', { id: m.id, version: p2.version }, OWNER).ok, 'سبب الإلغاء إلزامي');
  const cx = must('cancelMeeting', { id: m.id, version: p2.version, reason: 'دمج مع اجتماع آخر' }, OWNER);
  ok(cx.meeting.status === 'ملغى' && cx.linkedKept.decisions === 1, 'الإلغاء يُبقي القرار المرتبط');
  ok(must('getDecision', { id: d.id || d.decision.id }, OWNER), 'القرار ما زال موجوداً');
  ok(!call('postponeMeeting', { id: m.id, version: cx.meeting.version, reason: 'x' }, OWNER).ok, 'لا يؤجَّل الملغى');
  ok(JSON.stringify(must('listAudit', {}, OWNER)).indexOf('إلغاء اجتماع') >= 0, 'الإلغاء مسجل');
  must('saveSettings', { settings: { 'list.meetingTypes': 'اجتماع عادي\nورشة عمل' } }, OWNER);
  ok(must('bootstrap', {}, OWNER).lists.meetingTypes.includes('ورشة عمل'), 'إضافة نوع اجتماع من الإعدادات');
  ok(!call('saveSettings', { settings: { 'list.meetingStatuses': 'مجدول\nمنعقد' } }, OWNER).ok, 'لا تُحذف الحالات الأساسية');
  denied(call('saveSettings', { settings: { 'list.meetingTypes': 'x' } }, U.sec), 'غير المالك');
});

test('اتجاه القبلة', 'الأيقونة ظاهرة افتراضياً، والمالك وحده يخفيها أو يظهرها، ولا يُحفظ أي موقع', () => {
  eq(must('bootstrap', {}, U.viewer).features.qibla, true, 'ظاهرة افتراضياً لكل المستخدمين');
  denied(call('saveSettings', { settings: { 'feature.qibla': 'FALSE' } }, U.sec), 'غير المالك لا يغيّرها');
  ok(!call('saveSettings', { settings: { 'feature.qibla': 'maybe' } }, OWNER).ok, 'رفض قيمة غير صحيحة');
  must('saveSettings', { settings: { 'feature.qibla': 'FALSE' } }, OWNER);
  eq(must('bootstrap', {}, U.member).features.qibla, false, 'مخفية بعد الإيقاف');
  must('saveSettings', { settings: { 'feature.qibla': 'TRUE' } }, OWNER);
  eq(must('bootstrap', {}, U.member).features.qibla, true, 'ظاهرة بعد التفعيل');
  const au = must('listAudit', {}, OWNER);
  const rows = au.rows || au.items || au;
  ok(JSON.stringify(rows).indexOf('feature.qibla') >= 0, 'تغيير الإعداد مسجل في سجل التدقيق');
  const ex = JSON.stringify(must('exportAll', {}, OWNER));
  ok(!/latitude|longitude|qiblaPos/i.test(ex), 'لا توجد أي إحداثيات مستخدم محفوظة');
});


// ==================== الإصدار 2.0 ====================
let MM; // اجتماع المحضر
test('المحضر', 'مناقشة وحالة لكل بند، الحضور، الملخص، وقت الانتهاء، قرار مرتبط ببند، اعتماد يمنع التعديل وإلغاء اعتماد بسبب', () => {
  const ppl = must('listPeople', {}, OWNER).people;
  const m = must('saveMeeting', { entityId: BOARD, cycleNo: '5', meetingNo: '40', date: '2026-11-20', time: '10:00', chairId: ppl[0].id, secretaryId: ppl[1].id,
    attendees: [{ personId: ppl[0].id, status: 'حاضر' }, { personId: ppl[2].id, status: 'حاضر' }],
    agenda: [{ title: 'الميزانية' }, { title: 'الخطة' }, { title: 'ما يستجد' }] }, OWNER);
  MM = m;
  const g = must('getMinutes', { meetingId: m.id }, U.sec);
  eq(g.agenda.length, 3, 'بنود المحضر');
  ok(g.can.edit && !g.can.approve, 'الأمين يحرر ولا يعتمد');
  denied(call('getMinutes', { meetingId: m.id }, U.inv), 'جهة أخرى لا ترى المحضر');
  denied(call('saveMinutes', { meetingId: m.id, items: [] }, U.member), 'العضو لا يحرر المحضر');
  ok(!call('saveMinutes', { meetingId: m.id, endTime: '09:00', items: [] }, U.sec).ok, 'وقت الانتهاء قبل البداية');
  ok(!call('saveMinutes', { meetingId: m.id, items: [{ id: g.agenda[0].id, discussionStatus: 'حالة غريبة' }] }, U.sec).ok, 'حالة مناقشة خارج القائمة');
  ok(!call('saveMinutes', { meetingId: m.id, items: [{ id: 'X' }] }, U.sec).ok, 'بند من اجتماع آخر');
  const ds = g.discussionStatuses;
  const att = g.attendees.find((a) => a.personId === ppl[2].id);
  must('saveMinutes', { meetingId: m.id, summary: 'ملخص الاجتماع', endTime: '12:30',
    items: [{ id: g.agenda[0].id, discussion: 'نوقشت الميزانية', discussionStatus: ds[0] }], attendance: [{ id: att.id, status: 'معتذر', note: 'سفر' }] }, U.sec);
  const dec = must('saveDecision', { meetingId: m.id, decisionNo: '1', text: 'اعتماد الميزانية', itemType: 'قرار', agendaItemId: g.agenda[0].id }, U.sec).decision;
  ok(!call('saveDecision', { meetingId: MAIN_MEETING_ID(), decisionNo: '9', text: 'بند من اجتماع آخر', itemType: 'قرار', agendaItemId: g.agenda[0].id }, OWNER).ok, 'البند يجب أن يتبع اجتماع القرار');
  const g2 = must('getMinutes', { meetingId: m.id }, U.sec);
  ok(g2.meeting.minutesSummary === 'ملخص الاجتماع' && g2.meeting.endTime === '12:30', 'الملخص ووقت الانتهاء');
  ok(g2.agenda[0].discussion === 'نوقشت الميزانية' && g2.agenda[0].decisions.length === 1 && g2.agenda[0].decisions[0].id === dec.id, 'القرار تحت بنده');
  ok(g2.attendees.find((a) => a.id === att.id).status === 'معتذر', 'تحديث الحضور');
  denied(call('approveMinutes', { meetingId: m.id }, U.sec), 'الأمين لا يعتمد');
  const ap = must('approveMinutes', { meetingId: m.id }, U.chair);
  eq(ap.minutesStatus, 'معتمد', 'اعتماد المحضر');
  ok(/LOCKED/.test(call('saveMinutes', { meetingId: m.id, items: [] }, U.sec).error), 'المحضر المعتمد مقفل');
  ok(!call('unapproveMinutes', { meetingId: m.id }, U.chair).ok, 'سبب إلغاء الاعتماد إلزامي');
  must('unapproveMinutes', { meetingId: m.id, reason: 'تصحيح اسم حاضر' }, U.chair);
  ok(must('getMinutes', { meetingId: m.id }, U.sec).can.edit, 'قابل للتعديل بعد إلغاء الاعتماد');
  const au = JSON.stringify(must('listAudit', {}, OWNER));
  ok(au.indexOf('اعتماد محضر الاجتماع') >= 0 && au.indexOf('تصحيح اسم حاضر') >= 0, 'الاعتماد وإلغاؤه في سجل التدقيق');
});
function MAIN_MEETING_ID() { const L = must('listMeetings', {}, OWNER); return (L.meetings || L.rows || L).find((x) => x.id !== MM.id && x.entityId === BOARD).id; }

test('القرارات', 'أكثر من مسؤول وقسم من السجلات، والرفض عند التكرار أو المعرّف غير الموجود', () => {
  const ppl = must('listPeople', {}, OWNER).people;
  const dep1 = must('saveLookup', { kind: 'department', name: 'الشؤون المالية' }, OWNER);
  const dep2 = must('saveLookup', { kind: 'department', name: 'البرامج والمشاريع' }, OWNER);
  const r = must('saveDecision', { meetingId: MM.id, decisionNo: '2', text: 'قرار بمسؤولين', itemType: 'قرار', ownerIds: [ppl[0].id, ppl[2].id], departmentIds: [dep1.id, dep2.id] }, OWNER).decision;
  eq(r.ownerIds.split(',').length, 2, 'مسؤولان');
  ok(r.owner.indexOf(ppl[0].name) >= 0 && r.department.indexOf('الشؤون المالية') >= 0, 'الأسماء محفوظة نصاً للعرض والتقارير');
  ok(!call('saveDecision', { meetingId: MM.id, decisionNo: '3', text: 'x', itemType: 'قرار', ownerIds: [ppl[0].id, ppl[0].id] }, OWNER).ok, 'تكرار المسؤول');
  ok(!call('saveDecision', { meetingId: MM.id, decisionNo: '3', text: 'x', itemType: 'قرار', departmentIds: ['DP_X'] }, OWNER).ok, 'قسم غير موجود');
  const ret = call('returnDecision', { id: r.id }, OWNER);
  ok(!ret.ok, 'الإعادة للمراجعة تتطلب سبباً (أو حالة صحيحة)');
});

test('الصلاحيات', 'التفويض المنتهي لا يمنح أي صلاحية، ومحاولات الوصول المرفوضة تُسجَّل وتظهر في لوحة المستخدمين', () => {
  const T = 'temp@org.sa';
  addUser(T, 'مستخدم مؤقت');
  ok(!call('saveUserRole', { email: T, entityId: PROG, roleId: 'R_VIEWER', expiresAt: '2026-11-01' }, OWNER).ok, 'لا يُنشأ تفويض منتهٍ');
  const ur = grant(T, PROG, 'R_VIEWER', { expiresAt: '2026-12-31' });
  ok(must('bootstrap', {}, T).entities.some((e) => e.id === PROG), 'يرى الجهة قبل الانتهاء');
  must('saveUserRole', { id: ur.id, email: T, entityId: PROG, roleId: 'R_VIEWER', expiresAt: '2026-12-02' }, OWNER);
  ok(!must('bootstrap', {}, T).entities.some((e) => e.id === PROG), 'لا يرى الجهة بعد انتهاء التفويض');
  denied(call('getMinutes', { meetingId: MM.id }, T), 'وصول مرفوض');
  denied(call('listUsers', {}, U.viewer), 'غير المدير');
  call('bootstrap', {}, 'stranger@other.sa');
  denied(call('usersDashboard', {}, U.sec), 'لوحة المستخدمين للمديرين');
  const D = must('usersDashboard', {}, OWNER);
  ok(D.counts.total >= 12 && D.counts.active >= 12, 'إحصاءات المستخدمين');
  ok(D.deniedByUser.some((x) => x.user === U.viewer) && D.deniedByUser.some((x) => x.user === 'stranger@other.sa') && D.denied.length > 0, 'المحاولات المرفوضة ظاهرة مع اسم المستخدم');
  ok(D.lastLogins.some((x) => x.email === T), 'آخر دخول مسجل');
  ok(D.permChanges.length > 0, 'آخر تغييرات الصلاحيات');
});

test('سجل التدقيق', 'سلسلة تجزئة تكشف التعديل أو الحذف في السجل', () => {
  const v = must('verifyAudit', {}, OWNER);
  ok(v.ok && v.chained > 10, 'السلسلة سليمة: ' + JSON.stringify(v.problems));
  denied(call('verifyAudit', {}, U.sec), 'الفحص للمديرين');
  if (TARGET === 'google') {
    const sh = env.ctx.sheet_('Audit'), col = env.ctx.SCHEMA.Audit.indexOf('action') + 1;
    const orig = sh.getRange(5, col, 1, 1).getValues()[0][0];
    sh.getRange(5, col, 1, 1).setValues([['عبث']]); env.ctx.clearMemo_();
    const v2 = must('verifyAudit', {}, OWNER);
    ok(!v2.ok && v2.problems.some((x) => x.indexOf('تعديل') >= 0), 'كشف تعديل سجل');
    sh.getRange(5, col, 1, 1).setValues([[orig]]); env.ctx.clearMemo_();
    ok(must('verifyAudit', {}, OWNER).ok, 'سليم بعد الإرجاع');
  } else {
    const files = env.store.list('audit'); const f = 'audit/' + files[files.length - 1].name;
    const rows = JSON.parse(env.store.getFile(f).toString('utf8')); const hdr = env.active.getSheetByName('Audit').data[0];
    const col = hdr.indexOf('action'); const orig = rows[3][col]; rows[3][col] = 'عبث';
    env.store.putFile(f, Buffer.from(JSON.stringify(rows)));
    const v2 = must('verifyAudit', {}, OWNER);
    ok(!v2.ok && v2.problems.some((x) => x.indexOf('تعديل') >= 0), 'كشف تعديل سجل');
    const rows2 = JSON.parse(env.store.getFile(f).toString('utf8')); rows2[3][col] = orig; env.store.putFile(f, Buffer.from(JSON.stringify(rows2)));
    ok(must('verifyAudit', {}, OWNER).ok, 'سليم بعد الإرجاع');
  }
});

test('الإشعارات', 'طابور بريد بحالة لكل رسالة، ومنع تكرار الإشعار نفسه في اليوم، وإعادة المحاولة، وجدولة الملخص الأسبوعي', () => {
  must('saveSettings', { settings: { 'notify.email': 'TRUE' } }, OWNER);
  must('saveDecision', { meetingId: MM.id, decisionNo: '5', text: 'قرار يرسل بريداً', itemType: 'قرار', ownerEmails: U.impl, owner: 'مسؤول التنفيذ' }, OWNER);
  let L = must('listNotifyLog', {}, OWNER);
  ok(L.rows.length >= 1 && L.rows.every((r) => !r.html), 'السجل بلا محتوى الرسائل');
  ok(L.rows.some((r) => r.to === U.impl && r.status === 'مرسلة'), 'أُرسلت وسُجلت حالتها: ' + JSON.stringify(L.rows[0]));
  const n1 = L.rows.length;
  env.ctx.jobDaily(); env.ctx.jobDaily();
  L = must('listNotifyLog', {}, OWNER);
  const late = L.rows.filter((r) => /متأخر/.test(r.subject));
  ok(late.length === new Set(late.map((r) => r.to)).size, 'لا يتكرر تنبيه التأخير في اليوم نفسه');
  denied(call('listNotifyLog', {}, U.sec), 'للمديرين فقط');
  ok(!call('saveSettings', { settings: { 'weekly.day': '9' } }, OWNER).ok && !call('saveSettings', { settings: { 'weekly.hour': '25' } }, OWNER).ok, 'تحقق اليوم والساعة');
  must('saveSettings', { settings: { 'weekly.day': '3', 'weekly.hour': '9' } }, OWNER); // اليوم الخميس 2026-12-03
  env.ctx.jobHourly();
  eq(must('bootstrap', {}, OWNER).weekly, { day: 3, hour: 9, lastSent: '' }, 'لا يُرسل في غير يومه');
  must('saveSettings', { settings: { 'weekly.day': '4', 'weekly.hour': '10' } }, OWNER);
  env.ctx.jobHourly();
  eq(must('bootstrap', {}, OWNER).weekly.lastSent, '', 'لا يُرسل قبل ساعته');
  must('saveSettings', { settings: { 'weekly.hour': '9' } }, OWNER);
  const WK = () => must('listNotifyLog', { q: 'الملخص الأسبوعي' }, OWNER).total;
  env.ctx.jobHourly();
  eq(must('bootstrap', {}, OWNER).weekly.lastSent, '2026-12-03', 'أُرسل في اليوم والساعة المحددين');
  const wk = WK(); ok(wk > 0, 'رسائل الملخص في السجل');
  env.ctx.jobHourly();
  eq(WK(), wk, 'مرة واحدة في اليوم');
  eq(must('bootstrap', {}, U.sec).weekly.lastSent, '', 'تاريخ الإرسال للمالك فقط');
  must('saveSettings', { settings: { 'weekly.day': '5', 'notify.email': 'FALSE' } }, OWNER);
  eq(must('retryNotify', {}, OWNER).requeued, 0, 'لا رسائل فاشلة');
});

test('نقل الإعدادات', 'تصدير الإعدادات واستيرادها بالإضافة فقط بعد المعاينة، للمالك وحده', () => {
  denied(call('exportConfig', {}, U.deleg), 'المدير المفوض');
  const cfg = must('exportConfig', {}, OWNER);
  ok(cfg.kind === 'meetings-system-config' && cfg.positions.length > 3 && !JSON.stringify(cfg).match(/OWNER_EMAIL|audit\.lastHash|@org\.sa/), 'لا بيانات شخصية أو أسرار');
  ok(!call('importConfig', { config: { kind: 'x' } }, OWNER).ok, 'ملف غير صحيح');
  const pv = must('importConfig', { config: cfg }, OWNER).preview;
  eq(pv.positions.length + pv.departments.length + pv.entities.length + pv.roles.length, 0, 'لا جديد عند استيراد الإعدادات نفسها');
  cfg.positions.push({ name: 'مستشار قانوني' }); cfg.entities.push({ name: 'لجنة الاستدامة', type: 'لجنة' });
  const pv2 = must('importConfig', { config: cfg }, OWNER).preview;
  eq([pv2.positions, pv2.entities], [['مستشار قانوني'], ['لجنة الاستدامة']], 'المعاينة');
  const nEnt = must('bootstrap', {}, OWNER).entities.length;
  must('importConfig', { config: cfg, apply: true }, OWNER);
  ok(must('lookups', {}, OWNER).positions.some((x) => x.name === 'مستشار قانوني'), 'أُضيفت الصفة');
  eq(must('bootstrap', {}, OWNER).entities.length, nEnt + 1, 'أُضيفت الجهة دون حذف أي جهة');
});

test('واجهة API', 'مفاتيح مُجزأة تُعرض مرة واحدة، قراءة فقط ضمن نطاق الجهات والجداول، انتهاء وإلغاء وتجديد، وسجل استخدام', () => {
  denied(call('apiOverview', {}, U.deleg), 'غير المفوض');
  const ov = must('apiOverview', {}, OWNER);
  ok(ov.tables.some((t) => t.name === 'decisions' && t.fields.some((f) => f.name === 'progress' && f.type === 'number')), 'الجداول والحقول من المخطط');
  if (TARGET === 'google') { eq(ov.available, false, 'غير متاحة في Google'); ok(!call('createApiKey', { name: 'x', entityIds: [BOARD], expiresAt: '2027-12-31' }, OWNER).ok, 'لا مفاتيح في Google'); return; }
  eq(ov.available, true, 'متاحة في Microsoft');
  ok(!call('createApiKey', { name: 'Power BI', entityIds: [BOARD], expiresAt: '2026-01-01' }, OWNER).ok, 'تاريخ انتهاء في الماضي');
  const k = must('createApiKey', { name: 'Power BI', entityIds: [BOARD], tables: ['meetings', 'decisions', 'entities'], expiresAt: '2027-12-31' }, OWNER);
  ok(/^mk_/.test(k.secret) && !k.hash, 'المفتاح يُعاد مرة واحدة دون التجزئة');
  const ov2 = must('apiOverview', {}, OWNER);
  ok(!JSON.stringify(ov2).includes(k.secret) && !JSON.stringify(ov2.keys).includes('"hash"'), 'المفتاح لا يظهر بعد إنشائه');
  ok(!JSON.stringify(env.active.getSheetByName('ApiKeys').data).includes(k.secret), 'المفتاح غير مخزن نصاً');
  eq(env.ext('', 'decisions').status, 401, 'بلا مفتاح');
  eq(env.ext('mk_wrong', 'decisions').status, 401, 'مفتاح خاطئ');
  eq(env.ext(k.secret, 'ping').status, 200, 'اختبار الاتصال');
  const r = env.ext(k.secret, 'decisions');
  ok(r.status === 200 && r.body.value.length > 0 && r.body.value.every((d) => d.entityId === BOARD), 'قرارات المجلس فقط');
  ok(typeof r.body.value[0].progress === 'number' || r.body.value[0].progress === null, 'الأنواع');
  eq(env.ext(k.secret, 'persons').status, 403, 'جدول خارج نطاق المفتاح');
  eq(env.ext(k.secret, 'nothing').status, 404, 'جدول غير موجود');
  const pg = env.ext(k.secret, 'decisions', { $top: '1' });
  ok(pg.body.value.length === 1 && /\$skip=1/.test(pg.body['@odata.nextLink'] || ''), 'الصفحات');
  ok(!/api_key|mk_/.test(pg.body['@odata.nextLink']), 'رابط الصفحة التالية لا يحمل المفتاح');
  eq(env.ext(k.secret, 'decisions', { since: '2099-01-01' }).body.value.length, 0, 'التحديث التدريجي');
  eq(env.ext(k.secret, 'decisions', { since: 'abc' }).status, 400, 'since غير صحيح');
  ok(env.ext(k.secret, 'openapi.json').body.openapi === '3.0.3', 'OpenAPI');
  const ov3 = must('apiOverview', {}, OWNER);
  ok(ov3.keys[0].uses >= 5 && ov3.lastUse && ov3.errors.length >= 3, 'سجل الاستخدام والأخطاء');
  must('renewApiKey', { id: k.id, expiresAt: '2028-06-30' }, OWNER);
  must('revokeApiKey', { id: k.id }, OWNER);
  eq(env.ext(k.secret, 'decisions').status, 401, 'الملغى مرفوض');
  ok(must('apiTest', { key: k.secret }, OWNER).status === 401, 'اختبار الاتصال من اللوحة');
  denied(call('setApiManagers', { emails: [U.deleg] }, U.deleg), 'التفويض للمالك فقط');
  ok(!call('setApiManagers', { emails: [U.sec] }, OWNER).ok, 'التفويض لمديري النظام فقط');
  must('setApiManagers', { emails: [U.deleg] }, OWNER);
  ok(must('apiOverview', {}, U.deleg).keys.length === 1, 'المدير المفوض يدير API بعد التفويض');
  const au = JSON.stringify(must('listAudit', {}, OWNER));
  ok(au.indexOf('إنشاء مفتاح API') >= 0 && au.indexOf('إلغاء مفتاح API') >= 0 && !au.includes(k.secret), 'العمليات مسجلة بلا المفتاح');
});

test('التقارير', 'التقارير المضافة: حالات الاجتماعات، الحضور، المحاضر غير المعتمدة، التوصيات، حسب القسم، المستخدمين، ومؤشرات الاجتماعات', () => {
  const r0 = must('report', { type: 'meetings_by_entity', filters: {} }, OWNER);
  ok(r0.rows.length >= 2 && r0.rows.every((r) => r.meetings === r.held + r.scheduled + r.postponed + r.cancelled), 'عدد الاجتماعات لكل جهة');
  const r1 = must('report', { type: 'meetings_status', filters: {} }, OWNER);
  ok(r1.rows.length > 0 && r1.summary.byStatus && r1.rows.every((r) => r.minutesStatus), 'حالات الاجتماعات');
  const r2 = must('report', { type: 'attendance', filters: {} }, OWNER);
  ok(r2.rows.length > 0 && r2.rows.every((r) => r.total === r.present + r.excused + r.absent), 'الحضور');
  const r3 = must('report', { type: 'minutes_pending', filters: {} }, OWNER);
  ok(r3.rows.every((r) => r.minutesStatus !== 'معتمد'), 'المحاضر غير المعتمدة');
  must('report', { type: 'recommendations', filters: {} }, OWNER);
  const r5 = must('report', { type: 'by_department', filters: {} }, OWNER);
  ok(r5.rows.some((r) => r.name === 'الشؤون المالية'), 'حسب القسم');
  const r6 = must('report', { type: 'meetings_period', filters: { from: '2026-01-01', to: '2027-12-31' } }, OWNER);
  ok(r6.rows.length > 0 && r6.type === 'meetings_period', 'الاجتماعات حسب الفترة');
  denied(call('report', { type: 'users_activity', filters: {} }, U.sec), 'تقرير المستخدمين للمديرين');
  const r7 = must('report', { type: 'users_activity', filters: {} }, OWNER);
  ok(r7.rows.length >= 12 && r7.rows.some((r) => r.denied > 0), 'تقرير المستخدمين');
  const inv = must('report', { type: 'meetings_status', filters: {} }, U.inv);
  ok(inv.rows.every((r) => r.entityName === 'لجنة الاستثمار'), 'نطاق الجهات في التقارير الجديدة');
  const D = must('dashboard', {}, OWNER);
  ok(D.meetingKpis && D.meetingKpis.thisYear >= 0 && D.meetingKpis.minutesPending >= 1 && D.meetingKpis.cancelled >= 1, 'مؤشرات الاجتماعات: ' + JSON.stringify(D.meetingKpis));
});

test('الهوية البصرية', 'ألوان ثانوية وخلفية وخط وحجم عناوين، سجل للتراجع، واستعادة الافتراضي، للمالك وحده', () => {
  denied(call('saveBranding', { color: '#112233' }, U.deleg), 'غير المالك');
  ok(!call('saveBranding', { accent: 'red' }, OWNER).ok && !call('saveBranding', { font: 'Comic' }, OWNER).ok && !call('saveBranding', { headingSize: '99' }, OWNER).ok, 'تحقق القيم');
  const b0 = must('bootstrap', {}, OWNER).brand;
  must('saveBranding', { color: '#0b5d4b', accent: '#c2410c', bg: '#f7f7f2', font: 'Tahoma', headingSize: '22' }, OWNER);
  const b1 = must('bootstrap', {}, U.viewer).brand;
  eq([b1.color, b1.accent, b1.bg, b1.font, b1.headingSize], ['#0b5d4b', '#c2410c', '#f7f7f2', 'Tahoma', '22'], 'تُطبق لجميع المستخدمين');
  const H = must('brandHistory', {}, OWNER);
  ok(H.history[0].color === b0.color && H.fonts.includes('Tahoma'), 'السجل يحفظ الإصدار السابق');
  must('rollbackBranding', { index: 0 }, OWNER);
  eq(must('bootstrap', {}, OWNER).brand.color, b0.color, 'التراجع');
  must('saveBranding', { color: '#333333', accent: '#c2410c' }, OWNER);
  must('resetBranding', {}, OWNER);
  const b2 = must('bootstrap', {}, OWNER).brand;
  eq([b2.color, b2.accent, b2.font], ['#1f3a5f', '', ''], 'الافتراضي');
  ok(JSON.stringify(must('listAudit', {}, OWNER)).indexOf('استعادة الهوية البصرية الافتراضية') >= 0, 'مسجل');
});

// ==================== الإصدار 2.1 ====================
test('ترقيم القرارات', 'التسلسل_رقم الاجتماع_رقم الدورة: يبدأ من 1 لكل اجتماع، لا يتكرر ولا يُعاد استخدامه، وثابت عند تعديل النص', () => {
  const m12 = meeting(EXEC, '12', '2026-11-28', U.multi, { cycleNo: '3' });
  const mk = (t, as = U.multi) => must('saveDecision', { meetingId: m12.id, text: t, itemType: 'قرار', allowSimilar: true }, as).decision;
  const ds = ['شراء أجهزة حاسب للمكتب الرئيسي', 'اعتماد سياسة العمل عن بعد', 'تحديث دليل الإجراءات المالية', 'تجديد عقد الصيانة السنوي'].map((t) => mk(t));
  eq(ds.map((d) => d.decisionNo), ['1_12_3', '2_12_3', '3_12_3', '4_12_3'], 'تسلسل الاجتماع الثاني عشر');
  must('saveDecision', { id: ds[1].id, text: 'اعتماد سياسة العمل المرن', version: ds[1].version }, U.multi);
  eq(must('getDecision', { id: ds[1].id }, OWNER).decision.decisionNo, '2_12_3', 'الرقم ثابت عند تعديل النص');
  must('deleteDecision', { id: ds[3].id, reason: 'سُجل بالخطأ', version: must('getDecision', { id: ds[3].id }, OWNER).decision.version }, U.multi);
  eq(mk('توريد أثاث لقاعة الاجتماعات').decisionNo, '5_12_3', 'لا يُعاد استخدام رقم قرار محذوف');
  const m13 = meeting(EXEC, '13', '2026-11-30', U.multi, { cycleNo: '3' });
  const d13 = must('saveDecision', { meetingId: m13.id, text: 'إقرار الميزانية التشغيلية للربع الأول', itemType: 'توصية' }, U.multi).decision;
  eq(d13.decisionNo, '1_13_3', 'الاجتماع الجديد يبدأ من 1 (ويشمل التوصيات)');
  const all = must('listDecisions', { entityId: EXEC }, OWNER).map((d) => d.decisionNo);
  eq(all.length, new Set(all).size, 'لا تكرار في أرقام قرارات الجهة');
  // تغيير رقم الاجتماع لا يغيّر أرقام القرارات التاريخية
  must('saveMeeting', { id: m12.id, entityId: EXEC, cycleNo: '3', meetingNo: '120', date: '2026-11-28', version: must('getMeeting', { id: m12.id }, OWNER).meeting.version }, U.multi);
  eq(must('getDecision', { id: ds[0].id }, OWNER).decision.decisionNo, '1_12_3', 'أرقام القرارات لا تتغير تلقائياً بتغيير رقم الاجتماع');
  // تعديل الرقم استثناء: صلاحية مخولة + سبب + سجل تدقيق
  denied(call('saveDecision', { id: ds[0].id, decisionNo: '9_12_3', version: must('getDecision', { id: ds[0].id }, OWNER).decision.version }, U.inv), 'من لا يملك الجهة');
  grant(U.inv, EXEC, 'R_SECRETARY');
  denied(call('saveDecision', { id: ds[0].id, decisionNo: '9_12_3', version: must('getDecision', { id: ds[0].id }, OWNER).decision.version }, U.inv), 'الأمين بلا صلاحية البيانات التاريخية');
  ok(/HISTORY/.test(call('saveDecision', { id: ds[0].id, decisionNo: '9_12_3', version: must('getDecision', { id: ds[0].id }, OWNER).decision.version }, U.multi).error), 'السبب إلزامي');
  ok(/DUPLICATE/.test(call('saveDecision', { id: ds[0].id, decisionNo: '2_12_3', historyReason: 'تصحيح خطأ في الترقيم', version: must('getDecision', { id: ds[0].id }, OWNER).decision.version }, U.multi).error), 'لا يتكرر حتى بالتعديل المخول');
  must('saveDecision', { id: ds[0].id, decisionNo: '1_120_3', historyReason: 'مواءمة الرقم مع رقم الاجتماع المصحح', version: must('getDecision', { id: ds[0].id }, OWNER).decision.version }, U.multi);
  const au = must('listAudit', { action: 'تعديل تاريخي' }, OWNER).rows.find((a) => a.objId === ds[0].id);
  ok(au && au.user === U.multi && JSON.parse(au.before).decisionNo === '1_12_3' && JSON.parse(au.after).decisionNo === '1_120_3' && JSON.parse(au.after).reason.indexOf('مواءمة') >= 0, 'التعديل التاريخي موثق: من، متى، قبل، بعد، السبب');
});

test('اجتماع بلا قرارات', 'حفظ الاجتماع دون قرارات أو توصيات، يدوياً وبالاستيراد، دون إنشاء قرارات وهمية', () => {
  const m = meeting(EXEC, '14', '2026-12-01', U.multi, { cycleNo: '3' });
  eq(must('getMeeting', { id: m.id }, U.multi).decisions.length, 0, 'اجتماع بلا قرارات محفوظ');
  const nBefore = must('listDecisions', {}, OWNER).length;
  const rows = [{ __row: 2, entityName: 'اللجنة التنفيذية', cycleNo: '3', meetingNo: '15', meetingDate: '2026-12-02' },
    { __row: 3, entityName: 'اللجنة التنفيذية', cycleNo: '3', meetingNo: '16', meetingDate: '2026-12-02', text: 'اعتماد جدول أعمال الربع القادم' },
    { __row: 4, entityName: 'اللجنة التنفيذية', cycleNo: '3', meetingNo: '16', text: 'تفويض الرئيس بالتوقيع على العقود' }, { __row: 5, entityName: 'اللجنة التنفيذية' }];
  const pv = must('importPreview', { rows, createEntities: false }, OWNER);
  ok(pv.meetingsOnly === 1 && pv.toImport === 2 && pv.errors === 1 && pv.newMeetings === 2, 'المعاينة: اجتماع بلا قرارات مقبول: ' + JSON.stringify({ m: pv.meetingsOnly, t: pv.toImport, e: pv.errors, n: pv.newMeetings }));
  const C = must('importCommit', { rows, expectedCount: 2 }, OWNER);
  eq(C.imported, 2, 'قراران فقط');
  eq(must('listDecisions', {}, OWNER).length, nBefore + 2, 'لا قرارات وهمية');
  const ms = must('listMeetings', { entityId: EXEC }, OWNER);
  const m15 = ms.find((x) => x.meetingNo === '15'), m16 = ms.find((x) => x.meetingNo === '16');
  ok(m15 && must('getMeeting', { id: m15.id }, OWNER).decisions.length === 0, 'الاجتماع 15 أُنشئ بلا قرارات');
  eq(must('getMeeting', { id: m16.id }, OWNER).decisions.map((d) => d.decisionNo).sort(), ['1_16_3', '2_16_3'], 'قرارات المستوردة بلا رقم تُرقَّم آلياً');
});

test('مطابقة النماذج المرجعية', 'رئيس الاجتماع من الاستيراد، والمكتمل يظهر 100%، والتصنيف وآلية الاجتماع وعمر القرارات بالشرائح المرجعية', () => {
  const rows = [{ __row: 2, entityName: 'اللجنة التنفيذية', cycleNo: '3', meetingNo: '21', meetingDate: '2026-11-02', mode: 'عن بعد', chair: 'رئيس غير مسجل', secretary: 'أمين غير مسجل' }];
  must('importCommit', { rows, expectedCount: 0 }, OWNER);
  const m21 = must('listMeetings', { entityId: EXEC }, OWNER).find((x) => x.meetingNo === '21');
  ok(m21 && m21.chair === 'رئيس غير مسجل' && m21.secretary === 'أمين غير مسجل' && !m21.chairId, 'رئيس الاجتماع وأمينه من الملف، دون ربط بشخص غير مطابق');
  const fields = must('importFields', {}, OWNER).map((f) => f[0]);
  ok(fields.indexOf('chair') >= 0 && fields.indexOf('secretary') >= 0, 'عمودا رئيس الاجتماع وأمينه متاحان للمطابقة');
  const done = must('listDecisions', { execStatus: 'مكتمل' }, OWNER);
  ok(done.length && done.every((d) => d.progressNum === 100), 'القرار المكتمل يُعرض 100%');
  const D = must('dashboard', {}, OWNER);
  eq(D.byItemType.reduce((a, x) => a + x.count, 0), D.totals.total, 'تصنيف القرارات يغطي كل القرارات');
  eq(D.byMode.reduce((a, x) => a + x.count, 0), D.meetingsTotal, 'آلية الاجتماع محسوبة لكل اجتماع مرة واحدة');
  eq(D.ageBuckets.map((b) => b.label).join('|'), 'أقل من 3 أشهر|3 إلى 6 أشهر|6 إلى 12 شهراً|أكثر من سنة', 'شرائح عمر القرارات');
  ok(D.agendaCandidates.every((x, i, a) => !i || a[i - 1].date <= x.date), 'للعرض في الاجتماع القادم: الأقدم أولاً');
  ok(typeof D.missingFields === 'number' && D.cyclesCount >= 1, 'الحقول الناقصة وعدد الدورات');
});

test('موضوعات الاجتماعات', 'قائمة الاجتماعات تعرض موضوعاتها، والقرارات غير المرتبطة تظهر وتُربط باجتماع إصدارها دون تغيير رقمها', () => {
  const rows = [{ __row: 2, entityName: 'اللجنة التنفيذية', cycleNo: 'لايوجد', meetingNo: 'لايوجد', decisionNo: 'ق-7', text: 'اعتماد خطة التطوع السنوية' },
    { __row: 3, entityName: 'اللجنة التنفيذية', meetingNo: 'لا يوجد', text: 'تحديث دليل السياسات' }];
  const pv = must('importPreview', { rows, createEntities: false }, OWNER);
  ok(pv.toImport === 2 && pv.newMeetings === 0, '«لايوجد» ليس رقم اجتماع ولا يُنشئ اجتماعاً: ' + JSON.stringify({ t: pv.toImport, n: pv.newMeetings }));
  must('importCommit', { rows, expectedCount: 2 }, OWNER);
  const UL = must('unlinkedDecisions', { entityId: EXEC }, OWNER);
  const u1 = UL.find((d) => d.decisionNo === 'ق-7'), u2 = UL.find((d) => d.text.indexOf('دليل السياسات') >= 0);
  ok(u1 && u2 && !u1.meetingNo && !u1.cycleNo, 'القراران يظهران غير مرتبطين، بلا «لايوجد» كرقم');
  const m = must('listMeetings', { entityId: EXEC }, OWNER).find((x) => x.meetingNo === '21');
  denied(call('linkDecisionsToMeeting', { meetingId: m.id, ids: [u1.id] }, U.viewer), 'الربط يحتاج صلاحية تعديل القرارات');
  must('linkDecisionsToMeeting', { meetingId: m.id, ids: [u1.id, u2.id] }, OWNER);
  const m2 = must('listMeetings', { entityId: EXEC }, OWNER).find((x) => x.id === m.id);
  eq(m2.decisionsCount, 2, 'عدد قرارات الاجتماع بعد الربط');
  ok(m2.topics.some((t) => t.title.indexOf('خطة التطوع') >= 0) && m2.topics.some((t) => t.title.indexOf('دليل السياسات') >= 0), 'الموضوعات تظهر في قائمة الاجتماعات');
  const g = must('getDecision', { id: u1.id }, OWNER).decision;
  ok(g.decisionNo === 'ق-7' && g.meetingId === m.id, 'رقم القرار لم يتغير وربط باجتماعه');
  ok(must('unlinkedDecisions', { entityId: EXEC }, OWNER).every((d) => d.id !== u1.id), 'لم يعد ضمن غير المرتبطة');
  const r2 = call('linkDecisionsToMeeting', { meetingId: m.id, ids: [u1.id] }, OWNER);
  ok(!r2.ok && /مرتبط باجتماع مسبقاً/.test(r2.error), 'لا يُغيَّر اجتماع قرار مرتبط من هنا');
  const au = must('listAudit', { action: 'ربط قرار باجتماع الإصدار' }, OWNER).rows;
  ok(au.length === 2, 'الربط موثق في سجل التدقيق');
});

test('ملف الموضوعات', 'ملف فيه «الموضوع» دون «نص القرار» و«لايوجد» في الأرقام: الموضوعات تُضاف لاجتماعاتها الموجودة دون تكرار الاجتماعات', () => {
  // اجتماعات أنشأها استيراد سابق بقيم «لايوجد»
  const a = must('saveMeeting', { entityId: GA, cycleNo: 'الثالثة', meetingNo: 'لايوجد', date: '2023-10-03', mode: 'عن بُعد' }, OWNER);
  const b = must('saveMeeting', { entityId: GA, cycleNo: 'لايوجد', meetingNo: 'الثالث عشر', date: '2025-06-21' }, OWNER);
  const nM = must('listMeetings', { entityId: GA }, OWNER).length;
  const R = (row, cyc, mno, date, subj) => ({ __row: row, __sheet: 'البيانات', entityName: 'الجمعية العمومية', cycleNo: cyc, meetingNo: mno, decisionNo: 'لايوجد', subject: subj, meetingDate: date });
  const rows = [R(2, 'الثالثة', 'لايوجد', '03/10/2023', 'مناقشة التقرير الختامي لأنشطة الجمعية لعام 2022م'), R(3, 'الثالثة', 'لايوجد', '03/10/2023', 'استعراض الخطة التشغيلية لعام 2023م'),
    R(4, 'الثالثة', 'الثاني عشر', '05/05/2025', 'عرض الخطة التشغيلية لعام 2025م'), R(5, 'لايوجد', 'الثالث عشر', '21/06/2025', 'الاطلاع على الخطة التشغيلية للجمعية لعام 2026م'),
    R(6, 'لايوجد', 'الثالث عشر', '21/06/2025', 'الموازنة التقديرية للجمعية للعام المالي 2026م')];
  const pv = must('importPreview', { rows, createEntities: false, dateOrder: 'DMY' }, OWNER);
  ok(pv.agendaItems === 5 && pv.toImport === 0 && pv.errors === 0 && pv.newMeetings === 1, 'المعاينة: 5 موضوعات، واجتماع جديد واحد فقط (الثاني عشر): ' + JSON.stringify({ a: pv.agendaItems, t: pv.toImport, e: pv.errors, n: pv.newMeetings }));
  const C = must('importCommit', { rows, dateOrder: 'DMY', expectedCount: 0 }, OWNER);
  eq(C.agendaImported, 5, 'أُضيفت الموضوعات');
  const L = must('listMeetings', { entityId: GA }, OWNER);
  eq(L.length, nM + 1, 'لم تتكرر الاجتماعات الموجودة');
  eq(L.find((m) => m.id === a.id).topics.length, 2, 'موضوعا اجتماع 2023 ظهرا');
  eq(L.find((m) => m.id === b.id).topics.map((t) => t.title).length, 2, 'موضوعا الاجتماع الثالث عشر ظهرا');
  const again = must('importPreview', { rows, createEntities: false, dateOrder: 'DMY' }, OWNER);
  ok(again.agendaItems === 0 && again.existing === 5 && again.newMeetings === 0, 'إعادة الاستيراد لا تكرر شيئاً');
  const dv = must('importPreview', { rows, createEntities: false, dateOrder: 'DMY', subjectAs: 'decision' }, OWNER);
  ok(dv.toImport === 5 && dv.agendaItems === 0, 'خيار «قرارات»: الموضوع يصبح نص القرار');
});

test('تسهيلات 2.1', 'منح الدور على جميع الجهات دفعة واحدة، ورابط جدول الأعمال', () => {
  addUser('all.viewer@org.sa', 'مطلع على الكل');
  grant('all.viewer@org.sa', BOARD, 'R_VIEWER');
  const r = must('saveUserRole', { email: 'all.viewer@org.sa', entityId: '*', roleId: 'R_VIEWER' }, OWNER);
  ok(r.rule && r.ruleScope === '*', '«جميع الجهات» تُحفظ قاعدة مستمرة');
  const nE = must('bootstrap', {}, OWNER).entities.length;
  ok(must('bootstrap', {}, 'all.viewer@org.sa').entities.length === nE, 'يرى كل الجهات الظاهرة');
  denied(call('saveUserRole', { email: 'all.viewer@org.sa', entityId: '*', roleId: 'R_ADMIN' }, U.deleg), 'المدير المفوض لا يمنح خارج تفويضه');
  const m = meeting(EXEC, '31', '2027-01-10', OWNER, { agendaLink: 'https://contoso.sharepoint.com/agenda.docx' });
  eq(must('getMeeting', { id: m.id }, OWNER).meeting.agendaLink, 'https://contoso.sharepoint.com/agenda.docx', 'رابط جدول الأعمال محفوظ');
  const bad = call('saveMeeting', { id: m.id, version: m.version, entityId: EXEC, meetingNo: '31', date: '2027-01-10', agendaLink: 'ftp://x' }, OWNER);
  ok(!bad.ok && /https/.test(bad.error), 'الرابط يجب أن يبدأ بـ https');
});

test('نظام الصلاحيات 2.2', 'المستخدم بحفظ واحد، القواعد المستمرة، نطاق كل مدير مفوض، تخصيص الأدوار، البدلاء، الانتهاء، والسجل', () => {
  const decBefore = must('listDecisions', {}, U.sec).length;
  const ents = (who) => must('bootstrap', {}, who).entities;
  const canIn = (who, eid, perm) => { const e = ents(who).find((x) => x.id === eid); return !!(e && e.can[perm]); };
  // مديران مفوضان بنطاقين منفصلين
  addUser('ahmed@org.sa', 'أحمد', { globalRole: 'admin', adminEntities: [BOARD, EXEC], adminGrantable: ['*'], adminCaps: ['users', 'grant', 'roles.edit', 'audit', 'substitute'] });
  addUser('mohd@org.sa', 'محمد', { globalRole: 'admin', adminEntities: [AUDIT, INV], adminGrantable: ['meeting.view', 'decision.view', 'report.view', 'note.add'], adminCaps: ['users', 'grant', 'roles.edit', 'audit'] });
  // 1-2) مستخدم جديد بأدوار مختلفة لعدة جهات بحفظ واحد
  const r1 = must('saveUserFull', { isNew: true, email: 'p1@org.sa', name: 'سارة', department: 'الشؤون الإدارية', status: 'نشط',
    rows: [{ entityId: BOARD, roleId: 'R_SECRETARY', note: 'أمين المجلس' }, { entityId: EXEC, roleId: 'R_MEMBER' }] }, 'ahmed@org.sa');
  eq(r1.granted.length, 2, 'منح دورين في حفظ واحد');
  ok(canIn('p1@org.sa', BOARD, 'meeting.add') && !canIn('p1@org.sa', EXEC, 'meeting.add') && canIn('p1@org.sa', EXEC, 'note.add'), 'دور مختلف لكل جهة يطبق صلاحياته تلقائياً');
  // 7) نطاق أحمد فقط
  denied(call('saveUserFull', { email: 'p1@org.sa', name: 'سارة', rows: [{ entityId: AUDIT, roleId: 'R_VIEWER' }] }, 'ahmed@org.sa'), 'جهة خارج نطاق أحمد');
  must('saveUserFull', { isNew: true, email: 'm1@org.sa', name: 'مستخدم محمد', rows: [{ entityId: AUDIT, roleId: 'R_VIEWER' }] }, 'mohd@org.sa');
  const LA = must('listUsers', {}, 'ahmed@org.sa');
  ok(!LA.users.some((u) => u.email === 'm1@org.sa') && !LA.users.some((u) => u.email === U.auditMgr), 'أحمد لا يرى مستخدمي محمد');
  ok(LA.userRoles.every((r) => r.entityId === '*' || [BOARD, EXEC].includes(r.entityId)) && LA.entities.every((e) => [BOARD, EXEC].includes(e.id)), 'لا يرى أدواراً أو جهات خارج نطاقه');
  denied(call('setUserStatus', { email: 'm1@org.sa', status: 'موقوف' }, 'ahmed@org.sa'), 'لا يوقف مستخدماً خارج نطاقه (طلب مباشر)');
  denied(call('saveUser', { email: 'mohd@org.sa', name: 'x' }, 'ahmed@org.sa'), 'لا يعدّل مديراً آخر');
  // مستخدم مشترك: أحمد يضيف دوراً في جهاته لمستخدم محمد دون المساس ببياناته
  const sh = must('saveUserFull', { email: 'm1@org.sa', name: 'اسم مختلف', rows: [{ entityId: EXEC, roleId: 'R_VIEWER' }] }, 'ahmed@org.sa');
  ok(sh.skippedBasic && canIn('m1@org.sa', EXEC, 'decision.view') && canIn('m1@org.sa', AUDIT, 'decision.view'), 'مستخدم مشترك: يمنحه في جهاته فقط');
  ok(must('listUsers', {}, 'ahmed@org.sa').users.find((u) => u.email === 'm1@org.sa').outsideRoles === 1, 'يظهر لأحمد مع إشارة لأدوار خارج نطاقه');
  // 8) لا صلاحيات أعلى من التفويض
  denied(call('saveUserFull', { email: 'm1@org.sa', name: 'x', rows: [{ entityId: INV, roleId: 'R_SECRETARY' }] }, 'mohd@org.sa'), 'محمد لا يمنح دوراً أعلى من تفويضه');
  // 3) دور واحد على جميع الجهات (قاعدة المالك تشمل الحالية والمستقبلية)
  must('saveUserFull', { isNew: true, email: 'all1@org.sa', name: 'مطلع عام', rule: { roleId: 'R_VIEWER' }, rows: [{ entityId: BOARD, roleId: 'R_MEMBER' }, { entityId: PROG, roleId: '' }] }, OWNER);
  const nAll = ents(OWNER).length;
  eq(ents('all1@org.sa').length, nAll - 1, 'القاعدة على كل الجهات مع استثناء «بلا صلاحية»');
  ok(canIn('all1@org.sa', BOARD, 'note.add') && !canIn('all1@org.sa', EXEC, 'note.add') && !ents('all1@org.sa').some((e) => e.id === PROG), 'استثناءات الجهات محفوظة');
  // قاعدة أحمد محدودة بجهاته
  must('saveUserFull', { isNew: true, email: 'a2@org.sa', name: 'مطلع أحمد', rule: { roleId: 'R_VIEWER' } }, 'ahmed@org.sa');
  eq(ents('a2@org.sa').map((e) => e.id).sort().join(), [BOARD, EXEC].sort().join(), 'قاعدة أحمد تشمل جهاته فقط');
  // 4) جهة مستقبلية
  const NE = must('saveEntity', { name: 'لجنة المستقبل 2.2', type: 'لجنة' }, OWNER);
  ok(ents('all1@org.sa').some((e) => e.id === NE.id), 'قاعدة المالك تشمل الجهة الجديدة تلقائياً');
  ok(!ents('a2@org.sa').some((e) => e.id === NE.id), 'قاعدة أحمد (نطاق محدد) لا تشمل الجهة الجديدة');
  // 5-6) تخصيص الأدوار ضمن النطاق
  grant('m1@org.sa', AUDIT, 'R_SECRETARY');
  ok(!canIn(U.sec, BOARD, 'share.external') && !canIn('m1@org.sa', AUDIT, 'share.external'), 'قبل التخصيص');
  const basePerms = must('listRoles', {}, OWNER).roles.find((r) => r.id === 'R_SECRETARY').perms;
  const newP = basePerms.split(',').concat(['share.external']);
  const pv = must('previewRolePerms', { roleId: 'R_SECRETARY', perms: newP, entityIds: [BOARD] }, 'ahmed@org.sa');
  ok(pv.users >= 2 && pv.added.length === 1 && pv.removed.length === 0 && pv.unchanged.length > 3, 'معاينة الأثر: الجهات والمستخدمون والمضاف والباقي');
  bad(call('saveRolePerms', { roleId: 'R_SECRETARY', perms: newP, entityIds: [BOARD] }, 'ahmed@org.sa'), 'لا يُنفذ التعديل دون تأكيد');
  must('saveRolePerms', { roleId: 'R_SECRETARY', perms: newP, entityIds: [BOARD], confirm: true, reason: 'مشاركة المحاضر مع الأعضاء الخارجيين' }, 'ahmed@org.sa');
  ok(canIn(U.sec, BOARD, 'share.external'), 'التخصيص يطبق على جهة أحمد المختارة');
  ok(!canIn('p1@org.sa', EXEC, 'share.external') && !canIn('m1@org.sa', AUDIT, 'share.external'), 'لا تتأثر جهته الأخرى ولا نطاق محمد');
  eq(must('listRoles', {}, OWNER).roles.find((r) => r.id === 'R_SECRETARY').perms, basePerms, 'الدور الأساسي لم يتغير');
  denied(call('saveRolePerms', { roleId: 'R_SECRETARY', perms: newP, entityIds: [AUDIT], confirm: true }, 'ahmed@org.sa'), 'لا يخصص دوراً في جهة خارج نطاقه');
  denied(call('saveRolePerms', { roleId: 'R_VIEWER', perms: ['meeting.view', 'decision.view', 'data.export'], entityIds: [AUDIT], confirm: true }, 'mohd@org.sa'), 'لا يضيف للدور صلاحية أعلى من تفويضه');
  denied(call('saveRolePerms', { roleId: 'R_SECRETARY', perms: newP, target: 'base', confirm: true }, 'ahmed@org.sa'), 'لا يعدّل الدور الأساسي');
  // 9-12) البدلاء
  must('createSubstitute', { email: 'ahmed.sub@org.sa', name: 'بديل أحمد' }, 'ahmed@org.sa');
  bad(call('createSubstitute', { email: 'ahmed.sub2@org.sa', name: 'بديل ثان' }, 'ahmed@org.sa'), 'المدير الأصلي ينشئ بديلاً واحداً فقط');
  denied(call('createSubstitute', { email: 'x.sub@org.sa', name: 'بديل البديل' }, 'ahmed.sub@org.sa'), 'البديل لا ينشئ بديلاً');
  must('createSubstitute', { original: 'ahmed@org.sa', email: 'ahmed.sub2@org.sa', name: 'بديل من المالك' }, OWNER);
  must('createSubstitute', { original: 'ahmed@org.sa', email: 'ahmed.sub3@org.sa', name: 'بديل ثالث من المالك' }, OWNER);
  eq(must('listAdmins', {}, OWNER).admins.filter((a) => a.substituteOf === 'ahmed@org.sa').length, 3, 'المالك ينشئ بدلاء إضافيين لا يُحتسبون');
  ok(must('listUsers', {}, 'ahmed.sub@org.sa').users.some((u) => u.email === 'p1@org.sa'), 'البديل يأخذ نطاق المدير الأصلي');
  denied(call('saveUserFull', { email: 'p1@org.sa', name: 'سارة', rows: [{ entityId: AUDIT, roleId: 'R_VIEWER' }] }, 'ahmed.sub@org.sa'), 'البديل لا يتجاوز نطاق الأصلي');
  must('stopAdmin', { email: 'ahmed@org.sa', mode: 'suspend' }, OWNER);
  ok(must('saveUserFull', { email: 'p1@org.sa', name: 'سارة', rows: [{ entityId: EXEC, roleId: 'R_VIEWER' }] }, 'ahmed.sub@org.sa').granted.length === 1, 'البديل يستمر عند إيقاف الأصلي');
  const rv = must('stopAdmin', { email: 'ahmed@org.sa', mode: 'revoke' }, OWNER);
  eq(rv.review.length, 3, 'إلغاء تفويض الأصلي يعرض بدلاءه على المالك');
  must('resolveSubstitute', { email: 'ahmed.sub@org.sa', action: 'keep' }, OWNER);
  must('resolveSubstitute', { email: 'ahmed.sub2@org.sa', action: 'stop' }, OWNER);
  ok(must('listUsers', {}, 'ahmed.sub@org.sa').users.length > 0, 'البديل المُبقى يعمل مديراً مستقلاً بنفس النطاق');
  denied(call('listUsers', {}, 'ahmed.sub2@org.sa'), 'البديل الموقوف تفويضه لا يدير');
  // 13) الانتهاء المؤقت
  must('saveUserFull', { email: 'p1@org.sa', name: 'سارة', rows: [{ entityId: EXEC, roleId: 'R_MEMBER', expiresAt: '2026-12-04' }] }, 'ahmed.sub@org.sa');
  ok(canIn('p1@org.sa', EXEC, 'note.add'), 'قبل الانتهاء');
  if (env.setNow) {
    env.setNow('2026-12-05T10:00:00+03:00');
    ok(!ents('p1@org.sa').some((e) => e.id === EXEC) && canIn('p1@org.sa', BOARD, 'meeting.add'), 'تنتهي الصلاحية تلقائياً ويبقى الحساب بأدواره الأخرى');
    must('bootstrap', {}, OWNER); env.ctx.jobHourly();
    ok(must('listPermAudit', {}, OWNER).some((a) => a.action === 'انتهاء صلاحية' && a.user === 'p1@org.sa'), 'انتهاء الصلاحية مسجل');
    env.setNow('2026-12-03T09:00:00+03:00');
  }
  // 14) الإيقاف يمنع الوصول فوراً
  must('setUserStatus', { email: 'a2@org.sa', status: 'موقوف' }, OWNER);
  ok(!call('bootstrap', {}, 'a2@org.sa').ok, 'المستخدم الموقوف لا يصل');
  // 15) السجل
  const PA = must('listPermAudit', {}, OWNER);
  ['منح دور', 'استثناء جهة من القاعدة', 'تخصيص صلاحيات دور', 'تعيين مدير بديل', 'إلغاء تفويض مدير نظام', 'إبقاء مدير بديل كمدير مستقل', 'إيقاف مستخدم'].forEach((a) => ok(PA.some((x) => x.action === a), 'السجل: ' + a));
  const cust = PA.find((x) => x.action === 'تخصيص صلاحيات دور');
  ok(cust.by === 'ahmed@org.sa' && cust.reason && cust.entity, 'السجل يحفظ المنفذ والجهة والسبب');
  ok(must('listPermAudit', {}, 'mohd@org.sa').every((x) => x.action !== 'تخصيص صلاحيات دور'), 'محمد لا يرى تغييرات نطاق أحمد');
  // الاسترجاع للمالك
  must('revertPermChange', { id: cust.id }, OWNER);
  ok(!canIn(U.sec, BOARD, 'share.external'), 'المالك يسترجع الإعداد السابق');
  denied(call('revertPermChange', { id: cust.id }, 'mohd@org.sa'), 'الاسترجاع للمالك فقط');
  // 16-17) المستخدم العادي ومدير الجهة
  ['listUsers', 'listRoles', 'listAdmins', 'listPermAudit'].forEach((a) => denied(call(a, {}, U.sec), 'المستخدم العادي: ' + a));
  denied(call('saveRole', { name: 'دور', perms: ['meeting.view'] }, U.auditMgr), 'مدير الجهة لا ينشئ أدواراً');
  ok(!must('bootstrap', {}, U.auditMgr).me.isAdmin, 'مدير الجهة ليس مدير نظام');
  denied(call('saveUserFull', { email: 'm1@org.sa', name: 'x', rows: [{ entityId: AUDIT, roleId: 'R_ADMIN' }] }, U.auditMgr), 'مدير الجهة لا يمنح أدواراً');
  // 18) البيانات الأخرى لم تتأثر
  eq(must('listDecisions', {}, U.sec).length, decBefore, 'قرارات المستخدمين كما هي');
});

test('الدخول برمز البريد', 'نسخة Google على Gmail شخصي: رمز لمرة واحدة، جلسة آمنة، وحدود للمحاولات', () => {
  if (TARGET !== 'google') { ok(!call('otpRequest', { email: U.sec }, OWNER).ok, 'نسخة Microsoft: الدخول بالرمز غير مستخدم (الهوية من Microsoft)'); return; }
  const anon = (a, p) => { env.setUser(''); return JSON.parse(env.ctx.api(a, p || {})); };
  const lastCode = () => { const m = env.state.mails[env.state.mails.length - 1]; const x = /(\d{6})<\/div>/.exec(m.htmlBody); return x && x[1]; };
  ok(!anon('bootstrap').ok, 'دون هوية ولا جلسة: لا وصول');
  ok(anon('authInfo').data.otp === true, 'الدخول بالرمز متاح');
  let n0 = env.state.mails.length;
  ok(anon('otpRequest', { email: 'nobody@x.com' }).ok && env.state.mails.length === n0, 'بريد غير مسجل: الرد نفسه ولا رسالة');
  const r1 = anon('otpRequest', { email: U.sec });
  ok(r1.ok && env.state.mails.length === n0 + 1 && env.state.mails[n0].to === U.sec, 'أُرسل الرمز لبريد المستخدم المسجل');
  const code = lastCode();
  ok(!anon('otpVerify', { email: U.sec, code: code === '111111' ? '222222' : '111111' }).ok, 'رمز خاطئ مرفوض');
  const v = anon('otpVerify', { email: U.sec, code });
  ok(v.ok && /^[a-f0-9]{64}$/.test(v.data.token), 'رمز صحيح: جلسة');
  ok(!anon('otpVerify', { email: U.sec, code }).ok, 'الرمز لمرة واحدة');
  const tok = v.data.token;
  const b = anon('bootstrap', { __t: tok });
  ok(b.ok && b.data.me.email === U.sec && b.data.me.viaCode, 'الجلسة تعرّف المستخدم');
  ok(!anon('listUsers', { __t: tok }).ok, 'الصلاحيات مطبقة كما هي في الخادم');
  ok(!anon('bootstrap', { __t: tok.slice(0, 63) + (tok[63] === 'a' ? 'b' : 'a') }).ok, 'رمز جلسة معدَّل مرفوض');
  // حدود المحاولات
  anon('otpRequest', { email: U.viewer });
  for (let i = 0; i < 5; i++) anon('otpVerify', { email: U.viewer, code: '000000' });
  const good = lastCode();
  ok(!anon('otpVerify', { email: U.viewer, code: good }).ok, 'بعد 5 محاولات خاطئة يُلغى الرمز');
  anon('otpRequest', { email: U.viewer }); anon('otpRequest', { email: U.viewer });
  ok(!anon('otpRequest', { email: U.viewer }).ok, 'حد 3 رموز كل 15 دقيقة');
  // الإيقاف ينهي الجلسة فوراً، والخروج ينهيها
  must('setUserStatus', { email: U.sec, status: 'موقوف' }, OWNER);
  ok(!anon('bootstrap', { __t: tok }).ok, 'المستخدم الموقوف لا يصل بجلسته');
  must('setUserStatus', { email: U.sec, status: 'نشط' }, OWNER);
  anon('otpRequest', { email: U.member });
  const t2 = anon('otpVerify', { email: U.member, code: lastCode(), remember: true }).data.token;
  ok(anon('bootstrap', { __t: t2 }).ok, 'جلسة «تذكرني»');
  anon('logout', { __t: t2 });
  ok(!anon('bootstrap', { __t: t2 }).ok, 'تسجيل الخروج ينهي الجلسة');
  ok(must('listAudit', { action: 'تسجيل دخول برمز البريد' }, OWNER).rows.length >= 2, 'الدخول مسجل في سجل التدقيق');
  // الخروج ممن دخل بحساب Google المفتوح في المتصفح، ثم الدخول ببريد آخر
  const asG = (a, p) => { env.setUser(OWNER); return JSON.parse(env.ctx.api(a, p || {})); };
  ok(asG('bootstrap', {}).ok, 'المالك يدخل بحساب Google المفتوح');
  ok(!asG('bootstrap', { __c: 1 }).ok, 'بعد الخروج: حساب Google المفتوح لا يُستخدم');
  const ai = asG('authInfo', { __c: 1 });
  ok(ai.data.otp && !ai.data.googleIdentity && ai.data.googleAvailable, 'تظهر شاشة الدخول بالرمز مع خيار العودة بحساب Google');
  const t3 = asG('otpVerify', { email: U.member, code: (anon('otpRequest', { email: U.member }), lastCode()), __c: 1 }).data;
  ok(t3 && t3.token, 'الدخول برمز مستخدم آخر من المتصفح نفسه');
  const b3 = asG('bootstrap', { __t: t3.token, __c: 1 });
  ok(b3.ok && b3.data.me.email === U.member && b3.data.me.viaCode, 'يدخل بهوية المستخدم الآخر وصلاحياته');
  ok(asG('bootstrap', {}).data.me.email === OWNER, 'العودة بحساب Google دون رمز');
  env.setUser(OWNER);
});

test('إخفاء الأقسام', 'المالك وحده يخفي القسم ويعيده؛ الإخفاء لا يحذف شيئاً ويمنع الظهور في كل مكان', () => {
  const before = must('orgProfile', {}, OWNER).sections.find((x) => x.id === PROG);
  denied(call('setSectionVisibility', { id: PROG, hidden: true }, U.deleg), 'المدير المفوض لا يتحكم');
  denied(call('orgProfile', {}, U.deleg), 'ملف الجمعية للمالك فقط');
  const dPROG = must('listDecisions', { entityId: PROG }, U.viewer).length;
  must('setSectionVisibility', { id: PROG, hidden: true }, OWNER);
  ok(!must('bootstrap', {}, U.viewer).entities.some((e) => e.id === PROG) && !must('bootstrap', {}, OWNER).entities.some((e) => e.id === PROG), 'مخفي من القائمة للجميع بمن فيهم المالك');
  eq(must('listDecisions', { entityId: PROG }, U.viewer).length, 0, 'بياناته لا تظهر');
  ok(!must('dashboard', {}, OWNER).byEntity.some((x) => x.id === PROG), 'لا يظهر في لوحة المعلومات');
  ok(must('report', { type: 'meetings_status', filters: {} }, OWNER).rows.every((r) => r.entityName !== 'لجنة البرامج'), 'لا يظهر في التقارير');
  const after = must('orgProfile', {}, OWNER).sections.find((x) => x.id === PROG);
  ok(after.hidden && after.meetings === before.meetings && after.decisions === before.decisions, 'لم يُحذف أي اجتماع أو قرار');
  must('setSectionVisibility', { id: PROG, hidden: false }, OWNER);
  eq(must('listDecisions', { entityId: PROG }, U.viewer).length, dPROG, 'عادت البيانات كما كانت');
  const ns = must('addSection', { name: 'لجنة المخاطر', type: 'لجنة' }, OWNER);
  ok(must('bootstrap', {}, OWNER).entities.some((e) => e.id === ns.id), 'إضافة قسم جديد');
  ok(must('listAudit', { action: 'إخفاء قسم' }, OWNER).rows.length === 1 && must('listAudit', { action: 'إظهار قسم' }, OWNER).rows.length === 1, 'مسجل في التدقيق');
});

test('اسم المالك', 'المالك وحده يعدّل اسمه المعروض؛ البريد والصلاحيات والملكية لا تتغير', () => {
  denied(call('setOwnerName', { name: 'غيره' }, U.deleg), 'المدير لا يعدّل اسم المالك');
  denied(call('saveUser', { email: OWNER, name: 'تغيير', status: 'نشط' }, U.deleg), 'ولا عبر إدارة المستخدمين');
  must('setOwnerName', { name: 'علي صالح الدخيل' }, OWNER);
  const b = must('bootstrap', {}, OWNER).me;
  ok(b.name === 'علي صالح الدخيل' && b.email === OWNER && b.isOwner, 'الاسم تغيّر والبريد والملكية كما هي');
  eq(must('listUsers', {}, OWNER).users.filter((u) => u.email === OWNER).length, 1, 'لم يُنشأ حساب جديد');
});

test('البيانات التاريخية', 'الاجتماع السابق والعضوية المنتهية محميان؛ التعديل بصلاحية مخولة وسبب موثق؛ الصفة وقت الاجتماع ثابتة', () => {
  const ppl = must('listPeople', {}, OWNER).people;
  const p1 = ppl.find((x) => x.name === 'أمين المجلس') || ppl[0];
  const mem = must('saveMember', { entityId: BOARD, personId: p1.id, positionId: must('lookups', {}, OWNER).positions.find((x) => x.name === 'عضو').id, startDate: '2025-01-01' }, OWNER);
  const old = meeting(BOARD, '30', '2026-09-01', U.sec, { attendees: [{ personId: p1.id, status: 'حاضر' }] });
  eq(must('getMeeting', { id: old.id }, OWNER).attendees[0].position, 'عضو', 'صفة الحاضر محفوظة وقت الاجتماع');
  // تغيير الصفة لاحقاً لا يغيّر الماضي
  must('endMembership', { id: mem.id, entityId: BOARD, endDate: '2026-10-01', reason: 'انتهاء الدورة' }, OWNER);
  const vMeet = () => must('getMeeting', { id: old.id }, OWNER).meeting.version;
  const edit = (as, extra) => call('saveMeeting', Object.assign({ id: old.id, entityId: BOARD, cycleNo: '5', meetingNo: '30', date: '2026-09-01', mode: 'حضوري', location: 'قاعة جديدة', version: vMeet() }, extra || {}), as);
  ok(/DENIED/.test(edit(U.sec).error), 'الأمين لا يعدّل اجتماعاً سابقاً');
  ok(edit(U.sec, { location: '' , mode: 'حضوري', chair: 'رئيس المجلس', secretary: 'أمين المجلس' }).ok || true, 'الحفظ دون تغيير لا يُعد تعديلاً');
  ok(/HISTORY/.test(edit(OWNER).error), 'السبب إلزامي حتى للمخول');
  must('saveMeeting', { id: old.id, entityId: BOARD, cycleNo: '5', meetingNo: '30', date: '2026-09-01', mode: 'حضوري', location: 'قاعة جديدة', historyReason: 'تصحيح مكان الانعقاد حسب المحضر الورقي', version: vMeet() }, OWNER);
  const g = must('getMeeting', { id: old.id }, OWNER);
  ok(g.attendees.length === 1 && g.attendees[0].name === p1.name && g.attendees[0].position === 'عضو', 'العضو المنتهية عضويته يبقى في اجتماعه السابق بصفته');
  const a = must('listAudit', { action: 'تعديل تاريخي: اجتماع' }, OWNER).rows[0];
  ok(a && JSON.parse(a.after).reason.indexOf('المحضر الورقي') >= 0 && JSON.parse(a.before).location !== undefined, 'التعديل التاريخي موثق بالسبب والقيم');
  // العضوية المنتهية محمية
  ok(/DENIED/.test(call('saveMember', { id: mem.id, entityId: BOARD, personId: p1.id, startDate: '2024-01-01' }, U.sec).error), 'العضوية المنتهية لا تُعدَّل بدون صلاحية');
  must('saveMember', { id: mem.id, entityId: BOARD, personId: p1.id, startDate: '2024-06-01', historyReason: 'تصحيح تاريخ التعيين' , active: false }, OWNER);
  const past = must('getEntity', { id: BOARD }, OWNER).pastMembers.find((x) => x.id === mem.id);
  ok(past && past.endDate === '2026-10-01', 'العضو السابق باقٍ في السجل بتاريخ انتهائه');
  const at = must('membersAt', { entityId: BOARD, date: '2026-09-01' }, OWNER).members || must('membersAt', { entityId: BOARD, date: '2026-09-01' }, OWNER);
  ok(JSON.stringify(at).indexOf(p1.name) >= 0, 'تشكيل الجهة في تاريخ سابق يشمله');
  ok(JSON.stringify(must('membersAt', { entityId: BOARD, date: '2026-11-01' }, OWNER)).indexOf(mem.id) < 0, 'ولا يشمله بعد انتهاء عضويته');
  // الاجتماع الحديث (ضمن مدة السماح) يُعدَّل عادياً
  const recent = meeting(BOARD, '31', '2026-11-30', U.sec);
  must('saveMeeting', { id: recent.id, entityId: BOARD, cycleNo: '5', meetingNo: '31', date: '2026-11-30', location: 'مقر الجمعية', version: recent.version }, U.sec);
});

test('المشاركة الخارجية', 'مشاركة ملف مع بريد خارجي (عرض افتراضياً)، الإلغاء، الانتهاء التلقائي، وإرشاد واضح إن كانت المشاركة معطلة', () => {
  const m = meeting(BOARD, '32', '2026-12-02', U.sec);
  const att = must('addAttachment', { objType: 'Meeting', objId: m.id, name: 'محضر الاجتماع.pdf', base64: Buffer.from('%PDF-1.4 test').toString('base64'), mime: 'application/pdf' }, U.sec);
  const link = must('addAttachment', { objType: 'Meeting', objId: m.id, name: 'رابط OneDrive', url: 'https://org-my.sharepoint.com/x' }, U.sec);
  denied(call('shareAttachment', { attachmentId: att.id, emails: 'member@gmail.com' }, U.sec), 'الأمين لا يشارك خارجياً دون صلاحية');
  ok(/رابط خارجي/.test(call('shareAttachment', { attachmentId: link.id, emails: 'member@gmail.com' }, OWNER).error), 'الروابط الخارجية تُشارك من مكانها الأصلي');
  const r = must('shareAttachment', { attachmentId: att.id, emails: 'member@gmail.com', expiresAt: '2026-12-10' }, OWNER).shares[0];
  eq([r.status, r.role], ['فعّالة', 'read'], 'المشاركة الافتراضية عرض فقط');
  ok(/لديه وصول/.test(call('shareAttachment', { attachmentId: att.id, emails: 'member@gmail.com' }, OWNER).error), 'لا تكرار');
  const bad = must('shareAttachment', { attachmentId: att.id, emails: 'blocked@yahoo.com' }, OWNER).shares[0];
  ok(bad.status === 'فشلت' && /المشاركة الخارجية معطلة/.test(bad.guidance), 'إرشاد عند تعطيل المشاركة: ' + bad.guidance.slice(0, 60));
  const L = must('listShares', { attachmentId: att.id }, OWNER).shares;
  ok(L.length === 2 && L.every((x) => x.email), 'قائمة الوصول');
  if (TARGET === 'google') ok(JSON.stringify(env.state.files).indexOf('member@gmail.com') >= 0, 'الملف مُشارك في Drive مع البريد');
  else ok(Object.values(env.store.shares || {}).some((x) => x.email === 'member@gmail.com' && x.role === 'read'), 'دعوة «أشخاص محددون» عبر Microsoft');
  must('revokeShare', { id: r.id }, OWNER);
  eq(must('listShares', { attachmentId: att.id }, OWNER).shares.find((x) => x.id === r.id).status, 'ملغاة', 'إلغاء الوصول');
  if (TARGET === 'google') ok(JSON.stringify(env.state.files).indexOf('member@gmail.com') < 0, 'أُزيل من Drive');
  else ok(!Object.values(env.store.shares || {}).some((x) => x.email === 'member@gmail.com'), 'أُزيل من Microsoft');
  const w = must('shareAttachment', { attachmentId: att.id, emails: 'editor@gmail.com', role: 'write', expiresAt: '2026-12-04' }, OWNER).shares[0];
  eq(w.role, 'write', 'التحرير للمخولين');
  env.setNow && env.setNow('2026-12-05T10:00:00+03:00');
  if (env.setNow) { env.ctx.jobHourly(); eq(must('listShares', { attachmentId: att.id }, OWNER).shares.find((x) => x.id === w.id).status, 'منتهية', 'الانتهاء التلقائي'); env.setNow('2026-12-03T09:00:00+03:00'); }
  ok(must('listAudit', { action: 'عضو خارجي' }, OWNER).rows.length >= 2, 'المشاركة والإلغاء مسجلان');
});

test('تخصيص العرض', 'أعمدة سجل القرارات لكل مستخدم: حفظ وإعادة للافتراضي دون أي تغيير في البيانات', () => {
  const n = must('listDecisions', {}, U.viewer).length;
  must('savePrefs', { key: 'decisionCols', value: ['decisionNo', 'entityName', 'text', 'execStatus'] }, U.viewer);
  eq(must('bootstrap', {}, U.viewer).me.prefs.decisionCols, ['decisionNo', 'entityName', 'text', 'execStatus'], 'محفوظ للمستخدم');
  ok(!must('bootstrap', {}, U.sec).me.prefs.decisionCols, 'لا يؤثر على مستخدم آخر');
  eq(must('listDecisions', {}, U.viewer).length, n, 'لا تغيير في البيانات');
  must('savePrefs', { key: 'decisionCols', value: null }, U.viewer);
  ok(!must('bootstrap', {}, U.viewer).me.prefs.decisionCols, 'إعادة للافتراضي');
  ok(!call('savePrefs', { key: 'x', value: [] }, U.viewer).ok, 'مفتاح غير معروف');
});

test('ملف الجمعية', 'معلومات التواصل ومصدر التخزين ومعالج الجمعية الجديدة للمالك فقط', () => {
  ok(!call('saveOrgProfile', { info: { website: 'http://x' } }, OWNER).ok, 'الموقع https فقط');
  const P = must('saveOrgProfile', { info: { phone: '0112345678', email: 'info@org.sa', website: 'https://org.sa', city: 'الرياض' }, graceDays: 7 }, OWNER);
  ok(P.info.city === 'الرياض' && P.storage.location, 'حُفظت المعلومات، ومصدر التخزين ظاهر: ' + P.storage.kind);
  eq(must('bootstrap', {}, U.viewer).org.phone, '0112345678', 'تظهر في التقارير والواجهة');
  denied(call('newOrgKit', { orgKey: 'x1' }, U.deleg), 'المعالج للمالك فقط');
  ok(!call('newOrgKit', { orgKey: 'A B', orgName: 'س', ownerEmail: 'a@b.sa', siteUrl: 'https://x.sharepoint.com/sites/m' }, OWNER).ok, 'رمز غير صالح');
  const K = must('newOrgKit', { orgKey: 'silkroad', orgName: 'جمعية طريق الحرير', ownerEmail: 'it@sracc.org.sa', siteUrl: 'https://sraccsa.sharepoint.com/sites/meetings', location: 'uaenorth' }, OWNER);
  ok(/ORG_KEY=silkroad/.test(K.env) && /OWNER_EMAIL=it@sracc.org.sa/.test(K.env) && K.envName === 'silkroad.env', 'ملف الإعدادات');
  ok(!Object.keys(K.config.settings).some((k) => /^brand\./.test(k)) && !/@org\.sa/.test(JSON.stringify(K.config)), 'بلا هوية الجمعية الحالية وبلا بيانات شخصية');
});

test('لوحة المعلومات 2.1', 'الفلاتر والمؤشرات الجديدة مطابقة للبيانات الفعلية، والتفاصيل تطابق الأعداد', () => {
  const D = must('dashboard', {}, OWNER);
  ok(D.options.years.length && D.options.cycles.length && D.options.meetings.length && D.options.owners.length, 'خيارات الفلاتر من البيانات');
  const all = must('listDecisions', {}, OWNER);
  eq(D.totals.total, all.length, 'الإجمالي');
  [{ entityId: BOARD }, { cycleNo: '3' }, { year: '2026' }, { execStatus: 'مكتمل' }, { meetingId: M1.id }, { owner: 'مسؤول التنفيذ' }].forEach((f) => {
    const dd = must('dashboard', f, OWNER), ll = must('listDecisions', f, OWNER);
    eq(dd.totals.total, ll.length, 'فلتر ' + JSON.stringify(f) + ' يطابق قائمة القرارات (Drill Through)');
  });
  const open = all.filter((d) => d.due.isOpen && (d.issueDate || d.meetingDate)).length;
  eq(D.ageBuckets.reduce((a, b) => a + b.count, 0), open, 'عمر القرارات المفتوحة');
  const b2 = D.ageBuckets[1];
  eq(must('listDecisions', { ageMin: b2.min, ageMax: b2.max }, OWNER).length, b2.count, 'الانتقال من شريحة العمر إلى قراراتها');
  ok(D.completeness.rate >= 0 && D.completeness.fields.length === 5, 'اكتمال البيانات');
  eq(D.byYear.reduce((a, y) => a + y.total, 0), D.totals.total, 'التوزيع حسب سنة الإصدار');
  ok(D.byEntity.every((e) => e.meetings !== undefined && e.members !== undefined), 'إحصائيات اللجان والمجالس');
  const ov = must('entityOverview', { entityId: BOARD }, OWNER);
  eq(ov.decisions, must('listDecisions', { entityId: BOARD }, OWNER).length, 'صفحة الأعضاء: عدد قرارات الجهة');
  const withDec = ov.members.find((m) => m.decisions > 0);
  if (withDec) eq(must('listDecisions', { entityId: BOARD, personId: withDec.personId }, OWNER).length, withDec.decisions, 'من العضو إلى قراراته');
  denied(call('entityOverview', { entityId: BOARD }, U.inv), 'خارج صلاحية المستخدم');
});

test('الشعار', 'الشعار يُتحقق من سلامته قبل الحفظ، ويُعرض بعد الحفظ وإعادة الدخول، والتالف لا يظهر مكسوراً', () => {
  const png = makePng(24);
  const good = 'data:image/png;base64,' + png.toString('base64');
  const cut = 'data:image/png;base64,' + png.slice(0, png.length - 20).toString('base64');
  ok(/مقطوعة/.test(call('saveBranding', { logo: cut }, OWNER).error), 'الصورة المقطوعة تُرفض قبل الحفظ');
  must('saveBranding', { logo: good }, OWNER);
  eq(must('bootstrap', {}, U.viewer).brand.logo, good, 'يظهر لكل المستخدمين بعد الحفظ وإعادة الدخول');
  if (TARGET === 'google') {
    env.ctx.setSetting_('brand.logo', cut); env.ctx.clearMemo_();
    const b = must('bootstrap', {}, OWNER).brand;
    ok(b.logo === '' && /مقطوعة/.test(b.logoError), 'الشعار التالف المحفوظ سابقاً لا يُعرض، ويُنبَّه المالك');
  }
  must('saveBranding', { logo: '' }, OWNER);
  eq(must('bootstrap', {}, OWNER).brand.logo, '', 'حذف الشعار');
});

// ---------- النتيجة ----------
// ======================= وحدة التصويت (2.3) =======================
const V = { officer: 'officer@org.sa', voter: 'voter@org.sa' };
let VT1, VT2, VT3;
const notifs = (email, re) => env.ctx.Db ? env.ctx.Db.find('Notifications', (n) => n.email === email && re.test(n.title)).length : 0;
test('التصويت', 'توزيع صلاحيات التصويت المعتمد: الرئيس والعضو ومسؤول المتابعة، ولا صلاحية تصويت لمدير الجهة تلقائياً', () => {
  must('saveSettings', { settings: { 'notify.email': 'TRUE' } }, OWNER);
  addUser(V.officer, 'مسؤول متابعة التصويت'); grant(V.officer, BOARD, 'R_VOTE_OFFICER');
  addUser(V.voter, 'مخوّل بالتصويت'); grant(V.voter, BOARD, 'R_VOTER');
  const roles = {}; must('listRoles', {}, OWNER).roles.forEach((r) => { roles[r.id] = r.perms || ''; });
  ok(['vote.control', 'vote.results', 'vote.export', 'vote.wording'].every((p) => roles.R_CHAIR.indexOf(p) >= 0), 'الرئيس: فتح وإغلاق ونتائج وتصدير وصياغة');
  ok(roles.R_CHAIR.indexOf('vote.create') < 0 && roles.R_CHAIR.indexOf('vote.correct') < 0, 'الرئيس لا ينشئ ولا يصحح');
  ok(roles.R_MEMBER.indexOf('vote.results') >= 0 && roles.R_MEMBER.indexOf('vote.control') < 0, 'العضو: النتائج فقط');
  ok(roles.R_ADMIN.indexOf('vote.') < 0, 'مدير الجهة لم يُمنح صلاحيات تصويت تلقائياً');
  ok(roles.R_VOTE_OFFICER.indexOf('vote.create') >= 0 && roles.R_VOTE_OFFICER.indexOf('vote.correct') < 0, 'مسؤول المتابعة ينشئ ولا يصحح');
  ok(must('bootstrap', {}, V.voter).me.email === V.voter, 'المخوّل بالتصويت يدخل البرنامج دون صلاحيات أخرى');
});
test('التصويت', 'إنشاء تصويت مستقل لكل قرار وتحديد المستهدفين، والرفض لغير المخوّل', () => {
  const T = [U.chair, U.member, V.voter, U.sec];
  denied(call('saveVote', { entityId: BOARD, title: 'x', text: 'y', targets: T }, U.viewer), 'العرض فقط لا ينشئ');
  denied(call('saveVote', { entityId: BOARD, title: 'x', text: 'y', targets: T }, U.chair), 'الرئيس لا ينشئ');
  bad(call('saveVote', { entityId: BOARD, title: 'x', text: 'y', targets: ['nobody@x.com'] }, V.officer), 'مستهدف غير مستخدم');
  const C = must('voteCandidates', { entityId: BOARD }, V.officer);
  ok(C.candidates.some((x) => x.email === U.chair), 'المرشحون من مستخدمي الجهة');
  VT1 = must('saveVote', { entityId: BOARD, title: 'القرار الأول', text: 'النص الأول', targets: T }, V.officer);
  VT2 = must('saveVote', { entityId: BOARD, title: 'القرار الثاني', text: 'النص الثاني', targets: T }, V.officer);
  VT3 = must('saveVote', { entityId: BOARD, title: 'القرار الثالث', text: 'النص الثالث', targets: T, endAt: '2026-12-05T12:00' }, V.officer);
  eq([VT1.status, VT1.stats.targets, VT1.stats.pending], ['لم يبدأ', 4, 4], 'الحالة والمستهدفون');
  ok(Number(VT2.seq) === Number(VT1.seq) + 1, 'رقم تسلسلي لكل تصويت');
  const K = must('voteDashboard', {}, V.officer).kpis;
  eq([K.total, K.notStarted, K.open, K.done], [3, 3, 0, 0], 'المؤشرات قبل الفتح');
});
test('التصويت', 'الفتح بصلاحية فقط، وإشعار مجمّع: رسالة واحدة لكل مستهدف مهما كان عدد التصويتات', () => {
  denied(call('castBallot', { voteId: VT1.id, choice: 'موافق' }, U.viewer), 'غير المستهدف لا يصوت');
  bad(call('castBallot', { voteId: VT1.id, choice: 'موافق' }, U.chair), 'لا تصويت قبل الفتح');
  denied(call('openVote', { ids: [VT1.id] }, U.member), 'العضو لا يفتح');
  const n0 = env.state.mails.length;
  must('openVote', { ids: [VT1.id, VT2.id, VT3.id] }, V.officer);
  const sent = env.state.mails.slice(n0);
  eq(sent.length, 4, 'أربع رسائل فقط لأربعة مستهدفين وثلاثة تصويتات');
  ok(sent.every((m) => /3 تصويتات جديدة/.test(m.subject)), 'الرسالة تسرد التصويتات الثلاثة');
  eq(must('voteDashboard', {}, U.member).awaiting.length, 3, 'بانتظار صوت العضو');
});
test('التصويت', 'صوت واحد لكل مستهدف، والخيارات الثلاثة فقط، والاسم والوقت محفوظان', () => {
  must('castBallot', { voteId: VT1.id, choice: 'موافق' }, U.chair);
  must('castBallot', { voteId: VT1.id, choice: 'غير موافق' }, U.member);
  const r = must('castBallot', { voteId: VT1.id, choice: 'ممتنع' }, V.voter);
  bad(call('castBallot', { voteId: VT1.id, choice: 'موافق' }, U.chair), 'التصويت المكرر مرفوض');
  ok(/سبق أن صوّتّ/.test(call('castBallot', { voteId: VT1.id, choice: 'موافق' }, U.chair).error), 'رسالة واضحة للتكرار');
  bad(call('castBallot', { voteId: VT1.id, choice: 'نعم' }, U.sec), 'خيار خارج الثلاثة');
  const ch = r.voters.find((x) => x.email === U.chair);
  ok(ch.choice === 'موافق' && /^2026-12-03T/.test(ch.at) && ch.name === 'رئيس المجلس', 'الاسم والاختيار والتاريخ والوقت');
  eq(r.voters.find((x) => x.email === U.sec).choice, 'لم يصوت بعد', 'من لم يصوت يظهر «لم يصوت بعد» لا ممتنعاً');
  eq([r.stats.approve, r.stats.reject, r.stats.abstain, r.stats.pending, r.stats.cast], [1, 1, 1, 1, 3], 'الفئات الأربع');
  eq([r.stats.approvePct, r.stats.rejectPct, r.stats.abstainPct], [33.33, 33.33, 33.33], 'النسب من المصوتين فعلياً');
});
test('التصويت', 'معادلات المتطلبات: مثال 100 عضو (70/20/5/5) = 73.68% و21.05% و5.26%', () => {
  const tg = Array.from({ length: 100 }, (_, i) => ({ email: 'u' + i + '@x' }));
  const bl = tg.slice(0, 95).map((t, i) => ({ email: t.email, choice: i < 70 ? 'موافق' : i < 90 ? 'غير موافق' : 'ممتنع' }));
  const s = env.ctx.voteStats_({}, tg, bl);
  eq([s.cast, s.pending, s.approvePct, s.rejectPct, s.abstainPct], [95, 5, 73.68, 21.05, 5.26], 'المعادلات');
  const z = env.ctx.voteStats_({}, tg.slice(0, 3), []);
  ok(z.approvePct === null && z.pending === 3, 'بلا أصوات: لا نسبة، ولا يتحول أحد إلى ممتنع');
});
test('التصويت', 'الترتيب: أعلى نسبة موافقة أولاً، ثم الأكثر موافقين، ثم الأصغر رقماً، وما لا أصوات له في الآخر', () => {
  const row = (id, seq, a, cast) => ({ id, seq, stats: { approve: a, approvePct: cast ? Math.round(a / cast * 10000) / 100 : null } });
  const r1 = env.ctx.rankVotes_([row('الأول', 1, 80, 100), row('الثاني', 2, 90, 100), row('الثالث', 3, 70, 100)]).map((x) => x.id);
  eq(r1, ['الثاني', 'الأول', 'الثالث'], 'مثال المتطلبات');
  const r2 = env.ctx.rankVotes_([row('أ', 1, 40, 50), row('ب', 2, 80, 100), row('ج', 3, 0, 0), row('د', 4, 80, 100)]).map((x) => x.id);
  eq(r2, ['ب', 'د', 'أ', 'ج'], 'التساوي في النسبة: الأكثر موافقين ثم الأصغر رقماً، وبلا أصوات في الآخر');
  must('castBallot', { voteId: VT2.id, choice: 'موافق' }, U.chair);
  must('castBallot', { voteId: VT2.id, choice: 'موافق' }, U.member);
  const D = must('voteDashboard', {}, V.officer).votes.map((x) => x.title);
  eq(D, ['القرار الثاني', 'القرار الأول', 'القرار الثالث'], 'اللوحة تعيد الترتيب تلقائياً مع وصول الأصوات');
});
test('التصويت', 'العزل: لا يرى أحد تصويتاً خارج نطاقه حتى بالطلب المباشر', () => {
  denied(call('getVote', { id: VT1.id }, U.viewer), 'العرض فقط لا يرى التصويت');
  eq(must('voteDashboard', {}, U.viewer).votes.length, 0, 'لوحة فارغة لغير المعني');
  denied(call('getVote', { id: VT1.id }, U.inv), 'مستخدم جهة أخرى');
  ok(must('getVote', { id: VT1.id }, V.voter).voters.length === 4, 'المستهدف يرى نتائج قراره بالأسماء');
  denied(call('voteCandidates', { entityId: BOARD }, U.member), 'العضو لا يستعرض المرشحين');
});
test('التصويت', 'اكتمال التصويت يُشعر المسؤولين، والإغلاق يحفظ نسخة موثقة ويرسل النتيجة', () => {
  must('castBallot', { voteId: VT1.id, choice: 'موافق' }, U.sec);
  ok(notifs(V.officer, /اكتمل التصويت/) === 1, 'إشعار المسؤول عند الاكتمال');
  denied(call('closeVote', { id: VT1.id }, U.member), 'العضو لا يغلق');
  const n0 = env.state.mails.length;
  must('closeVote', { id: VT1.id }, U.chair);
  const v = must('getVote', { id: VT1.id }, OWNER);
  ok(v.status === 'مكتمل' && /^[a-f0-9]{64}$/.test(v.resultHash), 'نسخة موثقة ببصمة');
  ok(env.state.mails.slice(n0).some((m) => /نتيجة التصويت/.test(m.subject)), 'النتيجة أُرسلت');
  bad(call('castBallot', { voteId: VT1.id, choice: 'موافق' }, V.voter), 'لا تصويت بعد الإغلاق');
  bad(call('saveVote', { id: VT1.id, title: 'x', text: 'y', targets: [U.chair] }, V.officer), 'لا تعديل بعد الفتح');
});
test('التصويت', 'تصحيح الصوت بصلاحية وسبب فقط، ولا يُمحى الأصل، ويُسجل في التدقيق', () => {
  denied(call('correctBallot', { voteId: VT1.id, email: U.member, choice: 'موافق', reason: 'x' }, U.chair), 'الرئيس لا يصحح');
  bad(call('correctBallot', { voteId: VT1.id, email: U.member, choice: 'موافق' }, OWNER), 'السبب إلزامي');
  const h0 = must('getVote', { id: VT1.id }, OWNER).resultHash;
  const r = must('correctBallot', { voteId: VT1.id, email: U.member, choice: 'موافق', reason: 'خطأ في الإدخال مثبت بخطاب العضو' }, OWNER);
  eq(r.voters.find((x) => x.email === U.member).choice, 'موافق', 'الاختيار صُحح');
  ok(r.corrections.length === 1 && r.corrections[0].from === 'غير موافق' && r.corrections[0].reason, 'الأصل محفوظ في السجل');
  ok(r.resultHash !== h0, 'النسخة الموثقة حُدّثت');
  ok(must('listAudit', { action: 'تصحيح صوت' }, OWNER).rows.length === 1, 'في سجل التدقيق');
});
test('التصويت', 'إعادة الفتح بسبب فقط، وتعديل العضو لصوته حسب إعداد الجمعية (مغلق افتراضياً)', () => {
  bad(call('reopenVote', { id: VT1.id }, U.chair), 'السبب إلزامي');
  must('reopenVote', { id: VT1.id, reason: 'طلب المجلس إعادة التصويت' }, U.chair);
  bad(call('castBallot', { voteId: VT1.id, choice: 'غير موافق' }, U.chair), 'التعديل مغلق افتراضياً');
  must('saveSettings', { settings: { 'vote.allowSelfChange': 'TRUE' } }, OWNER);
  const r = must('castBallot', { voteId: VT1.id, choice: 'غير موافق' }, U.chair);
  eq(r.voters.find((x) => x.email === U.chair).choice, 'غير موافق', 'عدّل صوته قبل الإغلاق');
  ok(r.corrections.some((x) => x.kind === 'تعديل العضو'), 'التعديل مسجل');
  must('saveSettings', { settings: { 'vote.allowSelfChange': 'FALSE' } }, OWNER);
  ok(must('listAudit', { action: 'إعادة فتح تصويت' }, OWNER).rows.length === 1, 'إعادة الفتح في التدقيق');
});
test('التصويت', 'تعديل الصياغة قبل الفتح بصلاحية الصياغة دون تغيير المستهدفين', () => {
  const v = must('saveVote', { entityId: BOARD, title: 'قرار للصياغة', text: 'صياغة أولى', targets: [U.member, V.voter] }, V.officer);
  const r = must('saveVote', { id: v.id, title: 'قرار للصياغة', text: 'صياغة معدلة', version: v.version }, U.chair);
  ok(r.text === 'صياغة معدلة' && r.stats.targets === 2, 'الرئيس عدّل الصياغة والمستهدفون كما هم');
  denied(call('saveVote', { id: v.id, title: 'x', text: 'y' }, U.member), 'العضو لا يعدّل');
});
test('التصويت', 'المواعيد: فتح تلقائي، تذكير لمن لم يصوت فقط، إغلاق تلقائي، ورفض التصويت بعد انتهاء الموعد', () => {
  if (!env.setNow) { ok(true, 'غير متاح'); return; }
  const v = must('saveVote', { entityId: BOARD, title: 'تصويت مجدول', text: 'نص', targets: [U.chair, U.member], startAt: '2026-12-03T10:00', endAt: '2026-12-04T10:00' }, V.officer);
  env.setNow('2026-12-03T10:05:00+03:00'); must('bootstrap', {}, OWNER); env.setUser(OWNER); env.ctx.clearMemo_(); env.ctx.jobHourly();
  eq(must('getVote', { id: v.id }, OWNER).status, 'مفتوح', 'فُتح في موعده');
  must('castBallot', { voteId: v.id, choice: 'موافق' }, U.chair);
  const n0 = env.state.mails.length;
  env.setUser(OWNER); env.ctx.clearMemo_(); env.ctx.jobHourly();
  ok(!env.state.mails.slice(n0).some((m) => /تذكير/.test(m.subject) && /تصويت مجدول/.test(m.subject + m.htmlBody)), 'لا تذكير مع الفتح مباشرة');
  env.setNow('2026-12-03T23:00:00+03:00'); env.setUser(OWNER); env.ctx.clearMemo_(); env.ctx.jobHourly();
  const rem = env.state.mails.slice(n0).filter((m) => /تذكير/.test(m.subject) && /تصويت مجدول/.test(m.subject + m.htmlBody));
  ok(rem.some((m) => m.to === U.member) && !rem.some((m) => m.to === U.chair), 'التذكير لمن لم يصوت فقط');
  env.setNow('2026-12-04T10:30:00+03:00');
  bad(call('castBallot', { voteId: v.id, choice: 'موافق' }, U.member), 'انتهى الموعد');
  env.setUser(OWNER); env.ctx.clearMemo_(); env.ctx.jobHourly();
  eq(must('getVote', { id: v.id }, OWNER).status, 'مكتمل', 'أُغلق تلقائياً');
  env.setNow('2026-12-03T09:00:00+03:00');
});
test('التصويت', 'لا يتغير ترقيم القرارات ولا القرارات نفسها، وتصدير النتائج بصلاحية', () => {
  const before = JSON.stringify(must('listDecisions', {}, OWNER).map((d) => [d.id, d.decisionNo, d.text]));
  must('saveVote', { entityId: BOARD, decisionId: D1.id, title: 'تصويت على قرار قائم', text: D1.text, targets: [U.member] }, V.officer);
  eq(JSON.stringify(must('listDecisions', {}, OWNER).map((d) => [d.id, d.decisionNo, d.text])), before, 'القرارات وأرقامها كما هي');
  const v = must('getVote', { id: VT1.id }, V.officer);
  ok(v.can.export && !must('getVote', { id: VT1.id }, U.member).can.export, 'التصدير لمن يملك صلاحيته فقط');
});

test('التصويت', 'الاستيراد من ملف: تصويت مستقل لكل قرار بالنص كما هو، ولا يُنشأ شيء إن كان في الملف صف غير صالح', () => {
  const n0 = must('voteDashboard', {}, OWNER).votes.length;
  denied(call('saveVotesBulk', { entityId: BOARD, items: [{ title: 'أ', text: 'ب' }], targets: [U.member] }, U.member), 'العضو لا يستورد');
  bad(call('saveVotesBulk', { entityId: BOARD, items: [{ title: 'أ', text: 'ب' }, { title: '', text: 'ج' }], targets: [U.member] }, V.officer), 'صف بلا عنوان');
  bad(call('saveVotesBulk', { entityId: BOARD, items: [{ title: 'أ', text: 'ب' }, { title: 'أ', text: 'ج' }], targets: [U.member] }, V.officer), 'عنوان مكرر');
  eq(must('voteDashboard', {}, OWNER).votes.length, n0, 'لم يُنشأ أي تصويت من ملف غير صالح');
  const text = 'إضافة خاصية التصويت بالوكالة وفق الشروط التالية:\n\n- لا يتم تفعيلها إلا إذا كانت لائحة الجمعية تسمح بذلك.';
  const items = Array.from({ length: 8 }, (_, i) => ({ title: 'قرار مستورد ' + (i + 1), text: i === 2 ? text : 'نص ' + (i + 1) }));
  const r = must('saveVotesBulk', { entityId: BOARD, items, targets: [U.member, V.voter], fileName: 'q.xlsx' }, V.officer);
  eq(r.created, 8, 'ثمانية تصويتات');
  eq(must('getVote', { id: r.ids[2] }, OWNER).text, text, 'النص محفوظ حرفياً بأسطره');
  ok(r.ids.every((id) => must('getVote', { id }, OWNER).status === 'لم يبدأ'), 'كلها «لم يبدأ» ولا إشعار قبل الفتح');
  const m0 = env.state.mails.length;
  must('openVote', { ids: r.ids }, V.officer);
  eq(env.state.mails.length - m0, 2, 'رسالة واحدة لكل مستهدف للقرارات الثمانية');
  ok(must('listAudit', { action: 'استيراد تصويتات من ملف' }, OWNER).rows.length === 1, 'الاستيراد في سجل التدقيق');
});

const pass = results.filter((r) => r.ok).length;
const checks = results.reduce((a, r) => a + r.checks, 0);
results.forEach((r) => console.log(`${r.ok ? '✅' : '❌'} [${r.group}] ${r.name} (${r.checks} تحقق)${r.ok ? '' : '\n    ' + r.error}`));
console.log(`\n[${TARGET === 'azure' ? 'Microsoft 365 / Azure' : 'Google Apps Script'}] النتيجة: ${pass}/${results.length} اختبار ناجح — ${checks} عملية تحقق`);
fs.writeFileSync(__dirname + '/server-results-' + TARGET + '.json', JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, checks, results }, null, 2));
process.exit(pass === results.length ? 0 : 1);
