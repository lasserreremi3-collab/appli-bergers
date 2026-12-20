// Notifications sur téléphone (Firebase Cloud Messaging, gratuit) : à chaque nouveau rendez-vous
// (sortie, entraînement, événement, convocation, rendez-vous d'un autre agenda Google, besoin de musiciens),
// les personnes concernées reçoivent une notification, même appli fermée.
// Tourne dans la synchro toutes les 5 minutes. Dépôt public : le journal n'affiche que des nombres.
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';

const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
const FCM = process.env.FCM_API_BASE || `https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`;
const APPLI = 'https://bergers-du-seignanx.web.app';
if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.FCM_FAKE_TOKEN || null;
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}

const BUREAU = ['presidente', 'vice_president', 'secretaire', 'tresoriere', 'bureau'];
const PRESIDENCE = ['presidente', 'vice_president'];
const a = (u, rs) => (u.roles || []).some((r) => rs.includes(r));
// Qui est concerné ?
export function concernes(cible, users) {
  const actifs = users.filter((u) => u.statut === 'actif');
  if (cible.genre === 'tous') return actifs;
  if (cible.genre === 'uid') return actifs.filter((u) => u.id === cible.uid);
  if (cible.genre === 'musiciens') return actifs.filter((u) => a(u, ['musicien']));
  if (cible.genre === 'danse') return actifs.filter((u) => a(u, [...(cible.danse ? [cible.danse] : ['echasses', 'sol']), 'entraineur', ...PRESIDENCE]));
  if (cible.genre === 'roles') {
    const rs = cible.roles || [];
    if (rs.includes('tous') || rs.includes('membre')) return actifs;
    return actifs.filter((u) => a(u, rs) || (rs.includes('bureau') && a(u, BUREAU))
      || rs.some((c) => c.startsWith('commission:') && (u.commissions || []).includes(c.slice(11))));
  }
  return [];
}
// Danseurs concernés (Rémi, 20 déc.) : 'echasses', 'sol' ou '' (les deux) ; d'après le titre pour les agendas reliés.
export function danseDe(e, titre) {
  if (e && (e.danse === 'echasses' || e.danse === 'sol')) return e.danse;
  if (titre == null) return '';
  const ech = /[ée]chass/i.test(titre), sol = /\bsol\b/i.test(titre);
  return ech && !sol ? 'echasses' : sol && !ech ? 'sol' : '';
}
// Type d'un agenda relié (comme dans l'appli) : choisi par la présidence, sinon deviné d'après son nom.
const genreNom = (n) => (/entra[iî]n/i.test(n || '') ? 'entrainement' : /sortie/i.test(n || '') ? 'sortie' : /[ée]v[èéeê]n/i.test(n || '') ? 'evenement' : '');
export const genreAgenda = (nom, choix) => (choix === 'autre' ? '' : choix || genreNom(nom) || '');
// Qui voit un agenda relié (comme dans l'appli).
const voitAgendaU = (u, roles) => a(u, BUREAU) || roles.some((r) => r === 'tous' || r === 'membre') || (a(u, ['parent']) && roles.some((r) => r === 'echasses' || r === 'sol')) || roles.some((r) => (r === 'bureau' ? a(u, BUREAU) : a(u, [r])));
const quand = (d, journee) => {
  const j = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Paris' });
  return journee ? j : j + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', 'h');
};
const TITRES = { sortie: '🚌 Nouvelle sortie', entrainement: '👟 Nouvel entraînement', evenement: '🎉 Nouvel événement' };
const toD = (v) => (v && v.toDate ? v.toDate() : v ? new Date(v) : null);

async function envoyer(jetonFcm, m) {
  const r = await fetch(FCM, {
    method: 'POST', headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: jetonFcm, webpush: { headers: { Urgency: 'high', TTL: '86400' }, data: { titre: m.titre, corps: m.corps, lien: m.lien, tag: m.tag } } } })
  });
  if (r.ok) return 'ok';
  const j = await r.json().catch(() => ({}));
  const code = (j.error && (j.error.details || []).map((x) => x.errorCode).find(Boolean)) || (j.error && j.error.status) || '';
  return r.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT' ? 'perime' : 'erreur:' + r.status;
}

export async function main() {
  const maintenant = new Date();
  const refEtat = db.doc('notifsEtat/main');
  const etatSnap = await refEtat.get();
  const init = !etatSnap.exists;
  const etat = etatSnap.exists ? etatSnap.data() : {};
  const vus = { app: new Set(etat.app || []), reu: new Set(etat.reu || []), ext: new Set(etat.ext || []), mus: new Set(etat.mus || []), tac: new Set(etat.tac || []), rap: new Set(etat.rap || []) };
  const aEnvoyer = [];
  const futur = (d) => d && d >= maintenant;

  // Rendez-vous de l'appli (et ceux venus de l'agenda Google principal).
  const evs = (await db.collection('evenements').where('debut', '>=', Timestamp.fromDate(new Date(maintenant.getTime() - 86400e3))).get()).docs;
  const garderApp = new Set(), garderMus = new Set();
  for (const d of evs) {
    const e = d.data(), debut = toD(e.debut);
    if (!futur(debut)) continue;
    garderApp.add(d.id);
    const corps = [e.titre || 'Rendez-vous', quand(debut, e.journee), e.lieu].filter(Boolean).join(' · ');
    const lien = `${APPLI}/#evenement/${d.id}`;
    if (!vus.app.has(d.id)) aEnvoyer.push({ cible: { genre: e.type === 'evenement' ? 'tous' : 'danse', danse: danseDe(e) }, titre: TITRES[e.type] || '📅 Nouveau rendez-vous', corps, lien, tag: d.id });
    if (e.besoinMusiciens) { garderMus.add(d.id); if (!vus.mus.has(d.id)) aEnvoyer.push({ cible: { genre: 'musiciens' }, titre: '🎵 On a besoin de musiciens', corps, lien, tag: 'm-' + d.id }); }
  }
  // Rappel 3 jours avant (demande de Rémi) : sorties et entraînements, aux danseurs (et parents) qui n'ont pas encore répondu.
  // Envoyé entre 3 et 2 jours avant, puisque les réponses se ferment 2 jours avant le début.
  const garderRap = new Set(), rappels = [];
  for (const d of evs) {
    const e = d.data(), debut = toD(e.debut);
    if (!futur(debut) || !['sortie', 'entrainement'].includes(e.type)) continue;
    const reste = debut - maintenant;
    if (reste > 3 * 86400e3 || reste <= 2 * 86400e3) continue;
    garderRap.add(d.id);
    if (vus.rap.has(d.id)) continue;
    const reps = new Set((await d.ref.collection('presences').get()).docs.filter((x) => ['oui', 'non'].includes(x.data().reponse)).map((x) => x.id));
    const ferme = new Date(debut.getTime() - 2 * 86400e3);
    rappels.push({ id: d.id, reps, danse: danseDe(e), pour: () => true, titre: (e.type === 'sortie' ? '🚌' : '👟') + ' Vous venez ? Pensez à répondre', corps: [e.titre || 'Rendez-vous', quand(debut, e.journee), 'réponses fermées le ' + quand(ferme)].filter(Boolean).join(' · '), lien: `${APPLI}/#evenement/${d.id}`, tag: 'rap-' + d.id });
  }
  // Mêmes rappels pour les sorties et entraînements des autres agendas Google reliés (demande de Rémi : « de tous les agendas »).
  const liste = Object.fromEntries((((await db.doc('config/agendasListe').get()).data() || {}).liste || []).map((x) => [x.key, x]));
  for (const c of (await db.collection('agendasEvts').get()).docs) {
    const ag = c.data(), info = liste[c.id] || {}, genre = genreAgenda(ag.nom || info.nom, info.genre);
    if (!['sortie', 'entrainement'].includes(genre)) continue;
    const roles = ag.roles || [];
    for (const x of ag.evts || []) {
      const debut = x.j ? new Date(x.d + 'T00:00:00+01:00') : new Date(x.d);
      if (!futur(debut)) continue;
      const reste = debut - maintenant;
      if (reste > 3 * 86400e3 || reste <= 2 * 86400e3) continue;
      const id = c.id + '__' + x.i;
      garderRap.add('x-' + id);
      if (vus.rap.has('x-' + id)) continue;
      const reps = new Set((await db.collection('agendasPres').doc(id).collection('reponses').get()).docs.filter((y) => ['oui', 'non'].includes(y.data().reponse)).map((y) => y.id));
      const ferme = new Date(debut.getTime() - 2 * 86400e3);
      rappels.push({ id, reps, danse: danseDe(null, x.t || ''), pour: (u) => voitAgendaU(u, roles), titre: (genre === 'sortie' ? '🚌' : '👟') + ' Vous venez ? Pensez à répondre', corps: [x.t || 'Rendez-vous', quand(debut, x.j), 'réponses fermées le ' + quand(ferme, x.j)].filter(Boolean).join(' · '), lien: `${APPLI}/#evenement/${encodeURIComponent('x~' + c.id + '~' + x.i)}`, tag: 'rap-x-' + id });
    }
  }
  // Convocations.
  const reus = (await db.collection('reunions').where('debut', '>=', Timestamp.fromDate(maintenant)).get()).docs;
  const garderReu = new Set();
  for (const d of reus) {
    const r = d.data(), debut = toD(r.debut);
    garderReu.add(d.id);
    if (!vus.reu.has(d.id)) aEnvoyer.push({ cible: { genre: 'roles', roles: r.convoques || [] }, titre: '📨 Vous êtes convoqué(e)', corps: [r.titre || 'Réunion', quand(debut), r.lieu].filter(Boolean).join(' · '), lien: `${APPLI}/#accueil`, tag: 'r-' + d.id });
  }
  // Autres agendas Google : visibles selon les rôles choisis par la présidente.
  const garderExt = new Set();
  for (const c of (await db.collection('agendasEvts').get()).docs) {
    const ag = c.data();
    for (const x of ag.evts || []) {
      const debut = x.j ? new Date(x.d + 'T00:00:00') : new Date(x.d);
      if (!futur(debut)) continue;
      const id = c.id + '~' + x.i;
      garderExt.add(id);
      if (!vus.ext.has(id)) aEnvoyer.push({ cible: { genre: 'roles', roles: ag.roles || [] }, titre: '📅 Nouveau · ' + (ag.nom || 'Agenda'), corps: [x.t || 'Rendez-vous', quand(debut, x.j), x.l].filter(Boolean).join(' · '), lien: `${APPLI}/#evenement/${encodeURIComponent('x~' + id)}`, tag: 'x-' + id });
    }
  }
  for (const m of (await db.collection('musiciens').get()).docs) {
    const v = m.data(), debut = toD(v.debut);
    if (!futur(debut)) continue;
    const id = 'x-' + m.id;
    garderMus.add(id);
    if (!vus.mus.has(id)) aEnvoyer.push({ cible: { genre: 'musiciens' }, titre: '🎵 On a besoin de musiciens', corps: [v.titre || 'Rendez-vous', quand(debut, v.journee), v.lieu].filter(Boolean).join(' · '), lien: `${APPLI}/#evenement/${encodeURIComponent('x~' + m.id.replace('__', '~'))}`, tag: id });
  }

  // Tâches d'organisation : chaque personne ajoutée par quelqu'un d'autre est prévenue (pas celle qui a dit « C'est moi ! »).
  const garderTac = new Set();
  for (const t of (await db.collection('taches').get()).docs) {
    const v = t.data();
    const gens = Array.isArray(v.gens) ? v.gens : v.qui ? [v.qui] : [];
    const dejaVue = vus.tac.has(t.id); // ancien format d'état : la tâche entière était déjà annoncée
    for (const u of gens) {
      const k = t.id + ':' + u;
      garderTac.add(k);
      if (v.statut === 'fait' || dejaVue || vus.tac.has(k) || !etat.tac || (v.parSoi || []).includes(u)) continue;
      aEnvoyer.push({ cible: { genre: 'uid', uid: u }, titre: '📋 Nouvelle tâche pour vous', corps: [v.titre, v.evTitre, v.echeance ? 'avant le ' + new Date(v.echeance + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : ''].filter(Boolean).join(' · '), lien: `${APPLI}/#projet/${encodeURIComponent(v.evId)}`, tag: 't-' + k });
    }
  }

  if (rappels.length) {
    const users = (await db.collection('users').get()).docs.map((x) => ({ id: x.id, ...x.data() })).filter((u) => u.statut === 'actif');
    for (const rp of rappels) for (const u of users) {
      if (!rp.pour(u)) continue;
      const danseur = a(u, rp.danse ? [rp.danse] : ['echasses', 'sol']) && !rp.reps.has(u.id);
      const enfants = a(u, ['parent']) && (u.enfants || []).some((en) => (!rp.danse || (en.categorie || 'sol') === rp.danse) && !rp.reps.has(u.id + '__' + en.id));
      if (danseur || enfants) aEnvoyer.push({ cible: { genre: 'uid', uid: u.id }, titre: rp.titre, corps: rp.corps, lien: rp.lien, tag: rp.tag, rappel: true });
    }
  }
  const stats = { nouveaux: aEnvoyer.length, rappels: aEnvoyer.filter((m) => m.rappel).length, envoyes: 0, perimes: 0, erreurs: 0, appareils: 0, premiereFois: init };
  // Première fois : on retient l'existant sans rien envoyer (pas de pluie de notifications).
  if (!init && aEnvoyer.length) {
    const users = (await db.collection('users').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const jetons = (await db.collection('notifJetons').get()).docs.map((d) => ({ ref: d.ref, ...d.data() }));
    stats.appareils = jetons.length;
    const parUid = new Map();
    jetons.forEach((j) => { if (!parUid.has(j.uid)) parUid.set(j.uid, []); parUid.get(j.uid).push(j); });
    const morts = new Set();
    for (const m of [...aEnvoyer.filter((x) => !x.rappel).slice(0, 40), ...aEnvoyer.filter((x) => x.rappel).slice(0, 400)]) {
      for (const u of concernes(m.cible, users)) {
        for (const j of parUid.get(u.id) || []) {
          if (morts.has(j.jeton)) continue;
          const r = await envoyer(j.jeton, m).catch(() => 'erreur');
          if (r === 'ok') stats.envoyes++;
          else if (r === 'perime') { morts.add(j.jeton); stats.perimes++; await j.ref.delete().catch(() => {}); }
          else stats.erreurs++;
        }
      }
    }
  }
  await refEtat.set({ app: [...garderApp], reu: [...garderReu], ext: [...garderExt], mus: [...garderMus], tac: [...garderTac], rap: [...garderRap], maj: Timestamp.now() });
  console.log('Notifications', JSON.stringify(stats));
}
if (process.argv[1] && process.argv[1].endsWith('notifier.mjs')) main().catch((e) => { console.log('Notifications : échec', e && e.code ? e.code : ''); process.exit(1); });
