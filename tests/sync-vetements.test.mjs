// Test des commandes de vêtements avec un faux Google Sheets et l'émulateur Firestore.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let feuille = [['Nom', 'Prénom', 'Vêtement', 'Taille', 'Quantité'], ['Durand', 'Léa', 'Sweat', 'M', '1']];
const lettre = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let body = ''; for await (const ch of req) body += ch;
  const json = body ? JSON.parse(body) : {}; let out = {}; const p = decodeURIComponent(u.pathname);
  if (p.includes('/values/')) out.values = feuille;
  else if (p.endsWith('values:batchUpdate')) json.data.forEach((d) => { const m = d.range.match(/!([A-Z]+)(\d+)/); const r = +m[2] - 1, c0 = lettre(m[1]); while (feuille.length <= r) feuille.push([]); d.values[0].forEach((v, k) => { while (feuille[r].length < c0 + k) feuille[r].push(''); feuille[r][c0 + k] = v; }); });
  else if (p.endsWith(':batchUpdate')) feuille.splice(json.requests[0].deleteDimension.range.startIndex, 1);
  else if (u.searchParams.get('ranges')) out = { sheets: [{ data: [{ rowData: [{ values: [{}, {}, { dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'T-shirt' }, { userEnteredValue: 'Sweat' }, { userEnteredValue: 'Polo' }] } } }] }] }] }] };
  else out = { properties: { title: 'Commandes' }, sheets: [{ properties: { title: 'Feuille 1', sheetId: 0 } }] };
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
});
await new Promise((r) => server.listen(0, r));
after(() => server.close());
process.env.SHEETS_API_BASE = `http://127.0.0.1:${server.address().port}`; process.env.SHEETS_FAKE_TOKEN = 't';
process.env.FIREBASE_PROJECT = 'demo-bergers'; process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const V = await import('../scripts/sync-vetements.mjs');
const { getFirestore } = await import('firebase-admin/firestore');

test('colonnes reconnues', () => {
  const c = V.colonnesVet(['Date', 'Nom', 'Prénom', 'Article', 'Taille', 'Qté', 'Flocage', 'État']);
  assert.equal(c.article, 3); assert.equal(c.qte, 5); assert.equal(c.flocage, 6); assert.equal(c.statut, 7); assert.equal(c.nom, 1);
  assert.deepEqual(V.manquantes(c), ['membre', 'ref']);
  assert.deepEqual(V.manquantes(V.colonnesVet([])), Object.keys(V.NOUVELLES));
});

test('grille des prix', () => {
  assert.deepEqual(V.grillePrix([['Tarifs 2026'], ['Vêtement', 'Prix'], ['Sweat', '35 €'], ['T-shirt', '12,50'], ['', '']]), { Sweat: 35, 'T-shirt': 12.5 });
  assert.deepEqual(V.grillePrix([['Nom', 'Tel']]), {});
  assert.equal(V.euros(25), '25,00 €');
  assert.deepEqual(V.manquantes(V.colonnesVet(['Vêtement', 'Taille', 'Quantité', 'Nom sur le vêtement', 'Statut', 'Date', 'Commandé par', 'Réf']), true), ['prix']);
});

test('commande d’un membre, colonnes ajoutées, statut suivi', async () => {
  const db = getFirestore();
  for (const d of (await db.collection('vetementsOps').get()).docs) await d.ref.delete();
  await db.collection('vetements').doc('fichier').delete();
  await db.collection('vetements').doc('conf').delete();
  assert.deepEqual(await V.synchroniserVetements(), { relie: false });
  await db.collection('vetements').doc('conf').set({ lien: 'https://docs.google.com/spreadsheets/d/AAAAAAAAAAAAAAAAAAAAAAAA/edit' });
  let r = await V.synchroniserVetements();
  assert.equal(r.colonnesAjoutees, 5); assert.equal(r.lignes, 1);
  assert.deepEqual(feuille[0], ['Nom', 'Prénom', 'Vêtement', 'Taille', 'Quantité', 'Date', 'Commandé par', 'Statut', 'Réf appli', 'Payé']);
  const cat = (await db.collection('vetements').doc('catalogue').get()).data();
  assert.deepEqual(cat.articles, ['T-shirt', 'Sweat', 'Polo']); assert.equal(cat.statuts[0], 'Demandée');
  const op = await db.collection('vetementsOps').add({ kind: 'commande', article: 'Polo', taille: 'L', qte: 2, nom: 'Martin', prenom: '=Paul', by: 'u1', byName: 'Paul Martin', at: '1', status: 'pending' });
  r = await V.synchroniserVetements();
  assert.equal(r.faites, 1);
  assert.deepEqual([feuille[2][0], feuille[2][1], feuille[2][2], feuille[2][3], feuille[2][4], feuille[2][6], feuille[2][7], feuille[2][8]], ['Martin', "'=Paul", 'Polo', 'L', '2', 'Paul Martin', 'Demandée', op.id]);
  assert.equal((await op.get()).data().suivi, 'Demandée');
  // Le bureau change le statut dans le fichier : il remonte dans la commande du membre.
  feuille[2][7] = 'Commandée';
  await V.synchroniserVetements();
  assert.equal((await op.get()).data().suivi, 'Commandée');
  const f = (await db.collection('vetements').doc('fichier').get()).data();
  await db.collection('vetementsOps').add({ kind: 'set', row: 3, expect: JSON.parse(f.lignes)[1].slice(1).join('|'), cells: { 7: 'Livrée' }, at: '2', status: 'pending' });
  await V.synchroniserVetements();
  assert.equal(feuille[2][7], 'Livrée'); assert.equal((await op.get()).data().suivi, 'Livrée');
});
