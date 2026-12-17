/** بيانات تجريبية لاختبار الواجهة فقط (لا تُستخدم في النظام الفعلي) */
function seed(env) {
  const O = 'owner@org.sa';
  const m = (a, p, as) => env.must(a, p, as || O);
  m('saveSettings', { settings: { orgName: 'جمعية تجريبية للاختبار' } });
  const B = m('bootstrap', {});
  const E = {}; B.entities.forEach((e) => (E[e.name] = e.id));
  const users = [
    ['secretary@org.sa', 'سارة أمين المجلس', 'الحوكمة', [[E['مجلس الإدارة'], 'R_SECRETARY'], [E['الجمعية العمومية'], 'R_SECRETARY']]],
    ['chair@org.sa', 'د. خالد رئيس المجلس', '', [[E['مجلس الإدارة'], 'R_CHAIR'], [E['الجمعية العمومية'], 'R_CHAIR']]],
    ['invest@org.sa', 'فهد عضو لجنة الاستثمار', 'الاستثمار', [[E['لجنة الاستثمار'], 'R_SECRETARY']]],
    ['viewer@org.sa', 'نورة (عرض فقط)', '', Object.values(E).map((id) => [id, 'R_VIEWER'])],
    ['impl@org.sa', 'عبدالله المدير التنفيذي', 'الإدارة التنفيذية', [[E['مجلس الإدارة'], 'R_IMPLEMENTER'], [E['اللجنة التنفيذية'], 'R_IMPLEMENTER']]],
    ['finance@org.sa', 'ريم المدير المالي', 'الإدارة المالية', [[E['مجلس الإدارة'], 'R_IMPLEMENTER']]]
  ];
  users.forEach(([email, name, dep, roles]) => { m('saveUser', { email, name, department: dep, status: 'نشط' }); roles.forEach(([eid, r]) => m('saveUserRole', { email, entityId: eid, roleId: r })); });
  const BOARD = E['مجلس الإدارة'], INV = E['لجنة الاستثمار'], EXEC = E['اللجنة التنفيذية'];
  const meet = (eid, no, date, extra) => m('saveMeeting', Object.assign({ entityId: eid, cycleNo: '5', meetingNo: no, date, time: '10:00', mode: 'حضوري', location: 'قاعة الاجتماعات الرئيسية', chair: 'د. خالد رئيس المجلس', secretary: 'سارة أمين المجلس',
    attendees: [{ name: 'د. خالد رئيس المجلس', status: 'حاضر' }, { name: 'أ. محمد العتيبي', status: 'حاضر' }, { name: 'أ. هند القحطاني', status: 'معتذر' }, { name: 'م. ياسر الشهري', status: 'حاضر' }] }, extra || {}));
  const dec = (mid, no, text, extra) => { const r = m('saveDecision', Object.assign({ meetingId: mid, decisionNo: no, text, itemType: 'قرار', priority: 'مرتفع', owner: 'عبدالله المدير التنفيذي', ownerEmails: 'impl@org.sa', department: 'الإدارة التنفيذية', allowSimilar: true }, extra || {})); return r.decision; };
  const approve = (id) => m('approveDecision', { id });
  const prog = (id, p) => { const d = m('getDecision', { id }).decision; return m('updateProgress', Object.assign({ id, version: d.version }, p)); };

  const M1 = meet(BOARD, '1', '2026-01-12', { agenda: [{ title: 'اعتماد الخطة الاستراتيجية' }, { title: 'الميزانية التقديرية' }, { title: 'ما يستجد من أعمال' }] });
  const d1 = dec(M1.id, '1', 'اعتماد الخطة الاستراتيجية للجمعية للأعوام 2026-2028 وتكليف الإدارة التنفيذية بإعداد الخطط التشغيلية', { targetDate: '2026-04-30' });
  const d2 = dec(M1.id, '2', 'الموافقة على الميزانية التقديرية لعام 2026 وفق المرفق', { targetDate: '2026-02-15', owner: 'ريم المدير المالي', ownerEmails: 'finance@org.sa', department: 'الإدارة المالية' });
  const d3 = dec(M1.id, '3', 'تشكيل فريق عمل لمراجعة لائحة الموارد البشرية وتحديثها بما يتوافق مع نظام العمل', { targetDate: '2026-06-30', priority: 'متوسط' });
  const d4 = dec(M1.id, '4', 'إطلاق برنامج المنح الدراسية للطلاب المتفوقين بالشراكة مع الجامعات', { targetDate: '2027-03-31', itemType: 'توصية', priority: 'متوسط' });
  [d1, d2, d3, d4].forEach((d) => approve(d.id));
  prog(d1.id, { progress: 60, execStatus: 'قيد التنفيذ', delayReason: 'انتظار مدخلات الإدارات', note: 'اكتمل التحليل الاستراتيجي وصياغة الأهداف، والعمل جارٍ على الخطط التشغيلية', nextAction: 'عرض الخطط التشغيلية على اللجنة التنفيذية' });
  prog(d2.id, { progress: 100, execStatus: 'مكتمل', actualDate: '2026-02-10' });
  prog(d3.id, { progress: 20, execStatus: 'متوقف', delayReason: 'انتظار تعيين مستشار قانوني', note: 'تم تشكيل الفريق وعقد اجتماعين' });
  const M2 = meet(BOARD, '2', '2026-05-18');
  m('addToAgenda', { meetingId: M2.id, decisionIds: [d1.id, d3.id] });
  m('linkMeeting', { decisionId: d1.id, meetingId: M2.id, kind: 'إعادة مناقشة', discussion: 'استعرض المجلس ما أُنجز في الخطة الاستراتيجية', outcome: 'تمديد موعد إنجاز الخطط التشغيلية حتى نهاية يوليو' });
  m('linkMeeting', { decisionId: d3.id, meetingId: M2.id, kind: 'مراجعة ما تم', discussion: 'ناقش المجلس أسباب توقف العمل على اللائحة', outcome: 'التوصية بالتعاقد مع مكتب استشاري' });
  const d5 = dec(M2.id, '1', 'التعاقد مع مكتب استشاري متخصص لاستكمال تحديث لائحة الموارد البشرية', { targetDate: '2026-09-30', relation: { relatedId: d3.id, relType: 'استكمال', note: 'استكمال لقرار تشكيل الفريق' } });
  approve(d5.id);
  prog(d5.id, { progress: 45, execStatus: 'قيد التنفيذ', note: 'تم ترسية العقد وبدء الأعمال' });
  m('saveSubtask', { decisionId: d5.id, title: 'طرح كراسة الشروط', assignee: 'عبدالله المدير التنفيذي', assigneeEmail: 'impl@org.sa', dueDate: '2026-07-01' });
  const M3 = meet(BOARD, '3', '2026-09-21');
  m('linkMeeting', { decisionId: d1.id, meetingId: M3.id, kind: 'متابعة', discussion: 'اطلع المجلس على مسودة الخطط التشغيلية', outcome: 'تكليف الإدارة التنفيذية بالاستكمال ورفعها في الاجتماع القادم' });
  const d6 = dec(M3.id, '1', 'اعتماد سياسة تعارض المصالح المحدثة وتعميمها على أعضاء المجلس والموظفين', { targetDate: '2026-11-15', priority: 'عاجل', followUp: true });
  approve(d6.id);
  const d7 = dec(M3.id, '2', 'دراسة إنشاء وقف استثماري لدعم استدامة برامج الجمعية', { targetDate: '2027-02-28', itemType: 'موضوع للمناقشة' });
  // اجتماعات لجان
  const MI = meet(INV, '1', '2026-03-03', { chair: 'أ. سلمان الدوسري', secretary: 'فهد عضو لجنة الاستثمار' });
  const i1 = dec(MI.id, '1', 'مراجعة أداء المحفظة الاستثمارية للربع الأول ورفع التوصيات للمجلس', { owner: 'فهد عضو لجنة الاستثمار', ownerEmails: 'invest@org.sa', department: 'الاستثمار', targetDate: '2026-04-15' });
  approve(i1.id); prog(i1.id, { progress: 100, execStatus: 'مكتمل', actualDate: '2026-04-10' });
  const i2 = dec(MI.id, '2', 'إعداد سياسة إدارة المخاطر الاستثمارية', { owner: 'فهد عضو لجنة الاستثمار', ownerEmails: 'invest@org.sa', targetDate: '2026-08-31' });
  approve(i2.id); prog(i2.id, { progress: 70, execStatus: 'قيد التنفيذ' });
  const ME = meet(EXEC, '1', '2026-02-20', { chair: 'عبدالله المدير التنفيذي' });
  const e1 = dec(ME.id, '1', 'تحديث دليل الصلاحيات المالية والإدارية', { targetDate: '2026-12-10' });
  approve(e1.id);
  // اجتماع قادم → تقرير تحضيري تلقائي
  const M4 = meet(BOARD, '4', '2026-12-21', { time: '11:00', attendees: [] }, 'secretary@org.sa');
  m('addAttachment', { objType: 'Meeting', objId: M1.id, name: 'محضر الاجتماع الأول.pdf', base64: Buffer.from('%PDF-1.4 test').toString('base64'), mime: 'application/pdf' });
  m('addNote', { objType: 'Decision', objId: d1.id, text: 'يُرجى التنسيق مع لجنة البرامج قبل الاعتماد النهائي', internal: true });
  m('requestChange', { decisionId: d6.id, kind: 'close', actualDate: '2026-11-20', reason: 'تم تعميم السياسة واستلام الإقرارات' }, 'impl@org.sa');
  return { E, M1: M1.id, M2: M2.id, M3: M3.id, M4: M4.id, d1: d1.id, d3: d3.id, d5: d5.id, d6: d6.id, MI: MI.id };
}
module.exports = { seed };
