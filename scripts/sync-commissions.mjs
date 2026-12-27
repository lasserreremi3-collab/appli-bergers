// Noms des membres de chaque commission, pour la page de la commission (demande de Rémi, 27 déc.).
// Les simples membres n'ont pas accès aux fiches (e-mail, téléphone, enfants) : on copie seulement les noms dans commissionsMembres/<id>.
// Tourne dans la boucle de 5 minutes, mais ne relit les fiches que toutes les 30 minutes (quota gratuit de Firestore).
// Dépôt public : le journal n'affiche que des nombres.
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

if (!getApps().length) initializeApp({ projectId: process.env.FIREBASE_PROJECT || 'bergers-du-seignanx' });
const db = getFirestore();
const DELAI = 29 * 60e3;

export function parCommission(users) {
  const r = {};
  for (const u of users) {
    if (u.statut !== 'actif' || !u.nom) continue;
    for (const c of u.commissions || []) (r[c] = r[c] || []).push({ id: u.id, nom: u.nom });
  }
  Object.values(r).forEach((l) => l.sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || a.id.localeCompare(b.id)));
  return r;
}

export async function main(maintenant = Date.now()) {
  const coll = db.collection('commissionsMembres'), refEtat = coll.doc('etat');
  const etat = (await refEtat.get()).data() || {};
  if (etat.maj && maintenant - etat.maj.toMillis() < DELAI) return false;
  const users = (await db.collection('users').orderBy('commissions').select('nom', 'statut', 'commissions').get()).docs.map((d) => ({ id: d.id, ...d.data() }));
  const voulu = parCommission(users), avant = etat.listes ? JSON.parse(etat.listes) : {};
  let ecrits = 0;
  for (const c of new Set([...Object.keys(voulu), ...Object.keys(avant)])) {
    if (JSON.stringify(voulu[c]) === JSON.stringify(avant[c])) continue;
    // Une commission vidée garde une liste vide, pour ne plus montrer ses anciens membres.
    await coll.doc(c).set({ membres: voulu[c] || [] });
    ecrits++;
  }
  await refEtat.set({ maj: Timestamp.fromMillis(maintenant), listes: JSON.stringify(voulu) });
  console.log('Membres des commissions', JSON.stringify({ commissions: Object.keys(voulu).length, ecrits }));
  return true;
}
if (process.argv[1] && process.argv[1].endsWith('sync-commissions.mjs')) main().catch((e) => { console.log('Membres des commissions : échec', e && e.code ? e.code : ''); process.exit(1); });
