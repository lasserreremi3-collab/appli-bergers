import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'Europe/Paris';
const { decalerTexte, decalerTitre, nouvellesDates, construire, ecart } = await import('../src/dupliquer.js');

test('dates écrites dans les textes', () => {
  const t = (x, n = 364) => decalerTexte(x, n, '2026-08-08');
  assert.equal(t('Samedi 8 août à 19h'), 'Samedi 7 août à 19h');
  assert.equal(t('du 8 au 9 août 2026'), 'du 7 au 8 août 2027');
  assert.equal(t('Avant le 05/08/2026'), 'Avant le 04/08/2027');
  assert.equal(t('RDV vendredi', 1), 'RDV samedi');
  assert.equal(t('chaque dimanche', 1), 'chaque dimanche');
  assert.equal(t('1/2 baguette, 12 tables'), '1/2 baguette, 12 tables');
  assert.equal(t('31 août', 1), '1er septembre');
  assert.equal(t('Sam. 8 févr.', 30), decalerTexte('Sam. 8 févr.', 30, '2026-08-08'));
  assert.equal(t('', 3), '');
});
test('titre', () => {
  assert.equal(decalerTitre('Carnaval 2026', '2026-02-14', '2027-02-13'), 'Carnaval 2027');
  assert.equal(decalerTitre('Fête du village', '2026-02-14', '2027-02-13'), 'Fête du village');
});
test('heures gardées au changement d’heure et sur plusieurs jours', () => {
  const r = nouvellesDates(new Date('2026-03-21T20:00:00'), new Date('2026-03-22T02:00:00'), '2026-04-04', '2026-04-05');
  assert.equal(r.debut.getTime(), new Date('2026-04-04T20:00:00').getTime());
  assert.equal(r.fin.getTime(), new Date('2026-04-05T02:00:00').getTime());
  assert.equal(nouvellesDates(new Date('2026-01-31T10:00:00'), null, '2026-02-28', '2026-02-28').debut.getDate(), 28);
  assert.equal(nouvellesDates(new Date('2026-01-31T10:00:00'), null, '2026-02-28', '2026-02-28').fin, null);
  assert.equal(ecart('2026-03-28', '2026-03-30'), 2);
});
test('rien de personnel n’est repris', () => {
  const D = { debut: new Date('2026-08-08T10:00:00'), mains: [{ label: 'Buvette', besoin: 3 }], objets: [{ name: 'Crêpe', price: 2, evId: 'a' }], courses: [],
    taches: [{ id: 't', titre: 'Car', echeance: '2026-08-01', statut: 'fait', gens: ['u'], noms: { u: 'U' }, responsable: 'u', responsableNom: 'U', besoin: 2 }],
    materiel: [{ nom: 'Tables', qte: '10', takers: { u: { nom: 'U' } } }] };
  const { out, mains } = construire(D, () => true, '2026-08-15', false);
  const [[, t], [, m], [, o]] = out;
  assert.deepEqual([t.jour, t.echeance, t.statut, t.gens, t.noms, t.responsable, t.besoin], ['2026-08-08', '2026-08-08', 'a_faire', [], {}, '', 2]);
  assert.deepEqual(m.takers, {}); assert.equal(o.evId, undefined); assert.equal(mains.length, 1);
  assert.equal(construire(D, () => true, '2026-08-15', true).out[0][1].responsable, 'u');
  assert.equal(construire(D, (k) => k === 'materiel', '2026-08-15', false).out.length, 1);
});
