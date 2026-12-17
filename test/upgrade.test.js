/**
 * اختبار ترقية قاعدة بيانات حقيقية من الإصدار 1.3 (كما هي لدى أيامى الآن) إلى الإصدار الجديد:
 * المرحلة الأولى تنشئ البيانات بالكود القديم، والثانية تفتحها بالكود الجديد على المخزن نفسه.
 * التشغيل: node upgrade.test.js <مجلد الإصدار القديم>
 */
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const OLD = process.argv[2] || '/tmp/v13';
const STATE = '/tmp/upgrade-store.json';
const phase = process.env.PHASE;
function makeStoreFrom(MemoryStore) {
  const s = new MemoryStore();
  if (fs.existsSync(STATE)) { const j = JSON.parse(fs.readFileSync(STATE, 'utf8')); Object.keys(j.files).forEach((k) => { s.files[k] = { bytes: Buffer.from(j.files[k].b, 'base64'), etag: j.files[k].e, created: j.files[k].c }; }); s.etagSeq = j.seq; }
  return s;
}
function saveStore(s) { const o = { seq: s.etagSeq, files: {} }; Object.keys(s.files).forEach((k) => { o.files[k] = { b: s.files[k].bytes.toString('base64'), e: s.files[k].etag, c: s.files[k].created }; }); fs.writeFileSync(STATE, JSON.stringify(o)); }
function env(srcDir, domainDir) {
  process.env.DOMAIN_DIR = domainDir;
  const { handle, runSync } = require(path.join(srcDir, 'runtime'));
  const { MemoryStore } = require(path.join(srcDir, 'store-memory'));
  const store = makeStoreFrom(MemoryStore);
  const cfg = { owner: 'owner@org.sa', now: '2026-12-04T10:00:00+03:00', publicUrl: 'https://x/' };
  const call = (a, p, u) => JSON.parse(runSync(handle(cfg, { kind: 'api', action: a, payload: p || {}, user: u || cfg.owner }), store));
  const must = (a, p, u) => { const r = call(a, p, u); if (!r.ok) throw new Error(a + ': ' + r.error); return r.data; };
  return { store, call, must };
}
if (phase === 'old') {
  if (fs.existsSync(STATE)) fs.unlinkSync(STATE);
  const { store, must } = env(path.join(OLD, 'src'), path.join(OLD, 'domain'));
  const B = must('bootstrap'); const E = {}; B.entities.forEach((e) => { E[e.name] = e.id; });
  must('saveUser', { email: 'sec@org.sa', name: 'سارة أمين المجلس', status: 'نشط', globalRole: 'user', department: 'الشؤون الإدارية' });
  must('saveUserRole', { email: 'sec@org.sa', entityId: E['مجلس الإدارة'], roleId: 'R_SECRETARY' });
  must('saveMember', { entityId: E['مجلس الإدارة'], name: 'علي صالح الدخيل', email: 'ali@org.sa', position: 'رئيس المجلس' });
  must('saveMember', { entityId: E['لجنة الاستثمار'], name: 'علي صالح الدخيل', email: 'ali@org.sa', position: 'عضو' });
  must('saveMember', { entityId: E['مجلس الإدارة'], name: 'سارة أمين المجلس', email: 'sec@org.sa', position: 'أمين المجلس' });
  must('saveMember', { entityId: E['لجنة البرامج'], name: 'خالد بن محمد العتيبي', email: '', position: 'عضو' });
  must('saveMember', { entityId: E['لجنة البرامج'], name: 'خالد العتيبي', email: '', position: 'عضو' });
  const m = must('saveMeeting', { entityId: E['مجلس الإدارة'], cycleNo: '5', meetingNo: '1', date: '2026-11-01', mode: 'حضوري', chair: 'علي صالح الدخيل', secretary: 'سارة أمين المجلس' });
  must('saveDecision', { meetingId: m.meeting ? m.meeting.id : m.id, decisionNo: '1', text: 'اعتماد الخطة', itemType: 'قرار', owner: 'سارة', department: 'الشؤون المالية' });
  // مستخدمون بأدوار متنوعة لمقارنة الصلاحيات الفعلية قبل الترقية وبعدها
  const tryMust = (a, p, u) => { try { return must(a, p, u); } catch (e) { return null; } };
  tryMust('saveUser', { email: 'multi@org.sa', name: 'متعدد', status: 'نشط', globalRole: 'user' });
  tryMust('saveUserRole', { email: 'multi@org.sa', entityId: E['لجنة الاستثمار'], roleId: 'R_MEMBER' });
  tryMust('saveUserRole', { email: 'multi@org.sa', entityId: E['لجنة الاستثمار'], roleId: 'R_IMPLEMENTER' });
  tryMust('saveUserRole', { email: 'multi@org.sa', entityId: E['مجلس الإدارة'], roleId: 'R_VIEWER', extraPerms: ['data.export'], deniedPerms: ['report.view'] });
  tryMust('saveUser', { email: 'adm@org.sa', name: 'مدير مفوض', status: 'نشط', globalRole: 'admin', adminEntities: [E['لجنة البرامج']], adminGrantable: ['meeting.view', 'decision.view'] });
  const PU = ['owner@org.sa', 'sec@org.sa', 'multi@org.sa', 'adm@org.sa'];
  const permsOf = (u) => { try { const b = must('bootstrap', {}, u); return { isAdmin: !!b.me.isAdmin, ents: b.entities.map((e) => e.id + ':' + Object.keys(e.can || {}).filter((k) => e.can[k]).sort().join('|')).sort() }; } catch (e) { return { error: String(e.message).slice(0, 60) }; } };
  const P0 = {}; PU.forEach((u) => { P0[u] = permsOf(u); });
  fs.writeFileSync('/tmp/upgrade-perms.json', JSON.stringify(P0));
  const db = JSON.parse(store.loadDb().json);
  fs.writeFileSync('/tmp/upgrade-before.json', JSON.stringify(db));
  saveStore(store);
  console.log('old ok', Object.keys(db.sheets).length, 'sheets');
} else if (phase === 'new') {
  const ROOT = path.join(__dirname, '..');
  const { store, call, must } = env(path.join(ROOT, 'azure', 'src'), path.join(ROOT, 'gas'));
  const before = JSON.parse(fs.readFileSync('/tmp/upgrade-before.json', 'utf8'));
  const backupsBefore = store.list('backups').length;
  const results = []; const check = (n, c, d) => { results.push(!!c); console.log((c ? '✅ ' : '❌ ') + n + (c ? '' : ' — ' + (d || ''))); };
  const B = must('bootstrap', {}, 'sec@org.sa'); // أول طلب بعد التحديث من مستخدم عادي
  // تقرير مقارنة الصلاحيات الفعلية قبل وبعد (يجب أن تتطابق تماماً)
  const P0 = JSON.parse(fs.readFileSync('/tmp/upgrade-perms.json', 'utf8'));
  const permsOf = (u) => { try { const b = must('bootstrap', {}, u); return { isAdmin: !!b.me.isAdmin, ents: b.entities.map((e) => e.id + ':' + Object.keys(e.can || {}).filter((k) => e.can[k] && !['history.edit', 'share.external'].includes(k) && !/^vote\./.test(k)).sort().join('|')).sort() }; } catch (e) { return { error: String(e.message).slice(0, 60) }; } };
  const strip = (x) => x.ents ? { isAdmin: x.isAdmin, ents: x.ents.map((s) => s.replace(/\|?(history\.edit|share\.external)/g, '').replace(/:\|/, ':')) } : x;
  const cmp = Object.keys(P0).map((u) => ({ u, same: JSON.stringify(strip(P0[u])) === JSON.stringify(strip(permsOf(u))) }));
  fs.writeFileSync('/tmp/upgrade-perms-compare.json', JSON.stringify(Object.keys(P0).map((u) => ({ user: u, before: P0[u], after: permsOf(u) })), null, 1));
  check('الصلاحيات الفعلية لكل مستخدم قبل الترقية وبعدها متطابقة (عدا صلاحيات التصويت المعتمدة)', cmp.every((x) => x.same), JSON.stringify(cmp.filter((x) => !x.same)));
  const after = JSON.parse(store.loadDb().json);
  check('نسخة احتياطية أُنشئت قبل الترقية', store.list('backups').length === backupsBefore + 1);
  const bk = store.list('backups').sort((a, b) => b.created.localeCompare(a.created))[0];
  const bkJson = JSON.parse(store.getFile('backups/' + bk.name).toString('utf8'));
  check('النسخة الاحتياطية هي البيانات قبل الترقية تماماً', JSON.stringify(bkJson.sheets.Members) === JSON.stringify(before.sheets.Members) && ((process.env.FROM14 || process.env.FROMV) ? !!bkJson.sheets.Persons : !bkJson.sheets.Persons));
  check('رقم المخطط أصبح 10', after.sheets.Settings.some((r) => r[0] === 'schemaVersion' && r[1] === '10'));
  const radm = after.sheets.Roles.find((r) => r[0] === 'R_ADMIN');
  check('دور مدير الجهة اكتسب صلاحيتي البيانات التاريخية والمشاركة الخارجية', radm && /history\.edit/.test(radm.join(',')) && /share\.external/.test(radm.join(',')));
  check('جدول المشاركات أُنشئ فارغاً', after.sheets.Shares && after.sheets.Shares.length === 1);
  if (process.env.FROMV !== '2.0') check('جداول الإصدار 2.0 أُنشئت فارغة (الإشعارات، مفاتيح API، سجل API)', ['NotifyLog', 'ApiKeys', 'ApiLog'].every((t) => after.sheets[t] && after.sheets[t].length === 1));
  const va = must('verifyAudit', {}, 'owner@org.sa');
  check('سلسلة سجل التدقيق تبدأ من الترقية وسليمة', va.ok && va.chained >= 1 && va.unchainedOld > 0, JSON.stringify(va));
  ['Meetings', 'Decisions', 'Entities', 'UserRoles', 'Attendees', 'Agenda'].forEach((t) => {
    const vi = before.sheets[t][0].indexOf('version');
    const linkCols = ['chairId', 'secretaryId', 'personId'].map((h) => before.sheets[t][0].indexOf(h)).filter((i) => i >= 0);
    // حقول الربط بسجل الأشخاص تُملأ فقط إن كانت فارغة؛ أي قيمة موجودة يجب ألا تتغير
    const strip = (r, src) => JSON.stringify(r.slice(0, before.sheets[t][0].length).map((v, i) => (i === vi || (linkCols.indexOf(i) >= 0 && src && src[i] === '') ? '' : v)));
    const a = before.sheets[t].slice(1).map((r) => strip(r, r));
    const b = after.sheets[t].slice(1).map((r, i) => strip(r, before.sheets[t][i + 1]));
    check('لم يتغير أي سجل في ' + t + ' (' + a.length + ')', JSON.stringify(a) === JSON.stringify(b));
  });
  const hdr = (t) => after.sheets[t][0];
  const rows = (t) => after.sheets[t].slice(1).map((r) => Object.fromEntries(hdr(t).map((h, i) => [h, r[i] === undefined ? '' : String(r[i])])));
  const mem = rows('Members'), per = rows('Persons');
  check('الأعضاء الخمسة ما زالوا بأسمائهم وصفاتهم', mem.length === 5 && mem.every((m, i) => m.name === before.sheets.Members[i + 1][2] && m.position === before.sheets.Members[i + 1][4]));
  check('كل عضو مرتبط بشخص', mem.every((m) => m.personId));
  const ali = mem.filter((m) => m.name === 'علي صالح الدخيل');
  check('علي في لجنتين = شخص واحد (حسب البريد)', ali.length === 2 && ali[0].personId === ali[1].personId);
  const sara = rows('Users').find((u) => u.email === 'sec@org.sa');
  check('المستخدم والعضو نفس الشخص (سارة)', sara.personId && mem.find((m) => m.email === 'sec@org.sa').personId === sara.personId);
  check('عدد الأشخاص بلا تكرار (4 + حساب المالك + مستخدمَي المقارنة)', per.length === 7, per.map((p) => p.name).join('، '));
  check('الصفات الافتراضية + «رئيس المجلس» من البيانات', rows('Positions').some((p) => p.name === 'رئيس المجلس') && rows('Positions').some((p) => p.name === 'أمين الصندوق'));
  check('الأقسام من البيانات فقط', rows('Departments').map((d) => d.name).sort().join('|') === ['الشؤون الإدارية', 'الشؤون المالية'].sort().join('|'));
  const au = store.readAudit().filter((a) => a.action === 'ترقية قاعدة البيانات' || (Array.isArray(a) && a.indexOf('ترقية قاعدة البيانات') >= 0)).pop();
  check('الترقية مسجلة في سجل التدقيق', !!au);
  check('«خالد بن محمد العتيبي» و«خالد العتيبي» لم يُدمجا تلقائياً ويظهران للمراجعة', JSON.stringify(au).indexOf('خالد') >= 0 && per.filter((p) => p.name.indexOf('خالد') === 0).length === 2);
  check('المستخدم يرى بياناته بعد الترقية', B.entities.length === 1 && B.lookups.people.length === 7, JSON.stringify([B.entities.length, B.lookups.people.length]));
  const n2 = store.list('backups').length; must('bootstrap', {}, 'sec@org.sa');
  check('الترقية لا تتكرر', store.list('backups').length === n2);
  const ents = rows('Entities'), board = ents.find((e) => e.name === 'مجلس الإدارة');
  check('حالة كل جهة «نشطة» بعد الترقية', ents.every((e) => e.status === 'نشطة'));
  const pid = (n) => (per.find((p) => p.name === n) || {}).id;
  if (['1.5', '1.6', '2.0'].indexOf(process.env.FROMV) >= 0) check('من 1.5: التشكيل يُدخل يدوياً ولا تفرضه الترقية', !board.chairPersonId && !board.secretaryPersonId);
  else check('الرئيس والأمين استُنتجا من صفات الأعضاء (عضو وحيد بالصفة)', board.chairPersonId === pid('علي صالح الدخيل') && board.secretaryPersonId === pid('سارة أمين المجلس'), JSON.stringify([board.chairPersonId, board.secretaryPersonId]));
  check('لجنة بلا رئيس مسجل تبقى بلا رئيس (لا افتراض)', !ents.find((e) => e.name === 'لجنة البرامج').chairPersonId);
  const mt = rows('Meetings')[0];
  check('رئيس الاجتماع وأمينه رُبطا بسجل الأشخاص والنص الأصلي باقٍ', mt.chairId === pid('علي صالح الدخيل') && mt.secretaryId === pid('سارة أمين المجلس') && mt.chair === 'علي صالح الدخيل', JSON.stringify([mt.chair, mt.chairId, mt.secretaryId]));
  const posOrder = rows('Positions').sort((a, b) => Number(a.sort) - Number(b.sort)).map((x) => x.name).slice(0, 6).join('،');
  check('ترتيب الصفات حسب الحوكمة (الرئيس، النائب، الأمين، أمين الصندوق…)', posOrder.startsWith('الرئيس،نائب الرئيس،أمين المجلس،أمين الصندوق،المدير التنفيذي،عضو مجلس الإدارة'), posOrder);
  const ok = results.filter(Boolean).length;
  console.log(`\n[ترقية قاعدة البيانات من ${process.env.FROMV || (process.env.FROM14 ? '1.4' : '1.3')}] النتيجة: ${ok}/${results.length}`);
  process.exit(ok === results.length ? 0 : 1);
} else {
  execFileSync(process.execPath, [__filename, OLD], { env: Object.assign({}, process.env, { PHASE: 'old' }), stdio: 'inherit' });
  execFileSync(process.execPath, [__filename, OLD], { env: Object.assign({}, process.env, { PHASE: 'new' }), stdio: 'inherit' });
}
