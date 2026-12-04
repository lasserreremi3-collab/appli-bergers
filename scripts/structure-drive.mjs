// Diagnostic temporaire : noms des dossiers du haut du Drive et des dossiers « commission » (aucun fichier).
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
initializeApp({ projectId: 'bergers-du-seignanx' });
const db = getFirestore();
const d = (await db.collection('config').doc('drive').get()).data();
let items = [];
for (let k = 1; k <= d.parts; k++) items.push(...(await db.collection('config').doc('drive-' + k).get()).data().items);
const F = 'application/vnd.google-apps.folder';
const par = new Map(items.map((x) => [x.i, x]));
const nom = (id) => (par.get(id) || {}).n || '(racine)';
console.log('Racine :', items.filter((x) => x.p === d.racine && x.m === F).map((x) => x.n).join(' | '));
for (const x of items.filter((x) => x.m === F && /commission/i.test(x.n))) {
  console.log('Commission :', x.n, '  ⟵ dans', nom(x.p), ' | sous-dossiers :', items.filter((y) => y.p === (x.c || x.i) && y.m === F).map((y) => y.n).join(' | ').slice(0, 300));
}
