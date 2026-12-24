// Remplace, dans Google Apps Script, ce que les scripts de scripts/ utilisent de Node et de Firebase.
// Tout est synchrone : construire.mjs retire les async / await des scripts (Apps Script n'attend rien).
/* global UrlFetchApp, ScriptApp, Utilities */
const PROJET = 'bergers-du-seignanx';
export const process = { env: { TZ: 'Europe/Paris', AGENDAS_CONNUS: '1' }, argv: ['', ''], exit() {} };

// ---------- Appels externes ----------
// Nombre d'adresses ouvertes pendant cette exécution : Google en accorde 20 000 par jour.
let ouvertes = 0;
export const adresses = () => ouvertes;
export function entetesGoogle() { return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': process.env.FIREBASE_PROJECT || PROJET }; }
export function fetch(url, { method = 'GET', headers = {}, body } = {}) {
  const h = { ...headers, 'X-Goog-User-Project': PROJET }, o = { method: method.toLowerCase(), headers: h, muteHttpExceptions: true };
  if (body !== undefined) { o.contentType = h['Content-Type'] || 'application/json'; o.payload = body; }
  delete h['Content-Type'];
  let r, code;
  // Une lecture qui échoue pour une raison passagère est refaite (jamais une écriture : elle pourrait compter double).
  for (let essai = 0; ; essai++) {
    ouvertes++; r = UrlFetchApp.fetch(String(url), o); code = r.getResponseCode();
    if (method !== 'GET' || essai >= 2 || !(code === 429 || code >= 500)) break;
    Utilities.sleep(essai ? 4000 : 1000);
  }
  return { ok: code >= 200 && code < 300, status: code, text: () => r.getContentText(), json: () => JSON.parse(r.getContentText()) };
}
// Plusieurs lectures en même temps ; celles qui échouent pour une raison passagère sont refaites.
export function fetchEnsemble(urls, { headers = {} } = {}) {
  const demande = (url) => ({ url, method: 'get', headers: { ...headers, 'X-Goog-User-Project': PROJET }, muteHttpExceptions: true });
  ouvertes += urls.length;
  const rs = UrlFetchApp.fetchAll(urls.map(demande));
  return rs.map((r, i) => { const c = r.getResponseCode(); return c === 429 || c >= 500 ? fetch(urls[i], { headers }) : { ok: c >= 200 && c < 300, status: c, json: () => JSON.parse(r.getContentText()) }; });
}
export function setTimeout(f, ms) { Utilities.sleep(ms || 0); f(); }
export function Promesse(f) { f(() => {}, (e) => { throw e; }); }
Promesse.all = (l) => l;

// ---------- Adresses (URL et URLSearchParams n'existent pas dans Apps Script) ----------
const enc = (s) => encodeURIComponent(s).replace(/%20/g, '+');
const dec = (s) => decodeURIComponent(String(s).replace(/\+/g, ' '));
export class URLSearchParams {
  constructor(o) {
    this.l = typeof o === 'string' ? o.replace(/^\?/, '').split('&').filter(Boolean).map((x) => { const i = x.indexOf('='); return i < 0 ? [dec(x), ''] : [dec(x.slice(0, i)), dec(x.slice(i + 1))]; }) : Object.entries(o || {}).map(([k, v]) => [k, String(v)]);
  }
  get(k) { const x = this.l.find((e) => e[0] === k); return x ? x[1] : null; }
  set(k, v) { const x = this.l.find((e) => e[0] === k); if (x) x[1] = String(v); else this.l.push([k, String(v)]); }
  toString() { return this.l.map(([k, v]) => enc(k) + '=' + enc(v)).join('&'); }
}
export class URL {
  constructor(t) {
    const m = String(t).match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)(\?[^#]*)?/i);
    if (!m) throw new Error('adresse invalide');
    this.pathname = m[1] || '/'; this.searchParams = new URLSearchParams(m[2] || '');
  }
}

// ---------- node:crypto, google-auth-library, firebase-admin/app ----------
export function createHash() {
  let s = '';
  return { update(x) { s += x; return this; }, digest: () => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, s, Utilities.Charset.UTF_8).map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join('') };
}
export class GoogleAuth { getClient() { return { getAccessToken: () => ({ token: ScriptApp.getOAuthToken() }) }; } }
export const initializeApp = () => ({});
export const getApps = () => [1];

// ---------- firebase-admin/firestore, par l'API REST ----------
export class Timestamp {
  constructor(ms, iso) { this.ms = ms; this.iso = iso || new Date(ms).toISOString(); }
  static now() { return new Timestamp(Date.now()); }
  static fromDate(d) { return new Timestamp(d.getTime()); }
  static fromMillis(ms) { return new Timestamp(ms); }
  toDate() { return new Date(this.ms); }
  toMillis() { return this.ms; }
}
const horodatage = (iso) => new Timestamp(Date.parse(iso.replace(/(\.\d{3})\d+/, '$1')), iso);
const estObjet = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && Object.prototype.toString.call(v) !== '[object Date]';
function coder(v) {
  if (v === null) return { nullValue: null };
  if (v === undefined) throw new Error('valeur manquante');
  if (v instanceof Timestamp) return { timestampValue: v.iso };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isSafeInteger(v) ? { integerValue: String(v) } : { doubleValue: Number.isFinite(v) ? v : String(v) };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(coder) } };
  if (estObjet(v)) return { mapValue: { fields: champs(v) } };
  return { timestampValue: v.toISOString() };
}
const champs = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, coder(v)]));
function decoder(v) {
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return horodatage(v.timestampValue);
  if ('mapValue' in v) return objet(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decoder);
  if ('nullValue' in v) return null;
  return v[Object.keys(v)[0]];
}
const objet = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, decoder(v)]));
const nomChamp = (k) => (/^[A-Za-z_]\w*$/.test(k) ? k : '`' + k.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`');
// Champs touchés par un set avec merge : les feuilles, pour ne pas effacer le reste d'un objet.
const feuilles = (o, avant = '') => Object.entries(o).flatMap(([k, v]) => (estObjet(v) && Object.keys(v).length ? feuilles(v, avant + nomChamp(k) + '.') : [avant + nomChamp(k)]));

const racine = () => `projects/${process.env.FIREBASE_PROJECT || PROJET}/databases/(default)/documents`;
function rest(suite, corps, tolere404) {
  const o = { method: corps ? 'post' : 'get', headers: entetesGoogle(), muteHttpExceptions: true };
  if (corps) { o.contentType = 'application/json'; o.payload = JSON.stringify(corps); }
  let r, code;
  for (let essai = 0; ; essai++) {
    ouvertes++; r = UrlFetchApp.fetch('https://firestore.googleapis.com/v1/' + racine() + suite, o); code = r.getResponseCode();
    if (essai >= 2 || !(code === 503 || code === 429)) break;
    Utilities.sleep(1000 * (essai + 1));
  }
  if (code === 404 && tolere404) return null;
  if (code !== 200) { const e = new Error('Firestore ' + code + ' : ' + r.getContentText().slice(0, 300)); e.code = code; e.conflit = code === 409 || /FAILED_PRECONDITION|ABORTED/.test(e.message); throw e; }
  return JSON.parse(r.getContentText());
}
const ecrire = (writes) => rest(':commit', { writes });

class Instantane {
  constructor(ref, d) { this.ref = ref; this.id = ref.id; this.exists = !!d; this.d = d; this.updateTime = d ? horodatage(d.updateTime) : undefined; }
  data() { return this.exists ? objet(this.d.fields) : undefined; }
}
class Doc {
  constructor(chemin) { this.path = chemin; this.id = chemin.split('/').pop(); }
  get nom() { return racine() + '/' + this.path; }
  collection(n) { return new Collection(this.path + '/' + n); }
  get() { return new Instantane(this, rest('/' + this.path.split('/').map(encodeURIComponent).join('/'), null, true)); }
  ecritureSet(o, opt) { const w = { update: { name: this.nom, fields: champs(o) } }; if (opt && opt.merge) w.updateMask = { fieldPaths: feuilles(o) }; return w; }
  ecritureUpdate(o, quand) { return { update: { name: this.nom, fields: champs(o) }, updateMask: { fieldPaths: Object.keys(o).map(nomChamp) }, currentDocument: quand ? { updateTime: quand } : { exists: true } }; }
  set(o, opt) { ecrire([this.ecritureSet(o, opt)]); }
  update(o) { ecrire([this.ecritureUpdate(o)]); }
  delete() { ecrire([{ delete: this.nom }]); }
}
const OPS = { '==': 'EQUAL', '>=': 'GREATER_THAN_OR_EQUAL', '>': 'GREATER_THAN', '<=': 'LESS_THAN_OR_EQUAL', '<': 'LESS_THAN', in: 'IN' };
class Requete {
  constructor(chemin, filtres = [], max = 0) { this.path = chemin; this.filtres = filtres; this.max = max; }
  where(k, op, v) { return new Requete(this.path, [...this.filtres, { fieldFilter: { field: { fieldPath: nomChamp(k) }, op: OPS[op], value: coder(v) } }], this.max); }
  limit(n) { return new Requete(this.path, this.filtres, n); }
  get() {
    const p = this.path.split('/'), id = p.pop(), f = this.filtres;
    const q = { from: [{ collectionId: id }] };
    if (f.length) q.where = f.length === 1 ? f[0] : { compositeFilter: { op: 'AND', filters: f } };
    if (this.max) q.limit = this.max;
    const docs = rest((p.length ? '/' + p.map(encodeURIComponent).join('/') : '') + ':runQuery', { structuredQuery: q }).filter((x) => x.document)
      .map((x) => new Instantane(new Doc(this.path + '/' + x.document.name.split('/').pop()), x.document));
    return { docs, size: docs.length, empty: !docs.length };
  }
}
class Collection extends Requete {
  doc(id) { return new Doc(this.path + '/' + (id || Utilities.getUuid().replace(/-/g, '').slice(0, 20))); }
  add(o) { const r = this.doc(); ecrire([{ update: { name: r.nom, fields: champs(o) }, currentDocument: { exists: false } }]); return r; }
}
const base = {
  collection: (n) => new Collection(n),
  doc: (p) => new Doc(p),
  // Chaque document lu dans la transaction doit être resté le même au moment d'écrire ; sinon on recommence.
  runTransaction(f) {
    for (let essai = 0; ; essai++) {
      const lus = {}, writes = [];
      const r = f({ get: (ref) => { const s = ref.get(); lus[ref.path] = s; return s; }, update: (ref, o) => { writes.push(ref.ecritureUpdate(o, lus[ref.path] && lus[ref.path].d.updateTime)); } });
      if (!writes.length) return r;
      try { ecrire(writes); return r; } catch (e) { if (!e.conflit || essai >= 4) throw e; }
    }
  },
  recursiveDelete(ref) {
    const ids = rest('/' + ref.path.split('/').map(encodeURIComponent).join('/') + ':listCollectionIds', { pageSize: 100 }).collectionIds || [];
    ids.forEach((c) => ref.collection(c).get().docs.forEach((d) => base.recursiveDelete(d.ref)));
    ref.delete();
  }
};
export const getFirestore = () => base;
