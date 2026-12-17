/**
 * مخزن في الذاكرة بنفس واجهة مخزن SharePoint — للاختبارات والتشغيل المحلي فقط.
 * يحاكي eTag وتعارض الحفظ (412) لاختبار التزامن.
 */
'use strict';
class MemoryStore {
  constructor() { this.files = {}; this.etagSeq = 0; this.mails = []; this.forceConflict = false; }
  _put(path, buf) { this.files[path] = { bytes: Buffer.from(buf), etag: '"e' + (++this.etagSeq) + '"', created: Date.now() + this.etagSeq * 1000 }; return this.files[path].etag; }
  loadDb() { const f = this.files['database.json']; return f ? { json: f.bytes.toString('utf8'), etag: f.etag } : null; }
  saveDb(json, etag) {
    const f = this.files['database.json'];
    if (this.forceConflict) return { ok: false };
    if (etag === null ? !!f : (!f || f.etag !== etag)) return { ok: false };
    return { ok: true, etag: this._put('database.json', json) };
  }
  putFile(path, bytes) { this._put(path, bytes); return true; }
  getFile(path) { const f = this.files[path]; return f ? Buffer.from(f.bytes) : null; }
  list(folder) {
    return Object.keys(this.files).filter((p) => p.startsWith(folder + '/') && p.indexOf('/', folder.length + 1) < 0)
      .map((p) => ({ name: p.slice(folder.length + 1), size: this.files[p].bytes.length, created: new Date(this.files[p].created).toISOString() }));
  }
  del(path) { delete this.files[path]; return true; }
  readAudit() {
    return this.list('audit').sort((a, b) => a.name.localeCompare(b.name)).reduce((acc, f) => acc.concat(JSON.parse(this.getFile('audit/' + f.name).toString('utf8'))), []);
  }
  appendAudit(rows) {
    const month = new Date().toISOString().slice(0, 7);
    const p = 'audit/' + month + '.json';
    const cur = this.files[p] ? JSON.parse(this.files[p].bytes.toString('utf8')) : [];
    this._put(p, JSON.stringify(cur.concat(rows)));
    return true;
  }
  sendMail(m) { this.mails.push(m); return true; }
  // محاكاة «أشخاص محددون»: بريد يحتوي blocked يُرفض كما لو كانت المشاركة الخارجية معطلة
  shareInvite(o) {
    if (!this.files[o.path]) return { ok: false, error: 'itemNotFound' };
    if (/blocked/.test(o.email)) return { ok: false, error: 'Sharing is disabled: ExternalSharing not allowed by policy' };
    this.shares = this.shares || {}; const id = 'perm' + (++this.etagSeq);
    this.shares[id] = { path: o.path, email: o.email, role: o.role, expiresAt: o.expiresAt };
    return { ok: true, permissionId: id };
  }
  shareRevoke(o) { if (!this.shares || !this.shares[o.permissionId]) return { ok: false, error: 'permission not found' }; delete this.shares[o.permissionId]; return { ok: true }; }
}
module.exports = { MemoryStore };
