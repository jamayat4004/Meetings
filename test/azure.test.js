/**
 * اختبارات خاصة بطبقة Microsoft 365:
 *  - التراجع الكامل عند فشل الطلب (لا حفظ جزئي)
 *  - إعادة التنفيذ تلقائياً عند تعارض الحفظ مع مستخدم آخر (eTag) دون ضياع أي تعديل
 *  - سجل التدقيق في ملفات شهرية منفصلة، وقاعدة البيانات لا تتضخم به
 *  - التحقق من رمز دخول Microsoft Entra (التوقيع، المستأجر، الجمهور، النطاق، الصلاحية)
 *  - مخزن Microsoft Graph: الروابط، If-Match، التعامل مع 412، البريد، الهوية المُدارة
 */
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
process.env.DOMAIN_DIR = path.join(__dirname, '..', 'gas');
const { makeEnv } = require('./azure-env');
const { handle, runSync, runAsync } = require('../azure/src/runtime');
const { verify } = require('../azure/src/auth');
const { GraphStore } = require('../azure/src/store-graph');

const results = []; let cur;
async function test(group, name, fn) { cur = { group, name, checks: 0, ok: true, error: '' }; try { await fn(); } catch (e) { cur.ok = false; cur.error = e.message; } results.push(cur); }
function ok(c, m) { cur.checks++; if (!c) throw new Error('فشل التحقق: ' + m); }
function eq(a, b, m) { cur.checks++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`فشل التحقق: ${m} — المتوقع ${JSON.stringify(b)} والفعلي ${JSON.stringify(a)}`); }

(async () => {
  const OWNER = 'owner@org.sa';
  const env = makeEnv({ owner: OWNER, now: '2026-12-03T09:00:00+03:00' });
  const B = env.must('bootstrap', {}, OWNER);
  const BOARD = B.entities.find((e) => e.name === 'مجلس الإدارة').id;

  await test('المعاملات', 'التهيئة الأولى تلقائياً وإنشاء قاعدة البيانات في التخزين', async () => {
    ok(env.store.files['database.json'], 'أُنشئ ملف قاعدة البيانات');
    eq(B.me.isOwner, true, 'المالك من إعدادات النشر');
    eq(B.platform, 'microsoft', 'المنصة');
    eq(B.entities.length, 6, 'الجهات الافتراضية');
  });

  await test('المعاملات', 'الطلب الفاشل لا يحفظ أي تغيير جزئي (تراجع كامل)', async () => {
    const before = env.store.files['database.json'].etag;
    const r = env.call('saveMeeting', { entityId: BOARD, meetingNo: '1', date: '2026-01-10', attendees: [{ name: 'س', status: 'حالة خاطئة' }] }, OWNER);
    ok(!r.ok, 'الطلب فشل بسبب حالة حضور غير صحيحة');
    eq(env.store.files['database.json'].etag, before, 'قاعدة البيانات لم تتغير');
    eq(env.must('listMeetings', {}, OWNER).length, 0, 'لم يُنشأ اجتماع جزئي');
  });

  await test('التزامن', 'تعارض الحفظ مع مستخدم آخر: إعادة التنفيذ على أحدث نسخة دون ضياع أي تعديل', async () => {
    const m = env.must('saveMeeting', { entityId: BOARD, meetingNo: '1', date: '2026-01-10' }, OWNER);
    // محاكاة مستخدم آخر يحفظ بين قراءة هذا الطلب وحفظه
    const origSave = env.store.saveDb.bind(env.store);
    let injected = false;
    env.store.saveDb = (json, etag) => {
      if (!injected) {
        injected = true;
        const other = JSON.parse(env.store.loadDb().json);
        runSync(handle({ owner: OWNER, now: '2026-12-03T09:00:00+03:00' }, { kind: 'api', action: 'saveDecision', payload: { meetingId: m.id, decisionNo: '1', text: 'قرار من المستخدم الآخر' }, user: OWNER }), { __proto__: env.store, saveDb: origSave });
        void other;
      }
      return origSave(json, etag);
    };
    const r = env.must('saveDecision', { meetingId: m.id, decisionNo: '2', text: 'قرار من هذا المستخدم' }, OWNER);
    env.store.saveDb = origSave;
    ok(r.saved, 'الطلب نجح بعد إعادة المحاولة');
    const texts = env.must('listDecisions', { meetingId: m.id }, OWNER).map((d) => d.text).sort();
    eq(texts, ['قرار من المستخدم الآخر', 'قرار من هذا المستخدم'].sort(), 'التعديلان محفوظان معاً');
  });

  await test('التزامن', 'رقم القرار المكرر يُرفض حتى لو أُضيف القرار الآخر لحظة الحفظ', async () => {
    const m = env.must('listMeetings', {}, OWNER)[0];
    const r = env.call('saveDecision', { meetingId: m.id, decisionNo: '1', text: 'محاولة تكرار' }, OWNER);
    ok(!r.ok && /DUPLICATE/.test(r.error), 'مرفوض');
  });

  await test('سجل التدقيق', 'يُحفظ في ملفات شهرية منفصلة ولا يتضخم به ملف قاعدة البيانات', async () => {
    const months = env.store.list('audit');
    ok(months.length === 1 && /^\d{4}-\d{2}\.json$/.test(months[0].name), 'ملف شهري');
    const db = JSON.parse(env.store.loadDb().json);
    eq(db.sheets.Audit.length, 1, 'قاعدة البيانات تحتوي ترويسة السجل فقط');
    const a = env.must('listAudit', {}, OWNER);
    ok(a.total >= 4 && a.rows.some((x) => x.action === 'إضافة قرار'), 'عرض السجل يقرأ الملفات الشهرية');
  });

  // ---------- رمز الدخول ----------
  const TENANT = '11111111-2222-3333-4444-555555555555', CLIENT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'k1' });
  const b64u = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const sign = (claims, key = privateKey, kid = 'k1') => { const h = b64u({ alg: 'RS256', kid }); const p = b64u(claims); const s = crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), key).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); return 'Bearer ' + h + '.' + p + '.' + s; };
  const now = Math.floor(Date.now() / 1000);
  const good = { iss: `https://login.microsoftonline.com/${TENANT}/v2.0`, tid: TENANT, aud: CLIENT, scp: 'access_as_user', exp: now + 3600, nbf: now - 10, preferred_username: 'Secretary@Org.SA' };
  const realFetch = global.fetch;
  global.fetch = async (u) => ({ ok: true, json: async () => ({ keys: [jwk] }) });
  const cfg = { tenantId: TENANT, clientId: CLIENT };
  const rej = async (h, m) => { cur.checks++; let thrown = false; try { await verify(h, cfg); } catch (e) { thrown = /AUTH/.test(e.message); } if (!thrown) throw new Error('كان يجب الرفض: ' + m); };

  await test('الأمان', 'التحقق من رمز دخول Microsoft Entra', async () => {
    eq(await verify(sign(good), cfg), 'secretary@org.sa', 'رمز صحيح يعطي البريد');
    await rej(sign(Object.assign({}, good, { aud: 'other-app' })), 'جمهور مختلف');
    await rej(sign(Object.assign({}, good, { tid: 'x', iss: 'https://login.microsoftonline.com/x/v2.0' })), 'مستأجر آخر');
    await rej(sign(Object.assign({}, good, { exp: now - 3600 })), 'منتهي الصلاحية');
    await rej(sign(Object.assign({}, good, { scp: 'User.Read' })), 'نطاق مختلف');
    const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    await rej(sign(good, other), 'توقيع بمفتاح غير Microsoft');
    const t = sign(good).split('.'); t[1] = b64u(Object.assign({}, good, { preferred_username: 'owner@org.sa' }));
    await rej(t.join('.'), 'تعديل البريد داخل الرمز');
    await rej('', 'بدون رمز');
    await rej('Bearer abc', 'رمز مشوه');
  });

  // ---------- مخزن Graph ----------
  await test('Microsoft Graph', 'روابط المسارات العربية، الحفظ المشروط، التعامل مع 412، البريد، الهوية المُدارة', async () => {
    process.env.IDENTITY_ENDPOINT = 'http://mi.local/token'; process.env.IDENTITY_HEADER = 'h';
    const calls = [];
    const files = { 'نظام الاجتماعات/database.json': { id: 'I1', eTag: '"v1"', body: '{"sheets":{}}' } };
    global.fetch = async (url, o = {}) => {
      calls.push({ url, method: o.method || 'GET', headers: o.headers || {}, body: o.body });
      if (url.startsWith('http://mi.local')) return { ok: true, status: 200, json: async () => ({ access_token: 'T', expires_on: String(now + 3600) }) };
      const m = /root:\/(.+?):(\/content)?(\?.*)?$/.exec(decodeURIComponent(url));
      if (m && !m[2] && (o.method || 'GET') === 'GET') { const f = files[m[1]]; return f ? { ok: true, status: 200, json: async () => ({ id: f.id, eTag: f.eTag }) } : { ok: false, status: 404 }; }
      if (/items\/I1\/content/.test(url)) return { ok: true, status: 200, text: async () => files['نظام الاجتماعات/database.json'].body };
      if (m && m[2] && o.method === 'PUT') {
        const f = files[m[1]];
        if (o.headers['If-Match'] && (!f || f.eTag !== o.headers['If-Match'])) return { ok: false, status: 412, text: async () => '' };
        files[m[1]] = { id: 'I1', eTag: '"v' + (calls.length) + '"', body: String(o.body) };
        return { ok: true, status: 200, json: async () => ({ eTag: files[m[1]].eTag }) };
      }
      if (/sendMail/.test(url)) return { ok: true, status: 202 };
      return { ok: false, status: 404 };
    };
    const g = new GraphStore({ driveId: 'b!xyz', rootPath: 'نظام الاجتماعات', mailSender: 'noreply@org.sa' });
    const db = await g.loadDb();
    eq(db.etag, '"v1"', 'قراءة eTag');
    ok(calls.some((c) => c.url.indexOf(encodeURIComponent('نظام الاجتماعات')) > 0), 'ترميز المسار العربي');
    ok(calls.every((c) => c.url.startsWith('http://mi.local') || c.headers.Authorization === 'Bearer T'), 'كل طلبات Graph برمز الهوية المُدارة');
    const s1 = await g.saveDb('{"sheets":{"a":[]}}', '"v1"');
    ok(s1.ok, 'الحفظ بالـ eTag الصحيح');
    ok(calls.find((c) => c.method === 'PUT').headers['If-Match'] === '"v1"', 'إرسال If-Match');
    const s2 = await g.saveDb('{"sheets":{}}', '"v1"');
    ok(!s2.ok, 'eTag قديم → تعارض (412) دون كتابة');
    await g.sendMail({ to: 'a@org.sa', subject: 'عنوان', htmlBody: '<b>نص</b>' });
    const mail = calls.find((c) => /sendMail/.test(c.url));
    ok(mail && JSON.parse(mail.body).message.toRecipients[0].emailAddress.address === 'a@org.sa', 'صيغة رسالة البريد');
    const siteCalls = [];
    const prevFetch = global.fetch;
    global.fetch = async (url, o) => { siteCalls.push(url); if (url.startsWith('http://mi.local')) return prevFetch(url, o); if (/\/sites\/sracc\.sharepoint\.com:\/sites\/meetings/.test(url)) return { ok: true, status: 200, json: async () => ({ id: 'SITE1' }) }; if (/\/sites\/SITE1\/drive/.test(url)) return { ok: true, status: 200, json: async () => ({ id: 'DRIVE1' }) }; return { ok: false, status: 404 }; };
    const gs = new GraphStore({ siteUrl: 'https://sracc.sharepoint.com/sites/meetings', rootPath: 'x' });
    eq(await gs.loadDb(), null, 'قاعدة بيانات غير موجودة بعد');
    eq(gs.driveId, 'DRIVE1', 'تحديد مكتبة المستندات من رابط الموقع');
    global.fetch = prevFetch;
    const noMail = new GraphStore({ driveId: 'b!xyz', rootPath: 'x' });
    eq(await noMail.sendMail({ to: 'a@org.sa' }), 'nosender', 'دون مرسل مهيأ: لا بريد (وتُسجَّل الرسالة فاشلة بسبب واضح)');
    // دورة كاملة عبر Graph الوهمي: طلب حقيقي يقرأ ويحفظ بالـ eTag
    files['نظام الاجتماعات/database.json'] = { id: 'I1', eTag: '"vA"', body: env.store.loadDb().json };
    const out = await runAsync(handle({ owner: OWNER, now: '2026-12-03T09:00:00+03:00' }, { kind: 'api', action: 'saveMeeting', payload: { entityId: BOARD, meetingNo: '77', date: '2026-12-30' }, user: OWNER }), g);
    ok(JSON.parse(out).ok, 'طلب كامل عبر Graph');
    ok(JSON.parse(files['نظام الاجتماعات/database.json'].body).sheets.Meetings.some((r) => r[3] === '77'), 'حُفظ الاجتماع في الملف');
  });
  global.fetch = realFetch;

  await test('واجهة API الخارجية', 'المسار /api/v1 للقراءة فقط، والمؤقت كل ساعة بدل الأسبوعي الثابت', async () => {
    const Module = require('module'); const orig = Module._load; const routes = {}, timers = {};
    Module._load = function (req) { if (req === '@azure/functions') return { app: { http: (n, o) => { routes[n] = o; }, timer: (n, o) => { timers[n] = o; } } }; return orig.apply(this, arguments); };
    try { delete require.cache[require.resolve('../azure/src/index')]; require('../azure/src/index'); } finally { Module._load = orig; }
    ok(routes.extapi && routes.extapi.route === 'api/v1/{*path}', 'المسار مسجل');
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const r = await routes.extapi.handler({ method: m, query: new URLSearchParams(), headers: new Map(), params: { path: 'decisions' } }, { error() { } });
      eq(r.status, 405, m + ' مرفوض');
    }
    ok(timers.hourly && !timers.weekly && timers.daily, 'مؤقت كل ساعة + يومي');
    ok(/X-Content-Type-Options/.test(JSON.stringify((await routes.extapi.handler({ method: 'DELETE', query: new URLSearchParams(), headers: new Map(), params: {} }, {})).headers)), 'ترويسات الأمان');
  });

  const pass = results.filter((r) => r.ok).length;
  results.forEach((r) => console.log(`${r.ok ? '✅' : '❌'} [${r.group}] ${r.name} (${r.checks} تحقق)${r.ok ? '' : '\n    ' + r.error}`));
  console.log(`\n[طبقة Microsoft 365] النتيجة: ${pass}/${results.length} — ${results.reduce((a, r) => a + r.checks, 0)} عملية تحقق`);
  fs.writeFileSync(__dirname + '/azure-results.json', JSON.stringify({ pass, total: results.length, results }, null, 2));
  process.exit(pass === results.length ? 0 : 1);
})();
