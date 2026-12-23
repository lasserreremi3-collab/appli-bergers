// ---------- Dupliquer un événement ou un entraînement (repris de Folk'ondres, demande de Rémi, 23 déc.) ----------
// Copie un événement avec ses tâches, son matériel, ses courses et ses objets à vendre, toutes les dates décalées du même nombre de jours.
// Jamais copiés : présences, inscriptions, « Je m'en occupe », caisses et ventes.
import { doc, collection, getDocs, query, where, writeBatch, serverTimestamp, Timestamp } from 'firebase/firestore';

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = [['janvier', 'janv', 'jan'], ['février', 'fevrier', 'févr', 'fevr', 'fév', 'fev'], ['mars'], ['avril', 'avr'], ['mai'], ['juin'], ['juillet', 'juil'], ['août', 'aout'], ['septembre', 'sept'], ['octobre', 'oct'], ['novembre', 'nov'], ['décembre', 'decembre', 'déc', 'dec']];
const MOIS_COURTS = /^(janv|févr|avr|juil|sept|oct|nov|déc)$/;
const RE_DATES = (() => {
  const longs = JOURS.join('|'), courts = '(?:dim|lun|mar|mer|jeu|ven|sam)', jo = `${longs}|${courts}\\.?`;
  const mo = MOIS.flat().sort((a, b) => b.length - a.length).join('|');
  return new RegExp('(^|[^\\p{L}\\d])(?:'
    + `(?:(${jo})(,?\\s+))?(\\d{1,2})(?:er)?(?:(\\s*(?:et|au|à|-|–)\\s*)(?:(${jo})(\\s+))?(\\d{1,2})(?:er)?)?\\s+(${mo})(\\.?)(?:(\\s+)(\\d{4}))?(?![\\p{L}\\d])`
    + '|(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{4}))?(?![\\d\\/])'
    + `|(${longs}|${courts}\\.)(?!\\p{L}))`, 'giu');
})();

// Jours en 'AAAA-MM-JJ', calculés à midi pour ne jamais glisser au changement d'heure.
const p2 = (n) => String(n).padStart(2, '0');
const lire = (j) => new Date(j + 'T12:00:00');
export const jourDe = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const ecart = (a, b) => Math.round((lire(b) - lire(a)) / 86400e3);
export const plus = (j, n) => { const d = lire(j); d.setDate(d.getDate() + n); return jourDe(d); };

const memeCasse = (src, out) => (src.length > 1 && src === src.toUpperCase() ? out.toUpperCase() : src[0] !== src[0].toLowerCase() ? out[0].toUpperCase() + out.slice(1) : out);
const nomJour = (src, j) => { const n = JOURS[((j % 7) + 7) % 7]; return memeCasse(src, JOURS.includes(src.toLowerCase()) ? n : n.slice(0, 3) + (src.endsWith('.') ? '.' : '')); };

// Dates écrites dans un texte (« Sam. 7 août », « du 7 au 8 août », « 21/03/2027 ») décalées de n jours ; « chaque dimanche » ne bouge pas.
export function decalerTexte(txt, n, ref) {
  if (!n || !txt) return txt || '';
  // L'année non écrite est celle qui rapproche le plus de l'événement copié.
  const trouver = (d, m, y) => {
    const ok = (Y) => { const x = new Date(Y, m, d, 12); return x.getMonth() === m && x.getDate() === d ? jourDe(x) : null; };
    if (y) return ok(y);
    const Y0 = lire(ref).getFullYear();
    return [Y0 - 1, Y0, Y0 + 1].map(ok).filter(Boolean).sort((a, b) => Math.abs(ecart(ref, a)) - Math.abs(ecart(ref, b)))[0] || null;
  };
  const num = (d) => (d.getDate() === 1 ? '1er' : String(d.getDate()));
  return String(txt).replace(RE_DATES, (tout, avant, w1, s1, d1, sep, w2, s2, d2, mo, point, s3, an, nd, nm, na, seul, pos) => {
    if (seul) {
      if (/(chaque|tous les)\s*$/i.test(String(txt).slice(0, pos + avant.length))) return tout;
      return avant + nomJour(seul, JOURS.findIndex((x) => x.startsWith(seul.toLowerCase().replace('.', ''))) + n);
    }
    if (nd) {
      if (!na && nm[0] !== '0') return tout; // « 1/2 » : une fraction plutôt qu'une date
      const b = +nm >= 1 && +nm <= 12 && trouver(+nd, nm - 1, na ? +na : 0);
      if (!b) return tout;
      const x = lire(plus(b, n));
      return avant + p2(x.getDate()) + '/' + p2(x.getMonth() + 1) + (na ? '/' + x.getFullYear() : '');
    }
    const bas = mo.toLowerCase(), m = MOIS.findIndex((l) => l.includes(bas)), long = bas === MOIS[m][0] || bas === 'aout' || bas === 'fevrier' || bas === 'decembre';
    const ecrireMois = (x) => { const L = MOIS[x.getMonth()], court = !long && L.find((k) => MOIS_COURTS.test(k)); return memeCasse(mo, court ? court + point : L[0]); };
    const dernier = trouver(d2 ? +d2 : +d1, m, an ? +an : 0);
    if (!dernier) return tout;
    const b = lire(plus(dernier, n)), fin = ' ' + ecrireMois(b) + (an ? s3 + b.getFullYear() : '');
    if (!d2) return avant + (w1 ? nomJour(w1, b.getDay()) + s1 : '') + num(b) + fin;
    const premier = trouver(+d1, m, lire(dernier).getFullYear());
    if (!premier || premier > dernier) return tout;
    const a = lire(plus(premier, n));
    return avant + (w1 ? nomJour(w1, a.getDay()) + s1 : '') + num(a) + (a.getMonth() !== b.getMonth() ? ' ' + ecrireMois(a) : '') + sep + (w2 ? nomJour(w2, b.getDay()) + s2 : '') + num(b) + fin;
  });
}
// « Carnaval 2026 » devient « Carnaval 2027 » ; un titre sans date reste tel quel.
export function decalerTitre(titre, avant, apres) {
  const s = decalerTexte(titre, ecart(avant, apres), avant);
  return s === titre && avant.slice(0, 4) !== apres.slice(0, 4) ? s.replace(new RegExp(`(?<!\\d)${avant.slice(0, 4)}(?!\\d)`), apres.slice(0, 4)) : s;
}
// Même jour décalé, heure gardée.
const surLeJour = (d, j) => { const [a, m, q] = j.split('-').map(Number); const x = new Date(d); x.setFullYear(a, m - 1, q); return x; };

// Début et fin de la copie : les heures de l'original, aux nouveaux jours.
export function nouvellesDates(debut, fin, jDebut, jFin) {
  const d = surLeJour(debut, jDebut);
  if (fin) return { debut: d, fin: surLeJour(fin, jFin) };
  return { debut: d, fin: jFin > jDebut ? new Date(lire(jFin).setHours(23, 59, 0, 0)) : null };
}

// Ce qui sera créé avec le nouvel événement : [collection, données, original].
export function construire(D, veut, jDebut, garderResp) {
  const ref = jourDe(D.debut), n = ecart(ref, jDebut), tx = (s) => decalerTexte(s, n, ref), dt = (j) => (j ? plus(j, n) : ''), out = [];
  if (veut('taches')) D.taches.forEach((t) => {
    const j = dt(t.jour || t.echeance);
    out.push(['taches', { titre: tx(t.titre).slice(0, 140), jour: j, echeance: j, hDebut: t.hDebut || '', hFin: t.hFin || '', besoin: Number(t.besoin) || 0, note: tx(t.note), responsable: (garderResp && t.responsable) || '', responsableNom: (garderResp && t.responsableNom) || '', statut: 'a_faire', gens: [], noms: {}, parSoi: [] }, t]);
  });
  for (const k of ['materiel', 'courses']) if (veut(k)) D[k].forEach((x) => out.push(['besoins', { kind: k, nom: x.nom, qte: x.qte || '', magasin: x.magasin || '', note: tx(x.note), takers: {} }, x]));
  if (veut('objets')) D.objets.forEach((x) => out.push(['caisseProduits', { name: x.name, price: x.price, emoji: x.emoji || '', order: x.order || 0 }, x]));
  return { n, tx, out, mains: veut('mains') ? D.mains.map((t) => ({ ...t, label: tx(t.label) })) : [] };
}

const PARTS = [['mains', '🙌 Coups de main'], ['taches', '📋 Tâches'], ['materiel', '🚚 Besoins en matériel'], ['courses', '🛒 Liste de courses'], ['objets', '🧾 Objets à vendre aux caisses']];

const MOTS = {
  evenement: { nom: 'événement', cet: 'cet événement', aucun: 'Aucun événement à copier', copie: 'Événement copié 🎉', repris: 'les réponses de présence, les inscriptions, qui s’occupe de quoi, les caisses et leurs ventes', prevenus: 'les membres reçoivent' },
  entrainement: { nom: 'entraînement', cet: 'cet entraînement', aucun: 'Aucun entraînement à copier', copie: 'Entraînement copié 👟', repris: 'les réponses de présence et le mémo du moniteur', prevenus: 'les danseurs reçoivent' }
};

export function creerDuplication({ db, state, esc, toast, safe, fenetre, fermerFenetre, toDate, loadEvents, loadTaches, loadBesoins, typeDe, canAgenda, canTreso, gereBes, apresEcriture }) {
  const s = (n) => (Math.abs(n) > 1 ? 's' : '');
  const jourLong = (j) => lire(j).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const jourCourt = (j) => (j ? lire(j).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'sans date');

  const heure = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  // Un entraînement d'un autre agenda Google reste dans cet agenda, si on peut y écrire.
  // Un événement va dans l'agenda principal, car ses tâches et ses listes ont besoin d'une fiche de l'appli.
  const memeAgenda = (e) => !!(e.externe && e.modifiable && typeDe(e) === 'entrainement');

  async function charger(e) {
    // Les erreurs de lecture remontent : une copie incomplète ne doit pas passer pour complète.
    // Un entraînement n'a ni tâches d'organisation, ni listes, ni caisse.
    const [taches, besoins, objets] = typeDe(e) !== 'evenement' ? [[], [], []] : await Promise.all([loadTaches(e.id, true), loadBesoins(e.id, true), getDocs(query(collection(db, 'caisseProduits'), where('evId', '==', e.id))).then((r) => r.docs.map((d) => d.data()))]);
    const genre = (k) => besoins.filter((b) => b.nom && (b.kind || 'materiel') === k);
    const D = { e, debut: toDate(e.debut), fin: toDate(e.fin), mains: e.taches || [], taches: taches.filter((t) => t.titre), materiel: genre('materiel'), courses: genre('courses'), objets };
    // Chacun ne copie que ce qu'il a le droit de créer.
    D.interdit = [...(gereBes() ? [] : ['materiel', 'courses']), ...(canTreso() ? [] : ['objets'])].filter((k) => D[k].length);
    D.interdit.forEach((k) => { D[k] = []; });
    return D;
  }

  async function ouvrir(idSource) {
    const tous = (await loadEvents()).filter((e) => toDate(e.debut));
    const type = idSource ? typeDe(tous.find((e) => e.id === idSource)) : 'evenement', M = MOTS[type];
    if (!M) { toast('Ce rendez-vous n’est plus dans l’agenda'); return; }
    if (!canAgenda(type)) return;
    const l = tous.filter((e) => typeDe(e) === type).reverse();
    if (!l.length) { toast(M.aucun); return; }
    fenetre(`📄 Dupliquer un ${M.nom}`, `<form id="form-dup" class="vue-col">
      <label class="field">${type === 'evenement' ? 'Événement' : 'Entraînement'} à copier<select name="source">${l.map((e) => `<option value="${esc(e.id)}" ${e.id === idSource ? 'selected' : ''}>${esc(e.titre)} (${esc(jourCourt(jourDe(toDate(e.debut))))})</option>`).join('')}</select></label>
      <div class="grid2"><label class="field">Nouvelle date de début<input type="date" name="debut" required></label><label class="field">Fin<input type="date" name="fin"></label></div>
      <div class="dup-info" role="status"></div>
      <label class="field">Titre du nouvel ${M.nom}<input name="titre" required maxlength="120"></label>
      <label class="field">Lieu<input name="lieu" maxlength="200"></label>
      <fieldset class="dup-parts"></fieldset>
      <details class="dup-verif" hidden></details>
      <p class="muted" style="margin:0">Pas repris : ${M.repris}. Comme pour tout nouvel ${M.nom}, ${M.prevenus} une notification et il arrive dans l’agenda Google.</p>
      <p class="erreur" role="alert"></p>
      <button class="btn" type="submit" disabled>Créer la copie</button></form>`);
    const fo = document.getElementById('form-dup'), ch = (n) => fo.elements[n], $ = (q) => fo.querySelector(q), bouton = $('[type=submit]');
    let D = null, titreTouche = false, finTouchee = false, tour = 0;
    const veut = (k) => !!$(`[name=part][value=${k}]:checked`), garderResp = () => !!$('[name=resp]:checked');

    const maj = () => {
      if (!D) return;
      const j = ch('debut').value, ref = jourDe(D.debut), info = $('.dup-info'), verif = $('.dup-verif');
      if (!titreTouche) ch('titre').value = j ? decalerTitre(D.e.titre || '', ref, j) : D.e.titre || '';
      if (!finTouchee) ch('fin').value = j ? plus(j, D.fin ? ecart(ref, jourDe(D.fin)) : 0) : '';
      if (!j) { info.className = 'dup-info'; info.textContent = 'Choisissez la date de début : toutes les autres dates suivront.'; verif.hidden = true; return; }
      const B = construire(D, veut, j, garderResp()), avant = JOURS[D.debut.getDay()], apres = JOURS[lire(j).getDay()], auj = jourDe(new Date());
      const msg = [B.n ? `Toutes les dates sont ${B.n > 0 ? 'repoussées' : 'avancées'} de ${Math.abs(B.n)} jour${s(B.n)}.` : `Même date que l’${M.nom} copié : rien n’est décalé.`];
      if (avant !== apres) msg.push(`⚠️ L’ancien commençait un ${avant}, le nouveau un ${apres}.`);
      if (j < auj) msg.push('⚠️ Cette date est déjà passée.');
      const tard = B.out.filter(([, d]) => d.jour && d.jour < auj).length;
      if (tard) msg.push(`⚠️ ${tard} tâche${s(tard)} aurai${tard > 1 ? 'en' : ''}t une date déjà passée.`);
      info.className = 'dup-info' + (msg.length > 1 ? ' attention' : '');
      info.innerHTML = msg.map((m) => `<div>${esc(m)}</div>`).join('');
      const lignes = B.out.filter(([c]) => c === 'taches').sort((a, b) => String(a[1].jour || '9').localeCompare(String(b[1].jour || '9')));
      verif.hidden = !lignes.length;
      verif.innerHTML = `<summary>🔎 Vérifier les nouvelles dates (${lignes.length})</summary><ul>${lignes.map(([, d, o]) => `<li><b>${esc(d.titre)}</b><span>${esc(jourCourt(o.jour || o.echeance))} → <strong>${esc(jourCourt(d.jour))}</strong></span></li>`).join('')}</ul>`;
    };
    const chargerSource = async () => {
      const moi = ++tour, e = l.find((x) => x.id === ch('source').value), parts = $('.dup-parts');
      D = null; bouton.disabled = true; $('.dup-verif').hidden = true; ch('lieu').value = e.lieu || '';
      parts.innerHTML = '<legend>À reprendre</legend><span class="muted">Chargement…</span>';
      let x;
      try { x = await charger(e); } catch (er) {
        console.error(er);
        if (moi === tour) parts.innerHTML = '<legend>À reprendre</legend><span class="muted">Impossible de lire ${M.cet}. Vérifiez la connexion, puis choisissez-le à nouveau.</span>';
        return;
      }
      if (moi !== tour) return;
      D = x;
      parts.innerHTML = '<legend>À reprendre</legend>' + (PARTS.filter(([k]) => D[k].length).map(([k, lib]) => `<label class="check"><input type="checkbox" name="part" value="${k}" checked> ${lib} (${D[k].length})</label>`).join('')
        + (D.taches.some((t) => t.responsable) ? '<label class="check"><input type="checkbox" name="resp"> 👤 Garder les responsables des tâches</label>' : '') || `<span class="muted">Seulement la fiche : titre, horaires, lieu et informations.</span>`)
        + (D.interdit.length ? `<span class="muted">Non copié, car réservé à la présidence et à la trésorerie : ${D.interdit.map((k) => PARTS.find((p) => p[0] === k)[1]).join(', ')}.</span>` : '')
        + (memeAgenda(e) ? `<span class="muted">📅 La copie sera dans le même agenda : « ${esc(e.agenda)} ».</span>` : e.externe ? `<span class="muted">⚠️ Cet ${M.nom} vient de l’agenda « ${esc(e.agenda)} ». La copie sera dans l’agenda principal des Bergers, visible par tous les membres.</span>` : '');
      bouton.disabled = false; maj();
    };
    ch('source').addEventListener('change', () => { titreTouche = finTouchee = false; chargerSource(); });
    ch('debut').addEventListener('input', maj);
    ch('titre').addEventListener('input', () => { titreTouche = !!ch('titre').value.trim(); });
    ch('fin').addEventListener('input', () => { finTouchee = !!ch('fin').value; });
    $('.dup-parts').addEventListener('change', maj);
    fo.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const err = $('.erreur'), j = ch('debut').value, jf = ch('fin').value || j, titre = ch('titre').value.trim();
      err.textContent = '';
      if (!D || bouton.disabled) return;
      if (!j) { err.textContent = 'Choisissez la nouvelle date de début.'; return; }
      if (!titre) { err.textContent = `Donnez un titre à l’${M.nom}.`; return; }
      const dates = nouvellesDates(D.debut, D.fin, j, jf);
      if (jf < j || (dates.fin && dates.fin < dates.debut)) { err.textContent = 'La fin doit être après le début.'; return; }
      if (navigator.onLine === false) { err.textContent = '📶 Il faut du réseau pour créer la copie.'; return; }
      const B = construire(D, veut, j, garderResp()), e = D.e, nom = (state.profil && state.profil.nom) || '';
      const repris = PARTS.filter(([k]) => D[k].length && veut(k)).map(([k, lib]) => `${lib} : ${D[k].length}`);
      bouton.disabled = true; bouton.textContent = 'Copie en cours…';
      const rate = (er) => {
        console.error(er);
        bouton.disabled = false; bouton.textContent = 'Créer la copie';
        err.textContent = 'La copie n’a pas pu être créée (' + (er.code || 'erreur') + '). Rien n’a été ajouté, vous pouvez réessayer.';
      };
      if (memeAgenda(e)) {
        // Entraînement d'un autre agenda Google : la copie y est ajoutée par la synchro.
        const op = doc(collection(db, 'agendasOps')), lot = writeBatch(db), f = dates.fin;
        lot.set(op, { kind: 'add', key: e.key, eventId: '', titre, lieu: ch('lieu').value.trim(), description: B.tx(e.description).slice(0, 2000), date: j, heure: e.journee ? '' : heure(dates.debut), heureFin: f && !e.journee ? heure(f) : '', dateFin: f ? jourDe(f) : '', journee: !!e.journee, status: 'pending', uid: state.user.uid, at: serverTimestamp() });
        lot.commit().then(() => { apresEcriture(op); fermerFenetre(); toast(`📅 Copié dans ${e.agenda} : visible d’ici 5 minutes`); }, rate);
        return;
      }
      // Un seul envoi : tout est créé, ou rien.
      const lot = writeBatch(db), ref = doc(collection(db, 'evenements')), faits = [ref];
      lot.set(ref, {
        type, titre, lieu: ch('lieu').value.trim(), debut: Timestamp.fromDate(dates.debut), fin: dates.fin ? Timestamp.fromDate(dates.fin) : null, journee: !!e.journee,
        rdv: B.tx(e.rdv), tenue: e.tenue || '', description: B.tx(e.description).slice(0, 2000), danse: e.danse || '', besoinEchasses: Number(e.besoinEchasses) || 0, besoinSol: Number(e.besoinSol) || 0, besoinMusiciens: !!e.besoinMusiciens,
        taches: B.mains, copieDe: e.id, modifieLe: serverTimestamp(), modifiePar: nom || state.user.email
      });
      B.out.forEach(([c, d]) => {
        const r = doc(collection(db, c)); faits.push(r);
        lot.set(r, { ...d, evId: ref.id, ...(c === 'taches' ? { evTitre: titre, evDebut: Timestamp.fromDate(dates.debut), creePar: nom, creeLe: serverTimestamp(), majLe: serverTimestamp() } : c === 'besoins' ? { par: state.user.uid, le: serverTimestamp(), majLe: serverTimestamp() } : {}) });
      });
      lot.commit().then(() => {
        faits.forEach(apresEcriture); // réveille la synchro Google et les notifications
        location.hash = (type === 'evenement' ? '#projet/' : '#evenement/') + ref.id;
        setTimeout(() => fini(type, titre, j, jf, repris, faits), 150);
      }, rate);
    });
    chargerSource();
  }

  function fini(type, titre, j, jf, repris, faits) {
    fenetre(MOTS[type].copie, `<div class="vue-col"><p style="margin:0"><strong>${esc(titre)}</strong> est prêt, ${j === jf ? 'le ' + esc(jourLong(j)) : `du ${esc(jourLong(j))} au ${esc(jourLong(jf))}`}.</p>
      ${repris.length ? `<ul class="dup-repris">${repris.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <div class="row wrap"><button class="btn" data-action="fermer">Voir l’${MOTS[type].nom}</button><button class="btn danger" id="dup-annuler">Annuler la copie</button></div></div>`);
    document.getElementById('dup-annuler').addEventListener('click', () => {
      if (!confirm(`Effacer cette copie ? L’${MOTS[type].nom} d’origine ne change pas.`)) return;
      safe(async () => {
        const lot = writeBatch(db);
        faits.forEach((r) => lot.delete(r));
        await lot.commit();
        faits.forEach(apresEcriture);
        fermerFenetre(); toast('Copie annulée'); location.hash = type === 'evenement' ? '#evenements' : '#agenda';
      });
    });
  }
  return { ouvrir };
}
