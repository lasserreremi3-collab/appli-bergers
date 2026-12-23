// Anciennes saisons de la « Participation des membres » : copie, dans Firestore (présidence seulement),
// les Google Sheets dont la présidence a collé le lien (presidence/archives.sources).
// Dépôt public : le journal n'affiche que des nombres, jamais de noms ni de contenu.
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
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}
async function api(chemin) {
  const r = await fetch(BASE + chemin, { headers: { Authorization: 'Bearer ' + (await token()) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error('Google Sheets ' + r.status); e.code = r.status; throw e; }
  return j;
}
export const idFeuille = (v) => { const m = String(v || '').match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/); return m ? m[1] : /^[A-Za-z0-9_-]{20,}$/.test(String(v || '').trim()) ? String(v).trim() : ''; };
export const saisonDe = (...textes) => {
  for (const t of textes) {
    const s = String(t || '');
    let m = s.match(/(20\d\d)\s*[-/_ ]\s*(20\d\d)/); if (m && Number(m[2]) === Number(m[1]) + 1) return `${m[1]}-${m[2]}`;
    m = s.match(/(20\d\d)\s*[-/_ ]\s*(\d\d)(?!\d)/); if (m && Number(m[2]) === (Number(m[1]) + 1) % 100) return `${m[1]}-${Number(m[1]) + 1}`;
  }
  return '';
};

export async function main() {
  const conf = (await db.doc('presidence/archives').get()).data() || {};
  const sources = (conf.sources || []).map(idFeuille).filter(Boolean).slice(0, 10);
  const etat = {}, stats = { sources: sources.length, ok: 0, erreurs: 0, ecrits: 0 };
  for (const id of sources) {
    const k = createHash('sha1').update(id).digest('hex').slice(0, 16);
    try {
      const meta = await api(`/${id}?fields=properties.title,sheets.properties.title`);
      const noms = (meta.sheets || []).map((x) => x.properties.title).slice(0, 12);
      const plages = noms.map((n) => 'ranges=' + encodeURIComponent(`'${n}'!A1:Z300`)).join('&');
      const vals = noms.length ? await api(`/${id}/values:batchGet?${plages}&valueRenderOption=FORMATTED_VALUE`) : { valueRanges: [] };
      const onglets = noms.map((n, i) => ({ nom: n, valeurs: JSON.stringify(((vals.valueRanges || [])[i] || {}).values || []) }));
      const titre = (meta.properties && meta.properties.title) || 'Ancienne saison';
      const debut = onglets.map((o) => JSON.parse(o.valeurs).slice(0, 5).flat().join(' ')).join(' ');
      const saison = saisonDe(titre, ...noms, debut);
      const empreinte = createHash('sha1').update(JSON.stringify([titre, saison, onglets])).digest('hex');
      const ref = db.doc('presidence/archive_' + k);
      const avant = await ref.get();
      if (!avant.exists || avant.data().empreinte !== empreinte) { await ref.set({ source: id, titre, saison, onglets, empreinte, maj: Timestamp.now() }); stats.ecrits++; }
      etat[k] = { ok: true, saison };
      stats.ok++;
    } catch (e) {
      etat[k] = { ok: false, code: e.code || 0 };
      stats.erreurs++;
    }
  }
  await db.doc('presidence/archives').set({ etat, verifieLe: Timestamp.now() }, { merge: true });
  console.log('Anciennes saisons', JSON.stringify(stats));
}
if (process.argv[1] && process.argv[1].endsWith('import-archives.mjs')) main().catch((e) => { console.log('Anciennes saisons : échec', e.code || ''); process.exit(1); });
