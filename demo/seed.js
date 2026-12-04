// Données inventées pour la démo : 10 danseurs sur échasses, 10 au sol, 4 rendez-vous à venir.
const ECH = ['Léa Darrigrand', 'Hugo Lafitte', 'Manon Etcheverry', 'Lucas Dufau', 'Chloé Lartigau', 'Théo Barrère', 'Inès Labat', 'Nathan Pédebas', 'Jade Castaings', 'Louis Hourcade'];
const SOL = ['Emma Dubos', 'Jules Lassalle', 'Camille Duprat', 'Arthur Bordes', 'Zoé Laborde', 'Gabriel Sarrat', 'Lina Pouyanne', 'Raphaël Daguerre', 'Alice Larrieu', 'Paul Mendiondo'];
export function seed(Timestamp) {
  const s = {};
  s['users/coach-demo'] = { nom: 'Coach Démo', email: 'coach@demo.invalid', photo: '', statut: 'actif', roles: ['entraineur'] };
  const gens = [];
  ECH.forEach((nom, i) => { const id = 'ech' + i; gens.push([id, nom, 'echasses']); s['users/' + id] = { nom, email: id + '@demo.invalid', photo: '', statut: 'actif', roles: ['echasses'] }; });
  SOL.forEach((nom, i) => { const id = 'sol' + i; gens.push([id, nom, 'sol']); s['users/' + id] = { nom, email: id + '@demo.invalid', photo: '', statut: 'actif', roles: ['sol'] }; });
  const jour = (j, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + j); d.setHours(h, m, 0, 0); return Timestamp.fromDate(d); };
  const evts = [
    ['e1', 'entrainement', 'Entraînement du vendredi', 'Salle des fêtes', jour(1, 20), jour(1, 22), 0, 0, (i) => i % 7 !== 3],
    ['e2', 'sortie', 'Marché de Noël', 'Place du village', jour(4, 15), jour(4, 18), 8, 8, (i) => i % 5 !== 1],
    ['e3', 'entrainement', 'Entraînement du vendredi', 'Salle des fêtes', jour(8, 20), jour(8, 22), 0, 0, (i) => i % 4 !== 0],
    ['e4', 'sortie', 'Carnaval des écoles', 'Cour de l’école', jour(22, 14), jour(22, 17), 6, 6, (i) => i % 3 === 0]
  ];
  for (const [id, type, titre, lieu, debut, fin, be, bs, vient] of evts) {
    s['evenements/' + id] = { type, titre, lieu, description: 'Rendez-vous inventé pour la démo.', rdv: '', tenue: type === 'sortie' ? 'Costume complet' : '', besoinEchasses: be, besoinSol: bs, besoinMusiciens: false, taches: [], debut, fin, journee: false, modifieLe: Timestamp.now(), modifiePar: 'Démo' };
    gens.forEach(([uid, nom, categorie], i) => { const r = vient(i) ? 'oui' : i % 2 ? 'non' : null; if (r) s[`evenements/${id}/presences/${uid}`] = { reponse: r, categorie, nom }; });
  }
  // Un mémo déjà commencé (sortie) et un mémo prêt (entraînement de la semaine suivante), pour voir les trois états.
  const presents = (id, cat) => gens.filter(([u, , c]) => c === cat && (s[`evenements/${id}/presences/${u}`] || {}).reponse === 'oui').map(([u]) => u);
  const e2e = presents('e2', 'echasses'), e2s = presents('e2', 'sol');
  s['evenements/e2/memo/main'] = { note: 'Arriver 30 min avant pour l’échauffement.', danses: [
    { nom: 'Le rondeau des bergers', notes: 'Ouverture du défilé', genre: 'echasses', danseurs: e2e, meneurs: 2, tetes: [e2e[0], e2e[1]], file: Object.fromEntries(e2e.slice(2).map((u, k) => [u, k % 2])) },
    { nom: 'La polka', notes: '', genre: 'sol', danseurs: [], meneurs: 0, tetes: [], file: {} }
  ] };
  const e3e = presents('e3', 'echasses'), e3s = presents('e3', 'sol');
  s['evenements/e3/memo/main'] = { note: '', danses: [
    { nom: 'Le rondeau des bergers', notes: '', genre: 'echasses', danseurs: e3e, meneurs: 1, tetes: [e3e[0]], file: {} },
    { nom: 'La scottish', notes: 'Deux files face à face', genre: 'sol', danseurs: e3s, meneurs: 2, tetes: [e3s[0], e3s[1]], file: Object.fromEntries(e3s.slice(2).map((u, k) => [u, k % 2])) }
  ] };
  return s;
}
