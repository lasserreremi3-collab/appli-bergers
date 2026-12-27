import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { Timestamp } from 'firebase/firestore';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, addDoc, getDocs, query, where } from 'firebase/firestore';

const rules = readFileSync('firestore.rules', 'utf8');
const OWNER = (rules.match(/ownerEmail\(\) \{ return '([^']+)'/) || [])[1];
let env;

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-bergers', firestore: { rules, host: '127.0.0.1', port: 8080 } });
});
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const u = (uid, roles, statut = 'actif') => setDoc(doc(db, 'users', uid), { nom: uid, email: uid + '@x.fr', photo: '', statut, roles, creeLe: 1 });
    await u('presidente', ['presidente']);
    await u('vice', ['vice_president']);
    await u('tresoriere', ['tresoriere', 'sol']);
    await u('secretaire', ['secretaire']);
    await u('danseur', ['echasses']);
    await u('membre', ['membre']);
    await u('bureau', ['bureau']);
    await u('coach', ['entraineur']);
    await u('musico', ['membre', 'musicien']);
    await u('papa', ['membre', 'parent']);
    await setDoc(doc(db, 'users', 'commis'), { nom: 'commis', email: 'commis@x.fr', photo: '', statut: 'actif', roles: ['membre'], commissions: ['c1'], creeLe: 1 });
    await setDoc(doc(db, 'evenements', 'e9'), { type: 'evenement', titre: 'Fête', debut: 3 });
    await setDoc(doc(db, 'config', 'drive'), { parts: 1 });
    await u('attente', [], 'en_attente');
    await setDoc(doc(db, 'evenements', 'e1'), { type: 'sortie', titre: 'Marché', debut: Timestamp.fromMillis(Date.now() + 10 * 86400e3) });
    await setDoc(doc(db, 'evenements', 'eProche'), { type: 'sortie', titre: 'Carnaval', debut: Timestamp.fromMillis(Date.now() + 86400e3) });
    await setDoc(doc(db, 'evenements', 'eEnt'), { type: 'entrainement', titre: 'Entraînement', debut: Timestamp.fromMillis(Date.now() + 86400e3) });
    await setDoc(doc(db, 'documents', 'd1'), { titre: 'Budget', url: 'https://x', pole: 'tresorerie' });
    await setDoc(doc(db, 'reunions', 'r1'), { titre: 'Bureau', debut: 1, convoques: ['bureau'] });
  });
});
const as = (uid, email) => env.authenticatedContext(uid, { email: email || uid + '@x.fr', email_verified: true }).firestore();

test('un nouveau compte ne peut créer qu’une demande en attente sans rôle', async () => {
  const db = as('nouveau');
  await assertFails(setDoc(doc(db, 'users', 'nouveau'), { nom: 'N', email: 'nouveau@x.fr', statut: 'actif', roles: ['presidente'], creeLe: 1 }));
  await assertFails(setDoc(doc(db, 'users', 'nouveau'), { nom: 'N', email: 'nouveau@x.fr', statut: 'en_attente', roles: ['membre'], creeLe: 1 }));
  await assertFails(setDoc(doc(db, 'users', 'nouveau'), { nom: 'N', email: 'autre@x.fr', statut: 'en_attente', roles: [], creeLe: 1 }));
  await assertSucceeds(setDoc(doc(db, 'users', 'nouveau'), { nom: 'N', email: 'nouveau@x.fr', photo: '', statut: 'en_attente', roles: [], creeLe: 1 }));
});

test('une personne en attente ne voit rien d’autre que sa fiche', async () => {
  const db = as('attente');
  await assertSucceeds(getDoc(doc(db, 'users', 'attente')));
  await assertFails(getDoc(doc(db, 'users', 'membre')));
  await assertFails(getDoc(doc(db, 'evenements', 'e1')));
  await assertFails(updateDoc(doc(db, 'users', 'attente'), { statut: 'actif' }));
});

test('seule la présidente change les rôles et valide les accès', async () => {
  await assertSucceeds(updateDoc(doc(as('presidente'), 'users', 'attente'), { statut: 'actif', roles: ['membre'] }));
  await assertSucceeds(updateDoc(doc(as('vice'), 'users', 'membre'), { roles: ['membre'] })); // vice-président = mêmes droits
  await assertFails(updateDoc(doc(as('tresoriere'), 'users', 'membre'), { roles: ['secretaire'] }));
  await assertFails(updateDoc(doc(as('membre'), 'users', 'membre'), { roles: ['presidente'] }));
  await assertFails(updateDoc(doc(as('presidente'), 'users', 'membre'), { roles: ['roi'] }));
  await assertSucceeds(updateDoc(doc(as('membre'), 'users', 'membre'), { nom: 'Nouveau nom', telephone: '0600000000' }));
});

test('surnom : rempli par la présidence seulement', async () => {
  await assertSucceeds(updateDoc(doc(as('presidente'), 'users', 'danseur'), { surnom: 'Titi' }));
  await assertSucceeds(updateDoc(doc(as('vice'), 'users', 'danseur'), { surnom: '' }));
  await assertFails(updateDoc(doc(as('presidente'), 'users', 'danseur'), { surnom: 'x'.repeat(31) }));
  await assertFails(updateDoc(doc(as('danseur'), 'users', 'danseur'), { surnom: 'Moi' }));
  await assertFails(updateDoc(doc(as('secretaire'), 'users', 'danseur'), { surnom: 'Titi' }));
  await updateDoc(doc(as('presidente'), 'users', 'danseur'), { surnom: 'Titi' });
  await assertSucceeds(updateDoc(doc(as('danseur'), 'users', 'danseur'), { nom: 'Nouveau nom' }));
});

test('la Gmail des Bergers est administratrice', async () => {
  const db = as('owner', OWNER);
  await assertSucceeds(setDoc(doc(db, 'users', 'owner'), { nom: 'Bergers', email: OWNER, photo: '', statut: 'actif', roles: ['presidente'], creeLe: 1 }));
  await assertSucceeds(updateDoc(doc(db, 'users', 'membre'), { roles: ['secretaire'], statut: 'actif' }));
  const pirate = env.authenticatedContext('pirate', { email: OWNER, email_verified: false }).firestore();
  await assertFails(setDoc(doc(pirate, 'users', 'pirate'), { nom: 'P', email: OWNER, statut: 'actif', roles: ['presidente'], creeLe: 1 }));
});

test('événements : le bureau crée, les membres lisent et répondent pour eux seuls', async () => {
  await assertSucceeds(setDoc(doc(as('secretaire'), 'evenements', 'e2'), { type: 'entrainement', titre: 'Entraînement', debut: 2 }));
  await assertFails(setDoc(doc(as('danseur'), 'evenements', 'e3'), { type: 'sortie', titre: 'X', debut: 2 }));
  await assertFails(setDoc(doc(as('secretaire'), 'evenements', 'e4'), { type: 'fete', titre: 'X', debut: 2 }));
  await assertSucceeds(getDoc(doc(as('membre'), 'evenements', 'e9')));
  await assertSucceeds(setDoc(doc(as('danseur'), 'evenements', 'e1', 'presences', 'danseur'), { reponse: 'oui', categorie: 'echasses' }));
  await assertFails(setDoc(doc(as('danseur'), 'evenements', 'e1', 'presences', 'membre'), { reponse: 'oui' }));
  // Sortie dans moins de 2 jours : réponses bloquées (sauf présidence) ; entraînement : pas bloqué.
  await assertFails(setDoc(doc(as('danseur'), 'evenements', 'eProche', 'presences', 'danseur'), { reponse: 'non', categorie: 'echasses' }));
  await assertFails(setDoc(doc(as('danseur'), 'evenements', 'eEnt', 'presences', 'danseur'), { reponse: 'non', categorie: 'echasses' }));
  await assertSucceeds(setDoc(doc(as('membre'), 'evenements', 'e1', 'benevoles', 'membre'), { taches: [0] }));
  await assertFails(setDoc(doc(as('attente'), 'evenements', 'e1', 'benevoles', 'attente'), { taches: [0] }));
  await assertSucceeds(deleteDoc(doc(as('presidente'), 'evenements', 'e1')));
});

test('documents des pôles : chacun modifie son pôle, le bureau consulte, les autres non', async () => {
  await assertSucceeds(getDoc(doc(as('secretaire'), 'documents', 'd1')));
  await assertFails(getDoc(doc(as('danseur'), 'documents', 'd1')));
  await assertFails(setDoc(doc(as('secretaire'), 'documents', 'd2'), { titre: 'Budget', url: 'https://x', pole: 'tresorerie' }));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'documents', 'd2'), { titre: 'Budget', url: 'https://x', pole: 'tresorerie' }));
  await assertSucceeds(setDoc(doc(as('secretaire'), 'documents', 'd3'), { titre: 'CR', url: 'https://x', pole: 'secretariat' }));
  await assertSucceeds(setDoc(doc(as('vice'), 'documents', 'd4'), { titre: 'Courrier', url: 'https://x', pole: 'presidence' }));
  await assertFails(setDoc(doc(as('secretaire'), 'documents', 'd5'), { titre: 'Projet', url: 'https://x', pole: 'projets' }));
  await assertFails(deleteDoc(doc(as('secretaire'), 'documents', 'd1')));
});

test('cotisations : la trésorerie, la secrétaire et la présidence modifient, le membre voit la sienne', async () => {
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'cotisations', 'membre'), { saison: '2026-2027', payee: true }));
  await assertSucceeds(setDoc(doc(as('presidente'), 'cotisations', 'membre'), { saison: '2026-2027', payee: false }));
  await assertSucceeds(setDoc(doc(as('secretaire'), 'cotisations', 'membre'), { saison: '2026-2027', payee: false }));
  await assertFails(setDoc(doc(as('bureau'), 'cotisations', 'membre'), { saison: '2026-2027', payee: true }));
  await assertSucceeds(getDoc(doc(as('membre'), 'cotisations', 'membre')));
  await assertFails(getDoc(doc(as('membre'), 'cotisations', 'danseur')));
});

test('réunions : présidence et secrétariat les créent, chacun répond pour soi', async () => {
  await assertSucceeds(setDoc(doc(as('secretaire'), 'reunions', 'r2'), { titre: 'CA', debut: 2, convoques: ['bureau'] }));
  await assertFails(setDoc(doc(as('tresoriere'), 'reunions', 'r4'), { titre: 'CA', debut: 2, convoques: ['bureau'] }));
  await assertFails(setDoc(doc(as('danseur'), 'reunions', 'r3'), { titre: 'X', debut: 2, convoques: [] }));
  await assertSucceeds(setDoc(doc(as('vice'), 'reunions', 'r1', 'reponses', 'vice'), { vient: true }));
  await assertFails(setDoc(doc(as('vice'), 'reunions', 'r1', 'reponses', 'presidente'), { vient: true }));
});

test('la présidente liste les demandes en attente', async () => {
  const s = await assertSucceeds(getDocs(query(collection(as('presidente'), 'users'), where('statut', '==', 'en_attente'))));
  if (s.size !== 1) throw new Error('attendu 1 demande');
});

test('trésorerie : seules la trésorerie et la présidence voient et saisissent', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'tresorerie', 'sheet'), { rows: '[]' }); });
  await assertFails(getDoc(doc(as('secretaire'), 'tresorerie', 'sheet')));
  await assertSucceeds(getDoc(doc(as('vice'), 'tresorerie', 'sheet')));
  await assertSucceeds(getDoc(doc(as('tresoriere'), 'tresorerie', 'sheet')));
  await assertFails(getDoc(doc(as('danseur'), 'tresorerie', 'sheet')));
  await assertFails(setDoc(doc(as('tresoriere'), 'tresorerie', 'sheet'), { rows: '[1]' }));
  const op = (uid) => ({ kind: 'add', date: '2026-12-04', nature: 'Achat', debit: 10, credit: '', by: uid, byName: uid, at: '2026-12-04T12:00:00Z', status: 'pending' });
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'tresoOps', 'o1'), op('tresoriere')));
  await assertSucceeds(setDoc(doc(as('presidente'), 'tresoOps', 'o2'), op('presidente')));
  await assertFails(setDoc(doc(as('secretaire'), 'tresoOps', 'o3'), op('secretaire')));
  await assertFails(setDoc(doc(as('tresoriere'), 'tresoOps', 'o4'), { ...op('tresoriere'), status: 'ok' }));
  await assertFails(setDoc(doc(as('tresoriere'), 'tresoOps', 'o5'), op('presidente')));
  await assertFails(updateDoc(doc(as('tresoriere'), 'tresoOps', 'o1'), { status: 'ok' }));
  await assertSucceeds(getDoc(doc(as('tresoriere'), 'tresoOps', 'o1')));
  await assertFails(getDoc(doc(as('secretaire'), 'tresoOps', 'o1')));
});

test('membres : tous les rendez-vous (accompagnants aux sorties et entraînements) ; danseurs et entraîneur : tout', async () => {
  await assertSucceeds(getDoc(doc(as('membre'), 'evenements', 'e9')));
  await assertSucceeds(getDoc(doc(as('membre'), 'evenements', 'e1')));
  await assertSucceeds(getDocs(query(collection(as('membre'), 'evenements'), where('type', '==', 'evenement'))));
  await assertSucceeds(getDocs(collection(as('membre'), 'evenements')));
  await assertSucceeds(getDocs(collection(as('danseur'), 'evenements')));
  await assertSucceeds(getDoc(doc(as('coach'), 'evenements', 'e1')));
  await assertSucceeds(setDoc(doc(as('membre'), 'evenements', 'e9', 'presences', 'membre'), { reponse: 'oui', categorie: 'membre' }));
  await assertFails(getDocs(collection(as('membre'), 'users')));
  await assertSucceeds(getDoc(doc(as('membre'), 'users', 'membre')));
});

test('agenda : présidence et secrétariat modifient, l’entraîneur seulement les entraînements, le bureau lit', async () => {
  await assertSucceeds(setDoc(doc(as('coach'), 'evenements', 'e5'), { type: 'entrainement', titre: 'Entraînement', debut: 2 }));
  await assertFails(setDoc(doc(as('coach'), 'evenements', 'e6'), { type: 'sortie', titre: 'X', debut: 2 }));
  await assertFails(updateDoc(doc(as('coach'), 'evenements', 'e1'), { titre: 'Y' }));
  await assertFails(setDoc(doc(as('bureau'), 'evenements', 'e7'), { type: 'sortie', titre: 'X', debut: 2 }));
  await assertFails(setDoc(doc(as('tresoriere'), 'evenements', 'e7'), { type: 'sortie', titre: 'X', debut: 2 }));
  await assertSucceeds(setDoc(doc(as('vice'), 'evenements', 'e7'), { type: 'sortie', titre: 'X', debut: 2 }));
  await assertSucceeds(getDoc(doc(as('bureau'), 'evenements', 'e1')));
});

test('mémo de l’entraîneur : l’entraîneur et la présidence écrivent, les danseurs lisent', async () => {
  await assertSucceeds(setDoc(doc(as('coach'), 'evenements', 'e1', 'memo', 'main'), { note: 'Rondeau', danses: [] }));
  await assertSucceeds(setDoc(doc(as('presidente'), 'evenements', 'e1', 'memo', 'main'), { note: 'Rondeau 2', danses: [] }));
  await assertFails(setDoc(doc(as('danseur'), 'evenements', 'e1', 'memo', 'main'), { note: 'x', danses: [] }));
  await assertSucceeds(getDoc(doc(as('danseur'), 'evenements', 'e1', 'memo', 'main')));
  await assertFails(getDoc(doc(as('membre'), 'evenements', 'e1', 'memo', 'main')));
});

test('commissions et Drive : bureau et membres d’une commission lisent, l’entraîneur non ; la présidente les attribue', async () => {
  await assertSucceeds(getDoc(doc(as('bureau'), 'config', 'drive')));
  await assertSucceeds(getDoc(doc(as('commis'), 'config', 'drive')));
  for (const [n, f] of [['coach drive', () => getDoc(doc(as('coach'), 'config', 'drive'))], ['membre drive', () => getDoc(doc(as('membre'), 'config', 'drive'))],
    ['self comm', () => updateDoc(doc(as('membre'), 'users', 'membre'), { commissions: ['c3'] })]]) {
    try { await assertFails(f()); } catch (e) { throw new Error(n + ' : ' + e.message); }
  }
  await assertSucceeds(updateDoc(doc(as('presidente'), 'users', 'membre'), { commissions: ['c1'] }));
  await assertSucceeds(updateDoc(doc(as('presidente'), 'users', 'membre'), { roles: ['entraineur', 'bureau', 'ca'] }));
});

test('contrats de prestation : présidence seulement', async () => {
  const c = { donnees: { orgNom: 'X' }, organisateur: 'X', date: '2026-09-11', total: 1000, majPar: 'P', majLe: 1, pdf: { etat: 'demande', html: '<p>x</p>', nom: 'c' } };
  await assertSucceeds(setDoc(doc(as('presidente'), 'contrats', 'c1'), c));
  await assertSucceeds(getDoc(doc(as('vice'), 'contrats', 'c1')));
  await assertSucceeds(setDoc(doc(as('vice'), 'presidence', 'contrat'), { nom: 'N' }));
  for (const u of ['secretaire', 'tresoriere', 'bureau', 'danseur', 'membre']) {
    await assertFails(getDoc(doc(as(u), 'contrats', 'c1')));
    await assertFails(setDoc(doc(as(u), 'contrats', 'c2'), c));
    await assertFails(getDoc(doc(as(u), 'presidence', 'contrat')));
  }
  await assertFails(setDoc(doc(as('presidente'), 'contrats', 'c3'), { ...c, autre: 1 }));
});

test('autres agendas : chacun ne lit que les agendas de ses rôles ; présidence et secrétariat écrivent', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'agendasEvts', 'kb'), { nom: 'Bureau', roles: ['bureau'], evts: [] });
    await setDoc(doc(db, 'agendasEvts', 'ke'), { nom: 'Entraînements', roles: ['echasses', 'sol', 'entraineur'], evts: [] });
    await setDoc(doc(db, 'agendasEvts', 'kt'), { nom: 'Fériés', roles: ['tous'], evts: [] });
  });
  await assertSucceeds(getDoc(doc(as('secretaire'), 'agendasEvts', 'kb')));
  await assertFails(getDoc(doc(as('danseur'), 'agendasEvts', 'kb')));
  await assertSucceeds(getDoc(doc(as('danseur'), 'agendasEvts', 'ke')));
  await assertSucceeds(getDoc(doc(as('membre'), 'agendasEvts', 'ke')));
  await assertFails(getDoc(doc(as('membre'), 'agendasEvts', 'kb')));
  await assertSucceeds(getDoc(doc(as('membre'), 'agendasEvts', 'kt')));
  await assertSucceeds(getDoc(doc(as('vice'), 'agendasEvts', 'ke')));
  const op = (uid, key) => ({ kind: 'add', key, titre: 'x', date: '2027-01-01', status: 'pending', uid });
  await assertSucceeds(setDoc(doc(as('secretaire'), 'agendasOps', 'o1'), op('secretaire', 'kb')));
  await assertSucceeds(setDoc(doc(as('coach'), 'agendasOps', 'o2'), op('coach', 'ke')));
  await assertFails(setDoc(doc(as('coach'), 'agendasOps', 'o3'), op('coach', 'kb')));
  await assertFails(setDoc(doc(as('danseur'), 'agendasOps', 'o4'), op('danseur', 'ke')));
  await assertSucceeds(setDoc(doc(as('vice'), 'agendasConf', 'main'), { roles: {} }));
  await assertSucceeds(setDoc(doc(as('presidente'), 'agendasConf', 'main'), { roles: {} }));
  await assertFails(getDoc(doc(as('secretaire'), 'agendasConf', 'trouves')));
  await assertSucceeds(getDoc(doc(as('vice'), 'agendasConf', 'trouves')));
});

test('autres agendas : présence et mémo', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'agendasEvts', 'ke'), { nom: 'Entraînements', roles: ['echasses', 'sol', 'entraineur'], evts: [] });
  });
  await assertSucceeds(setDoc(doc(as('danseur'), 'agendasPres', 'ke__g1', 'reponses', 'danseur'), { reponse: 'oui', nom: 'd' }));
  await assertSucceeds(setDoc(doc(as('membre'), 'agendasPres', 'ke__g1', 'reponses', 'membre'), { reponse: 'oui', nom: 'm' }));
  await assertFails(setDoc(doc(as('danseur'), 'agendasPres', 'ke__g1', 'reponses', 'autre'), { reponse: 'oui' }));
  await assertSucceeds(setDoc(doc(as('coach'), 'agendasPres', 'ke__g1', 'memo', 'main'), { note: 'x', danses: [] }));
  await assertSucceeds(getDoc(doc(as('danseur'), 'agendasPres', 'ke__g1', 'memo', 'main')));
  await assertFails(setDoc(doc(as('danseur'), 'agendasPres', 'ke__g1', 'memo', 'main'), { note: 'x' }));
});

test('musiciens : ils voient et répondent seulement aux rendez-vous où l’on a besoin de musiciens', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'evenements', 'm1'), { type: 'sortie', titre: 'Fête', debut: Timestamp.fromMillis(Date.now() + 10 * 86400e3), besoinMusiciens: true });
    await setDoc(doc(db, 'evenements', 'm2'), { type: 'entrainement', titre: 'Entr', debut: 6 });
    await setDoc(doc(db, 'agendasEvts', 'kb'), { nom: 'Bureau', roles: ['bureau'], evts: [] });
  });
  const mu = as('musico');
  await assertSucceeds(getDoc(doc(mu, 'evenements', 'm1')));
  await assertSucceeds(getDoc(doc(mu, 'evenements', 'm2')));
  await assertSucceeds(getDocs(query(collection(mu, 'evenements'), where('besoinMusiciens', '==', true))));
  await assertSucceeds(getDocs(query(collection(as('membre'), 'evenements'), where('besoinMusiciens', '==', true))));
  await assertSucceeds(setDoc(doc(mu, 'evenements', 'm1', 'presences', 'musico'), { reponse: 'oui', categorie: 'musicien' }));
  // Agenda relié que le musicien ne voit pas : seulement si la présidence a demandé des musiciens.
  await assertFails(setDoc(doc(mu, 'agendasPres', 'kb__g1', 'reponses', 'musico'), { reponse: 'oui' }));
  await assertFails(setDoc(doc(as('membre'), 'musiciens', 'kb__g1'), { titre: 'X', debut: 1 }));
  await assertSucceeds(setDoc(doc(as('presidente'), 'musiciens', 'kb__g1'), { titre: 'Concert', lieu: '', description: '', debut: 1, fin: null, journee: false, agenda: 'Bureau', par: 'P', le: 1 }));
  await assertSucceeds(getDocs(collection(mu, 'musiciens')));
  await assertFails(getDocs(collection(as('membre'), 'musiciens')));
  await assertSucceeds(setDoc(doc(mu, 'agendasPres', 'kb__g1', 'reponses', 'musico'), { reponse: 'oui' }));
  // Seule la présidente donne le rôle.
  await assertSucceeds(updateDoc(doc(as('presidente'), 'users', 'membre'), { roles: ['membre', 'musicien'] }));
});

test('agenda « Membres » : visible par tous les membres validés, quel que soit leur rôle', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'agendasEvts', 'km'), { nom: 'Membres association', roles: ['membre'], evts: [] });
  });
  await assertSucceeds(getDoc(doc(as('secretaire'), 'agendasEvts', 'km')));
  await assertSucceeds(getDoc(doc(as('danseur'), 'agendasEvts', 'km')));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'agendasPres', 'km__g1', 'reponses', 'tresoriere'), { reponse: 'oui' }));
  await assertFails(getDoc(doc(as('attente'), 'agendasEvts', 'km')));
});

test('notifications : chacun inscrit ses téléphones, personne ne lit ceux des autres', async () => {
  const T = 'jeton-de-test-123';
  await assertSucceeds(setDoc(doc(as('membre'), 'notifJetons', T), { uid: 'membre', jeton: T, le: 1, appareil: 'x' }));
  await assertFails(setDoc(doc(as('membre'), 'notifJetons', 'autre'), { uid: 'danseur', jeton: 'autre', le: 1 }));
  await assertFails(getDoc(doc(as('danseur'), 'notifJetons', T)));
  await assertSucceeds(getDoc(doc(as('membre'), 'notifJetons', T)));
  await assertFails(getDoc(doc(as('membre'), 'notifsEtat', 'main')));
});

test('tâches d’organisation : le secrétariat attribue, la personne choisie avance la sienne seulement', async () => {
  await assertSucceeds(setDoc(doc(as('secretaire'), 'taches', 't1'), { evId: 'e9', titre: 'Réserver la salle', qui: 'membre', quiNom: 'membre', statut: 'a_faire' }));
  await assertFails(setDoc(doc(as('membre'), 'taches', 't2'), { evId: 'e9', titre: 'X', qui: 'membre', statut: 'a_faire' }));
  await assertSucceeds(updateDoc(doc(as('membre'), 'taches', 't1'), { statut: 'fait' }));
  await assertFails(updateDoc(doc(as('membre'), 'taches', 't1'), { qui: 'danseur' }));
  await assertFails(updateDoc(doc(as('danseur'), 'taches', 't1'), { statut: 'en_cours' }));
  await assertSucceeds(getDocs(query(collection(as('membre'), 'taches'), where('qui', '==', 'membre'))));
  await assertFails(deleteDoc(doc(as('membre'), 'taches', 't1')));
  // « C'est moi ! » : chacun ajoute ou retire seulement lui-même.
  await assertSucceeds(setDoc(doc(as('secretaire'), 'taches', 't3'), { evId: 'e9', titre: 'Car', statut: 'a_faire', gens: [], noms: {}, parSoi: [] }));
  await assertSucceeds(updateDoc(doc(as('danseur'), 'taches', 't3'), { gens: ['danseur'], noms: { danseur: 'D' }, parSoi: ['danseur'] }));
  await assertFails(updateDoc(doc(as('membre'), 'taches', 't3'), { gens: ['danseur', 'membre', 'secretaire'], noms: { danseur: 'D', membre: 'M', secretaire: 'S' } }));
  await assertFails(updateDoc(doc(as('membre'), 'taches', 't3'), { gens: [], noms: {} }));
  await assertSucceeds(updateDoc(doc(as('danseur'), 'taches', 't3'), { statut: 'fait' }));
  await assertFails(updateDoc(doc(as('membre'), 'taches', 't3'), { statut: 'a_faire' }));
  await assertSucceeds(updateDoc(doc(as('danseur'), 'taches', 't3'), { gens: [], noms: {}, parSoi: [] }));
  await assertSucceeds(updateDoc(doc(as('membre'), 'taches', 't1'), { gens: ['membre', 'danseur'].slice(0, 1), noms: { membre: 'M' }, parSoi: [] }).catch(() => { throw new Error('ancien format'); }));
});

test('parents : ils inscrivent leurs enfants (sans compte) aux sorties et entraînements', async () => {
  const pa = as('papa');
  await assertSucceeds(getDoc(doc(pa, 'evenements', 'e1')));
  await assertSucceeds(updateDoc(doc(pa, 'users', 'papa'), { enfants: [{ id: 'k1', prenom: 'Léa', categorie: 'sol' }] }));
  await assertSucceeds(setDoc(doc(pa, 'evenements', 'e1', 'presences', 'papa__k1'), { reponse: 'oui', categorie: 'sol', nom: 'Léa', parent: 'papa', enfant: true }));
  // Danse de l'enfant (sol ou échasses) : la présidence peut la changer ; le parent garde la main sur sa propre fiche ; personne d'autre.
  const danse = (qui, categorie) => updateDoc(doc(as(qui), 'users', 'papa'), { enfants: [{ id: 'k1', prenom: 'Léa', categorie }] });
  await assertSucceeds(danse('papa', 'echasses'));
  await assertSucceeds(danse('presidente', 'sol'));
  await assertFails(danse('membre', 'echasses'));
  await assertFails(danse('secretaire', 'echasses'));
  await assertFails(setDoc(doc(pa, 'evenements', 'e1', 'presences', 'membre'), { reponse: 'oui' }));
  await assertFails(setDoc(doc(pa, 'evenements', 'e1', 'presences', 'membre__k1'), { reponse: 'oui' }));
  await assertFails(setDoc(doc(as('membre'), 'evenements', 'e1', 'presences', 'membre__k1'), { reponse: 'oui' }));
  await assertSucceeds(getDoc(doc(as('membre'), 'evenements', 'e1')));
  await assertSucceeds(setDoc(doc(as('membre'), 'evenements', 'e1', 'presences', 'membre'), { reponse: 'oui', categorie: 'membre' }));
});

test('membres du fichier : présidence, secrétariat et trésorerie seulement', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'adherents', 'fichier'), { lignes: '[]' }); });
  await assertSucceeds(getDoc(doc(as('secretaire'), 'adherents', 'fichier')));
  await assertSucceeds(getDoc(doc(as('tresoriere'), 'adherents', 'fichier')));
  await assertFails(getDoc(doc(as('bureau'), 'adherents', 'fichier')));
  await assertFails(getDoc(doc(as('danseur'), 'adherents', 'fichier')));
  await assertFails(setDoc(doc(as('secretaire'), 'adherents', 'fichier'), { lignes: '[1]' }));
  await assertSucceeds(setDoc(doc(as('secretaire'), 'adherents', 'conf'), { lien: 'https://docs.google.com/spreadsheets/d/x/edit', par: 'S' }));
  await assertFails(setDoc(doc(as('bureau'), 'adherents', 'conf'), { lien: 'x' }));
  const op = (uid, extra) => addDoc(collection(as(uid), 'adherentsOps'), { kind: 'cotis', row: 3, expect: 'a|b', payee: true, by: uid, at: 'x', status: 'pending', ...extra });
  await assertSucceeds(op('tresoriere'));
  await assertSucceeds(op('secretaire', { kind: 'add', vals: ['a', 'b'] }));
  await assertFails(op('bureau'));
  await assertFails(op('secretaire', { status: 'ok' }));
  await assertFails(op('secretaire', { by: 'autre' }));
  await assertFails(op('secretaire', { kind: 'vider' }));
});

test('utilisation de l’appli : chacun ses compteurs, la présidence lit', async () => {
  const j = '2026-12-05';
  await assertSucceeds(setDoc(doc(as('danseur'), 'usage', j + '__danseur'), { uid: 'danseur', nom: 'D', jour: j, pages: { accueil: 2 } }, { merge: true }));
  await assertFails(setDoc(doc(as('danseur'), 'usage', j + '__membre'), { uid: 'membre', jour: j }));
  await assertFails(setDoc(doc(as('danseur'), 'usage', j + '__danseur'), { uid: 'danseur', jour: j, autre: 1 }));
  await assertFails(getDoc(doc(as('danseur'), 'usage', j + '__danseur')));
  await assertSucceeds(getDoc(doc(as('vice'), 'usage', j + '__danseur')));
  await assertSucceeds(getDocs(query(collection(as('presidente'), 'usage'), where('jour', '>=', '2026-12-01'))));
});

test('journal des inscriptions : chacun note ses réponses, la présidence lit', async () => {
  const e = { nom: 'D', rep: 'oui', type: 'sortie', titre: 'Marché', evId: 'e1', quand: null, enfant: '', le: 1 };
  await assertSucceeds(addDoc(collection(as('danseur'), 'journal'), { uid: 'danseur', ...e }));
  await assertFails(addDoc(collection(as('danseur'), 'journal'), { uid: 'membre', ...e }));
  await assertFails(addDoc(collection(as('danseur'), 'journal'), { uid: 'danseur', ...e, rep: 'peut' }));
  await assertFails(getDocs(collection(as('danseur'), 'journal')));
  await assertSucceeds(getDocs(collection(as('presidente'), 'journal')));
});

test('matériel et courses : la présidence gère, chacun s’en occupe pour soi', async () => {
  await assertFails(setDoc(doc(as('secretaire'), 'besoins', 'b1'), { evId: 'e1', kind: 'materiel', nom: 'Sono', takers: {} }));
  await assertSucceeds(setDoc(doc(as('vice'), 'besoins', 'b1'), { evId: 'e1', kind: 'materiel', nom: 'Sono', takers: {} }));
  await assertSucceeds(getDoc(doc(as('membre'), 'besoins', 'b1')));
  await assertSucceeds(updateDoc(doc(as('membre'), 'besoins', 'b1'), { takers: { membre: { nom: 'M', statut: 'encours' } } }));
  await assertFails(updateDoc(doc(as('danseur'), 'besoins', 'b1'), { takers: { danseur: { statut: 'encours' } }, nom: 'Autre' }));
  await assertFails(updateDoc(doc(as('danseur'), 'besoins', 'b1'), { takers: { danseur: { statut: 'encours' } } }));
  await assertSucceeds(updateDoc(doc(as('danseur'), 'besoins', 'b1'), { takers: { membre: { nom: 'M', statut: 'encours' }, danseur: { statut: 'trouve' } } }));
  await assertFails(deleteDoc(doc(as('membre'), 'besoins', 'b1')));
  await assertSucceeds(deleteDoc(doc(as('presidente'), 'besoins', 'b1')));
  // Commission Événementiel : ajoute, modifie et supprime le matériel et les courses (Rémi, 20 déc.).
  await assertFails(setDoc(doc(as('commis'), 'besoins', 'b2'), { evId: 'e1', kind: 'courses', nom: 'Gobelets', takers: {} }));
  await assertFails(setDoc(doc(as('commis'), 'besoinsConf', 'main'), { comm: 'c1' }));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'besoinsConf', 'main'), { comm: 'c1' }));
  await assertSucceeds(setDoc(doc(as('commis'), 'besoins', 'b2'), { evId: 'e1', kind: 'courses', nom: 'Gobelets', takers: {} }));
  await assertSucceeds(updateDoc(doc(as('commis'), 'besoins', 'b2'), { nom: 'Gobelets x100' }));
  await assertFails(setDoc(doc(as('membre'), 'besoins', 'b3'), { evId: 'e1', kind: 'courses', nom: 'X', takers: {} }));
  await assertSucceeds(deleteDoc(doc(as('commis'), 'besoins', 'b2')));
});

test('réparations : la présidence ajoute, la commission avance la réparation', async () => {
  const r = { comm: 'c1', objet: 'Échasse n°4 fendue', detail: '', urgence: 'urgent', echeance: '', statut: 'afaire', qui: '', quiNom: '', notes: [], par: 'vice', parNom: 'V', le: 1 };
  await assertFails(setDoc(doc(as('commis'), 'reparations', 'r1'), r));
  await assertSucceeds(setDoc(doc(as('vice'), 'reparations', 'r1'), r));
  await assertSucceeds(getDocs(query(collection(as('commis'), 'reparations'), where('comm', '==', 'c1'))));
  await assertFails(getDocs(query(collection(as('membre'), 'reparations'), where('comm', '==', 'c1'))));
  await assertSucceeds(updateDoc(doc(as('commis'), 'reparations', 'r1'), { statut: 'encours', qui: 'commis', quiNom: 'C', notes: [{ nom: 'C', txt: 'colle achetée' }] }));
  await assertFails(updateDoc(doc(as('commis'), 'reparations', 'r1'), { objet: 'Autre' }));
  await assertFails(deleteDoc(doc(as('commis'), 'reparations', 'r1')));
  await assertSucceeds(deleteDoc(doc(as('presidente'), 'reparations', 'r1')));
});

test('échasses : la commission matériel lit et demande des modifications', async () => {
  await assertFails(setDoc(doc(as('commis'), 'echasses', 'conf'), { lien: 'x', comm: 'c1' }));
  await assertSucceeds(setDoc(doc(as('presidente'), 'echasses', 'conf'), { lien: 'https://docs.google.com/spreadsheets/d/x/edit', comm: 'c1' }));
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'echasses', 'fichier'), { lignes: '[]' }); });
  await assertSucceeds(getDoc(doc(as('commis'), 'echasses', 'fichier')));
  await assertFails(getDoc(doc(as('membre'), 'echasses', 'fichier')));
  const op = (uid) => addDoc(collection(as(uid), 'echassesOps'), { kind: 'set', row: 2, expect: 'a', cells: { 3: 'Léa' }, by: uid, at: 'x', status: 'pending' });
  await assertSucceeds(op('commis'));
  await assertFails(op('membre'));
  await assertSucceeds(op('vice'));
});

test('vêtements : chaque membre commande pour soi, le bureau suit', async () => {
  await assertFails(setDoc(doc(as('membre'), 'vetements', 'conf'), { lien: 'x' }));
  await assertSucceeds(setDoc(doc(as('secretaire'), 'vetements', 'conf'), { lien: 'https://docs.google.com/spreadsheets/d/x/edit' }));
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'vetements', 'fichier'), { lignes: '[]' });
    await setDoc(doc(ctx.firestore(), 'vetements', 'catalogue'), { articles: ['Polo'] });
  });
  await assertSucceeds(getDoc(doc(as('membre'), 'vetements', 'catalogue')));
  await assertFails(getDoc(doc(as('membre'), 'vetements', 'fichier')));
  await assertSucceeds(getDoc(doc(as('bureau'), 'vetements', 'fichier')));
  const cmd = (uid, plus = {}) => addDoc(collection(as(uid), 'vetementsOps'), { kind: 'commande', article: 'Polo', taille: 'M', qte: 1, nom: 'M', prenom: 'P', by: uid, byName: uid, at: 'x', status: 'pending', ...plus });
  const ref = await assertSucceeds(cmd('membre'));
  await assertFails(cmd('membre', { by: 'autre' }));
  await assertFails(cmd('membre', { qte: 500 }));
  await assertSucceeds(getDoc(doc(as('membre'), 'vetementsOps', ref.id)));
  await assertFails(getDoc(doc(as('musico'), 'vetementsOps', ref.id)));
  await assertSucceeds(getDocs(query(collection(as('membre'), 'vetementsOps'), where('by', '==', 'membre'))));
  const set = (uid) => addDoc(collection(as(uid), 'vetementsOps'), { kind: 'set', row: 2, expect: 'a', cells: { 3: 'Livrée' }, by: uid, byName: uid, at: 'x', status: 'pending' });
  await assertFails(set('membre')); await assertFails(set('bureau')); await assertSucceeds(set('tresoriere'));
});

test('costumes : la commission costumes lit et demande des modifications', async () => {
  await assertFails(getDoc(doc(as('commis'), 'costumes', 'fichier')));
  await assertFails(setDoc(doc(as('commis'), 'costumes', 'conf'), { comm: 'c1' }));
  await assertSucceeds(setDoc(doc(as('presidente'), 'costumes', 'conf'), { comm: 'c1' }));
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'costumes', 'fichier'), { lignes: '[]' }); });
  await assertSucceeds(getDoc(doc(as('commis'), 'costumes', 'fichier')));
  await assertFails(getDoc(doc(as('membre'), 'costumes', 'fichier')));
  const op = (uid) => addDoc(collection(as(uid), 'costumesOps'), { kind: 'set', row: 2, expect: 'a', cells: { 3: 'Léa' }, by: uid, at: 'x', status: 'pending' });
  await assertSucceeds(op('commis')); await assertFails(op('membre'));
});

test('garçon / fille et niveau : le moniteur règle, les danseurs lisent', async () => {
  await assertFails(setDoc(doc(as('danseur'), 'danseursInfo', 'danseur'), { sexe: 'g', niveau: 3 }));
  await assertSucceeds(getDoc(doc(as('danseur'), 'danseursInfo', 'x')));
});

test('danseurs hors appli : la présidence les ajoute sur un rendez-vous, même 2 jours avant', async () => {
  await assertSucceeds(setDoc(doc(as('presidente'), 'evenements', 'eProche', 'presences', 'm_abc'), { reponse: 'oui', categorie: 'echasses', nom: 'Léa Martin', sexe: 'f', niveau: 2, manuel: true }));
  await assertSucceeds(setDoc(doc(as('coach'), 'danseursInfo', 'danseur'), { sexe: 'g', niveau: 1.5 }));
  await assertFails(setDoc(doc(as('danseur'), 'evenements', 'e1', 'presences', 'm_abd'), { reponse: 'oui', categorie: 'echasses', manuel: true }));
  await assertSucceeds(deleteDoc(doc(as('presidente'), 'evenements', 'eProche', 'presences', 'm_abc')));
});

test('trésorière : matériel, réparations, échasses et costumes', async () => {
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'besoins', 'bt1'), { kind: 'materiel', nom: 'Sono', evId: 'e1', takers: {} }));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'besoins', 'bt2'), { kind: 'courses', nom: 'Pain', evId: 'e1', takers: {} }));
  await assertSucceeds(deleteDoc(doc(as('tresoriere'), 'besoins', 'bt1')));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'reparations', 'rt1'), { comm: 'c1', objet: 'Robe', statut: 'afaire' }));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'costumes', 'conf'), { comm: 'c1' }));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'costumesOps', 'ot1'), { kind: 'add', vals: ['1'], by: 'tresoriere', status: 'pending' }));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'echassesOps', 'ot2'), { kind: 'add', vals: ['1'], by: 'tresoriere', status: 'pending' }));
  await assertFails(setDoc(doc(as('membre'), 'reparations', 'rt2'), { comm: 'c1', objet: 'X' }));
});

test('tâches : plus d’inscription quand le nombre de bénévoles est atteint', async () => {
  await assertSucceeds(setDoc(doc(as('secretaire'), 'taches', 'tb'), { evId: 'e9', titre: 'Buvette', statut: 'a_faire', besoin: 1, gens: ['danseur'], noms: { danseur: 'D' }, parSoi: [] }));
  await assertFails(updateDoc(doc(as('membre'), 'taches', 'tb'), { gens: ['danseur', 'membre'], noms: { danseur: 'D', membre: 'M' } }));
  await assertSucceeds(updateDoc(doc(as('danseur'), 'taches', 'tb'), { gens: [], noms: {} }));
  await assertSucceeds(updateDoc(doc(as('membre'), 'taches', 'tb'), { gens: ['membre'], noms: { membre: 'M' } }));
});

test('caisses : la trésorerie gère, les personnes choisies encaissent tant que la caisse est ouverte', async () => {
  const c = (o = {}) => ({ evId: 'e9', evTitre: 'Fête', num: 1, name: 'Buvette', status: 'open', fond: 100, sellers: [], prel: [], ...o });
  const v = (by, o = {}) => ({ amount: 5, mode: 'esp', items: [{ n: 'Crêpe', p: 2.5, q: 2 }], by, byName: by, at: '2026-12-22T10:00:00Z', ...o });
  const vente = (uid, cid, id) => doc(as(uid), 'caisses', cid, 'ventes', id);
  for (const u of ['presidente', 'vice', 'tresoriere']) await assertSucceeds(setDoc(doc(as(u), 'caisses', 'k' + u), c()));
  for (const u of ['membre', 'bureau', 'secretaire', 'attente']) await assertFails(setDoc(doc(as(u), 'caisses', 'k' + u), c()));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'caisses', 'priv'), c({ sellers: ['danseur'] })));
  await assertSucceeds(setDoc(doc(as('tresoriere'), 'caisseProduits', 'p1'), { evId: 'e9', name: 'Crêpe', price: 2.5, emoji: '', order: 0 }));
  await assertFails(setDoc(doc(as('membre'), 'caisseProduits', 'p2'), { evId: 'e9', name: 'Crêpe', price: 2.5, emoji: '', order: 0 }));
  // Tout le monde / personnes choisies.
  await assertSucceeds(setDoc(vente('membre', 'kvice', 'a'), v('membre')));
  await assertSucceeds(setDoc(vente('danseur', 'priv', 'a'), v('danseur')));
  await assertSucceeds(setDoc(vente('tresoriere', 'priv', 'b'), v('tresoriere')));
  await assertFails(setDoc(vente('membre', 'priv', 'c'), v('membre')));
  await assertFails(getDocs(collection(as('membre'), 'caisses', 'priv', 'ventes')));
  await assertSucceeds(getDocs(collection(as('danseur'), 'caisses', 'priv', 'ventes')));
  await assertFails(getDocs(collection(as('attente'), 'caisses', 'kvice', 'ventes')));
  // Montants, auteur, consigne.
  await assertFails(setDoc(vente('membre', 'kvice', 'd'), v('danseur')));
  await assertFails(setDoc(vente('membre', 'kvice', 'd'), v('membre', { amount: -5 })));
  await assertFails(setDoc(vente('membre', 'kvice', 'd'), v('membre', { amount: -5, kind: 'consigne', mode: 'cb' })));
  await assertSucceeds(setDoc(vente('membre', 'kvice', 'd'), v('membre', { amount: -5, kind: 'consigne' })));
  // Une vente ne se modifie pas ; chacun annule les siennes ; plus rien une fois fermée.
  await assertFails(updateDoc(vente('membre', 'kvice', 'a'), { amount: 1 }));
  await assertFails(deleteDoc(vente('danseur', 'kvice', 'a')));
  await assertSucceeds(deleteDoc(vente('membre', 'kvice', 'd')));
  await assertFails(updateDoc(doc(as('danseur'), 'caisses', 'priv'), { status: 'closed' }));
  await assertSucceeds(updateDoc(doc(as('tresoriere'), 'caisses', 'kvice'), { status: 'closed' }));
  await assertFails(setDoc(vente('membre', 'kvice', 'e'), v('membre')));
  await assertFails(deleteDoc(vente('membre', 'kvice', 'a')));
  await assertSucceeds(deleteDoc(vente('tresoriere', 'kvice', 'a')));
  await assertSucceeds(deleteDoc(doc(as('tresoriere'), 'caisses', 'kvice')));
});

test('boîte à idées : la commission Événementiel ajoute, chacun gère ses idées, le bureau lit', async () => {
  const idee = (uid, o = {}) => ({ texte: 'Initiation aux échasses', cat: 'animation', par: uid, parNom: uid, le: 1, ...o });
  const ref = (uid, id) => doc(as(uid), 'idees', id);
  // Tant que la commission n'est pas reconnue, ses membres n'ont aucun accès.
  await assertFails(setDoc(ref('commis', 'i1'), idee('commis')));
  await assertSucceeds(setDoc(doc(as('vice'), 'besoinsConf', 'main'), { comm: 'c1' }));
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'users', 'autreComm'), { nom: 'A', statut: 'actif', roles: ['membre'], commissions: ['c2'] }));
  await assertSucceeds(setDoc(ref('commis', 'i1'), idee('commis')));
  await assertSucceeds(setDoc(ref('presidente', 'i2'), idee('presidente')));
  for (const u of ['membre', 'danseur', 'autreComm', 'bureau', 'secretaire', 'tresoriere', 'attente']) await assertFails(setDoc(ref(u, 'x' + u), idee(u)));
  await assertFails(setDoc(ref('commis', 'i3'), idee('vice')));
  await assertFails(setDoc(ref('commis', 'i3'), idee('commis', { texte: '' })));
  await assertFails(setDoc(ref('commis', 'i3'), idee('commis', { texte: 'x'.repeat(501) })));
  await assertFails(setDoc(ref('commis', 'i3'), idee('commis', { cat: 'zzz' })));
  // Une idée de la première version (rattachée à un événement) reste modifiable.
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'idees', 'vieille'), idee('commis', { evId: 'e9', evTitre: 'Fête', evDebut: 3 })));
  await assertSucceeds(updateDoc(ref('commis', 'vieille'), { texte: 'Bal folk', majLe: 2 }));
  const liste = (u) => getDocs(collection(as(u), 'idees'));
  for (const u of ['commis', 'bureau', 'secretaire', 'tresoriere', 'vice']) await assertSucceeds(liste(u));
  for (const u of ['membre', 'danseur', 'autreComm', 'attente']) await assertFails(liste(u));
  await assertSucceeds(updateDoc(ref('commis', 'i1'), { texte: 'Course en sac', cat: 'autre', majLe: 2 }));
  await assertFails(updateDoc(ref('commis', 'i1'), { par: 'vice' }));
  await assertFails(updateDoc(ref('commis', 'i2'), { texte: 'Autre' }));
  await assertFails(deleteDoc(ref('commis', 'i2')));
  await assertFails(deleteDoc(ref('secretaire', 'i1')));
  await assertSucceeds(updateDoc(ref('vice', 'i1'), { texte: 'Course en sac à deux' }));
  await assertSucceeds(deleteDoc(ref('commis', 'i1')));
  await assertSucceeds(deleteDoc(ref('presidente', 'i2')));
});

test('membres d’une commission : noms lus par le bureau et la commission, jamais les fiches complètes', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const c of ['c1', 'c2']) await setDoc(doc(ctx.firestore(), 'commissionsMembres', c), { membres: [{ id: 'commis', nom: 'commis' }] });
  });
  const ref = (u, c) => doc(as(u), 'commissionsMembres', c);
  for (const u of ['commis', 'bureau', 'secretaire', 'tresoriere', 'vice', 'presidente']) await assertSucceeds(getDoc(ref(u, 'c1')));
  for (const u of ['membre', 'danseur', 'attente']) await assertFails(getDoc(ref(u, 'c1')));
  await assertFails(getDoc(ref('commis', 'c2')));
  for (const u of ['commis', 'presidente']) await assertFails(setDoc(ref(u, 'c1'), { membres: [] }));
  // Même requête que l'appli : ouverte au bureau et aux danseurs, fermée aux simples membres (e-mails, téléphones).
  const fiches = (u) => getDocs(query(collection(as(u), 'users'), where('commissions', 'array-contains', 'c1')));
  for (const u of ['bureau', 'danseur']) await assertSucceeds(fiches(u));
  await assertFails(fiches('commis'));
});
