// Test de la copie du Drive avec un faux Google Drive et l'émulateur Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const arbre = {
  R: [{ id: 'd1', name: 'Présidence', mimeType: 'application/vnd.google-apps.folder' }, { id: 'd2', name: 'Trésorerie', mimeType: 'application/vnd.google-apps.folder' }, { id: 'f0', name: 'Statuts.pdf', mimeType: 'application/pdf', webViewLink: 'https://drive.google.com/f0', modifiedTime: '2026-12-01T10:00:00Z' }],
  d1: [{ id: 'f1', name: 'Compte rendu AG', mimeType: 'application/vnd.google-apps.document', webViewLink: 'https://docs.google.com/f1', modifiedTime: '2026-12-04T09:00:00Z', lastModifyingUser: { displayName: 'Marie' } }],
  d2: [{ id: 'f2', name: 'Budget 2027', mimeType: 'application/vnd.google-apps.spreadsheet', webViewLink: 'https://docs.google.com/f2', modifiedTime: '2026-12-03T09:00:00Z' }]
};
const server = http.createServer((req, res) => {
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
const { synchroniserDrive } = await import('../scripts/sync-drive.mjs');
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
  server.close();
});
