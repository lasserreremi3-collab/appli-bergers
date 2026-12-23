// Faux Firestore en mémoire pour la démo (rien n'est envoyé nulle part). Gardé dans le navigateur (localStorage).
import { seed } from './seed.js';
export class Timestamp {
  constructor(ms) { this._ms = ms; }
  toDate() { return new Date(this._ms); }
  toMillis() { return this._ms; }
  get seconds() { return Math.floor(this._ms / 1000); }
  static fromDate(d) { return new Timestamp(new Date(d).getTime()); }
  static now() { return new Timestamp(Date.now()); }
}
const CLE = 'bergers-demo-coach-v1';
const enc = (v) => JSON.stringify(v, function (k, x) { const o = this[k]; return o instanceof Timestamp ? { __ts: o._ms } : o instanceof Date ? { __ts: o.getTime() } : x; });
const dec = (s) => JSON.parse(s, (k, x) => (x && typeof x === 'object' && '__ts' in x ? new Timestamp(x.__ts) : x));
let store;
try { store = dec(localStorage.getItem(CLE) || 'null'); } catch { store = null; }
if (!store) store = dec(enc(seed(Timestamp)));
const garder = () => { try { localStorage.setItem(CLE, enc(store)); } catch { /* plein */ } };
export const reinitialiserDemo = () => { try { localStorage.removeItem(CLE); } catch {} location.hash = '#entraineur'; location.reload(); };
const copie = (v) => (v == null ? v : dec(enc(v)));
const ecoutes = new Set();
const prevenir = () => { garder(); setTimeout(() => ecoutes.forEach((f) => f()), 0); };
const chemin = (segs) => segs.flatMap((s) => String(s).split('/')).filter(Boolean).join('/');
let n = 0;
const autoId = () => 'd' + Date.now().toString(36) + (n++).toString(36);
export const getFirestore = () => ({ demo: true });
export const connectFirestoreEmulator = () => {};
export function collection(base, ...segs) { return { type: 'coll', path: chemin([base && base.path ? base.path : '', ...segs]) }; }
export function doc(base, ...segs) {
  if (base && base.type === 'coll' && !segs.length) segs = [autoId()];
  const p = chemin([base && base.path ? base.path : '', ...segs]);
  return { type: 'doc', path: p, id: p.split('/').pop() };
}
const snapDoc = (p) => ({ id: p.split('/').pop(), ref: { type: 'doc', path: p, id: p.split('/').pop() }, exists: () => p in store, data: () => copie(store[p]) });
export const where = (f, op, v) => ({ k: 'where', f, op, v });
export const orderBy = (f, dir = 'asc') => ({ k: 'order', f, dir });
export const limit = (nb) => ({ k: 'limit', nb });
export const query = (c, ...cons) => ({ type: 'query', path: c.path, cons });
const val = (o, f) => f.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
const num = (x) => (x instanceof Timestamp ? x._ms : x);
function lister(q) {
  const pref = q.path + '/';
  let docs = Object.keys(store).filter((p) => p.startsWith(pref) && !p.slice(pref.length).includes('/'));
  for (const c of q.cons || []) {
    if (c.k === 'where') docs = docs.filter((p) => { const x = num(val(store[p], c.f)), v = num(c.v);
      switch (c.op) { case '==': return x === v; case '!=': return x !== v; case 'in': return v.includes(x); case 'array-contains': return (x || []).includes(v); case 'array-contains-any': return (x || []).some((y) => v.includes(y)); case '>=': return x >= v; case '>': return x > v; case '<=': return x <= v; case '<': return x < v; default: return true; } });
    if (c.k === 'order') docs.sort((a, b) => { const x = num(val(store[a], c.f)), y = num(val(store[b], c.f)); return (x > y ? 1 : x < y ? -1 : 0) * (c.dir === 'desc' ? -1 : 1); });
    if (c.k === 'limit') docs = docs.slice(0, c.nb);
  }
  const l = docs.map(snapDoc);
  return { docs: l, size: l.length, empty: !l.length, forEach: (f) => l.forEach(f) };
}
export async function getDoc(r) { return snapDoc(r.path); }
export async function getDocs(q) { return lister(q.type === 'coll' ? { path: q.path, cons: [] } : q); }
const fusion = (a, b) => { const o = { ...(a || {}) }; for (let [k, v] of Object.entries(b)) {
  if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Timestamp) && !('__inc' in v)) { if (Object.values(v).some((x) => x && x.__inc != null)) v = fusion(o[k], v); }
  if (v && v.__inc != null) v = (Number(o[k]) || 0) + v.__inc; if (k.includes('.')) { const ks = k.split('.'); let t = o; ks.slice(0, -1).forEach((x) => { t[x] = { ...(t[x] || {}) }; t = t[x]; }); t[ks[ks.length - 1]] = v; } else o[k] = v; } return o; };
export async function setDoc(r, data, opts) { store[r.path] = copie(opts && opts.merge ? fusion(store[r.path], data) : data); prevenir(); }
export async function updateDoc(r, data) { if (!(r.path in store)) throw Object.assign(new Error('not-found'), { code: 'not-found' }); store[r.path] = copie(fusion(store[r.path], data)); prevenir(); }
export async function deleteDoc(r) { delete store[r.path]; prevenir(); }
export async function addDoc(c, data) { const r = doc(c); await setDoc(r, data); return r; }
export function writeBatch() {
  const ops = [];
  return { set: (r, d) => ops.push(() => setDoc(r, d)), delete: (r) => ops.push(() => deleteDoc(r)), commit: async () => { for (const f of ops) await f(); } };
}
export const serverTimestamp = () => Timestamp.now();
export const increment = (n) => ({ __inc: n });
export function onSnapshot(r, ok) {
  const f = () => { try { ok(r.type === 'doc' ? snapDoc(r.path) : lister(r.type === 'coll' ? { path: r.path, cons: [] } : r)); } catch (e) { console.error(e); } };
  setTimeout(f, 0); ecoutes.add(f);
  return () => ecoutes.delete(f);
}
