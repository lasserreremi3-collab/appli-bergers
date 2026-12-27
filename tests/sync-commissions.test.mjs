import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.FIREBASE_PROJECT = 'demo-bergers';
const { getFirestore } = await import('firebase-admin/firestore');
const { main } = await import('../scripts/sync-commissions.mjs');
const db = getFirestore();
const lire = async (c) => ((await db.doc('commissionsMembres/' + c).get()).data() || {}).membres;

test('copie seulement les noms des membres actifs, au plus toutes les 30 minutes', async () => {
  await db.recursiveDelete(db.collection('users'));
  await db.recursiveDelete(db.collection('commissionsMembres'));
  const u = (id, nom, commissions, statut = 'actif') => db.doc('users/' + id).set({ nom, email: id + '@x.fr', telephone: '06', statut, roles: ['membre'], ...(commissions ? { commissions } : {}) });
  await u('b', 'Zoé', ['c1', 'c2']); await u('a', 'Élise', ['c1']); await u('c', 'Refusé', ['c1'], 'refuse'); await u('d', 'Sans');
  const t = Date.now();
  assert.equal(await main(t), true);
  assert.deepEqual(await lire('c1'), [{ id: 'a', nom: 'Élise' }, { id: 'b', nom: 'Zoé' }]);
  assert.deepEqual(await lire('c2'), [{ id: 'b', nom: 'Zoé' }]);
  await db.doc('users/b').update({ commissions: [] });
  assert.equal(await main(t + 5 * 60e3), false);
  assert.equal(await main(t + 30 * 60e3), true);
  assert.deepEqual(await lire('c1'), [{ id: 'a', nom: 'Élise' }]);
  assert.deepEqual(await lire('c2'), []);
});
