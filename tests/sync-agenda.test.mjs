// Test de la synchro agenda avec un faux Google Agenda et l'émulateur Firestore.
// Lancer : npm run test:sync
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const events = new Map();
let n = 0;
const stamp = () => new Date(Date.now() + (n++)).toISOString();
const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const url = new URL(req.url, 'http://x');
  const m = url.pathname.match(/\/events(?:\/([^/]+))?$/);
  const id = m && m[1] ? decodeURIComponent(m[1]) : null;
  const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(j ? JSON.stringify(j) : ''); };
  if (req.method === 'GET') return send(200, { items: [...events.values()] });
  if (req.method === 'POST') { const g = { ...JSON.parse(body), id: 'g' + (n++), updated: stamp(), status: 'confirmed' }; events.set(g.id, g); return send(200, g); }
  if (req.method === 'PATCH') { if (!events.has(id)) return send(404, { error: { message: 'nf' } }); const g = { ...events.get(id), ...JSON.parse(body), updated: stamp() }; events.set(id, g); return send(200, g); }
  if (req.method === 'DELETE') { events.delete(id); res.writeHead(204); return res.end(); }
});
await new Promise((r) => server.listen(0, r));
process.env.CALENDAR_API_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.CALENDAR_FAKE_TOKEN = 'test';
process.env.FIREBASE_PROJECT = 'demo-bergers';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

const { synchroniser } = await import('../scripts/sync-agenda.mjs');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
const db = getFirestore();
const demain = new Date(Date.now() + 86400e3);

test('synchro dans les deux sens', async () => {
  for (const d of (await db.collection('evenements').get()).docs) await db.recursiveDelete(d.ref);
  await db.collection('config').doc('agenda').delete();
  const a = await db.collection('evenements').add({ type: 'sortie', titre: 'Fête', lieu: 'Ondres', debut: Timestamp.fromDate(demain), modifieLe: Timestamp.now() });
  events.set('gx', { id: 'gx', summary: 'Entraînement du mardi', start: { dateTime: demain.toISOString() }, end: { dateTime: demain.toISOString() }, updated: stamp(), status: 'confirmed' });

  let s = await synchroniser({ complet: true });
  assert.equal(s.envoyes, 1); assert.equal(s.importes, 1);
  const aDoc = (await a.get()).data();
  assert.ok(aDoc.googleId && events.get(aDoc.googleId).summary === '🚌 Fête');
  const imp = (await db.collection('evenements').where('googleId', '==', 'gx').get()).docs[0];
  assert.equal(imp.data().type, 'entrainement');

  s = await synchroniser({ complet: false });
  assert.deepEqual([s.envoyes, s.importes, s.versAppli, s.versGoogle], [0, 0, 0, 0], 'rien ne doit bouger au 2e passage');

  await new Promise((r) => setTimeout(r, 1700));
  await a.update({ titre: 'Grande fête', modifieLe: Timestamp.now() });
  events.set('gx', { ...events.get('gx'), summary: 'Entraînement déplacé', location: 'Salle B', updated: stamp() });
  s = await synchroniser({ complet: false });
  assert.equal(s.versGoogle, 1); assert.equal(s.versAppli, 1);
  assert.equal(events.get(aDoc.googleId).summary, '🚌 Grande fête');
  assert.equal((await imp.ref.get()).data().lieu, 'Salle B');

  events.delete('gx');
  await a.delete();
  s = await synchroniser({ complet: true });
  assert.equal(s.supprAppli, 1); assert.equal(s.supprGoogle, 1);
  assert.equal((await imp.ref.get()).exists, false);
  assert.equal(events.size, 0);
  server.close();
});
