/**
 * runtime.js — تشغيل طلب واحد من منطق النظام كمعاملة ذرية:
 * 1) تحميل قاعدة البيانات (مع eTag) وما يلزم الطلب من ملفات.
 * 2) تنفيذ منطق النظام الأصلي (Core/Domain/Reports/Ops) في سياق معزول.
 * 3) إن نجح الطلب: رفع الملفات، ثم حفظ قاعدة البيانات بشرط عدم تغيرها (If-Match)،
 *    ثم إلحاق سجل التدقيق، ثم إرسال البريد. إن فشل: لا يُحفظ شيء (تراجع كامل).
 * 4) إن تغيرت قاعدة البيانات أثناء الطلب بفعل مستخدم آخر: يُعاد الطلب كاملاً على أحدث نسخة.
 *
 * المنطق مكتوب كمولّد (generator) يطلب عمليات الإدخال/الإخراج، فيعمل مع مخزن متزامن
 * (للاختبارات) أو غير متزامن (Microsoft Graph) دون تكرار المنطق.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createShim, DEFER_PREFIX } = require('./shim');

const DOMAIN_DIR = process.env.DOMAIN_DIR || path.join(__dirname, '..', 'domain');
let SCRIPT = null;
function script() {
  if (!SCRIPT) {
    const code = ['Core.gs', 'Domain.gs', 'Reports.gs', 'Ops.gs', 'People.gs', 'Minutes.gs', 'Gov.gs', 'Org.gs', 'Perms.gs', 'Auth.gs', 'Votes.gs'].map((f) => fs.readFileSync(path.join(DOMAIN_DIR, f), 'utf8')).join('\n;\n');
    SCRIPT = new vm.Script(code, { filename: 'domain.js' });
  }
  return SCRIPT;
}

function makeContext(shim) {
  const ctx = vm.createContext(Object.assign({}, shim.globals));
  script().runInContext(ctx);
  return ctx;
}

const MAX_ATTEMPTS = 4;
let SCHEMA_VERSION = null;
/** هل تحتاج قاعدة البيانات إلى ترقية؟ (عندها تُجلب قائمة النسخ لإنشاء نسخة احتياطية قبل الترقية) */
function needsUpgrade(json) {
  if (SCHEMA_VERSION === null) { const c = makeContext(createShim({ dbJson: null, user: '', owner: '' })); SCHEMA_VERSION = String(c.SCHEMA_VERSION || ''); }
  try {
    const rows = (JSON.parse(json).sheets || {}).Settings || [];
    const r = rows.find((x) => x && x[0] === 'schemaVersion');
    return !r || String(r[1]) !== SCHEMA_VERSION;
  } catch (e) { return false; }
}
const BACKUP_ACTIONS = { listBackups: 1, backupNow: 1, restoreBackup: 1 };
const AUDIT_ACTIONS = { listAudit: 1, verifyAudit: 1, usersDashboard: 1, listPermAudit: 1, revertPermChange: 1 };

function* initIfMissing(cfg) {
  const db = yield { op: 'loadDb' };
  if (db && db.json) return db;
  // التهيئة الأولى: إنشاء الأوراق والجهات والأدوار وحساب المالك
  const shim = createShim({ dbJson: null, user: cfg.owner, owner: cfg.owner, publicUrl: cfg.publicUrl, now: cfg.now });
  const ctx = makeContext(shim);
  ctx.setup();
  if (cfg.orgName) ctx.setSetting_('orgName', cfg.orgName);
  const saved = yield { op: 'saveDb', json: JSON.stringify(shim.dbJson()), etag: null };
  const rows = shim.newAuditRows();
  if (rows.length) yield { op: 'appendAudit', rows: rows };
  if (!saved.ok) { const again = yield { op: 'loadDb' }; return again; }
  return yield { op: 'loadDb' };
}

/**
 * req: { kind: 'api'|'job'|'read', action, payload, user }
 */
function* handle(cfg, req) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const db = yield* initIfMissing(cfg);
    const prefetch = {};
    const p = req.payload || {};
    if ((req.kind === 'job' && /^job/.test(req.action)) || BACKUP_ACTIONS[req.action] || needsUpgrade(db.json)) prefetch.backups = yield { op: 'list', folder: 'backups' };
    if ((req.action === 'verifyBackup' || req.action === 'restoreBackup') && typeof p.id === 'string' && /^backups\/[^/]+\.json$/.test(p.id) && p.id.indexOf('..') < 0) {
      const f = yield { op: 'getFile', path: p.id };
      prefetch.files = {}; if (f) prefetch.files[p.id] = f;
    }
    if (AUDIT_ACTIONS[req.action] || (req.action === 'report' && p.type === 'users_activity')) prefetch.audit = yield { op: 'readAudit' };

    const dbJson = JSON.parse(db.json);
    const shim = createShim({ dbJson, user: req.user || '', owner: cfg.owner, publicUrl: cfg.publicUrl, now: cfg.now, prefetch, storage: cfg.storage });
    const ctx = makeContext(shim);
    let resultText, ok = true;
    if (req.kind === 'job') {
      try { ctx[req.action].apply(null, req.args || []); resultText = JSON.stringify({ ok: true, data: true }); }
      catch (e) { ok = false; resultText = JSON.stringify({ ok: false, error: String(e.message || e) }); }
    } else if (req.kind === 'read') {
      resultText = JSON.stringify({ ok: true, data: ctx[req.action]() });
      return resultText;
    } else if (req.kind === 'ext') {
      // واجهة API الخارجية للقراءة فقط: لا مستخدم، والتحقق بالمفتاح داخل منطق النظام
      resultText = JSON.stringify(ctx.apiRequest_({ key: req.key, path: req.path, query: req.query || {} }));
    } else {
      resultText = ctx.api(req.action, p);
      const parsed = JSON.parse(resultText);
      ok = parsed.ok;
      if (!ok && /^(DENIED|AUTH)/.test(String(parsed.error || '')) && req.user) {
        // الطلب يُلغى كاملاً، وتُسجَّل محاولة الوصول المرفوضة في معاملة مستقلة
        try { yield* handle(cfg, { kind: 'job', action: 'logDenied_', args: [req.action, String(parsed.error), req.user] }); } catch (e) { console.error('deny log failed', e && e.message); }
      }
    }
    if (!ok) return resultText; // تراجع كامل: لا يُحفظ أي تغيير من طلب فشل

    for (const u of shim.ops.uploads) yield { op: 'putFile', path: u.path, bytes: u.bytes, mime: u.mime };
    if (shim.dbChanged()) {
      const saved = yield { op: 'saveDb', json: JSON.stringify(shim.dbJson()), etag: db.etag };
      if (!saved.ok) { lastError = 'conflict'; continue; } // عدّل مستخدم آخر البيانات: أعد التنفيذ على أحدث نسخة
    }
    // بعد نجاح الحفظ: أخطاء سجل التدقيق أو البريد أو الحذف لا تُفشل العملية المحفوظة
    const rows = shim.newAuditRows();
    if (rows.length) { try { yield { op: 'appendAudit', rows }; } catch (e) { console.error('audit append failed', e && e.message); } }
    for (const d of shim.ops.deletes) { try { yield { op: 'del', path: d }; } catch (e) { console.error('delete failed', e && e.message); } }
    const mailResults = [];
    for (const m of shim.ops.mails) {
      let r = { id: m._id, ok: false, error: '' };
      try {
        const sent = yield { op: 'sendMail', mail: m };
        if (sent === 'nosender') { r.error = 'لم يُحدَّد صندوق البريد المرسل (MAIL_SENDER) في إعدادات الخادم'; r.final = true; } else r.ok = !!sent;
        if (!r.ok && !r.error) r.error = 'رفض خادم البريد الإرسال';
      } catch (e) { r.error = String(e && e.message || e); console.error('mail failed', r.error); }
      if (m._id) mailResults.push(r);
    }
    if (mailResults.length) { try { yield* handle(cfg, { kind: 'job', action: 'markMails_', args: [mailResults] }); } catch (e) { console.error('mail status failed', e && e.message); } }

    // المشاركة الخارجية (أشخاص محددون) عبر Microsoft Graph بعد حفظ البيانات، ثم تُسجَّل النتيجة ويُعاد سببها للمستخدم
    const shareResults = [];
    for (const s of shim.ops.shares) {
      let r = { shareId: s.shareId, kind: s.kind, ok: false };
      try {
        const out = s.kind === 'invite'
          ? yield { op: 'shareInvite', path: s.path, email: s.email, role: s.role, expiresAt: s.expiresAt, message: s.message }
          : yield { op: 'shareRevoke', path: s.path, permissionId: s.permissionId };
        r.ok = !!(out && out.ok); r.permissionId = out && out.permissionId; r.error = out && out.error;
      } catch (e) { r.error = String(e && e.message || e); }
      shareResults.push(r);
    }
    if (shareResults.length) {
      try { yield* handle(cfg, { kind: 'job', action: 'markShares_', args: [shareResults] }); } catch (e) { console.error('share status failed', e && e.message); }
      try {
        const parsed = JSON.parse(resultText);
        if (parsed.ok && parsed.data && Array.isArray(parsed.data.shares)) {
          parsed.data.shares.forEach((x) => { const r = shareResults.find((y) => y.shareId === x.id); if (r) { x.status = r.ok ? 'فعّالة' : 'فشلت'; x.error = r.ok ? '' : String(r.error || ''); x.guidance = r.ok ? '' : ctxGuidance(r.error); } });
          resultText = JSON.stringify(parsed);
        }
      } catch (e) { /* يبقى الرد كما هو */ }
    }

    // تنزيل المرفقات: يُجلب المحتوى بعد التحقق من الصلاحية داخل منطق النظام
    if (resultText.indexOf(DEFER_PREFIX) >= 0) {
      const re = new RegExp(DEFER_PREFIX + '(.+?)__"', 'g');
      const ids = []; let m;
      while ((m = re.exec(resultText))) ids.push(m[1]);
      for (const id of ids) {
        const bytes = yield { op: 'getFile', path: id };
        resultText = resultText.split(DEFER_PREFIX + id + '__').join(bytes ? Buffer.from(bytes).toString('base64') : '');
      }
    }
    return resultText;
  }
  return JSON.stringify({ ok: false, error: 'BUSY: النظام مشغول بحفظ تعديلات مستخدمين آخرين، أعد المحاولة بعد لحظات.' + (lastError ? '' : '') });
}

/** نص الإرشاد لخطأ المشاركة (المنطق نفسه في Org.gs) */
function ctxGuidance(err) {
  try { return makeContext(createShim({ dbJson: null, user: '', owner: '' })).shareGuidance_(err); } catch (e) { return ''; }
}

/** تشغيل المولّد مع مخزن متزامن (الاختبارات) */
function runSync(gen, store) {
  let r = gen.next();
  while (!r.done) r = gen.next(dispatchSync(store, r.value));
  return r.value;
}
function dispatchSync(store, o) {
  switch (o.op) {
    case 'loadDb': return store.loadDb();
    case 'saveDb': return store.saveDb(o.json, o.etag);
    case 'list': return store.list(o.folder);
    case 'getFile': return store.getFile(o.path);
    case 'putFile': return store.putFile(o.path, o.bytes, o.mime);
    case 'del': return store.del(o.path);
    case 'readAudit': return store.readAudit();
    case 'appendAudit': return store.appendAudit(o.rows);
    case 'sendMail': return store.sendMail(o.mail);
    case 'shareInvite': return store.shareInvite(o);
    case 'shareRevoke': return store.shareRevoke(o);
    default: throw new Error('unknown op ' + o.op);
  }
}
/** تشغيل المولّد مع مخزن غير متزامن (Microsoft Graph) */
async function runAsync(gen, store) {
  let r = gen.next();
  while (!r.done) {
    let v;
    try { v = await dispatchSync(store, r.value); }
    catch (e) { r = gen.throw(e); continue; }
    r = gen.next(v);
  }
  return r.value;
}

/** قراءة الهوية البصرية دون تسجيل دخول (لصفحة الدخول) */
function* brandingGen(cfg) {
  const db = yield { op: 'loadDb' };
  if (!db || !db.json) return { orgName: cfg.orgName || '', color: '#1f3a5f', logo: '' };
  const shim = createShim({ dbJson: JSON.parse(db.json), user: '', owner: cfg.owner, now: cfg.now });
  const ctx = makeContext(shim);
  return ctx.brand_();
}

module.exports = { handle, runSync, runAsync, brandingGen, makeContext };
