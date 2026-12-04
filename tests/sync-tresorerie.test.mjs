// Test de la mini-appli Trésorerie avec un faux Google Sheets et l'émulateur Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

let detail = [
  ['Date', 'Nature opération', 'Affectation globale', 'Affectation détail', 'Type évènement', 'Débit', 'Crédit', 'Solde', 'Pointage banque', 'Commentaire', 'Action'],
  [46000, 'Report', '', '', 'Général asso', '', 1000, 1000, 'OK'],
  [46001, 'Cotisation', '75 - Cotisations', '756 - Cotisations', 'Général asso', '', 20, '=H2-F3+G3', 'OK']
];
const ecritures = [];
const colonne = (l) => l.charCodeAt(0) - 65;
function ecrire(range, values) {
  const m = range.match(/!([A-K])(\d+)(?::([A-K])(\d+))?$/);
  const r = Number(m[2]) - 1, c0 = colonne(m[1]);
  while (detail.length <= r) detail.push([]);
  values[0].forEach((v, k) => { detail[r][c0 + k] = v; });
  ecritures.push(range);
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let body = ''; for await (const ch of req) body += ch;
  const json = body ? JSON.parse(body) : {};
  let out = {};
  const p = decodeURIComponent(u.pathname);
  if (p.includes('/values/')) {
    const a1 = p.split('!')[1];
    if (p.includes('Détail')) out.values = a1 === 'A1:B3000' ? detail.map((r) => r.slice(0, 2)) : detail;
    else if (p.includes('Budget')) out.values = [['DEPENSES', '', '', 'RECETTES'], ['60 - Achats', '', 500, '75 - Cotisations', '', 300]];
    else out.values = [['DEPENSES', '', '', 'RECETTES'], ['60 - Achats', '', 0, '75 - Cotisations', '', 20]];
  } else if (p.endsWith('values:batchUpdate')) json.data.forEach((d) => ecrire(d.range, d.values));
  else if (p.endsWith(':batchUpdate')) { const r = json.requests[0].deleteDimension.range; detail.splice(r.startIndex, 1); ecritures.push('delete ' + r.startIndex); }
  else if (u.searchParams.get('ranges')) out = { sheets: [{ data: [{ rowData: [{ values: [{}, {}, { dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: '60 - Achats' }] } } }, {}, {}, {}, {}, {}, { dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: 'OK' }, { userEnteredValue: 'DI' }] } } }] }] }] }] };
  else out = { sheets: [{ properties: { title: 'Détail', sheetId: 7 } }] };
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(out));
});
await new Promise((r) => server.listen(0, r));
process.env.SHEETS_API_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.SHEETS_FAKE_TOKEN = 'test';
process.env.TRESO_SHEET_ID = 'S';
process.env.FIREBASE_PROJECT = 'demo-bergers';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const { synchroniserTresorerie } = await import('../scripts/sync-tresorerie.mjs');
const { getFirestore } = await import('firebase-admin/firestore');

test('recopie le fichier puis écrit, modifie et supprime des opérations', async () => {
  const db = getFirestore();
  for (const d of (await db.collection('tresoOps').get()).docs) await d.ref.delete();
  await db.collection('tresorerie').doc('sheet').delete();

  let r = await synchroniserTresorerie();
  assert.equal(r.lignes, 2); assert.equal(r.change, true);
  const s = (await db.collection('tresorerie').doc('sheet').get()).data();
  assert.equal(JSON.parse(s.rows).length, 3);
  assert.deepEqual(JSON.parse(s.lists)[8], ['OK', 'DI']);
  r = await synchroniserTresorerie();
  assert.equal(r.change, false, 'pas de réécriture si rien ne change');

  // Ajout : nouvelle ligne 4 avec la formule de solde, texte protégé contre les formules.
  const a = await db.collection('tresoOps').add({ kind: 'add', date: '2026-12-04', nature: '=Achat', budget: '60 - Achats', compta: '', event: 'Général asso', debit: 12.5, credit: '', pointage: '', comment: '', action: 'Faire virement', at: '2026-12-04T12:00:00Z', status: 'pending' });
  r = await synchroniserTresorerie();
  assert.equal(r.ecrites, 1);
  assert.deepEqual(detail[3].slice(0, 8), ['2026-12-04', "'=Achat", '60 - Achats', '', 'Général asso', 12.5, '', '=H3-F4+G4']);
  assert.equal((await a.get()).data().status, 'ok');
  assert.equal((await a.get()).data().ligne, 4);

  // Modification refusée si la ligne a changé entre-temps.
  const b = await db.collection('tresoOps').add({ kind: 'edit', row: 3, expect: 'Autre chose', nature: 'X', debit: 1, at: '2026-12-04T12:01:00Z', status: 'pending' });
  await synchroniserTresorerie();
  assert.equal((await b.get()).data().status, 'erreur');
  assert.equal(detail[2][1], 'Cotisation');

  // Modification correcte : les colonnes A:G et I:K, sans toucher au solde.
  await db.collection('tresoOps').add({ kind: 'edit', row: 3, expect: 'Cotisation', date: '2026-12-01', nature: 'Cotisation Marie', budget: '75 - Cotisations', compta: '756 - Cotisations', event: 'Général asso', debit: '', credit: 25, pointage: 'OK', comment: 'espèces', action: '', at: '2026-12-04T12:02:00Z', status: 'pending' });
  await synchroniserTresorerie();
  assert.equal(detail[2][1], 'Cotisation Marie'); assert.equal(detail[2][6], 25); assert.equal(detail[2][7], '=H2-F3+G3'); assert.equal(detail[2][9], 'espèces');

  // Suppression : la ligne 3 disparaît et la ligne remontée repart de la ligne 2.
  await db.collection('tresoOps').add({ kind: 'delete', row: 3, expect: 'Cotisation Marie', at: '2026-12-04T12:03:00Z', status: 'pending' });
  await synchroniserTresorerie();
  assert.equal(detail.length, 3);
  assert.equal(detail[2][1], "'=Achat");
  assert.equal(detail[2][7], '=H2-F3+G3');
  server.close();
});
