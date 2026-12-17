/**
 * بيئة اختبار لنسخة Microsoft 365: تشغّل طبقة Azure الحقيقية (runtime + shim) فوق مخزن في الذاكرة
 * يحاكي SharePoint (eTag، تعارض الحفظ، الملفات، سجل التدقيق الشهري، البريد).
 * تعرض الواجهة نفسها التي تستخدمها اختبارات الخادم، فتُشغَّل السيناريوهات نفسها على المنصتين.
 */
const path = require('path');
process.env.DOMAIN_DIR = path.join(__dirname, '..', 'gas');
const { handle, runSync, makeContext } = require('../azure/src/runtime');
const { createShim } = require('../azure/src/shim');
const { MemoryStore } = require('../azure/src/store-memory');

function makeEnv(opts = {}) {
  const store = new MemoryStore();
  const cfg = { owner: opts.owner || 'owner@org.sa', now: opts.now, publicUrl: 'https://meetings.example.azurewebsites.net/', storage: { siteUrl: 'https://org.sharepoint.com/sites/meetings', root: 'نظام الاجتماعات والقرارات' } };
  const st = { user: cfg.owner };
  const run = (req) => runSync(handle(cfg, req), store);
  const call = (action, payload, as) => { if (as !== undefined) st.user = as; return JSON.parse(run({ kind: 'api', action, payload: payload || {}, user: st.user })); };
  const must = (action, payload, as) => { const r = call(action, payload, as); if (!r.ok) throw new Error(`${action} failed: ${r.error}`); return r.data; };
  const readCtx = () => {
    const db = store.loadDb();
    return makeContext(createShim({ dbJson: db ? JSON.parse(db.json) : null, user: st.user, owner: cfg.owner, now: cfg.now }));
  };
  const job = (name) => () => { const r = JSON.parse(run({ kind: 'job', action: name, user: st.user })); if (!r.ok) throw new Error(r.error); return true; };
  const ctx = new Proxy({}, {
    get: (t, k) => {
      if (k === 'setup') return () => { run({ kind: 'api', action: 'bootstrap', payload: {}, user: cfg.owner }); return 'ok'; };
      if (k === 'jobDaily' || k === 'jobWeekly' || k === 'jobHourly') return job(k);
      const c = readCtx(); return c[k];
    }
  });
  const sheetData = (name) => { const db = store.loadDb(); return JSON.parse(db.json).sheets[name] || []; };
  const state = {
    get mails() { return store.mails; },
    set locked(v) { store.forceConflict = !!v; },
    get locked() { return store.forceConflict; },
    set user(v) { st.user = v; }, get user() { return st.user; },
    spreadsheets: new Proxy({}, {
      get: (t, id) => {
        const raw = store.getFile(id);
        if (!raw) return undefined;
        const json = JSON.parse(raw.toString('utf8'));
        return { sheets: new Proxy(json.sheets, { deleteProperty: (s, n) => { delete s[n]; store.putFile(id, Buffer.from(JSON.stringify(json))); return true; } }) };
      }
    }),
    files: new Proxy({}, { get: (t, p) => { const b = store.getFile(p); return b ? { name: String(p).split('/').pop(), bytes: b } : undefined; } })
  };
  return {
    setNow: (d) => { cfg.now = d; },
    ctx, state, store, call, must, ext: (key, p, query) => JSON.parse(run({ kind: 'ext', key, path: p, query: query || {} })),
    active: { getSheetByName: (n) => ({ data: sheetData(n) }) },
    setUser: (u) => { st.user = u; }, platform: 'microsoft'
  };
}
module.exports = { makeEnv };
