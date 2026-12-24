// Test de la copie du Drive avec un faux Google Drive et l'émulateur Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const arbre = {
  R: [{ id: 'd1', name: 'Présidence', mimeType: 'application/vnd.google-apps.folder' }, { id: 'd2', name: 'Trésorerie', mimeType: 'application/vnd.google-apps.folder' }, { id: 'f0', name: 'Statuts.pdf', mimeType: 'application/pdf', webViewLink: 'https://drive.google.com/f0', modifiedTime: '2026-12-01T10:00:00Z' }],
  d1: [{ id: 'f1', name: 'Compte rendu AG', mimeType: 'application/vnd.google-apps.document', webViewLink: 'https://docs.google.com/f1', modifiedTime: '2026-12-04T09:00:00Z', lastModifyingUser: { displayName: 'Marie' } }],
  d2: [{ id: 'f2', name: 'Budget 2027', mimeType: 'application/vnd.google-apps.spreadsheet', webViewLink: 'https://docs.google.com/f2', modifiedTime: '2026-12-03T09:00:00Z' }]
};
let demandes = 0;
const server = http.createServer((req, res) => {
  demandes++;
  const q = new URL(req.url, 'http://x').searchParams.get('q');
  const m = q.match(/^'([^']+)' in parents and trashed = false$/); // un seul dossier par demande
  const tous = (m && arbre[m[1]]) || [], debut = Number(new URL(req.url, 'http://x').searchParams.get('pageToken') || 0);
  res.writeHead(m ? 200 : 400, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ files: tous.slice(debut, debut + 2), ...(debut + 2 < tous.length ? { nextPageToken: String(debut + 2) } : {}) }));
});
await new Promise((r) => server.listen(0, r));
process.env.DRIVE_API_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.DRIVE_FAKE_TOKEN = 'test';
process.env.DRIVE_FOLDER_ID = 'R';
process.env.FIREBASE_PROJECT = 'demo-bergers';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const { synchroniserDrive, synchroniserDriveChangements } = await import('../scripts/sync-drive.mjs');
const { getFirestore } = await import('firebase-admin/firestore');

test('copie l’arborescence du Drive', async () => {
  const db = getFirestore();
  await db.collection('config').doc('drive').delete();
  let r = await synchroniserDrive();
  assert.equal(r.nb, 5); assert.equal(r.change, true);
  const d = (await db.collection('config').doc('drive').get()).data();
  assert.equal(d.parts, 1);
  const items = (await db.collection('config').doc('drive-1').get()).data().items;
  assert.equal(items.find((x) => x.i === 'f1').p, 'd1');
  r = await synchroniserDrive();
  assert.equal(r.change, false, 'pas de réécriture si rien ne change');
  await db.collection('config').doc('drive').update({ nb: 9000 });
  await assert.rejects(synchroniserDrive(), /liste incomplète/);
});

test('ne relit que les dossiers touchés, avec le même résultat qu’une lecture complète', async () => {
  const db = getFirestore(), D = 'application/vnd.google-apps.folder', R = 'application/vnd.google-apps.shortcut';
  const lire = async () => { const d = (await db.doc('config/drive').get()).data(); return { empreinte: d.empreinte, nb: d.nb, items: (await db.doc('config/drive-1').get()).data().items }; };
  await db.doc('config/drive').delete();
  assert.equal(await synchroniserDriveChangements([{ id: 'f1', parents: ['d1'] }]), null, 'pas encore de liste');
  Object.assign(arbre, { ext: [{ id: 'f9', name: 'Ailleurs', mimeType: 'application/pdf' }] });
  arbre.d2.push({ id: 's1', name: 'Raccourci', mimeType: R, shortcutDetails: { targetId: 'ext', targetMimeType: D } }, { id: 's2', name: 'Raccourci vers Présidence', mimeType: R, shortcutDetails: { targetId: 'd1', targetMimeType: D } });
  await synchroniserDrive();
  const comparer = async (changements, max, nom) => {
    demandes = 0; const r = await synchroniserDriveChangements(changements), faites = demandes, partiel = await lire();
    assert.ok(r, nom); assert.ok(faites <= max, `${nom} : ${faites} demandes`);
    const c = await synchroniserDrive(); assert.equal(c.change, false, nom + ' : la lecture complète ne trouve rien de plus');
    assert.deepEqual(await lire(), partiel, nom); return r;
  };
  assert.equal((await comparer([{ id: 'inconnu', parents: ['autre-dossier'] }], 0, 'fichier hors du bureau')).change, false);
  arbre.d1[0].name = 'Compte rendu AG 2026'; assert.equal((await comparer([{ id: 'f1', parents: ['d1'] }], 1, 'renommé')).change, true);
  arbre.d1.push({ id: 'd3', name: 'Neuf', mimeType: D }); arbre.d3 = [{ id: 'd4', name: 'Dessous', mimeType: D }]; arbre.d4 = [{ id: 'f4', name: 'Profond', mimeType: 'application/pdf' }];
  await comparer([{ id: 'd3', parents: ['d1'] }], 4, 'nouveau dossier déjà rempli');
  arbre.d2.push(arbre.d1.pop()); await comparer([{ id: 'd3', parents: ['d2'] }], 4, 'dossier déplacé');
  arbre.ext.push({ id: 'f10', name: 'Autre', mimeType: 'application/pdf' }); await comparer([{ id: 'f10', parents: ['ext'] }], 1, 'dans la cible d’un raccourci');
  arbre.d2 = arbre.d2.filter((x) => x.id !== 'd3'); await comparer([{ id: 'd3', parents: ['d2'] }], 2, 'dossier mis à la corbeille');
  arbre.d2 = arbre.d2.filter((x) => x.id !== 'f2'); await comparer([{ id: 'f2', parents: [] }], 2, 'fichier supprimé');
  server.close();
});
