// Test de la copie des autres agendas Google (faux Google Agenda + émulateur Firestore).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const cals = {
  'lesbergersduseignanx@gmail.com': { accessRole: 'owner', summary: 'Principal', ev: new Map() },
  'bureau@group.calendar.google.com': { accessRole: 'writer', summary: 'Bureau', backgroundColor: '#ff0000', ev: new Map() },
  'feries@group.v.calendar.google.com': { accessRole: 'reader', summary: 'Jours fériés', ev: new Map() }
};
let n = 0;
const ajoutes = [];
const server = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const url = new URL(req.url, 'http://x');
  const send = (s, j) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(j ? JSON.stringify(j) : ''); };
  if (url.pathname === '/users/me/calendarList') {
    if (req.method === 'POST') { const { id } = JSON.parse(body); ajoutes.push(id); cals[id] = { accessRole: 'reader', summary: 'Ajouté', ev: new Map() }; return send(200, { id }); }
    return send(200, { items: Object.entries(cals).map(([id, c]) => ({ id, summary: c.summary, accessRole: c.accessRole, backgroundColor: c.backgroundColor })) });
  }
  const m = url.pathname.match(/^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
  if (!m) return send(404, {});
  const c = cals[decodeURIComponent(m[1])], id = m[2] && decodeURIComponent(m[2]);
  if (req.method === 'GET') return send(200, { items: [...c.ev.values()] });
  if (req.method === 'POST') { const g = { ...JSON.parse(body), id: 'e' + (n++), status: 'confirmed' }; c.ev.set(g.id, g); return send(200, g); }
  if (req.method === 'PATCH') { const g = { ...c.ev.get(id), ...JSON.parse(body) }; c.ev.set(id, g); return send(200, g); }
  if (req.method === 'DELETE') { c.ev.delete(id); res.writeHead(204); return res.end(); }
});
await new Promise((r) => server.listen(0, r));
process.env.CALENDAR_API_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.CALENDAR_FAKE_TOKEN = 'test';
process.env.FIREBASE_PROJECT = 'demo-bergers';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';

const { synchroniserAgendas, cle } = await import('../scripts/sync-agendas.mjs');
const { getFirestore } = await import('firebase-admin/firestore');
const db = getFirestore();
const demain = new Date(Date.now() + 86400e3);

test('autres agendas : copie, rôles, et modifications dans les deux sens', async () => {
  cals['bureau@group.calendar.google.com'].ev.set('b1', { id: 'b1', summary: 'Réunion bureau', start: { dateTime: demain.toISOString() }, end: { dateTime: demain.toISOString() }, status: 'confirmed' });
  await db.collection('agendasConf').doc('main').set({ ajouts: ['autre@group.calendar.google.com'], roles: { 'feries@group.v.calendar.google.com': ['tous'] } });
  let s = await synchroniserAgendas();
  assert.equal(s.agendas, 3); assert.deepEqual(ajoutes, ['autre@group.calendar.google.com']);
  const kb = cle('bureau@group.calendar.google.com');
  const b = (await db.collection('agendasEvts').doc(kb).get()).data();
  assert.deepEqual(b.roles, ['bureau']); assert.equal(b.evts.length, 1); assert.equal(b.modifiable, true);
  assert.deepEqual((await db.collection('agendasEvts').doc(cle('feries@group.v.calendar.google.com')).get()).data().roles, ['tous']);
  assert.equal((await db.collection('config').doc('agendasListe').get()).data().liste.length, 3);
  assert.ok(!(await db.collection('agendasEvts').doc(cle('lesbergersduseignanx@gmail.com')).get()).exists);
  // Appli → Google
  await db.collection('agendasOps').add({ kind: 'add', key: kb, titre: 'CA', date: '2027-01-10', heure: '20:00', heureFin: '22:00', status: 'pending', uid: 'u' });
  await db.collection('agendasOps').add({ kind: 'delete', key: kb, eventId: 'b1', status: 'pending', uid: 'u' });
  await db.collection('agendasOps').add({ kind: 'add', key: cle('feries@group.v.calendar.google.com'), titre: 'x', date: '2027-01-10', status: 'pending', uid: 'u' });
  s = await synchroniserAgendas();
  const ev = [...cals['bureau@group.calendar.google.com'].ev.values()];
  assert.equal(ev.length, 1); assert.equal(ev[0].summary, 'CA'); assert.equal(ev[0].start.timeZone, 'Europe/Paris');
  const etats = (await db.collection('agendasOps').get()).docs.map((d) => d.data().status).sort();
  assert.deepEqual(etats, ['error', 'ok', 'ok']);
  server.close();
});

test('ID d’agenda extrait d’un lien d’intégration', async () => {
  const { idAgenda } = await import('../scripts/sync-agendas.mjs');
  assert.equal(idAgenda('https://calendar.google.com/calendar/embed?src=abc123%40group.calendar.google.com&ctz=Europe%2FParis'), 'abc123@group.calendar.google.com');
  assert.equal(idAgenda(' abc@group.calendar.google.com '), 'abc@group.calendar.google.com');
  assert.equal(idAgenda('n’importe quoi'), '');
});
