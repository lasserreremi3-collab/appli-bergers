// Format « grille » : une ligne par membre, une colonne par vêtement avec le prix dans le titre.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let feuille = [['Prenom', 'Nom', 'Taille 2025', 'Taille 2026', 'TEE SHIRT NOIR  15€', 'SWEAT SHIRT CAPUCHE NOIR 25€', 'Date', 'Commandé par', 'Vêtement', 'Quantité', 'Statut', 'Réf appli'], ['Léa', 'Durand', 'M', '', '', '1']];
const lettre = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let body = ''; for await (const ch of req) body += ch;
  const json = body ? JSON.parse(body) : {}; let out = {}; const p = decodeURIComponent(u.pathname);
  if (p.includes('/values/')) out.values = feuille;
  else if (p.endsWith('values:batchUpdate')) json.data.forEach((d) => { const m = d.range.match(/!([A-Z]+)(\d+)/); const r = +m[2] - 1, c0 = lettre(m[1]); while (feuille.length <= r) feuille.push([]); d.values[0].forEach((v, k) => { while (feuille[r].length < c0 + k) feuille[r].push(''); feuille[r][c0 + k] = v; }); });
  else if (p.endsWith(':batchUpdate')) json.requests.forEach((q) => { const r = q.deleteDimension.range; if (r.dimension === 'COLUMNS') feuille.forEach((l) => l.splice(r.startIndex, 1)); else feuille.splice(r.startIndex, 1); });
  else if (u.searchParams.get('ranges')) { const dv = (vals) => ({ dataValidation: { condition: { type: 'ONE_OF_LIST', values: vals.map((v) => ({ userEnteredValue: v })) } } }); out = { sheets: [{ data: [{ rowData: [{ values: [{}, {}, {}, dv(['S', 'M', 'L']), dv(['1', '2', '3']), dv(['1', '2', '3'])] }] }] }] }; }
  else out = { properties: { title: 'Commande vêtements' }, sheets: [{ properties: { title: 'Feuille 1', sheetId: 0 } }] };
  res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
});
await new Promise((r) => server.listen(0, r));
after(() => server.close());
process.env.SHEETS_API_BASE = `http://127.0.0.1:${server.address().port}`; process.env.SHEETS_FAKE_TOKEN = 't';
process.env.FIREBASE_PROJECT = 'demo-bergers'; process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const V = await import('../scripts/sync-vetements.mjs');
const { getFirestore } = await import('firebase-admin/firestore');

test('grille : colonnes en trop retirées, commande sur la ligne du membre, prix', async () => {
  assert.equal(V.colTaille(['Taille 2025', 'Taille 2026']), 1);
  assert.equal(V.totalLigne(['', '2', 'M'], [{ i: 1, prix: 15 }, { i: 2, prix: 25 }]), 55);
  const db = getFirestore();
  for (const d of (await db.collection('vetementsOps').get()).docs) await d.ref.delete();
  await db.collection('vetements').doc('fichier').delete();
  await db.collection('vetements').doc('conf').set({ lien: 'https://docs.google.com/spreadsheets/d/AAAAAAAAAAAAAAAAAAAAAAAA/edit' });
  await V.synchroniserVetements();
  assert.deepEqual(feuille[0], ['Prenom', 'Nom', 'Taille 2025', 'Taille 2026', 'TEE SHIRT NOIR  15€', 'SWEAT SHIRT CAPUCHE NOIR 25€', 'Statut', 'Prix à payer', 'Payé', 'Prénom sur le vêtement']);
  const cat = (await db.collection('vetements').doc('catalogue').get()).data();
  assert.equal(cat.mode, 'grille'); assert.deepEqual(cat.prix, { 'TEE SHIRT NOIR  15€': 15, 'SWEAT SHIRT CAPUCHE NOIR 25€': 25 }); assert.deepEqual(cat.tailles, ['S', 'M', 'L']);
  const op1 = await db.collection('vetementsOps').add({ kind: 'commande', article: 'TEE SHIRT NOIR  15€', taille: 'L', qte: 2, prenom: 'Léa', nom: 'DURAND', flocage: 'Lili', by: 'u1', byName: 'Léa Durand', at: '1', status: 'pending' });
  await db.collection('vetementsOps').add({ kind: 'commande', article: 'SWEAT SHIRT CAPUCHE NOIR 25€', taille: 'M', qte: 1, prenom: 'Paul', nom: 'Martin', by: 'u2', byName: 'Paul Martin', at: '2', status: 'pending' });
  const r = await V.synchroniserVetements();
  assert.equal(r.faites, 2);
  assert.deepEqual(feuille[1], ['Léa', 'Durand', 'M', 'L', '2', '1', 'Demandée', '55,00 €', 'Non', 'Lili']);
  assert.deepEqual(feuille[2], ['Paul', 'Martin', '', 'M', '', '1', 'Demandée', '25,00 €', 'Non']);
  assert.equal((await op1.get()).data().suivi, 'Demandée');
  // Le membre supprime sa commande : la case est vidée et le prix recalculé ; un autre compte ne peut pas.
  await db.collection('vetementsOps').add({ kind: 'annuler', ref: op1.id, by: 'u2', byName: 'Paul', at: '3', status: 'pending' });
  await db.collection('vetementsOps').add({ kind: 'annuler', ref: op1.id, by: 'u1', byName: 'Léa', at: '4', status: 'pending' });
  const r2 = await V.synchroniserVetements();
  assert.equal(r2.faites, 1); assert.equal(r2.erreurs, 1);
  assert.deepEqual(feuille[1].slice(4, 11), ['', '1', 'Demandée', '25,00 €', 'Non', 'Lili']);
  assert.equal((await op1.get()).data().suivi, 'annulée');
  // La trésorerie vide la case du sweat de Paul dans le fichier : sa commande devient « retirée ».
  const ops = (await db.collection('vetementsOps').where('by', '==', 'u2').get()).docs.filter((d) => d.data().kind === 'commande');
  feuille[2][5] = '';
  await V.synchroniserVetements();
  assert.equal((await ops[0].ref.get()).data().suivi, 'retirée');
  // Le fichier affiche le prix à sa façon : même montant, donc rien n'est réécrit (sinon la synchro se relancerait sans fin).
  feuille[1][7] = '25 €'; assert.equal((await V.synchroniserVetements()).prixEcrits, 0); assert.equal(feuille[1][7], '25 €');
  feuille[1][7] = '30 €'; assert.equal((await V.synchroniserVetements()).prixEcrits, 1); assert.equal(feuille[1][7], '25,00 €');
});
