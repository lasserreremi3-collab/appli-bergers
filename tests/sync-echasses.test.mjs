// Test de la mini-appli « Échasses » avec un faux Google Sheets et l'émulateur Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let feuille = [['N°', 'Taille', 'Statut', 'Attribuée à'], ['1', '60 cm', 'Disponible', ''], ['2', '80 cm', 'Attribuée', 'Paul']];
const lettre = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let body = ''; for await (const ch of req) body += ch;
  const json = body ? JSON.parse(body) : {}; let out = {}; const p = decodeURIComponent(u.pathname);
  if (p.includes('/values/')) out.values = feuille;
  else if (p.endsWith('values:batchUpdate')) json.data.forEach((d) => { const m = d.range.match(/!([A-Z]+)(\d+)/); const r = +m[2] - 1, c0 = lettre(m[1]); while (feuille.length <= r) feuille.push([]); d.values[0].forEach((v, k) => { while (feuille[r].length < c0 + k) feuille[r].push(''); feuille[r][c0 + k] = v; }); });
  else if (p.endsWith(':batchUpdate')) feuille.splice(json.requests[0].deleteDimension.range.startIndex, 1);
  else if (u.searchParams.get('ranges')) out = { sheets: [{ data: [{ rowData: [{ values: [{}, {}, { dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'Disponible' }, { userEnteredValue: 'Attribuée' }, { userEnteredValue: 'En réparation' }] } } }] }] }] }] };
  else out = { properties: { title: 'Échasses' }, sheets: [{ properties: { title: 'Autre', sheetId: 5 } }, { properties: { title: 'Feuille 1', sheetId: 0 } }] };
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
});
await new Promise((r) => server.listen(0, r));
process.env.SHEETS_API_BASE = `http://127.0.0.1:${server.address().port}`; process.env.SHEETS_FAKE_TOKEN = 't';
process.env.FIREBASE_PROJECT = 'demo-bergers'; process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const E = await import('../scripts/sync-echasses.mjs');
const { getFirestore } = await import('firebase-admin/firestore');

test('échasses : lit l’onglet du lien, attribue, ajoute, supprime', async () => {
  const db = getFirestore();
  for (const d of (await db.collection('echassesOps').get()).docs) await d.ref.delete();
  await db.collection('echasses').doc('fichier').delete();
  await db.collection('echasses').doc('conf').set({ lien: 'https://docs.google.com/spreadsheets/d/AAAAAAAAAAAAAAAAAAAAAAAA/edit?gid=0#gid=0' });
  let r = await E.synchroniserEchasses();
  assert.equal(r.lignes, 2);
  const f = (await db.collection('echasses').doc('fichier').get()).data();
  assert.equal(f.onglet, 'Feuille 1');
  assert.deepEqual(JSON.parse(f.options)[2], ['Disponible', 'Attribuée', 'En réparation']);
  await db.collection('echassesOps').add({ kind: 'set', row: 2, expect: '1|60 cm|Disponible', cells: { 2: 'Attribuée', 3: 'Léa' }, at: '1', status: 'pending' });
  await db.collection('echassesOps').add({ kind: 'add', vals: ['3', '1 m', 'Disponible', ''], at: '2', status: 'pending' });
  await db.collection('echassesOps').add({ kind: 'delete', row: 3, expect: 'mauvais', at: '3', status: 'pending' });
  r = await E.synchroniserEchasses();
  assert.equal(r.faites, 2); assert.equal(r.erreurs, 1);
  assert.deepEqual(feuille[1], ['1', '60 cm', 'Attribuée', 'Léa']);
  assert.deepEqual(feuille[3], ['3', '1 m', 'Disponible']);
  await db.collection('echassesOps').add({ kind: 'delete', row: 3, expect: '2|80 cm|Attribuée|Paul', at: '4', status: 'pending' });
  await E.synchroniserEchasses();
  assert.equal(feuille.length, 3);
  // Costumes : même fichier que les échasses (aucun lien collé), 2e onglet.
  await db.collection('costumes').doc('conf').set({ comm: 'c9' });
  r = await E.synchroniserCostumes();
  assert.equal(r.relie, true);
  const fc = (await db.collection('costumes').doc('fichier').get()).data();
  assert.equal(fc.onglet, 'Feuille 1'); assert.match(fc.lienUtilise, /AAAAAAAA/);
  assert.equal(E.choisirOngletInv([{ title: 'Échasses', sheetId: 1 }, { title: 'Costumes', sheetId: 2 }], null, E.INVENTAIRES.costumes).sheetId, 2);
  const ps3 = [{ title: 'Échasses', sheetId: 1 }, { title: 'Costume garçon', sheetId: 3 }, { title: 'Costume fille', sheetId: 2 }];
  assert.equal(E.choisirOngletInv(ps3, null, E.INVENTAIRES.costumes).sheetId, 2);
  assert.equal(E.choisirOngletInv(ps3, null, E.INVENTAIRES.costumesGarcon).sheetId, 3);
  assert.equal(E.choisirOngletInv(ps3.slice(2), null, E.INVENTAIRES.costumesGarcon), null);
  server.close();
});

test('costumes : en-têtes sur deux lignes', () => {
  const rows = [['N°', 'NOM', 'JUPE', '', '', 'TABLIER', '', 'COIFFE'], ['', '', 'COULEUR', 'NBRE PLIS', 'HAUTEUR', 'COULEUR', 'HAUTEUR', ''], ['A', 'Alaia', 'Beige', '5', '97', 'Noir', '88', 'Carré']];
  const f = E.fusionEntetes(rows, 0);
  assert.deepEqual(f.entetes, ['N°', 'NOM', 'JUPE · COULEUR', 'JUPE · NBRE PLIS', 'JUPE · HAUTEUR', 'TABLIER · COULEUR', 'TABLIER · HAUTEUR', 'COIFFE']);
  assert.equal(f.debut, 2);
  assert.equal(E.fusionEntetes([['N°', 'Taille', 'Statut'], ['1', '60 cm', 'Disponible']], 0).debut, 1);
});
