// Un tour de la synchro GitHub, qui sert de secours : lance chaque synchro que la synchro rapide (apps-script) ne fait pas.
// config/synchro.passages donne le dernier passage réussi de la synchro rapide pour chaque tâche ; après 130 minutes, on reprend.
// Dit « relais » dans GITHUB_OUTPUT quand il n'y a plus rien à faire ici : la boucle peut s'arrêter.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

export const TACHES = ['sync-agenda', 'sync-agendas', 'notifier', 'sync-drive', 'sync-tresorerie', 'sync-adherents', 'sync-echasses', 'sync-vetements', 'import-archives'];
export const aFaire = (etat, maintenant = Date.now()) => TACHES.filter((t) => { const p = etat && etat.passages && etat.passages[t]; return !(p && p.toMillis && maintenant - p.toMillis() < 130 * 60e3); });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = initializeApp({ projectId: process.env.FIREBASE_PROJECT || 'bergers-du-seignanx' });
  const lire = async () => (await getFirestore(app).doc('config/synchro').get()).data();
  // Bilan chiffré de la synchro rapide (le journal est public : des minutes et des compteurs, rien d'autre).
  const etat = (await lire()) || {}, age = (t) => (t && t.toMillis ? Math.round((Date.now() - t.toMillis()) / 60e3) : null);
  console.log('Synchro rapide, minutes depuis le dernier passage', JSON.stringify(Object.fromEntries(TACHES.map((t) => [t, age(etat.passages && etat.passages[t])]))));
  console.log('Synchro rapide, temps utilisé', JSON.stringify((await getFirestore(app).doc('config/synchroMesures').get()).data() || {}));
  let faites = 0;
  for (const t of TACHES) {
    // Relu avant chaque synchro : la synchro rapide peut prendre la main au milieu d'un tour.
    if (!aFaire(await lire()).includes(t)) continue;
    faites++;
    const r = spawnSync(process.execPath, [fileURLToPath(new URL(`${t}.mjs`, import.meta.url))], { stdio: 'inherit', timeout: 240e3 });
    if (r.status !== 0) console.log(`${t} : échec (on continue)`);
  }
  if (!faites) { console.log('Tout est fait par la synchro rapide.'); if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'relais=oui\n'); }
  process.exit(0);
}
