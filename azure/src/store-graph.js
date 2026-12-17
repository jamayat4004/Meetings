/**
 * مخزن SharePoint / OneDrive عبر Microsoft Graph.
 * - المصادقة بالهوية المُدارة (Managed Identity) للتطبيق: لا كلمات مرور ولا مفاتيح سرية.
 * - كل الملفات داخل مجلد واحد في مكتبة مستندات موقع SharePoint (أو OneDrive) غير مشارك مع المستخدمين:
 *     database.json            قاعدة البيانات
 *     audit/YYYY-MM.json       سجل التدقيق الشهري (إلحاق فقط)
 *     attachments/…            المرفقات
 *     backups/…                النسخ الاحتياطية اليومية
 *     originals/…              ملفات Excel الأصلية المستوردة دون تعديل
 * - الحفظ ذري بشرط eTag (If-Match): لا يكتب مستخدم فوق تعديل آخر.
 */
'use strict';
const GRAPH = 'https://graph.microsoft.com/v1.0';

class GraphStore {
  constructor(cfg) {
    this.driveId = cfg.driveId || '';
    this.siteUrl = cfg.siteUrl || '';
    this.root = (cfg.rootPath || 'MeetingsSystem').replace(/^\/+|\/+$/g, '');
    this.mailSender = cfg.mailSender || '';
    this.tok = null; this.tokExp = 0;
    this.cache = null; // { etag, json }
  }
  async token() {
    if (this.tok && Date.now() < this.tokExp - 120000) return this.tok;
    const ep = process.env.IDENTITY_ENDPOINT, hd = process.env.IDENTITY_HEADER;
    if (!ep || !hd) throw new Error('الهوية المُدارة غير مفعّلة على تطبيق Azure Functions');
    const u = ep + '?resource=' + encodeURIComponent('https://graph.microsoft.com') + '&api-version=2019-08-01' + (process.env.MANAGED_IDENTITY_CLIENT_ID ? '&client_id=' + process.env.MANAGED_IDENTITY_CLIENT_ID : '');
    const r = await fetch(u, { headers: { 'X-IDENTITY-HEADER': hd } });
    if (!r.ok) throw new Error('تعذر الحصول على رمز Graph: ' + r.status);
    const j = await r.json();
    this.tok = j.access_token; this.tokExp = Number(j.expires_on) * 1000 || Date.now() + 3000000;
    return this.tok;
  }
  /** يحدد مكتبة المستندات الافتراضية لموقع SharePoint من رابطه (مرة واحدة) */
  async ensureDrive() {
    if (this.driveId) return this.driveId;
    if (!this.siteUrl) throw new Error('لم يُحدَّد موقع SharePoint (SITE_URL)');
    const u = new URL(this.siteUrl);
    const site = await this.g('GET', GRAPH + '/sites/' + u.hostname + ':' + (u.pathname.replace(/\/+$/, '') || '/') + '?$select=id');
    if (!site.ok) throw new Error('تعذر الوصول إلى موقع SharePoint (' + site.status + '). تحقق من منح الصلاحية للتطبيق على الموقع.');
    const sid = (await site.json()).id;
    const drv = await this.g('GET', GRAPH + '/sites/' + sid + '/drive?$select=id');
    if (!drv.ok) throw new Error('تعذر الوصول إلى مكتبة مستندات الموقع (' + drv.status + ')');
    this.driveId = (await drv.json()).id;
    return this.driveId;
  }
  itemUrl(p) {
    const full = [this.root].concat(String(p).split('/')).filter(Boolean).map(encodeURIComponent).join('/');
    return GRAPH + '/drives/' + encodeURIComponent(this.driveId) + '/root:/' + full + ':';
  }
  async g(method, url, opt) {
    opt = opt || {};
    for (let i = 0; i < 4; i++) {
      const r = await fetch(url, { method, headers: Object.assign({ Authorization: 'Bearer ' + (await this.token()) }, opt.headers || {}), body: opt.body, redirect: 'follow' });
      if ((r.status === 429 || r.status >= 500) && i < 3) { await new Promise((s) => setTimeout(s, (Number(r.headers.get('Retry-After')) || (i + 1)) * 1000)); continue; }
      return r;
    }
  }
  async loadDb() {
    await this.ensureDrive();
    const meta = await this.g('GET', this.itemUrl('database.json') + '?$select=id,eTag');
    if (meta.status === 404) return null;
    if (!meta.ok) throw new Error('تعذر قراءة قاعدة البيانات: ' + meta.status);
    const m = await meta.json();
    if (this.cache && this.cache.etag === m.eTag) return { json: this.cache.json, etag: m.eTag };
    const r = await this.g('GET', GRAPH + '/drives/' + encodeURIComponent(this.driveId) + '/items/' + m.id + '/content');
    if (!r.ok) throw new Error('تعذر تنزيل قاعدة البيانات: ' + r.status);
    const json = await r.text();
    this.cache = { etag: m.eTag, json };
    return { json, etag: m.eTag };
  }
  async saveDb(json, etag) {
    await this.ensureDrive();
    const headers = { 'Content-Type': 'application/json' };
    let url = this.itemUrl('database.json') + '/content';
    if (etag) headers['If-Match'] = etag; else url += '?@microsoft.graph.conflictBehavior=fail';
    const r = await this.g('PUT', url, { headers, body: json });
    if (r.status === 412 || r.status === 409) return { ok: false };
    if (!r.ok) throw new Error('تعذر حفظ قاعدة البيانات: ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    this.cache = { etag: j.eTag, json };
    return { ok: true, etag: j.eTag };
  }
  async putFile(p, bytes, mime) {
    await this.ensureDrive();
    const r = await this.g('PUT', this.itemUrl(p) + '/content', { headers: { 'Content-Type': mime || 'application/octet-stream' }, body: bytes });
    if (!r.ok) throw new Error('تعذر رفع الملف: ' + r.status);
    return true;
  }
  async getFile(p) {
    await this.ensureDrive();
    const r = await this.g('GET', this.itemUrl(p) + '/content');
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('تعذر تنزيل الملف: ' + r.status);
    return Buffer.from(await r.arrayBuffer());
  }
  async list(folder) {
    await this.ensureDrive();
    let url = this.itemUrl(folder) + '/children?$select=name,size,createdDateTime&$top=999';
    const out = [];
    while (url) {
      const r = await this.g('GET', url);
      if (r.status === 404) return out;
      if (!r.ok) throw new Error('تعذر قراءة المجلد: ' + r.status);
      const j = await r.json();
      (j.value || []).forEach((x) => out.push({ name: x.name, size: x.size, created: x.createdDateTime }));
      url = j['@odata.nextLink'] || null;
    }
    return out;
  }
  async del(p) {
    await this.ensureDrive(); const r = await this.g('DELETE', this.itemUrl(p)); return r.ok || r.status === 404; }
  async readAudit() {
    const files = (await this.list('audit')).filter((f) => /\.json$/.test(f.name)).sort((a, b) => a.name.localeCompare(b.name)).slice(-24);
    let rows = [];
    for (const f of files) { const b = await this.getFile('audit/' + f.name); if (b) rows = rows.concat(JSON.parse(b.toString('utf8'))); }
    return rows;
  }
  async appendAudit(rows) {
    await this.ensureDrive();
    const p = 'audit/' + new Date().toISOString().slice(0, 7) + '.json';
    for (let i = 0; i < 8; i++) {
      const meta = await this.g('GET', this.itemUrl(p) + '?$select=id,eTag');
      let cur = [], headers = { 'Content-Type': 'application/json' }, url = this.itemUrl(p) + '/content';
      if (meta.status === 404) url += '?@microsoft.graph.conflictBehavior=fail';
      else {
        const m = await meta.json();
        const c = await this.g('GET', GRAPH + '/drives/' + encodeURIComponent(this.driveId) + '/items/' + m.id + '/content');
        cur = JSON.parse(await c.text());
        headers['If-Match'] = m.eTag;
      }
      const r = await this.g('PUT', url, { headers, body: JSON.stringify(cur.concat(rows)) });
      if (r.ok) return true;
      if (r.status !== 412 && r.status !== 409) throw new Error('تعذر حفظ سجل التدقيق: ' + r.status);
      await new Promise((s) => setTimeout(s, 200 + Math.random() * 400));
    }
    throw new Error('تعذر حفظ سجل التدقيق بسبب التزامن');
  }
  /** مشاركة «أشخاص محددون»: الدخول إلزامي، والعضو الخارجي يتحقق برمز يصل إلى بريده */
  async shareInvite(o) {
    await this.ensureDrive();
    const body = { recipients: [{ email: o.email }], requireSignIn: true, sendInvitation: true, roles: [o.role === 'write' ? 'write' : 'read'] };
    if (o.message) body.message = o.message;
    if (o.expiresAt) body.expirationDateTime = o.expiresAt + 'T23:59:59Z';
    const r = await this.g('POST', this.itemUrl(o.path) + '/invite', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const txt = await r.text();
    if (!r.ok) { let msg = txt; try { const j = JSON.parse(txt); msg = (j.error && (j.error.code + ': ' + j.error.message)) || txt; } catch (e) { } return { ok: false, error: r.status + ' ' + String(msg).slice(0, 300) }; }
    let id = ''; try { const j = JSON.parse(txt); id = (j.value && j.value[0] && j.value[0].id) || ''; } catch (e) { }
    return { ok: true, permissionId: id };
  }
  async shareRevoke(o) {
    await this.ensureDrive();
    const r = await this.g('DELETE', this.itemUrl(o.path) + '/permissions/' + encodeURIComponent(o.permissionId));
    if (r.ok || r.status === 404) return { ok: true };
    return { ok: false, error: r.status + ' ' + (await r.text()).slice(0, 200) };
  }
  async sendMail(m) {
    if (!this.mailSender) return 'nosender'; // البريد غير مفعّل: الإشعارات داخل البرنامج فقط
    const to = String(m.to || '').split(',').map((x) => x.trim()).filter(Boolean).map((a) => ({ emailAddress: { address: a } }));
    const r = await this.g('POST', GRAPH + '/users/' + encodeURIComponent(this.mailSender) + '/sendMail', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { subject: m.subject, body: { contentType: 'HTML', content: m.htmlBody || m.body || '' }, toRecipients: to }, saveToSentItems: false })
    });
    return r.ok; // فشل البريد لا يُفشل العملية
  }
}
module.exports = { GraphStore };
