// Déclencheurs de la synchro rapide (apps-script/Code.gs) : installation, file des tâches, pannes, accès, partage avec GitHub.
// Le traitement lui-même est testé par npm run test:synchro (les tests sync-* exécutés sur Code.gs).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chargerCode } from './apps-script/google.mjs';
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const { aFaire, TACHES } = await import('../scripts/tour.mjs');
const { construire } = await import('../apps-script/construire.mjs');
const { initializeApp } = await import('firebase-admin/app');
const { getFirestore, Timestamp } = await import('firebase-admin/firestore');
initializeApp({ projectId: 'demo-bergers' });
const db = getFirestore(), etat = async () => (await db.doc('config/synchro').get()).data();
const TRESO = '170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs', MEMBRES = 'M'.repeat(30), PRINCIPAL = 'lesbergersduseignanx@gmail.com';

let faits, fcm, drive, monde, g;
function nouveau(env = {}, reseau) {
  faits = []; fcm = []; drive = [];
  const c = chargerCode({ env: { FIREBASE_PROJECT: 'demo-bergers', ...env }, reseau: (url, o) => {
    const p = o.payload && typeof o.payload === 'string' ? o.payload : '';
    if (url.includes('identitytoolkit')) { const t = JSON.parse(p).idToken; return t.startsWith('jeton-') ? [200, { users: [{ localId: t.slice(6) }] }] : [400, {}]; }
    if (url.includes('fcm.googleapis')) { fcm.push(JSON.parse(p).message.token); return [200, {}]; }
    if (url.includes('/changes/startPageToken')) return [200, { startPageToken: '1' }];
    if (url.includes('/drive/v3/changes')) return [200, { changes: drive.splice(0), newStartPageToken: '2' }];
    return reseau && reseau(url, o);
  } });
  ({ monde, ctx: g } = c);
  if (!reseau) for (const [t, x] of Object.entries(g.Bergers.TACHES)) x.faire = () => { faits.push(t); return {}; };
  g.toutRanger = () => { faits.push('pdf'); };
}
const relier = () => { g.installer(); g.doGet(); g.battement(); };
const poster = (quoi, jeton = 'jeton-remi') => g.doPost({ postData: { contents: JSON.stringify({ quoi, jeton }) } });

beforeEach(async () => {
  for (const c of ['config', 'agendasConf', 'adherents', 'vetements', 'echasses', 'agendasEvts', 'notifJetons']) for (const d of (await db.collection(c).get()).docs) await d.ref.delete();
  await db.doc('users/remi').set({ statut: 'actif' }); await db.doc('users/ancien').set({ statut: 'refuse' });
  await db.doc('agendasConf/trouves').set({ liste: [{ id: 'sorties@x', acces: 'writer' }] });
  await db.doc('adherents/conf').set({ lien: `https://docs.google.com/spreadsheets/d/${MEMBRES}/edit` });
  await db.doc('config/drive').set({ nb: 1 });
  nouveau();
});

test('Code.gs est à jour avec scripts/', async () => {
  assert.equal(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), await construire(), 'lancer npm run build:synchro');
});

test('avant l’ouverture de l’adresse, GitHub garde les synchros', async () => {
  g.installer();
  assert.deepEqual(monde.declencheurs.map((t) => t.source).sort(), ['horloge', TRESO, MEMBRES, PRINCIPAL, 'sorties@x'].sort());
  g.battement();
  assert.deepEqual(faits, ['pdf']); assert.deepEqual(aFaire(await etat()), TACHES);
  assert.match(g.doGet(), /C'est bon/);
  g.battement();
  assert.equal(monde.sommeil, 60000, 'une minute, une seule fois, pour laisser finir GitHub');
  assert.deepEqual([...new Set(faits)].sort(), ['pdf', ...TACHES].sort());
  assert.deepEqual(aFaire(await etat()), []);
  assert.equal((await etat()).url, 'https://script.google.com/macros/s/ID/exec');
});

test('chaque signal ne lance que ce qu’il faut', async () => {
  relier(); faits.length = 0;
  const uid = (s) => monde.declencheurs.find((t) => t.source === s).uid;
  g.surChangement({ triggerUid: uid('sorties@x') }); assert.deepEqual(faits.splice(0), ['sync-agendas', 'notifier']);
  g.surChangement({ triggerUid: uid(TRESO) }); assert.deepEqual(faits.splice(0), ['sync-tresorerie']);
  assert.equal(poster(['sync-agenda', 'notifier', 'inconnue']), 'ok'); assert.deepEqual(faits.splice(0), ['sync-agenda', 'notifier']);
  g.battement(); assert.deepEqual(faits, []);
  drive.push({ fileId: 'a' }); g.battement(); assert.deepEqual(faits.splice(0), ['sync-drive']);
  assert.equal(poster(['sync-agenda'], 'faux'), 'refus'); assert.equal(poster(['sync-agenda'], 'jeton-ancien'), 'refus'); assert.deepEqual(faits, []);
  // Demande arrivée pendant un passage : elle reste en attente et n'est pas perdue.
  monde.occupe = true; poster(['sync-vetements']); assert.deepEqual(faits, []);
  monde.occupe = false; poster([]); assert.deepEqual(faits, ['sync-vetements']);
});

test('les pages ouvertes sont prévenues seulement si l’agenda a changé', async () => {
  relier(); const avant = (await etat()).maj;
  poster(['sync-agenda']); assert.deepEqual((await etat()).maj, avant);
  g.Bergers.TACHES['sync-agenda'].faire = () => ({ versAppli: 1 });
  poster(['sync-agenda']); assert.ok((await etat()).maj.agenda.toMillis() > 0);
});

test('erreur passagère : reprise au battement suivant ; panne longue : rendue à GitHub', async () => {
  relier(); faits.length = 0;
  const T = g.Bergers.TACHES['sync-tresorerie'], ok = T.faire;
  T.faire = () => { throw new Error('panne'); };
  poster(['sync-tresorerie']); assert.deepEqual(aFaire(await etat()), []);
  T.faire = ok; g.battement(); assert.deepEqual(faits.splice(0), ['sync-tresorerie']);
  T.faire = () => { faits.push('essai'); throw new Error('panne'); };
  monde.props['ok_sync-tresorerie'] = String(Date.now() - 126 * 60e3);
  poster(['sync-tresorerie']); assert.deepEqual(aFaire(await etat()), ['sync-tresorerie']);
  faits.length = 0; poster(['sync-tresorerie']); g.battement(); assert.deepEqual(faits, [], 'pas d’insistance');
  assert.deepEqual(aFaire(await etat()), ['sync-tresorerie']);
});

test('un appel de l’appli ne prend à GitHub que ce qu’il fait, et un quart d’heure seulement', async () => {
  g.installer(); g.doGet();
  poster(['sync-agenda']); assert.deepEqual(faits, ['sync-agenda']);
  assert.deepEqual(aFaire(await etat()), TACHES.filter((t) => t !== 'sync-agenda'));
  // Le script est coupé par Google juste après avoir pris la main : GitHub reprend vite.
  g.prendreLaMain_('notifier');
  assert.ok(!aFaire(await etat()).includes('notifier')); assert.ok(aFaire(await etat(), Date.now() + 16 * 60e3).includes('notifier'));
});

test('limite du jour de Google atteinte : une heure de pause, puis reprise', async () => {
  relier(); faits.length = 0;
  const T = g.Bergers.TACHES['sync-agenda'], ok = T.faire;
  T.faire = () => { throw new Error('Service invoked too many times for one day: urlfetch.'); };
  poster(['sync-agenda', 'notifier']); assert.deepEqual(faits, []);
  T.faire = ok; g.battement(); g.surChangement({}); assert.deepEqual(faits, [], 'aucune insistance');
  monde.props.pause = String(Date.now() - 61 * 60e3);
  g.battement(); assert.deepEqual(faits, ['sync-agenda', 'notifier']);
});

test('un fichier modifié en boucle n’épuise pas le temps du jour', async () => {
  relier(); faits.length = 0;
  const uid = monde.declencheurs.find((t) => t.source === TRESO).uid, m = JSON.parse(monde.props.mesures);
  m.taches['sync-tresorerie'].n = 149; monde.props.mesures = JSON.stringify(m);
  g.surChangement({ triggerUid: uid }); g.surChangement({ triggerUid: uid }); assert.deepEqual(faits.splice(0), ['sync-tresorerie']);
  monde.props.complet = '0'; g.battement(); assert.ok(faits.includes('sync-tresorerie'));
});

test('Drive : seulement ce qui a changé, tout relu une fois par jour, un échec attend une demi-heure', async () => {
  const recu = [], T = () => g.Bergers.TACHES['sync-drive'];
  g.installer(); g.doGet(); T().faire = (x) => { recu.push(x && JSON.parse(JSON.stringify(x))); return {}; };
  g.battement(); assert.deepEqual(recu.splice(0), [undefined]);
  g.battement(); assert.deepEqual(recu, []);
  drive.push({ fileId: 'a', file: { parents: ['d'] } }, { fileId: 'b', removed: true });
  g.battement(); assert.deepEqual(recu.splice(0), [[{ id: 'a', parents: ['d'] }, { id: 'b', parents: [] }]]);
  g.battement(); assert.deepEqual(recu, []);
  const ok = T().faire; let essais = 0; T().faire = () => { essais++; throw new Error('Google Drive 500'); };
  drive.push({ fileId: 'c' }); g.battement(); g.battement(); assert.equal(essais, 1);
  T().faire = ok; drive.push({ fileId: 'e' }); monde.props.drive_echec = String(Date.now() - 31 * 60e3);
  g.battement(); assert.deepEqual(recu.splice(0), [[{ id: 'c', parents: [] }, { id: 'e', parents: [] }]], 'rien n’est perdu');
  monde.props.drive_tout = String(Date.now() - 25 * 3600e3); g.battement(); assert.deepEqual(recu.splice(0), [undefined]);
  const m = JSON.parse(monde.props.mesures); assert.equal(m.taches['sync-drive'].echecs, 1); assert.equal(m.taches['sync-drive'].erreur, '500');
  assert.ok((await db.doc('config/synchroMesures').get()).data().jour.taches['sync-agenda'].n >= 1);
});

test('sans nouvelle depuis 130 minutes, ou après désinstallation, GitHub reprend', async () => {
  relier();
  assert.deepEqual(aFaire(await etat(), Date.now() + 131 * 60e3), TACHES);
  g.desinstaller(); assert.equal(monde.declencheurs.length, 0); assert.deepEqual(aFaire(await etat()), TACHES);
});

test('notification de test : seulement ses propres téléphones', async () => {
  await db.doc('notifJetons/t1').set({ uid: 'remi', jeton: 't1' }); await db.doc('notifJetons/t2').set({ uid: 'autre', jeton: 't2' });
  assert.equal(poster('notif-test'), 'envoyes:1'); assert.deepEqual(fcm, ['t1']);
});

test('les autres agendas de la Gmail des Bergers n’entrent jamais dans l’appli', async () => {
  let acces = 'owner';
  const cal = (id, accessRole = 'owner') => ({ id, summary: id, accessRole });
  nouveau({ AGENDAS_CONNUS: '1' }, (url, o) => {
    if (!url.includes('/calendar/v3/')) return null;
    if (url.includes('/users/me/calendarList')) return o.method === 'post' ? [404, {}] : [200, { items: [cal(PRINCIPAL), cal('prive@x'), ...(acces ? [cal('sorties@x', acces)] : [])] }];
    return [200, { items: [{ id: 'e', summary: 'Secret', start: { date: '2027-01-01' }, end: { date: '2027-01-02' } }] }];
  });
  g.Bergers.TACHES['sync-agendas'].faire();
  assert.deepEqual((await db.collection('agendasEvts').get()).docs.map((d) => d.data().nom), ['sorties@x']);
  // Agenda relié non partagé, ou en lecture seule : on s'arrête sans rien effacer.
  acces = 'reader'; assert.throws(() => g.Bergers.TACHES['sync-agendas'].faire(), /modifiable/);
  acces = ''; assert.throws(() => g.Bergers.TACHES['sync-agendas'].faire(), /partagé/);
  assert.equal((await db.collection('agendasEvts').get()).size, 1);
});

test('chemins, fusion et transactions comme avec Firebase', async () => {
  const b = g.Bergers.getFirestore();
  await db.doc('config/essai').set({ a: { x: 1, 'clé-1': 2 }, l: [1, 2.5, null, true], q: Timestamp.fromMillis(5) });
  b.doc('config/essai').set({ a: { 'clé-1': 3 } }, { merge: true });
  assert.deepEqual((await db.doc('config/essai').get()).data(), { a: { x: 1, 'clé-1': 3 }, l: [1, 2.5, null, true], q: Timestamp.fromMillis(5) });
  assert.throws(() => b.doc('config/absent').update({ a: 1 }));
  let tours = 0;
  b.runTransaction((tx) => { const s = tx.get(b.doc('config/essai')); if (!tours++) b.doc('config/essai').update({ v: 1 }); tx.update(b.doc('config/essai'), { v: (s.data().v || 0) + 1 }); });
  assert.equal(tours, 2); assert.equal((await db.doc('config/essai').get()).data().v, 2);
  await db.doc('config/essai/sous/un').set({ a: 1 }); b.recursiveDelete(b.doc('config/essai'));
  assert.equal((await db.doc('config/essai/sous/un').get()).exists, false);
});
