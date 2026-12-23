// Mini-appli Trésorerie : lien entre l'appli et le fichier Google Sheets « Trésorerie 2026/2027 Bergers ».
// Lancée toutes les 5 minutes avec la synchro agenda (GitHub Actions, compte de service Firebase éditeur du fichier).
// Si la synchro rapide (apps-script/synchro, même traitement) est installée et vivante, elle s'en charge et ce script passe son tour.
//  1. écrit dans l'onglet Détail les opérations saisies dans l'appli (collection tresoOps, statut pending) ;
//  2. recopie le fichier (Détail A:K, Budget A:F, Synthèse I:N, listes déroulantes) dans tresorerie/sheet,
//     seulement quand quelque chose a changé (offre gratuite Firestore).
// Onglet Détail : A Date, B Nature, C Affectation globale, D Affectation détail, E Type évènement,
//                 F Débit, G Crédit, H Solde (formule), I Pointage banque, J Commentaire, K Action.
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';

const ID = process.env.TRESO_SHEET_ID || '170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs';
const BASE = process.env.SHEETS_API_BASE || 'https://sheets.googleapis.com/v4/spreadsheets';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
const DETAIL = 'Détail';

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.SHEETS_FAKE_TOKEN || null;
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}
async function api(chemin, { method = 'GET', body } = {}) {
  const r = await fetch(BASE + '/' + ID + chemin, {
    method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google Sheets ${r.status} : ${(j.error && j.error.message) || ''}`);
  return j;
}
const plage = (onglet, a1) => encodeURIComponent(`'${onglet}'!${a1}`);
async function lire(onglet, a1, rendu = 'UNFORMATTED_VALUE') {
  const j = await api(`/values/${plage(onglet, a1)}?valueRenderOption=${rendu}&dateTimeRenderOption=SERIAL_NUMBER`);
  return j.values || [];
}

// Texte saisi : jamais interprété comme une formule.
const texte = (v) => { const s = String(v ?? '').trim().slice(0, 500); return /^[=+\-@]/.test(s) ? "'" + s : s; };
const montant = (v) => { if (v === '' || v == null) return ''; const n = Number(String(v).replace(/\s|€/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : ''; };
const dateIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const derniereLigne = (rows) => { let n = 1; rows.forEach((r, i) => { if (r && (String(r[0] ?? '') !== '' || String(r[1] ?? '').trim() !== '')) n = i + 1; }); return n; };
const formuleSolde = (n) => `=H${n - 1}-F${n}+G${n}`;

async function ecrireOperation(op, idOnglet) {
  const rows = await lire(DETAIL, 'A1:B3000');
  const ligneAD = (n) => [dateIso(op.date), texte(op.nature), texte(op.budget), texte(op.compta), texte(op.event), montant(op.debit), montant(op.credit)];
  const ligneIK = () => [texte(op.pointage), texte(op.comment), texte(op.action)];
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n < 2 || n > rows.length) throw new Error('ligne introuvable');
    if (String(rows[n - 1][1] ?? '').trim() !== String(op.expect ?? '').trim()) throw new Error('la ligne a changé dans le fichier, rien n’a été modifié');
    return n;
  };
  if (!op.nature && op.kind !== 'delete') throw new Error('nature manquante');
  if (op.kind === 'add') {
    if (!montant(op.debit) && !montant(op.credit)) throw new Error('montant manquant');
    const n = derniereLigne(rows) + 1;
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [
      { range: `'${DETAIL}'!A${n}:K${n}`, values: [[...ligneAD(n), n > 2 ? formuleSolde(n) : '=G2-F2', ...ligneIK()]] }
    ] } });
    return n;
  }
  if (op.kind === 'edit') {
    const n = verifier();
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [
      { range: `'${DETAIL}'!A${n}:G${n}`, values: [ligneAD(n)] }, { range: `'${DETAIL}'!I${n}:K${n}`, values: [ligneIK()] }
    ] } });
    return n;
  }
  if (op.kind === 'delete') {
    const n = verifier();
    await api(':batchUpdate', { method: 'POST', body: { requests: [{ deleteDimension: { range: { sheetId: idOnglet, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }] } });
    // La ligne suivante remonte : sa formule de solde doit repartir de la ligne du dessus.
    if (n > 2 && n <= derniereLigne(rows) - 1) {
      await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [{ range: `'${DETAIL}'!H${n}`, values: [[formuleSolde(n)]] }] } });
    }
    return n;
  }
  throw new Error('type d’opération inconnu');
}

async function listes() {
  const j = await api(`?ranges=${plage(DETAIL, 'A2:K2')}&fields=sheets.data.rowData.values.dataValidation`);
  const cellules = j.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values || [];
  const out = {};
  for (let i = 0; i < cellules.length; i++) {
    const c = cellules[i]?.dataValidation?.condition;
    if (!c) continue;
    if (c.type === 'ONE_OF_LIST') out[i] = (c.values || []).map((v) => String(v.userEnteredValue || '').trim()).filter(Boolean);
    else if (c.type === 'ONE_OF_RANGE') {
      const ref = String(c.values?.[0]?.userEnteredValue || '').replace(/^=/, '');
      const m = ref.match(/^'?(.+?)'?!(.+)$/);
      if (m) out[i] = (await lire(m[1], m[2], 'FORMATTED_VALUE')).flat().map((v) => String(v).trim()).filter(Boolean);
    }
  }
  return out;
}

// La synchro rapide note l'heure de chaque passage (au moins toutes les 30 min). Sans nouvelle depuis 75 min, on reprend la main.
export const relaisVivant = (r, maintenant = Date.now()) => !!(r && r.battement && r.battement.toMillis && maintenant - r.battement.toMillis() < 75 * 60e3);

export async function synchroniserTresorerie() {
  if (relaisVivant((await db.collection('tresorerie').doc('relais').get()).data())) return { relais: true };
  const ref = db.collection('tresorerie').doc('sheet');
  const ouvertes = (await db.collection('tresoOps').where('status', 'in', ['pending', 'encours']).get()).docs;
  // Un passage a été coupé au milieu : on ne sait pas si la ligne est écrite, donc on ne la réécrit pas.
  for (const d of ouvertes) if (d.data().status === 'encours' && Date.now() - d.updateTime.toMillis() > 10 * 60e3) await d.ref.update({ status: 'erreur', error: 'synchro interrompue : vérifiez dans le fichier', faitLe: Timestamp.now() });
  const enAttente = ouvertes.filter((d) => d.data().status === 'pending')
    .sort((a, b) => String(a.data().at).localeCompare(String(b.data().at)));
  let ecrites = 0;
  if (enAttente.length) {
    const meta = await api('?fields=sheets.properties(title,sheetId)');
    const onglet = (meta.sheets || []).find((s) => s.properties.title === DETAIL);
    for (const d of enAttente) {
      // Réserve la demande : pas de ligne en double si la synchro rapide démarre au même moment.
      const prise = await db.runTransaction(async (tx) => { const x = await tx.get(d.ref); if (x.data().status !== 'pending') return false; tx.update(d.ref, { status: 'encours' }); return true; });
      if (!prise) continue;
      try {
        const ligne = await ecrireOperation(d.data(), onglet ? onglet.properties.sheetId : 0);
        await d.ref.update({ status: 'ok', ligne, faitLe: Timestamp.now() });
        ecrites++;
      } catch (e) {
        await d.ref.update({ status: 'erreur', error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() });
      }
    }
  }
  const [rows, budget, synthese, lst] = await Promise.all([
    lire(DETAIL, 'A1:K3000'), lire('Budget', 'A1:F60'), lire('Synthèse', 'I1:N60'), listes()
  ]);
  const data = { rows: JSON.stringify(rows), budget: JSON.stringify(budget), synthese: JSON.stringify(synthese), lists: JSON.stringify(lst) };
  const empreinte = createHash('sha1').update(JSON.stringify(data)).digest('hex');
  const avant = await ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte;
  if (change) await ref.set({ ...data, empreinte, at: new Date().toISOString(), majLe: Timestamp.now(), error: null });
  else await ref.update({ at: new Date().toISOString() });
  return { lignes: Math.max(0, rows.length - 1), ecrites, erreurs: enAttente.length - ecrites, change };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniserTresorerie()
    .then((s) => { console.log('Trésorerie synchronisée', JSON.stringify(s)); process.exit(0); })
    .catch(async (e) => {
      console.error(e.message || e);
      try { await db.collection('tresorerie').doc('sheet').set({ error: String(e.message || e).slice(0, 300) }, { merge: true }); } catch {}
      process.exit(1);
    });
}
