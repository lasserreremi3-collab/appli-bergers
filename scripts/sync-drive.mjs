// Copie automatique de l'arborescence du Drive du bureau dans l'appli (Espace Bureau).
// Lancée toutes les 5 minutes avec la synchro agenda. Le dossier Drive doit être partagé
// avec le compte de service Firebase (droit Lecteur suffit).
// Tout tient dans un seul document Firestore (config/drive) pour rester dans les limites gratuites.
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';

const RACINE = process.env.DRIVE_FOLDER_ID || '1Lm26g9a79dZwJVv4RuJMbJb_mAV1Pe2z';
const BASE = process.env.DRIVE_API_BASE || 'https://www.googleapis.com/drive/v3';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
const MAX = 2500;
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

async function lister(parent) {
  const out = [];
  let pageToken = '';
  do {
    const p = new URLSearchParams({
      q: `'${parent}' in parents and trashed = false`,
      fields: 'nextPageToken, files(id, name, mimeType, webViewLink, modifiedTime, lastModifyingUser(displayName), shortcutDetails(targetId, targetMimeType))',
      pageSize: '1000', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', orderBy: 'folder, name'
    });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await fetch(`${BASE}/files?${p}`, { headers: { Authorization: 'Bearer ' + (await token()) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Google Drive ${r.status} : ${(j.error && j.error.message) || ''}`);
    out.push(...(j.files || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

export async function synchroniserDrive() {
  const items = [];
  const vus = new Set([RACINE]);
  const file = [{ id: RACINE, profondeur: 0 }];
  while (file.length && items.length < MAX) {
    const { id: parent, profondeur } = file.shift();
    for (const f of await lister(parent)) {
      const cible = f.mimeType === RACCOURCI && f.shortcutDetails ? f.shortcutDetails : null;
      const mime = cible ? cible.targetMimeType : f.mimeType;
      const estDossier = mime === DOSSIER;
      items.push({
        i: f.id, n: String(f.name || '').slice(0, 200), p: parent, m: mime,
        l: f.webViewLink || '', t: f.modifiedTime || '', u: (f.lastModifyingUser && f.lastModifyingUser.displayName) || ''
      });
      const idDossier = cible ? cible.targetId : f.id;
      if (estDossier && profondeur < 6 && !vus.has(idDossier)) {
        vus.add(idDossier);
        file.push({ id: idDossier, profondeur: profondeur + 1 });
        if (cible) items[items.length - 1].c = idDossier; // un raccourci de dossier ouvre sa cible
      }
      if (items.length >= MAX) break;
    }
  }
  const empreinte = createHash('sha1').update(JSON.stringify(items)).digest('hex');
  const ref = db.collection('config').doc('drive');
  const avant = await ref.get();
  const data = { verifieLe: Timestamp.now(), racine: RACINE, nb: items.length };
  if (!avant.exists || avant.data().empreinte !== empreinte) {
    Object.assign(data, { items, empreinte, majLe: Timestamp.now() });
  }
  await ref.set(data, { merge: true });
  return { nb: items.length, change: !!data.items };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniserDrive()
    .then((s) => { console.log('Drive synchronisé', JSON.stringify(s)); process.exit(0); })
    .catch((e) => { console.error(e.message || e); process.exit(1); });
}
