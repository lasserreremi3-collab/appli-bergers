// Test de la synchro rapide (apps-script/synchro/synchro.gs) : le script Google tourne ici avec de faux services Google
// et l'émulateur Firestore, puis on vérifie que la synchro GitHub lui laisse la main sans rien écrire en double.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';

const EMU = process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const entete = ['Date', 'Nature opération', 'Affectation globale', 'Affectation détail', 'Type évènement', 'Débit', 'Crédit', 'Solde', 'Pointage banque', 'Commentaire', 'Action'];
let detail, panne = false, ajoutsFichier = 0, fcm = [];
const remettre = () => { detail = [entete, [46000, 'Report', '', '', 'Général asso', '', 1000, 1000, 'OK'], [46001, 'Cotisation', '75 - Cotisations', '', 'Général asso', '', 20, '=H2-F3+G3', 'OK']]; };

// Faux Google Sheets, commun au script Google et à la synchro GitHub.
function sheets(adresse, corps) {
  const u = new URL(adresse), p = decodeURIComponent(u.pathname);
  if (panne) return [500, { error: { message: 'panne' } }];
  if (p.includes('/values/')) {
    const a1 = p.split('!')[1];
    if (p.includes('Détail')) return [200, { values: a1 === 'A1:B3000' ? detail.map((r) => r.slice(0, 2)) : detail }];
    return [200, { values: [['DEPENSES', '', '', 'RECETTES'], ['60 - Achats', '', 500, 'été', '', 300]] }];
  }
  if (p.endsWith('values:batchUpdate')) {
    for (const { range, values } of corps.data) {
      const m = range.match(/!([A-K])(\d+)/), r = Number(m[2]) - 1, c = m[1].charCodeAt(0) - 65;
      if (r >= detail.length) ajoutsFichier++;
      while (detail.length <= r) detail.push([]);
      values[0].forEach((v, k) => { detail[r][c + k] = v; });
    }
    return [200, {}];
  }
  if (p.endsWith(':batchUpdate')) { detail.splice(corps.requests[0].deleteDimension.range.startIndex, 1); return [200, {}]; }
  if (u.searchParams.get('ranges')) return [200, { sheets: [{ data: [{ rowData: [{ values: [{}, {}, { dataValidation: { condition: { type: 'ONE_OF_LIST', values: [{ userEnteredValue: '60 - Achats' }] } } }] }] }] }] }];
  return [200, { sheets: [{ properties: { title: 'Détail', sheetId: 7 } }] }];
}
const server = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  const [code, j] = sheets('http://x' + req.url, b ? JSON.parse(b) : null);
  res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j));
});
await new Promise((r) => server.listen(0, r));
Object.assign(process.env, { SHEETS_API_BASE: `http://127.0.0.1:${server.address().port}`, SHEETS_FAKE_TOKEN: 'test', TRESO_SHEET_ID: 'S', FIREBASE_PROJECT: 'demo-bergers' });
const { synchroniserTresorerie } = await import('../scripts/sync-tresorerie.mjs');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
const db = getFirestore();

// Faux services Apps Script (tous synchrones, comme les vrais).
const reponse = ([code, corps]) => ({ getResponseCode: () => code, getContentText: () => (typeof corps === 'string' ? corps : JSON.stringify(corps)) });
function fetchGoogle(url, o = {}) {
  const corps = o.payload ? JSON.parse(o.payload) : null;
  if (url.startsWith('https://sheets.googleapis.com/')) return reponse(sheets(url, corps));
  if (url.startsWith('https://fcm.googleapis.com/')) { fcm.push(corps.message.token); return reponse([200, {}]); }
  if (url.startsWith('https://identitytoolkit.googleapis.com/')) return reponse(corps.idToken.startsWith('jeton-') ? [200, { users: [{ localId: corps.idToken.slice(6) }] }] : [400, {}]);
  if (!url.startsWith('https://firestore.googleapis.com/')) throw new Error('adresse inattendue ' + url);
  const args = ['-s', '--noproxy', '*', '-X', o.method.toUpperCase(), '-w', '\n%{http_code}', '-H', 'Authorization: Bearer owner', '-H', 'Content-Type: application/json'];
  if (corps) args.push('--data-binary', '@-');
  const s = execFileSync('curl', [...args, url.replace('https://firestore.googleapis.com', 'http://' + EMU)], { input: o.payload || '', encoding: 'utf8' });
  const i = s.lastIndexOf('\n');
  return reponse([Number(s.slice(i + 1)), s.slice(0, i)]);
}
let declencheurs = [];
const creer = (d) => ({ create: () => declencheurs.push(d) });
const g = vm.createContext({
  console: { log() {}, error() {} }, encodeURIComponent,
  UrlFetchApp: { fetch: fetchGoogle },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  Utilities: {
    DigestAlgorithm: { SHA_1: 1 }, Charset: { UTF_8: 1 },
    computeDigest: (_a, s) => [...createHash('sha1').update(s).digest()].map((b) => (b > 127 ? b - 256 : b)),
    formatDate: () => '2026-12-23'
  },
  ContentService: { createTextOutput: (t) => t },
  ScriptApp: {
    getOAuthToken: () => 'x', getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/ID/exec' }),
    getProjectTriggers: () => [...declencheurs], deleteTrigger: (d) => { declencheurs = declencheurs.filter((x) => x !== d); },
    newTrigger: (f) => ({ forSpreadsheet: () => ({ onChange: () => creer(f) }), timeBased: () => ({ everyMinutes: () => creer(f) }) })
  }
});
vm.runInContext(readFileSync(new URL('../apps-script/synchro/synchro.gs', import.meta.url), 'utf8').replace("const PROJET = 'bergers-du-seignanx'", "const PROJET = 'demo-bergers'"), g);
const relais = db.doc('tresorerie/relais'), feuille = db.doc('tresorerie/sheet');
const poster = (d) => g.doPost({ postData: { contents: JSON.stringify(d) } });
const saisie = (x = {}) => db.collection('tresoOps').add({ kind: 'add', date: '2026-12-23', nature: 'Achat', debit: 12.5, credit: '', at: new Date().toISOString(), status: 'pending', ...x });

test('synchro rapide de la trésorerie', async (t) => {
  for (const c of ['tresoOps', 'notifJetons']) for (const d of (await db.collection(c).get()).docs) await d.ref.delete();
  await feuille.delete(); await relais.delete(); remettre();
  await db.doc('users/remi').set({ statut: 'actif' }); await db.doc('users/ancien').set({ statut: 'refuse' });

  await t.test('même copie que la synchro GitHub, donc aucune réécriture au passage de relais', async () => {
    await synchroniserTresorerie();
    const avant = (await feuille.get()).data();
    g.installer();
    const apres = (await feuille.get()).data();
    assert.equal(apres.empreinte, avant.empreinte);
    assert.equal(apres.rows, avant.rows); assert.equal(apres.lists, avant.lists);
    assert.deepEqual([...declencheurs].sort(), ['controle', 'surChangement']);
    assert.equal(g.doGet().startsWith('C\'est bon'), true);
    assert.equal((await relais.get()).data().url, 'https://script.google.com/macros/s/ID/exec');
  });

  await t.test('GitHub laisse la main, la saisie part tout de suite, une seule fois', async () => {
    const a = await saisie({ nature: '=Achat' });
    assert.deepEqual(await synchroniserTresorerie(), { relais: true });
    assert.equal((await a.get()).data().status, 'pending');
    assert.equal(poster({ quoi: 'tresorerie', jeton: 'jeton-remi' }), 'ok');
    assert.equal(poster({ quoi: 'tresorerie', jeton: 'jeton-remi' }), 'ok');
    assert.deepEqual(detail[3].slice(0, 8), ['2026-12-23', "'=Achat", '', '', '', 12.5, '', '=H3-F4+G4']);
    assert.equal(ajoutsFichier, 1);
    assert.equal((await a.get()).data().status, 'ok'); assert.equal((await a.get()).data().ligne, 4);
    assert.ok((await relais.get()).data().mesures.dernierDelaiMs >= 0);
  });

  await t.test('modification refusée si la ligne a changé, puis suppression avec solde recalculé', async () => {
    const b = await saisie({ kind: 'edit', row: 3, expect: 'Autre' });
    g.surChangement();
    assert.equal((await b.get()).data().status, 'erreur');
    await saisie({ kind: 'delete', row: 3, expect: 'Cotisation' });
    g.controle();
    assert.equal(detail.length, 3); assert.equal(detail[2][7], '=H2-F3+G3');
  });

  await t.test('demande déjà réservée ailleurs : jamais écrite deux fois', async () => {
    const c = await saisie(), n = detail.length;
    const vue = g.chercher_('tresoOps', 'status', ['pending'])[0];
    await c.update({ status: 'encours' });
    assert.equal(g.reserver_(vue), false);
    g.controle();
    assert.equal(detail.length, n);
    await c.delete();
  });

  await t.test('inconnus et comptes non validés refusés ; test de notification limité à soi', async () => {
    assert.equal(poster({ quoi: 'tresorerie', jeton: 'faux' }), 'refus');
    assert.equal(poster({ quoi: 'tresorerie', jeton: 'jeton-ancien' }), 'refus');
    assert.equal(poster({}), 'refus');
    await db.doc('notifJetons/t1').set({ uid: 'remi', jeton: 't1' }); await db.doc('notifJetons/t2').set({ uid: 'autre', jeton: 't2' });
    assert.equal(poster({ quoi: 'notif-test', jeton: 'jeton-remi' }), 'envoyes:1');
    assert.deepEqual(fcm, ['t1']);
  });

  await t.test('panne, silence ou arrêt : GitHub reprend', async () => {
    panne = true; assert.throws(() => g.controle()); panne = false;
    assert.equal((await synchroniserTresorerie()).relais, undefined);
    g.controle(); assert.equal((await synchroniserTresorerie()).relais, true);
    await relais.update({ battement: Timestamp.fromMillis(Date.now() - 76 * 60e3) });
    assert.equal((await synchroniserTresorerie()).relais, undefined);
    g.controle(); g.desinstaller();
    assert.equal(declencheurs.length, 0);
    assert.equal((await synchroniserTresorerie()).relais, undefined);
  });
  server.close();
});
