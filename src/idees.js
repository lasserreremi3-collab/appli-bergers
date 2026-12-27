// ---------- Boîte à idées des événements (commission Événementiel, demande de Rémi, 27 déc.) ----------
// idees/{id} {evId, evTitre, evDebut, texte, cat, par, parNom, le, majLe}.
// La commission Événementiel et la présidence ajoutent ; chacun modifie ou retire ses idées, la présidence toutes. Le reste du bureau lit.
import { doc, getDocs, addDoc, updateDoc, deleteDoc, collection, query, where, serverTimestamp } from 'firebase/firestore';

export const CATS = [['animation', '🎪', 'Animation'], ['musique', '🎵', 'Musique et danse'], ['repas', '🍽️', 'Repas et buvette'], ['deco', '🎨', 'Décoration'], ['autre', '💡', 'Autre']];
const catDe = (k) => CATS.find((c) => c[0] === k) || CATS[CATS.length - 1];
const s = (n) => (n > 1 ? 's' : '');
const nb = (n) => (n ? `${n} idée${s(n)}` : 'Aucune idée');

// Événements à venir (avec ou sans idée), puis ceux qui sont passés ou retirés de l'agenda mais dont il reste des idées.
export function ranger(events, idees, toDate, now = new Date()) {
  const parEvt = {};
  idees.forEach((x) => { (parEvt[x.evId] = parEvt[x.evId] || []).push(x); });
  const limite = new Date(now.getTime() - 6 * 3600e3);
  const avenir = events.filter((e) => (toDate(e.fin) || toDate(e.debut)) >= limite).map((e) => ({ e, n: (parEvt[e.id] || []).length }));
  const vus = new Set(avenir.map((x) => x.e.id));
  const anciens = Object.keys(parEvt).filter((id) => !vus.has(id)).map((id) => {
    const x = parEvt[id][0];
    return { e: events.find((e) => e.id === id) || { id, titre: x.evTitre, debut: x.evDebut, retire: true }, n: parEvt[id].length };
  }).sort((a, b) => (toDate(b.e.debut) || 0) - (toDate(a.e.debut) || 0));
  return { avenir, anciens };
}

export function creerIdees({ db, state, esc, toast, safe, fenetre, fermerFenetre, layout, pageHead, confettis, toDate, loadEvents, trouverProjet, estProjet, etatProjet, datesProjet, chargerCommEvt, isBureau, isPresidence, mesCommissions }) {
  const dansComm = (c) => !!c && mesCommissions().includes(c);
  const voit = (c) => isBureau() || dansComm(c);
  const ajoute = (c) => isPresidence() || dansComm(c);
  const gere = (x, c) => isPresidence() || (dansComm(c) && x.par === state.user.uid);
  const lire = async (evId) => (await getDocs(evId ? query(collection(db, 'idees'), where('evId', '==', evId)) : collection(db, 'idees'))).docs.map((d) => ({ id: d.id, ...d.data() }));
  const lien = (id) => '#idees/' + encodeURIComponent(id);
  const fil = (comm, fin) => `<nav class="fil" aria-label="Fil d’Ariane"><a href="#commissions">🧩 Commissions</a> › <a href="#commissions${comm ? '/' + esc(comm) : ''}">Événementiel</a> › ${fin}</nav>`;
  const choixCat = (v) => `<label class="field">Type d’idée<select name="cat">${CATS.map(([k, e, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${e} ${l}</option>`).join('')}</select></label>`;

  async function screenIdees(param) {
    const comm = await chargerCommEvt();
    if (!voit(comm)) { location.hash = '#accueil'; return; }
    if (param) return screenEvt(decodeURIComponent(param), comm);
    const [events, idees] = await Promise.all([loadEvents(), lire()]);
    const { avenir, anciens } = ranger(events.filter(estProjet), idees, toDate);
    const carte = ({ e, n }, passe) => {
      const st = passe ? { cls: '', txt: '' } : etatProjet(e);
      return `<a class="projet-carte t-evenement" href="${lien(e.id)}"><div class="pc-haut"><span class="pc-emoji" aria-hidden="true">💡</span><span class="pc-jx ${st.cls}">${st.txt}</span></div>
        <strong class="pc-titre">${esc(e.titre)}</strong><span class="muted">${esc(datesProjet(e))}${e.retire ? ' · retiré de l’agenda' : ''}</span>
        <span class="pc-bas"><span class="pc-taches${n ? ' ok' : ''}">💡 ${nb(n)}</span><span class="fleche" aria-hidden="true">→</span></span></a>`;
    };
    layout('Boîte à idées', `${fil(comm, '💡 Boîte à idées')}
      ${pageHead('Commission Événementiel', '💡', 'Boîte à idées', 'Touchez un événement pour lire ses idées' + (ajoute(comm) ? ' et ajouter les vôtres.' : '.'))}
      ${avenir.length ? `<div class="projets-grille">${avenir.map((x) => carte(x)).join('')}</div>` : '<div class="vide">🌿 Aucun événement à venir pour le moment.</div>'}
      ${anciens.length ? `<details class="rep-finies"><summary>🕰️ Événements passés (${anciens.length})</summary><div class="projets-grille">${anciens.map((x) => carte(x, true)).join('')}</div></details>` : ''}`, { back: true });
  }

  async function screenEvt(evId, comm) {
    const [ev, idees] = await Promise.all([trouverProjet(evId), lire(evId)]);
    const e = ev || (idees.length ? { id: evId, titre: idees[0].evTitre, debut: idees[0].evDebut, retire: true } : null);
    if (!e) { layout('Introuvable', '<p>Cet événement n’existe plus.</p><a class="btn" href="#idees">← Boîte à idées</a>', { back: true }); return; }
    // Les plus récentes en haut.
    idees.sort((a, b) => (toDate(b.le) || 0) - (toDate(a.le) || 0));
    const peut = ajoute(comm) && !e.retire;
    const ligne = (x) => { const [, emo, lib] = catDe(x.cat), d = toDate(x.le);
      return `<div class="idee"><span class="idee-ico" aria-hidden="true">${emo}</span><div class="grow"><p class="idee-txt">${esc(x.texte)}</p>
        <small class="muted">${esc(lib)} · ${esc(x.parNom || '?')}${d ? ', le ' + esc(d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })) : ''}${x.majLe ? ' (modifiée)' : ''}</small></div>
        ${gere(x, comm) ? `<button class="lien" data-idee="${esc(x.id)}" aria-label="Modifier cette idée">✎</button>` : ''}</div>`; };
    layout('Boîte à idées', `${fil(comm, `<a href="#idees">💡 Boîte à idées</a> › ${esc(e.titre)}`)}
      ${pageHead('Boîte à idées', '💡', e.titre, esc(datesProjet(e)) + (e.retire ? ' · retiré de l’agenda' : ''), e.retire ? '' : `<a class="btn secondaire petit" href="#projet/${encodeURIComponent(e.id)}">🎉 Voir l’événement</a>`)}
      ${peut ? `<section class="bloc"><h3 class="bloc-titre">➕ Ajouter une idée</h3><form id="form-idee" class="vue-col">
        <label class="field">Votre idée<textarea name="texte" required maxlength="500" rows="3" placeholder="Ex. Initiation aux échasses pour les enfants"></textarea></label>
        ${choixCat('animation')}<div class="row wrap"><button class="btn" type="submit">💡 Ajouter</button></div></form></section>`
        : ajoute(comm) ? '' : '<div class="info-box">👀 Les idées sont ajoutées par la commission Événementiel.</div>'}
      <section class="bloc"><div class="row between wrap"><h3 class="bloc-titre">💡 Les idées</h3><span class="chip-nom">${nb(idees.length)}</span></div>
        ${idees.length ? `<div class="bes-liste">${idees.map(ligne).join('')}</div>` : `<div class="vide">💡 Aucune idée pour l’instant.${peut ? ' Lancez la première !' : ''}</div>`}</section>`, { back: true });
    const encore = () => screenEvt(evId, comm);
    const f = document.getElementById('form-idee');
    if (f) f.addEventListener('submit', (ev2) => {
      ev2.preventDefault();
      const v = lireForm(f), b = f.querySelector('button[type=submit]');
      if (!v.texte || b.disabled) return;
      b.disabled = true;
      safe(async () => {
        await addDoc(collection(db, 'idees'), { ...v, evId, evTitre: String(e.titre || '').slice(0, 200), evDebut: e.debut || null, par: state.user.uid, parNom: String((state.profil && state.profil.nom) || '').slice(0, 80), le: serverTimestamp() });
        confettis(b); toast('💡 Idée ajoutée, merci !'); await encore();
      }).finally(() => { b.disabled = false; });
    });
    document.querySelectorAll('[data-idee]').forEach((b) => b.addEventListener('click', () => modifier(idees.find((x) => x.id === b.dataset.idee), encore)));
  }
  const lireForm = (f) => { const v = new FormData(f); return { texte: String(v.get('texte') || '').trim(), cat: catDe(v.get('cat'))[0] }; };

  function modifier(x, apres) {
    fenetre('✎ Modifier l’idée', `<form id="form-idee-modif" class="vue-col">
      <label class="field">Idée<textarea name="texte" required maxlength="500" rows="4">${esc(x.texte)}</textarea></label>${choixCat(x.cat)}
      <div class="row wrap"><button class="btn" type="submit">Enregistrer</button><button class="btn danger" type="button" id="idee-suppr">🗑️ Supprimer</button></div></form>`);
    const f = document.getElementById('form-idee-modif'), ref = doc(db, 'idees', x.id);
    f.addEventListener('submit', (ev) => { ev.preventDefault(); const v = lireForm(f); if (!v.texte) return;
      safe(async () => { await updateDoc(ref, { ...v, majLe: serverTimestamp() }); fermerFenetre(); toast('✔ Modifié'); await apres(); }); });
    document.getElementById('idee-suppr').addEventListener('click', () => { if (confirm('Supprimer cette idée ?')) safe(async () => { await deleteDoc(ref); fermerFenetre(); toast('🗑️ Supprimé'); await apres(); }); });
  }

  // Carte sur la page de la commission.
  const carte = () => '<a class="ca-tuile" href="#idees"><span class="ico c-or" aria-hidden="true">💡</span><span class="grow"><strong>Boîte à idées</strong><small>Animations et autres idées, événement par événement</small></span><span class="fleche">→</span></a>';
  // Carte sur la page d'un événement, pour ceux qui voient les idées.
  async function tuile(evId) {
    if (!voit(await chargerCommEvt())) return '';
    const n = await lire(evId).then((l) => l.length).catch(() => null);
    return `<a class="ca-tuile" href="${lien(evId)}"><span class="ico c-or" aria-hidden="true">💡</span><span class="grow"><strong>Boîte à idées${n ? ` · ${nb(n)}` : ''}</strong><small>Les idées de la commission pour cet événement</small></span><span class="fleche">→</span></a>`;
  }
  return { screenIdees, carte, tuile };
}
