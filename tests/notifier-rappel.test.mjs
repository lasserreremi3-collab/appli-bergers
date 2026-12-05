// Rappel 3 jours avant aux danseurs (et parents) qui n'ont pas répondu, avec un faux service de notifications.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
const recus = [];
const server = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; recus.push(JSON.parse(b).message); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
await new Promise((r) => server.listen(0, r));
after(() => server.close());
process.env.FCM_API_BASE = `http://127.0.0.1:${server.address().port}`; process.env.FCM_FAKE_TOKEN = 't';
process.env.FIREBASE_PROJECT = 'demo-bergers'; process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const N = await import('../scripts/notifier.mjs');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');

test('rappel 3 jours avant : seulement ceux qui n’ont pas répondu, une seule fois', async () => {
  const db = getFirestore();
  const dans = (h) => Timestamp.fromMillis(Date.now() + h * 3600e3);
  await db.doc('evenements/r1').set({ type: 'sortie', titre: 'Fête', debut: dans(60) });
  await db.doc('evenements/r2').set({ type: 'entrainement', titre: 'Ent', debut: dans(100) });
  await db.doc('evenements/r1/presences/a').set({ reponse: 'oui' });
  await db.doc('users/a').set({ statut: 'actif', roles: ['sol'] });
  await db.doc('users/b').set({ statut: 'actif', roles: ['echasses'] });
  await db.doc('users/p').set({ statut: 'actif', roles: ['parent'], enfants: [{ id: 'k', prenom: 'Lo' }] });
  await db.doc('users/m').set({ statut: 'actif', roles: ['membre'] });
  for (const u of ['a', 'b', 'p', 'm']) await db.doc('notifJetons/j' + u).set({ uid: u, jeton: 'tok-' + u });
  await db.doc('notifsEtat/main').set({ app: ['r1', 'r2'], reu: [], ext: [], mus: [], tac: [] });
  await N.main();
  const r = recus.filter((m) => m.webpush.data.tag === 'rap-r1').map((m) => m.token).sort();
  assert.deepEqual(r, ['tok-b', 'tok-p']);
  assert.equal(recus.filter((m) => m.webpush.data.tag === 'rap-r2').length, 0);
  recus.length = 0; await N.main();
  assert.equal(recus.filter((m) => m.webpush.data.tag === 'rap-r1').length, 0);
});
