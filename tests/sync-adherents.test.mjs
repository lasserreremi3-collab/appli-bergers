// Test de la mini-appli « Membres du fichier » avec un faux Google Sheets et l'émulateur Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let feuille = [
  ['Liste des membres'],
  ['Nom', 'Prénom', 'Catégorie', 'Téléphone'],
  ['Dupont', 'Marie', 'Échasses', '0601'],
  ['Martin', 'Paul', 'Sol', '0602']
];
let excel = false, refus = 0, lectures = 0;
const dupliques = [];
const lettre = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function ecrire(range, values) {
  const m = range.match(/!([A-Z]+)(\d+)/);
  const r = Number(m[2]) - 1, c0 = lettre(m[1]);
  while (feuille.length <= r) feuille.push([]);
  values[0].forEach((v, k) => { while (feuille[r].length < c0 + k) feuille[r].push(''); feuille[r][c0 + k] = v; });
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let body = ''; for await (const ch of req) body += ch;
  const json = body ? JSON.parse(body) : {};
  let out = {};
  const p = decodeURIComponent(u.pathname);
  if (refus > 0) { refus--; res.writeHead(429, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Quota exceeded for quota metric Read requests' } })); return; }
  if (req.method === 'GET') lectures++;
  if (excel) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'This operation is not supported for this document' } })); return; }
  if (p.endsWith(':clear')) feuille = feuille.slice(0, 2);
  else if (p.includes('/values/')) out.values = p.includes('Listes') ? [['Échasses'], ['Sol'], ['Les deux']] : feuille;
  else if (p.endsWith('values:batchUpdate')) json.data.forEach((d) => ecrire(d.range, d.values));
  else if (p.endsWith(':batchUpdate') && json.requests[0].duplicateSheet) { dupliques.push(json.requests[0].duplicateSheet); out = { replies: [{ duplicateSheet: { properties: { title: json.requests[0].duplicateSheet.newSheetName, sheetId: 77 } } }] }; }
  else if (p.endsWith(':batchUpdate')) { const r = json.requests[0].deleteDimension.range; feuille.splice(r.startIndex, 1); }
  else if (u.searchParams.get('ranges')) out = { sheets: [{ data: [{ rowData: [{ values: [{}, {}, { dataValidation: { condition: { type: 'ONE_OF_RANGE', values: [{ userEnteredValue: "='Listes'!A1:A3" }] } } }] }] }] }] };
  else out = { properties: { title: 'Membres' }, sheets: [{ properties: { title: 'Listes', sheetId: 1 } }, { properties: { title: 'Adhérents', sheetId: 9 } }] };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
});
await new Promise((r) => server.listen(0, r));
process.env.SHEETS_API_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.SHEETS_FAKE_TOKEN = 'test';
process.env.SHEETS_ATTENTE_MS = '5';
process.env.FIREBASE_PROJECT = 'demo-bergers';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const A = await import('../scripts/sync-adherents.mjs');
const { getFirestore } = await import('firebase-admin/firestore');

test('outils : lien, colonnes, cotisation', () => {
  assert.equal(A.idDuLien('https://docs.google.com/spreadsheets/d/FAUXfauxFAUXfauxFAUX123/edit?rtpof=true'), 'FAUXfauxFAUXfauxFAUX123');
  assert.equal(A.colonne(0), 'A'); assert.equal(A.colonne(26), 'AA');
  assert.equal(A.estPaye('Oui'), true); assert.equal(A.estPaye('Non payé'), false); assert.equal(A.estPaye(''), false); assert.equal(A.estPaye('20 €'), true); assert.equal(A.estPaye('FALSE'), false);
  assert.equal(A.colonneCotis(['Nom', 'Cotisation 2025-2026', 'Cotisation 2026-2027'], '2026-2027'), 2);
  assert.equal(A.valeurCotis(true, ['20', '', '20', '15'], false), '20');
  assert.equal(A.valeurCotis(true, [], true), 'TRUE');
  assert.equal(A.valeurCotis(false, ['Oui', 'Non'], false), 'Non');
});

test('un onglet par saison', () => {
  const sh = [{ properties: { title: 'Listes', sheetId: 1 } }, { properties: { title: 'Adhérents', sheetId: 9 } }];
  // Première fois : l'onglet habituel, retenu pour la saison.
  assert.equal(A.ongletSaison(sh, '2026-2027', null, 'L').onglet.sheetId, 9);
  assert.equal(A.ongletSaison(sh, '2026-2027', { lienId: 'L', saison: '2026-2027', sheetId: 9 }, 'L').onglet.sheetId, 9);
  // Nouvelle saison : copie de l'onglet de la saison d'avant.
  assert.deepEqual(A.ongletSaison(sh, '2027-2028', { lienId: 'L', saison: '2026-2027', sheetId: 9 }, 'L').creer, { source: sh[1].properties, nom: 'Membres 2027-2028' });
  const sh2 = [...sh, { properties: { title: 'Membres 2027-2028', sheetId: 12 } }];
  assert.equal(A.ongletSaison(sh2, '2027-2028', { lienId: 'L', saison: '2026-2027', sheetId: 9 }, 'L').onglet.sheetId, 12);
  // Onglets déjà nommés par saison, sans mémoire : on part du plus récent.
  const sh3 = [{ properties: { title: 'Adhérents 2024-2025', sheetId: 3 } }, { properties: { title: 'Adhérents 2025-2026', sheetId: 4 } }];
  assert.equal(A.ongletSaison(sh3, '2026-2027', null, 'L').creer.source.sheetId, 4);
  // Autre fichier collé : la mémoire ne compte plus.
  assert.equal(A.ongletSaison(sh, '2027-2028', { lienId: 'X', saison: '2026-2027', sheetId: 9 }, 'L').onglet.sheetId, 9);
});

test('lit le fichier, ajoute, coche la cotisation (colonne créée) et supprime', async () => {
  const db = getFirestore();
  for (const d of (await db.collection('adherentsOps').get()).docs) await d.ref.delete();
  await db.collection('adherents').doc('fichier').delete();
  await db.collection('adherents').doc('conf').delete();
  assert.deepEqual(await A.synchroniserAdherents(), { relie: false });
  await db.collection('adherents').doc('conf').set({ lien: 'https://docs.google.com/spreadsheets/d/AAAAAAAAAAAAAAAAAAAAAAAA/edit' });

  excel = true;
  await assert.rejects(A.synchroniserAdherents(), /format Excel/);
  excel = false;

  let r = await A.synchroniserAdherents();
  assert.equal(r.lignes, 2);
  let f = (await db.collection('adherents').doc('fichier').get()).data();
  assert.equal(f.onglet, 'Adhérents');
  assert.deepEqual(JSON.parse(f.entetes), ['Nom', 'Prénom', 'Catégorie', 'Téléphone']);
  assert.deepEqual(JSON.parse(f.options)[2], ['Échasses', 'Sol', 'Les deux']);
  assert.equal(f.colCotis, -1);
  r = await A.synchroniserAdherents();
  assert.equal(r.change, false);

  await db.collection('adherentsOps').add({ kind: 'add', vals: ['=Durand', 'Léa', 'Sol', ''], at: '1', status: 'pending' });
  await db.collection('adherentsOps').add({ kind: 'cotis', row: 3, expect: 'Dupont|Marie|Échasses|0601', payee: true, at: '2', status: 'pending' });
  await db.collection('adherentsOps').add({ kind: 'delete', row: 4, expect: 'Pas la bonne ligne', at: '3', status: 'pending' });
  r = await A.synchroniserAdherents();
  assert.equal(r.faites, 2); assert.equal(r.erreurs, 1);
  assert.deepEqual(feuille[4], ["'=Durand", 'Léa', 'Sol']);
  assert.match(feuille[1][4], /^Cotisation \d{4}-\d{4}$/);
  assert.equal(feuille[2][4], 'Oui');
  f = (await db.collection('adherents').doc('fichier').get()).data();
  assert.equal(f.colCotis, 4);

  await db.collection('adherentsOps').add({ kind: 'delete', row: 4, expect: 'Martin|Paul|Sol|0602', at: '4', status: 'pending' });
  await db.collection('adherentsOps').add({ kind: 'cotis', row: 3, expect: 'Dupont|Marie|Échasses|0601', payee: false, at: '5', status: 'pending' });
  r = await A.synchroniserAdherents();
  assert.equal(r.faites, 2);
  assert.equal(feuille.length, 4);
  assert.equal(feuille[3][0], "'=Durand");
  assert.equal(feuille[2][4], '');

  // Quota Google (429) : une seule lecture du fichier pour toutes les demandes, attente puis nouvel essai,
  // et les demandes déjà refusées pour quota sont refaites.
  await db.collection('adherentsOps').add({ kind: 'cotis', row: 3, expect: 'Dupont|Marie|Échasses|0601', payee: true, at: '6', status: 'erreur', error: 'Google Sheets 429 : Quota exceeded for quota metric Read requests per minute per user' });
  for (let i = 0; i < 5; i++) await db.collection('adherentsOps').add({ kind: 'cotis', row: 3, expect: 'Dupont|Marie|Échasses|0601', payee: i % 2 === 0, at: '7' + i, status: 'pending' });
  lectures = 0; refus = 2;
  r = await A.synchroniserAdherents();
  assert.equal(r.faites, 6); assert.equal(r.erreurs, 0);
  assert.equal(feuille[2][4], 'Oui');
  assert.ok(lectures <= 7, 'lectures : ' + lectures);
  assert.equal((await db.collection('adherentsOps').where('status', '==', 'erreur').get()).size, 1);

  // Changement de saison : nouvel onglet copié de l'ancien, lignes des membres vidées.
  await db.collection('adherents').doc('fichier').update({ saisonOnglet: { lienId: 'AAAAAAAAAAAAAAAAAAAAAAAA', saison: '2000-2001', sheetId: 9 } });
  r = await A.synchroniserAdherents();
  assert.equal(r.ongletCree, true); assert.equal(r.lignes, 0);
  assert.equal(dupliques[0].sourceSheetId, 9); assert.match(dupliques[0].newSheetName, /^Membres \d{4}-\d{4}$/);
  f = (await db.collection('adherents').doc('fichier').get()).data();
  assert.equal(f.onglet, dupliques[0].newSheetName); assert.equal(f.saisonOnglet.sheetId, 77);
  server.close();
});
