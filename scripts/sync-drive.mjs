// Copie automatique de l'arborescence du Drive du bureau dans l'appli (Espace Bureau).
// Lancée toutes les 5 minutes avec la synchro agenda. Le dossier Drive doit être partagé
// avec le compte de service Firebase (droit Lecteur suffit).
// L'arborescence est rangée dans quelques documents (config/drive, config/drive-1, -2…) pour rester dans les limites gratuites.
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';

const RACINE = process.env.DRIVE_FOLDER_ID || '1Lm26g9a79dZwJVv4RuJMbJb_mAV1Pe2z';
const BASE = process.env.DRIVE_API_BASE || 'https://www.googleapis.com/drive/v3';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
const MAX = 15000;
const PAR_DOC = 2500; // un document Firestore ne dépasse pas 1 Mo
const DOSSIER = 'application/vnd.google-apps.folder';
const RACCOURCI = 'application/vnd.google-apps.shortcut';

if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.DRIVE_FAKE_TOKEN || null;
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}

// Un dossier par demande : regrouper plusieurs dossiers (« … in parents or … ») fait oublier des fichiers à Google.
// Plusieurs demandes partent en même temps ; dans Apps Script, fetchEnsemble (apps-script/src/plateforme.js) s'en charge.
/* global fetchEnsemble */
const ensemble = (urls, options) => (typeof fetchEnsemble === 'function' ? fetchEnsemble(urls, options) : Promise.all(urls.map((u) => fetch(u, options))));
const LOT = typeof fetchEnsemble === 'function' ? 40 : 8;
// Contenu de plusieurs dossiers, dans le même ordre que la demande.
async function lister(parents) {
  const out = parents.map(() => []);
  let reste = parents.map((parent, k) => ({ parent, k, page: '' }));
  while (reste.length) {
    const urls = reste.map(({ parent, page }) => {
      const p = new URLSearchParams({
        q: `'${parent}' in parents and trashed = false`,
        fields: 'nextPageToken, files(id, name, mimeType, modifiedTime, lastModifyingUser(displayName), shortcutDetails(targetId, targetMimeType))',
        pageSize: '1000', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', orderBy: 'folder, name'
      });
      if (page) p.set('pageToken', page);
      return `${BASE}/files?${p}`;
    });
    const reponses = await ensemble(urls, { headers: { Authorization: 'Bearer ' + (await token()) } }), suite = [];
    for (let i = 0; i < reponses.length; i++) {
      const r = reponses[i], j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Google Drive ${r.status} : ${(j.error && j.error.message) || ''}`);
      out[reste[i].k].push(...(j.files || []));
      if (j.nextPageToken) suite.push({ ...reste[i], page: j.nextPageToken });
    }
    reste = suite;
  }
  return out;
}

export async function synchroniserDrive() {
  const items = [];
  const vus = new Set([RACINE]);
  const file = [{ id: RACINE, profondeur: 0 }];
  while (file.length && items.length < MAX) {
    const lot = file.splice(0, LOT);
    const resultats = await lister(lot.map((x) => x.id));
    lot.forEach(({ id: parent, profondeur }, k) => {
      for (const f of resultats[k]) {
        if (items.length >= MAX) break;
        const cible = f.mimeType === RACCOURCI && f.shortcutDetails ? f.shortcutDetails : null;
        const mime = cible ? cible.targetMimeType : f.mimeType;
        const item = {
          i: f.id, n: String(f.name || '').slice(0, 200), p: parent, m: mime,
          t: String(f.modifiedTime || '').slice(0, 16), u: (f.lastModifyingUser && f.lastModifyingUser.displayName) || ''
        };
        items.push(item);
        const idDossier = cible ? cible.targetId : f.id;
        if (mime === DOSSIER && profondeur < 8 && !vus.has(idDossier)) {
          vus.add(idDossier);
          file.push({ id: idDossier, profondeur: profondeur + 1 });
          if (cible) item.c = idDossier; // un raccourci de dossier ouvre sa cible
        }
      }
    });
  }
  const empreinte = createHash('sha1').update(JSON.stringify(items)).digest('hex');
  const ref = db.collection('config').doc('drive');
  const avant = await ref.get();
  // Liste soudain deux fois plus courte : sûrement une lecture incomplète (droits, panne). On garde l'ancienne.
  const nbAvant = (avant.exists && avant.data().nb) || 0;
  if (nbAvant > 200 && items.length < nbAvant / 2) throw new Error(`liste incomplète (${items.length} éléments au lieu de ${nbAvant}), rien n’est changé`);
  const data = { verifieLe: Timestamp.now(), racine: RACINE, nb: items.length };
  const change = !avant.exists || avant.data().empreinte !== empreinte;
  if (change) {
    const parts = Math.max(1, Math.ceil(items.length / PAR_DOC));
    for (let k = 0; k < parts; k++) {
      await db.collection('config').doc('drive-' + (k + 1)).set({ items: items.slice(k * PAR_DOC, (k + 1) * PAR_DOC) });
    }
    const ancien = avant.exists ? avant.data().parts || 0 : 0;
    for (let k = parts; k < ancien; k++) await db.collection('config').doc('drive-' + (k + 1)).delete();
    Object.assign(data, { parts, empreinte, majLe: Timestamp.now(), complet: items.length < MAX });
  }
  if (change) await ref.set(data);
  else await ref.update(data);
  return { nb: items.length, dossiers: vus.size, change };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniserDrive()
    .then((s) => { console.log('Drive synchronisé', JSON.stringify(s)); process.exit(0); })
    .catch((e) => { console.error(e.message || e); process.exit(1); });
}
