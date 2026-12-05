// Mini-appli « Échasses » de la commission Matériel (demande de Rémi) : lien entre l'appli et le fichier Google Sheets des échasses.
// Le lien du fichier est collé dans l'appli (echasses/conf) : il n'est jamais écrit dans ce dépôt public.
// Toutes les 5 minutes : applique les demandes faites dans l'appli (echassesOps : modifier des cases, ajouter, supprimer une ligne),
// puis recopie le fichier dans echasses/fichier. Une modification faite dans le fichier arrive donc dans l'appli en 5 minutes au plus.
// Les journaux ne montrent que des nombres (dépôt public).
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';
import { idDuLien, colonne, ligneEntete } from './sync-adherents.mjs';

const BASE = process.env.SHEETS_API_BASE || 'https://sheets.googleapis.com/v4/spreadsheets';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.SHEETS_FAKE_TOKEN || null, ID = '';
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}
async function api(chemin, { method = 'GET', body } = {}) {
  const r = await fetch(BASE + '/' + ID + chemin, { method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || '';
    if (/not supported for this document/i.test(m)) throw new Error('Le fichier est au format Excel : ouvrez-le puis Fichier › Enregistrer au format Google Sheets, et collez le lien du nouveau fichier.');
    if (r.status === 403) throw new Error('Le fichier n’est pas partagé avec l’appli (en Éditeur).');
    if (r.status === 404) throw new Error('Fichier introuvable : vérifiez le lien.');
    throw new Error(`Google Sheets ${r.status} : ${m}`);
  }
  return j;
}
const t = (v) => String(v ?? '').trim();
const vide = (r) => !r || r.every((c) => t(c) === '');
const texte = (v) => { const s = t(v).slice(0, 300); return /^[=+\-@]/.test(s) ? "'" + s : s; };
const plage = (o, a1) => encodeURIComponent(`'${o}'!${a1}`);
export const cleEch = (r) => (r || []).map(t).join('|').replace(/\|+$/, '');
const gidDuLien = (l) => { const m = String(l || '').match(/[#&?]gid=(\d+)/); return m ? Number(m[1]) : null; };
async function lireTout(o) { return (await api(`/values/${plage(o, 'A1:AZ3000')}?valueRenderOption=FORMATTED_VALUE`)).values || []; }
async function listes(o, hdr) {
  const j = await api(`?ranges=${plage(o, `A${hdr + 2}:AZ${hdr + 8}`)}&fields=sheets.data.rowData.values.dataValidation`);
  const opt = {}, cases = new Set();
  for (const l of j.sheets?.[0]?.data?.[0]?.rowData || []) (l.values || []).forEach((v, i) => {
    const c = v?.dataValidation?.condition;
    if (!c || opt[i] || cases.has(i)) return;
    if (c.type === 'BOOLEAN') cases.add(i);
    else if (c.type === 'ONE_OF_LIST') opt[i] = (c.values || []).map((x) => t(x.userEnteredValue)).filter(Boolean);
    else if (c.type === 'ONE_OF_RANGE') opt[i] = { ref: t(c.values?.[0]?.userEnteredValue).replace(/^=/, '') };
  });
  for (const [i, o2] of Object.entries(opt)) {
    if (Array.isArray(o2)) continue;
    const m = o2.ref.match(/^'?(.+?)'?!(.+)$/);
    try { opt[i] = m ? (((await api(`/values/${plage(m[1], m[2])}?valueRenderOption=FORMATTED_VALUE`)).values) || []).flat().map(t).filter(Boolean) : []; } catch { opt[i] = []; }
    if (!opt[i].length) delete opt[i];
  }
  return { options: opt, cases: [...cases] };
}
async function appliquer(op, { onglet, sheetId }) {
  const rows = await lireTout(onglet), hdr = ligneEntete(rows), n0 = fusionEntetes(rows, hdr).entetes.length;
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n <= hdr + 1 || n > rows.length) throw new Error('ligne introuvable');
    if (cleEch(rows[n - 1]) !== t(op.expect)) throw new Error('la ligne a changé dans le fichier, rien n’a été modifié');
    return n;
  };
  if (op.kind === 'set') {
    const n = verifier(), data = Object.entries(op.cells || {}).filter(([i]) => Number(i) >= 0 && Number(i) < Math.max(n0, 52))
      .map(([i, v]) => ({ range: `'${onglet}'!${colonne(Number(i))}${n}`, values: [[texte(v)]] }));
    if (!data.length) throw new Error('rien à modifier');
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
    return n;
  }
  if (op.kind === 'add') {
    const vals = (Array.isArray(op.vals) ? op.vals : []).slice(0, Math.max(n0, 1)).map(texte);
    if (!vals.some(Boolean)) throw new Error('ligne vide');
    while (vals.length && vals[vals.length - 1] === '') vals.pop();
    let n = hdr + 2; rows.forEach((r, i) => { if (i > hdr && !vide(r)) n = i + 2; });
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [{ range: `'${onglet}'!A${n}:${colonne(vals.length - 1)}${n}`, values: [vals] }] } });
    return n;
  }
  if (op.kind === 'delete') {
    const n = verifier();
    await api(':batchUpdate', { method: 'POST', body: { requests: [{ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }] } });
    return n;
  }
  throw new Error('type de demande inconnu');
}
// En-têtes sur deux lignes (ex. costumes : « JUPE | | | TABLIER… » puis « COULEUR | NBRE PLIS | … ») : fusionnés en « JUPE · COULEUR ».
const estNombre = (v) => /^[\d\s.,?/-]+$/.test(t(v));
export function fusionEntetes(rows, hdr) {
  const H = (rows[hdr] || []).map(t), S = (rows[hdr + 1] || []).map(t);
  const n = Math.max(H.length, S.length), remplisS = S.filter(Boolean);
  const videsH = Array.from({ length: n }, (_, i) => i).filter((i) => !H[i]);
  const sousTitres = remplisS.length >= 3 && videsH.length >= 1 && videsH.filter((i) => S[i]).length >= Math.ceil(videsH.length / 2)
    && remplisS.filter((v) => !estNombre(v)).length >= remplisS.length * 0.7 && remplisS.every((v) => v.length <= 30);
  if (!sousTitres) return { entetes: H, debut: hdr + 1 };
  let groupe = '';
  const entetes = Array.from({ length: n }, (_, i) => { if (H[i]) groupe = H[i]; return S[i] ? (groupe && groupe !== S[i] ? groupe + ' · ' + S[i] : S[i]) : H[i]; });
  return { entetes, debut: hdr + 2 };
}
// Même mini-appli pour les costumes (commission Costumes) : même fichier que les échasses par défaut, onglet « costume » ou 2e onglet.
export const INVENTAIRES = {
  echasses: { coll: 'echasses', ops: 'echassesOps', nomOnglet: /[ée]chasse/i, rang: 0, nom: 'Échasses' },
  costumes: { coll: 'costumes', ops: 'costumesOps', nomOnglet: /costume|tenue/i, sauf: /gar[çc]on/i, rang: 1, nom: 'Costumes', lienDe: ['echasses'] },
  // Costumes garçon (demande de Rémi) : onglet « Costume garçon » du même fichier, créé s'il n'existe pas.
  costumesGarcon: { coll: 'costumesGarcon', ops: 'costumesGarconOps', nomOnglet: /gar[çc]on/i, nom: 'Costumes garçon', lienDe: ['costumes', 'echasses'],
    creer: { titre: 'Costume garçon', entetes: ['N°', 'Attribué à', 'Béret', 'Gilet', 'Guêtres (n°)', 'Pantalon', 'Chemise', 'Statut'] } }
};
const ongletDe = (ps, cfg) => ps.find((x) => cfg.nomOnglet.test(x.title) && !(cfg.sauf && cfg.sauf.test(x.title))) || (cfg.rang != null ? ps[cfg.rang] || ps[0] : null);
export function choisirOngletInv(ps, gid, cfg) {
  return ps.find((x) => gid != null && x.sheetId === gid) || ongletDe(ps, cfg);
}
export async function synchroniserInventaire(cfg) {
  const conf = (await db.collection(cfg.coll).doc('conf').get()).data() || {};
  let lien = conf.lien || '';
  for (const de of cfg.lienDe || []) { if (idDuLien(lien)) break; lien = ((await db.collection(de).doc('conf').get()).data() || {}).lien || ''; }
  ID = idDuLien(lien);
  if (!ID) return { relie: false };
  const meta = await api('?fields=properties.title,sheets.properties(title,sheetId)');
  let ps = (meta.sheets || []).map((s) => s.properties);
  if (cfg.creer && !ps.some((x) => cfg.nomOnglet.test(x.title))) {
    // Onglet manquant : créé avec ses titres de colonnes (une seule fois).
    await api(':batchUpdate', { method: 'POST', body: { requests: [{ addSheet: { properties: { title: cfg.creer.titre } } }] } });
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [{ range: `'${cfg.creer.titre}'!A1:${colonne(cfg.creer.entetes.length - 1)}1`, values: [cfg.creer.entetes] }] } });
    ps = ((await api('?fields=sheets.properties(title,sheetId)')).sheets || []).map((s) => s.properties);
  }
  // Le lien des costumes peut venir des échasses : on ne suit son onglet (#gid) que s'il a été collé pour les costumes.
  const gid = conf.lien ? gidDuLien(conf.lien) : null;
  const p = cfg.lienDe && !conf.lien ? ongletDe(ps, cfg) : choisirOngletInv(ps, gid, cfg);
  if (!p) throw new Error('Le fichier n’a pas d’onglet.');
  const ctx = { onglet: p.title, sheetId: p.sheetId };
  const ops = (await db.collection(cfg.ops).where('status', '==', 'pending').get()).docs.sort((a, b) => String(a.data().at).localeCompare(String(b.data().at)));
  let faites = 0;
  for (const d of ops) {
    // Réservée d'abord (une autre synchro lancée en même temps ne la refait pas).
    const prise = await db.runTransaction(async (tx) => { const x = await tx.get(d.ref); if (x.data().status !== 'pending') return false; tx.update(d.ref, { status: 'encours' }); return true; });
    if (!prise) continue;
    try { const ligne = await appliquer(d.data(), ctx); await d.ref.update({ status: 'ok', ligne, faitLe: Timestamp.now() }); faites++; }
    catch (e) { await d.ref.update({ status: 'erreur', error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() }); }
  }
  const rows = await lireTout(ctx.onglet), hdr = ligneEntete(rows), fu = fusionEntetes(rows, hdr), lst = await listes(ctx.onglet, fu.debut - 1);
  const lignes = []; rows.forEach((r, i) => { if (i >= fu.debut && !vide(r)) lignes.push([i + 1, ...r.map(t)]); });
  const data = { entetes: JSON.stringify(fu.entetes), lignes: JSON.stringify(lignes), options: JSON.stringify(lst.options), cases: lst.cases, onglet: ctx.onglet, titre: t(meta.properties && meta.properties.title), lienUtilise: lien };
  const empreinte = createHash('sha1').update(JSON.stringify(data)).digest('hex');
  const ref = db.collection(cfg.coll).doc('fichier'), avant = await ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte || !!avant.data().error;
  if (change) await ref.set({ ...data, empreinte, at: new Date().toISOString(), majLe: Timestamp.now(), error: null });
  else await ref.update({ at: new Date().toISOString() });
  return { relie: true, lignes: lignes.length, faites, erreurs: ops.length - faites, change };
}
export const synchroniserEchasses = () => synchroniserInventaire(INVENTAIRES.echasses);
export const synchroniserCostumes = () => synchroniserInventaire(INVENTAIRES.costumes);
if (import.meta.url === `file://${process.argv[1]}`) {
  let code = 0;
  for (const cfg of Object.values(INVENTAIRES)) {
    try { console.log(cfg.nom, JSON.stringify(await synchroniserInventaire(cfg))); }
    catch (e) {
      code = 1; console.error(cfg.nom + ' : échec');
      try { await db.collection(cfg.coll).doc('fichier').set({ error: String(e.message || e).slice(0, 300), at: new Date().toISOString() }, { merge: true }); } catch {}
    }
  }
  process.exit(code);
}
