// ---------- Boîte à idées de la commission Événementiel (demande de Rémi, 27 déc.) ----------
// Une seule liste, sans choisir d'événement. idees/{id} {texte, cat, par, parNom, le, majLe}.
// Les toutes premières idées, saisies événement par événement, ont aussi evTitre : il reste affiché.
// La commission Événementiel et la présidence ajoutent ; chacun modifie ou retire ses idées, la présidence toutes. Le reste du bureau lit.
import { doc, getDocs, addDoc, updateDoc, deleteDoc, collection, serverTimestamp } from 'firebase/firestore';

export const CATS = [['animation', '🎪', 'Animation'], ['musique', '🎵', 'Musique et danse'], ['repas', '🍽️', 'Repas et buvette'], ['deco', '🎨', 'Décoration'], ['autre', '💡', 'Autre']];
const catDe = (k) => CATS.find((c) => c[0] === k) || CATS[CATS.length - 1];
const s = (n) => (n > 1 ? 's' : '');
const nb = (n) => (n ? `${n} idée${s(n)}` : 'Aucune idée');

export function creerIdees({ db, state, esc, toast, safe, fenetre, fermerFenetre, layout, pageHead, confettis, toDate, chargerCommEvt, isBureau, isPresidence, mesCommissions }) {
  const dansComm = (c) => !!c && mesCommissions().includes(c);
  const voit = (c) => isBureau() || dansComm(c);
  const ajoute = (c) => isPresidence() || dansComm(c);
  const gere = (x, c) => isPresidence() || (dansComm(c) && x.par === state.user.uid);
  const choixCat = (v) => `<label class="field">Type d’idée<select name="cat">${CATS.map(([k, e, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${e} ${l}</option>`).join('')}</select></label>`;

  async function screenIdees() {
    const comm = await chargerCommEvt();
    if (!voit(comm)) { location.hash = '#accueil'; return; }
    const idees = (await getDocs(collection(db, 'idees'))).docs.map((d) => ({ id: d.id, ...d.data() }));
    // Les plus récentes en haut.
    idees.sort((a, b) => (toDate(b.le) || 0) - (toDate(a.le) || 0));
    const peut = ajoute(comm);
    const ligne = (x) => { const [, emo, lib] = catDe(x.cat), d = toDate(x.le);
      return `<div class="idee"><span class="idee-ico" aria-hidden="true">${emo}</span><div class="grow"><p class="idee-txt">${esc(x.texte)}</p>
        <small class="muted">${esc(lib)}${x.evTitre ? ' · ' + esc(x.evTitre) : ''} · ${esc(x.parNom || '?')}${d ? ', le ' + esc(d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })) : ''}${x.majLe ? ' (modifiée)' : ''}</small></div>
        ${gere(x, comm) ? `<button class="lien" data-idee="${esc(x.id)}" aria-label="Modifier cette idée">✎</button>` : ''}</div>`; };
    layout('Boîte à idées', `<nav class="fil" aria-label="Fil d’Ariane"><a href="#commissions">🧩 Commissions</a> › <a href="#commissions${comm ? '/' + esc(comm) : ''}">Événementiel</a> › 💡 Boîte à idées</nav>
      ${pageHead('Commission Événementiel', '💡', 'Boîte à idées', peut ? 'Notez vos idées d’animations ou autres au fur et à mesure.' : 'Les idées de la commission, au fur et à mesure.')}
      ${peut ? `<section class="bloc"><h3 class="bloc-titre">➕ Ajouter une idée</h3><form id="form-idee" class="vue-col">
        <label class="field">Votre idée<textarea name="texte" required maxlength="500" rows="3" placeholder="Ex. Initiation aux échasses pour les enfants"></textarea></label>
        ${choixCat('animation')}<div class="row wrap"><button class="btn" type="submit">💡 Ajouter</button></div></form></section>`
        : '<div class="info-box">👀 Les idées sont ajoutées par la commission Événementiel.</div>'}
      <section class="bloc"><div class="row between wrap"><h3 class="bloc-titre">💡 Les idées</h3><span class="chip-nom">${nb(idees.length)}</span></div>
        ${idees.length ? `<div class="bes-liste">${idees.map(ligne).join('')}</div>` : `<div class="vide">💡 Aucune idée pour l’instant.${peut ? ' Lancez la première !' : ''}</div>`}</section>`, { back: true });
    const f = document.getElementById('form-idee');
    if (f) f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = lireForm(f), b = f.querySelector('button[type=submit]');
      if (!v.texte || b.disabled) return;
      b.disabled = true;
      safe(async () => {
        await addDoc(collection(db, 'idees'), { ...v, par: state.user.uid, parNom: String((state.profil && state.profil.nom) || '').slice(0, 80), le: serverTimestamp() });
        confettis(b); toast('💡 Idée ajoutée, merci !'); await screenIdees();
      }).finally(() => { b.disabled = false; });
    });
    document.querySelectorAll('[data-idee]').forEach((b) => b.addEventListener('click', () => modifier(idees.find((x) => x.id === b.dataset.idee), screenIdees)));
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
  const carte = () => '<a class="ca-tuile" href="#idees"><span class="ico c-or" aria-hidden="true">💡</span><span class="grow"><strong>Boîte à idées</strong><small>Les idées d’animations et autres de la commission</small></span><span class="fleche">→</span></a>';
  return { screenIdees, carte };
}
