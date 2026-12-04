// Mini-appli « Membres du fichier » (demande de Rémi) : lien entre l'appli et le fichier Google Sheets des membres.
// Le lien du fichier est collé dans l'appli (adherents/conf) : il n'est jamais écrit dans ce dépôt public.
// Lancée toutes les 5 minutes avec les autres synchros (compte de service Firebase, éditeur du fichier) :
//  1. applique les demandes faites dans l'appli (collection adherentsOps, statut pending) :
//     ajouter une ligne, supprimer une ligne, cocher / décocher la cotisation (colonne existante ou créée) ;
//  2. recopie l'onglet des membres (en-têtes, lignes, listes déroulantes) dans adherents/fichier,
//     seulement quand quelque chose a changé (offre gratuite Firestore).
// Les journaux ne montrent que des nombres, jamais de noms (dépôt public).
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';

const BASE = process.env.SHEETS_API_BASE || 'https://sheets.googleapis.com/v4/spreadsheets';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.SHEETS_FAKE_TOKEN || null;
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}
let ID = '';
async function api(chemin, { method = 'GET', body } = {}) {
  const r = await fetch(BASE + '/' + ID + chemin, {
    method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || '';
    if (/not supported for this document/i.test(m)) throw new Error('Le fichier est encore au format Excel : ouvrez-le puis Fichier › Enregistrer au format Google Sheets, et collez le lien du nouveau fichier.');
    if (r.status === 403) throw new Error('Le fichier n’est pas partagé avec l’appli (en Éditeur).');
    if (r.status === 404) throw new Error('Fichier introuvable : vérifiez le lien.');
    throw new Error(`Google Sheets ${r.status} : ${m}`);
  }
  return j;
}

export const idDuLien = (l) => { const s = String(l || '').trim(); const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/); return m ? m[1] : (/^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : ''); };
export const colonne = (i) => { let s = ''; i += 1; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
const t = (v) => String(v ?? '').trim();
const vide = (r) => !r || r.every((c) => t(c) === '');
const texte = (v) => { const s = t(v).slice(0, 300); return /^[=+\-@]/.test(s) ? "'" + s : s; };
const plage = (onglet, a1) => encodeURIComponent(`'${onglet}'!${a1}`);
export function saison(d = new Date()) { const a = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1; return `${a}-${a + 1}`; }
// Une cellule de cotisation compte comme payée si elle n'est ni vide ni « non / à payer / faux / 0 ».
export const estPaye = (v) => { const s = t(v).toLowerCase(); return !!s && !/^(non|no|n|false|faux|0|0[.,]0+|-|—|✗|❌)$|^non\b|impay|à payer|a payer|attente|relanc/.test(s); };
// La ligne d'en-têtes : la première, parmi les 15 premières, qui a au moins deux cases remplies.
export function ligneEntete(rows) { for (let i = 0; i < Math.min(15, rows.length); i++) if ((rows[i] || []).filter((c) => t(c)).length >= 2) return i; return 0; }
// La colonne de cotisation : un en-tête qui contient « cotis » (de préférence celui de la saison en cours).
export function colonneCotis(entetes, s = saison()) {
  const c = entetes.map((e, i) => [t(e).toLowerCase(), i]).filter(([e]) => e.includes('cotis'));
  if (!c.length) return -1;
  const an = s.slice(0, 4), an2 = s.slice(5), a = an.slice(2), b = an2.slice(2);
  const formes = [an + '-' + an2, an + '/' + an2, an + ' - ' + an2, a + '-' + b, a + '/' + b];
  const bon = c.find(([e]) => formes.some((f) => e.includes(f)));
  return (bon || c[c.length - 1])[1];
}
// Clé de contrôle d'une ligne (toutes les cases sauf la cotisation) : on ne touche jamais une ligne qui a changé.
export const cleLigne = (r, cc) => (r || []).map((c, i) => (i === cc ? '' : t(c))).join('|').replace(/\|+$/, '');

function choisirOnglet(meta) {
  const s = (meta.sheets || []).map((x) => x.properties);
  return s.find((p) => /membre|adh[ée]rent|inscri/i.test(p.title)) || s[0];
}
async function lireTout(onglet) {
  const j = await api(`/values/${plage(onglet, 'A1:AZ3000')}?valueRenderOption=FORMATTED_VALUE`);
  return j.values || [];
}
async function listes(onglet, hdr) {
  const j = await api(`?ranges=${plage(onglet, `A${hdr + 2}:AZ${hdr + 8}`)}&fields=sheets.data.rowData.values.dataValidation`);
  const opt = {}, cases = new Set();
  for (const ligne of j.sheets?.[0]?.data?.[0]?.rowData || []) {
    (ligne.values || []).forEach((v, i) => {
      const c = v?.dataValidation?.condition;
      if (!c || opt[i] || cases.has(i)) return;
      if (c.type === 'BOOLEAN') cases.add(i);
      else if (c.type === 'ONE_OF_LIST') opt[i] = (c.values || []).map((x) => t(x.userEnteredValue)).filter(Boolean);
      else if (c.type === 'ONE_OF_RANGE') opt[i] = { ref: t(c.values?.[0]?.userEnteredValue).replace(/^=/, '') };
    });
  }
  for (const [i, o] of Object.entries(opt)) {
    if (Array.isArray(o)) continue;
    const m = o.ref.match(/^'?(.+?)'?!(.+)$/);
    try {
      opt[i] = m ? (((await api(`/values/${plage(m[1], m[2])}?valueRenderOption=FORMATTED_VALUE`)).values) || []).flat().map(t).filter(Boolean) : [];
    } catch { opt[i] = []; }
    if (!opt[i].length) delete opt[i];
  }
  return { options: opt, cases: [...cases] };
}
// Ce qu'on écrit pour « payée » / « pas payée », dans le même style que la colonne (case à cocher, Oui/Non, x, montant, date).
export function valeurCotis(payee, valeursColonne, estCase) {
  if (estCase) return payee ? 'TRUE' : 'FALSE';
  const v = valeursColonne.map(t).filter(Boolean);
  if (!payee) { const non = v.find((x) => !estPaye(x)); return non || ''; }
  const oui = v.filter(estPaye);
  if (!oui.length) return 'Oui';
  const freq = {}; oui.forEach((x) => { freq[x] = (freq[x] || 0) + 1; });
  const plus = Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0];
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(plus)) return new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  return plus;
}

async function appliquer(op, ctx) {
  const { onglet, sheetId } = ctx;
  const rows = await lireTout(onglet);
  const hdr = ligneEntete(rows), entetes = rows[hdr] || [];
  let cc = colonneCotis(entetes);
  const { cases } = await listes(onglet, hdr);
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n <= hdr + 1 || n > rows.length) throw new Error('ligne introuvable');
    if (cleLigne(rows[n - 1], cc) !== t(op.expect)) throw new Error('la ligne a changé dans le fichier, rien n’a été modifié');
    return n;
  };
  if (op.kind === 'add') {
    const vals = (Array.isArray(op.vals) ? op.vals : []).slice(0, Math.max(entetes.length, 1)).map(texte);
    if (!vals.some(Boolean) && op.payee == null) throw new Error('ligne vide');
    if (cc >= 0 && op.payee != null) vals[cc] = valeurCotis(!!op.payee, rows.slice(hdr + 1).map((r) => r[cc]), cases.includes(cc));
    let n = hdr + 2; rows.forEach((r, i) => { if (i > hdr && !vide(r)) n = i + 2; });
    while (vals.length && vals[vals.length - 1] === '') vals.pop();
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [{ range: `'${onglet}'!A${n}:${colonne(Math.max(vals.length - 1, 0))}${n}`, values: [vals] }] } });
    return n;
  }
  if (op.kind === 'delete') {
    const n = verifier();
    await api(':batchUpdate', { method: 'POST', body: { requests: [{ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }] } });
    return n;
  }
  if (op.kind === 'cotis') {
    const n = verifier();
    const data = [];
    if (cc < 0) {
      cc = entetes.length; while (cc > 0 && !t(entetes[cc - 1])) cc--;
      data.push({ range: `'${onglet}'!${colonne(cc)}${hdr + 1}`, values: [['Cotisation ' + saison()]] });
    }
    data.push({ range: `'${onglet}'!${colonne(cc)}${n}`, values: [[valeurCotis(!!op.payee, rows.slice(hdr + 1).map((r) => r[cc]), cases.includes(cc))]] });
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
    return n;
  }
  throw new Error('type de demande inconnu');
}

export async function synchroniserAdherents() {
  const conf = (await db.collection('adherents').doc('conf').get()).data() || {};
  ID = idDuLien(conf.lien);
  const ref = db.collection('adherents').doc('fichier');
  if (!ID) return { relie: false };
  const meta = await api('?fields=properties.title,sheets.properties(title,sheetId)');
  const p = choisirOnglet(meta);
  if (!p) throw new Error('Le fichier n’a pas d’onglet.');
  const ctx = { onglet: p.title, sheetId: p.sheetId };
  const enAttente = (await db.collection('adherentsOps').where('status', '==', 'pending').get()).docs
    .sort((a, b) => String(a.data().at).localeCompare(String(b.data().at)));
  let faites = 0;
  for (const d of enAttente) {
    try {
      const ligne = await appliquer(d.data(), ctx);
      await d.ref.update({ status: 'ok', ligne, faitLe: Timestamp.now() });
      faites++;
    } catch (e) {
      await d.ref.update({ status: 'erreur', error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() });
    }
  }
  const rows = await lireTout(ctx.onglet);
  const hdr = ligneEntete(rows), entetes = (rows[hdr] || []).map(t);
  const lst = await listes(ctx.onglet, hdr);
  const lignes = [];
  rows.forEach((r, i) => { if (i > hdr && !vide(r)) lignes.push([i + 1, ...r.map(t)]); });
  const data = {
    entetes: JSON.stringify(entetes), lignes: JSON.stringify(lignes), options: JSON.stringify(lst.options), cases: lst.cases,
    colCotis: colonneCotis(entetes), saison: saison(), onglet: ctx.onglet, titre: t(meta.properties && meta.properties.title), lienId: ID
  };
  const empreinte = createHash('sha1').update(JSON.stringify(data)).digest('hex');
  const avant = await ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte || !!avant.data().error;
  if (change) await ref.set({ ...data, empreinte, at: new Date().toISOString(), majLe: Timestamp.now(), error: null });
  else await ref.update({ at: new Date().toISOString() });
  return { relie: true, lignes: lignes.length, faites, erreurs: enAttente.length - faites, change };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniserAdherents()
    .then((s) => { console.log('Membres du fichier', JSON.stringify(s)); process.exit(0); })
    .catch(async (e) => {
      console.error('Membres du fichier : échec');
      try { await db.collection('adherents').doc('fichier').set({ error: String(e.message || e).slice(0, 300), at: new Date().toISOString() }, { merge: true }); } catch {}
      process.exit(1);
    });
}
