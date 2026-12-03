// Contract-test storage. Production always uses Repository + MongoDB.
export class MemoryRepository {
  constructor() { this.users = new Map(); this.sessions = new Map(); this.links = new Map(); this.exports = new Map(); this.settings = new Map(); this.captureKeys = new Map(); this.permanentScripts=new Map();this.extensionUpdates=new Map();this.billingProfiles=new Map(); }
  async userByName(name) { return structuredClone([...this.users.values()].find(u => u.username === name)); }
  async userById(id) { return structuredClone(this.users.get(id)); }
  async addUser(u) { if (await this.userByName(u.username)) { const e = new Error('duplicate'); e.code = 11000; throw e; } this.users.set(u._id, { ...u }); }
  async allUsers() { return [...this.users.values()]; }
  async updateUser(id, fields) { const u = this.users.get(id); Object.assign(u, fields); u.authVersion++; }
  async addSession(s) { this.sessions.set(s._id, s); }
  async session(hash) { const s = this.sessions.get(hash); return s && s.expiresAt > new Date() ? s : null; }
  async revokeSession(hash) { this.sessions.delete(hash); }
  async addCaptureKey(key) { this.captureKeys.set(key._id,key); }
  async captureKey(hash) { const script=[...this.permanentScripts.values()].find(r=>r.keyHash===hash);return script?{ownerId:script._id,authVersion:script.authVersion,scriptVersion:Number(script.scriptVersion)||0,permanent:true}:this.captureKeys.get(hash); }
  async permanentScript(ownerId){return this.permanentScripts.get(ownerId);}
  async upgradePermanentScript(previous,next){const current=this.permanentScripts.get(previous._id);if(current?.revision===previous.revision&&current.authVersion===previous.authVersion)this.permanentScripts.set(next._id,structuredClone(next));return this.permanentScripts.get(previous._id);}
  async billingProfile(id){return structuredClone(this.billingProfiles.get(id));}
  async saveBillingProfile(previous,record){const current=this.billingProfiles.get(record._id);if(previous?current?.revision!==previous.revision:!!current){const e=new Error('Billing details changed.');e.status=409;throw e;}this.billingProfiles.set(record._id,structuredClone(record));}
  async clearBillingProfile(id,revision){if(this.billingProfiles.get(id)?.revision!==revision){const e=new Error('Billing details changed.');e.status=409;throw e;}this.billingProfiles.delete(id);}
  async globalCaptureSettings(){return this.settings.get('global:capture')?{value:this.settings.get('global:capture')}:null;}
  async saveGlobalCaptureSettings(value){this.settings.set('global:capture',structuredClone(value));}
  async globalServiceCatalog(){const value=this.settings.get('global:services');return value?{value:structuredClone(value)}:null;}
  async saveServiceCatalog(previous,value){const current=this.settings.get('global:services');if(previous?current?.revision!==previous.value.revision:!!current){const e=new Error('Services changed in another session.');e.status=409;throw e;}this.settings.set('global:services',structuredClone(value));}
  async globalWorkflowSettings(){const value=this.settings.get('global:workflow');return value?{value:structuredClone(value)}:null;}
  async saveGlobalWorkflowSettings(value){this.settings.set('global:workflow',structuredClone(value));}
  async extensionState(ownerId){return structuredClone(this.extensionUpdates.get(ownerId));}
  async claimExtensionNotice(ownerId,releaseId){const value=this.extensionUpdates.get(ownerId)||{seenReleases:[],downloadedReleases:[]};if(value.seenReleases.includes(releaseId))return false;value.seenReleases.push(releaseId);this.extensionUpdates.set(ownerId,value);return true;}
  async markExtensionDownloaded(ownerId,releaseId){const value=this.extensionUpdates.get(ownerId)||{seenReleases:[],downloadedReleases:[]};for(const field of ['seenReleases','downloadedReleases'])if(!value[field].includes(releaseId))value[field].push(releaseId);value.lastDownloadedAt=new Date();this.extensionUpdates.set(ownerId,value);}
  async ensurePermanentScript(candidate){const current=this.permanentScripts.get(candidate._id);if(!current||current.authVersion<candidate.authVersion)this.permanentScripts.set(candidate._id,structuredClone(candidate));return this.permanentScripts.get(candidate._id);}
  async installPermanentScript(previous,candidate){const current=this.permanentScripts.get(candidate._id);if(previous?current?.revision===previous.revision:!current)this.permanentScripts.set(candidate._id,structuredClone(candidate));return this.permanentScripts.get(candidate._id);}
  async revokeCaptureKeys(ownerId,reason) { const u=this.users.get(ownerId);u.scriptVersion=(Number(u.scriptVersion)||0)+1;u.scriptRevocation=structuredClone(reason);for(const [id,key] of this.captureKeys)if(key.ownerId===ownerId)this.captureKeys.delete(id); }
  async captureWebLinks(ownerId,rows,batchId) {
    for(const row of rows) {
      const old=[...this.links.values()].find(r=>r.ownerId===ownerId&&r.url===row.url);
      if(!old)this.links.set(row._id,{...row,ownerId,capture_batch:batchId});
    }
    return [...this.links.values()].filter(r=>r.ownerId===ownerId&&r.capture_batch===batchId&&rows.some(item=>item.url===r.url)).length;
  }
  async listLinks(ownerId, params = {}, all = false) {
    let rows = [...this.links.values()].filter(l => l.ownerId === ownerId);
    if (params.status === 'new') rows = rows.filter(l => !l.exported);
    if (params.status === 'exported') rows = rows.filter(l => l.exported);
    if (params.service) rows = rows.filter(l => l.service === params.service);
    if (params.q) rows = rows.filter(l => JSON.stringify(l).includes(params.q));
    rows.sort((a,b) => b.last_seen.localeCompare(a.last_seen) || a._id.localeCompare(b._id));
    const page = Math.max(1, Math.floor(Number(params.page) || 1));
    return { rows: all ? rows : rows.slice((page-1)*50,page*50), total: rows.length, page };
  }
  async existingUrls(ownerId, urls) { return [...this.links.values()].filter(r => r.ownerId === ownerId && urls.includes(r.url)).map(r => r.url); }
  async saveLinks(ownerId, rows) { for (const r of rows) {
    const old = [...this.links.values()].find(item => item.ownerId === ownerId && item.url === r.url);
    if (old) { if (r.exported) old.exported = true; continue; }
    const id = old?._id || r._id;
    this.links.set(id, { ...old, ...r, _id:id, ownerId, exported: old?.exported || r.exported });
  } }
  async settingsFor(id) { return { value: this.settings.get(id) }; }
  async saveSettings(id, value) { this.settings.set(id, value); }
  async addExport(item) { this.exports.set(item._id, structuredClone(item)); }
  async saveExport(item) { if (!this.exports.has(item._id)) await this.addExport(item); }
  async markExported(id, ids) { for (const key of ids) { const r = this.links.get(key); if (r?.ownerId === id) r.exported = true; } }
  async listExports(id) { return [...this.exports.values()].filter(e => e.ownerId === id).map(({ urls,worksheets,...r }) => r); }
  async exportById(id, key) { const r = this.exports.get(key); return r?.ownerId === id ? r : null; }
}
