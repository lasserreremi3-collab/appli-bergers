// ---------- Caisses des événements (reprises de Folk'ondres, demande de Rémi, 22 déc.) ----------
// caisses/{id} {evId, evTitre, evDebut, num, name, status open|closed|counted, fond, prods [ids]|absent = tous, sellers [uids] (vide = tout le monde),
//   prel [{amount, at, by, byName, note}], totals figés à la fermeture, count {valeur: nombre}, cashCounted, chqCounted, cbCounted…}.
// caisses/{id}/ventes/{id} {amount, mode esp|cb|chq, kind 'consigne' (montant négatif), items [{n, p, q}], given, change, by, byName, at}.
// caisseProduits/{id} {evId, name, price, emoji, order}.
// Présidence et trésorerie : ouvrent, règlent, prélèvent, ferment, comptent. Les personnes choisies encaissent.
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, onSnapshot } from 'firebase/firestore';

const BILLETS = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
const MODES = { esp: '💶 Espèces', cb: '💳 Carte', chq: '🧾 Chèque' };
export const arr = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const lireMontant = (v) => { const n = Number(String(v ?? '').replace(/\s|€/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const eur = (n) => arr(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const enTexte = (n) => String(arr(n)).replace('.', ',');
const libBillet = (d) => (d >= 1 ? d + ' €' : Math.round(d * 100) + ' c');
// Monnaie à rendre, du plus gros billet à la plus petite pièce (calcul en centimes).
export function monnaie(x) {
  let r = Math.round(x * 100); const out = [];
  BILLETS.forEach((d) => { const c = Math.round(d * 100), n = Math.floor(r / c); if (n > 0) { out.push([d, n]); r -= n * c; } });
  return out;
}
export function totaux(ventes) {
  const t = { nb: 0, esp: 0, cb: 0, chq: 0, total: 0, cons: 0 };
  ventes.forEach((v) => {
    t[v.mode] = arr(t[v.mode] + v.amount); t.total = arr(t.total + v.amount);
    if (v.kind === 'consigne') t.cons = arr(t.cons - v.amount); else t.nb++;
  });
  return t;
}
export const preleve = (c) => arr((Array.isArray(c.prel) ? c.prel : []).reduce((n, x) => n + (Number(x.amount) || 0), 0));

export function creerCaisse({ db, state, esc, toast, safe, fenetre, fermerFenetre, layout, pageHead, canTreso, loadMembres, trouverProjet, toDate, proposerPdf }) {
  const S = { cle: '', caisses: null, prods: [], ventes: {}, unsub: [], vus: {}, dessin: null, gens: null };
  const moi = () => state.user.uid;
  const monNom = () => String((state.profil && state.profil.nom) || '').slice(0, 80);
  const maintenant = () => new Date().toISOString();
  const $ = (s, p = document) => p.querySelector(s);
  const $$ = (s, p = document) => [...p.querySelectorAll(s)];
  const s2 = (n) => (n > 1 ? 's' : '');
  const heure = (at) => new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const refVente = (cid, id) => doc(db, 'caisses', cid, 'ventes', id);
  const peutVendre = (c) => canTreso() || !(c.sellers || []).length || c.sellers.includes(moi());
  const parNum = (a, b) => (a.num || 0) - (b.num || 0);
  const parId = (id) => (S.caisses || []).find((c) => c.id === id);
  const objetsDe = (c) => (Array.isArray(c.prods) ? S.prods.filter((x) => c.prods.includes(x.id)) : S.prods);
  const tot = (c) => (S.ventes[c.id] ? totaux(S.ventes[c.id]) : c.totals || totaux([]));
  const tiroir = (c) => arr((Number(c.fond) || 0) + tot(c).esp - preleve(c));
  const reseau = () => { if (navigator.onLine === false) { toast('📶 Il faut du réseau pour faire ça.'); return false; } return true; };

  // ----- Suivi en direct (arrêté dès qu'on quitte les caisses, pour rester dans l'offre gratuite) -----
  function arreter() { S.unsub.forEach((u) => u()); Object.assign(S, { cle: '', caisses: null, prods: [], ventes: {}, unsub: [], vus: {}, dessin: null, gens: null }); }
  const redessiner = (quoi) => { if (S.dessin) S.dessin(quoi); };
  const erreurLecture = (e) => { console.warn('caisse', e.code || e); toast('Lecture des caisses impossible : ' + (e.code || 'erreur')); };
  function suivreVentes(id) {
    if (S.vus[id]) return; S.vus[id] = true;
    S.unsub.push(onSnapshot(collection(db, 'caisses', id, 'ventes'), (s) => {
      S.ventes[id] = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
      redessiner('ventes');
    }, erreurLecture));
  }
  function suivre(evId) {
    const cle = evId ? 'e:' + evId : 'toutes';
    if (S.cle === cle) return; arreter(); S.cle = cle;
    const filtre = (nom) => (evId ? query(collection(db, nom), where('evId', '==', evId)) : collection(db, nom));
    S.unsub.push(onSnapshot(filtre('caisses'), (s) => {
      S.caisses = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort(parNum);
      // Les ventes de toutes les caisses ne sont lues que par la trésorerie et la présidence ; une caisse comptée a ses totaux figés.
      if (canTreso()) S.caisses.filter((c) => c.status !== 'counted').forEach((c) => suivreVentes(c.id));
      redessiner('caisses');
    }, erreurLecture));
    if (evId) S.unsub.push(onSnapshot(filtre('caisseProduits'), (s) => {
      S.prods = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.name).localeCompare(String(b.name), 'fr'));
      redessiner('caisses');
    }, erreurLecture));
  }
  window.addEventListener('hashchange', () => { if (!/^#caisses?(\/|$)/.test(location.hash)) { arreter(); if (ecran.plein) pleinEcran(false); } });

  // ----- Ventes gardées sur l'appareil tant que le serveur ne les a pas reçues (buvette sans réseau, appli fermée) -----
  const CLE_FILE = 'bergers-caisse-attente';
  const lireFile = () => { try { return JSON.parse(localStorage.getItem(CLE_FILE) || '[]'); } catch { return []; } };
  const ecrireFile = (l) => { try { localStorage.setItem(CLE_FILE, JSON.stringify(l)); } catch { /* plein */ } };
  const retirerFile = (id) => ecrireFile(lireFile().filter((x) => x.id !== id));
  const enCours = new Set();
  const enAttente = (cid) => lireFile().filter((x) => x.cid === cid && x.d.by === moi());
  async function envoyer(x) {
    if (enCours.has(x.id)) return; enCours.add(x.id);
    try { await setDoc(refVente(x.cid, x.id), x.d); retirerFile(x.id); }
    catch (e) {
      // Déjà reçue lors d'un essai précédent ? Alors tout va bien. Sinon elle reste gardée et signalée.
      const deja = await getDoc(refVente(x.cid, x.id)).then((s) => s.exists()).catch(() => false);
      if (deja) retirerFile(x.id);
      else { ecrireFile(lireFile().map((y) => (y.id === x.id ? { ...y, refus: e.code || 'erreur' } : y))); toast('⚠️ Vente non enregistrée : la caisse est peut-être fermée.'); }
    } finally { enCours.delete(x.id); redessiner('ventes'); }
  }
  const viderFile = () => { if (state.user) lireFile().filter((x) => x.d.by === moi()).forEach(envoyer); };
  window.addEventListener('online', viderFile);
  function enregistrerVente(cid, d) {
    const x = { cid, id: doc(collection(db, 'caisses', cid, 'ventes')).id, d: { ...d, by: moi(), byName: monNom(), at: maintenant() } };
    ecrireFile([...lireFile(), x]); envoyer(x);
  }
  function annulerVente(cid, id) { retirerFile(id); deleteDoc(refVente(cid, id)).then(() => toast('Vente annulée')).catch((e) => toast('Annulation impossible : ' + (e.code || e.message))); }

  // ----- Petits morceaux communs -----
  const pave = () => `<div class="ct-pad">${['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map((k) => `<button type="button" class="ct-key${k === '⌫' ? ' del' : ''}" data-k="${k}"${k === '⌫' ? ' aria-label="Effacer"' : ''}>${k}</button>`).join('')}</div>`;
  const brancherPave = (racine, lire, ecrire) => $$('.ct-key', racine).forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.k; let v = lire();
    if (k === '⌫') v = v.slice(0, -1);
    else if (k === ',') { if (!v.includes(',')) v = (v || '0') + ','; }
    else { if (/,\d\d$/.test(v) || v.replace(',', '').length >= 7) return; v = v === '0' ? k : v + k; }
    ecrire(v);
  }));
  // Formulaire en fenêtre : l'action renvoie un message d'erreur commençant par « ! », ou le texte de réussite.
  function formulaire(titre, html, bouton, action) {
    fenetre(titre, `<form id="ca-form" class="vue-col" novalidate>${html}<div class="ca-err" role="alert"></div><button class="btn" type="submit">${bouton}</button></form>`);
    const f = $('#ca-form'), err = $('.ca-err', f), b = $('button[type=submit]', f);
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault(); err.textContent = ''; if (!reseau()) return; b.disabled = true;
      try { const r = await action(new FormData(f)); if (r[0] === '!') err.textContent = r.slice(1); else { fermerFenetre(); toast(r); } }
      catch (e) { console.error(e); err.textContent = 'Erreur : ' + (e.code || e.message); }
      b.disabled = false;
    });
    return f;
  }
  async function chargerGens() { if (!S.gens) S.gens = (await loadMembres().catch(() => [])).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr')); return S.gens; }
  const choixObjets = (sel, nom) => (S.prods.length ? `<fieldset class="ca-choix"><legend>🛍️ Objets vendus dans cette caisse</legend>${S.prods.map((x) => `<label><input type="checkbox" name="${nom}" value="${esc(x.id)}"${!sel || sel.includes(x.id) ? ' checked' : ''}> ${esc((x.emoji ? x.emoji + ' ' : '') + x.name)} · ${eur(x.price)}</label>`).join('')}</fieldset>` : '');
  const choixGens = (sel, nom) => `<details class="ca-choix"><summary>👤 Qui peut encaisser <small>${(sel || []).length ? `(${sel.length})` : '(tout le monde)'}</small></summary><p class="muted">Cochez les personnes qui utiliseront cette caisse. Personne de coché = tous les membres. La trésorerie et la présidence y ont toujours accès.</p>${(S.gens || []).map((m) => `<label><input type="checkbox" name="${nom}" value="${esc(m.id)}"${(sel || []).includes(m.id) ? ' checked' : ''}> ${esc(m.nom)}</label>`).join('')}</details>`;

  // ----- Réglages : ouvrir, objets, nom et personnes -----
  async function formOuvrir(ev) {
    await chargerGens();
    const deja = (S.caisses || []).reduce((n, c) => Math.max(n, c.num || 0), 0);
    const bloc = (i) => `<div class="ca-fond"><b>Caisse ${deja + i + 1}</b>
      <label class="field">Nom ou emplacement<input name="n${i}" maxlength="40" placeholder="Ex. Buvette, Entrée, Crêpes"></label>
      <label class="field">Fond de caisse (€)<input name="f${i}" inputmode="decimal" placeholder="Ex. 150"></label>${choixObjets(null, 'p' + i)}${choixGens(null, 's' + i)}</div>`;
    const f = formulaire('➕ Ouvrir des caisses', `<label class="field">Nombre de caisses à ouvrir<input name="nb" type="number" min="1" max="10" value="1" inputmode="numeric"></label><div id="ca-fonds" class="vue-col">${bloc(0)}</div>
      <p class="muted">Le fond de caisse est l’argent mis dans la caisse au départ, pour rendre la monnaie.</p>`, '🟢 Ouvrir', async (fd) => {
      const n = combien(fd.get('nb'));
      for (let i = 0; i < n; i++) { const x = lireMontant(fd.get('f' + i)); if (x < 0 || x > 100000) return `!Fond de caisse invalide (caisse ${deja + i + 1}).`; }
      for (let i = 0; i < n; i++) await addDoc(collection(db, 'caisses'), {
        evId: ev.id, evTitre: String(ev.titre || 'Événement').slice(0, 200), evDebut: ev.debut ? toDate(ev.debut).toISOString() : '', num: deja + i + 1,
        name: String(fd.get('n' + i) || '').trim().slice(0, 40) || 'Caisse ' + (deja + i + 1), status: 'open', fond: arr(lireMontant(fd.get('f' + i))),
        ...(S.prods.length ? { prods: fd.getAll('p' + i) } : {}), sellers: fd.getAll('s' + i), prel: [], openedAt: maintenant(), openedBy: moi(), openedByName: monNom()
      });
      return n > 1 ? `🟢 ${n} caisses ouvertes` : '🟢 Caisse ouverte';
    });
    const combien = (v) => Math.max(1, Math.min(10, Math.floor(Number(v)) || 1));
    f.elements.nb.addEventListener('input', () => {
      const z = $('#ca-fonds'), n = combien(f.elements.nb.value);
      while (z.children.length > n) z.lastElementChild.remove();
      while (z.children.length < n) z.insertAdjacentHTML('beforeend', bloc(z.children.length));
    });
  }
  function formObjet(evId, x, c) {
    formulaire(x ? '✏️ Modifier l’objet' : c ? `➕ Ajouter un objet à ${c.name}` : '➕ Ajouter un objet à vendre', `
      <label class="field">Objet<input name="name" maxlength="60" value="${esc(x ? x.name : '')}" placeholder="Ex. Crêpe au sucre"></label>
      <label class="field">Prix (€)<input name="price" inputmode="decimal" value="${x ? enTexte(x.price) : ''}" placeholder="Ex. 2,50"></label>
      <label class="field">Emoji (facultatif)<input name="emoji" maxlength="8" value="${esc(x ? x.emoji || '' : '')}" placeholder="Ex. 🥞"></label>
      ${x ? `<div class="row wrap">${c ? '<button class="btn secondaire petit" type="button" id="ca-ob-retirer">➖ Retirer de cette caisse</button>' : ''}<button class="btn danger petit" type="button" id="ca-ob-suppr">🗑️ Supprimer${c ? ' partout' : ''}</button></div>` : ''}`,
    x ? 'Enregistrer' : 'Ajouter', async (fd) => {
      const name = String(fd.get('name') || '').trim(), price = arr(lireMontant(fd.get('price')));
      if (!name) return '!Indiquez l’objet.';
      if (!(price > 0) || price > 10000) return '!Indiquez un prix (ex. 2,50).';
      const d = { evId, name, price, emoji: String(fd.get('emoji') || '').trim() };
      if (x) { await updateDoc(doc(db, 'caisseProduits', x.id), d); return '✔ Objet modifié'; }
      const avant = c ? objetsDe(c).map((p) => p.id) : [];
      const ref = await addDoc(collection(db, 'caisseProduits'), { ...d, order: S.prods.length });
      // Ajouté depuis une caisse : l'objet n'est vendu que dans celle-ci.
      if (c) { await updateDoc(doc(db, 'caisses', c.id), { prods: [...avant, ref.id] }); return `✔ Ajouté à ${c.name}`; }
      return (S.caisses || []).some((y) => y.status === 'open' && Array.isArray(y.prods)) ? '✔ Ajouté. Cochez-le avec « ☑️ Choisir » dans les caisses déjà ouvertes.' : '✔ Objet ajouté';
    });
    const r = $('#ca-ob-retirer'), s = $('#ca-ob-suppr');
    if (r) r.addEventListener('click', () => reseau() && safe(async () => { await updateDoc(doc(db, 'caisses', c.id), { prods: objetsDe(c).map((p) => p.id).filter((i) => i !== x.id) }); fermerFenetre(); toast(`${x.name} retiré de ${c.name}`); }));
    if (s) s.addEventListener('click', () => reseau() && confirm(`Supprimer « ${x.name} » de toutes les caisses ?`) && safe(async () => { await deleteDoc(doc(db, 'caisseProduits', x.id)); fermerFenetre(); toast('🗑️ Objet supprimé'); }));
  }
  async function formReglages(c) {
    await chargerGens();
    formulaire('☑️ Nom, objets et personnes', `<label class="field">Nom ou emplacement<input name="name" maxlength="40" value="${esc(c.name)}"></label>${choixObjets(Array.isArray(c.prods) ? c.prods : null, 'p')}${choixGens(c.sellers, 's')}`, 'Enregistrer', async (fd) => {
      const name = String(fd.get('name') || '').trim(); if (!name) return '!Indiquez un nom.';
      await updateDoc(doc(db, 'caisses', c.id), { name, ...(S.prods.length ? { prods: fd.getAll('p') } : {}), ...(S.gens.length ? { sellers: fd.getAll('s') } : {}) });
      return '✔ Caisse modifiée';
    });
  }

  // ----- Prélèvement et rendu de consigne : montant au pavé -----
  function fenetreMontant(titre, c, { libelle, bouton, extra = '', action }) {
    const max = tiroir(c); let v = '';
    fenetre(titre, `<div class="vue-col ca-montant"><p class="ca-q">Espèces dans la caisse : <b>${eur(max)}</b></p><span class="ct-lab">${libelle}</span><div class="ct-disp on">0 €</div>${extra}${pave()}<div class="ca-err" role="alert"></div><button class="btn ct-pay" type="button">${bouton(0)}</button></div>`);
    const z = $('.ca-montant'), err = $('.ca-err', z), ok = $('.ct-pay', z);
    const poser = (x) => { v = x; $('.ct-disp', z).textContent = (v || '0') + ' €'; ok.textContent = bouton(lireMontant(v)); err.textContent = ''; };
    brancherPave(z, () => v, poser);
    ok.addEventListener('click', async () => {
      const a = arr(lireMontant(v));
      if (!(a > 0)) { err.textContent = 'Tapez le montant.'; return; }
      if (a > tiroir(parId(c.id) || c)) { err.textContent = `Il n’y a que ${eur(tiroir(parId(c.id) || c))} d’espèces dans la caisse.`; return; }
      ok.disabled = true;
      try { if ((await action(a, z)) !== false) fermerFenetre(); } catch (e) { err.textContent = 'Erreur : ' + (e.code || e.message); }
      ok.disabled = false;
    });
    return { z, poser };
  }
  function formPrelevement(c) {
    const liste = Array.isArray(c.prel) ? c.prel : [];
    const { z } = fenetreMontant(`💰 Prélèvement · ${c.name}`, c, {
      libelle: 'Montant prélevé', bouton: () => '✔ Enregistrer le prélèvement', extra: '<label class="field">Note (facultatif)<input name="note" maxlength="60" placeholder="Ex. mis au coffre"></label>',
      action: async (a, zone) => {
        if (!reseau()) return false;
        await updateDoc(doc(db, 'caisses', c.id), { prel: [...((parId(c.id) || c).prel || []), { amount: a, at: maintenant(), by: moi(), byName: monNom(), note: $('[name=note]', zone).value.trim() }] });
        toast(`💰 Prélèvement de ${eur(a)} enregistré`);
      }
    });
    if (liste.length) {
      z.insertAdjacentHTML('beforeend', `<div class="trliste"><b>Déjà prélevé : ${eur(preleve(c))}</b>${liste.map((x, i) => `<div class="ca-ligne"><span class="grow"><b>${eur(x.amount)}</b><small>${heure(x.at)} · ${esc(x.byName || '')}${x.note ? ' · ' + esc(x.note) : ''}</small></span><button class="btn petit secondaire" type="button" data-i="${i}">Annuler</button></div>`).join('')}</div>`);
      $$('[data-i]', z).forEach((b) => b.addEventListener('click', () => reseau() && confirm('Annuler ce prélèvement ?') && safe(async () => {
        const x = liste[Number(b.dataset.i)], cur = (parId(c.id) || c).prel || [];
        await updateDoc(doc(db, 'caisses', c.id), { prel: cur.filter((y) => !(y.at === x.at && y.by === x.by && y.amount === x.amount)) }); fermerFenetre(); toast('Prélèvement annulé');
      })));
    }
  }
  function formConsigne(c) {
    // Un objet « Consigne… » dans la caisse donne le prix d'une consigne : 1, 2, 3… en un toucher.
    const o = objetsDe(c).find((x) => /consigne/i.test(x.name)), prix = o ? o.price : 0;
    const { z, poser } = fenetreMontant(`♻️ Rendu consigne · ${c.name}`, c, {
      libelle: 'Montant rendu au client', bouton: (a) => `✔ Rendre ${eur(a)} en espèces`,
      extra: prix ? `<div class="ca-rapide">${[1, 2, 3, 4, 5, 6].map((k) => `<button type="button" data-n="${k}">${k} × ${eur(prix)}</button>`).join('')}</div>` : '',
      action: (a) => {
        const q = prix ? arr(a / prix) : 0;
        enregistrerVente(c.id, { amount: -a, mode: 'esp', kind: 'consigne', items: [q && Number.isInteger(q) ? { n: o.name, p: -prix, q } : { n: 'Rendu consigne', p: -a, q: 1 }] });
        toast(`♻️ Consigne rendue : ${eur(a)}`);
      }
    });
    $$('[data-n]', z).forEach((b) => b.addEventListener('click', () => poser(enTexte(Number(b.dataset.n) * prix))));
  }

  // ----- Page d'un événement : ses caisses et les objets à vendre -----
  async function screenCaisses(param) {
    if (!param) return screenToutes();
    const evId = decodeURIComponent(param), ev = await trouverProjet(evId);
    if (!ev) { layout('Caisses', '<p>Cet événement n’existe plus.</p><a class="btn" href="#evenements">← Événements</a>', { back: true }); return; }
    layout('Caisses', '<div id="ca-zone" class="vue-col"><div class="vide">⏳ Chargement…</div></div>', { back: true });
    suivre(evId);
    const dessiner = () => {
      const z = $('#ca-zone'); if (!z || !S.caisses) return;
      const l = S.caisses, ouvertes = l.filter((c) => c.status === 'open' && peutVendre(c)), fermees = canTreso() ? l.filter((c) => c.status !== 'open') : [];
      z.innerHTML = `<a class="retour-lien" href="#projet/${encodeURIComponent(evId)}">← ${esc(ev.titre)}</a>
        ${pageHead('Événement · Caisses', '🧾', 'Caisses', 'Touchez une caisse ouverte pour encaisser : l’appli calcule la monnaie à rendre.', canTreso() ? `<div class="ca-somme"><span>Encaissé <b>${eur(l.reduce((n, c) => n + tot(c).total, 0))}</b></span></div><div class="row wrap"><button class="btn" id="ca-ouvrir">➕ Ouvrir des caisses</button>${l.length ? '<button class="btn secondaire" id="ca-pdf">📄 Résumé PDF</button>' : ''}</div>` : '')}
        <section class="bloc"><h3 class="bloc-titre">🟢 Caisses ouvertes</h3>${ouvertes.length ? `<div class="ca-tuiles">${ouvertes.map((c) => { const t = tot(c);
          return `<a class="ca-tuile" href="#caisse/${esc(c.id)}"><span class="ico c-vert" aria-hidden="true">🧾</span><span class="grow"><strong>${esc(c.name)}</strong>${canTreso() ? `<small>${t.nb} vente${s2(t.nb)} · ${eur(t.total)}</small>` : '<small>Encaisser et rendre la monnaie</small>'}${objetsDe(c).length ? `<small>${esc(objetsDe(c).map((x) => x.name).join(', '))}</small>` : ''}</span><span class="fleche">→</span></a>`; }).join('')}</div>`
          : `<div class="vide">${canTreso() ? 'Aucune caisse ouverte. Touchez « ➕ Ouvrir des caisses ».' : 'Aucune caisse ouverte pour vous. La trésorerie ou la présidence les ouvre.'}</div>`}</section>
        ${canTreso() ? `<section class="bloc"><div class="row between wrap"><h3 class="bloc-titre">🛍️ Objets à vendre</h3><button class="btn petit" id="ca-objet">➕ Ajouter un objet</button></div>${S.prods.length ? `<div class="ca-objets">${S.prods.map((x) => `<button type="button" data-ob="${esc(x.id)}"><b>${esc((x.emoji ? x.emoji + ' ' : '') + x.name)}</b><span>${eur(x.price)}</span></button>`).join('')}</div>` : '<div class="vide">Ajoutez ce qui sera vendu (crêpes, boissons, tickets…) avec les prix : ce seront les boutons des caisses.</div>'}</section>` : ''}
        ${fermees.length ? `<section class="bloc"><h3 class="bloc-titre">🔒 Caisses fermées</h3><div class="trliste">${fermees.map(ligneSuivi).join('')}</div></section>` : ''}`;
      const clic = (s, f) => { const b = $(s, z); if (b) b.addEventListener('click', f); };
      clic('#ca-ouvrir', () => safe(() => formOuvrir({ ...ev, id: evId }))); clic('#ca-pdf', () => safe(() => resumePdf(l))); clic('#ca-objet', () => formObjet(evId));
      $$('[data-ob]', z).forEach((b) => b.addEventListener('click', () => formObjet(evId, S.prods.find((x) => x.id === b.dataset.ob))));
      brancherSuivi(z);
    };
    S.dessin = dessiner; dessiner();
  }

  // ----- Écran de caisse : objets, panier, pavé, paiement sur une seule page -----
  const ecran = { cid: '', plein: false, veille: null, modif: false };
  const vider = () => Object.assign(ecran, { panier: {}, libre: '', donne: '', mode: 'esp', focus: '' });
  async function garderAllume(oui) {
    try {
      if (!oui) { if (ecran.veille) await ecran.veille.release(); ecran.veille = null; return; }
      if ('wakeLock' in navigator && !ecran.veille) { ecran.veille = await navigator.wakeLock.request('screen'); ecran.veille.addEventListener('release', () => { ecran.veille = null; }); }
    } catch { /* pas possible sur cet appareil */ }
  }
  function pleinEcran(oui) {
    ecran.plein = oui; document.documentElement.classList.toggle('ca-plein', oui);
    const r = document.documentElement, fs = document.fullscreenElement || document.webkitFullscreenElement;
    try {
      const p = oui && !fs ? (r.requestFullscreen || r.webkitRequestFullscreen || (() => {})).call(r) : !oui && fs ? (document.exitFullscreen || document.webkitExitFullscreen).call(document) : null;
      if (p && p.catch) p.catch(() => {});
    } catch { /* le menu est masqué quand même */ }
    garderAllume(oui); redessiner('caisses');
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ecran.plein) garderAllume(true); });

  async function screenCaisse(cid) {
    let c0 = parId(cid);
    if (!c0) { const s = await getDoc(doc(db, 'caisses', cid || '-')); c0 = s.exists() ? { id: cid, ...s.data() } : null; }
    if (!c0) { layout('Caisse', '<div class="vide">Cette caisse n’existe plus.</div><a class="btn" href="#evenements">← Événements</a>', { back: true }); return; }
    if (!peutVendre(c0)) { layout('Caisse', '<div class="vide">🔒 Cette caisse est réservée aux personnes choisies par la trésorerie ou la présidence.</div>', { back: true }); return; }
    layout(c0.name, '<div id="ca-haut"></div><div id="ca-ecran"></div><div id="ca-ventes"></div>', { back: true });
    if (ecran.cid !== cid) { ecran.cid = cid; ecran.modif = false; vider(); }
    suivre(c0.evId); suivreVentes(cid);
    S.dessin = (quoi) => {
      if (!$('#ca-ecran') || !S.caisses) return;
      const c = parId(cid);
      if (!c || !peutVendre(c)) { $('#ca-haut').innerHTML = ''; $('#ca-ventes').innerHTML = ''; $('#ca-ecran').innerHTML = `<div class="vide">🔒 ${c ? 'Cette caisse n’est plus ouverte pour vous.' : 'Cette caisse n’existe plus.'}</div>`; return; }
      // Une vente faite ailleurs ne redessine pas les boutons : aucun toucher n'est perdu.
      haut(c); listeVentes(c); if (quoi !== 'ventes') vente(c);
    };
    S.dessin('caisses');
  }
  function haut(c) {
    const t = tot(c), z = $('#ca-haut'), att = enAttente(c.id), refus = att.filter((x) => x.refus);
    z.innerHTML = `<div class="ca-barre"><a class="retour-lien" href="#caisses/${encodeURIComponent(c.evId)}">← Caisses</a><b class="grow">🧾 ${esc(c.name)}</b>${c.status === 'open' ? `<button type="button" id="ca-cons">♻️ Rendu consigne</button>${canTreso() ? '<button type="button" id="ca-prel">💰 Prélèvement</button>' : ''}<button type="button" id="ca-fs">${ecran.plein ? '✕ Quitter le plein écran' : '⛶ Plein écran'}</button>` : ''}</div>
      <div class="ca-somme"><span>Ventes <b>${t.nb}</b></span><span>Encaissé <b>${eur(t.total)}</b></span><span>Espèces dans la caisse <b>${eur(tiroir(c))}</b></span>${t.cons ? `<span>Consignes rendues <b>${eur(t.cons)}</b></span>` : ''}${preleve(c) ? `<span>Prélevé <b>${eur(preleve(c))}</b></span>` : ''}</div>
      ${refus.length ? `<div class="alerte">⚠️ ${refus.length} vente${s2(refus.length)} (${eur(refus.reduce((n, x) => n + x.d.amount, 0))}) pas enregistrée${s2(refus.length)}, gardée${s2(refus.length)} sur cet appareil. Si la caisse est fermée, demandez à la trésorerie de la rouvrir. <button class="btn petit" type="button" id="ca-retry">↻ Réessayer</button></div>` : att.length && navigator.onLine === false ? `<div class="ca-attente">📶 Pas de réseau : ${att.length} vente${s2(att.length)} gardée${s2(att.length)} sur cet appareil, envoyée${s2(att.length)} dès que ça revient.</div>` : ''}`;
    const clic = (s, f) => { const b = $(s, z); if (b) b.addEventListener('click', f); };
    clic('#ca-cons', () => formConsigne(parId(c.id))); clic('#ca-prel', () => formPrelevement(parId(c.id))); clic('#ca-fs', () => pleinEcran(!ecran.plein)); clic('#ca-retry', viderFile);
  }
  function vente(c) {
    const z = $('#ca-ecran');
    if (c.status !== 'open') { z.innerHTML = '<div class="vide">🔒 Cette caisse est fermée.</div>'; return; }
    const E = ecran, objets = objetsDe(c), modif = canTreso() && E.modif;
    const lignes = objets.filter((x) => E.panier[x.id] > 0), totPanier = arr(lignes.reduce((n, x) => n + x.price * E.panier[x.id], 0));
    const libre = () => arr(lireMontant(E.libre)), total = () => arr(totPanier + libre());
    // Le pavé écrit dans « Montant libre » ou « Le client donne » : on touche la case pour choisir.
    const focus = () => E.focus || (E.mode === 'esp' && total() > 0 && !E.libre ? 'donne' : 'libre');
    z.innerHTML = `<section class="bloc ct"><div class="ct-left">
        ${objets.length ? `<div class="ct-prods">${objets.map((x) => `<button type="button" class="ct-prod${modif ? ' edit' : E.panier[x.id] ? ' on' : ''}" data-ob="${esc(x.id)}">${modif ? '<i class="ca-nb">✏️</i>' : E.panier[x.id] ? `<i class="ca-nb">${E.panier[x.id]}</i>` : ''}<span class="ct-emo" aria-hidden="true">${esc(x.emoji || '🛍️')}</span><b>${esc(x.name)}</b><span class="ct-pr">${eur(x.price)}</span></button>`).join('')}</div>` : '<div class="vide">Aucun objet dans cette caisse : tapez le montant sur le pavé.</div>'}
        ${canTreso() ? `<div class="ca-outils">${modif ? '<span>Touchez un objet pour le modifier ou le retirer.</span>' : ''}<button class="btn petit${modif ? '' : ' secondaire'}" type="button" id="ca-modif">${modif ? '✔ Terminer' : '✏️ Modifier'}</button><button class="btn petit secondaire" type="button" id="ca-ajout">➕ Ajouter</button><button class="btn petit secondaire" type="button" id="ca-choisir">☑️ Choisir</button></div>` : ''}</div>
      <div class="ct-mid"><div class="row between"><h3>🧺 Panier</h3>${lignes.length || E.libre ? '<button class="btn petit secondaire" type="button" id="ca-vider">Tout effacer</button>' : ''}</div>
        ${lignes.length ? `<div class="ct-panier">${lignes.map((x) => `<div><span>${E.panier[x.id]} × ${esc(x.name)}</span><b>${eur(x.price * E.panier[x.id])}</b><button type="button" data-moins="${esc(x.id)}" aria-label="Retirer un ${esc(x.name)}">−</button></div>`).join('')}</div>` : `<p class="muted">${objets.length ? 'Touchez les objets pour les ajouter.' : 'Tapez le montant sur le pavé.'}</p>`}
        <span class="ct-lab">${objets.length ? 'Montant libre' : 'Montant à payer'}</span><button type="button" class="ct-disp" id="ct-libre"></button>${pave()}</div>
      <div class="ct-right"><div class="ct-totrow"><span>À payer</span><b class="ct-total"></b></div>
        <div class="ct-modes">${[['esp', '💶', 'Espèces'], ['cb', '💳', 'Carte'], ['chq', '🧾', 'Chèque']].map(([k, i, l]) => `<button type="button" class="ct-mode${E.mode === k ? ' on' : ''}" data-mode="${k}" aria-pressed="${E.mode === k}"><span aria-hidden="true">${i}</span>${l}</button>`).join('')}</div>
        ${E.mode === 'esp' ? `<span class="ct-lab">Le client donne</span><button type="button" class="ct-disp" id="ct-donne"></button><div class="ca-rapide">${[['Compte juste', ''], ['5 €', 5], ['10 €', 10], ['20 €', 20], ['50 €', 50]].map(([l, v]) => `<button type="button" data-donne="${v}">${l}</button>`).join('')}</div>` : ''}
        <div class="ca-res" role="status"></div><div class="ca-monnaie"></div><button class="btn ct-pay" type="button" id="ct-payer"></button></div></section>
      ${canTreso() ? '<div class="row wrap"><button class="btn danger petit" type="button" id="ca-fermer">🔒 Fermer la caisse</button></div>' : ''}`;
    const dL = $('#ct-libre', z), dD = $('#ct-donne', z), ok = $('#ct-payer', z), res = $('.ca-res', z), det = $('.ca-monnaie', z);
    const maj = () => {
      const a = total(), g = arr(lireMontant(E.donne)), f = focus();
      dL.textContent = (E.libre || '0') + ' €'; dL.classList.toggle('on', f === 'libre');
      if (dD) { dD.textContent = E.donne ? E.donne + ' €' : '—'; dD.classList.toggle('on', f === 'donne'); }
      $('.ct-total', z).textContent = eur(a); ok.disabled = !(a > 0); ok.textContent = a > 0 ? `✔ Encaisser ${eur(a)}` : 'Ajoutez un objet ou un montant';
      det.innerHTML = ''; let cls = '', txt = '';
      if (a > 0 && E.mode !== 'esp') txt = E.mode === 'cb' ? 'Passez la carte sur le lecteur, puis encaissez.' : 'Vérifiez le chèque, puis encaissez.';
      else if (a > 0 && !E.donne) txt = 'Somme donnée ?';
      else if (a > 0) {
        const r = arr(g - a);
        if (r < 0) { cls = 'mauvais'; txt = `Il manque ${eur(-r)}`; ok.disabled = true; }
        else { cls = 'bon'; txt = r ? `À rendre : ${eur(r)}` : 'Compte juste 👍'; det.innerHTML = monnaie(r).map(([d, n]) => `<span class="${d >= 5 ? 'billet' : ''}">${n} × ${libBillet(d)}</span>`).join(''); }
      }
      res.className = 'ca-res ' + cls; res.textContent = txt;
    };
    const refaire = () => vente(parId(c.id) || c);
    const clic = (s, f) => $$(s, z).forEach((b) => b.addEventListener('click', () => f(b)));
    clic('[data-ob]', (b) => { const x = objets.find((o) => o.id === b.dataset.ob); if (modif) formObjet(c.evId, x, parId(c.id)); else { E.panier[x.id] = Math.min(999, (E.panier[x.id] || 0) + 1); refaire(); } });
    clic('[data-moins]', (b) => { const k = b.dataset.moins; if (--E.panier[k] < 1) delete E.panier[k]; refaire(); });
    clic('[data-mode]', (b) => { E.mode = b.dataset.mode; E.focus = ''; refaire(); });
    clic('[data-donne]', (b) => { E.donne = enTexte(b.dataset.donne || total()); E.focus = 'donne'; maj(); });
    clic('#ct-libre', () => { E.focus = 'libre'; maj(); }); clic('#ct-donne', () => { E.focus = 'donne'; maj(); });
    clic('#ca-vider', () => { vider(); refaire(); });
    clic('#ca-modif', () => { E.modif = !E.modif; refaire(); }); clic('#ca-ajout', () => formObjet(c.evId, null, parId(c.id))); clic('#ca-choisir', () => safe(() => formReglages(parId(c.id))));
    brancherPave(z, () => (focus() === 'donne' ? E.donne : E.libre), (v) => { if (focus() === 'donne') E.donne = v; else { E.libre = v; E.focus = 'libre'; } maj(); });
    clic('#ct-payer', () => {
      const a = total(), g = arr(lireMontant(E.donne)), esp = E.mode === 'esp' && E.donne;
      if (!(a > 0) || (esp && g < a)) return;
      const d = { amount: a, mode: E.mode }, items = lignes.map((x) => ({ n: x.name, p: x.price, q: E.panier[x.id] }));
      if (libre() > 0) items.push({ n: 'Montant libre', p: libre(), q: 1 });
      d.items = items; if (esp) Object.assign(d, { given: g, change: arr(g - a) });
      enregistrerVente(c.id, d); toast(`✔ Encaissé : ${eur(a)} · ${MODES[E.mode].slice(3)}${esp && g > a ? ` · rendre ${eur(g - a)}` : ''}`);
      vider(); refaire();
    });
    clic('#ca-fermer', () => {
      if (!reseau()) return;
      if (enAttente(c.id).length) { toast('⏳ Des ventes de cet appareil ne sont pas encore envoyées. Attendez un instant.'); return; }
      if (!S.ventes[c.id]) { toast('⏳ Chargement des ventes…'); return; }
      if (!confirm(`Fermer « ${c.name} » ? On ne pourra plus encaisser dessus. Vérifiez que les autres appareils ont du réseau.`)) return;
      safe(async () => {
        await updateDoc(doc(db, 'caisses', c.id), { status: 'closed', closedAt: maintenant(), closedBy: moi(), closedByName: monNom(), totals: tot(c) });
        if (ecran.plein) pleinEcran(false);
        toast(`🔒 ${c.name} est fermée : il reste à la compter`); location.hash = '#caisses/' + encodeURIComponent(c.evId);
      });
    });
    maj();
  }
  function listeVentes(c) {
    const l = S.ventes[c.id] || [], z = $('#ca-ventes');
    z.innerHTML = `<section class="bloc"><h3 class="bloc-titre">🕒 Dernières ventes <span class="chip-nom">${l.length}</span></h3><div class="trliste">${l.slice(0, 40).map((v) => `<div class="ca-ligne"><span class="grow"><b>${eur(v.amount)} · ${v.kind === 'consigne' ? '♻️ Rendu consigne' : MODES[v.mode] || ''}</b>${(v.items || []).length ? `<small>${esc(v.items.map((i) => `${i.q} × ${i.n}`).join(', '))}</small>` : ''}<small>${heure(v.at)} · ${esc(v.byName || '')}${v.change ? ` · rendu ${eur(v.change)}` : ''}</small></span>${c.status === 'open' && (v.by === moi() || canTreso()) ? `<button class="btn petit secondaire" type="button" data-annuler="${esc(v.id)}">Annuler</button>` : ''}</div>`).join('') || '<div class="vide">Pas encore de vente.</div>'}</div></section>`;
    $$('[data-annuler]', z).forEach((b) => b.addEventListener('click', () => { const v = l.find((x) => x.id === b.dataset.annuler); if (confirm(`Annuler cette vente de ${eur(v.amount)} ?`)) annulerVente(c.id, v.id); }));
  }

  // ----- Trésorerie › Caisses : suivi en direct et comptage -----
  function ligneSuivi(c) {
    const t = tot(c), compte = c.status === 'counted', ecart = compte ? arr((c.cashCounted || 0) - tiroir(c)) : 0;
    const recette = compte ? arr((c.cashCounted || 0) - (c.fond || 0) + preleve(c) + (c.chqCounted || 0) + (c.cbCounted || 0)) : 0;
    return `<div class="ca-ligne ca-suivi"><span class="grow"><span class="ca-etat ${esc(c.status)}">${c.status === 'open' ? '🟢 en direct' : compte ? '✅ comptée' : '🔒 à compter'}</span><b>${esc(c.name)} · ${eur(t.total)}</b>
      <small>${t.nb} vente${s2(t.nb)} · fond ${eur(c.fond)} · espèces ${eur(t.esp)} · carte ${eur(t.cb)} · chèques ${eur(t.chq)}${t.cons ? ` · consignes rendues ${eur(t.cons)}` : ''}${preleve(c) ? ` · prélevé ${eur(preleve(c))}` : ''}</small>
      <small><b>${compte ? `Espèces comptées ${eur(c.cashCounted)} · ${ecart ? `écart ${ecart > 0 ? '+' : ''}${eur(ecart)}` : 'pas d’écart 👍'} · recette ${eur(recette)}` : `Espèces attendues dans la caisse : ${eur(tiroir(c))}`}</b></small></span>
      <span class="row wrap">${c.status === 'open' ? `<a class="btn petit" href="#caisse/${esc(c.id)}">Ouvrir</a><button class="btn petit secondaire" type="button" data-ca="prel" data-id="${esc(c.id)}">💰 Prélever</button>` : `<button class="btn petit${compte ? ' secondaire' : ''}" type="button" data-ca="compter" data-id="${esc(c.id)}">${compte ? 'Recompter' : '🧮 Compter'}</button>${compte ? '' : `<button class="btn petit secondaire" type="button" data-ca="rouvrir" data-id="${esc(c.id)}">↩️ Rouvrir</button>`}`}<button class="btn petit danger" type="button" data-ca="suppr" data-id="${esc(c.id)}">🗑️ Supprimer</button></span></div>`;
  }
  const brancherSuivi = (z) => $$('[data-ca]', z).forEach((b) => b.addEventListener('click', () => {
    const c = parId(b.dataset.id); if (!c) return;
    if (c.status !== 'counted' && !S.ventes[c.id]) { toast('⏳ Chargement des ventes…'); return; }
    ({ prel: () => formPrelevement(c), compter: () => formCompter(c), suppr: () => supprimer([c]),
      rouvrir: () => reseau() && confirm(`Rouvrir « ${c.name} » ?`) && safe(async () => { await updateDoc(doc(db, 'caisses', c.id), { status: 'open' }); toast(`🟢 ${c.name} est rouverte`); }) })[b.dataset.ca]();
  }));
  function supprimer(l) {
    if (!reseau()) return;
    const nb = l.reduce((n, c) => n + tot(c).nb, 0);
    if (!confirm(`Supprimer définitivement ${l.length > 1 ? `les ${l.length} caisses` : `« ${l[0].name} »`} et ${nb} vente${s2(nb)} ?`)) return;
    safe(async () => {
      for (const c of l) {
        const s = await getDocs(collection(db, 'caisses', c.id, 'ventes'));
        await Promise.all(s.docs.map((d) => deleteDoc(refVente(c.id, d.id))));
        await deleteDoc(doc(db, 'caisses', c.id));
      }
      toast('🗑️ Supprimé');
    });
  }
  function screenToutes() {
    if (!canTreso()) { location.hash = '#accueil'; return; }
    layout('Caisses', '<div id="ca-zone" class="vue-col"><div class="vide">⏳ Chargement…</div></div>', { back: true });
    suivre('');
    const dessiner = () => {
      const z = $('#ca-zone'); if (!z || !S.caisses) return;
      const evts = [...new Set(S.caisses.map((c) => c.evId))].map((id) => S.caisses.filter((c) => c.evId === id)).sort((a, b) => String(b[0].evDebut || '').localeCompare(String(a[0].evDebut || '')));
      z.innerHTML = `<nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › <a href="#bureau/p-tresorerie">💶 Trésorerie</a> › Caisses</nav>
        ${pageHead('Trésorerie', '🧾', 'Caisses des événements', 'Le suivi en direct des caisses ouvertes, et le comptage de celles qui sont fermées. Elles s’ouvrent depuis la page d’un événement.')}
        ${evts.map((l, i) => `<section class="bloc"><div class="row between wrap"><h3 class="bloc-titre">🎪 ${esc(l[0].evTitre)}</h3><b>${eur(l.reduce((n, c) => n + tot(c).total, 0))}</b></div><div class="row wrap"><button class="btn petit secondaire" type="button" data-pdf="${i}">📄 Résumé PDF</button><button class="btn petit danger" type="button" data-tout="${i}">🗑️ Tout supprimer</button></div><div class="trliste">${l.map(ligneSuivi).join('')}</div></section>`).join('') || '<div class="vide">Aucune caisse pour l’instant. Ouvrez la page d’un événement, puis « 🧾 Caisses ».<br><br><a class="btn" href="#evenements">🎉 Voir les événements</a></div>'}`;
      brancherSuivi(z);
      $$('[data-pdf]', z).forEach((b) => b.addEventListener('click', () => safe(() => resumePdf(evts[b.dataset.pdf]))));
      $$('[data-tout]', z).forEach((b) => b.addEventListener('click', () => supprimer(evts[b.dataset.tout])));
    };
    S.dessin = dessiner; dessiner();
  }
  function formCompter(c) {
    // Le comptage en cours reste sur l'appareil tant qu'il n'est pas enregistré.
    const cle = 'bergers-comptage-' + c.id; let br = null; try { br = JSON.parse(localStorage.getItem(cle) || 'null'); } catch { /* rien */ }
    const t = tot(c), attendu = tiroir(c), nb = (br && br.d) || c.count || {};
    const val = (k, compte, prevu) => esc(br && br[k] != null ? br[k] : compte != null ? enTexte(compte) : prevu ? enTexte(prevu) : '');
    const f = formulaire(`🧮 Compter ${c.name}`, `<p class="muted">Fond de caisse ${eur(c.fond)} · ${t.nb} vente${s2(t.nb)} · espèces attendues <b>${eur(attendu)}</b></p>
      <div class="ca-compte">${BILLETS.map((d) => `<label class="${d >= 5 ? 'billet' : ''}"><span>${libBillet(d)}</span><input type="number" min="0" inputmode="numeric" data-b="${d}" value="${esc(nb[d] || '')}" placeholder="0"><small></small></label>`).join('')}</div><div class="ca-res"></div>
      <label class="field">Total des chèques (€)<input name="chq" inputmode="decimal" value="${val('chq', c.chqCounted, t.chq)}"></label>
      <label class="field">Total carte bancaire, ticket du terminal (€)<input name="cb" inputmode="decimal" value="${val('cb', c.cbCounted, t.cb)}"></label>`, '✔ Enregistrer le comptage', async (fd) => {
      const { count, somme } = calc();
      await updateDoc(doc(db, 'caisses', c.id), { status: 'counted', count, cashCounted: somme, chqCounted: arr(lireMontant(fd.get('chq'))), cbCounted: arr(lireMontant(fd.get('cb'))), totals: t, countedAt: maintenant(), countedBy: moi(), countedByName: monNom() });
      localStorage.removeItem(cle); return '✅ Comptage enregistré';
    });
    const calc = () => {
      const count = {}; let somme = 0;
      $$('[data-b]', f).forEach((i) => { const n = Math.max(0, Math.floor(Number(i.value) || 0)), v = arr(n * Number(i.dataset.b)); if (n) count[i.dataset.b] = n; somme = arr(somme + v); i.nextElementSibling.textContent = n ? eur(v) : ''; });
      const e = arr(somme - attendu), r = $('.ca-res', f);
      r.className = 'ca-res ' + (e ? 'mauvais' : 'bon'); r.textContent = `Espèces comptées : ${eur(somme)}${e ? ` · écart ${e > 0 ? '+' : ''}${eur(e)}` : ' · pas d’écart 👍'}`;
      return { count, somme };
    };
    f.addEventListener('input', () => { const { count } = calc(); try { localStorage.setItem(cle, JSON.stringify({ d: count, chq: f.elements.chq.value, cb: f.elements.cb.value })); } catch { /* plein */ } });
    calc();
  }

  // ----- Résumé détaillé en PDF (texte, tableaux) -----
  async function resumePdf(liste) {
    toast('⏳ Création du PDF…');
    const ventes = {};
    const [{ jsPDF }] = await Promise.all([import('jspdf'), ...liste.map(async (c) => {
      ventes[c.id] = (S.ventes[c.id] || (await getDocs(collection(db, 'caisses', c.id, 'ventes'))).docs.map((d) => d.data())).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
    })]);
    // Polices standard du PDF : ni emoji ni espaces fines.
    const T = (s) => String(s ?? '').replace(/[\u202f\u00a0]/g, ' ').replace(/’/g, "'").replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();
    const E = (n) => T(eur(n)), dt = (s) => (s ? new Date(s).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true }), M = 14, L = 182, BAS = 284; let y = M;
    const place = (h) => { if (y + h > BAS) { pdf.addPage(); y = M; } };
    const titre = (s, taille) => { place(taille + 6); y += 3; pdf.setFont('helvetica', 'bold'); pdf.setFontSize(taille); pdf.setTextColor(22, 74, 114); pdf.text(T(s), M, y + 5); y += taille / 2 + 2; pdf.setTextColor(28, 34, 51); };
    const table = (cols, tete, rangs, gras) => {
      const trace = (cel, t, g) => {
        pdf.setFont('helvetica', t || g ? 'bold' : 'normal'); pdf.setFontSize(8.8);
        const x0 = cel.map((s, i) => pdf.splitTextToSize(T(s), cols[i] - 3.2)), h = Math.max(...x0.map((l) => l.length)) * 3.9 + 3.2;
        if (y + h > BAS) { pdf.addPage(); y = M; if (tete && !t) { trace(tete, true); pdf.setFont('helvetica', g ? 'bold' : 'normal'); } }
        if (t) { pdf.setFillColor(230, 242, 250); pdf.rect(M, y, cols.reduce((a, b) => a + b, 0), h, 'F'); }
        pdf.setDrawColor(214, 226, 236); pdf.setLineWidth(0.2); let x = M;
        x0.forEach((l, i) => { pdf.rect(x, y, cols[i], h); pdf.text(l, x + 1.6, y + 4.5); x += cols[i]; }); y += h;
      };
      if (tete) trace(tete, true); rangs.forEach((r) => trace(r, false, gras && gras(r))); y += 2;
    };
    const objets = (v, t) => {
      const m = {}; v.forEach((x) => (x.items || []).forEach((i) => { const k = i.n + '|' + i.p; m[k] = m[k] || { n: i.n, p: i.p, q: 0 }; m[k].q += i.q; }));
      const r = Object.values(m).sort((a, b) => b.q * b.p - a.q * a.p); if (!r.length) return;
      titre(t, 11); table([92, 30, 30, 30], ['Objet', 'Prix', 'Quantité', 'Total'], r.map((i) => [i.n, E(i.p), String(i.q), E(i.q * i.p)]));
    };
    const estTotal = (r) => r[0] === 'Total encaissé', detail = (t) => [['Ventes', String(t.nb)], ['Espèces', E(t.esp)], ['Carte', E(t.cb)], ['Chèques', E(t.chq)], ...(t.cons ? [['Consignes rendues (espèces)', '- ' + E(t.cons)]] : []), ['Total encaissé', E(t.total)]];
    const nomEv = liste[0].evTitre || 'Événement', T0 = {}; liste.forEach((c) => { T0[c.id] = totaux(ventes[c.id]); });
    const glob = totaux(Object.values(ventes).flat());
    titre('Caisses - ' + nomEv, 17);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.text(T(`Résumé du ${new Date().toLocaleString('fr-FR')}${liste[0].evDebut ? ' - événement du ' + new Date(liste[0].evDebut).toLocaleDateString('fr-FR') : ''}`), M, y + 3); y += 7;
    table([92, 90], null, [['Caisses', String(liste.length)], ['Fonds de caisse', E(liste.reduce((n, c) => n + (c.fond || 0), 0))], ['Prélèvements', E(liste.reduce((n, c) => n + preleve(c), 0))], ...detail(glob)], estTotal);
    objets(Object.values(ventes).flat(), 'Objets vendus (toutes caisses)');
    liste.forEach((c) => {
      const t = T0[c.id], attendu = arr((c.fond || 0) + t.esp - preleve(c)), ecart = arr((c.cashCounted || 0) - attendu);
      titre(`${c.name} (${{ open: 'ouverte', closed: 'fermée, pas encore comptée', counted: 'comptée' }[c.status]})`, 13);
      const r = [['Ouverte', `${dt(c.openedAt)} par ${c.openedByName || ''}`]];
      if (c.closedAt && c.status !== 'open') r.push(['Fermée', `${dt(c.closedAt)} par ${c.closedByName || ''}`]);
      r.push(['Fond de caisse', E(c.fond)], ...detail(t));
      if (preleve(c)) r.push(['Prélèvements', `${E(preleve(c))} (${c.prel.map((x) => `${E(x.amount)} à ${dt(x.at)} par ${x.byName || ''}${x.note ? ' : ' + x.note : ''}`).join(' ; ')})`]);
      r.push(['Espèces attendues dans la caisse', E(attendu)]);
      if (c.status === 'counted') r.push(['Espèces comptées', `${E(c.cashCounted)} (${dt(c.countedAt)} par ${c.countedByName || ''})`], ['Écart espèces', ecart ? (ecart > 0 ? '+' : '') + E(ecart) : 'aucun'], ['Chèques comptés / carte (terminal)', `${E(c.chqCounted)} / ${E(c.cbCounted)}`], ['Détail des espèces', Object.entries(c.count || {}).sort((a, b) => b[0] - a[0]).map(([d, n]) => `${n} x ${libBillet(Number(d))}`).join(', ') || '-']);
      table([70, 112], null, r, estTotal); objets(ventes[c.id], 'Objets vendus');
      if (ventes[c.id].length) { titre('Ventes', 11); table([24, 62, 20, 22, 16, 16, 22], ['Heure', 'Objets', 'Montant', 'Paiement', 'Donné', 'Rendu', 'Par'], ventes[c.id].map((x) => [dt(x.at), (x.items || []).map((i) => `${i.q} x ${i.n}`).join(', '), E(x.amount), x.kind === 'consigne' ? 'Rendu consigne' : MODES[x.mode], x.given != null ? E(x.given) : '', x.change ? E(x.change) : '', x.byName || ''])); }
    });
    const n = pdf.getNumberOfPages();
    for (let i = 1; i <= n; i++) { pdf.setPage(i); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(100, 116, 139); pdf.text(T(`Bergers du Seignanx - Caisses ${nomEv} - page ${i}/${n}`), M, 292); }
    proposerPdf(pdf.output('blob'), 'Caisses ' + nomEv);
  }

  // Pavé « Caisses » de la page d'un événement : pour tous si une caisse leur est ouverte, sinon trésorerie et présidence seulement.
  async function tuile(evId) {
    const s = await getDocs(query(collection(db, 'caisses'), where('evId', '==', evId))).catch(() => ({ docs: [] }));
    const n = s.docs.map((d) => d.data()).filter((c) => c.status === 'open' && peutVendre(c)).length;
    if (!n && !canTreso()) return '';
    return `<a class="ca-tuile" href="#caisses/${encodeURIComponent(evId)}"><span class="ico c-vert" aria-hidden="true">🧾</span><span class="grow"><strong>Caisses${n ? ` · ${n} ouverte${s2(n)}` : ''}</strong><small>${n ? 'Encaisser et rendre la monnaie' : 'Ouvrir les caisses de l’événement'}</small></span><span class="fleche">→</span></a>`;
  }
  const carte = () => '<a class="ca-tuile" href="#caisses"><span class="ico c-vert" aria-hidden="true">🧾</span><span class="grow"><strong>Caisses des événements</strong><small>Suivre en direct, prélever, compter, résumé PDF</small></span><span class="fleche">→</span></a>';
  return { screenCaisses, screenCaisse, tuile, carte, viderFile };
}
