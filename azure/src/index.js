/**
 * تطبيق Azure Functions (Node.js، نموذج v4):
 *   GET  /                 صفحة البرنامج
 *   GET  /static/msal.js   مكتبة تسجيل الدخول من Microsoft (مضمنة في الحزمة)
 *   GET  /api/branding     الهوية البصرية لصفحة الدخول (بدون بيانات حساسة)
 *   POST /api/call         نقطة الاستدعاء الوحيدة (تتطلب رمز دخول صالحاً)
 *   مؤقتات: يومياً 06:00 بتوقيت الرياض (نسخ احتياطي + تنبيهات)، وأسبوعياً الأحد 07:00 (الملخص)
 */
'use strict';
const { app } = require('@azure/functions');
const fs = require('fs');
const path = require('path');
const { handle, runAsync, brandingGen } = require('./runtime');
const { GraphStore } = require('./store-graph');
const { verify } = require('./auth');
const { page } = require('./web');

const cfg = {
  tenantId: process.env.TENANT_ID,
  clientId: process.env.CLIENT_ID,
  owner: String(process.env.OWNER_EMAIL || '').toLowerCase(),
  orgName: process.env.ORG_NAME || '',
  storage: { siteUrl: process.env.SITE_URL || '', root: process.env.ROOT_PATH || '' },
  publicUrl: process.env.PUBLIC_URL || (process.env.WEBSITE_HOSTNAME ? 'https://' + process.env.WEBSITE_HOSTNAME + '/' : '')
};
const store = new GraphStore({ driveId: process.env.DRIVE_ID, siteUrl: process.env.SITE_URL, rootPath: process.env.ROOT_PATH, mailSender: process.env.MAIL_SENDER });
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), camera=(), microphone=()' };

app.http('index', {
  methods: ['GET'], authLevel: 'anonymous', route: '{ignored:maxlength(0)?}',
  handler: async (req) => {
    const deep = {};
    ['d', 'm', 'prep', 'v', 'vote'].forEach((k) => { const v = req.query.get(k); if (v && /^[A-Za-z0-9_-]{1,40}$/.test(v)) deep[k] = v; });
    let brand = {};
    try { brand = await runAsync(brandingGen(cfg), store); } catch (e) { brand = { orgName: cfg.orgName }; }
    return { status: 200, headers: Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, SEC), body: page(cfg, brand, deep) };
  }
});

app.http('msal', {
  methods: ['GET'], authLevel: 'anonymous', route: 'static/msal.js',
  handler: async () => ({ status: 200, headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }, body: fs.readFileSync(path.join(__dirname, '..', 'static', 'msal.js')) })
});

app.http('call', {
  methods: ['POST'], authLevel: 'anonymous', route: 'api/call',
  handler: async (req, context) => {
    let email;
    try { email = await verify(req.headers.get('authorization'), cfg); }
    catch (e) { return { status: 200, headers: Object.assign({ 'Content-Type': 'application/json' }, SEC), body: JSON.stringify({ ok: false, error: String(e.message || e) }) }; }
    let body;
    try { body = await req.json(); } catch (e) { return { status: 400, body: 'bad request' }; }
    if (!body || typeof body.a !== 'string') return { status: 400, body: 'bad request' };
    try {
      const out = await runAsync(handle(cfg, { kind: 'api', action: body.a, payload: body.p || {}, user: email }), store);
      return { status: 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, SEC), body: out };
    } catch (e) {
      context.error(e);
      return { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: false, error: 'تعذر إكمال العملية بسبب خطأ في الاتصال بالتخزين. أعد المحاولة.' }) };
    }
  }
});

app.timer('daily', {
  schedule: '0 0 3 * * *', // 03:00 UTC = 06:00 الرياض
  handler: async (t, context) => { const r = await runAsync(handle(cfg, { kind: 'job', action: 'jobDaily', user: '' }), store); context.log('daily', r); }
});
// كل ساعة: إعادة محاولة البريد، والملخص الأسبوعي في اليوم والساعة المحددين من الإعدادات (الافتراضي الجمعة 9 صباحاً)
app.timer('hourly', {
  schedule: '0 5 * * * *',
  handler: async (t, context) => { const r = await runAsync(handle(cfg, { kind: 'job', action: 'jobHourly', user: '' }), store); context.log('hourly', r); }
});

/**
 * واجهة القراءة الخارجية (Power BI وExcel والأنظمة الأخرى): GET /api/v1/{table}
 * المفتاح في المعامل api_key أو الترويسة X-API-Key. قراءة فقط: أي طريقة غير GET مرفوضة.
 */
app.http('extapi', {
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], authLevel: 'anonymous', route: 'api/v1/{*path}',
  handler: async (req, context) => {
    const h = Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, SEC);
    if (req.method !== 'GET') return { status: 405, headers: Object.assign({ Allow: 'GET' }, h), body: JSON.stringify({ error: { code: 405, message: 'واجهة قراءة فقط: الإضافة والتعديل والحذف غير مسموحة' } }) };
    const query = {}; for (const [k, v] of req.query.entries()) if (k !== 'api_key') query[k] = v;
    const key = req.headers.get('x-api-key') || req.query.get('api_key') || '';
    const ip = req.headers.get('x-forwarded-for') || '';
    if (!rateOk(ip)) return { status: 429, headers: h, body: JSON.stringify({ error: { code: 429, message: 'طلبات كثيرة من العنوان نفسه؛ أعد المحاولة بعد دقيقة' } }) };
    try {
      const out = JSON.parse(await runAsync(handle(cfg, { kind: 'ext', key, path: req.params.path || '', query }), store));
      return { status: out.status, headers: h, body: JSON.stringify(out.body) };
    } catch (e) {
      context.error(e);
      return { status: 503, headers: h, body: JSON.stringify({ error: { code: 503, message: 'تعذر الوصول إلى التخزين مؤقتاً' } }) };
    }
  }
});
// حد تقريبي داخل الذاكرة لكل عنوان (أفضل جهد؛ يُعاد عند إعادة تشغيل الخادم). الحد الأساسي لكل مفتاح داخل منطق النظام.
const RATE = new Map();
function rateOk(ip) {
  const now = Date.now(), k = String(ip).split(',')[0].trim() || '-';
  const a = (RATE.get(k) || []).filter((t) => now - t < 60000); a.push(now); RATE.set(k, a);
  if (RATE.size > 5000) RATE.clear();
  return a.length <= 120;
}
