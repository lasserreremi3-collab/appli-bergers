import './style.css';
import { initializeApp } from 'firebase/app';
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut, onAuthStateChanged, connectAuthEmulator
} from 'firebase/auth';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc,
  collection, getDocs, query, where, orderBy, limit, onSnapshot, Timestamp, serverTimestamp, increment
} from 'firebase/firestore';
import { getMessaging, getToken, isSupported as messagingPossible } from 'firebase/messaging';
import { firebaseConfig, OWNER_EMAIL } from './config.js';
import { creerCaisse } from './caisse.js';
import { creerDuplication } from './dupliquer.js';
import { creerIdees } from './idees.js';
import { creerVoeux, anneeVoeux, periodeVoeux } from './voeux.js';

// ---------- Firebase ----------
const useEmulators = import.meta.env.VITE_USE_EMULATORS === '1';
const app = initializeApp(useEmulators ? { apiKey: 'demo', authDomain: 'demo-bergers.firebaseapp.com', projectId: 'demo-bergers', appId: 'demo' } : firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
if (useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  // Connexion simulée, uniquement pour les essais locaux avec les émulateurs.
  window.__testLogin = (email, name) => signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true, name })));
}

// ---------- Rôles ----------
export const ROLES = [
  { id: 'presidente', label: 'Présidente', emoji: '🥇' },
  { id: 'vice_president', label: 'Vice-président', emoji: '🥈' },
  { id: 'secretaire', label: 'Secrétaire', emoji: '🖋️' },
  { id: 'tresoriere', label: 'Trésorière', emoji: '💰' },
  { id: 'bureau', label: 'Membre du bureau', emoji: '🗂️' },
  { id: 'ca', label: 'Membre du CA', emoji: '🏛️' },
  { id: 'entraineur', label: 'Moniteur', emoji: '🎯' },
  { id: 'echasses', label: 'Danseur échasses', emoji: '🦩' },
  { id: 'sol', label: 'Danseuse au sol', emoji: '💃' },
  { id: 'musicien', label: 'Musicien', emoji: '🎵' },
  { id: 'parent', label: 'Parent', emoji: '👨‍👧' },
  { id: 'membre', label: 'Membre de l’association', emoji: '💙' }
];
const BUREAU = ['presidente', 'vice_president', 'secretaire', 'tresoriere', 'bureau'];
const roleLabel = (id) => (ROLES.find((r) => r.id === id) || {}).label || id;
const TYPES = { sortie: 'Sortie', entrainement: 'Entraînement', evenement: 'Événement' };
const TYPE_EMOJI = { sortie: '🚌', entrainement: '👟', evenement: '🎉' };
const roleEmoji = (id) => (ROLES.find((r) => r.id === id) || {}).emoji || '⭐';
const roleBadge = (id, petit) => `<span class="role r-${esc(id)}${petit ? ' petit' : ''}"><i aria-hidden="true">${roleEmoji(id)}</i>${esc(roleLabel(id))}</span>`;
const roleBadges = (rs, petit) => (rs || []).map((r) => roleBadge(r, petit)).join('');
// Affichage court (demande de Rémi) : seulement le grade le plus haut, plus le type de danseur (et musicien).
const ROLES_PRATIQUE = ['echasses', 'sol', 'musicien', 'parent'];
const roleBadgesCourts = (rs, petit) => {
  const l = rs || [], pratique = ROLES_PRATIQUE.filter((r) => l.includes(r));
  const grade = ROLES.find((r) => !ROLES_PRATIQUE.includes(r.id) && l.includes(r.id) && !(r.id === 'membre' && pratique.length));
  return [...(grade ? [grade.id] : []), ...pratique].map((r) => roleBadge(r, petit)).join('');
};
// Rôle le plus haut (pour la couleur de l'anneau autour du logo).
const roleFort = () => { const l = roles(); const r = ROLES.find((x) => !ROLES_PRATIQUE.includes(x.id) && x.id !== 'membre' && l.includes(x.id)) || ROLES.find((x) => l.includes(x.id)); return r ? r.id : isOwner() ? 'presidente' : 'membre'; };
const POLES = [
  { id: 'presidence', emoji: '🥇', titre: 'Présidence', detail: 'Décisions, représentation, courriers officiels', qui: 'Présidente, Vice-président', roles: ['presidente', 'vice_president'] },
  { id: 'secretariat', emoji: '🗒️', titre: 'Secrétariat', detail: 'Comptes-rendus, statuts, assemblées, convocations', qui: 'Secrétaire', roles: ['secretaire'] },
  { id: 'tresorerie', emoji: '💶', titre: 'Trésorerie', detail: 'Comptes, budgets, factures, subventions', qui: 'Trésorière', roles: ['tresoriere'] },
  { id: 'projets', emoji: '🤝', titre: 'Projets et partenaires', detail: 'Projets en cours, démarchage des partenaires', qui: 'Tout le bureau', roles: BUREAU }
];

// ---------- État ----------
const state = { user: null, profil: null, loading: true };
const isOwner = () => !!state.user && String(state.user.email || '').toLowerCase() === OWNER_EMAIL.toLowerCase() && state.user.emailVerified;
const roles = () => (state.profil && state.profil.roles) || [];
const hasRole = (r) => roles().includes(r);
// Droits (demande de Rémi 2026-12-04) :
//  présidence (présidente, vice-président) voit et fait tout ; vice-président = mêmes droits que la présidente (rôles compris) ;
//  bureau : voit l'Espace Bureau sans les pôles, sans rien modifier ; secrétariat et trésorerie : idem + leur pôle ;
//  commissions : chacun voit sa commission ; moniteur : sa page mémo, pas le bureau ni les commissions ;
//  danseurs : sorties, entraînements et événements ; membres : seulement les événements.
const isPresidence = () => isOwner() || hasRole('presidente') || hasRole('vice_president');
const isBureau = () => isPresidence() || roles().some((r) => BUREAU.includes(r));
// Vice-président : mêmes droits que la présidente (demande de Rémi, 4 déc.), y compris les rôles et les agendas reliés.
const isPresidente = () => isPresidence();
const isSecretariat = () => isPresidence() || hasRole('secretaire');
const isEntraineur = () => isPresidence() || hasRole('entraineur');
const isDanseur = () => hasRole('echasses') || hasRole('sol');
const voitTout = () => isBureau() || isDanseur() || hasRole('entraineur');
const mesCommissions = () => (state.profil && state.profil.commissions) || [];
const voitCommissions = () => isBureau() || mesCommissions().length > 0;
const canAgenda = (type) => isSecretariat() || (type === 'entrainement' && hasRole('entraineur'));
const isMusicien = () => hasRole('musicien');
// Parents (demande de Rémi, 4 déc.) : ils inscrivent leurs enfants mineurs (sans compte) aux événements, entraînements et sorties.
// Chaque enfant répond dans le même document de présence que les autres, sous l'identifiant <uid du parent>__<id de l'enfant>.
const isParent = () => hasRole('parent');
const mesEnfants = () => (isParent() && state.profil && Array.isArray(state.profil.enfants) ? state.profil.enfants : []);
const cleEnfant = (en) => state.user.uid + '__' + en.id;
// Zone remplie après l'affichage : une ligne Je viens / Je ne viens pas par enfant.
const zoneEnfants = (e) => (mesEnfants().length && e && e.id ? `<div class="enfants-zone" data-ev="${esc(e.id)}" data-moi="${peutRepondre(e) ? 1 : 0}"></div>` : '');
async function remplirEnfants() {
  const zones = [...document.querySelectorAll('.enfants-zone:not([data-ok])')];
  for (const z of zones) {
    z.dataset.ok = '1';
    const id = z.dataset.ev, ev0 = evtDe(id), l = mesEnfants().filter((en) => concerneDanse(ev0, en.categorie));
    if (!l.length) { z.innerHTML = ''; continue; }
    const reps = await Promise.all(l.map((en) => getDoc(presDoc(id, cleEnfant(en))).then((x) => (x.exists() ? x.data() : null)).catch(() => null)));
    // Répondre pour toute la famille en un clic (demande de Rémi) : le parent (s'il est concerné) et tous ses enfants.
    const moi = z.dataset.moi === '1', nb = l.length + (moi ? 1 : 0);
    const tous = verrouille(id) ? `<p class="vet-info">${MSG_VERROU}</p>` : nb > 1 ? `<div class="famille-ligne"><span class="grow"><b>👨‍👩‍👧 ${moi ? 'Moi et mes enfants' : 'Tous mes enfants'}</b></span><div class="pres-rapide" role="group" aria-label="Répondre pour tout le monde"><button class="pr pr-oui" data-action="repondre-famille" data-id="${esc(id)}" data-rep="oui" data-moi="${moi ? 1 : 0}">✅ On vient tous</button><button class="pr pr-non" data-action="repondre-famille" data-id="${esc(id)}" data-rep="non" data-moi="${moi ? 1 : 0}">❌ Aucun</button></div></div>` : '';
    z.innerHTML = `<div class="enfants-titre">👨‍👧 Mes enfants</div>${tous}${l.map((en, i) => `<div class="enfant-ligne"><span class="grow">${en.categorie === 'echasses' ? '🦩' : '💃'} ${esc(en.prenom)}</span>${boutonsPresence(id, reps[i], false, en.id)}</div>`).join('')}`;
  }
}
// Musiciens (demande de Rémi) : ils voient et répondent aux rendez-vous où la présidence a coché « J'ai besoin de musiciens ».
// Entraînements et sorties : seuls les danseurs (sol ou échasses) répondent, quel que soit leur autre rôle (présidence, bureau, CA…),
// pour que le moniteur puisse les placer dans les danses (demande de Rémi, 4 déc.).
// doitRepondre : ceux qu'on relance (« ✋ À répondre », rappels). peutRepondre : tout le monde peut s'inscrire ;
// sur une sortie ou un entraînement, un simple membre vient en accompagnant et n'apparaît pas dans le mémo du moniteur (Rémi, 20 déc.).
// Danseurs concernés par une sortie / un entraînement (Rémi, 20 déc.) : 'echasses', 'sol' ou '' (les deux).
// Choisi à la création ; pour les agendas Google reliés, deviné d'après le titre (« échasses », « sol »).
const danseDe = (e) => {
  if (!e) return '';
  if (e.danse === 'echasses' || e.danse === 'sol') return e.danse;
  if (!e.externe) return '';
  const t = String(e.titre || ''), ech = /[ée]chass/i.test(t), sol = /\bsol\b/i.test(t);
  return ech && !sol ? 'echasses' : sol && !ech ? 'sol' : '';
};
const DANSE_LIB = { echasses: '🦩 Échasses uniquement', sol: '💃 Sol uniquement' };
const DANSE_LIB_COURT = { echasses: 'aux échasses', sol: 'au sol' };
const pillDanse = (e) => (danseDe(e) ? `<span class="pill t-danse">${DANSE_LIB[danseDe(e)]}</span>` : '');
const concerneDanse = (e, cat) => !danseDe(e) || danseDe(e) === cat;
const doitRepondre = (e) => {
  const t = e.externe ? genreExt(e) : e.type;
  if (!['entrainement', 'sortie'].includes(t)) return true;
  const d = danseDe(e);
  return (d ? hasRole(d) : isDanseur()) || (isMusicien() && !!e.besoinMusiciens);
};
// Catégorie enregistrée avec ma réponse : la danse du rendez-vous si je la pratique.
const maCat = (e) => { const d = danseDe(e); return d && hasRole(d) ? d : d && isDanseur() ? 'accompagnant' : dancerCat() || 'membre'; };
const peutRepondre = () => true;
const enAccompagnant = (e) => !doitRepondre(e);
const MSG_ACCOMP = '<small class="muted accomp">🤝 Vous venez en accompagnant : vous n’êtes pas placé(e) dans les danses du moniteur.</small>';
const peutDemanderMusiciens = (e) => (e.externe ? isSecretariat() : canAgenda(e.type));
const pillMusiciens = (e) => (e.besoinMusiciens ? '<span class="pill t-musiciens">🎵 Musiciens recherchés</span>' : '');
const boutonMusiciens = (e) => (peutDemanderMusiciens(e) ? `<button class="btn petit ${e.besoinMusiciens ? 'on' : 'secondaire'}" data-action="musiciens" data-id="${esc(e.id)}">${e.besoinMusiciens ? '🎵 Musiciens demandés ✓ (retirer)' : '🎵 J’ai besoin de musiciens'}</button>` : '');
// Présence : dans l'événement de l'appli, ou (autres agendas Google) dans agendasPres/<clé>__<id Google>.
// Chemin de base d'un rendez-vous : evenements/<id> ou agendasPres/<clé>__<id Google>.
const evPath = (id) => { if (String(id).startsWith('x~')) { const [, k, ...g] = id.split('~'); return ['agendasPres', k + '__' + g.join('~')]; } return ['evenements', id]; };
const presColl = (id) => (String(id).startsWith('x~') ? 'reponses' : 'presences');
const memoDoc = (id) => doc(db, ...evPath(id), 'memo', 'main');
const presDoc = (id, uid) => { if (String(id).startsWith('x~')) { const [, k, ...g] = id.split('~'); return doc(db, 'agendasPres', k + '__' + g.join('~'), 'reponses', uid); } return doc(db, 'evenements', id, 'presences', uid); };
const canPole = (p) => (p === 'presidence' ? isPresidence() : p === 'secretariat' ? isSecretariat() : p === 'tresorerie' ? canTreso() : p === 'projets' ? isBureau() : false);
const isActive = () => isOwner() || (state.profil && state.profil.statut === 'actif');
const dancerCat = () => (hasRole('echasses') ? 'echasses' : hasRole('sol') ? 'sol' : hasRole('musicien') ? 'musicien' : null);

// ---------- Outils ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\//i.test(String(u || '')) ? esc(u) : '#');
const initiales = (nom) => esc(String(nom || '?').split(/[\s-]+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
const toDate = (ts) => (ts && ts.toDate ? ts.toDate() : ts ? new Date(ts) : null);
const fmtJour = (d) => d.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
const fmtMois = (d) => d.toLocaleDateString('fr-FR', { month: 'short' });
const fmtDate = (d) => (d ? d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '');
const fmtHeure = (d) => (d ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h') : '');
const toInputDT = (d) => { if (!d) return ''; const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const app$ = document.getElementById('app');

// ---------- Fenêtre de résumé ----------
const resumes = { evts: {}, listes: {}, reunions: [], pres: {} };
function fenetre(titre, contenu) {
  fermerFenetre();
  const f = document.createElement('div');
  f.className = 'fenetre-fond';
  f.innerHTML = `<div class="fenetre" role="dialog" aria-modal="true" aria-label="${esc(titre)}"><div class="fenetre-tete"><strong>${esc(titre)}</strong><button class="fenetre-x" data-action="fermer" aria-label="Fermer">✕</button></div><div class="fenetre-corps">${contenu}</div></div>`;
  f.addEventListener('click', (ev) => { if (ev.target === f) fermerFenetre(); });
  document.body.appendChild(f);
  document.body.classList.add('fenetre-ouverte');
  remplirEnfants();
  remplirManuels();
}
function fermerFenetre() {
  document.querySelectorAll('.fenetre-fond').forEach((x) => x.remove());
  document.body.classList.remove('fenetre-ouverte');
}
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') fermerFenetre(); });
// Pas de zoom à deux doigts sur iPhone (Safari ignore user-scalable=no).
['gesturestart', 'gesturechange'].forEach((t) => document.addEventListener(t, (ev) => ev.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (ev) => { if (ev.touches && ev.touches.length > 1) ev.preventDefault(); }, { passive: false });
window.addEventListener('hashchange', fermerFenetre);
function resumeEvt(e) {
  const d = toDate(e.debut), fin = toDate(e.fin);
  return `<div class="resume">
    <span class="row wrap" style="gap:6px"><span class="pill t-${esc(e.type)}${brille(e)}">${TYPE_EMOJI[e.type] || ''} ${esc(TYPES[e.type] || e.type)}</span>${pillMusiciens(e)}${pillDanse(e)}${compteRebours(d)}</span>
    <h3>${esc(e.titre)}</h3>
    <div class="kv">
      <span>📅 Quand</span><span>${esc(fmtDate(d))}${e.journee ? ', toute la journée' : ', ' + fmtHeure(d) + (fin && memeJourR(d, fin) ? ' à ' + fmtHeure(fin) : '')}</span>
      ${e.lieu ? `<span>📍 Lieu</span><span>${esc(e.lieu)}</span>` : ''}
      ${e.rdv ? `<span>⏰ Rendez-vous</span><span>${esc(e.rdv)}</span>` : ''}
      ${e.tenue ? `<span>👗 Tenue</span><span>${esc(e.tenue)}</span>` : ''}
    </div>
    ${e.description ? `<p class="resume-desc">${esc(e.description.length > 280 ? e.description.slice(0, 280) + '…' : e.description)}</p>` : ''}
    ${peutRepondre(e) ? `<span class="muted">Ma présence${enAccompagnant(e) ? ' (accompagnant)' : ''}</span>${boutonsPresence(e.id, (resumes.pres || {})[e.id], true)}${enAccompagnant(e) ? MSG_ACCOMP : ''}` : ''}
    ${zoneEnfants(e)}${zoneManuels(e)}
    <div class="row wrap"><a class="btn petit" href="#evenement/${esc(e.id)}">Voir la fiche${(e.besoinEchasses || 0) + (e.besoinSol || 0) > 0 ? ' et répondre' : ''} →</a>${canAgenda(e.type) ? `<a class="btn petit secondaire" href="#editer/${esc(e.id)}">✏️ Modifier</a>${boutonDupliquer(e)}<button class="btn petit danger" data-action="del-event" data-id="${esc(e.id)}">🗑️ Supprimer</button>` : ''}${boutonMusiciens(e)}</div>
  </div>`;
}
const memeJourR = (a, b) => a.toDateString() === b.toDateString();
// Sorties et entraînements : réponses bloquées 2 jours avant (demande de Rémi), pour que le moniteur fasse son planning. La présidence peut encore corriger.
const VERROU_MS = 2 * 86400e3;
const evtCache = {};
const evtDe = (id) => evtCache[id] || (resumes.evts || {})[id] || extParId(id) || null;
const estSortie = (e) => !!e && (['sortie', 'entrainement'].includes(e.type) || ['sortie', 'entrainement'].includes(genreExt(e)));
function verrouille(idOuE) {
  const e = typeof idOuE === 'string' ? evtDe(idOuE) : idOuE;
  if (!estSortie(e) || isPresidence()) return false;
  const d = toDate(e.debut);
  return !!d && Date.now() >= d.getTime() - VERROU_MS;
}
const MSG_VERROU = '🔒 Inscriptions fermées 2 jours avant : le moniteur prépare le planning. Un empêchement ? Prévenez la présidence.';
// Boutons « je viens / je ne viens pas » (plus de « peut-être », demande de Rémi), utilisables partout (accueil, résumé, fiche).
function boutonsPresence(id, mine, grand, enfant) {
  const r = mine && mine.reponse;
  if (verrouille(id)) return `<div class="pres-rapide verrou${grand ? ' grand' : ''}" title="Inscriptions fermées 2 jours avant"><span class="pr-verrou">🔒 ${r === 'oui' ? '✅' : r === 'non' ? '❌' : 'Fermé'}</span>${grand ? `<small class="muted">${MSG_VERROU}</small>` : ''}</div>`;
  return `<div class="pres-rapide${grand ? ' grand' : ''}" role="group" aria-label="${enfant ? 'Présence de mon enfant' : 'Ma présence'}">${[['oui', '✅', enfant ? 'Il ou elle vient' : 'Je viens'], ['non', '❌', enfant ? 'Ne vient pas' : 'Je ne viens pas']].map(([k, ico, l]) => `<button class="pr pr-${k}${r === k ? ' on' : ''}" data-action="repondre" data-id="${esc(id)}" data-rep="${k}"${enfant ? ` data-enfant="${esc(enfant)}"` : ''} title="${l}" aria-label="${l}" aria-pressed="${r === k}">${ico}${grand ? ' ' + l : ''}</button>`).join('')}</div>`;
}
function listeResume(evts) {
  if (!evts.length) return '<p class="muted">Rien de prévu pour l’instant.</p>';
  return `<div class="resume-liste">${evts.slice(0, 30).map((e) => {
    const d = toDate(e.debut);
    const ligne = `<button class="rdv t-${esc(e.type)}${brille(e)}"${extStyle(e)} data-action="resume-evt" data-id="${esc(e.id)}"><span class="rdv-d"><b>${d.getDate()}</b> ${esc(fmtMois(d))}</span><span class="rdv-t">${esc(e.titre)}</span><span class="rdv-h">${e.journee ? '' : fmtHeure(d)}</span></button>`;
    return peutRepondre(e) ? `<div class="rdv-ligne">${ligne}${boutonsPresence(e.id, (resumes.pres || {})[e.id])}</div>` : ligne;
  }).join('')}</div>`;
}

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2800);
}
async function safe(fn) {
  try { await fn(); } catch (e) { console.error(e); toast('Erreur : ' + (e.code || e.message || 'action impossible')); }
}

const NAV = [
  { id: 'accueil', label: 'Accueil', emoji: '🏠', couleur: 'bleu' },
  { id: 'agenda', label: 'Agenda', emoji: '🗓️', couleur: 'rouge' },
  { id: 'evenements', label: 'Événements', emoji: '🎉', couleur: 'or' },
  { id: 'entraineur', label: 'Moniteur', emoji: '🎯', couleur: 'rouge', voir: () => isEntraineur() },
  { id: 'commissions', label: 'Commissions', emoji: '🧩', couleur: 'violet', voir: () => voitCommissions() },
  { id: 'bureau', label: 'Espace Bureau', emoji: '🗂️', couleur: 'or', voir: () => isBureau() }
];

// Confettis aux couleurs du groupe, pour fêter une réponse positive.
function confettis(el) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = el ? el.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const couleurs = ['#2549d1', '#f2c14e', '#d6455d', '#1f8a5b', '#7b5cd6', '#f4ead6'];
  for (let i = 0; i < 28; i++) {
    const c = document.createElement('span');
    c.className = 'confetti';
    const ang = Math.random() * Math.PI * 2, dist = 60 + Math.random() * 110;
    c.style.cssText = `left:${x}px;top:${y}px;background:${couleurs[i % couleurs.length]};--dx:${Math.cos(ang) * dist}px;--dy:${Math.sin(ang) * dist - 40}px;--rot:${Math.random() * 720 - 360}deg`;
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 1100);
  }
}

function pageHead(surtitre, emoji, titre, texte, extra = '') {
  return `<section class="module-tete"><span class="surtitre">${esc(surtitre)}</span><h2>${esc(titre)} <span class="emoji" aria-hidden="true">${emoji}</span></h2>${texte ? `<p>${texte}</p>` : ''}${extra}</section>`;
}

function layout(titre, contenu, { back } = {}) {
  const route = location.hash.split('/')[0] || '#accueil';
  const current = route === '#evenement' || route === '#editer' ? '#agenda' : route === '#roles' ? '#membres' : route === '#cotisations' || route === '#adherents' || route === '#analyse' || route === '#tresorerie' || location.hash === '#caisses' || route === '#convocations' || route === '#contrats' ? '#bureau' : route === '#idees' || route === '#echasses' || route === '#costumes' || route === '#costumes-garcon' ? '#commissions' : route === '#vetements' ? (location.hash.includes('suivi') ? '#bureau' : '#accueil') : route === '#memo' ? '#entraineur' : route === '#projet' || route === '#caisse' || route === '#caisses' ? '#evenements' : route;
  const items = NAV.filter((n) => !n.voir || n.voir());
  const p = state.profil || {};
  const avatar = p.photo ? `<img src="${safeUrl(p.photo)}" alt="" referrerpolicy="no-referrer">` : initiales(p.nom || state.user.email);
  app$.innerHTML = `
  <div class="shell">
    <aside class="drawer" aria-label="Menu">
      <a class="brand" href="#accueil"><span class="logo-anneau r-${esc(roleFort())}"><span class="logo"><img src="/logo.png" alt="" onerror="this.remove()">BS</span></span><span>Bergers<br>du Seignanx</span></a>
      <nav class="menu">
        ${items.map((n) => `<a href="#${n.id}" class="${current === '#' + n.id ? 'on' : ''}"><span class="ico c-${n.couleur}" aria-hidden="true">${n.emoji}</span>${n.label}</a>`).join('')}
      </nav>
      <div class="drawer-roles">${roleBadgesCourts(roles(), true) || (isOwner() ? '<span class="role r-presidente petit"><i>🔑</i>Administrateur</span>' : '')}</div>
      <nav class="menu drawer-bas" aria-label="Mon compte">
        ${isPresidence() ? `<a href="#membres" class="${current === '#membres' ? 'on' : ''}"><span class="ico c-vert" aria-hidden="true">👥</span>Membres</a>` : ''}
        <a href="#profil" class="${current === '#profil' ? 'on' : ''}"><span class="ico c-violet" aria-hidden="true">🙂</span>Mon profil</a>
      </nav>
    </aside>
    <div class="voile" data-action="menu"></div>
    <div class="page">
      <header class="topbar">
        ${back ? '<button class="top-btn" data-action="back" aria-label="Retour">‹ Retour</button>' : '<button class="top-btn menu-btn" data-action="menu" aria-label="Ouvrir le menu">☰ Menu</button>'}
        ${['', '#', '#accueil'].includes(location.hash.split('/')[0]) ? '' : '<a class="top-btn rond" href="#accueil" aria-label="Accueil">🏠</a>'}
        <strong class="titre">${esc(titre)}</strong>
        <a class="avatar top-avatar" href="#profil" aria-label="Mon profil">${avatar}</a>
      </header>
      <main>${contenu}</main>
    </div>
  </div>`;
  setTimeout(remplirEnfants);
  document.body.classList.remove('menu-ouvert');
}

// ---------- Données ----------
// ---------- Autres agendas Google (copiés toutes les 5 min par scripts/sync-agendas.mjs, dans les deux sens) ----------
const GROUPES_AGENDA = [['tous', '👥 Tout le monde'], ['bureau', '🗂️ Bureau'], ['ca', '🏛️ CA'], ['echasses', '🦩 Danseurs échasses'], ['sol', '💃 Danseurs au sol'], ['entraineur', '🎯 Moniteurs'], ['musicien', '🎵 Musiciens'], ['membre', '💙 Membres']];
// « Membres » = tous les membres validés, quel que soit leur rôle (bureau, CA, danseurs… sont aussi membres de l'association).
const voitAgenda = (a) => isBureau() || ((a.roles || []).some((r) => r === 'echasses' || r === 'sol')) || (a.roles || []).some((r) => r === 'tous' || r === 'membre') || (a.roles || []).some((r) => (r === 'bureau' ? isBureau() : hasRole(r)));
const peutModifierAgenda = (a) => !!a.modifiable && (isSecretariat() || (hasRole('entraineur') && (a.roles || []).includes('entraineur')));
let agendasExt = { at: 0, liste: [], evts: [] };
// Rendez-vous supprimés dans l'appli : cachés tout de suite, le temps que Google confirme (15 min max).
const extMasques = () => { try { const o = JSON.parse(localStorage.getItem('bergers-ext-suppr') || '{}'); return Object.fromEntries(Object.entries(o).filter(([, t]) => Date.now() - t < 15 * 60e3)); } catch { return {}; } };
function masquerExt(id) { const o = extMasques(); o[id] = Date.now(); try { localStorage.setItem('bergers-ext-suppr', JSON.stringify(o)); } catch { /* plein */ } agendasExt.evts = agendasExt.evts.filter((x) => x.id !== id); }
function extEvt(a, x) {
  const debut = x.j ? new Date(x.d + 'T00:00:00') : new Date(x.d);
  const fin = x.f ? (x.j ? new Date(new Date(x.f + 'T00:00:00').getTime() - 60e3) : new Date(x.f)) : null;
  return { id: 'x~' + a.key + '~' + x.i, externe: true, key: a.key, gid: x.i, agenda: a.nom, couleur: a.couleur, modifiable: peutModifierAgenda(a), roles: a.roles || [], genreAg: a.genre || '', type: 'externe', titre: x.t, lieu: x.l, description: x.x, debut, fin, journee: !!x.j };
}
async function loadAgendasExt(force) {
  if (!force && Date.now() - agendasExt.at < 60e3) return agendasExt;
  const s = await getDoc(doc(db, 'config', 'agendasListe')).catch(() => null);
  const visibles = ((s && s.exists() ? s.data().liste : []) || []).filter(voitAgenda);
  const docs = await Promise.all(visibles.map((a) => getDoc(doc(db, 'agendasEvts', a.key)).catch(() => null)));
  const evts = [], liste = [];
  docs.forEach((d, i) => { if (!d || !d.exists()) return; const a = { ...visibles[i], ...d.data() }; liste.push(a); (a.evts || []).forEach((x) => evts.push(extEvt(a, x))); });
  // Rendez-vous de ces agendas où l'on cherche des musiciens : marqués, et ajoutés pour les musiciens qui ne voient pas l'agenda.
  if (isMusicien() || isBureau()) {
    const ms = await getDocs(collection(db, 'musiciens')).catch(() => ({ docs: [] }));
    ms.docs.forEach((m) => {
      const [k, ...g] = m.id.split('__'), id = 'x~' + k + '~' + g.join('__');
      const deja = evts.find((x) => x.id === id);
      if (deja) { deja.besoinMusiciens = true; return; }
      if (!isMusicien()) return;
      const v = m.data();
      evts.push({ id, externe: true, key: k, gid: g.join('__'), agenda: v.agenda || 'Agenda', couleur: '#8a5cf6', modifiable: false, roles: ['musicien'], type: 'externe', titre: v.titre, lieu: v.lieu || '', description: v.description || '', debut: toDate(v.debut), fin: v.fin ? toDate(v.fin) : null, journee: !!v.journee, besoinMusiciens: true });
    });
  }
  const caches = extMasques();
  agendasExt = { at: Date.now(), liste, evts: evts.filter((x) => !caches[x.id]) };
  return agendasExt;
}
// Entraînements et sorties scintillent partout (demande de Rémi), y compris dans les autres agendas Google.
// Type déduit du nom d'un agenda relié (« Entraînements », « Sorties Bergers », « Évènements Bergers »…).
const genreNom = (n) => (/entra[iî]n/i.test(n || '') ? 'entrainement' : /sortie/i.test(n || '') ? 'sortie' : /[ée]v[èéeê]n/i.test(n || '') ? 'evenement' : '');
// Type d'un agenda relié : choisi par la présidence dans les réglages, sinon deviné d'après son nom.
// Un agenda au nom libre (« Buvette », « Animations »…) compte comme des événements, sauf réunions, fériés, vacances, anniversaires.
const genreAgenda = (nom, choix) => (choix === 'autre' ? '' : choix || genreNom(nom) || (/r[ée]union|bureau|\bca\b|conseil|f[ée]ri|vacances|holiday|anniv|commission/i.test(nom || '') ? '' : 'evenement'));
const genreExt = (e) => (e && e.externe ? genreAgenda(e.agenda, e.genreAg) : '');
const typeDe = (e) => (e && e.externe ? genreExt(e) : e && e.type);
const brille = (e) => (e && (e.type === 'entrainement' || e.type === 'sortie') ? ' brille' : ['entrainement', 'sortie'].includes(genreExt(e)) ? ' brille t-' + genreExt(e) : genreExt(e) ? ' t-' + genreExt(e) : '');
const extStyle = (e) => (e && e.externe && !genreExt(e) ? ` style="--ext:${esc(e.couleur || '#5b8def')}"` : '');
const libType = (e) => (e.externe ? `📅 ${esc(e.agenda)}` : `${TYPE_EMOJI[e.type] || ''} ${esc(TYPES[e.type] || e.type)}`);
function resumeExt(e) {
  const d = toDate(e.debut), fin = toDate(e.fin);
  return `<div class="resume">
    <span class="row wrap" style="gap:6px"><span class="pill t-externe${brille(e)}"${extStyle(e)}>📅 ${esc(e.agenda)}</span>${pillMusiciens(e)}${pillDanse(e)}${compteRebours(d)}</span>
    <h3>${esc(e.titre)}</h3>
    <div class="kv"><span>📅 Quand</span><span>${esc(fmtDate(d))}${e.journee ? ', toute la journée' : ', ' + fmtHeure(d) + (fin && memeJourR(d, fin) ? ' à ' + fmtHeure(fin) : '')}</span>${e.lieu ? `<span>📍 Lieu</span><span>${esc(e.lieu)}</span>` : ''}</div>
    ${e.description ? `<p class="resume-desc">${esc(e.description)}</p>` : ''}
    ${peutRepondre(e) ? `<span class="muted">Ma présence${enAccompagnant(e) ? ' (accompagnant)' : ''}</span>${boutonsPresence(e.id, (resumes.pres || {})[e.id], true)}${enAccompagnant(e) ? MSG_ACCOMP : ''}` : ''}
    ${zoneEnfants(e)}${zoneManuels(e)}
    ${isBureau() || isEntraineur() ? `<div class="ext-reps muted" data-ext="${esc(e.id)}">Chargement des réponses…</div>` : ''}
    ${e.modifiable ? `<div class="row wrap"><button class="btn petit secondaire" data-action="ext-editer" data-id="${esc(e.id)}">✏️ Modifier</button><button class="btn petit danger" data-action="ext-suppr" data-id="${esc(e.id)}">🗑️ Supprimer</button></div>` : ''}
    ${estProjet(e) ? `<a class="btn petit secondaire" href="#projet/${encodeURIComponent(e.id)}">📋 Tâches de l’organisation</a>` : ''}
    ${boutonMusiciens(e) || boutonDupliquer(e) ? `<div class="row wrap">${boutonDupliquer(e)}${boutonMusiciens(e)}</div>` : ''}
  </div>`;
}
const extParId = (id) => agendasExt.evts.find((x) => x.id === id);
async function ouvrirExt(e) {
  if (!(e.id in (resumes.pres || {}))) {
    const s = await getDoc(presDoc(e.id, state.user.uid)).catch(() => null);
    if (s && s.exists()) resumes.pres = { ...(resumes.pres || {}), [e.id]: s.data() };
  }
  fenetre('📅 ' + e.agenda, resumeExt(e));
  const box = document.querySelector(`.ext-reps[data-ext="${CSS.escape(e.id)}"]`);
  if (!box) return;
  const [, k, ...g] = e.id.split('~');
  const l = (await getDocs(collection(db, 'agendasPres', k + '__' + g.join('~'), 'reponses')).catch(() => ({ docs: [] }))).docs.map((d) => d.data());
  const noms = (r) => l.filter((x) => x.reponse === r).map((x) => esc(x.nom)).join(', ') || 'personne';
  box.innerHTML = `<b>Viennent (${l.filter((x) => x.reponse === 'oui').length}) :</b> ${noms('oui')}<br><b>Ne viennent pas :</b> ${noms('non')}`;
}
const isoJour = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const isoHeure = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
function formExt(e, pre = {}) {
  const modif = agendasExt.liste.filter(peutModifierAgenda);
  if (!modif.length) { toast('Aucun autre agenda modifiable'); return; }
  const d = e ? toDate(e.debut) : null, f = e ? toDate(e.fin) : null;
  fenetre(e ? '✏️ Modifier' : '➕ Ajouter dans un agenda', `<form id="form-ext" class="vue-col">
    <label class="field">Agenda<select name="key">${isSecretariat() ? '<option value="__principal">📒 Agenda des Bergers (principal)</option>' : ''}${modif.map((a) => `<option value="${esc(a.key)}" ${(e ? e.key : pre.key) === a.key ? 'selected' : ''}>📅 ${esc(a.nom)}</option>`).join('')}</select>${e ? '<span class="muted">Choisir un autre agenda y déplace ce rendez-vous.</span>' : ''}</label>
    <label class="field">Titre<input name="titre" required maxlength="200" value="${esc(e ? e.titre : pre.titre || '')}"></label>
    <div class="grid3"><label class="field">Date<input name="date" type="date" required value="${d ? isoJour(d) : ''}"></label><label class="field">Début<input name="heure" type="time" value="${d && !e.journee ? isoHeure(d) : ''}"></label><label class="field">Fin<input name="heureFin" type="time" value="${f && !e.journee ? isoHeure(f) : ''}"></label></div>
    <label class="check"><input type="checkbox" name="journee" ${e && e.journee ? 'checked' : ''}> Toute la journée</label>
    <label class="field">Lieu<input name="lieu" maxlength="200" value="${esc(e ? e.lieu : '')}"></label>
    <label class="field">Description<textarea name="description" rows="3" maxlength="2000">${esc(e ? e.description : '')}</textarea></label>
    <p class="erreur" role="alert"></p>
    <button class="btn" type="submit">${e ? 'Enregistrer' : 'Ajouter'}</button>
    <span class="muted">Visible dans l’agenda Google d’ici 5 minutes, puis ici.</span></form>`);
  const fo = document.getElementById('form-ext');
  fo.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(fo).entries());
    if (!v.titre.trim() || !v.date) { fo.querySelector('.erreur').textContent = 'Indiquez au moins le titre et la date.'; return; }
    const champs = { titre: v.titre.trim(), lieu: v.lieu.trim(), description: v.description.trim(), date: v.date, heure: v.journee ? '' : v.heure, heureFin: v.journee ? '' : v.heureFin, journee: !!v.journee || !v.heure, status: 'pending', uid: state.user.uid, at: serverTimestamp() };
    const deplace = e && v.key !== e.key;
    safe(async () => {
      if (v.key === '__principal') {
        // Vers l'agenda principal : devient un événement de l'appli (avec présences, mémo…).
        const debut = new Date(`${v.date}T${champs.heure || '00:00'}`);
        const fin = champs.heureFin ? new Date(`${v.date}T${champs.heureFin}`) : null;
        await addDoc(collection(db, 'evenements'), { type: (e && genreExt(e)) || 'evenement', titre: champs.titre, lieu: champs.lieu, description: champs.description, rdv: '', tenue: '', besoinEchasses: 0, besoinSol: 0, taches: [], debut: Timestamp.fromDate(debut), fin: fin ? Timestamp.fromDate(fin) : null, journee: champs.journee, modifieLe: serverTimestamp(), modifiePar: state.profil ? state.profil.nom : '' });
      } else {
        await addDoc(collection(db, 'agendasOps'), { ...champs, kind: e && !deplace ? 'edit' : 'add', key: v.key, eventId: e && !deplace ? e.gid : '' });
      }
      if (e && (deplace || v.key === '__principal')) await addDoc(collection(db, 'agendasOps'), { kind: 'delete', key: e.key, eventId: e.gid, titre: e.titre, status: 'pending', uid: state.user.uid, at: serverTimestamp() });
      agendasExt.at = 0;
      fermerFenetre(); toast(deplace ? '📅 Déplacé : visible dans le bon agenda d’ici 5 minutes' : '📅 Envoyé : visible dans l’agenda Google d’ici 5 minutes');
      if (v.key === '__principal') render();
    });
  });
}
async function reglagesAgendas() {
  if (!isPresidente()) return '';
  const [t, m] = await Promise.all([getDoc(doc(db, 'agendasConf', 'trouves')).catch(() => null), getDoc(doc(db, 'agendasConf', 'main')).catch(() => null)]);
  const trouves = (t && t.exists() ? t.data().liste : []) || [], conf = m && m.exists() ? m.data() : {};
  const echecs = (t && t.exists() ? t.data().echecs : []) || [];
  return `<details class="bloc ag-reglages"><summary><b>⚙️ Agendas Google reliés</b> <span class="muted">(${trouves.length})</span></summary>
    <form id="form-agendas" class="vue-col">
      <p class="muted">Choisissez qui voit chaque agenda dans l’appli. La présidence et le bureau voient tout. Les agendas « modifiable » se mettent à jour dans les deux sens (présidence, secrétariat, et le moniteur sur les agendas des moniteurs).</p>
      ${trouves.length ? trouves.map((a) => ({ ...a, roles: Array.isArray((conf.roles || {})[a.id]) ? conf.roles[a.id] : a.roles, choisi: a.choisi || Array.isArray((conf.roles || {})[a.id]) })).map((a) => `<div class="ag-ligne" data-cal="${esc(a.id)}"><b>${esc(a.nom)}</b> <span class="statut ${['owner', 'writer'].includes(a.acces) ? 'ok' : 'attente'}">${['owner', 'writer'].includes(a.acces) ? '✏️ modifiable' : '👁️ lecture seule'}</span>${a.choisi ? '' : ' <span class="muted">(proposé d’après le nom)</span>'}
        <label class="field petit">Type de rendez-vous<select class="champ" data-genre>${[['', 'Automatique (d’après le nom)'], ['evenement', '🎉 Événements'], ['sortie', '🚌 Sorties'], ['entrainement', '👟 Entraînements'], ['autre', '📅 Autre (réunions, fériés…)']].map(([k, l]) => `<option value="${k}" ${((conf.genres || {})[a.id] || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <div class="chips">${GROUPES_AGENDA.map(([k, l]) => `<label class="check"><input type="checkbox" value="${k}" ${(a.roles || []).includes(k) || (a.roles || []).includes('tous') ? 'checked' : ''}>${l}</label>`).join('')}</div></div>`).join('') : '<p class="muted">Aucun autre agenda trouvé pour l’instant (la liste se met à jour toutes les 5 minutes). Si un agenda partagé n’apparaît pas, ajoutez son identifiant ci-dessous : Google Agenda › Paramètres de l’agenda › « Intégrer l’agenda » › ID de l’agenda.</p>'}
      ${echecs.length ? `<div class="info-box">⚠️ ${echecs.length > 1 ? 'Ces agendas ne sont pas accessibles' : 'Cet agenda n’est pas accessible'} : partagez-${echecs.length > 1 ? 'les' : 'le'} avec firebase-adminsdk-fbsvc@bergers-du-seignanx.iam.gserviceaccount.com (« Apporter des modifications aux événements »).<br>${echecs.map((x) => `<code>${esc(x.id)}</code>`).join('<br>')}</div>` : ''}
      <label class="field">Ajouter un agenda par son identifiant<input name="ajout" placeholder="ID xxxx@group.calendar.google.com ou lien « Intégrer l’agenda »" maxlength="400"></label>
      ${(conf.ajouts || []).length ? `<span class="muted">Déjà demandés : ${(conf.ajouts || []).length} agenda(s). Ils apparaissent ici dans les 5 minutes.</span>` : ''}
      <button class="btn petit" type="submit">Enregistrer</button>
    </form></details>`;
}
function brancherReglagesAgendas() {
  const fo = document.getElementById('form-agendas');
  if (!fo) return;
  // « Tout le monde » coche (ou décoche) toutes les cases de la ligne ; décocher une case retire « Tout le monde ».
  fo.addEventListener('change', (ev) => {
    const l = ev.target.closest('.ag-ligne');
    if (!l || ev.target.type !== 'checkbox') return;
    const cases = [...l.querySelectorAll('input[type=checkbox]')], tous = cases.find((x) => x.value === 'tous');
    if (ev.target === tous) cases.forEach((x) => { x.checked = tous.checked; });
    else tous.checked = cases.filter((x) => x !== tous).every((x) => x.checked);
  });
  fo.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const roles = {}, genres = {};
    fo.querySelectorAll('.ag-ligne').forEach((l) => { const v = [...l.querySelectorAll('input:checked')].map((x) => x.value); roles[l.dataset.cal] = v.includes('tous') ? ['tous'] : v; const g = l.querySelector('[data-genre]'); if (g && g.value) genres[l.dataset.cal] = g.value; });
    const brut = fo.querySelector('[name=ajout]').value.trim();
    // On accepte aussi le lien « Intégrer l'agenda » : l'ID est dans le paramètre src.
    let ajout = brut;
    try { const u = new URL(brut); ajout = u.searchParams.get('src') || u.searchParams.get('cid') || brut; } catch { /* déjà un ID */ }
    ajout = decodeURIComponent(ajout).trim();
    safe(async () => {
      const m = await getDoc(doc(db, 'agendasConf', 'main'));
      const ajouts = (m.exists() ? m.data().ajouts : []) || [];
      if (ajout && !ajouts.includes(ajout)) ajouts.push(ajout);
      await setDoc(doc(db, 'agendasConf', 'main'), { roles, genres, ajouts, maj: serverTimestamp() }, { merge: true });
      toast('✅ Enregistré : appliqué dans les 5 minutes'); render();
    });
  });
}

async function loadEventsAppli() {
  // Tous les membres voient aussi les sorties et entraînements (pour venir en accompagnant, Rémi 20 déc.).
  if (false) {
    const snap = await getDocs(query(collection(db, 'evenements'), where('type', '==', 'evenement')));
    const out = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    // Les musiciens voient en plus tous les rendez-vous où l'on a besoin de musiciens.
    if (isMusicien()) {
      const m = await getDocs(query(collection(db, 'evenements'), where('besoinMusiciens', '==', true))).catch(() => ({ docs: [] }));
      m.docs.forEach((d) => { if (!out.some((x) => x.id === d.id)) out.push({ id: d.id, ...d.data() }); });
    }
    return out;
  }
  const snap = await getDocs(query(collection(db, 'evenements'), orderBy('debut')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
// Événements de l'appli + ceux des autres agendas Google que ce membre a le droit de voir.
async function loadEvents() {
  const [a, x] = await Promise.all([loadEventsAppli(), loadAgendasExt().catch(() => ({ evts: [] }))]);
  return [...a, ...x.evts].sort((p, q) => (toDate(p.debut) || 0) - (toDate(q.debut) || 0));
}
async function loadSub(path) {
  const snap = await getDocs(collection(db, path));
  const out = {};
  snap.docs.forEach((d) => { out[d.id] = d.data(); });
  return out;
}
// Nom à jour (Rémi, 16 déc.) : une réponse garde le nom du moment où la personne a répondu ;
// on affiche le nom actuel de sa fiche membre (et le prénom actuel de l'enfant).
// Même chose pour la danse de l'enfant (Rémi, 27 déc.) : sol ou échasses suit sa fiche, sans réécrire les réponses déjà données.
const danseEnfant = (en) => (en.categorie === 'echasses' ? 'echasses' : 'sol');
const DANSE_ENF = { echasses: ['🦩', 'Échasses'], sol: ['💃', 'Au sol'] };
// Bouton pour passer un enfant du sol aux échasses, ou l'inverse : seulement la présidence, dans la page Membres (Rémi, 27 déc.).
const btnDanseEnfant = (uid, en) => { const v = danseEnfant(en) === 'echasses' ? 'sol' : 'echasses'; return `<button type="button" class="btn secondaire petit btn-danse" data-action="enfant-danse" data-uid="${esc(uid)}" data-id="${esc(en.id)}" data-v="${v}" aria-label="Passer ${esc(en.prenom)} en ${DANSE_ENF[v][1].toLowerCase()}">🔄 Passer en ${DANSE_ENF[v][0]}</button>`; };
// Un enfant peut aussi être musicien (Rémi, 28 déc.), en plus de sa danse : il apparaît alors dans les deux groupes de la page Membres.
const btnMusicienEnfant = (uid, en) => `<button type="button" class="btn secondaire petit btn-danse" data-action="enfant-musicien" data-uid="${esc(uid)}" data-id="${esc(en.id)}" data-v="${en.musicien ? 0 : 1}">🎵 ${en.musicien ? 'Retirer des musiciens' : 'Aussi musicien'}</button>`;
function nomsAJour(pres, membres) {
  (membres || []).forEach((m) => {
    if (pres[m.id] && m.nom) pres[m.id].nom = m.nom;
    if (pres[m.id]) pres[m.id].surnom = m.surnom || '';
    (m.enfants || []).forEach((en) => { const p = pres[m.id + '__' + en.id]; if (p && en.prenom) p.nom = en.prenom + (p.enfant && !p.manuel ? ' (enfant de ' + (m.nom || '') + ')' : ''); if (p) p.categorie = danseEnfant(en); });
  });
}
// Surnom (Rémi, 27 déc.) : rempli par la présidence dans la page Membres, il remplace le nom complet sur les programmes
// du moniteur (mémo, fiche du rendez-vous, PDF). Sans surnom, le nom habituel reste affiché.
const nomCourt = (p) => (p && (p.surnom || p.nom)) || '';
// Noms enregistrés avec le mémo, toutes danses confondues : ils servent quand la personne n'est plus dans les réponses.
const SANS_NOM = 'Danseur retiré';
const nomsDuMemo = (memo) => { const n = {}; ((memo && memo.danses) || []).forEach((x) => Object.entries(x.noms || {}).forEach(([u, v]) => { if (v) n[u] = v; })); return n; };
const SURNOM_MAX = 30;
const libSurnom = (m) => (m.surnom ? `« ${esc(m.surnom)} »` : '');
async function loadMembres() {
  const snap = await getDocs(query(collection(db, 'users'), where('statut', '==', 'actif')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

function compteRebours(d) {
  if (!d) return '';
  const j = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(new Date().setHours(0, 0, 0, 0))) / 86400e3);
  if (j < 0) return '';
  return j === 0 ? '<span class="jx chaud">Aujourd’hui</span>' : j === 1 ? '<span class="jx chaud">Demain</span>' : `<span class="jx">J-${j}</span>`;
}

function eventCard(e, mine) {
  const d = toDate(e.debut);
  let statut = '';
  if (peutRepondre(e)) {
    const r = mine && mine.reponse;
    statut = r === 'oui' ? '<span class="statut ok">✓ Présent</span>' : r === 'non' ? '<span class="statut">Absent</span>' : '<span class="statut attente">✋ À répondre</span>';
  }
  return `<button class="event e-${esc(e.type)}" data-action="open-event" data-id="${esc(e.id)}">
    <div class="date t-${esc(e.type)}${brille(e)}"${extStyle(e)}><small>${d ? fmtJour(d) : ''}</small><b>${d ? d.getDate() : ''}</b><small>${d ? fmtMois(d) : ''}</small></div>
    <div class="info"><span class="row" style="gap:6px"><span class="pill t-${esc(e.type)}${brille(e)}"${extStyle(e)}>${libType(e)}</span>${compteRebours(d)}</span><strong>${esc(e.titre)}</strong><span class="muted">${e.journee ? 'Toute la journée' : fmtHeure(d)}${e.lieu ? ' · ' + esc(e.lieu) : ''}</span>${statut}</div>
    <span class="fleche" aria-hidden="true">→</span>
  </button>`;
}

// ---------- Écrans ----------
function screenLogin(msg) {
  app$.innerHTML = `<div class="center"><div class="login card">
    <span class="logo big"><img src="/logo.png" alt="" onerror="this.remove()">BS</span>
    <h1>Bergers du Seignanx</h1>
    <p class="muted">L'appli du groupe : sorties, entraînements, événements et bureau.</p>
    <div class="login-roles">${ROLES.map((r) => roleBadge(r.id, true)).join('')}</div>
    ${msg ? `<div class="alerte">${esc(msg)}</div>` : ''}
    <button class="btn google" data-action="login"><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Se connecter avec Google</button>
    <p class="muted">À la première connexion, une demande d'accès est envoyée à la présidente.</p>
  </div></div>`;
}

function screenAttente() {
  const refuse = state.profil && state.profil.statut === 'refuse';
  app$.innerHTML = `<div class="center"><div class="login card">
    <h1>${refuse ? 'Accès refusé' : 'Demande envoyée'}</h1>
    <p>${refuse ? 'Votre demande d’accès n’a pas été acceptée. Contactez le bureau si c’est une erreur.' : 'Bonjour ' + esc(state.profil ? state.profil.nom : '') + ', votre demande d’accès a bien été envoyée. La présidente doit la valider et vous attribuer un rôle.'}</p>
    <button class="btn secondaire" data-action="refresh">Vérifier à nouveau</button>
    <button class="btn danger" data-action="logout">Se déconnecter</button>
  </div></div>`;
}

async function screenAccueil() {
  const events = await loadEvents();
  const now = new Date();
  const futurs = events.filter((e) => toDate(e.debut) >= new Date(now.getTime() - 6 * 3600e3));
  const myPres = {};
  await Promise.all(futurs.slice(0, 12).map(async (e) => {
    const s = await getDoc(presDoc(e.id, state.user.uid)).catch(() => null);
    if (!s) return;
    if (s.exists()) myPres[e.id] = s.data();
  }));
  const dans30j = new Date(now.getTime() + 30 * 86400e3);
  const aRepondreL = futurs.slice(0, 12).filter((e) => doitRepondre(e) && (!myPres[e.id] || myPres[e.id].reponse === 'peut') && toDate(e.debut) < dans30j);
  const aRepondre = aRepondreL.length;
  const prenom = esc((state.profil && state.profil.nom || '').split(' ')[0]);
  const nbSorties = futurs.filter((e) => typeDe(e) === 'sortie').length;
  const nbEntr = futurs.filter((e) => typeDe(e) === 'entrainement' && toDate(e.debut) < new Date(now.getTime() + 30 * 86400e3)).length;
  const nbEvt = futurs.filter((e) => typeDe(e) === 'evenement').length;
  let nbReunions = null, nbDemandes = null;
  resumes.evts = Object.fromEntries(futurs.map((e) => [e.id, e]));
  resumes.pres = myPres;
  resumes.listes = {
    sortie: futurs.filter((e) => typeDe(e) === 'sortie'),
    entrainement: futurs.filter((e) => typeDe(e) === 'entrainement' && toDate(e.debut) < new Date(now.getTime() + 30 * 86400e3)),
    evenement: futurs.filter((e) => typeDe(e) === 'evenement'),
    repondre: aRepondreL
  };
  // Réunions : le bureau les voit toutes ; chacun voit celles où il est convoqué, et peut répondre depuis l'accueil.
  const toutesReu = (await getDocs(query(collection(db, 'reunions'), orderBy('debut'))).catch(() => ({ docs: [] }))).docs.map((x) => ({ id: x.id, ...x.data() })).filter((x) => toDate(x.debut) >= now);
  const mesConvocs = toutesReu.filter(estConvoque);
  const mesTachesOrga = (await Promise.all([where('qui', '==', state.user.uid), where('gens', 'array-contains', state.user.uid)].map((w) => getDocs(query(collection(db, 'taches'), w)).catch(() => ({ docs: [] }))))).flatMap((x) => x.docs).filter((d, i, a) => a.findIndex((y) => y.id === d.id) === i).map((d) => ({ id: d.id, ...d.data() })).filter((t) => gensDe(t).includes(state.user.uid)).filter((t) => t.statut !== 'fait').sort((a, b) => String(a.echeance || '9').localeCompare(String(b.echeance || '9')));
  const mesRepReu = {};
  await Promise.all(mesConvocs.slice(0, 6).map(async (r) => { const x = await getDoc(doc(db, 'reunions', r.id, 'reponses', state.user.uid)).catch(() => null); if (x && x.exists()) mesRepReu[r.id] = x.data().vient; }));
  resumes.reunionsParId = Object.fromEntries(toutesReu.map((r) => [r.id, r]));
  // En-tête : prochaine sortie, prochain entraînement et prochaine réunion, du plus proche au plus lointain.
  const extDe = (re) => futurs.find((e) => e.externe && re.test(e.agenda || ''));
  const plusTot = (...l) => l.filter(Boolean).sort((p, q) => toDate(p.debut) - toDate(q.debut))[0];
  const pSortie = plusTot(futurs.find((e) => e.type === 'sortie'), extDe(/sortie/i));
  const pEntr = plusTot(futurs.find((e) => e.type === 'entrainement'), extDe(/entra[iî]n/i));
  const pReu = plusTot(isBureau() ? toutesReu[0] : mesConvocs[0], extDe(/r[ée]union/i));
  const prochains = [[pSortie, '🚌', 'Prochaine sortie :'], [pEntr, '👟', 'Prochain entraînement :'], [pReu, '📣', 'Prochaine réunion :']]
    .filter(([e]) => e).map(([e, ico, lib]) => ({ ico, lib, titre: e.titre, d: toDate(e.debut), journee: e.journee })).sort((p, q) => p.d - q.d);
  if (isBureau()) {
    resumes.reunions = toutesReu;
    nbReunions = resumes.reunions.length;
  }
  if (isPresidente()) nbDemandes = (await getDocs(query(collection(db, 'users'), where('statut', '==', 'en_attente')))).size;
  const extra = nbDemandes ? `<a class="alerte" href="#membres">🙋 ${nbDemandes} demande${nbDemandes > 1 ? 's' : ''} d'accès en attente de validation →</a>` : '';
  const tile = (couleur, emoji, n, label, href) => (href.startsWith('#') ? `<a class="tile" href="${href}">` : `<button class="tile" data-action="resume" data-k="${href}">`) + `<span class="ico c-${couleur}" aria-hidden="true">${emoji}</span><span class="tile-txt"><strong>${esc(n)}</strong><span>${esc(label)}</span></span>${href.startsWith('#') ? '</a>' : '</button>'}`;
  const groupe = [];
  // Accueil (demande de Rémi) : sorties et entraînements en petit, événements en grand, et le rendez-vous le plus proche mis en évidence.
  const prochainDe = (t) => futurs.find((e) => typeDe(e) === t && (t !== 'entrainement' || toDate(e.debut) < new Date(now.getTime() + 30 * 86400e3)));
  const voitDanse = voitTout() || isParent();
  const proch = { sortie: voitDanse ? prochainDe('sortie') : null, entrainement: voitDanse ? prochainDe('entrainement') : null, evenement: prochainDe('evenement') };
  const leProche = Object.entries(proch).filter(([, e]) => e).sort((x, y) => toDate(x[1].debut) - toDate(y[1].debut))[0];
  const kProche = leProche ? leProche[0] : '';
  const quand = (e) => { const d = toDate(e.debut); return compteRebours(d).replace(/<[^>]+>/g, '') || fmtDate(d); };
  const tuile = (cls, couleur, emoji, n, label, k, e) => `<button class="tile ${cls}${k === kProche ? ' proche' : ''}" data-action="resume" data-k="${k}">${k === kProche ? '<span class="tile-proche">⏰ Le plus proche</span>' : ''}<span class="ico c-${couleur}" aria-hidden="true">${emoji}</span><span class="tile-txt"><strong>${esc(n)}</strong><span>${esc(label)}</span>${e ? `<em class="tile-next">${esc(e.titre)} · ${esc(quand(e))}</em>` : ''}</span></button>`;
  // Présences à confirmer en grand et brillant, à la place des événements (demande de Rémi).
  groupe.push(aRepondre ? tuile('grand brillant-confirmer', 'rouge', '✋', aRepondre, 'présence' + (aRepondre > 1 ? 's' : '') + ' à confirmer', 'repondre', aRepondreL[0])
    : tuile('grand tout-confirme', 'vert', '✅', '0', 'présence à confirmer : vous avez répondu à tout 👍', 'repondre'));
  groupe.push(tuile('mini', 'or', '🎉', nbEvt, 'événement' + (nbEvt > 1 ? 's' : '') + ' à venir', 'evenement', kProche === 'evenement' ? proch.evenement : null));
  if (voitDanse) {
    groupe.push(tuile('mini', 'bleu', '🚌', nbSorties, 'sortie' + (nbSorties > 1 ? 's' : '') + ' à venir', 'sortie', kProche === 'sortie' ? proch.sortie : null));
    groupe.push(tuile('mini', 'vert', '👟', nbEntr, 'entraînement' + (nbEntr > 1 ? 's' : '') + ' ce mois-ci', 'entrainement', kProche === 'entrainement' ? proch.entrainement : null));
  }
  const bureau = [];
  if (nbReunions !== null) bureau.push(tile('violet', '📣', nbReunions, 'réunion' + (nbReunions > 1 ? 's' : '') + ' à venir', 'reunions'));
  if (nbDemandes !== null) bureau.push(tile(nbDemandes ? 'rouge' : 'vert', '🙋', nbDemandes, 'demande' + (nbDemandes > 1 ? 's' : '') + ' d’accès', '#membres'));
  if (isBureau()) bureau.push(tile('or', '🗂️', 'Drive', 'documents du bureau', '#bureau'));
  const autres = [];
  if (isEntraineur()) autres.push(tile('rouge', '🎯', 'Mémo', 'danses et placements', '#entraineur'));
  autres.push(tile('violet', '👕', 'Je commande un vêtement des Bergers', 'sweat, t-shirt… à votre nom', '#vetements'));
  if (voitCommissions() && !isBureau()) autres.push(tile('violet', '🧩', mesCommissions().length, 'commission' + (mesCommissions().length > 1 ? 's' : ''), '#commissions'));
  const finSemaine = new Date(debutJour(now).getTime() + 7 * 86400e3);
  const semaine = futurs.filter((e) => toDate(e.debut) < finSemaine);
  const jours = [];
  semaine.forEach((e) => {
    const d = toDate(e.debut);
    const cle = debutJour(d).getTime();
    let j = jours.find((x) => x.cle === cle);
    if (!j) { j = { cle, d, evts: [] }; jours.push(j); }
    j.evts.push(e);
  });
  const nomJour = (d) => {
    const n = Math.round((debutJour(d) - debutJour(now)) / 86400e3);
    return n <= 0 ? 'Aujourd’hui' : n === 1 ? 'Demain' : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  };
  const ligneRdv = (e) => {
    const mine = myPres[e.id];
    const attente = doitRepondre(e) && !mine;
    const ligne = `<button class="rdv t-${esc(e.type)}${brille(e)}"${extStyle(e)} data-action="resume-evt" data-id="${esc(e.id)}"><span class="rdv-h">${e.journee ? 'Journée' : fmtHeure(toDate(e.debut))}</span><span class="rdv-t">${esc(e.titre)}</span>${attente && !peutRepondre(e) ? '<span class="rdv-a">✋ À répondre</span>' : ''}</button>`;
    return (peutRepondre(e) ? `<div class="rdv-ligne">${ligne}${boutonsPresence(e.id, mine)}</div>` : ligne) + zoneEnfants(e);
  };
  layout('Accueil', `
    <section class="hero${{ noel: ' hero-noel', nouvelan: ' hero-nouvelan' }[themeDuJour()] || ''}">${decorSaison()}
      <div class="hero-txt">
        <p class="hero-date">${esc(now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
        <h2>Bonjour ${prenom} ! <span class="coucou" aria-hidden="true">👋</span></h2>
        ${prochains.length ? `<ul class="hero-prochains">${prochains.map((x) => `<li><span class="hp-l">${x.ico} ${x.lib}</span> <b>${esc(x.titre)}</b>, ${esc(fmtDate(x.d))}${x.journee ? '' : ' à ' + fmtHeure(x.d)}</li>`).join('')}</ul>` : '<p>Rien de prévu pour le moment.</p>'}
        ${messageSaison()}
        <div class="hero-roles">${roleBadgesCourts(roles()) || (isOwner() ? '<span class="role r-presidente"><i>🔑</i>Administrateur</span>' : '')}</div>
      </div>
      <span class="logo-anneau hero-anneau r-${esc(roleFort())}"><img class="hero-logo" src="/logo.png" alt="Logo des Bergers du Seignanx"></span>
    </section>
    ${state.profil && state.profil.statut === 'actif' ? carteNotifs(true) : ''}
    ${isPresidence() ? '<button class="raccourci-unique" data-action="ajout-rapide"><span aria-hidden="true">➕</span> J’ajoute un entraînement, un événement ou une réunion</button>' : ''}
    ${extra}
    ${mesTachesOrga.length ? `<section class="bloc"><h3 class="bloc-titre">📋 Mes tâches à faire</h3><div class="liste">${mesTachesOrga.slice(0, 8).map((t) => `<a class="item" href="#projet/${encodeURIComponent(t.evId)}"><div class="grow"><b>${esc(t.titre)}</b><div class="muted">${esc(t.evTitre || '')}${t.echeance ? ' · avant le ' + esc(fmtDate(new Date(t.echeance + 'T12:00:00'))) : ''} · ${libStatut(t.statut)}</div></div><span class="fleche">→</span></a>`).join('')}</div></section>` : ''}
    ${mesConvocs.length ? `<section class="bloc convocs-accueil"><h3 class="bloc-titre">📨 Vous êtes convoqué(e)</h3>${mesConvocs.slice(0, 6).map((r) => { const dd = toDate(r.debut), v = mesRepReu[r.id];
      return `<div class="convoc-ligne"><div class="date t-reunion"><b>${dd.getDate()}</b><small>${fmtMois(dd)}</small></div><div class="grow"><b>${esc(r.titre)}</b><span class="muted">${esc(fmtDate(dd))}, ${fmtHeure(dd)}${r.lieu ? ' · ' + esc(r.lieu) : ''}</span>
        <div class="row wrap"><button class="btn petit rep-oui ${v === true ? 'on' : ''}" data-action="reunion" data-id="${esc(r.id)}" data-v="1">✅ Je viens</button><button class="btn petit rep-non ${v === false ? 'on' : ''}" data-action="reunion" data-id="${esc(r.id)}" data-v="0">❌ Je ne viens pas</button>${r.lettre ? `<button class="btn petit secondaire" data-action="voir-lettre" data-id="${esc(r.id)}">📄 La lettre</button>` : ''}</div></div></div>`; }).join('')}</section>` : ''}
    <section class="bloc"><h3 class="bloc-titre">📅 Cette semaine <a class="voir" href="#agenda">Tout l’agenda →</a></h3>
    ${jours.length ? `<div class="semaine-liste">${jours.map((j) => `<div class="sj"><div class="sj-nom${Math.round((debutJour(j.d) - debutJour(now)) / 86400e3) <= 0 ? ' auj' : ''}">${esc(nomJour(j.d))}</div>${j.evts.map(ligneRdv).join('')}</div>`).join('')}</div>` : '<div class="vide">🌿 Rien de prévu cette semaine. Profitez-en pour réviser vos pas !</div>'}
    </section>
    <section class="bloc"><h3 class="bloc-titre">🗓️ Agenda du groupe</h3><div class="tiles tiles-groupe">${groupe.join('')}</div></section>
    ${autres.length ? `<section class="bloc"><h3 class="bloc-titre">⭐ Mes espaces</h3><div class="tiles">${autres.join('')}</div></section>` : ''}
    ${bureau.length ? `<section class="bloc"><h3 class="bloc-titre">🏛️ Bureau</h3><div class="tiles">${bureau.join('')}</div></section>` : ''}
  `);
}

let agendaFiltre = 'tout';
let agendaPasses = false;
let agendaVue = localStorage.getItem('agendaVue') || 'semaine';
let agendaRef = new Date();
let agendaJour = null;
const debutJour = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const memeJour = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const lundi = (d) => { const x = debutJour(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const plusJours = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// Un événement est dans la journée s'il commence ce jour-là ou s'il s'étend dessus.
function evtsDuJour(evts, jour) {
  const j0 = debutJour(jour).getTime(), j1 = j0 + 86400e3;
  return evts.filter((e) => {
    const d = toDate(e.debut); if (!d) return false;
    const f = toDate(e.fin);
    const fin = f && f > d ? f.getTime() : d.getTime() + 1;
    return d.getTime() < j1 && fin > j0;
  }).sort((a, b) => toDate(a.debut) - toDate(b.debut));
}
const surPlusieursJours = (e) => { const d = toDate(e.debut), f = toDate(e.fin); return !!(f && d && !memeJour(d, f) && f - d > 3600e3); };
function chipEvt(e, mine, compact) {
  const d = toDate(e.debut);
  const long = surPlusieursJours(e);
  const heure = e.journee || long ? '' : fmtHeure(d);
  const attente = doitRepondre(e) && !mine;
  const ok = mine && mine.reponse === 'oui';
  return `<button class="ev-chip t-${esc(e.type)}${long ? ' bandeau' : ''}${brille(e)}"${extStyle(e)} data-action="open-event" data-id="${esc(e.id)}" title="${esc(e.titre)}">
    ${heure ? `<span class="h">${heure}</span>` : ''}<span class="t">${attente ? '✋ ' : ok ? '✅ ' : ''}${esc(e.titre)}</span>${!compact && e.lieu ? `<span class="l">📍 ${esc(e.lieu)}</span>` : ''}
  </button>`;
}

async function screenAgenda() {
  // Filtre : un type (les agendas reliés nommés « entraînement » / « sortie » comptent aussi), ou un agenda relié (ag:<clé>).
  const tous = (await loadEvents()).filter((e) => agendaFiltre === 'tout' || (agendaFiltre.startsWith('ag:') ? e.key === agendaFiltre.slice(3) : e.type === agendaFiltre || genreExt(e) === agendaFiltre));
  const auj = new Date();
  let debut, fin, titre;
  if (agendaVue === 'mois') {
    const m0 = new Date(agendaRef.getFullYear(), agendaRef.getMonth(), 1);
    debut = lundi(m0);
    const m1 = new Date(agendaRef.getFullYear(), agendaRef.getMonth() + 1, 0);
    fin = plusJours(lundi(m1), 7);
    titre = m0.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  } else if (agendaVue === 'semaine') {
    debut = lundi(agendaRef);
    fin = plusJours(debut, 7);
    const f = plusJours(debut, 6);
    titre = `Du ${debut.getDate()} ${debut.getMonth() !== f.getMonth() ? fmtMois(debut) + ' ' : ''}au ${f.getDate()} ${fmtMois(f)} ${f.getFullYear()}`;
  }
  // Mes réponses, seulement pour ce qui est affiché.
  const now = new Date(Date.now() - 6 * 3600e3);
  const visibles = agendaVue === 'liste'
    ? tous.filter((e) => (agendaPasses ? toDate(e.debut) < now : toDate(e.debut) >= now))
    : tous.filter((e) => { const d = toDate(e.debut), f = toDate(e.fin) || d; return d < fin && f >= debut; });
  if (agendaVue === 'liste' && agendaPasses) visibles.reverse();
  const myPres = {};
  {
    await Promise.all(visibles.filter(peutRepondre).slice(0, 40).map(async (e) => {
      const s = await getDoc(presDoc(e.id, state.user.uid)).catch(() => null);
      if (!s) return;
      if (s.exists()) myPres[e.id] = s.data();
    }));
  }

  let gcal = '';
  if (isBureau()) {
    const cfg = await getDoc(doc(db, 'config', 'agenda')).catch(() => null);
    const derniere = cfg && cfg.exists() ? toDate(cfg.data().derniereSynchro) : null;
    gcal = `<span class="synchro">🔄 Synchronisé avec l’agenda Google toutes les 5 min${derniere ? ' · dernière synchro ' + derniere.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>`;
  }

  let vue = '';
  if (agendaVue === 'semaine') {
    vue = `<div class="semaine">${Array.from({ length: 7 }, (_, i) => {
      const j = plusJours(debut, i);
      const l = evtsDuJour(visibles, j);
      return `<div class="jour${memeJour(j, auj) ? ' auj' : ''}${j < debutJour(auj) ? ' passe' : ''}">
        <div class="jour-tete"><small>${esc(fmtJour(j))}.</small> <b>${j.getDate()}</b> <small>${esc(fmtMois(j))}</small></div>
        <div class="jour-evts">${l.map((e) => chipEvt(e, myPres[e.id])).join('') || '<span class="rien">Rien de prévu</span>'}</div>
      </div>`;
    }).join('')}</div>`;
  } else if (agendaVue === 'mois') {
    const nb = Math.round((fin - debut) / 86400e3);
    const cases = Array.from({ length: nb }, (_, i) => {
      const j = plusJours(debut, i);
      const l = evtsDuJour(visibles, j);
      const hors = j.getMonth() !== agendaRef.getMonth();
      const choisi = agendaJour && memeJour(j, agendaJour);
      return `<div class="case${hors ? ' hors' : ''}${memeJour(j, auj) ? ' auj' : ''}${choisi ? ' choisi' : ''}" data-action="jour" data-jour="${j.getTime()}">
        <span class="num">${j.getDate()}</span>
        <div class="case-evts">${l.slice(0, 3).map((e) => chipEvt(e, myPres[e.id], true)).join('')}${l.length > 3 ? `<span class="plus">+${l.length - 3} autre${l.length > 4 ? 's' : ''}</span>` : ''}</div>
        <div class="points">${l.slice(0, 4).map((e) => `<i class="t-${esc(e.type)}${brille(e)}"${extStyle(e)}></i>`).join('')}</div>
      </div>`;
    }).join('');
    const jourChoisi = agendaJour || (auj.getMonth() === agendaRef.getMonth() ? auj : null);
    const lj = jourChoisi ? evtsDuJour(visibles, jourChoisi) : [];
    vue = `<div class="mois"><div class="mois-tete">${['Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.', 'Dim.'].map((x) => `<span>${x}</span>`).join('')}</div><div class="mois-grille">${cases}</div></div>
      ${jourChoisi ? `<div class="jour-detail"><strong class="card-titre">${esc(fmtDate(jourChoisi))}</strong>${lj.length ? `<div class="grid-events">${lj.map((e) => eventCard(e, myPres[e.id])).join('')}</div>` : '<span class="muted">Rien de prévu ce jour-là.</span>'}</div>` : ''}`;
  } else {
    vue = `${visibles.length ? `<div class="grid-events">${visibles.slice(0, 60).map((e) => eventCard(e, myPres[e.id])).join('')}</div>` : '<div class="vide">Aucun événement.</div>'}
      <button class="btn secondaire petit" data-action="passes">${agendaPasses ? 'Voir les événements à venir' : 'Voir les événements passés'}</button>`;
  }

  const chips = [['tout', 'Tout'], ['sortie', '🚌 Sorties'], ['entrainement', '👟 Entraînements'], ['evenement', '🎉 Événements'], ];
  // Les agendas Sorties / Entraînements / Événements sont rangés sous les boutons de type : pas de doublon.
  const chipsAgendas = agendasExt.liste.filter((a) => !genreAgenda(a.nom, a.genre)).map((a) => `<button class="leg leg-ag ${agendaFiltre === 'ag:' + a.key ? 'on' : ''}" style="--ext:${esc(a.couleur || '#5b8def')}" data-action="filtre" data-id="ag:${esc(a.key)}">📅 ${esc(a.nom)}</button>`).join('');
  const reglages = await reglagesAgendas();
  // Résumé du mois affiché, lisible d'un coup d'œil (pour tout le monde).
  const mRef = agendaVue === 'liste' ? auj : agendaRef;
  const m0 = new Date(mRef.getFullYear(), mRef.getMonth(), 1), m1 = new Date(mRef.getFullYear(), mRef.getMonth() + 1, 1);
  // Les rendez-vous déjà passés du mois en cours sont retirés (demande de Rémi) ; un mois passé reste affiché en entier.
  const depuis = m1 > debutJour(auj) && m0 < debutJour(auj) ? debutJour(auj) : m0;
  const duMois = tous.filter((e) => { const d = toDate(e.debut); return d >= depuis && d < m1; });
  resumes.evts = { ...resumes.evts, ...Object.fromEntries(duMois.map((e) => [e.id, e])) };
  const nomMois = m0.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const compte = (t) => duMois.filter((e) => e.type === t || genreExt(e) === t).length;
  const resumeMois = `<section class="bloc resume-mois"><h3 class="bloc-titre">🗒️ En ${esc(nomMois)}${depuis > m0 ? ' · à venir' : ''}</h3>
    <div class="rm-totaux">${[['sortie', '🚌', 'sortie'], ['entrainement', '👟', 'entraînement'], ['evenement', '🎉', 'événement']].map(([t, i, l]) => { const n = compte(t); return n ? `<span class="pill t-${t}">${i} ${n} ${l}${n > 1 ? 's' : ''}</span>` : ''; }).join('')}${duMois.length ? `<span class="pill">${duMois.length} rendez-vous en tout</span>` : ''}</div>
    ${duMois.length ? `<div class="rm-liste">${duMois.map((e) => { const d = toDate(e.debut), passe = d < debutJour(auj);
      return `<button class="rm-ligne${passe ? ' passe' : ''}" data-action="resume-evt" data-id="${esc(e.id)}"><span class="rm-j">${esc(fmtJour(d))} <b>${d.getDate()}</b></span><span class="rm-pt t-${esc(e.type)}${brille(e)}"${extStyle(e)}></span><span class="rm-t">${e.externe ? '📅' : TYPE_EMOJI[e.type] || ''} ${esc(e.titre)}</span><span class="rm-h">${e.journee ? 'journée' : fmtHeure(d)}</span></button>`; }).join('')}</div>` : `<p class="muted">${depuis > m0 ? 'Plus rien de prévu d’ici la fin du mois.' : 'Rien de prévu ce mois-ci.'}</p>`}
  </section>`;
  layout('Agenda', `
    <section class="module-tete">
      <span class="surtitre">Module</span>
      <h2>Agenda des Bergers</h2>
      <p>${voitTout() || isParent() ? 'Sorties, entraînements et événements du groupe' : 'Les événements de l’association'}. Touchez un rendez-vous pour voir le détail et dire si vous venez.</p>
      <div class="row wrap">${isSecretariat() || hasRole('entraineur') ? `<a class="btn petit" href="#editer">➕ ${isSecretariat() ? 'Nouvel événement' : 'Nouvel entraînement'}</a>` : ''}${agendasExt.liste.some(peutModifierAgenda) ? '<button class="btn petit secondaire" data-action="ext-ajouter">📅 Ajouter dans un autre agenda</button>' : ''}${gcal}</div>
    </section>
    <section class="cal">
      <div class="cal-barre">
        <h3>${agendaVue === 'liste' ? (agendaPasses ? 'Événements passés' : 'À venir') : esc(titre.charAt(0).toUpperCase() + titre.slice(1))}</h3>
        ${agendaVue !== 'liste' ? '<button class="nav-btn auj-btn" data-action="cal-nav" data-d="0">Aujourd’hui</button>' : ''}
        <div class="cal-actions">
          ${agendaVue !== 'liste' ? '<button class="nav-btn" data-action="cal-nav" data-d="-1" aria-label="Précédent">‹</button>' : ''}
          <div class="seg">${[['semaine', 'Semaine'], ['mois', 'Mois'], ['liste', 'Liste']].map(([v, l]) => `<button class="${agendaVue === v ? 'on' : ''}" data-action="vue" data-v="${v}">${l}</button>`).join('')}</div>
          ${agendaVue !== 'liste' ? '<button class="nav-btn" data-action="cal-nav" data-d="1" aria-label="Suivant">›</button>' : ''}
        </div>
      </div>
      <div class="legende" ${voitTout() || isParent() || agendasExt.liste.length ? '' : 'hidden'}>${chips.map(([id, l]) => `<button class="leg ${id !== 'tout' ? 't-' + id : ''} ${agendaFiltre === id ? 'on' : ''}" data-action="filtre" data-id="${id}">${l}</button>`).join('')}${chipsAgendas}</div>
      ${vue}
    </section>
    ${resumeMois}
    ${reglages}
  `);
  brancherReglagesAgendas();
}

async function screenEvenement(id) {
  // Rendez-vous d'un autre agenda Google (lien d'une notification) : l'agenda, avec sa fiche ouverte.
  if (String(id).startsWith('x~')) {
    await screenAgenda();
    const e = (await loadAgendasExt()).evts.find((x) => x.id === id);
    if (e) ouvrirExt(e); else toast('Ce rendez-vous n’existe plus.');
    return;
  }
  const snap = await getDoc(doc(db, 'evenements', id));
  if (!snap.exists()) { layout('Introuvable', '<p>Cet événement n’existe plus.</p>', { back: true }); return; }
  const e = { id, ...snap.data() }; evtCache[id] = e;
  const [pres, benev] = await Promise.all([loadSub(`evenements/${id}/presences`), loadSub(`evenements/${id}/benevoles`)]);
  const d = toDate(e.debut);
  const fin = toDate(e.fin);
  const oui = Object.values(pres).filter((p) => p.reponse === 'oui');
  const musOui = oui.filter((p) => p.categorie === 'musicien');
  const mine = pres[state.user.uid];
  const memo = (e.type !== 'evenement' && voitTout()) ? await getDoc(doc(db, 'evenements', id, 'memo', 'main')).then((x) => (x.exists() ? x.data() : null)).catch(() => null) : null;
  if (memo || isBureau() || isEntraineur() || (voitTout() && Object.values(pres).some((p) => p.enfant))) nomsAJour(pres, await loadMembres().catch(() => []));
  else if (mesEnfants().length) nomsAJour(pres, [{ ...state.profil, id: state.user.uid }]);
  const nEch = oui.filter((p) => p.categorie === 'echasses').length;
  const nSol = oui.filter((p) => p.categorie === 'sol').length;
  const avecDanseurs = (e.besoinEchasses || 0) + (e.besoinSol || 0) > 0;
  const pct = (n, b) => (b ? Math.min(100, Math.round((n / b) * 100)) : 0);
  const taches = e.taches || [];
  const mesTaches = (benev[state.user.uid] && benev[state.user.uid].taches) || [];
  const listeNoms = (rep) => Object.values(pres).filter((p) => p.reponse === rep).map((p) => esc(p.nom)).join(', ') || 'personne';

  layout(TYPES[e.type] || 'Événement', `
    <div class="card detail e-${esc(e.type)}">
      <span class="row wrap" style="gap:6px"><span class="pill t-${esc(e.type)}${brille(e)}">${TYPE_EMOJI[e.type] || ''} ${esc(TYPES[e.type] || e.type)}</span>${pillMusiciens({ ...e, id })}${pillDanse(e)}${compteRebours(d)}</span>
      <h2 style="font-size:24px">${esc(e.titre)}</h2>
      <div class="kv">
        <span>📅 Date</span><span>${esc(fmtDate(d))}${e.journee ? ', toute la journée' : ', ' + fmtHeure(d) + (fin ? ' à ' + fmtHeure(fin) : '')}</span>
        ${e.lieu ? `<span>📍 Lieu</span><span>${esc(e.lieu)}</span>` : ''}
        ${e.rdv ? `<span>⏰ Rendez-vous</span><span>${esc(e.rdv)}</span>` : ''}
        ${e.tenue ? `<span>👗 Tenue</span><span>${esc(e.tenue)}</span>` : ''}
      </div>
      ${e.description ? `<p style="margin:0;white-space:pre-line">${esc(e.description)}</p>` : ''}
      ${e.googleId ? '<span class="pill t-gcal">📅 Dans l’agenda Google des Bergers</span>' : ''}
      ${canAgenda(e.type) ? `<div class="row"><a class="btn secondaire petit" href="#editer/${esc(id)}">✏️ Modifier</a>${boutonDupliquer(e)}<button class="btn danger petit" data-action="del-event" data-id="${esc(id)}">Supprimer</button>${boutonMusiciens({ ...e, id })}</div>` : ''}
      ${e.besoinMusiciens && (isBureau() || isMusicien()) ? `<div class="row between"><span>🎵 Musiciens qui viennent</span><b>${musOui.length}</b></div>${musOui.length && isBureau() ? `<p class="muted" style="margin:0">${musOui.map((p) => esc(p.nom)).join(', ')}</p>` : ''}` : ''}
      ${isEntraineur() && e.type !== 'evenement' ? `<a class="btn petit" href="#memo/${esc(id)}">🎯 Mémo du moniteur</a>` : ''}
    </div>
    ${peutRepondre(e) ? `<div class="card"><strong class="card-titre">🙋 Ma présence${enAccompagnant(e) ? ' (accompagnant)' : ''}</strong>${enAccompagnant(e) ? MSG_ACCOMP : ''}<div class="grid2">
        ${[['oui', '✅ Présent'], ['non', '❌ Absent']].map(([r, l]) => `<button class="btn rep-${r} ${mine && mine.reponse === r ? 'on' : ''}" data-action="repondre" data-id="${esc(id)}" data-rep="${r}"${verrouille(e) ? ' disabled' : ''}>${l}</button>`).join('')}
      </div>${verrouille(e) ? `<p class="vet-info">${MSG_VERROU}</p>` : estSortie(e) && toDate(e.debut) > new Date() ? `<p class="muted" style="margin:6px 0 0">⏳ Vous pouvez répondre ou changer d’avis jusqu’au ${esc(new Date(toDate(e.debut).getTime() - VERROU_MS).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))}.</p>` : ''}${!avecDanseurs && (isBureau() || isEntraineur()) ? `<details><summary class="muted" style="cursor:pointer">Voir qui a répondu</summary>
        <p class="muted"><b>Présents :</b> ${listeNoms('oui')}</p><p class="muted"><b>Absents :</b> ${listeNoms('non')}</p></details>` : ''}</div>` : ''}
    ${mesEnfants().length ? `<div class="card">${zoneEnfants(e)}</div>` : ''}
    ${zoneManuels(e) ? `<div class="card">${zoneManuels(e)}</div>` : ''}
    ${memo && ((memo.danses || []).length || memo.note) ? `<div class="card memo-vue"><strong class="card-titre">🎯 Programme du moniteur</strong>${memo.note ? `<p style="margin:0;white-space:pre-line">${esc(memo.note)}</p>` : ''}
      ${(memo.danses || []).map((d, i) => `<div class="memo-danse"><b>${i + 1}. ${esc(d.nom)}${d.genre === 'echasses' ? ' · 🦩 Échasses' : d.genre === 'sol' ? ' · 💃 Au sol' : d.genre === 'mixte' ? ' · 👟 Mixte échasses + sol (au sol)' : ''}</b>${d.notes ? `<span class="muted">${esc(d.notes)}</span>` : ''}${formationHtml(d, (u) => nomCourt(pres[u]) || nomsDuMemo(memo)[u] || SANS_NOM, (u) => ((pres[u] || {}).categorie === 'echasses' ? '🦩' : (pres[u] || {}).categorie === 'sol' ? '💃' : '🙂')) || ((d.danseurs || []).length ? `<span class="memo-noms">${(d.danseurs || []).map((u) => `<span class="chip-nom">${(pres[u] || {}).categorie === 'echasses' ? '🦩' : (pres[u] || {}).categorie === 'sol' ? '💃' : '🙂'} ${esc(nomCourt(pres[u]) || nomsDuMemo(memo)[u] || SANS_NOM)}</span>`).join('')}</span>` : '')}</div>`).join('')}</div>` : ''}
    ${avecDanseurs ? `<div class="card">
      <strong class="card-titre">💃 Danseurs présents</strong>
      ${e.besoinEchasses ? `<div class="row between"><span>🦩 Échasses</span><b>${nEch} / ${e.besoinEchasses}</b></div><div class="bar"><div style="width:${pct(nEch, e.besoinEchasses)}%"></div></div>` : ''}
      ${e.besoinSol ? `<div class="row between"><span>💃 Au sol</span><b>${nSol} / ${e.besoinSol}</b></div><div class="bar sol"><div style="width:${pct(nSol, e.besoinSol)}%"></div></div>` : ''}
      ${isBureau() || isEntraineur() ? `<details><summary class="muted" style="cursor:pointer">Voir qui a répondu</summary>
        <p class="muted"><b>Présents :</b> ${listeNoms('oui')}</p><p class="muted"><b>Absents :</b> ${listeNoms('non')}</p></details>` : ''}
    </div>` : ''}
    ${taches.length ? `<div class="card"><strong class="card-titre">🙌 Coups de main recherchés</strong>
      ${taches.map((t, i) => {
        const inscrits = Object.values(benev).filter((b) => (b.taches || []).includes(i));
        const moi = mesTaches.includes(i);
        const plein = !moi && t.besoin && inscrits.length >= t.besoin;
        return `<div class="row between"><div class="grow"><div>${esc(t.label)}</div><div class="muted">${inscrits.length}${t.besoin ? ' / ' + t.besoin : ''} bénévole(s)${inscrits.length ? ' : ' + inscrits.map((b) => esc(b.nom)).join(', ') : ''}</div></div>
          <button class="btn petit ${moi ? 'on' : 'secondaire'}" data-action="tache" data-id="${esc(id)}" data-i="${i}" ${plein ? 'disabled' : ''}>${moi ? '✓ Inscrit' : plein ? 'Complet' : '✋ Je m’inscris'}</button></div>`;
      }).join('')}
    </div>` : ''}
    <div id="orga-zone"></div>
  `, { back: true });
  remplirManuels();
  remplirOrga(e);
}
// ---------- Événements façon Folk'ondres : cartes J-xx, puis page de l'événement avec ses tâches (demande de Rémi) ----------
// Collection taches : { evId, evTitre, evDebut, titre, echeance 'AAAA-MM-JJ', statut, note, responsable, responsableNom,
//   gens [uids], noms {uid: nom}, parSoi [uids qui se sont proposés eux-mêmes] }. Pas de commissions : tout le monde peut prendre une tâche.
// Anciennes tâches : qui / quiNom = une seule personne.
const STATUTS = [['a_faire', '⏳ À faire'], ['en_cours', '🔧 En cours'], ['fait', '✅ Fait']];
const libStatut = (s) => (STATUTS.find((x) => x[0] === s) || STATUTS[0])[1];
const gensDe = (t) => (Array.isArray(t.gens) ? t.gens : t.qui ? [t.qui] : []);
const nomDe = (t, u) => (t.noms && t.noms[u]) || (t.qui === u ? t.quiNom : '') || '?';
const estProjet = (e) => typeDe(e) === 'evenement';
const boutonDupliquer = (e) => (['evenement', 'entrainement'].includes(typeDe(e)) && canAgenda(typeDe(e)) ? `<button class="btn secondaire petit" data-action="dupliquer" data-id="${esc(e.id)}">📄 Dupliquer</button>` : '');
// Jour, horaires et nombre de bénévoles voulus (Rémi, 15 déc.) : jour 'AAAA-MM-JJ', hDebut / hFin 'HH:MM', besoin (0 = pas de limite).
const complet = (t) => !!t.besoin && gensDe(t).length >= t.besoin;
const horaireTache = (t) => (t.hDebut ? (t.hFin ? `🕒 ${t.hDebut.replace(':', 'h')} – ${t.hFin.replace(':', 'h')}` : `🕒 à partir de ${t.hDebut.replace(':', 'h')}`) : '');
const peutTache = (t) => isSecretariat() || gensDe(t).includes(state.user.uid) || t.responsable === state.user.uid;
function etatProjet(e) {
  const d = toDate(e.debut), f = toDate(e.fin) || d, now = new Date();
  if (d && d <= now && f >= new Date(now.getTime() - 3600e3)) return { cls: 'encours', txt: 'En cours' };
  const j = d ? Math.round((debutJour(d) - debutJour(now)) / 86400e3) : 0;
  return { cls: j <= 7 ? 'bientot' : '', txt: j <= 0 ? 'Aujourd’hui' : j === 1 ? 'Demain' : 'J-' + j };
}
const datesProjet = (e) => { const d = toDate(e.debut), f = toDate(e.fin);
  return !d ? '' : f && !memeJourR(d, f) ? `du ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} au ${f.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}` : fmtDate(d) + (e.journee ? '' : ' à ' + fmtHeure(d)); };
// strict : une erreur de lecture remonte (duplication) au lieu de donner une liste vide.
async function loadTaches(evId, strict) {
  const q = evId ? query(collection(db, 'taches'), where('evId', '==', evId)) : collection(db, 'taches');
  return (await getDocs(q).catch((er) => { if (strict) throw er; return { docs: [] }; })).docs.map((d) => ({ id: d.id, ...d.data() }));
}
async function trouverProjet(id) {
  if (id.startsWith('x~')) return extParId(id) || (await loadAgendasExt(true)).evts.find((x) => x.id === id) || null;
  const s = await getDoc(doc(db, 'evenements', id)).catch(() => null);
  return s && s.exists() ? { id, ...s.data() } : null;
}

async function screenEvenements() {
  const [events, taches, besoins] = await Promise.all([loadEvents(), loadTaches(), loadBesoins()]);
  const now = new Date();
  const l = events.filter(estProjet).filter((e) => (toDate(e.fin) || toDate(e.debut)) >= new Date(now.getTime() - 6 * 3600e3));
  resumes.evts = { ...(resumes.evts || {}), ...Object.fromEntries(l.map((e) => [e.id, e])) };
  const cartes = l.map((e) => {
    const st = etatProjet(e), ts = taches.filter((t) => t.evId === e.id), reste = ts.filter((t) => t.statut !== 'fait').length;
    const type = typeDe(e);
    const bm = besoins.filter((b) => b.evId === e.id && (b.kind || 'materiel') === 'materiel' && besoinEtat(b) !== 'trouve').length, bc = besoins.filter((b) => b.evId === e.id && b.kind === 'courses' && besoinEtat(b) !== 'trouve').length;
    return `<a class="projet-carte t-${type}" href="#projet/${encodeURIComponent(e.id)}">
      <div class="pc-haut"><span class="pc-emoji" aria-hidden="true">${TYPE_EMOJI[type] || '🎉'}</span><span class="pc-jx ${st.cls}">${st.txt}</span></div>
      <strong class="pc-titre">${esc(e.titre)}</strong>
      <span class="muted">${esc(datesProjet(e))}${e.lieu ? ' · ' + esc(e.lieu) : ''}</span>
      <span class="pc-bas"><span class="pc-taches${reste ? '' : ' ok'}">📋 ${ts.length ? (reste ? reste + ' tâche' + (reste > 1 ? 's' : '') + ' à faire' : 'Tout est fait 🎉') : 'Aucune tâche'}</span>${bm ? `<span class="pc-taches">🚚 ${bm}</span>` : ''}${bc ? `<span class="pc-taches">🛒 ${bc}</span>` : ''}<span class="fleche" aria-hidden="true">→</span></span></a>`;
  }).join('');
  layout('Événements', `
    ${pageHead('Bergers du Seignanx', '🎉', 'Événements Bergers', 'Touchez un événement pour voir ses tâches, le matériel à trouver et la liste de courses. Chacun peut dire « C’est moi ! » ou « Je m’en occupe ».',
      canAgenda('evenement') ? '<div class="row wrap"><a class="btn" href="#editer/nouveau-evenement">➕ Nouvel événement</a><button class="btn secondaire" data-action="dupliquer">📄 Dupliquer un événement</button></div>' : '')}
    ${(() => { const ids = new Set(l.map((e) => e.id)), act = besoins.filter((b) => ids.has(b.evId) && besoinEtat(b) !== 'trouve'); const nm = act.filter((b) => (b.kind || 'materiel') === 'materiel').length, nc = act.filter((b) => b.kind === 'courses').length;
      return nm + nc || canTreso() ? `<div class="bes-tuiles"><div class="bes-tuile${nm ? '' : ' zero'}"><span>🚚</span><b>${nm || '✓'}</b><small>Matériel à trouver</small></div><div class="bes-tuile${nc ? '' : ' zero'}"><span>🛒</span><b>${nc || '✓'}</b><small>Liste de courses</small></div></div>` : ''; })()}
    ${cartes ? `<div class="projets-grille">${cartes}</div>` : '<div class="vide">🌿 Aucun événement à venir pour le moment.</div>'}`);
}

// ---------- Matériel et liste de courses des événements (comme Folk'ondres, demande de Rémi) ----------
// Collection besoins {evId, kind:'materiel'|'courses', nom, qte, magasin, note, takers{uid:{nom, at, statut:'encours'|'trouve', ou}}}.
// La présidence et la vice-présidence ajoutent, modifient et suppriment ; tout le monde peut dire « Je m'en occupe » puis « Trouvé / Acheté ».
const BES = {
  materiel: { titre: '🚚 Besoins en matériel', ico: '🚚', mot: 'Matériel', ajout: '+ Ajouter un besoin', st: { afaire: ['À trouver', 'rouge'], encours: ['En cours', 'orange'], trouve: ['Trouvé', 'vert'] }, ex: 'Ex. Tables pliantes, sono, barnum…', fini: 'trouvé' },
  courses: { titre: '🛒 Liste de courses', ico: '🛒', mot: 'Article', ajout: '+ Ajouter un article', st: { afaire: ['À acheter', 'rouge'], encours: ['En cours', 'orange'], trouve: ['Acheté', 'vert'] }, ex: 'Ex. Gobelets, farine, sacs poubelle…', fini: 'acheté' }
};
const besoinEtat = (x) => { const tk = Object.values(x.takers || {}); return tk.some((t) => t.statut === 'trouve') ? 'trouve' : tk.length ? 'encours' : 'afaire'; };
// Commission Événementiel : gère aussi le matériel et les courses des événements (Rémi, 20 déc.).
// Son dossier (id Drive) est retenu dans besoinsConf/main par la présidence ou la trésorière, comme pour les costumes.
let commEvt = null;
const estCommEvt = (t) => /[ée]v[ée]nement/i.test(t || '');
async function chargerCommEvt() {
  if (commEvt !== null) return commEvt;
  const s = await getDoc(doc(db, 'besoinsConf', 'main')).catch(() => null);
  commEvt = (s && s.exists() && s.data().comm) || '';
  if (!commEvt && canTreso()) {
    const c = listeCommissions(await chargerDrive().catch(() => null)).find((x) => estCommEvt(x.titre));
    if (c) { commEvt = c.id; setDoc(doc(db, 'besoinsConf', 'main'), { comm: c.id }).catch(() => {}); }
  }
  return commEvt;
}
async function loadBesoins(evId, strict) {
  await chargerCommEvt();
  const s = await getDocs(evId ? query(collection(db, 'besoins'), where('evId', '==', evId)) : collection(db, 'besoins')).catch((er) => { if (strict) throw er; return { docs: [] }; });
  return s.docs.map((d) => ({ id: d.id, ...d.data() }));
}
// Trésorière : peut aussi ajouter et gérer le matériel et la liste de courses, demande de Rémi (8 déc.).
const gereBes = () => canTreso() || (!!commEvt && mesCommissions().includes(commEvt));
function blocBesoins(kind, liste) {
  const K = BES[kind], moi = state.user.uid, ordre = { afaire: 0, encours: 1, trouve: 2 };
  const l = liste.filter((x) => (x.kind || 'materiel') === kind).sort((a, b) => ordre[besoinEtat(a)] - ordre[besoinEtat(b)] || String(a.nom).localeCompare(String(b.nom), 'fr'));
  const reste = l.filter((x) => besoinEtat(x) !== 'trouve').length;
  const ligne = (x) => {
    const et = besoinEtat(x), [lib, coul] = K.st[et], tk = Object.entries(x.takers || {}), mien = (x.takers || {})[moi];
    return `<div class="bes-ligne bes-${et}">
      <div class="bes-haut"><span class="bes-st ${coul}">${lib}</span><b class="grow">${esc(x.nom)}${x.qte ? ` <span class="bes-qte">× ${esc(x.qte)}</span>` : ''}</b>${gereBes(kind) ? `<button class="lien" data-bes-edit="${esc(x.id)}" aria-label="Modifier">✎</button>` : ''}</div>
      ${x.magasin ? `<div class="muted">🏪 ${esc(x.magasin)}</div>` : ''}${x.note ? `<div class="muted">📝 ${esc(x.note)}</div>` : ''}
      ${tk.length ? `<div class="tc-chips">${tk.map(([u, t]) => `<span class="chip-pers${u === moi ? ' moi' : ''}">${t.statut === 'trouve' ? '✅' : '🙋'} ${esc(t.nom || '?')}${t.ou ? ` · 📍 ${esc(t.ou)}` : ''}</span>`).join('')}</div>` : ''}
      <div class="bes-actions">${!mien ? (et === 'trouve' ? '' : `<button class="chip-moi" data-bes-moi="${esc(x.id)}">🙋 Je m’en occupe</button>`)
        : `${mien.statut !== 'trouve' ? `<button class="btn petit" data-bes-ok="${esc(x.id)}">✅ ${K.st.trouve[0]}</button>` : `<button class="lien" data-bes-moi="${esc(x.id)}">↺ Pas encore ${K.fini}</button>`}<button class="lien" data-bes-retirer="${esc(x.id)}">Me retirer</button>`}</div>
    </div>`;
  };
  return `<section class="bloc bes-bloc bes-${kind}"><div class="row between wrap"><h3 class="bloc-titre">${K.titre}</h3><div class="row wrap" style="gap:8px"><span class="chip-nom">${l.length ? (reste ? `${reste} ${kind === 'courses' ? 'à acheter' : 'à trouver'}` : '🎉 Tout est ' + K.fini) : 'Vide'}</span>${gereBes(kind) ? `<button class="btn petit" data-bes-ajout="${kind}">${K.ajout}</button>` : ''}</div></div>
    ${l.length ? `<div class="bes-liste">${l.map(ligne).join('')}</div>` : `<div class="vide">${kind === 'courses' ? '🛒 Rien sur la liste pour l’instant.' : '🚚 Aucun besoin en matériel pour l’instant.'}${gereBes(kind) ? ` Ajoutez-en avec « ${K.ajout} ».` : ''}</div>`}</section>`;
}
function formBesoin(kind, evId, x) {
  const K = BES[kind];
  fenetre(x ? `✎ Modifier : ${x.nom}` : K.ajout.replace('+ ', '➕ '), `<form id="form-besoin" class="vue-col">
    <label class="field">${K.mot}<input name="nom" required maxlength="120" value="${esc(x ? x.nom : '')}" placeholder="${K.ex}"></label>
    <label class="field">Quantité (facultatif)<input name="qte" maxlength="30" value="${esc(x ? x.qte || '' : '')}" placeholder="Ex. 10"></label>
    ${kind === 'courses' ? `<label class="field">Où l’acheter (facultatif)<input name="magasin" maxlength="120" value="${esc(x ? x.magasin || '' : '')}" placeholder="Ex. Leclerc, Metro…"></label>` : ''}
    <label class="field">Remarque (facultatif)<input name="note" maxlength="300" value="${esc(x ? x.note || '' : '')}"></label>
    <div class="row wrap"><button class="btn" type="submit">${x ? 'Enregistrer' : 'Ajouter'}</button>${x ? '<button class="btn danger" type="button" id="bes-suppr">🗑️ Supprimer</button>' : ''}</div></form>`);
  document.getElementById('form-besoin').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(ev.target).entries());
    const d = { nom: String(v.nom || '').trim(), qte: String(v.qte || '').trim(), note: String(v.note || '').trim(), magasin: String(v.magasin || '').trim(), majLe: serverTimestamp() };
    if (!d.nom) return;
    safe(async () => {
      if (x) await updateDoc(doc(db, 'besoins', x.id), d);
      else await addDoc(collection(db, 'besoins'), { ...d, evId, kind, takers: {}, par: state.user.uid, le: serverTimestamp() });
      fermerFenetre(); toast(x ? '✔ Modifié' : kind === 'courses' ? '🛒 Ajouté à la liste de courses' : '🚚 Besoin ajouté'); render();
    });
  });
  const s = document.getElementById('bes-suppr');
  if (s) s.addEventListener('click', () => { if (confirm(`Supprimer « ${x.nom} » ?`)) safe(async () => { await deleteDoc(doc(db, 'besoins', x.id)); fermerFenetre(); toast('🗑️ Supprimé'); render(); }); });
}
function brancherBesoins(liste, evId) {
  const moi = state.user.uid, parId = Object.fromEntries(liste.map((x) => [x.id, x]));
  const ecrire = (x, val, msg) => safe(async () => {
    const takers = { ...(x.takers || {}) };
    if (val) takers[moi] = { nom: String((state.profil && state.profil.nom) || '').slice(0, 80), at: new Date().toISOString(), statut: val.statut, ou: String(val.ou || '').slice(0, 120) };
    else delete takers[moi];
    await updateDoc(doc(db, 'besoins', x.id), { takers });
    toast(msg); render();
  });
  document.querySelectorAll('[data-bes-ajout]').forEach((b) => b.addEventListener('click', () => formBesoin(b.dataset.besAjout, evId)));
  document.querySelectorAll('[data-bes-edit]').forEach((b) => b.addEventListener('click', () => { const x = parId[b.dataset.besEdit]; formBesoin(x.kind || 'materiel', x.evId, x); }));
  document.querySelectorAll('[data-bes-moi]').forEach((b) => b.addEventListener('click', () => { const x = parId[b.dataset.besMoi]; confettis(b); ecrire(x, { statut: 'encours' }, `🙋 Merci ! Vous vous occupez de « ${x.nom} »`); }));
  document.querySelectorAll('[data-bes-retirer]').forEach((b) => b.addEventListener('click', () => { const x = parId[b.dataset.besRetirer]; ecrire(x, null, `Vous êtes retiré(e) de « ${x.nom} »`); }));
  document.querySelectorAll('[data-bes-ok]').forEach((b) => b.addEventListener('click', () => {
    const x = parId[b.dataset.besOk], K = BES[x.kind || 'materiel'];
    fenetre(`✅ ${x.nom} : ${K.fini} !`, `<form id="form-bes-ok" class="vue-col"><label class="field">${x.kind === 'courses' ? 'Où l’avez-vous acheté ?' : 'Où l’avez-vous trouvé (ou quelle asso) ?'} (facultatif)<input name="ou" maxlength="120" placeholder="${x.kind === 'courses' ? 'Ex. Leclerc' : 'Ex. Mairie, Comité des fêtes…'}"></label><button class="btn" type="submit">✅ C’est ${K.fini}</button></form>`);
    document.getElementById('form-bes-ok').addEventListener('submit', (ev) => { ev.preventDefault(); const ou = new FormData(ev.target).get('ou'); fermerFenetre(); confettis(document.body); ecrire(x, { statut: 'trouve', ou }, `✅ Merci ! « ${x.nom} » est ${K.fini}`); });
  }));
}

let projetFiltre = 'toutes';
async function screenProjet(id) {
  id = decodeURIComponent(id || '');
  const e = await trouverProjet(id);
  if (!e) { layout('Introuvable', '<p>Cet événement n’existe plus.</p><a class="btn" href="#evenements">← Événements</a>', { back: true }); return; }
  const [taches, besoins, tuileCaisses] = await Promise.all([loadTaches(id), loadBesoins(id), caisse.tuile(id)]);
  const membres = isSecretariat() ? (await loadMembres().catch(() => [])).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr')) : [];
  const moi = state.user.uid, st = etatProjet(e), type = typeDe(e) || 'evenement';
  const faites = taches.filter((t) => t.statut === 'fait').length;
  const filtres = [['toutes', 'Toutes', () => true], ['libres', 'À prendre', (t) => t.statut !== 'fait' && (t.besoin ? !complet(t) : !gensDe(t).length)], ['miennes', 'Les miennes', (t) => gensDe(t).includes(moi) || t.responsable === moi], ['faites', 'Faites', (t) => t.statut === 'fait']];
  if (!filtres.some((f) => f[0] === projetFiltre)) projetFiltre = 'toutes';
  const jourT = (t) => t.jour || t.echeance || '';
  const vis = taches.filter(filtres.find((f) => f[0] === projetFiltre)[2]).sort((a, b) => String(jourT(a) || '9999').localeCompare(String(jourT(b) || '9999')) || String(a.hDebut || '99').localeCompare(String(b.hDebut || '99')) || String(a.titre).localeCompare(String(b.titre), 'fr'));
  const groupes = [];
  vis.forEach((t) => { const k = jourT(t); let g = groupes.find((x) => x.k === k); if (!g) groupes.push(g = { k, l: [] }); g.l.push(t); });
  const auj = isoJour(new Date());
  const carteTache = (t) => {
    const gens = gensDe(t), jeSuis = gens.includes(moi), fait = t.statut === 'fait', droit = peutTache(t);
    return `<div class="tache-carte${fait ? ' fait' : ''}">
      <div class="tc-ligne">${droit ? `<button class="tc-case${fait ? ' on' : ''}" data-action="tache-fait" data-id="${esc(t.id)}" aria-label="${fait ? 'Remettre à faire' : 'Marquer comme faite'}">${fait ? '✔' : ''}</button>` : `<span class="tc-case${fait ? ' on' : ''}" aria-hidden="true">${fait ? '✔' : ''}</span>`}
        <div class="grow"><b class="tc-titre">${esc(t.titre)}</b>${horaireTache(t) || t.besoin ? `<div class="tc-infos">${horaireTache(t) ? `<span>${horaireTache(t)}</span>` : ''}${t.besoin ? `<span class="tc-places${complet(t) ? ' plein' : ''}">🙋 ${gens.length} / ${t.besoin} bénévole${t.besoin > 1 ? 's' : ''}${complet(t) ? ' · complet' : ` · ${t.besoin - gens.length} place${t.besoin - gens.length > 1 ? 's' : ''}`}</span>` : ''}</div>` : ''}${t.note ? `<div class="muted">📝 ${esc(t.note)}</div>` : ''}${t.statut === 'en_cours' ? '<span class="chip-nom">🔧 En cours</span>' : ''}${t.echeance && !fait && t.echeance < auj ? ' <span class="retard">⚠️ en retard</span>' : ''}</div></div>
      <div class="tc-chips">${t.responsableNom ? `<span class="chip-resp">👤 Responsable : ${esc(t.responsableNom)}</span>` : ''}
        ${gens.map((u) => `<span class="chip-pers${u === moi ? ' moi' : ''}">${esc(nomDe(t, u))}${u === moi || isSecretariat() ? `<button data-action="tache-retirer" data-id="${esc(t.id)}" data-u="${esc(u)}" aria-label="Retirer">×</button>` : ''}</span>`).join('')}
        ${fait ? '<span class="chip-fait">✔ Fait</span>' : jeSuis ? '' : complet(t) ? '<span class="chip-fait">✔ Complet</span>' : `<button class="chip-moi" data-action="tache-moi" data-id="${esc(t.id)}">${t.besoin ? '🙋 Je m’inscris' : '⭐ C’est moi !'}</button>`}</div>
      <div class="tc-actions">${jeSuis ? `<button class="lien" data-action="tache-retirer" data-id="${esc(t.id)}" data-u="${esc(moi)}">Me retirer</button>` : ''}${droit && !fait ? `<button class="lien" data-action="tache-cours" data-id="${esc(t.id)}">${t.statut === 'en_cours' ? '⏳ Remettre à faire' : '🔧 En cours'}</button>` : ''}${isSecretariat() ? `<button class="lien" data-action="tache-ajout-pers" data-id="${esc(t.id)}">+ Ajouter</button><button class="lien" data-action="tache-form" data-id="${esc(t.id)}">✎ Modifier</button>` : ''}</div>
    </div>`;
  };
  const banniere = (g) => { const d = g.k ? new Date(g.k + 'T12:00:00') : null, ok = g.l.every((t) => t.statut === 'fait');
    return `<div class="tache-jour"><div class="tj-date">${d ? `<b>${d.getDate()}</b><small>${esc(fmtMois(d))}</small>` : '<b>?</b>'}</div><div class="grow"><strong>${d ? esc(d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(/^./, (c) => c.toUpperCase())) : 'Sans date'}</strong><span>${g.l.length} tâche${g.l.length > 1 ? 's' : ''}${ok ? ' · 🎉 Tout est complet !' : ''}</span></div></div>`; };
  resumes.projet = { e, taches, membres };
  const pct = taches.length ? Math.round((faites / taches.length) * 100) : 0;
  layout('Événement', `
    <a class="retour-lien" href="#evenements">← Événements</a>
    <section class="projet-hero t-${type}">
      <div class="grow"><span class="surtitre">${type === 'sortie' ? 'Sortie' : 'Événement'} Bergers</span><h2>${esc(e.titre)}</h2>
        <div class="ph-kv"><span>📅 ${esc(datesProjet(e).replace(/^./, (c) => c.toUpperCase()))}</span>${e.lieu ? `<span>📍 ${esc(e.lieu)}</span>` : ''}${e.externe ? `<span>🗓️ ${esc(e.agenda)}</span>` : ''}</div></div>
      <span class="ph-jx ${st.cls}">${st.txt}</span>
    </section>
    <div class="row wrap projet-actions">${e.externe ? `<button class="btn secondaire petit" data-action="resume-evt" data-id="${esc(e.id)}">📄 Voir la fiche</button>` : `<a class="btn secondaire petit" href="#evenement/${esc(e.id)}">📄 Voir la fiche</a>`}${!e.externe && canAgenda(e.type) ? `<a class="btn secondaire petit" href="#editer/${esc(e.id)}">✏️ Modifier l’événement</a>` : ''}${type === 'evenement' ? boutonDupliquer(e) : ''}${isSecretariat() ? '<button class="btn petit" data-action="tache-form">➕ Ajouter une tâche</button>' : ''}</div>
    ${tuileCaisses}
    <section class="bloc">
      <div class="row between wrap"><h3 class="bloc-titre">📋 Tâches</h3><div class="row wrap" style="gap:8px"><span class="chip-nom">${faites} sur ${taches.length} faites</span>${taches.length ? '<button class="btn secondaire petit" data-action="tache-export">📊 Export Excel</button>' : ''}</div></div>
      ${taches.length ? `<div class="bar"><div style="width:${pct}%"></div></div>
      <div class="chips">${filtres.map(([k, lib, f]) => `<button class="leg ${projetFiltre === k ? 'on' : ''}" data-action="tache-filtre" data-k="${k}">${lib} (${taches.filter(f).length})</button>`).join('')}</div>` : ''}
      ${groupes.map((g) => banniere(g) + `<div class="taches-groupe">${g.l.map(carteTache).join('')}</div>`).join('') || `<div class="vide">${taches.length ? 'Aucune tâche dans ce filtre.' : '🌱 Aucune tâche pour l’instant.' + (isSecretariat() ? ' Ajoutez-en avec « ➕ Ajouter une tâche ».' : '')}</div>`}
    </section>
    ${blocBesoins('materiel', besoins)}
    ${blocBesoins('courses', besoins)}`, { back: true });
  brancherBesoins(besoins, id);
}
// Petit résumé sur la fiche d'un rendez-vous, avec le lien vers la page des tâches.
async function remplirOrga(e) {
  const box = document.getElementById('orga-zone');
  if (!box || !estProjet(e)) return;
  const l = await loadTaches(e.id), faites = l.filter((t) => t.statut === 'fait').length;
  const b2 = document.getElementById('orga-zone');
  if (!b2 || (!l.length && !isSecretariat())) return;
  b2.innerHTML = `<a class="card orga-lien" href="#projet/${encodeURIComponent(e.id)}"><strong class="card-titre">📋 Tâches de l’organisation</strong><span class="muted">${l.length ? `${faites} sur ${l.length} faites · ${l.filter((t) => !gensDe(t).length && t.statut !== 'fait').length} à prendre` : 'Aucune tâche pour l’instant'}</span><span class="fleche">→</span></a>`;
}
function formTache(t) {
  const { membres } = resumes.projet || {};
  const resp = t && t.responsable;
  fenetre(t ? '✎ Modifier la tâche' : '➕ Nouvelle tâche', `<form id="form-tache" class="vue-col">
    <label class="field">Tâche<input name="titre" required maxlength="140" value="${esc(t ? t.titre : '')}" placeholder="ex. Réserver le car"></label>
    <label class="field">Jour<input type="date" name="jour" value="${esc(t ? t.jour || t.echeance || '' : '')}"></label>
    <div class="grid2"><label class="field">De<input type="time" name="hDebut" value="${esc(t ? t.hDebut || '' : '')}"></label><label class="field">À<input type="time" name="hFin" value="${esc(t ? t.hFin || '' : '')}"></label></div>
    <label class="field">Bénévoles nécessaires<input type="number" name="besoin" min="0" max="30" inputmode="numeric" value="${esc(t && t.besoin ? t.besoin : '')}" placeholder="ex. 4 (vide = pas de limite)"></label>
    <label class="field">Responsable (facultatif)<select name="responsable"><option value="">Personne</option>${(membres || []).map((m) => `<option value="${esc(m.id)}" ${resp === m.id ? 'selected' : ''}>${esc(m.nom)}</option>`).join('')}</select></label>
    ${t ? '' : `<label class="field">Attribuer tout de suite à (facultatif)<select name="qui"><option value="">Personne : chacun pourra dire « C’est moi ! »</option>${(membres || []).map((m) => `<option value="${esc(m.id)}">${esc(m.nom)}</option>`).join('')}</select></label>`}
    <label class="field">Précision<input name="note" maxlength="300" value="${esc(t ? t.note || '' : '')}"></label>
    <div class="row wrap"><button class="btn" type="submit">${t ? 'Enregistrer' : 'Ajouter'}</button>${t ? '<button class="btn danger" type="button" data-action="tache-suppr" data-id="' + esc(t.id) + '">🗑️ Supprimer</button>' : ''}</div></form>`);
  document.getElementById('form-tache').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(ev.target).entries()), e = resumes.projet.e;
    const r = (membres || []).find((m) => m.id === v.responsable), q = (membres || []).find((m) => m.id === v.qui);
    const champs = { titre: v.titre.trim(), jour: v.jour || '', echeance: v.jour || '', hDebut: v.hDebut || '', hFin: v.hFin || '', besoin: Math.max(0, Math.min(30, parseInt(v.besoin, 10) || 0)), note: (v.note || '').trim(), responsable: r ? r.id : '', responsableNom: r ? r.nom || '' : '', majLe: serverTimestamp() };
    if (!champs.titre) return;
    safe(async () => {
      if (t) await updateDoc(doc(db, 'taches', t.id), champs);
      else await addDoc(collection(db, 'taches'), { ...champs, evId: e.id, evTitre: e.titre || '', evDebut: e.debut || null, statut: 'a_faire', gens: q ? [q.id] : [], noms: q ? { [q.id]: q.nom || '' } : {}, parSoi: [], creePar: (state.profil && state.profil.nom) || '', creeLe: serverTimestamp() });
      fermerFenetre(); toast(q ? `📋 Tâche attribuée à ${q.nom} : notification d’ici 5 minutes` : '📋 Tâche ajoutée'); render();
    });
  });
}
const tacheParId = (id) => ((resumes.projet || {}).taches || []).find((t) => t.id === id);
// Ajoute ou retire une personne d'une tâche (les anciennes tâches à « qui » passent au nouveau format).
async function majGens(t, u, nom, ajouter) {
  const gens = gensDe(t).filter((x) => x !== u), noms = { ...(t.noms || (t.qui ? { [t.qui]: t.quiNom || '' } : {})) };
  delete noms[u];
  if (ajouter) { gens.push(u); noms[u] = nom || ''; }
  const parSoi = (t.parSoi || []).filter((x) => x !== u);
  if (ajouter && u === state.user.uid) parSoi.push(u);
  await updateDoc(doc(db, 'taches', t.id), { gens, noms, parSoi, majLe: serverTimestamp() });
}
function exporterTaches() {
  const { e, taches } = resumes.projet || {};
  if (!e) return;
  const cel = (x) => { const v = String(x ?? ''); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const lignes = [['Tâche', 'Jour', 'Horaires', 'Bénévoles', 'Responsable', 'Qui s’en occupe', 'État', 'Précision']].concat(taches.slice().sort((a, b) => String(a.jour || a.echeance || '9').localeCompare(String(b.jour || b.echeance || '9')) || String(a.hDebut || '99').localeCompare(String(b.hDebut || '99'))).map((t) => [t.titre, (t.jour || t.echeance) ? new Date((t.jour || t.echeance) + 'T12:00:00').toLocaleDateString('fr-FR') : '', t.hDebut ? t.hDebut + (t.hFin ? ' - ' + t.hFin : '') : '', t.besoin ? gensDe(t).length + ' / ' + t.besoin : String(gensDe(t).length), t.responsableNom || '', gensDe(t).map((u) => nomDe(t, u)).join(', '), libStatut(t.statut).replace(/^\S+ /, ''), t.note || '']));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + lignes.map((l) => l.map(cel).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `Tâches ${String(e.titre || 'événement').replace(/[\\/:*?"<>|]/g, '')}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function screenEditer(id) {
  if (!isSecretariat() && !hasRole('entraineur')) { location.hash = '#agenda'; return; }
  // Raccourcis de l'accueil : #editer/nouveau-<type> ouvre un formulaire vide déjà sur le bon type.
  const typeImpose = id && id.startsWith('nouveau-') && TYPES[id.slice(8)] && canAgenda(id.slice(8)) ? id.slice(8) : '';
  if (id && id.startsWith('nouveau-')) id = '';
  let e = { type: typeImpose || (isSecretariat() ? 'sortie' : 'entrainement'), titre: '', lieu: '', rdv: '', tenue: '', description: '', besoinEchasses: 0, besoinSol: 0, taches: [] };
  if (id) {
    const s = await getDoc(doc(db, 'evenements', id));
    if (s.exists()) e = { ...e, ...s.data() };
    if (!canAgenda(e.type)) { location.hash = '#evenement/' + id; return; }
  }
  const tachesTxt = (e.taches || []).map((t) => (t.besoin ? `${t.label} (${t.besoin})` : t.label)).join('\n');
  const agendasModif = (await loadAgendasExt().catch(() => ({ liste: [] }))).liste.filter(peutModifierAgenda);
  layout(id ? 'Modifier' : 'Nouvel événement', `
    <form class="card" id="form-event">
      ${agendasModif.length ? `<label class="field">Agenda<select name="agenda"><option value="">📒 Agenda des Bergers (principal)</option>${agendasModif.map((a) => `<option value="${esc(a.key)}">📅 ${esc(a.nom)}</option>`).join('')}</select>${id ? '<span class="muted">Choisir un autre agenda y déplace ce rendez-vous.</span>' : ''}</label>` : ''}
      <label class="field">Type<select name="type" required>${Object.entries(TYPES).filter(([k]) => canAgenda(k)).map(([k, l]) => `<option value="${k}" ${e.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">Titre<input name="titre" required maxlength="120" value="${esc(e.titre)}" placeholder="Ex. Fête du village"></label>
      <div class="grid2">
        <label class="field">Début<input type="datetime-local" name="debut" required value="${toInputDT(toDate(e.debut))}"></label>
        <label class="field">Fin<input type="datetime-local" name="fin" value="${toInputDT(toDate(e.fin))}"></label>
      </div>
      <label class="field">Lieu<input name="lieu" maxlength="200" value="${esc(e.lieu)}"></label>
      <label class="field">Rendez-vous<input name="rdv" maxlength="200" value="${esc(e.rdv)}" placeholder="Ex. 14h au local"></label>
      <label class="field">Tenue<input name="tenue" maxlength="200" value="${esc(e.tenue)}" placeholder="Ex. Costume complet"></label>
      <label class="field">Danseurs concernés <span class="muted">(sorties et entraînements)</span><select name="danse"><option value="">🦩💃 Échasses et sol</option><option value="echasses" ${e.danse === 'echasses' ? 'selected' : ''}>🦩 Échasses uniquement</option><option value="sol" ${e.danse === 'sol' ? 'selected' : ''}>💃 Sol uniquement</option></select><span class="muted">Seuls ces danseurs sont relancés pour répondre ; les autres peuvent venir en accompagnant.</span></label>
      <div class="grid2">
        <label class="field">Échassiers voulus<input type="number" min="0" max="50" name="besoinEchasses" value="${Number(e.besoinEchasses) || 0}"></label>
        <label class="field">Danseuses au sol voulues<input type="number" min="0" max="50" name="besoinSol" value="${Number(e.besoinSol) || 0}"></label>
      </div>
      <label class="check"><input type="checkbox" name="besoinMusiciens" ${e.besoinMusiciens ? 'checked' : ''}> 🎵 J’ai besoin de musiciens <span class="muted">(les musiciens verront ce rendez-vous dans leur agenda)</span></label>
      <label class="field">Coups de main, un par ligne (nombre de personnes entre parenthèses)<textarea name="taches" rows="3" placeholder="Transport des échasses (2)&#10;Buvette (3)">${esc(tachesTxt)}</textarea></label>
      <label class="field">Informations<textarea name="description" rows="3" maxlength="2000">${esc(e.description)}</textarea></label>
      <div class="grid2"><button type="button" class="btn secondaire" data-action="back">Annuler</button><button class="btn" type="submit">Enregistrer</button></div>
    </form>
  `, { back: true });
  document.getElementById('form-event').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const taches = String(f.get('taches') || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20).map((l) => {
      const m = l.match(/^(.*?)\s*\((\d+)\)\s*$/);
      return m ? { label: m[1].slice(0, 120), besoin: Number(m[2]) } : { label: l.slice(0, 120), besoin: 0 };
    });
    const data = {
      type: f.get('type'), titre: String(f.get('titre')).trim(),
      debut: Timestamp.fromDate(new Date(f.get('debut'))),
      fin: f.get('fin') ? Timestamp.fromDate(new Date(f.get('fin'))) : null,
      lieu: String(f.get('lieu') || '').trim(), rdv: String(f.get('rdv') || '').trim(), tenue: String(f.get('tenue') || '').trim(),
      description: String(f.get('description') || '').trim(),
      besoinEchasses: Number(f.get('besoinEchasses')) || 0, besoinSol: Number(f.get('besoinSol')) || 0,
      besoinMusiciens: f.get('besoinMusiciens') === 'on',
      danse: ['sortie', 'entrainement'].includes(f.get('type')) && ['echasses', 'sol'].includes(f.get('danse')) ? f.get('danse') : '',
      taches, modifieLe: serverTimestamp(), modifiePar: state.profil ? state.profil.nom : state.user.email,
      journee: !!e.journee && /T00:00$/.test(String(f.get('debut')))
    };
    const versAgenda = String(f.get('agenda') || '');
    if (versAgenda) {
      // Vers un autre agenda Google : envoyé à Google par la synchro ; l'événement quitte l'agenda principal.
      const a = agendasModif.find((x) => x.key === versAgenda);
      if (id && !confirm(`Déplacer « ${data.titre} » dans l’agenda ${a ? a.nom : ''} ? Les réponses déjà données ici ne suivent pas.`)) return;
      const d0 = toDate(data.debut), d1 = data.fin ? toDate(data.fin) : null;
      const infos = [data.rdv ? 'Rendez-vous : ' + data.rdv : '', data.tenue ? 'Tenue : ' + data.tenue : '', data.description].filter(Boolean).join('\n');
      safe(async () => {
        await addDoc(collection(db, 'agendasOps'), { kind: 'add', key: versAgenda, eventId: '', titre: data.titre, lieu: data.lieu, description: infos, date: isoJour(d0), heure: data.journee ? '' : isoHeure(d0), heureFin: d1 && !data.journee ? isoHeure(d1) : '', dateFin: d1 ? isoJour(d1) : '', journee: !!data.journee, status: 'pending', uid: state.user.uid, at: serverTimestamp() });
        if (id) await deleteDoc(doc(db, 'evenements', id));
        agendasExt.at = 0;
        toast(`📅 ${id ? 'Déplacé' : 'Ajouté'} dans ${a ? a.nom : 'l’agenda'} : visible d’ici 5 minutes`);
        location.hash = '#agenda';
      });
      return;
    }
    safe(async () => {
      if (id) await updateDoc(doc(db, 'evenements', id), data);
      else { const r = await addDoc(collection(db, 'evenements'), data); id = r.id; }
      toast('✅ Enregistré ! Il arrivera dans l’agenda Google d’ici quelques minutes');
      location.hash = '#evenement/' + id;
    });
  });
}

const membresOuverts = new Set();
// Prénoms d'un groupe ; l'initiale du nom s'ajoute quand deux personnes du groupe ont le même prénom.
const prenoms = (l) => {
  const mots = l.map((m) => String(m.nom || '?').trim().split(/\s+/)), n = {};
  mots.forEach(([p]) => { n[p.toLowerCase()] = (n[p.toLowerCase()] || 0) + 1; });
  return mots.map((w, i) => (l[i].enfantDe ? `${l[i].nom} 👶` : n[w[0].toLowerCase()] > 1 && w.length > 1 ? `${w[0]} ${w[w.length - 1][0].toUpperCase()}.` : w[0])).join(', ');
};
async function screenMembres() {
  if (!isPresidence()) { location.hash = '#accueil'; return; }
  const [membres, drive] = await Promise.all([loadMembres(), chargerDrive().catch(() => null)]);
  let demandes = [];
  if (isPresidente()) {
    const s = await getDocs(query(collection(db, 'users'), where('statut', '==', 'en_attente')));
    demandes = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  // Même présentation que Folk'ondres (demande de Rémi, 27 déc.) : une étiquette et une carte par groupe, avec le nombre et
  // les prénoms ; toucher la carte ouvre les fiches. Une personne qui a plusieurs rôles est dans chacun de ses groupes.
  const a = (...rs) => (m) => (m.roles || []).some((r) => rs.includes(r));
  const comms = listeCommissions(drive);
  const groupes = [
    ['presidence', '🥇', 'Présidence', '#2346c8', a('presidente', 'vice_president')],
    ['bureau', '🗂️', 'Bureau', '#8a5a1c', a('secretaire', 'tresoriere', 'bureau')],
    ['ca', '🏛️', 'Conseil d’administration', '#3b4a8c', a('ca')],
    ['moniteurs', '🎯', 'Moniteurs', '#b8481a', a('entraineur')],
    ...comms.map((c) => ['c-' + c.id, emojiCommission(c.titre), 'Commission ' + c.titre, '#1f7280', (m) => (m.commissions || []).includes(c.id)]),
    ['echasses', '🦩', 'Danseurs échasses', '#c93a55', a('echasses')],
    ['sol', '💃', 'Danseuses au sol', '#2f62d9', a('sol')],
    ['musiciens', '🎵', 'Musiciens', '#7a3fd6', a('musicien')],
    ['parents', '👨‍👧', 'Parents et leurs enfants', '#b83f73', (m) => a('parent')(m) || (m.enfants || []).length > 0],
    ['membres', '💙', 'Membres de l’association', '#1d5d8f', a('membre')]
  ];
  // Personne ne doit disparaître de la liste (demande de Rémi) : sans rôle, on est « À affecter » ; un rôle inconnu va dans « Autres ».
  const tous = groupes.map((g) => g[4]);
  const sansRole = membres.filter((m) => !(m.roles || []).length);
  const nbEnf = membres.reduce((n, m) => n + (m.enfants || []).length, 0);
  groupes.push(['autres', '🙂', 'Autres', '#586074', (m) => (m.roles || []).length > 0 && !tous.some((f) => f(m))]);
  const parNom = (x, y) => String(x.nom || '').localeCompare(String(y.nom || ''), 'fr');
  // Chaque enfant compte aussi à titre individuel dans le groupe de sa danse, et chez les musiciens (demande de Rémi, 28 déc.).
  const enfants = membres.flatMap((m) => (m.enfants || []).map((en) => ({ nom: en.prenom || '?', enfantDe: m, en })));
  const enfantsDuGroupe = { echasses: (x) => danseEnfant(x.en) === 'echasses', sol: (x) => danseEnfant(x.en) === 'sol', musiciens: (x) => !!x.en.musicien };
  const affectes = groupes.map(([id, emoji, titre, couleur, f]) => ({ id, emoji, titre, couleur, l: [...membres.filter(f), ...(enfantsDuGroupe[id] ? enfants.filter(enfantsDuGroupe[id]) : [])].sort(parNom) })).filter((g) => g.l.length);
  const pers = (n) => `${n} personne${n > 1 ? 's' : ''}`;
  const enfantsDe = (m) => !(m.enfants || []).length ? '' : isPresidente()
    ? `<div class="enfants muted">${m.enfants.map((en) => `<div class="enfant-ligne"><span class="grow">👶 <span class="danse-enf">${DANSE_ENF[danseEnfant(en)][0]}${en.musicien ? '🎵' : ''}</span> ${esc(en.prenom)}</span>${btnDanseEnfant(m.id, en)}</div>`).join('')}</div>`
    : `<div class="enfants muted">👶 ${m.enfants.map((en) => `${DANSE_ENF[danseEnfant(en)][0]}${en.musicien ? '🎵' : ''} ${esc(en.prenom)}`).join(' · ')}</div>`;
  const ligneEnfant = ({ enfantDe: m, en }) => `<div class="item">
      <span class="avatar" aria-hidden="true">👶</span>
      <div class="grow"><div>${esc(en.prenom)}</div><div class="muted">Enfant de ${esc(m.nom)}</div><div class="badges">${roleBadgesCourts([danseEnfant(en), ...(en.musicien ? ['musicien'] : [])], true)}</div>${m.telephone ? `<a class="muted tel" href="tel:${esc(m.telephone)}">📞 ${esc(m.telephone)}</a>` : ''}
      ${isPresidente() ? `<div class="enfant-actions">${btnDanseEnfant(m.id, en)}${btnMusicienEnfant(m.id, en)}</div>` : ''}</div>
    </div>`;
  // Dans les groupes de danse et de musique, les enfants ont leur propre ligne : on ne les répète pas sous leur parent.
  const ligne = (m, avecEnfants = true) => m.enfantDe ? ligneEnfant(m) : `<div class="item">
      ${m.photo ? `<img class="avatar" src="${safeUrl(m.photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar">${initiales(m.nom)}</span>`}
      <div class="grow"><div class="ellipsis">${esc(m.nom)}</div><div class="surnom" data-surnom-de="${esc(m.id)}">${libSurnom(m)}</div><div class="badges">${roleBadgesCourts(m.roles, true) || '<span class="muted">Sans rôle</span>'}</div>${avecEnfants ? enfantsDe(m) : ''}${m.telephone ? `<a class="muted tel" href="tel:${esc(m.telephone)}">📞 ${esc(m.telephone)}</a>` : ''}</div>
      ${isPresidente() ? `<div class="membre-actions"><a class="btn secondaire petit" href="#roles/${esc(m.id)}">✨ Rôles</a><button type="button" class="btn secondaire petit" data-action="surnom" data-uid="${esc(m.id)}">🏷️ Surnom</button></div>` : ''}
    </div>`;
  layout('Membres', `
    ${pageHead('Le groupe', '👥', 'Membres', `${membres.length} membre${membres.length > 1 ? 's' : ''} actif${membres.length > 1 ? 's' : ''}${nbEnf ? ` et ${nbEnf} enfant${nbEnf > 1 ? 's' : ''}` : ''}.${isPresidente() ? ' Vous seule pouvez changer les rôles.' : ''}`)}
    <section class="bloc">
      <div class="mg-tete"><h3 class="bloc-titre">🙋 À affecter</h3><span class="muted">${pers(demandes.length + sansRole.length)}</span></div>
      ${demandes.length || sansRole.length ? `<div class="liste">${demandes.map((m) => `<div class="item">
        <span class="avatar">${initiales(m.nom)}</span>
        <div class="grow"><div class="ellipsis">${esc(m.nom)}</div><div class="muted ellipsis">${esc(m.email)}</div></div>
        <a class="btn petit" href="#roles/${esc(m.id)}">Examiner</a>
      </div>`).join('')}${sansRole.sort(parNom).map((m) => ligne(m)).join('')}</div>` : '<p class="muted" style="margin:0">Tout le monde a un rôle. 👍</p>'}
    </section>
    <section class="bloc">
      <div class="mg-tete"><h3 class="bloc-titre">Membres affectés</h3><span class="muted">${pers(membres.length - sansRole.length)}</span></div>
      <label class="field recherche"><input id="recherche" placeholder="🔎 Rechercher un nom ou un rôle…" aria-label="Rechercher"></label>
      <div class="mg-puces">${affectes.map((g) => `<button type="button" class="mg-puce" style="--mg:${g.couleur}" data-mg="${esc(g.id)}"><span aria-hidden="true">${g.emoji}</span>${esc(g.titre)}<b>${g.l.length}</b></button>`).join('')}</div>
      <div id="groupes">${affectes.map((g) => `<details class="mg-carte" style="--mg:${g.couleur}" data-mg-carte="${esc(g.id)}"${membresOuverts.has(g.id) ? ' open' : ''}>
        <summary><span class="grow"><span class="mg-titre"><span aria-hidden="true">${g.emoji}</span> ${esc(g.titre)}</span><span class="mg-noms">${esc(prenoms(g.l))}</span></span><b class="mg-nb">${g.l.length}</b></summary>
        <div class="liste">${g.l.map((m) => ligne(m, !enfantsDuGroupe[g.id])).join('')}</div></details>`).join('')}</div>
      <p class="muted" id="mg-rien" hidden style="margin:0">Aucun membre trouvé.</p>
    </section>
  `);
  const cartes = [...document.querySelectorAll('#groupes .mg-carte')], champ = document.getElementById('recherche');
  // Les cartes ouvertes le restent au retour de la page Rôles. Pendant une recherche, l'ouverture est provisoire.
  cartes.forEach((c) => c.querySelector('summary').addEventListener('click', () => { if (!champ.value.trim()) membresOuverts[c.open ? 'delete' : 'add'](c.dataset.mgCarte); }));
  document.querySelectorAll('.mg-puce').forEach((b) => b.addEventListener('click', () => {
    const c = cartes.find((x) => x.dataset.mgCarte === b.dataset.mg);
    if (champ.value) { champ.value = ''; filtrer(); }
    c.open = true; membresOuverts.add(b.dataset.mg);
    c.scrollIntoView({ behavior: 'smooth', block: 'center' });
    c.querySelector('summary').focus({ preventScroll: true });
  }));
  const filtrer = () => {
    const q = champ.value.trim().toLowerCase();
    cartes.forEach((c) => {
      const groupe = c.querySelector('.mg-titre').textContent.toLowerCase().includes(q);
      let n = 0;
      c.querySelectorAll('.item').forEach((it) => { const ok = groupe || it.textContent.toLowerCase().includes(q); it.style.display = ok ? '' : 'none'; if (ok) n++; });
      c.hidden = !n;
      c.open = q ? n > 0 : membresOuverts.has(c.dataset.mgCarte);
    });
    document.getElementById('mg-rien').hidden = cartes.some((c) => !c.hidden);
  };
  champ.addEventListener('input', filtrer);
}
// Change la fiche d'un enfant depuis la page Membres. La fiche est relue juste avant : le parent a pu ajouter un enfant
// entre-temps. L'identifiant ne change pas, donc les réponses restent.
async function modifierEnfant({ uid, id }, champs, message) {
  const ref = doc(db, 'users', uid), s = await getDoc(ref);
  const enfants = (s.exists() && s.data().enfants) || [], en = enfants.find((x) => x.id === id);
  if (!en) { toast('Cet enfant n’est plus dans la liste.'); render(); return; }
  await updateDoc(ref, { enfants: enfants.map((x) => (x.id === id ? { ...x, ...champs } : x)) });
  toast(message(en));
  if (uid === state.user.uid) await loadProfil();
  // L'enfant change de groupe : on refait la page en gardant la recherche et la position.
  const y = window.scrollY, avant = document.getElementById('recherche'), q = avant ? avant.value : '';
  await render();
  const champ = document.getElementById('recherche');
  if (champ && q) { champ.value = q; champ.dispatchEvent(new Event('input')); }
  window.scrollTo(0, y);
}

async function screenRoles(uid) {
  if (!isPresidente()) { location.hash = '#membres'; return; }
  const s = await getDoc(doc(db, 'users', uid));
  if (!s.exists()) { layout('Introuvable', '<p>Membre introuvable.</p>', { back: true }); return; }
  const m = s.data();
  const comms = listeCommissions(await chargerDrive().catch(() => null));
  layout('Rôles', `
    <form class="card" id="form-roles">
      <h2 style="font-size:20px">${esc(m.nom)}</h2>
      <span class="muted">${esc(m.email)}</span>
      <span class="pill ${m.statut === 'actif' ? 't-entrainement' : m.statut === 'refuse' ? 't-sortie' : 't-evenement'}" style="align-self:flex-start">${m.statut === 'actif' ? 'Accès validé' : m.statut === 'refuse' ? 'Accès refusé' : 'En attente'}</span>
      <div class="section-title">Rôles (plusieurs possibles)</div>
      <div class="choix-roles">${ROLES.map((r) => `<label class="choix-role r-${r.id}"><input type="checkbox" name="roles" value="${r.id}" ${(m.roles || []).includes(r.id) ? 'checked' : ''}><span class="ico" aria-hidden="true">${r.emoji}</span><span>${r.label}</span></label>`).join('')}</div>
      ${comms.length ? `<div class="section-title">🧩 Commissions</div>
      <div class="chips">${comms.map((c) => `<label class="check"><input type="checkbox" name="commissions" value="${esc(c.id)}" ${(m.commissions || []).includes(c.id) ? 'checked' : ''}>${esc(c.titre)}</label>`).join('')}</div>` : ''}
      <button class="btn" type="submit">Valider l'accès et enregistrer les rôles</button>
      ${m.statut !== 'refuse' ? `<button class="btn danger" type="button" data-action="refuser" data-id="${esc(uid)}">${m.statut === 'actif' ? 'Retirer l’accès' : 'Refuser la demande'}</button>` : ''}
    </form>
  `, { back: true });
  document.getElementById('form-roles').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const rs = new FormData(ev.target).getAll('roles');
    const cs = new FormData(ev.target).getAll('commissions');
    if (!rs.length) { toast('Choisissez au moins un rôle'); return; }
    safe(async () => {
      await updateDoc(doc(db, 'users', uid), { roles: rs, statut: 'actif', ...(comms.length ? { commissions: cs } : {}) });
      if (uid === state.user.uid) await loadProfil();
      confettis(ev.submitter);
      toast('✨ Rôles enregistrés');
      setTimeout(() => history.back(), 700);
    });
  });
}

// ---------- Drive du bureau ----------
const DRIVE_RACINE = '1Lm26g9a79dZwJVv4RuJMbJb_mAV1Pe2z';
function iconeFichier(m) {
  if (m === 'application/vnd.google-apps.folder') return '📁';
  if (/spreadsheet|excel|csv/.test(m)) return '📊';
  if (/presentation|powerpoint/.test(m)) return '📽️';
  if (/google-apps.form/.test(m)) return '📋';
  if (/document|word|text/.test(m)) return '📝';
  if (/pdf/.test(m)) return '📕';
  if (/^image\//.test(m)) return '🖼️';
  if (/^video\//.test(m)) return '🎬';
  if (/^audio\//.test(m)) return '🎵';
  if (/zip|compressed/.test(m)) return '🗜️';
  return '📄';
}
function styleDossier(nom) {
  const n = nom.toLowerCase();
  if (/pr[ée]sid/.test(n)) return { e: '🥇', c: 'presidence' };
  if (/secr[ée]t/.test(n)) return { e: '🗒️', c: 'secretariat' };
  if (/tr[ée]so|banque|compta|budget/.test(n)) return { e: '💶', c: 'tresorerie' };
  if (/partenai|projet|commission|sponsor/.test(n)) return { e: '🤝', c: 'projets' };
  if (/[ée]v[ée]nement|sortie|animation|festival/.test(n)) return { e: '🎉', c: 'projets' };
  if (/photo|image|vid[ée]o/.test(n)) return { e: '📸', c: 'secretariat' };
  return { e: '📁', c: 'autre' };
}
const estDossier = (it) => it.m === 'application/vnd.google-apps.folder';
const quand = (t) => (t ? new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '');
let baseDrive = '#bureau/'; // préfixe des liens vers un dossier (Espace Bureau ou Commissions)
function ligneDrive(it, chemin) {
  if (estDossier(it)) {
    return `<a class="item drive-item" href="${baseDrive}${esc(it.c || it.i)}"><span class="ico c-bleu" aria-hidden="true">📁</span><div class="grow"><div class="ellipsis"><b>${esc(it.n)}</b></div>${chemin ? `<div class="muted ellipsis">📁 ${esc(chemin)}</div>` : ''}</div><span class="fleche">→</span></a>`;
  }
  return `<a class="item drive-item" href="https://drive.google.com/open?id=${encodeURIComponent(it.i)}" target="_blank" rel="noopener noreferrer"><span class="ico c-or" aria-hidden="true">${iconeFichier(it.m)}</span><div class="grow"><div class="ellipsis"><b>${esc(it.n)}</b></div><div class="muted ellipsis">modifié le ${esc(quand(it.t))}${it.u ? ' · par ' + esc(it.u) : ''}${chemin ? ' · 📁 ' + esc(chemin) : ''}</div></div><span class="fleche">↗</span></a>`;
}
async function chargerDrive() {
  const s = await getDoc(doc(db, 'config', 'drive')).catch(() => null);
  if (!s || !s.exists() || !s.data().parts) return null;
  const d = { ...s.data(), items: [] };
  const parts = await Promise.all(Array.from({ length: d.parts }, (_, k) => getDoc(doc(db, 'config', 'drive-' + (k + 1)))));
  parts.forEach((x) => { if (x.exists()) d.items.push(...(x.data().items || [])); });
  const parId = new Map(d.items.map((x) => [x.i, x]));
  const enfants = (id) => d.items.filter((x) => x.p === id);
  const chemin = (it) => { const n = []; let p = parId.get(it.p); let k = 0; while (p && k++ < 8) { n.unshift(p.n); p = parId.get(p.p); } return n.join(' › '); };
  return { ...d, parId, enfants, chemin };
}

const POLES_DRIVE = [
  { id: 'presidence', emoji: '🥇', titre: 'Présidence', detail: 'Décisions, représentation, courriers officiels', test: /pr[ée]sid/i, couleur: 'presidence' },
  { id: 'secretariat', emoji: '🗒️', titre: 'Secrétariat', detail: 'Comptes rendus, statuts, assemblées, courriers', test: /secr[ée]t/i, couleur: 'secretariat' },
  { id: 'tresorerie', emoji: '💶', titre: 'Trésorerie', detail: 'Comptes, budgets, factures, subventions', test: /tr[ée]so/i, couleur: 'tresorerie' }
];
const COULEURS_DOSSIERS = ['presidence', 'tresorerie', 'vert', 'projets'];
// Dossier Drive de chaque pôle : choisi par la présidente, sinon trouvé d'après son nom.
async function chargerPoles(drive) {
  const s = await getDoc(doc(db, 'config', 'poles')).catch(() => null);
  const choix = s && s.exists() ? s.data() : {};
  const prof = (it) => { let n = 0; let p = drive.parId.get(it.p); while (p && n < 10) { n++; p = drive.parId.get(p.p); } return n; };
  const dossiers = drive.items.filter(estDossier);
  const out = {};
  POLES_DRIVE.forEach((p) => {
    if (choix[p.id]) { out[p.id] = choix[p.id]; return; }
    const trouves = dossiers.filter((d) => p.test.test(d.n)).sort((x, y) => prof(x) - prof(y));
    out[p.id] = trouves.length ? trouves[0].c || trouves[0].i : null;
  });
  return out;
}
function enTeteMaj(drive) {
  const maj = drive && drive.verifieLe ? toDate(drive.verifieLe) : null;
  return maj ? `<span class="maj">Mis à jour le ${esc(maj.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · 🔄 toutes les 5 min</span>` : '';
}
function carteDossier(it, i) {
  const st = styleDossier(it.n);
  return `<a class="dossier c-${COULEURS_DOSSIERS[i % COULEURS_DOSSIERS.length]}" href="${baseDrive}${esc(it.c || it.i)}"><span class="dossier-ico" aria-hidden="true">${st.e}</span><span class="dossier-nom">${esc(it.n)} <span class="fleche">→</span></span></a>`;
}
function contenuDossier(drive, id, sansDocuments) {
  const enfants = drive.enfants(id);
  const dossiers = enfants.filter(estDossier);
  const fichiers = enfants.filter((x) => !estDossier(x)).sort((x, y) => String(y.t).localeCompare(String(x.t)));
  return `
    ${dossiers.length ? `<section class="bloc"><h3 class="bloc-titre">📂 Dossiers</h3><div class="grille-dossiers">${dossiers.map(carteDossier).join('')}</div></section>` : ''}
    ${sansDocuments ? '' : `<section class="bloc"><h3 class="bloc-titre">📄 Documents <span class="compte">${fichiers.length}</span></h3>
      <div class="docs-liste">${fichiers.map((it) => ligneDrive(it)).join('') || '<span class="muted">Aucun document ici.</span>'}</div>
    </section>`}`;
}
// Sous-arbre d'un dossier, pour chercher seulement dedans.
function sousArbre(drive, id) {
  const ids = new Set([id]);
  let ajout = true;
  while (ajout) {
    ajout = false;
    for (const it of drive.items) {
      if (ids.has(it.p) && !ids.has(it.c || it.i)) { ids.add(it.c || it.i); ajout = true; }
    }
  }
  return drive.items.filter((it) => ids.has(it.p));
}
function brancherRecherche(drive, items) {
  const champ = document.getElementById('recherche-doc');
  if (!champ) return;
  champ.addEventListener('input', () => {
    const q = champ.value.trim().toLowerCase();
    const res = document.getElementById('resultats');
    document.getElementById('vue-bureau').hidden = !!q;
    res.hidden = !q;
    if (!q) return;
    const trouves = items.filter((x) => x.n.toLowerCase().includes(q)).slice(0, 40);
    res.innerHTML = trouves.map((it) => ligneDrive(it, drive.chemin(it))).join('') || '<div class="item muted">Aucun document ne correspond.</div>';
  });
}

async function screenDossier(param) {
  baseDrive = '#bureau/';
  const drive = await chargerDrive();
  if (!drive) { location.hash = '#bureau'; return; }
  const liens = await chargerPoles(drive);
  const pole = param.startsWith('p-') ? POLES_DRIVE.find((p) => 'p-' + p.id === param) : null;
  let id = pole ? liens[pole.id] : param;
  // Pôle auquel appartient ce dossier (pour le fil d'Ariane et la couleur).
  const fil = [];
  let p = id ? [...drive.parId.values()].find((x) => (x.c || x.i) === id) : null;
  const dossier = p;
  let k = 0;
  let poleDe = pole;
  while (p && k++ < 10 && !poleDe) {
    fil.unshift(p);
    poleDe = POLES_DRIVE.find((x) => liens[x.id] === (p.c || p.i)) || null;
    p = drive.parId.get(p.p);
  }
  if (poleDe && fil.length && liens[poleDe.id] === (fil[0].c || fil[0].i)) fil.shift();
  if ((pole && !canPole(pole.id)) || (poleDe && !canPole(poleDe.id))) { location.hash = '#bureau'; return; }
  const titre = pole ? pole.titre : dossier ? dossier.n : 'Dossier';
  const emoji = pole ? pole.emoji : styleDossier(titre).e;
  const surtitre = 'Espace Bureau' + (poleDe ? ' · ' + poleDe.titre : '');
  const choixDossier = pole && pole.id === 'presidence' && isPresidente() ? `<details class="ajout"><summary>⚙️ Choisir le dossier Drive du pôle ${esc(pole.titre)}</summary>
      <form id="form-pole" data-pole="${pole.id}"><label class="field">Dossier<select name="dossier">${drive.items.filter(estDossier).map((d) => ({ d, ch: drive.chemin(d) })).sort((x, y) => (x.ch + x.d.n).localeCompare(y.ch + y.d.n)).map(({ d, ch }) => `<option value="${esc(d.c || d.i)}" ${(d.c || d.i) === id ? 'selected' : ''}>${esc((ch ? ch + ' › ' : '') + d.n)}</option>`).join('')}</select></label><button class="btn petit" type="submit">Enregistrer</button></form></details>` : '';
  layout(titre, `
    <section class="pole-tete ${poleDe ? poleDe.couleur : ''}">
      <span class="surtitre">${esc(surtitre)}</span>
      <h2><span aria-hidden="true">${emoji}</span> ${esc(titre)}</h2>
      <p>${pole ? esc(pole.detail) + '. ' : ''}Touchez un dossier pour l’ouvrir, un fichier pour le lire.</p>
      <div class="row wrap">${enTeteMaj(drive)}${id ? `<a class="lien-drive" href="https://drive.google.com/drive/folders/${esc(id)}" target="_blank" rel="noopener noreferrer">Ouvrir dans Google Drive ↗</a>` : ''}</div>
      ${choixDossier}
    </section>
    <nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a>${poleDe ? ` › <a href="#bureau/p-${poleDe.id}">${poleDe.emoji} ${esc(poleDe.titre)}</a>` : ''}${fil.map((f) => ` › <a href="#bureau/${esc(f.c || f.i)}">${esc(f.n)}</a>`).join('')}</nav>
    ${pole && pole.id === 'tresorerie' ? carteTreso(await soldeTreso()) + caisse.carte() + '<a class="treso-carte vet-carte" href="#vetements/suivi"><span class="pole-ico" aria-hidden="true">📦</span><span class="grow"><strong>Commandes de vêtements</strong><span class="muted">suivi des commandes des membres</span></span><span class="fleche">→</span></a>' : ''}${pole && pole.id === 'secretariat' ? await carteConvocs() : ''}${pole && pole.id === 'presidence' && isPresidence() ? carteContrats() + carteAnalyse() + carteParticipation() : ''}
    ${id ? `<section class="bloc"><label class="field recherche"><input id="recherche-doc" placeholder="🔎 Rechercher un document…" aria-label="Rechercher un document"></label></section>
    <div id="resultats" class="liste" hidden></div>
    <div id="vue-bureau" class="vue-col">${contenuDossier(drive, id, !!pole)}</div>` : `<div class="vide">📂 Aucun dossier Drive n’est encore relié à ce pôle.${isPresidente() ? ' Choisissez-le juste au-dessus.' : ' La présidente peut le choisir.'}</div>`}
  `, { back: true });
  if (id) brancherRecherche(drive, sousArbre(drive, id));
  if (pole && pole.id === 'presidence' && isPresidence()) { remplirParticipation(); suivreSheet(); }
  const f = document.getElementById('form-pole');
  if (f) f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = new FormData(f).get('dossier');
    safe(async () => { await setDoc(doc(db, 'config', 'poles'), { [f.dataset.pole]: v }, { merge: true }); toast('✅ Dossier relié au pôle'); render(); });
  });
}

async function screenBureau(param) {
  if (!isBureau()) { location.hash = '#accueil'; return; }
  if (param) return screenDossier(param);
  baseDrive = '#bureau/';
  const [drive, reuSnap, cotSnap, membres, adhInfo] = await Promise.all([
    chargerDrive(),
    getDocs(query(collection(db, 'reunions'), orderBy('debut'))),
    getDocs(collection(db, 'cotisations')),
    loadMembres(),
    gereAdh() ? infoAdh() : ''
  ]);
  const now = new Date(Date.now() - 3 * 3600e3);
  const reunions = reuSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => toDate(r.debut) >= now);
  resumes.reunionsParId = Object.fromEntries(reunions.map((r) => [r.id, r]));
  const mesRep = {};
  await Promise.all(reunions.map(async (r) => {
    const s = await getDoc(doc(db, 'reunions', r.id, 'reponses', state.user.uid));
    if (s.exists()) mesRep[r.id] = s.data().vient;
  }));
  const cot = {};
  cotSnap.docs.forEach((d) => { cot[d.id] = d.data(); });
  const annee = new Date().getMonth() >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const saison = `${annee}-${annee + 1}`;
  const payees = membres.filter((m) => cot[m.id] && cot[m.id].saison === saison && cot[m.id].payee).length;

  const maj = drive && drive.verifieLe ? toDate(drive.verifieLe) : null;
  // Les dossiers des pôles que la personne ne peut pas voir sont retirés (cartes, dossiers et recherche).
  const liensPoles = drive ? await chargerPoles(drive) : {};
  const interdits = new Set(POLES_DRIVE.filter((p) => !canPole(p.id) && liensPoles[p.id]).map((p) => liensPoles[p.id]));
  const exclus = new Set();
  if (drive) interdits.forEach((idp) => { exclus.add(idp); sousArbre(drive, idp).forEach((x) => { exclus.add(x.i); if (x.c) exclus.add(x.c); }); });
  layout('Espace Bureau', `
    ${pageHead('Bureau des Bergers', '🗂️', 'Espace Bureau', (isPresidence() ? '' : 'En lecture seule. ') + 'Les documents du bureau, rangés comme dans le Drive. Touchez un dossier pour l’ouvrir, un fichier pour le lire.', `<div class="row wrap">${maj ? `<span class="synchro">🔄 Mis à jour le ${esc(maj.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · toutes les 5 min</span>` : ''}<a class="btn secondaire petit" href="https://drive.google.com/drive/folders/${DRIVE_RACINE}" target="_blank" rel="noopener noreferrer">Ouvrir le Drive ↗</a></div>`)}
    ${drive ? `
    <label class="field recherche"><input id="recherche-doc" placeholder="🔎 Rechercher un document…" aria-label="Rechercher un document"></label>
    <div id="resultats" class="liste" hidden></div>
    <div id="vue-bureau">
      ${POLES_DRIVE.some((p) => canPole(p.id)) ? `<section class="bloc"><h3 class="bloc-titre">🏛️ Les pôles du Bureau</h3>
      <div class="grille-poles">${POLES_DRIVE.filter((p) => canPole(p.id)).map((p) => `<a class="pole-carte ${p.couleur}" href="#bureau/p-${p.id}"><span class="pole-ico" aria-hidden="true">${p.emoji}</span><span class="grow"><strong>${p.titre}</strong><span class="muted">${p.detail}</span></span><span class="fleche">→</span></a>`).join('')}</div>
      </section>` : ''}
      ${blocCotis(saison, payees, membres.length, adhInfo)}

    </div>` : `<div class="vide">📂 Le Drive du bureau arrive bientôt ici. Il apparaîtra quelques minutes après le partage du dossier avec l’appli.</div>
      ${blocCotis(saison, payees, membres.length, adhInfo)}`}

    <div class="section-title">📣 Réunions à venir</div>
    ${reunions.map((r) => `<div class="card reunion">
      <div class="row"><div class="date t-reunion"><b>${toDate(r.debut).getDate()}</b><small>${fmtMois(toDate(r.debut))}</small></div><div class="grow"><strong>${esc(r.titre)}</strong> ${compteRebours(toDate(r.debut))}</div></div>
      <span class="muted">${esc(fmtDate(toDate(r.debut)))}, ${fmtHeure(toDate(r.debut))}${r.lieu ? ' · ' + esc(r.lieu) : ''}</span>
      <span class="muted">Convoqués : ${esc((r.convoques || []).map((c) => (c === 'bureau' ? 'Bureau' : roleLabel(c))).join(', '))}</span>
      ${r.ordreDuJour ? `<p style="margin:0;white-space:pre-line">${esc(r.ordreDuJour)}</p>` : ''}
      <div class="row wrap">
        <button class="btn petit rep-oui ${mesRep[r.id] === true ? 'on' : ''}" data-action="reunion" data-id="${esc(r.id)}" data-v="1">✅ Je viens</button>
        <button class="btn petit rep-non ${mesRep[r.id] === false ? 'on' : ''}" data-action="reunion" data-id="${esc(r.id)}" data-v="0">❌ Je ne viens pas</button>
        ${r.lettre ? `<button class="btn petit secondaire" data-action="voir-lettre" data-id="${esc(r.id)}">📄 Lettre</button>` : ''}
        ${isSecretariat() ? `<button class="btn danger petit" data-action="del-reunion" data-id="${esc(r.id)}">Supprimer</button>` : ''}
      </div>
    </div>`).join('') || '<p class="muted">Aucune réunion prévue.</p>'}
    ${isSecretariat() ? '<a class="btn" href="#convocations">📨 Faire une convocation</a>' : ''}
  `);
  if (drive) brancherRecherche(drive, drive.items.filter((x) => !exclus.has(x.i)));
}

// ---------- Mini-appli Trésorerie (comme Folk'ondres) ----------
// tresorerie/sheet = copie du fichier « Trésorerie 2026/2027 Bergers » (onglets Détail, Budget, Synthèse), relue toutes les 5 min.
// tresoOps = opérations saisies ici, écrites dans le fichier par la synchro (scripts/sync-tresorerie.mjs).
const TRESO_URL = 'https://docs.google.com/spreadsheets/d/170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs/edit?gid=716504125';
const canTreso = () => isPresidence() || hasRole('tresoriere');
// Matériel, réparations, échasses et commission couture / costumes : présidence et trésorerie (demande de Rémi, 8 déc.).
const gereMat = () => canTreso();
const treso = { data: null, ops: [], unsub: [], tab: 'ops', q: '', ev: '', bud: '', cpt: '', sens: '', cle: '' };
const plier = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const trNum = (v) => { if (typeof v === 'number') return v; const n = Number(String(v ?? '').replace(/\s|€/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const trEur = (n) => (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const trDate = (v) => (typeof v === 'number' ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : (() => { const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; })());
const trJour = (iso) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'sans date');
const JSONsur = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };
function trParse(x) {
  if (!x) return null;
  return { ...x, rows: JSONsur(x.rows, []), budget: JSONsur(x.budget, []), synthese: JSONsur(x.synthese, []), lists: JSONsur(x.lists, {}) };
}
function trOps() {
  const rows = (treso.data && treso.data.rows) || [];
  let cumul = 0;
  return rows.slice(1).map((r, i) => ({
    row: i + 2, date: trDate(r[0]), nature: String(r[1] ?? '').trim(), budget: String(r[2] ?? '').trim(), compta: String(r[3] ?? '').trim(), event: String(r[4] ?? '').trim(),
    debit: trNum(r[5]), credit: trNum(r[6]), solde: r[7], point: String(r[8] ?? '').trim(), comment: String(r[9] ?? '').trim(), action: String(r[10] ?? '').trim()
  })).filter((o) => o.nature || o.debit || o.credit).map((o) => { cumul += o.credit - o.debit; return { ...o, cumul }; });
}
const trSolde = (ops) => { const l = ops[ops.length - 1]; return l ? (typeof l.solde === 'number' ? l.solde : l.cumul) : 0; };
const trUniq = (ops, k) => [...new Set(ops.map((o) => o[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
// Action à faire seulement si la ligne n'est pas pointée OK et que l'action n'est pas marquée faite.
const actionOuverte = (o) => o.action && o.point !== 'OK' && !/\b(fait|faite|effectue|ok|regle)\b/.test(plier(o.action));
const aFaire = (o) => !['OK', 'DI'].includes(o.point) || actionOuverte(o);
// Budget (onglet Budget A:F) face au réalisé, calculé à partir des opérations de l'onglet Détail
// (colonne « affectation budgétaire »). L'onglet Synthèse ne sert que si aucune affectation ne correspond.
function trBudget(ops = trOps()) {
  const b = (treso.data && treso.data.budget) || [], s = (treso.data && treso.data.synthese) || [];
  const cote = (c0, champ) => {
    const somme = {};
    ops.forEach((o) => { const k = plier(o.budget); if (k && o[champ]) somme[k] = (somme[k] || 0) + o[champ]; });
    const lignes = [], tot = { budget: 0, reel: ops.reduce((n, o) => n + o[champ], 0) };
    let groupe = null, trouve = false;
    b.slice(1).forEach((r, i) => {
      const label = String(r[c0] ?? '').trim();
      if (!label) return;
      const estGroupe = r[c0 + 2] !== '' && r[c0 + 2] != null;
      const budget = trNum(estGroupe ? r[c0 + 2] : r[c0 + 1]);
      if (/^total/i.test(label)) { tot.budget = budget; return; }
      const k = plier(label), direct = somme[k] || 0;
      if (k in somme) trouve = true;
      const sr = s[i + 1] || [];
      const synth = plier(String(sr[c0] ?? '').trim()) === k ? trNum(estGroupe ? sr[c0 + 2] : sr[c0 + 1]) : null;
      const l = { label, budget, reel: direct, groupe: estGroupe, synth };
      if (estGroupe) groupe = l; else if (groupe) groupe.reel += direct;
      lignes.push(l);
    });
    if (!trouve) { lignes.forEach((l) => { l.reel = l.synth; }); }
    return { lignes, tot };
  };
  return { dep: cote(0, 'debit'), rec: cote(3, 'credit') };
}
function trLigne(o) {
  const m = o.credit ? o.credit : -o.debit;
  const pt = o.point || 'à pointer';
  return `<button class="trop" data-action="treso-op" data-row="${o.row}">
    <span class="trd">${esc(trJour(o.date))}</span>
    <span class="trn"><b>${esc(o.nature || '(sans nature)')}</b><small>${esc([o.budget, o.event, o.compta].filter(Boolean).join(' · '))}</small>${o.comment || o.action ? `<small class="trc">${esc([o.comment, o.action ? '👉 ' + o.action : ''].filter(Boolean).join(' · '))}</small>` : ''}</span>
    <span class="tra"><b class="${m < 0 ? 'neg' : 'pos'}">${m > 0 ? '+' : ''}${trEur(m)}</b><span class="trpt p-${esc(plier(o.point) || 'vide')}" ${o.point === 'DI' ? 'title="Non visible sur le compte en banque (don, mécénat…)"' : ''}>${esc(pt)}</span></span>
  </button>`;
}
function abonnerTreso() {
  if (treso.unsub.length) return;
  const rafraichir = () => {
    const cle = (treso.data && treso.data.empreinte) + '|' + (treso.data && treso.data.error) + '|' + treso.ops.map((x) => x.id + x.status).join(',');
    if (cle === treso.cle) return;
    treso.cle = cle;
    const r = (location.hash || '').slice(1).split('/');
    if (r[0] === 'tresorerie' && !document.querySelector('.fenetre-fond')) render();
  };
  treso.unsub.push(onSnapshot(doc(db, 'tresorerie', 'sheet'), (d) => { treso.data = trParse(d.exists() ? d.data() : {}); rafraichir(); }, () => { treso.data = { error: 'lecture refusée', rows: [] }; rafraichir(); }));
  if (canTreso()) treso.unsub.push(onSnapshot(query(collection(db, 'tresoOps'), orderBy('at', 'desc'), limit(30)), (s) => { treso.ops = s.docs.map((d) => ({ id: d.id, ...d.data() })); rafraichir(); }, () => {}));
}
window.addEventListener('hashchange', () => {
  if (!/^#tresorerie/.test(location.hash) && treso.unsub.length) { treso.unsub.forEach((u) => u()); treso.unsub = []; treso.cle = ''; treso.data = null; }
});
async function soldeTreso() {
  try { const s = await getDoc(doc(db, 'tresorerie', 'sheet')); if (!s.exists()) return null; treso.data = trParse(s.data()); const ops = trOps(); return ops.length ? trSolde(ops) : null; } catch { return null; }
}
function carteTreso(solde) {
  return `<a class="treso-carte" href="#tresorerie"><span class="pole-ico" aria-hidden="true">💶</span><span class="grow">${solde != null ? `<b class="${solde < 0 ? 'neg' : ''}">${trEur(solde)}</b>` : ''}<strong>Gestion de la trésorerie</strong><span class="muted">saisir une dépense ou une recette, voir le budget</span></span><span class="fleche">→</span></a>`;
}

async function screenTresorerie() {
  if (!canTreso()) { location.hash = '#bureau'; return; }
  abonnerTreso();
  const t = treso.data, ops = t ? trOps() : [], solde = trSolde(ops);
  const recT = ops.reduce((n, o) => n + o.credit, 0), depT = ops.reduce((n, o) => n + o.debit, 0);
  const lu = t && t.at ? new Date(t.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const tete = `
    <nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › <a href="#bureau/p-tresorerie">💶 Trésorerie</a> › Gestion de la trésorerie</nav>
    <section class="pole-tete tresorerie treso-tete">
      <div class="grow">
        <span class="surtitre">Espace Bureau · Trésorerie</span>
        <h2><span aria-hidden="true">💶</span> Gestion de la trésorerie</h2>
        <p>Chaque opération saisie ici est écrite dans le fichier « Trésorerie 2026/2027 Bergers » dans les 5 minutes.</p>
        <span class="muted">${lu ? `Fichier relu le ${esc(lu)} · ` : ''}<a href="${TRESO_URL}" target="_blank" rel="noopener noreferrer">Ouvrir le fichier ↗</a></span>
      </div>
      <div class="treso-solde"><span>Solde</span><b class="${solde < 0 ? 'neg' : ''}">${t ? trEur(solde) : '…'}</b></div>
    </section>`;
  if (!t) { layout('Trésorerie', tete + '<div class="vide">Chargement du fichier…</div>', { back: true }); return; }
  if (!ops.length) {
    layout('Trésorerie', tete + `<div class="vide">${t.error ? 'Le fichier n’a pas pu être lu : ' + esc(t.error) : 'Le fichier arrive dans l’appli dans les 5 prochaines minutes.'}</div>`, { back: true });
    return;
  }
  const attente = treso.ops.filter((x) => x.status !== 'ok' && Date.now() - Date.parse(x.at || 0) < 864e5);
  const todo = ops.filter(aFaire), evs = trUniq(ops, 'event'), bud = trBudget(ops);
  const pctBudget = bud.dep.tot.budget ? Math.round(depT / bud.dep.tot.budget * 100) + '%' : '—';
  const onglets = [
    { k: 'todo', ico: '✅', n: todo.length, l: 'À pointer / à faire', s: 'pointage, actions', c: 'vert' },
    { k: 'budget', ico: '📊', n: pctBudget, l: 'Budget', s: 'dépenses / budget', c: 'or' },
    { k: 'events', ico: '🎪', n: evs.length, l: 'Par événement', s: 'recettes et dépenses', c: 'rouge' },
    { k: 'ops', ico: '📒', n: ops.length, l: 'Opérations', s: 'toutes les lignes', c: 'bleu' }
  ];
  let corps = '';
  if (treso.tab === 'ops') {
    const opt = (vals, cur) => vals.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
    corps = `<section class="bloc">
      <div class="trfiltres">
        <label class="field recherche"><input id="tr-q" type="search" placeholder="🔎 Rechercher (nature, affectation, commentaire…)" aria-label="Rechercher une opération" value="${esc(treso.q)}"></label>
        <select id="tr-sens" aria-label="Recettes ou dépenses"><option value="">Recettes et dépenses</option><option value="rec" ${treso.sens === 'rec' ? 'selected' : ''}>Recettes seulement</option><option value="dep" ${treso.sens === 'dep' ? 'selected' : ''}>Dépenses seulement</option></select>
        <select id="tr-ev" aria-label="Événement"><option value="">Tous les événements</option>${opt(evs, treso.ev)}</select>
        <select id="tr-bud" aria-label="Affectation globale"><option value="">Toutes les affectations globales</option>${opt(trUniq(ops, 'budget'), treso.bud)}</select>
        <select id="tr-cpt" aria-label="Affectation détail"><option value="">Toutes les affectations détail</option>${opt(trUniq(ops, 'compta'), treso.cpt)}</select>
      </div>
      <div id="tr-tot" class="trsum filtre"></div>
      <div id="tr-liste" class="trliste"></div>
    </section>`;
  } else if (treso.tab === 'budget') {
    const barre = (x) => {
      const p = x.budget && x.reel != null ? Math.min(100, Math.round(x.reel / x.budget * 100)) : 0;
      const trop = x.reel != null && x.budget && x.reel > x.budget;
      return `<div class="trbud ${x.groupe ? 'groupe' : ''}"><div class="trbl"><b>${esc(x.label)}</b><small>${x.reel == null ? 'budget ' + trEur(x.budget) : trEur(x.reel) + ' sur ' + trEur(x.budget)}</small></div><div class="trbar ${trop ? 'trop' : ''}"><i style="width:${p}%"></i></div></div>`;
    };
    const cote = (titre, c) => `<section class="bloc"><h3 class="bloc-titre">${titre}</h3>${c.lignes.map(barre).join('') || '<p class="muted">Rien dans l’onglet Budget.</p>'}${c.tot.budget ? `<div class="trbud total"><div class="trbl"><b>Total</b><small>${c.tot.reel != null ? trEur(c.tot.reel) + ' sur ' : 'budget '}${trEur(c.tot.budget)}</small></div></div>` : ''}</section>`;
    corps = cote('📉 Dépenses', bud.dep) + cote('📈 Recettes', bud.rec) + '<p class="muted">Budget lu dans l’onglet Budget du fichier ; réalisé = total des opérations de l’onglet Détail, rangées par affectation budgétaire.</p>';
  } else if (treso.tab === 'events') {
    corps = `<section class="bloc"><div class="trliste">${evs.map((e) => {
      const os = ops.filter((o) => o.event === e), r = os.reduce((n, o) => n + o.credit, 0), d = os.reduce((n, o) => n + o.debit, 0);
      return `<button class="trop" data-action="treso-ev" data-ev="${esc(e)}"><span class="trd">🎪</span><span class="trn"><b>${esc(e)}</b><small>${os.length} opération${os.length > 1 ? 's' : ''} · recettes ${trEur(r)} · dépenses ${trEur(d)}</small></span><span class="tra"><b class="${r - d < 0 ? 'neg' : 'pos'}">${trEur(r - d)}</b><span class="trpt">résultat</span></span></button>`;
    }).join('')}</div></section>`;
  } else {
    corps = `<section class="bloc"><div class="trliste">${todo.length ? todo.sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(trLigne).join('') : '<div class="vide">Tout est pointé, rien à faire. 🎉</div>'}</div></section>`;
  }
  layout('Trésorerie', `${tete}
    ${canTreso() ? `<div class="trboutons"><button class="btn trdep" data-action="treso-form" data-sens="debit">➖ Ajouter une dépense</button><button class="btn trrec" data-action="treso-form" data-sens="credit">➕ Ajouter une recette</button></div>` : ''}
    ${attente.length ? `<section class="bloc trattente">${attente.map((x) => `<div class="${x.status === 'erreur' ? 'mauvais' : ''}">${x.status === 'erreur' ? `⚠️ ${x.kind === 'delete' ? 'Non supprimé' : 'Non écrit'} dans le fichier : « ${esc(x.nature)} » (${esc(x.error || 'erreur')})` : `⏳ ${x.kind === 'delete' ? 'Suppression' : 'Écriture'} dans le fichier : « ${esc(x.nature)} »… (dans les 5 min)`}</div>`).join('')}</section>` : ''}
    ${caisse.carte()}
    <div class="trtuiles">${onglets.map((x) => `<button class="tile ${treso.tab === x.k ? 'on' : ''}" data-action="treso-tab" data-k="${x.k}" aria-pressed="${treso.tab === x.k}"><span class="ico c-${x.c}" aria-hidden="true">${x.ico}</span><span class="tile-txt"><strong>${esc(String(x.n))}</strong><span>${esc(x.l)}</span><small class="muted">${esc(x.s)}</small></span></button>`).join('')}</div>
    <div class="trsum"><span>Recettes <b class="pos">${trEur(recT)}</b></span><span>Dépenses <b class="neg">${trEur(depT)}</b></span><span>Résultat <b class="${recT - depT < 0 ? 'neg' : 'pos'}">${trEur(recT - depT)}</b></span></div>
    ${corps}
  `, { back: true });
  if (treso.tab === 'ops') {
    const q = document.getElementById('tr-q'), sens = document.getElementById('tr-sens'), ev = document.getElementById('tr-ev'), bu = document.getElementById('tr-bud'), cp = document.getElementById('tr-cpt');
    const liste = document.getElementById('tr-liste'), tot = document.getElementById('tr-tot');
    const dessiner = () => {
      Object.assign(treso, { q: q.value, sens: sens.value, ev: ev.value, bud: bu.value, cpt: cp.value });
      const f = plier(q.value.trim());
      const hits = ops.filter((o) => (!sens.value || (sens.value === 'rec' ? o.credit > 0 : o.debit > 0)) && (!ev.value || o.event === ev.value) && (!bu.value || o.budget === bu.value) && (!cp.value || o.compta === cp.value)
        && (!f || plier([o.nature, o.budget, o.compta, o.event, o.comment, o.action, o.point].join(' ')).includes(f)))
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.row - a.row);
      const filtre = f || sens.value || ev.value || bu.value || cp.value, r = hits.reduce((n, o) => n + o.credit, 0), d = hits.reduce((n, o) => n + o.debit, 0);
      tot.innerHTML = filtre ? `<span>${hits.length} opération${hits.length > 1 ? 's' : ''}</span><span>Recettes <b class="pos">${trEur(r)}</b></span><span>Dépenses <b class="neg">${trEur(d)}</b></span><span>Résultat <b class="${r - d < 0 ? 'neg' : 'pos'}">${trEur(r - d)}</b></span><button class="btn petit secondaire" data-action="treso-effacer">✕ Effacer les filtres</button>` : '';
      tot.hidden = !filtre;
      liste.innerHTML = hits.length ? hits.slice(0, 300).map(trLigne).join('') : '<div class="vide">Aucune opération.</div>';
    };
    q.addEventListener('input', dessiner);
    [sens, ev, bu, cp].forEach((x) => x.addEventListener('change', dessiner));
    dessiner();
  }
}

function formTreso(o, sens) {
  const ops = trOps(), L = (treso.data && treso.data.lists) || {};
  const kind = o ? (o.credit ? 'credit' : 'debit') : sens;
  const auj = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const lecture = !canTreso();
  // Listes déroulantes du fichier ; sinon suggestions tirées des lignes existantes.
  const choix = (col, name, cur, ph, secours) => {
    const vals = L[col];
    if (!vals || !vals.length) return `<input name="${name}" list="tr-${name}" value="${esc(cur || '')}" placeholder="${esc(ph)}" maxlength="200"><datalist id="tr-${name}">${secours.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;
    const opts = cur && !vals.includes(cur) ? [cur, ...vals] : vals;
    return `<select name="${name}"><option value="">— Choisir —</option>${opts.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  };
  const pts = (L[8] && L[8].length) ? L[8] : ['OK', 'KO', 'DI', 'ANT'];
  fenetre(o ? (lecture ? 'Opération' : 'Modifier l’opération') : kind === 'credit' ? '➕ Ajouter une recette' : '➖ Ajouter une dépense', `
    <form id="form-treso" class="vue-col" novalidate>
      <fieldset class="seg trsens" ${lecture ? 'disabled' : ''}><legend class="sr">Sens</legend>${['debit', 'credit'].map((k) => `<label><input type="radio" name="sens" value="${k}" ${k === kind ? 'checked' : ''}> ${k === 'debit' ? '➖ Dépense' : '➕ Recette'}</label>`).join('')}</fieldset>
      <fieldset class="vue-col" ${lecture ? 'disabled' : ''} style="border:0;padding:0;margin:0">
      <div class="grid2"><label class="field">Date<input type="date" name="date" value="${esc((o && o.date) || auj)}" required></label>
      <label class="field">Montant (€)<input name="montant" inputmode="decimal" required value="${o ? esc(String(o.credit || o.debit).replace('.', ',')) : ''}" placeholder="Ex. 57,43"></label></div>
      <label class="field">Nature de l’opération<input name="nature" required maxlength="200" value="${esc((o && o.nature) || '')}" placeholder="Ex. Achat boissons Carrefour"></label>
      <label class="field">Affectation globale${choix(2, 'budget', o && o.budget, 'Choisir ou écrire', trUniq(ops, 'budget'))}</label>
      <label class="field">Affectation détail${choix(3, 'compta', o && o.compta, 'Ex. 606 - Achats alimentaires', trUniq(ops, 'compta'))}</label>
      <label class="field">Type d’évènement${choix(4, 'event', o && o.event, 'Ex. Général asso', trUniq(ops, 'event'))}</label>
      <label class="field">Pointage banque<select name="pointage"><option value="">— Pas encore pointé —</option>${pts.map((p) => `<option ${o && o.point === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
      <label class="field">Commentaire (facultatif)<input name="comment" maxlength="500" value="${esc((o && o.comment) || '')}"></label>
      <label class="field">Action à faire (facultatif)<input name="action" maxlength="300" value="${esc((o && o.action) || '')}" placeholder="Ex. Faire virement"></label>
      </fieldset>
      ${o ? `<p class="muted">Ligne ${o.row} du fichier.</p>` : ''}
      <p class="erreur" role="alert"></p>
      ${lecture ? '' : `<div class="row wrap"><button class="btn" type="submit">${o ? 'Enregistrer dans le fichier' : 'Ajouter au fichier'}</button>${o ? '<button class="btn danger" type="button" data-action="treso-suppr">🗑 Supprimer la ligne</button>' : ''}</div>`}
    </form>`);
  const f = document.getElementById('form-treso');
  const envoyer = async (d) => {
    await addDoc(collection(db, 'tresoOps'), { ...d, by: state.user.uid, byName: (state.profil && state.profil.nom) || '', at: new Date().toISOString(), status: 'pending' });
  };
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(f), g = (k) => String(fd.get(k) || '').trim(), err = f.querySelector('.erreur');
    const m = trNum(g('montant'));
    if (!g('nature')) { err.textContent = 'Indiquez la nature de l’opération.'; return; }
    if (!(m > 0)) { err.textContent = 'Indiquez un montant (ex. 57,43).'; return; }
    if (!g('date')) { err.textContent = 'Indiquez la date.'; return; }
    const d = { kind: o ? 'edit' : 'add', date: g('date'), nature: g('nature'), budget: g('budget'), compta: g('compta'), event: g('event'),
      debit: g('sens') === 'debit' ? m : '', credit: g('sens') === 'credit' ? m : '', pointage: g('pointage'), comment: g('comment'), action: g('action') };
    if (o) Object.assign(d, { row: o.row, expect: o.nature });
    safe(async () => { await envoyer(d); fermerFenetre(); if (!o) confettis(); toast(o ? '✅ Modification envoyée au fichier' : '✅ Opération ajoutée, elle arrive dans le fichier d’ici 5 min'); treso.cle = ''; render(); });
  });
  const sup = f.querySelector('[data-action="treso-suppr"]');
  if (sup) sup.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!confirm(`Supprimer « ${o.nature} » de l’appli ET du fichier ?`)) return;
    safe(async () => { await envoyer({ kind: 'delete', row: o.row, expect: o.nature, nature: o.nature }); fermerFenetre(); toast('🗑 Suppression envoyée au fichier'); treso.cle = ''; render(); });
  });
}

// ---------- Commissions (sous-dossiers du dossier « Commissions » du Drive) ----------
function listeCommissions(drive) {
  if (!drive) return [];
  // Le dossier « Commissions » le plus proche de la racine du Drive (même s'il s'appelle « Les commissions 2026 »…).
  const prof = (x) => { let n = 0, p = x; while (p && p.p !== DRIVE_RACINE && n < 8) { p = drive.parId.get(p.p); n++; } return p ? n : 99; };
  const candidats = drive.items.filter((x) => estDossier(x) && /commissions/i.test(x.n) || (estDossier(x) && /^\W*commission$/i.test(x.n.trim()))).map((x) => ({ x, d: prof(x) })).filter((c) => c.d < 4).sort((a, b) => a.d - b.d);
  const racine = candidats.length ? candidats[0].x : null;
  // Sinon, les dossiers nommés « Commission … » où qu'ils soient.
  const enfants = racine ? drive.enfants(racine.c || racine.i).filter(estDossier) : drive.items.filter((x) => estDossier(x) && /^\W*commission\b/i.test(x.n.trim()) && prof(x) < 5);
  return enfants
    .map((x) => ({ id: x.c || x.i, n: x.n, titre: x.n.replace(/^com(mission)?s?\.?\s+/i, '').trim().replace(/^./, (c) => c.toUpperCase()) }))
    .sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));
}
const EMOJI_COMMISSION = [[/commu/i, '📣'], [/cout/i, '🧵'], [/dans/i, '💃'], [/even|évén/i, '🎉'], [/folk/i, '🎪'], [/mat/i, '🧰']];
const emojiCommission = (t) => (EMOJI_COMMISSION.find(([r]) => r.test(t)) || [null, '🧩'])[1];
// ---------- Fiche de liaison des réparations (commissions Matériel et Costumes, demande de Rémi) ----------
// La présidence et la vice-présidence ajoutent les besoins ; les membres de la commission disent « Je m'en occupe », notent l'avancement et « Réparé ».
const REP_ST = { afaire: ['À réparer', 'rouge'], encours: ['En cours', 'orange'], repare: ['Réparé', 'vert'] };
const commAReparations = (titre) => /mat[ée]riel|costume|couture/i.test(titre || '');
let repVoirFinies = false;
async function remplirReparations(comm) {
  const box = document.getElementById('rep-zone');
  if (!box) return;
  const s = await getDocs(query(collection(db, 'reparations'), where('comm', '==', comm.id))).catch(() => ({ docs: [] }));
  const l = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  const ordre = { afaire: 0, encours: 1, repare: 2 }, moi = state.user.uid;
  l.sort((a, b) => (a.statut === 'repare') - (b.statut === 'repare') || (b.urgence === 'urgent') - (a.urgence === 'urgent') || ordre[a.statut || 'afaire'] - ordre[b.statut || 'afaire'] || String(a.echeance || '9').localeCompare(String(b.echeance || '9')));
  const actives = l.filter((x) => x.statut !== 'repare'), finies = l.filter((x) => x.statut === 'repare');
  const peut = gereMat() || mesCommissions().includes(comm.id);
  const carte = (x) => { const st = REP_ST[x.statut || 'afaire'] || REP_ST.afaire, notes = x.notes || [];
    return `<div class="rep-carte rep-${esc(x.statut || 'afaire')}${x.urgence === 'urgent' && x.statut !== 'repare' ? ' urgent' : ''}">
      <div class="bes-haut"><span class="bes-st ${st[1]}">${st[0]}</span>${x.urgence === 'urgent' && x.statut !== 'repare' ? '<span class="bes-st rouge">🚨 Urgent</span>' : ''}<b class="grow">${esc(x.objet)}</b>${gereMat() ? `<button class="lien" data-rep-edit="${esc(x.id)}" aria-label="Modifier">✎</button>` : ''}</div>
      ${x.detail ? `<div>🔧 ${esc(x.detail)}</div>` : ''}
      <div class="muted rep-meta">${x.echeance ? `📅 Pour le ${esc(new Date(x.echeance + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))} · ` : ''}Demandé par ${esc(x.parNom || 'la présidence')}${x.quiNom ? ` · 🙋 ${esc(x.quiNom)} s’en occupe` : ''}</div>
      ${notes.length ? `<div class="rep-notes">${notes.map((n) => `<div><b>${esc(n.nom)}</b> : ${esc(n.txt)} <span class="muted">${esc(n.le ? new Date(n.le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '')}</span></div>`).join('')}</div>` : ''}
      ${peut ? `<div class="bes-actions">${x.statut === 'repare' ? `<button class="lien" data-rep-st="${esc(x.id)}" data-v="encours">↺ Pas encore réparé</button>`
        : `${x.qui !== moi ? `<button class="chip-moi" data-rep-moi="${esc(x.id)}">🙋 Je m’en occupe</button>` : ''}<button class="btn petit" data-rep-st="${esc(x.id)}" data-v="repare">✅ Réparé</button>`}<button class="lien" data-rep-note="${esc(x.id)}">💬 Ajouter un mot</button></div>` : ''}
    </div>`; };
  box.innerHTML = `<section class="bloc rep-bloc"><div class="row between wrap"><h3 class="bloc-titre">🛠️ Fiche de liaison : réparations</h3><div class="row wrap" style="gap:8px"><span class="chip-nom">${actives.length ? `${actives.length} à réparer` : '🎉 Rien à réparer'}</span>${gereMat() ? '<button class="btn petit" data-rep-ajout>➕ Signaler une réparation</button>' : ''}</div></div>
    ${actives.length ? `<div class="bes-liste">${actives.map(carte).join('')}</div>` : `<div class="vide">🛠️ Aucune réparation en attente.${gereMat() ? ' Ajoutez-en avec « ➕ Signaler une réparation ».' : ''}</div>`}
    ${finies.length ? `<details class="rep-finies"${repVoirFinies ? ' open' : ''}><summary>✅ Réparations terminées (${finies.length})</summary><div class="bes-liste">${finies.map(carte).join('')}</div></details>` : ''}</section>`;
  const parId = Object.fromEntries(l.map((x) => [x.id, x])), ref = (id) => doc(db, 'reparations', id), nomMoi = () => String((state.profil && state.profil.nom) || '').slice(0, 80);
  const encore = () => remplirReparations(comm);
  const fin = box.querySelector('.rep-finies'); if (fin) fin.addEventListener('toggle', () => { repVoirFinies = fin.open; });
  box.querySelectorAll('[data-rep-ajout]').forEach((b) => b.addEventListener('click', () => formReparation(comm, null, encore)));
  box.querySelectorAll('[data-rep-edit]').forEach((b) => b.addEventListener('click', () => formReparation(comm, parId[b.dataset.repEdit], encore)));
  box.querySelectorAll('[data-rep-moi]').forEach((b) => b.addEventListener('click', () => safe(async () => { confettis(b); await updateDoc(ref(b.dataset.repMoi), { qui: moi, quiNom: nomMoi(), statut: 'encours', majLe: serverTimestamp() }); toast('🙋 Merci, vous vous en occupez !'); encore(); })));
  box.querySelectorAll('[data-rep-st]').forEach((b) => b.addEventListener('click', () => safe(async () => { const v = b.dataset.v; if (v === 'repare') confettis(b); await updateDoc(ref(b.dataset.repSt), { statut: v, majLe: serverTimestamp() }); toast(v === 'repare' ? '✅ Bravo, c’est réparé !' : '↺ Remis en cours'); encore(); })));
  box.querySelectorAll('[data-rep-note]').forEach((b) => b.addEventListener('click', () => {
    const x = parId[b.dataset.repNote];
    fenetre('💬 Un mot sur « ' + x.objet + ' »', '<form id="form-rep-note" class="vue-col"><label class="field">Où en est la réparation ?<input name="txt" required maxlength="300" placeholder="Ex. Pièce commandée, prête samedi"></label><button class="btn" type="submit">Ajouter</button></form>');
    document.getElementById('form-rep-note').addEventListener('submit', (ev) => { ev.preventDefault(); const txt = String(new FormData(ev.target).get('txt') || '').trim(); if (!txt) return;
      safe(async () => { await updateDoc(ref(x.id), { notes: [...(x.notes || []), { nom: nomMoi(), txt, le: new Date().toISOString() }].slice(-40), majLe: serverTimestamp() }); fermerFenetre(); toast('💬 Mot ajouté'); encore(); }); });
  }));
}
function formReparation(comm, x, apres) {
  fenetre(x ? '✎ Modifier la réparation' : '🛠️ Signaler une réparation', `<form id="form-rep" class="vue-col">
    <label class="field">Quoi ?<input name="objet" required maxlength="140" value="${esc(x ? x.objet : '')}" placeholder="${/costume|couture/i.test(comm.titre) ? 'Ex. Jupe rouge n°3' : 'Ex. Échasse n°4'}"></label>
    <label class="field">Le problème<input name="detail" maxlength="300" value="${esc(x ? x.detail || '' : '')}" placeholder="${/costume|couture/i.test(comm.titre) ? 'Ex. Ourlet décousu' : 'Ex. Sangle cassée'}"></label>
    <label class="field">Pour quand ? (facultatif)<input type="date" name="echeance" value="${esc(x ? x.echeance || '' : '')}"></label>
    <label class="adh-case"><input type="checkbox" name="urgent" ${x && x.urgence === 'urgent' ? 'checked' : ''}> 🚨 Urgent</label>
    <div class="row wrap"><button class="btn" type="submit">${x ? 'Enregistrer' : 'Ajouter'}</button>${x ? '<button class="btn danger" type="button" id="rep-suppr">🗑️ Supprimer</button>' : ''}</div></form>`);
  document.getElementById('form-rep').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(ev.target).entries());
    const d = { objet: String(v.objet || '').trim(), detail: String(v.detail || '').trim(), echeance: v.echeance || '', urgence: v.urgent ? 'urgent' : 'normale', majLe: serverTimestamp() };
    if (!d.objet) return;
    safe(async () => {
      if (x) await updateDoc(doc(db, 'reparations', x.id), d);
      else await addDoc(collection(db, 'reparations'), { ...d, comm: comm.id, statut: 'afaire', qui: '', quiNom: '', notes: [], par: state.user.uid, parNom: String((state.profil && state.profil.nom) || '').slice(0, 80), le: serverTimestamp() });
      fermerFenetre(); toast(x ? '✔ Modifié' : '🛠️ Réparation signalée'); apres();
    });
  });
  const s = document.getElementById('rep-suppr');
  if (s) s.addEventListener('click', () => { if (confirm('Supprimer cette réparation ?')) safe(async () => { await deleteDoc(doc(db, 'reparations', x.id)); fermerFenetre(); toast('🗑️ Supprimé'); apres(); }); });
}

async function screenCommissions(param) {
  if (!voitCommissions()) { location.hash = '#accueil'; return; }
  baseDrive = '#commissions/';
  const drive = await chargerDrive();
  const toutes = listeCommissions(drive);
  const cEvt = toutes.find((c) => estCommEvt(c.titre));
  if (cEvt && canTreso()) chargerCommEvt().then((v) => { if (v !== cEvt.id) { commEvt = cEvt.id; setDoc(doc(db, 'besoinsConf', 'main'), { comm: cEvt.id }).catch(() => {}); } });
  const visibles = isBureau() ? toutes : toutes.filter((c) => mesCommissions().includes(c.id));
  if (!param) {
    layout('Commissions', `
      ${pageHead('Les Bergers', '🧩', 'Commissions', isBureau() ? 'Toutes les commissions de l’association. Touchez une commission pour ouvrir ses dossiers.' : 'Les commissions dont vous faites partie. Touchez-en une pour ouvrir ses dossiers.', enTeteMaj(drive))}
      ${visibles.length ? `<div class="grille-poles">${visibles.map((c) => `<a class="pole-carte commission" href="#commissions/${esc(c.id)}"><span class="pole-ico" aria-hidden="true">${emojiCommission(c.titre)}</span><span class="grow"><strong>${esc(c.titre)}</strong><span class="muted">${mesCommissions().includes(c.id) ? '⭐ Ma commission' : 'Commission'}</span></span><span class="fleche">→</span></a>`).join('')}</div>`
        : `<div class="vide">🧩 ${drive ? 'Aucune commission pour vous pour l’instant. La présidente peut vous ajouter à une commission depuis la page Membres.' : 'Les dossiers des commissions arrivent bientôt.'}</div>`}
      ${isPresidente() ? '<div class="info-box">🥇 Pour ajouter quelqu’un à une commission : Membres › ✨ Rôles › Commissions.</div>' : ''}
    `);
    return;
  }
  if (!drive) { location.hash = '#commissions'; return; }
  // Commission à laquelle appartient ce dossier.
  const fil = [];
  let it = [...drive.parId.values()].find((x) => (x.c || x.i) === param);
  let comm = toutes.find((c) => c.id === param) || null;
  let k = 0;
  while (it && !comm && k++ < 12) { fil.unshift(it); it = drive.parId.get(it.p); comm = it ? toutes.find((c) => c.id === (it.c || it.i)) : null; }
  if (!comm || !visibles.includes(comm)) { location.hash = '#commissions'; return; }
  const dossier = [...drive.parId.values()].find((x) => (x.c || x.i) === param);
  const titre = comm.id === param ? comm.titre : dossier ? dossier.n : 'Dossier';
  layout(titre, `
    <section class="pole-tete commission">
      <span class="surtitre">Commissions · ${esc(comm.titre)}</span>
      <h2><span aria-hidden="true">${comm.id === param ? emojiCommission(comm.titre) : styleDossier(titre).e}</span> ${esc(titre)}</h2>
      <p>Touchez un dossier pour l’ouvrir, un fichier pour le lire.</p>
      <div class="row wrap">${enTeteMaj(drive)}<a class="lien-drive" href="https://drive.google.com/drive/folders/${esc(param)}" target="_blank" rel="noopener noreferrer">Ouvrir dans Google Drive ↗</a></div>
    </section>
    <nav class="fil" aria-label="Fil d’Ariane"><a href="#commissions">🧩 Commissions</a> › <a href="#commissions/${esc(comm.id)}">${esc(comm.titre)}</a>${fil.map((f) => ` › <a href="#commissions/${esc(f.c || f.i)}">${esc(f.n)}</a>`).join('')}</nav>
    ${comm.id === param && /costume|couture|tenue/i.test(comm.titre) ? `<a class="treso-carte ech-carte" href="#costumes/${esc(comm.id)}"><span class="pole-ico" aria-hidden="true">👗</span><span class="grow"><strong>Les costumes</strong><span class="muted">fille ou garçon : disponibles ou attribués, et à qui</span></span><span class="fleche">→</span></a>` : ''}${comm.id === param && /mat[ée]riel/i.test(comm.titre) ? `<a class="treso-carte ech-carte" href="#echasses/${esc(comm.id)}"><span class="pole-ico" aria-hidden="true">🦩</span><span class="grow"><strong>Les échasses</strong><span class="muted">disponibles ou attribuées, et à qui</span></span><span class="fleche">→</span></a>` : ''}
    ${comm.id === param && estCommEvt(comm.titre) ? idees.carte() : ''}
    ${comm.id === param && commAReparations(comm.titre) ? '<div id="rep-zone"><p class="muted">Chargement des réparations…</p></div>' : ''}
    <section class="bloc"><label class="field recherche"><input id="recherche-doc" placeholder="🔎 Rechercher dans la commission…" aria-label="Rechercher un document"></label></section>
    <div id="resultats" class="liste" hidden></div>
    <div id="vue-bureau" class="vue-col">${contenuDossier(drive, param, false)}</div>
    ${comm.id === param ? '<div id="comm-membres"></div>' : ''}
  `, { back: true });
  brancherRecherche(drive, sousArbre(drive, param));
  if (comm.id === param) remplirMembresCommission(comm);
  if (comm.id === param && commAReparations(comm.titre)) remplirReparations(comm);
}
// Membres de la commission, tout en bas de sa page, comme dans Folk'ondres (demande de Rémi, 27 déc.).
// Les fiches users (e-mail, téléphone, enfants) restent fermées aux simples membres : ils lisent la copie
// des noms seuls, commissionsMembres/<id>, tenue à jour par scripts/sync-commissions.mjs.
async function membresCommission(id) {
  if (voitTout()) {
    const s = await getDocs(query(collection(db, 'users'), where('commissions', 'array-contains', id)));
    return s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((m) => m.statut === 'actif').map((m) => ({ id: m.id, nom: m.nom }));
  }
  const s = await getDoc(doc(db, 'commissionsMembres', id));
  return s.exists() ? s.data().membres || [] : null;
}
async function remplirMembresCommission(comm) {
  const l = await membresCommission(comm.id).catch(() => null);
  const box = document.getElementById('comm-membres');
  if (!box) return;
  const noms = (l || []).filter((m) => m.nom).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  // Repliée : on touche le titre pour voir les noms (Rémi, 27 déc.).
  box.innerHTML = `<details class="bloc an-journal"><summary><h3 class="bloc-titre">👥 Membres de la commission ${esc(comm.titre)}${noms.length ? ` <span class="chip-nom">${noms.length}</span>` : ''}</h3></summary>
    ${noms.length ? `<div class="chips">${noms.map((m) => `<span class="chip-nom chip-pers${m.id === state.user.uid ? ' moi' : ''}">👤 ${esc(m.nom)}</span>`).join('')}</div>`
      : `<div class="vide">${l ? 'Personne n’est encore dans cette commission.' : 'La liste des membres n’est pas disponible pour l’instant.'}</div>`}</details>`;
}

// ---------- Moniteur : mémo des danses et placement des présents ----------
// Formation d'une danse (demande de Rémi) : 0, 1 ou 2 meneurs ; chaque meneur a sa file, le moniteur choisit qui va derrière qui.
// Champs d'une danse : meneurs (0|1|2), tetes [uid, uid], file { uid: 0|1 } ; l'ordre dans une file suit l'ordre de sélection.
// 3e meneur ajouté le 11 déc. (Rémi) : jusqu'à 3 files.
const MAX_MENEURS = 3;
function filesDe(x) {
  const n = Math.min(MAX_MENEURS, Number(x.meneurs) || 0);
  if (!n) return null;
  const ds = x.danseurs || [];
  const tetes = [0, 1, 2].slice(0, n).map((i) => ((x.tetes || [])[i] && ds.includes(x.tetes[i]) ? x.tetes[i] : ''));
  const reste = ds.filter((u) => !tetes.includes(u));
  const fi = (u) => (x.file || {})[u];
  const files = tetes.map((t, i) => ({ meneur: t, suite: n === 1 ? reste : reste.filter((u) => fi(u) === i) }));
  return { n, files, sans: n === 1 ? [] : reste.filter((u) => !(fi(u) >= 0 && fi(u) < n)) };
}
// Danse « Les deux » (mixte) : une formation par groupe, x.formations = { sol: {...}, echasses: {...} } (demande de Rémi).
const GROUPES_DANSE = [['sol', '💃 Au sol'], ['echasses', '🦩 Échasses']];
const vueGroupe = (x, g, catDe) => { const f = (x.formations || {})[g] || {}; return { couple: !!x.couple, meneurs: f.meneurs || 0, tetes: f.tetes || [], file: f.file || {}, danseurs: catDe ? (x.danseurs || []).filter((u) => catDe(u) === g) : (f.danseurs || []) }; };
// Danse en couple (demande de Rémi, 11 déc.) : dans chaque file (ou la liste sans meneur), les danseurs 1-2, 3-4… forment un couple,
// affiché dans une même couleur (appli et PDF). On choisit les couples avec la place de chacun dans la file.
const cplCls = (x, k) => (x.couple ? ` cpl cpl-${Math.floor(k / 2) % 6}` : '');
const cplTag = (x, k) => (x.couple && k % 2 === 0 ? `<span class="cpl-n">💞 ${Math.floor(k / 2) + 1}</span>` : '');
// Le meneur compte comme n° 1 de sa file, le premier derrière lui est le n° 2 (Rémi, 15 déc.).
// Dans une file, le couple de tête est le couple meneur : le meneur + le n° 2 (Rémi, 11 déc.), puis 2-3, 4-5…
const cplClsF = (x, k) => (x.couple ? ` cpl cpl-${Math.floor((k + 1) / 2) % 6}` : '');
const cplTagF = (x, k) => (x.couple && k % 2 === 1 ? `<span class="cpl-n">💞 ${Math.floor((k + 1) / 2) + 1}</span>` : '');
const couplesHtml = (ids, nom, emo) => `<div class="file cpl-liste">${ids.map((u, k) => `<div class="file-suiv cpl cpl-${Math.floor(k / 2) % 6}"><span>${k + 1}</span><span class="grow">${emo(u)} ${esc(nom(u))}</span>${k % 2 === 0 ? `<span class="cpl-n">💞 ${Math.floor(k / 2) + 1}</span>` : ''}</div>`).join('')}</div>`;
function formationHtml(x, nom, emo) {
  if (x.genre === 'tous' && x.formations) {
    return GROUPES_DANSE.map(([g, t]) => { const v = vueGroupe(x, g); return filesDe(v) ? `<div class="files-grp"><b>${t}</b>${filesHtml(v, nom, emo)}</div>` : v.couple && v.danseurs.length ? `<div class="files-grp"><b>${t}</b>${couplesHtml(v.danseurs, nom, emo)}</div>` : ''; }).join('');
  }
  return filesDe(x) ? filesHtml(x, nom, emo) : x.couple && (x.danseurs || []).length ? couplesHtml(x.danseurs, nom, emo) : '';
}
// edit : dans le mémo, flèches ↑ ↓ pour changer l'ordre derrière le meneur (demande de Rémi, 7 déc.) ; grp = groupe de la danse mixte.
function filesHtml(x, nom, emo, edit, grp = '') {
  const f = filesDe(x);
  if (!f) return '';
  return `<div class="files files-${f.n}">${f.files.map((fl, i) => `<div class="file${x.couple ? ' fcpl' : ''}"><div class="file-t">File ${i + 1}</div><div class="file-meneur${x.couple ? ' cpl cpl-0' : ''}"><span class="men-n">1</span>🚩 ${fl.meneur ? `${emo(fl.meneur)} ${esc(nom(fl.meneur))}` : '<i>meneur à choisir</i>'}${x.couple ? '<span class="cpl-n">💞 Couple meneur</span>' : ''}</div>${fl.suite.map((u, k, l) => `<div class="file-suiv${cplClsF(x, k)}">${edit ? `<select class="pos-file" data-pos="${esc(u)}" data-liste="${esc(l.join(','))}" data-grp="${grp}" aria-label="Place dans la file">${l.map((_, j) => `<option value="${j}" ${j === k ? 'selected' : ''}>${j + 2}</option>`).join('')}</select>` : `<span>${k + 2}</span>`}<span class="grow">${emo(u)} ${esc(nom(u))}</span>${cplTagF(x, k)}${edit ? `<button type="button" class="nav-btn ord-btn" data-ord="-1" data-ou="${esc(u)}" data-ov="${esc(l[k - 1] || '')}" data-grp="${grp}" aria-label="Monter" ${k ? '' : 'disabled'}>↑</button><button type="button" class="nav-btn ord-btn" data-ord="1" data-ou="${esc(u)}" data-ov="${esc(l[k + 1] || '')}" data-grp="${grp}" aria-label="Descendre" ${k < l.length - 1 ? '' : 'disabled'}>↓</button>` : ''}</div>`).join('') || '<div class="muted">personne derrière</div>'}</div>`).join('')}</div>${f.sans.length ? `<p class="muted" style="margin:0">À répartir : ${f.sans.map((u) => esc(nom(u))).join(', ')}</p>` : ''}`;
}
// Garçon / fille (pour la tenue) et niveau de chaque danseur (demande de Rémi), réglés par le moniteur : danseursInfo/<uid ou uid__enfant>.
// « Intermédiaire » ajouté ensuite (Rémi, 6 déc.) : valeur 1.5 pour ne pas changer les niveaux déjà donnés.
const NIVEAUX = [[1, '🌱', 'Débutant'], [1.5, '🌿', 'Intermédiaire'], [2, '⭐', 'Confirmé'], [3, '🏆', 'Expert']];
const emoNiveau = (v) => (NIVEAUX.find(([k]) => k === Number(v)) || [])[1] || '';
async function chargerInfosDanseurs() {
  const sn = await getDocs(collection(db, 'danseursInfo')).catch(() => null);
  return sn ? Object.fromEntries(sn.docs.map((d) => [d.id, d.data()])) : {};
}
const tagDanseur = (i) => { if (!i) return ''; const n = NIVEAUX.find(([k]) => k === Number(i.niveau)); const t = (i.sexe === 'g' ? '👦' : i.sexe === 'f' ? '👧' : '') + (n ? n[1] : ''); return t ? ` <span class="tag-danseur" title="${i.sexe === 'g' ? 'Garçon' : i.sexe === 'f' ? 'Fille' : ''}${n ? ' · ' + n[2] : ''}">${t}</span>` : ''; };
// Danseurs hors appli (demande de Rémi, 6 déc.) : sur chaque sortie ou entraînement, la présidence ajoute elle-même
// des danseurs sans compte (échasses ou sol, tenue garçon ou fille, niveau), pour que le moniteur les ait dans son mémo.
// Rien n'est gardé d'une sortie à l'autre (choix de Rémi) : presences (ou reponses) /m_<id> {reponse 'oui', categorie, nom, sexe, niveau, manuel: true}.
const zoneManuels = (e) => (isPresidence() && e && e.id && estSortie(e) ? `<div class="manuels-zone" data-ev="${esc(e.id)}"></div>` : '');
const formManuel = () => `<form class="form-manuel vue-col">
    <label class="field">Prénom et nom<input name="nom" required maxlength="60" placeholder="ex. Léa Martin"></label>
    <div class="chips" data-champ="categorie">${[['echasses', '🦩 Échasses'], ['sol', '💃 Au sol']].map(([v, l], i) => `<button type="button" class="chip ${i ? '' : 'on'}" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="chips" data-champ="sexe">${[['g', '👦 Tenue garçon'], ['f', '👧 Tenue fille']].map(([v, l]) => `<button type="button" class="chip" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="chips" data-champ="niveau">${NIVEAUX.map(([v, e, l]) => `<button type="button" class="chip" data-v="${v}">${e} ${l}</button>`).join('')}</div>
    <button class="btn petit" type="submit">➕ Ajouter à ce rendez-vous</button></form>`;
async function remplirManuels() {
  for (const z of document.querySelectorAll('.manuels-zone')) {
    const id = z.dataset.ev;
    const pres = await loadSub(evPath(id).join('/') + '/' + presColl(id)).catch(() => ({}));
    const liste = Object.entries(pres).filter(([k, p]) => k.startsWith('m_') && p.manuel).map(([k, p]) => ({ k, ...p })).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
    z.innerHTML = `<div class="enfants-titre">✍️ Danseurs hors appli${liste.length ? ` · ${liste.length}` : ''}</div>
      <p class="muted" style="margin:0 0 6px">Réservé à la présidence : des danseurs sans compte, ajoutés pour ce rendez-vous seulement. Le moniteur les voit présents dans son mémo.</p>
      ${liste.map((m) => `<div class="enfant-ligne"><span class="grow">${m.categorie === 'sol' ? '💃' : '🦩'} ${esc(m.nom)}${tagDanseur(m)}</span><button type="button" class="nav-btn" data-man-suppr="${esc(m.k)}" aria-label="Retirer ${esc(m.nom)}">🗑️</button></div>`).join('')}
      <details class="manuel-ajout"><summary class="btn petit secondaire">➕ Ajouter un danseur hors appli</summary>${formManuel()}</details>`;
    z.querySelectorAll('[data-man-suppr]').forEach((b) => b.addEventListener('click', () => safe(async () => { await deleteDoc(presDoc(id, b.dataset.manSuppr)); toast('🗑️ Retiré'); remplirManuels(); })));
    const fo = z.querySelector('.form-manuel');
    const val = { categorie: 'echasses', sexe: '', niveau: 0 };
    fo.querySelectorAll('[data-champ]').forEach((g) => g.addEventListener('click', (ev) => {
      const b = ev.target.closest('.chip'); if (!b) return;
      const c = g.dataset.champ, v = c === 'niveau' ? Number(b.dataset.v) : b.dataset.v;
      val[c] = c !== 'categorie' && val[c] === v ? (c === 'niveau' ? 0 : '') : v;
      g.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', String(x.dataset.v) === String(val[c])));
    }));
    fo.addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
      const nom = fo.nom.value.trim(); if (!nom) return;
      const k = 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      await setDoc(presDoc(id, k), { reponse: 'oui', categorie: val.categorie, nom, sexe: val.sexe, niveau: val.niveau, manuel: true, le: serverTimestamp() });
      toast('Danseur ajouté'); confettis(fo.querySelector('button[type=submit]')); remplirManuels();
    }); });
  }
}
async function screenDanseursInfo() {
  const [membres, infos] = await Promise.all([loadMembres().catch(() => []), chargerInfosDanseurs()]);
  const gens = [];
  membres.filter((m) => m.statut === 'actif').forEach((m) => {
    const r = m.roles || [];
    if (r.includes('echasses') || r.includes('sol')) gens.push({ k: m.id, nom: m.nom || '?', cat: r.includes('echasses') ? 'echasses' : 'sol' });
    (m.enfants || []).forEach((en) => gens.push({ k: m.id + '__' + en.id, nom: en.prenom + ' 👶', cat: en.categorie === 'echasses' ? 'echasses' : 'sol' }));
  });
  gens.sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
  const ligne = (g) => { const i = infos[g.k] || {}; return `<div class="di-ligne" data-k="${esc(g.k)}"><b class="grow">${esc(g.nom)}</b>
      <span class="chips">${[['g', '👦 Garçon'], ['f', '👧 Fille']].map(([v, l]) => `<button type="button" class="chip ${i.sexe === v ? 'on' : ''}" data-di="sexe" data-v="${v}">${l}</button>`).join('')}</span>
      <span class="chips">${NIVEAUX.map(([v, e, l]) => `<button type="button" class="chip ${Number(i.niveau) === v ? 'on' : ''}" data-di="niveau" data-v="${v}" title="${l}">${e} ${l}</button>`).join('')}</span></div>`; };
  const bloc = (c, t) => { const l = gens.filter((g) => g.cat === c); return l.length ? `<section class="bloc"><h3 class="bloc-titre">${t} (${l.length})</h3><div class="di-liste">${l.map(ligne).join('')}</div></section>` : ''; };
  layout('Mes danseurs', `<nav class="fil" aria-label="Fil d’Ariane"><a href="#entraineur">🎯 Moniteur</a> › Garçon / fille et niveau</nav>
    ${pageHead('Espace moniteur', '👦👧', 'Garçon / fille et niveau', 'Touchez pour régler. Dans le mémo, chaque danseur affiche 👦 ou 👧 (pour les tenues) et son niveau 🌱 🌿 ⭐ 🏆 ; les plus expérimentés sont proposés en premier pour les placements.')}
    ${bloc('echasses', '🦩 Échassiers')}${bloc('sol', '💃 Danseurs au sol')}${gens.length ? '' : '<div class="vide">Aucun danseur pour l’instant.</div>'}`, { back: true });
  document.querySelectorAll('[data-di]').forEach((b) => b.addEventListener('click', () => safe(async () => {
    const l = b.closest('.di-ligne'), k = l.dataset.k, champ = b.dataset.di, v = champ === 'niveau' ? Number(b.dataset.v) : b.dataset.v;
    const i = { ...(infos[k] || {}) }, enleve = i[champ] === v;
    if (enleve) delete i[champ]; else i[champ] = v;
    infos[k] = i;
    await setDoc(doc(db, 'danseursInfo', k), { sexe: i.sexe || '', niveau: i.niveau || 0, le: serverTimestamp() });
    l.querySelectorAll(`[data-di="${champ}"]`).forEach((x) => x.classList.toggle('on', !enleve && String(x.dataset.v) === String(v)));
    if (!enleve) confettis(b);
  })));
}
async function screenEntraineur(param) {
  if (!isEntraineur()) { location.hash = '#accueil'; return; }
  // Participation des membres aussi pour le moniteur (demande de Rémi), sur sa propre page.
  if (param === 'danseurs') return screenDanseursInfo();
  if (param === 'participation') {
    layout('Participation', `<nav class="fil" aria-label="Fil d’Ariane"><a href="#entraineur">🎯 Moniteur</a> › Participation</nav>
      ${pageHead('Espace moniteur', '📊', 'Participation des membres', 'Qui est venu aux entraînements, aux sorties et aux autres rendez-vous de la saison. Le podium récompense les plus fidèles !')}
      ${carteParticipation()}`, { back: true });
    remplirParticipation();
    return;
  }
  const now = new Date(Date.now() - 6 * 3600e3), fin = new Date(Date.now() + 75 * 86400e3);
  // Entraînements et sorties de l'appli, plus les rendez-vous des agendas Google ouverts aux danseurs ou aux moniteurs.
  // Seulement les sorties et les entraînements (demande de Rémi) : pas les événements, y compris ceux des agendas Google reliés.
  const evts = (await loadEvents()).filter((e) => ['entrainement', 'sortie'].includes(e.externe ? genreExt(e) : e.type) && toDate(e.debut) >= now && toDate(e.debut) < fin);
  const memos = {}, nbOui = {}, nbMus = {}, nbCat = {};
  const membresP = loadMembres().catch(() => []);
  await Promise.all(evts.slice(0, 30).map(async (e) => {
    const [m, p] = await Promise.all([getDoc(memoDoc(e.id)).catch(() => null), getDocs(collection(db, ...evPath(e.id), presColl(e.id))).catch(() => null)]);
    if (m && m.exists()) memos[e.id] = m.data();
    nbOui[e.id] = p ? p.docs.filter((d) => d.data().reponse === 'oui').length : 0;
    nbMus[e.id] = p ? p.docs.filter((d) => d.data().reponse === 'oui' && d.data().categorie === 'musicien').length : 0;
    const pres = Object.fromEntries((p ? p.docs : []).map((d) => [d.id, d.data()]));
    nomsAJour(pres, await membresP);
    const nbDanse = (c) => Object.values(pres).filter((x) => x.reponse === 'oui' && x.categorie === c).length;
    nbCat[e.id] = { echasses: nbDanse('echasses'), sol: nbDanse('sol') };
  }));
  // État du mémo, pour voir d'un coup d'œil ce qu'il reste à faire (demande de Rémi : plus facile et ludique).
  const etatMemo = (m) => { const l = (m && m.danses) || []; if (!l.length) return ['afaire', '⚠️ À préparer']; return l.every((x) => (x.danseurs || []).length) ? ['pret', '✅ Prêt'] : ['encours', '✏️ En cours']; };
  const liste = evts.slice(0, 30), prets = liste.filter((e) => etatMemo(memos[e.id])[0] === 'pret').length;
  layout('Moniteur', `
    ${pageHead('Espace moniteur', '🎯', 'Mémo des danses', 'Touchez un rendez-vous, ajoutez vos danses, puis touchez les prénoms pour placer les danseurs présents.')}
    <a class="coach-part" href="#entraineur/participation"><span class="cp-ico" aria-hidden="true">📊</span><span class="grow"><b>Participation des membres</b><small>Qui vient le plus ? Podium 🥇🥈🥉 et présences de la saison</small></span><span class="cp-fleche" aria-hidden="true">→</span></a>
    <a class="coach-part cp-danseurs" href="#entraineur/danseurs"><span class="cp-ico" aria-hidden="true">👦👧</span><span class="grow"><b>Mes danseurs</b><small>Garçon ou fille pour la tenue, niveau 🌱 🌿 ⭐ 🏆 pour les placements</small></span><span class="cp-fleche" aria-hidden="true">→</span></a>
    ${liste.length ? `<div class="coach-score"><span class="cs-ico" aria-hidden="true">${prets === liste.length ? '🏆' : prets ? '💪' : '🎯'}</span><div class="grow"><b>${prets} mémo${prets > 1 ? 's' : ''} prêt${prets > 1 ? 's' : ''} sur ${liste.length}</b><div class="bar"><div style="width:${Math.round((prets / liste.length) * 100)}%"></div></div></div></div>` : ''}
    <div class="liste">${liste.map((e, idx) => {
      const d = toDate(e.debut), m = memos[e.id], n = (m && m.danses || []).length, [ek, el] = etatMemo(m), c = nbCat[e.id] || {};
      return `<a class="item memo-ligne em-${ek}${idx === 0 ? ' prochain' : ''}" href="#memo/${esc(e.id)}">${idx === 0 ? '<span class="tile-proche">⏰ Le prochain</span>' : ''}<div class="date t-${esc(e.type)}${brille(e)}"${extStyle(e)}><small>${fmtJour(d)}</small><b>${d.getDate()}</b><small>${fmtMois(d)}</small></div>
        <div class="grow"><div>${compteRebours(d)}</div><b class="memo-titre">${e.externe ? '📅' : TYPE_EMOJI[e.type] || ''} ${esc(e.titre)}</b>${e.externe ? `<div class="muted">${esc(e.agenda)}</div>` : ''}<div class="muted">${e.journee ? 'Toute la journée' : fmtHeure(d)}</div>
          <div class="coach-chips"><span class="cc">🦩 ${c.echasses || 0}</span><span class="cc">💃 ${c.sol || 0}</span>${e.besoinMusiciens || nbMus[e.id] ? `<span class="cc">🎶 ${nbMus[e.id] || 0}</span>` : ''}<span class="cc">🎵 ${n} danse${n > 1 ? 's' : ''}</span><span class="cc etat-${ek}">${el}</span></div></div><span class="fleche">→</span></a>`;
    }).join('') || '<div class="vide">Aucun entraînement ni sortie dans les semaines à venir.</div>'}</div>
  `);
}
// Vrai fichier PDF fabriqué dans le téléphone (demande de Rémi, 7 déc.) : window.print() ne fait rien dans l'appli installée
// (iPhone, Android). La fiche est dessinée hors écran, découpée en pages A4 sans couper une danse, puis proposée à partager ou télécharger.
async function exporterPdf(el, titre, direct) {
  toast('⏳ Création du PDF…');
  const [{ default: h2c }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')]);
  el.classList.add('fp-capture');
  await Promise.all([...el.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
  // Mise en page d'abord (positions des blocs), puis UNE image par page A4 : une danse n'est jamais coupée (Rémi, 11 déc.),
  // les images restent petites (tablettes) et il n'y a que quelques passages de html2canvas (iPhone/iPad lents, 15 déc.).
  const blocs = [];
  [...el.children].forEach((x) => { if (x.tagName === 'SECTION' && !x.classList.contains('fp-pres')) blocs.push(...x.children); else blocs.push(x); });
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const marge = 12, larg = 210 - 2 * marge, hautMm = 297 - 2 * marge;
  const pxParMm = el.offsetWidth / larg, hautPx = hautMm * pxParMm;
  try {
    const vis = blocs.filter((x) => x.offsetHeight), r0 = el.getBoundingClientRect();
    const pos = vis.map((x) => { const r = x.getBoundingClientRect(); return { top: r.top - r0.top, bas: r.bottom - r0.top, titre: x.tagName === 'H2' }; });
    const pages = [];
    let debut = 0, cur = [];
    pos.forEach((p, k) => {
      const suite = p.titre && pos[k + 1] ? pos[k + 1].bas : p.bas; // un titre reste avec le bloc suivant
      if (cur.length && suite - debut > hautPx) { pages.push(cur); cur = []; debut = p.top; }
      cur.push(k);
    });
    if (cur.length) pages.push(cur);
    const echelle = Math.min(2, Math.max(1.5, window.devicePixelRatio || 2));
    for (const [n, idx] of pages.entries()) {
      // Copie de la fiche avec seulement les blocs de cette page ; on ne recopie pas le reste de l'appli (bien plus rapide sur iPhone/iPad).
      const copie = el.cloneNode(true);
      const blocsCopie = [];
      [...copie.children].forEach((x) => { if (x.tagName === 'SECTION' && !x.classList.contains('fp-pres')) blocsCopie.push(...x.children); else blocsCopie.push(x); });
      const garder = new Set(idx.map((k) => blocs.indexOf(vis[k])));
      blocsCopie.forEach((x, k) => { if (!garder.has(k)) x.remove(); });
      [...copie.querySelectorAll('section')].forEach((x) => { if (!x.children.length) x.remove(); });
      document.body.appendChild(copie);
      try {
        const c = await h2c(copie, { scale: echelle, backgroundColor: '#ffffff', useCORS: true, logging: false, ignoreElements: (x) => document.body.contains(x) && x !== document.body && !x.contains(copie) && !copie.contains(x) });
        const hMm = Math.min(hautMm, c.height / echelle / pxParMm);
        if (n) pdf.addPage();
        pdf.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', marge, marge, larg, hMm);
        c.width = c.height = 0;
      } finally { copie.remove(); }
    }
  } finally { el.classList.remove('fp-capture'); }
  proposerPdf(pdf.output('blob'), titre, direct);
}
// Nom simple (sans accents ni espaces) : WhatsApp refuse parfois les autres (Rémi, 7 déc.).
const nomPdf = (titre) => (String(titre).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'memo') + '.pdf';
function proposerPdf(blob, titre, direct) {
  const nom = nomPdf(titre);
  const fichier = new File([blob], nom, { type: 'application/pdf' });
  const url = URL.createObjectURL(fichier);
  // Bouton « ⬇️ » du mémo : téléchargement direct, sans fenêtre (demande de Rémi, 7 déc.).
  if (direct) { const a = document.createElement('a'); a.href = url; a.download = nom; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 4000); toast('⬇️ PDF téléchargé'); return; }
  const partage = !!(navigator.canShare && navigator.canShare({ files: [fichier] }));
  fenetre('📄 PDF prêt', `<div class="vue-col"><p style="margin:0"><b>${esc(nom)}</b></p>
    ${partage ? '<button class="btn" type="button" id="pdf-partager">📤 Partager ou enregistrer</button>' : ''}
    <a class="btn ${partage ? 'secondaire' : ''}" href="${url}" download="${esc(nom)}">⬇️ Télécharger le PDF</a>
    <a class="btn secondaire" href="${url}" target="_blank" rel="noopener">👀 Ouvrir</a></div>`);
  const bp = document.getElementById('pdf-partager');
  // Seulement le fichier, sans titre ni texte : avec un texte, WhatsApp n'envoie que le texte ou refuse le partage.
  if (bp) bp.addEventListener('click', () => navigator.share({ files: [fichier] }).catch((err) => {
    if (err && err.name === 'AbortError') return;
    const a = document.createElement('a'); a.href = url; a.download = nom; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 4000);
    toast('Partage impossible ici : le PDF est téléchargé, envoyez-le depuis WhatsApp (📎 › Document).');
  }));
}
async function screenMemo(id) {
  if (!isEntraineur()) { location.hash = '#accueil'; return; }
  let e = null;
  if (id.startsWith('x~')) e = (await loadAgendasExt()).evts.find((x) => x.id === id) || null;
  else { const s = await getDoc(doc(db, 'evenements', id)); if (s.exists()) e = { id, ...s.data() }; }
  if (!e) { layout('Introuvable', '<p>Ce rendez-vous n’existe plus.</p>', { back: true }); return; }
  const [pres, m, membres, infos] = await Promise.all([loadSub(evPath(id).join('/') + '/' + presColl(id)), getDoc(memoDoc(id)), loadMembres().catch(() => []), chargerInfosDanseurs()]);
  Object.entries(pres).forEach(([uid, p]) => { if (p.manuel) infos[uid] = { sexe: p.sexe || '', niveau: Number(p.niveau) || 0 }; });
  const tagD = (uid) => tagDanseur(infos[uid]);
  // Échasses ou sol d'après le rôle actuel du membre (rôles Danseur échasses / Danseuse au sol), sinon d'après sa réponse.
  nomsAJour(pres, membres);
  const rolesDe = Object.fromEntries(membres.map((x) => [x.id, x.roles || []]));
  // Enfants inscrits : seulement leur prénom pour le moniteur (demande de Rémi), sans « enfant de … ».
  Object.values(pres).forEach((p) => { if (p.enfant || /\(enfant de /.test(p.nom || '')) p.nom = String(p.nom || '').replace(/\s*\(enfant de [^)]*\)\s*$/, ''); });
  // Le mémo et son PDF affichent le surnom quand il y en a un (Rémi, 27 déc.).
  Object.values(pres).forEach((p) => { p.nom = nomCourt(p); });
  const dE = danseDe(e);
  Object.entries(pres).forEach(([uid, p]) => { const r = rolesDe[uid]; if (r) p.categorie = dE ? (r.includes(dE) ? dE : r.includes('musicien') ? 'musicien' : 'autre') : r.includes('echasses') ? 'echasses' : r.includes('sol') ? 'sol' : r.includes('musicien') ? 'musicien' : 'autre'; });
  // Rendez-vous « échasses uniquement » ou « sol uniquement » : les enfants de l'autre danse n'apparaissent pas.
  const autreDanse = {};
  if (dE) Object.entries(pres).forEach(([uid, p]) => { if (p.enfant && p.categorie !== dE) { autreDanse[uid] = p; delete pres[uid]; } });
  const memo = m.exists() ? m.data() : { note: '', danses: [] };
  // Jamais de danseur sans nom (Rémi, 27 déc.) : une personne placée dans une danse peut ensuite sortir des réponses
  // (danseur hors appli retiré, enfant passé à l'autre danse). On garde le nom enregistré avec le mémo et on propose de la retirer.
  const nomsGardes = nomsDuMemo(memo);
  Object.entries(autreDanse).forEach(([uid, p]) => { if (p.nom) nomsGardes[uid] = p.nom; });
  const sorti = (u) => !pres[u];
  const nomSeul = (u) => (pres[u] && pres[u].nom) || nomsGardes[u] || SANS_NOM;
  const nomDe = (u) => nomSeul(u) + (sorti(u) ? (autreDanse[u] ? ` (${DANSE_LIB_COURT[autreDanse[u].categorie] || 'autre danse'})` : ' (plus inscrit)') : '');
  let danses = (memo.danses || []).map((x) => ({ couple: !!x.couple, nom: x.nom || '', notes: x.notes || '', danseurs: [...(x.danseurs || [])], genre: x.genre || '', meneurs: Number(x.meneurs) || 0, tetes: [...(x.tetes || [])], file: { ...(x.file || {}) }, formations: JSON.parse(JSON.stringify(x.formations || {})) }));
  // Seuls les danseurs, musiciens et enfants comptent : un membre sans ces rôles (ex. compte des Bergers) n'apparaît pas (demande de Rémi).
  const gens = Object.entries(pres).filter(([uid, p]) => !(rolesDe[uid] && p.categorie === 'autre')).map(([uid, p]) => ({ uid, ...p })).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
  const groupe = (rep) => gens.filter((g) => g.reponse === rep);
  const niv = (g) => Number((infos[g.uid] || {}).niveau) || 0;
  const cat = (g) => (g.categorie === 'echasses' ? '🦩' : g.categorie === 'sol' ? '💃' : g.categorie === 'musicien' ? '🎵' : '🙂');
  const CATS = [['echasses', '🦩 Échasses'], ['sol', '💃 Au sol'], ['musicien', '🎶 Musiciens'], ['autre', '🙂 Autres']];
  const deCat = (l, k) => l.filter((g) => (k === 'autre' ? !['echasses', 'sol', 'musicien'].includes(g.categorie) : g.categorie === k));
  // Musiciens : le moniteur voit tout de suite s'il y en a et qui (demande de Rémi).
  const musiciens = gens.filter((g) => g.reponse === 'oui' && g.categorie === 'musicien');
  const blocMusiciens = e.besoinMusiciens || musiciens.length ? `<section class="bloc memo-musiciens"><h3 class="bloc-titre">🎶 Musiciens</h3>${musiciens.length ? `<p style="margin:0"><b>${musiciens.length} musicien${musiciens.length > 1 ? 's' : ''} vien${musiciens.length > 1 ? 'nent' : 't'} :</b> ${musiciens.map((g) => `<span class="chip-nom">🎵 ${esc(g.nom)}</span>`).join(' ')}</p>` : '<p class="muted" style="margin:0">Musiciens demandés, mais aucun n’a encore dit qu’il venait.</p>'}</section>` : '<section class="bloc memo-musiciens"><h3 class="bloc-titre">🎶 Musiciens</h3><p class="muted" style="margin:0">Pas de musiciens demandés pour ce rendez-vous : musique enregistrée.</p></section>';
  const parCat = (l, rendu) => CATS.map(([k, t]) => { const x = deCat(l, k); return x.length ? `<div class="memo-cat"><span class="memo-cat-t">${t} (${x.length})</span><span class="memo-cat-l">${x.map(rendu).join('')}</span></div>` : ''; }).join('');
  // Danse « Mixte, tous au sol » : c'est la tenue (garçon / fille) qui compte, pas échasses / sol (Rémi, 20 déc.).
  const TENUES = [['g', '👦 Tenue garçon'], ['f', '👧 Tenue fille'], ['', '❔ Tenue à renseigner']];
  const parTenue = (l, rendu) => TENUES.map(([k, t]) => { const x = l.filter((g) => (((infos[g.uid] || {}).sexe) || '') === k); return x.length ? `<div class="memo-cat"><span class="memo-cat-t">${t} (${x.length})</span><span class="memo-cat-l">${x.map(rendu).join('')}</span></div>` : ''; }).join('');
  const d = toDate(e.debut);
  layout('Mémo', `
    <section class="pole-tete memo-tete">
      <span class="surtitre">Espace moniteur · ${esc(e.externe ? e.agenda : TYPES[e.type] || '')}</span>
      <h2><span aria-hidden="true">${e.externe ? '📅' : TYPE_EMOJI[e.type] || '🎯'}</span> ${esc(e.titre)}</h2>
      <p>${esc(fmtDate(d))}${e.journee ? '' : ', ' + fmtHeure(d)}${e.lieu ? ' · ' + esc(e.lieu) : ''}</p>
      ${e.externe ? '' : `<a class="lien-drive" href="#evenement/${esc(id)}">Voir la fiche →</a>`}
    </section>
    <div id="memo-etapes" class="memo-etapes"></div>
    ${blocMusiciens}
    <section class="bloc"><h3 class="bloc-titre">🙋 Réponses des danseurs</h3>
      <div class="memo-rep"><b>✅ Présents (${groupe('oui').length})</b>${(() => { const ech = groupe('oui').filter((g) => g.categorie === 'echasses'), gg = ech.filter((g) => (infos[g.uid] || {}).sexe === 'g').length, ff = ech.filter((g) => (infos[g.uid] || {}).sexe === 'f').length; return gg || ff ? `<div class="memo-tenues">🦩 Tenues échasses : <b>👦 ${gg} garçon${gg > 1 ? 's' : ''}</b> · <b>👧 ${ff} fille${ff > 1 ? 's' : ''}</b>${ech.length - gg - ff ? ` · ${ech.length - gg - ff} à renseigner` : ''}</div>` : ''; })()}${(() => {
        // Récap par niveau (Rémi, 16 déc.), comme celui des tenues : danseurs présents (échasses et sol).
        const ds = groupe('oui').filter((g) => ['echasses', 'sol'].includes(g.categorie));
        const parNiv = [...NIVEAUX].reverse().map(([v, e, l]) => [e, l, ds.filter((g) => Number((infos[g.uid] || {}).niveau) === v).length]).filter((x) => x[2]);
        const sans = ds.length - parNiv.reduce((a, x) => a + x[2], 0);
        return parNiv.length ? `<div class="memo-tenues">⭐ Niveaux : ${parNiv.map(([e, l, n]) => `<b>${e} ${n} ${l.toLowerCase()}${n > 1 ? 's' : ''}</b>`).join(' · ')}${sans ? ` · ${sans} à renseigner` : ''}</div>` : '';
      })()}${parCat(groupe('oui'), (g) => `<span class="chip-nom">${esc(g.nom)}${tagD(g.uid)}</span>`) || '<span class="muted">personne pour l’instant</span>'}</div>
      <div class="memo-rep"><b>❌ Absents (${groupe('non').length})</b><span>${groupe('non').map((g) => `<span class="chip-nom non">${esc(g.nom)}</span>`).join('') || '<span class="muted">personne</span>'}</span></div>
      <a class="lien-drive" href="#entraineur/danseurs">👦👧 ⭐ Garçon / fille et niveau des danseurs →</a>
    </section>
    <form id="form-memo" class="vue-col">
      <section class="bloc"><h3 class="bloc-titre">📝 Mémo général</h3>
        <label class="field"><textarea name="note" rows="3" maxlength="2000" placeholder="Échauffement, points à travailler, tenue…">${esc(memo.note || '')}</textarea></label>
      </section>
      <section class="bloc"><h3 class="bloc-titre">🎵 Danses à faire</h3>
        <div id="memo-danses" class="vue-col"></div>
        <div class="row wrap"><input id="memo-nouvelle" class="champ" maxlength="120" placeholder="Nom de la danse (ex. Rondeau)" aria-label="Nom de la danse"><button class="btn petit secondaire" type="button" id="memo-ajout">➕ Ajouter la danse</button></div>
        <div id="memo-connues" class="memo-connues"></div>
      </section>
      <div class="memo-barre"><span id="memo-sauve" class="memo-sauve">✔ À jour</span><button class="btn" type="submit">💾 Enregistrer</button><button class="btn secondaire" type="button" id="memo-pdf" aria-label="Partager le PDF">📤 PDF</button><button class="btn secondaire" type="button" id="memo-dl" aria-label="Télécharger le PDF">⬇️ PDF</button></div>
    </form>
  `, { back: true });
  const zone = document.getElementById('memo-danses');
  // Seuls les danseurs (sol ou échasses) se placent dans les danses ; les musiciens ont leur encadré.
  // Les plus expérimentés d'abord (niveau donné par le moniteur), pour placer plus vite les meneurs (demande de Rémi).
  const candidats = groupe('oui').filter((g) => ['echasses', 'sol'].includes(g.categorie)).sort((a, b) => niv(b) - niv(a) || String(a.nom).localeCompare(String(b.nom), 'fr'));
  const emoDe = (u) => (sorti(u) ? '⚠️' : cat(pres[u]));
  const catLive = (u) => (pres[u] || {}).categorie;
  // Formations des danses mixtes, avec la liste des danseurs de chaque groupe (pour la fiche et l'impression).
  const formationsSauvees = (x) => (x.genre === 'tous' ? Object.fromEntries(GROUPES_DANSE.map(([g]) => { const v = vueGroupe(x, g, catLive); return [g, { meneurs: Math.min(MAX_MENEURS, Number(v.meneurs) || 0), tetes: v.tetes.slice(0, MAX_MENEURS).map((u) => (v.danseurs.includes(u) ? u : '')), file: Object.fromEntries(Object.entries(v.file).filter(([u]) => v.danseurs.includes(u))), danseurs: v.danseurs }]; })) : null);
  const formationMixte = (x) => GROUPES_DANSE.map(([g, t]) => { const v = vueGroupe(x, g, catLive); return v.danseurs.length ? `<div class="files-grp"><b>${t}</b>${formation(v, g)}</div>` : ''; }).join('');
  const formation = (x, grp = '') => {
    const f = filesDe(x), n = f ? f.n : 0;
    const reste = x.danseurs.filter((u) => !(x.tetes || []).slice(0, n).includes(u));
    return `<div class="formation"><span class="muted">Formation :</span>
      <div class="chips">${[[0, 'Sans meneur'], [1, '🚩 1 meneur · 1 file'], [2, '🚩🚩 2 meneurs · 2 files'], [3, '🚩🚩🚩 3 meneurs · 3 files']].map(([k, l]) => `<button type="button" class="chip ${n === k ? 'on' : ''}" data-f="${k}" data-grp="${grp}">${l}</button>`).join('')}</div>
      ${n ? `<div class="grid2">${[0, 1, 2].slice(0, n).map((i) => `<label class="field">🚩 Meneur de la file ${i + 1}<select data-tete="${i}" data-grp="${grp}"><option value="">— choisir —</option>${x.danseurs.map((u) => `<option value="${esc(u)}" ${f.files[i].meneur === u ? 'selected' : ''}>${emoDe(u)} ${esc(nomDe(u))}${emoNiveau((infos[u] || {}).niveau) ? ' ' + emoNiveau((infos[u] || {}).niveau) : ''}</option>`).join('')}</select></label>`).join('')}</div>` : ''}
      ${n >= 2 && reste.length ? `<span class="muted">Qui va derrière quel meneur ?</span>${reste.map((u) => `<div class="row between file-choix"><span>${emoDe(u)} ${esc(nomDe(u))}</span><span class="chips">${[0, 1, 2].slice(0, n).map((i) => `<button type="button" class="chip ${(x.file || {})[u] === i ? 'on' : ''}" data-fi="${i}" data-fu="${esc(u)}" data-grp="${grp}">File ${i + 1}${f.files[i].meneur ? ' · ' + esc((pres[f.files[i].meneur] || {}).surnom || nomDe(f.files[i].meneur).split(' ')[0]) : ''}</button>`).join('')}</span></div>`).join('')}` : ''}
      ${n ? filesHtml(x, nomDe, emoDe, true, grp) : ''}
      ${!n && x.couple && x.danseurs.length ? couplesHtml(x.danseurs, nomDe, emoDe) + '<span class="muted">Sans meneur, les couples suivent l’ordre où vous avez touché les prénoms.</span>' : ''}
      ${n ? '<span class="muted">Dans une file, l’ordre suit l’ordre où vous les mettez dans la file. Choisissez la place de chacun avec le numéro ou les flèches ↑ ↓.</span>' : ''}</div>`;
  };
  // Soufflet (demande de Rémi, 8 déc.) : une danse prête (nom + danseurs placés + meneurs choisis) se replie sur son nom.
  // Repliées à l'ouverture du mémo ; un toucher sur la ligne la déplie. Pas enregistré, ça ne sert qu'à l'affichage.
  const pret = (x) => { if (!x.nom.trim() || !x.danseurs.length || x.danseurs.some(sorti)) return false; const ok = (v) => { const f = filesDe(v); return !f || (f.files.every((fl) => fl.meneur) && !f.sans.length); }; return x.genre === 'tous' ? GROUPES_DANSE.every(([g]) => { const v = vueGroupe(x, g, catLive); return !v.danseurs.length || ok(v); }) : ok(x); };
  danses.forEach((x) => { x.ouvert = !pret(x); });
  const replie = (x, i) => `<div class="memo-danse edit replie${pret(x) ? '' : ' afinir'}" data-i="${i}"><button type="button" class="md-plie" data-m="plier" aria-expanded="false"><b class="memo-num">${i + 1}</b><span class="grow"><b>${esc(x.nom) || '<i>Danse sans nom</i>'}</b><small>${x.genre === 'echasses' ? '🦩 ' : x.genre === 'sol' ? '💃 ' : x.genre === 'tous' ? '🦩💃 ' : ''}${x.danseurs.length} danseur${x.danseurs.length > 1 ? 's' : ''}${filesDe(x) ? ' · 🚩 ' + filesDe(x).n + ' file' + (filesDe(x).n > 1 ? 's' : '') : ''}</small></span><span class="md-ok${pret(x) ? '' : ' pas'}">${pret(x) ? '✅ Prête' : '✏️ À finir'}</span><span class="md-chev" aria-hidden="true">▾</span></button></div>`;
  const dessiner = () => {
    zone.innerHTML = danses.map((x, i) => (!x.ouvert ? replie(x, i) : `<div class="memo-danse edit" data-i="${i}">
      <button type="button" class="md-replier${pret(x) ? '' : ' pas'}" data-m="plier" aria-expanded="true">${pret(x) ? '✅ Prête' : '✏️ À finir'} · ▴ Replier</button>
      <div class="row"><b class="memo-num">${i + 1}</b><input class="champ grow" data-k="nom" value="${esc(x.nom)}" maxlength="120" aria-label="Nom de la danse">
        <button type="button" class="nav-btn" data-m="haut" aria-label="Monter" ${i ? '' : 'disabled'}>↑</button><button type="button" class="nav-btn" data-m="bas" aria-label="Descendre" ${i < danses.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="nav-btn" data-m="suppr" aria-label="Retirer la danse">✕</button></div>
      <input class="champ" data-k="notes" value="${esc(x.notes)}" maxlength="300" placeholder="Notes (formation, musique, nombre de danseurs…)" aria-label="Notes">
      <div class="chips genre-danse">${[['echasses', '🦩 Échasses'], ['sol', '💃 Au sol'], ['tous', '🦩💃 Les deux'], ['mixte', '👟 Mixte échasses + sol (au sol)']].map(([k, l]) => `<button type="button" class="chip ${x.genre === k ? 'on' : ''}" data-g="${k}">${l}</button>`).join('')}</div>
      <div class="chips"><button type="button" class="chip ${x.couple ? 'on' : ''}" data-couple="1">💞 ${x.couple ? 'Danse en couple ✓' : 'Danse en couple'}</button>${x.couple ? '<span class="muted">Dans chaque file, le meneur (n° 1) et le n° 2 forment le couple meneur, puis 3-4, 5-6… forment les couples suivants, chacun dans sa couleur.</span>' : ''}</div>
      ${!x.genre && !x.danseurs.length ? '<span class="muted">👆 Choisissez d’abord échasses ou sol : seules les bonnes personnes seront proposées.</span>' : `<span class="row wrap" style="gap:6px"><button type="button" class="chip chip-vite" data-tout="1">✨ Tous les présents</button>${x.danseurs.length ? '<button type="button" class="chip chip-vite" data-tout="0">↺ Personne</button>' : ''}</span><span class="muted">Placer les danseurs : ${CATS.map(([k, t]) => { const n = x.danseurs.filter((u) => deCat(candidats.filter((g) => g.uid === u), k).length).length; return n ? `${t.split(' ')[0]} ${n}` : ''; }).filter(Boolean).join(' · ') || 'personne pour l’instant'}</span>
      ${(x.genre === 'mixte' ? parTenue : parCat)(candidats.filter((g) => !x.genre || x.genre === 'tous' || x.genre === 'mixte' || g.categorie === x.genre || x.danseurs.includes(g.uid)), (g) => `<button type="button" class="chip ${x.danseurs.includes(g.uid) ? 'on' : ''} ${g.reponse === 'peut' ? 'peut' : ''}" data-u="${esc(g.uid)}">${esc(g.nom)}${tagD(g.uid)}</button>`) || '<span class="muted">Personne de ce groupe n’a encore répondu présent.</span>'}`}
      ${x.danseurs.some(sorti) ? `<div class="memo-sortis"><b>⚠️ Placés dans cette danse, mais plus dans les réponses</b><span class="muted">Touchez un nom pour le retirer de la danse.</span><span class="chips">${x.danseurs.filter(sorti).map((u) => `<button type="button" class="chip" data-retirer="${esc(u)}" aria-label="Retirer ${esc(nomDe(u))}">${esc(nomDe(u))} ✕</button>`).join('')}</span></div>` : ''}
      ${x.danseurs.length ? (x.genre === 'tous' ? formationMixte(x) : formation(x)) : ''}
    </div>`)).join('') || '<p class="muted">Aucune danse pour l’instant. Ajoutez-en une ci-dessous.</p>';
  };
  // Étapes et « modifications non enregistrées » : pour savoir où on en est d'un coup d'œil.
  let modifie = false;
  const marquer = (v) => { modifie = v; const el = document.getElementById('memo-sauve'); if (el) { el.textContent = v ? '● Pas encore enregistré' : '✔ À jour'; el.classList.toggle('pas', v); } };
  const etapes = () => {
    const el = document.getElementById('memo-etapes'); if (!el) return;
    const nd = danses.filter((x) => x.nom.trim()).length, places = nd && danses.filter((x) => x.nom.trim()).every((x) => x.danseurs.length);
    const l = [[candidats.length > 0, '🙋', `${candidats.length} danseur${candidats.length > 1 ? 's' : ''} présent${candidats.length > 1 ? 's' : ''}`], [nd > 0, '🎵', nd ? `${nd} danse${nd > 1 ? 's' : ''}` : 'Ajouter des danses'], [places, '👯', places ? 'Tout le monde est placé' : 'Placer les danseurs'], [places && !modifie, '💾', modifie ? 'À enregistrer' : 'Enregistré']];
    el.innerHTML = l.map(([ok, ico, t], i) => `<span class="me-etape${ok ? ' ok' : ''}"><i>${ok ? '✔' : i + 1}</i>${ico} ${esc(t)}</span>`).join('') + (l.every((x) => x[0]) ? '<span class="me-bravo">🎉 Mémo prêt !</span>' : '');
  };
  const dessinerBase = dessiner;
  const redessiner = () => { dessinerBase(); etapes(); };
  // Danses déjà tapées sur cet appareil : un toucher pour les rajouter.
  const CLE_DANSES = 'bergers-danses-connues';
  const connues = () => { try { return JSON.parse(localStorage.getItem(CLE_DANSES) || '[]'); } catch { return []; } };
  const retenir = (l) => { try { localStorage.setItem(CLE_DANSES, JSON.stringify([...new Set([...l, ...connues()])].slice(0, 30))); } catch { /* plein */ } };
  const dessinerConnues = () => { const z = document.getElementById('memo-connues'); if (!z) return; const deja = danses.map((x) => x.nom.trim().toLowerCase()); const l = connues().filter((n) => !deja.includes(n.toLowerCase())).slice(0, 12); z.innerHTML = l.length ? `<span class="muted">Déjà utilisées :</span> ${l.map((n) => `<button type="button" class="chip" data-connue="${esc(n)}">＋ ${esc(n)}</button>`).join('')}` : ''; };
  redessiner(); dessinerConnues();
  document.getElementById('memo-connues').addEventListener('click', (ev) => { const b = ev.target.closest('[data-connue]'); if (!b) return; danses.push({ nom: b.dataset.connue, notes: '', danseurs: [], genre: '', meneurs: 0, tetes: [], file: {}, ouvert: true }); marquer(true); redessiner(); dessinerConnues(); });
  document.querySelector('#form-memo [name=note]').addEventListener('input', () => { marquer(true); etapes(); });
  zone.addEventListener('input', (ev) => { const b = ev.target.closest('[data-i]'); if (b && ev.target.dataset.k) { danses[Number(b.dataset.i)][ev.target.dataset.k] = ev.target.value; if (!modifie) { marquer(true); etapes(); } } });
  // Où ranger le choix : la danse elle-même, ou la formation d'un groupe (danse mixte).
  const cible = (x, grp) => { if (!grp) return x; x.formations = x.formations || {}; x.formations[grp] = x.formations[grp] || { meneurs: 0, tetes: [], file: {} }; return x.formations[grp]; };
  zone.addEventListener('change', (ev) => {
    const b = ev.target.closest('[data-i]'); if (!b) return;
    // Place choisie dans la file (1, 2, 3…) : on déplace le danseur à cet endroit parmi ceux de sa file.
    if (ev.target.dataset.pos !== undefined) {
      const x = danses[Number(b.dataset.i)], u = ev.target.dataset.pos, file = ev.target.dataset.liste.split(','), cibleU = file[Number(ev.target.value)];
      if (cibleU && cibleU !== u) { const nf = file.filter((v) => v !== u); nf.splice(Number(ev.target.value), 0, u); const pos = x.danseurs.map((v, j) => (file.includes(v) ? j : -1)).filter((j) => j >= 0); const l = [...x.danseurs]; pos.forEach((j, n) => { l[j] = nf[n]; }); x.danseurs = l; }
      marquer(true); redessiner(); return;
    }
    if (ev.target.dataset.tete === undefined) return;
    const x = cible(danses[Number(b.dataset.i)], ev.target.dataset.grp), k = Number(ev.target.dataset.tete), v = ev.target.value;
    const t = [...(x.tetes || [])]; t.forEach((w, j) => { if (v && j !== k && w === v) t[j] = ''; }); t[k] = v;
    x.tetes = t; marquer(true); redessiner();
  });
  zone.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-i]'); if (!b) return;
    const i = Number(b.dataset.i), btn = ev.target.closest('button'); if (!btn) return;
    if (btn.dataset.couple) { danses[i].couple = !danses[i].couple; marquer(true); redessiner(); return; }
    if (btn.dataset.m === 'plier') { danses[i].ouvert = !danses[i].ouvert; dessiner(); return; }
    if (btn.dataset.tout !== undefined) { const x = danses[i]; x.danseurs = btn.dataset.tout === '1' ? [...new Set([...x.danseurs, ...candidats.filter((g) => !x.genre || x.genre === 'tous' || x.genre === 'mixte' || g.categorie === x.genre).map((g) => g.uid)])] : []; if (btn.dataset.tout === '1') confettis(btn); }
    else if (btn.dataset.retirer) danses[i].danseurs = danses[i].danseurs.filter((u) => u !== btn.dataset.retirer);
    else if (btn.dataset.u) { const l = danses[i].danseurs, u = btn.dataset.u; danses[i].danseurs = l.includes(u) ? l.filter((x) => x !== u) : [...l, u]; }
    else if (btn.dataset.g) { const x = danses[i]; x.genre = btn.dataset.g; if (x.genre !== 'tous' && x.genre !== 'mixte') x.danseurs = x.danseurs.filter((u) => (pres[u] || {}).categorie === x.genre); }
    else if (btn.dataset.f !== undefined) cible(danses[i], btn.dataset.grp).meneurs = Number(btn.dataset.f);
    else if (btn.dataset.fi !== undefined) { const c = cible(danses[i], btn.dataset.grp), u = btn.dataset.fu, f = Number(btn.dataset.fi); c.file = { ...(c.file || {}) };
      // Recliquer sur la file déjà choisie (bouton vert) retire le danseur de cette file (demande d'une monitrice, 11 déc.).
      if (c.file[u] === f) delete c.file[u]; else { c.file[u] = f; danses[i].danseurs = [...danses[i].danseurs.filter((v) => v !== u), u]; } }
    // Ordre dans une file = ordre dans la liste des danseurs de la danse : on échange avec le voisin de la même file.
    else if (btn.dataset.ord !== undefined) { const l = [...danses[i].danseurs], a = l.indexOf(btn.dataset.ou), b2 = l.indexOf(btn.dataset.ov); if (a >= 0 && b2 >= 0) { [l[a], l[b2]] = [l[b2], l[a]]; danses[i].danseurs = l; } }
    else if (btn.dataset.m === 'suppr') danses.splice(i, 1);
    else if (btn.dataset.m === 'haut' && i) [danses[i - 1], danses[i]] = [danses[i], danses[i - 1]];
    else if (btn.dataset.m === 'bas' && i < danses.length - 1) [danses[i + 1], danses[i]] = [danses[i], danses[i + 1]];
    marquer(true); redessiner();
  });
  const ajouter = () => { const c = document.getElementById('memo-nouvelle'); const v = c.value.trim(); if (!v) return; danses.push({ nom: v, notes: '', danseurs: [], genre: '', meneurs: 0, tetes: [], file: {}, ouvert: true }); c.value = ''; marquer(true); redessiner(); dessinerConnues(); c.focus(); };
  document.getElementById('memo-ajout').addEventListener('click', ajouter);
  document.getElementById('memo-nouvelle').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ajouter(); } });
  // Fiche à imprimer ou à enregistrer en PDF (« Enregistrer au format PDF » dans la fenêtre d'impression).
  const pdfMemo = (direct) => {
    const note = String(new FormData(document.getElementById('form-memo')).get('note') || '').trim();
    const nom = nomDe;
    document.querySelectorAll('.fiche-print').forEach((x) => x.remove());
    const f = document.createElement('div');
    f.className = 'fiche-print';
    f.innerHTML = `<header><img src="/logo.png" alt=""><div><small>Bergers du Seignanx · Mémo du moniteur</small><h1>${TYPE_EMOJI[e.type] || ''} ${esc(e.titre)}</h1>
      <p>${esc(fmtDate(d))}${e.journee ? '' : ', ' + fmtHeure(d)}${e.lieu ? ' · ' + esc(e.lieu) : ''}</p></div></header>
      ${note ? `<section><h2>📝 Mémo</h2><p class="pre">${esc(note)}</p></section>` : ''}
      <section><h2>🎵 Danses (${danses.filter((x) => x.nom.trim()).length})</h2>
      ${danses.filter((x) => x.nom.trim()).map((x, i) => `<div class="fp-danse"><h3>${i + 1}. ${esc(x.nom)}${x.genre === 'echasses' ? ' · 🦩 Échasses' : x.genre === 'sol' ? ' · 💃 Au sol' : x.genre === 'mixte' ? ' · 👟 Mixte échasses + sol (au sol)' : ''}</h3>${x.notes ? `<p>${esc(x.notes)}</p>` : ''}${formationHtml({ ...x, formations: formationsSauvees(x) }, nom, emoDe) || (x.danseurs.length ? CATS.map(([k, t]) => { const l = x.danseurs.filter((u) => deCat([{ categorie: (pres[u] || {}).categorie }], k).length); return l.length ? `<p class="fp-noms">${t} : ${l.map((u) => esc(nom(u))).join(' · ')}</p>` : ''; }).join('') : '<p class="fp-noms"><i>danseurs à placer</i></p>')}</div>`).join('') || '<p><i>Aucune danse prévue.</i></p>'}</section>
      <section class="fp-pres"><h2>🎶 Musiciens</h2><p>${musiciens.length ? `${musiciens.length} : ${musiciens.map((g) => esc(g.nom)).join(', ')}` : e.besoinMusiciens ? 'Demandés, aucun confirmé pour l’instant.' : 'Pas de musiciens demandés.'}</p></section>
      <section class="fp-pres"><h2>🙋 Présences</h2>${CATS.map(([k, t]) => { const l = deCat(groupe('oui'), k); return l.length ? `<p><b>Présents ${t} (${l.length}) :</b> ${l.map((g) => esc(g.nom)).join(', ')}</p>` : ''; }).join('') || '<p><b>Présents :</b> —</p>'}
      <p><b>Absents (${groupe('non').length}) :</b> ${groupe('non').map((g) => esc(g.nom)).join(', ') || '—'}</p></section>
      <footer>Imprimé le ${esc(new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }))}</footer>`;
    document.body.appendChild(f);
    exporterPdf(f, `Mémo ${e.titre} ${d.toLocaleDateString('fr-FR')}`, direct).catch((err) => { console.error(err); toast('⚠️ Le PDF n’a pas pu être créé sur cet appareil (' + ((err && err.message) || 'erreur') + '). Essayez « 📤 PDF » ou un téléphone.'); });
  };
  document.getElementById('memo-pdf').addEventListener('click', () => pdfMemo(false));
  document.getElementById('memo-dl').addEventListener('click', () => pdfMemo(true));
  document.getElementById('form-memo').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const note = String(new FormData(ev.target).get('note') || '').trim();
    const propre = danses.filter((x) => x.nom.trim()).slice(0, 40).map((x) => ({ couple: !!x.couple, nom: x.nom.trim(), notes: x.notes.trim(), danseurs: x.danseurs, genre: ['echasses', 'sol', 'tous', 'mixte'].includes(x.genre) ? x.genre : '', noms: Object.fromEntries(x.danseurs.map((u) => [u, nomSeul(u) === SANS_NOM ? '' : nomSeul(u)])), meneurs: Math.min(MAX_MENEURS, Number(x.meneurs) || 0), tetes: (x.tetes || []).slice(0, MAX_MENEURS).map((u) => (x.danseurs.includes(u) ? u : '')), file: Object.fromEntries(Object.entries(x.file || {}).filter(([u]) => x.danseurs.includes(u))), formations: formationsSauvees(x) }));
    safe(async () => {
      await setDoc(memoDoc(id), { note, danses: propre, modifieLe: serverTimestamp(), par: (state.profil && state.profil.nom) || '' });
      retenir(propre.map((x) => x.nom)); marquer(false); etapes(); dessinerConnues();
      confettis(ev.submitter); toast(propre.length && propre.every((x) => x.danseurs.length) ? '🎉 Mémo prêt et enregistré !' : '✅ Mémo enregistré');
    });
  });
}

// ---------- Convocations (Espace Bureau › Secrétariat, comme Folk'ondres) ----------
// La lettre se fabrique toute seule (type de réunion, date, lieu, ordre du jour, signature) ;
// « Convoquer » crée la réunion dans l'appli : les convoqués la voient à l'accueil et répondent. Brouillon gardé dans l'appareil.
const ASSO = 'Les Bergers du Seignanx';
const CV_TYPES = [
  { k: 'bureau', t: 'Réunion du Bureau', dest: 'Aux membres du Bureau', conv: ['bureau'], intro: `Vous êtes convoqué(e) à la réunion du Bureau de l’association ${ASSO}`, odj: ['Approbation du compte rendu de la dernière réunion', 'Point financier', 'Préparation des prochaines sorties et événements', 'Questions diverses'] },
  { k: 'ca', t: 'Réunion du Conseil d’administration', dest: 'Aux membres du Conseil d’administration', conv: ['ca'], intro: `Vous êtes convoqué(e) à la réunion du Conseil d’administration de l’association ${ASSO}`, odj: ['Approbation du compte rendu du dernier Conseil d’administration', 'Point financier', 'Bilan des dernières sorties', 'Projets et événements à venir', 'Questions diverses'], excuse: true },
  { k: 'commission', t: 'Réunion de commission', dest: 'Aux membres de la commission', conv: [], intro: 'Vous êtes invité(e) à la réunion de la commission', odj: ['Point sur les actions en cours', 'Organisation des prochaines échéances', 'Questions diverses'] },
  { k: 'echasses', t: 'Réunion des danseurs échasses', dest: 'Aux danseurs échasses du groupe', conv: ['echasses'], intro: `Vous êtes invité(e) à la réunion des danseurs échasses de l’association ${ASSO}`, odj: ['Programme des prochaines sorties', 'Échasses, costumes et matériel', 'Questions diverses'] },
  { k: 'sol', t: 'Réunion des danseurs au sol', dest: 'Aux danseurs au sol du groupe', conv: ['sol'], intro: `Vous êtes invité(e) à la réunion des danseurs au sol de l’association ${ASSO}`, odj: ['Programme des prochaines sorties', 'Costumes et répertoire', 'Questions diverses'] },
  { k: 'membres', t: 'Réunion des membres', dest: 'Aux membres de l’association', conv: ['membre'], intro: `Vous êtes invité(e) à la réunion des membres de l’association ${ASSO}`, odj: ['Vie de l’association', 'Prochains événements', 'Questions diverses'] },
  { k: 'ago', t: 'Assemblée générale ordinaire', dest: 'À l’ensemble des adhérents de l’association', conv: ['bureau', 'ca', 'echasses', 'sol', 'membre'], intro: `Conformément aux statuts, vous êtes convoqué(e) à l’Assemblée générale ordinaire de l’association ${ASSO}`, odj: ['Rapport moral de la Présidente', 'Rapport d’activité', 'Rapport financier et approbation des comptes', 'Vote du budget prévisionnel', 'Fixation du montant de la cotisation', 'Renouvellement des membres du Conseil d’administration', 'Questions diverses'], ag: true },
  { k: 'age', t: 'Assemblée générale extraordinaire', dest: 'À l’ensemble des adhérents de l’association', conv: ['bureau', 'ca', 'echasses', 'sol', 'membre'], intro: `Conformément aux statuts, vous êtes convoqué(e) à l’Assemblée générale extraordinaire de l’association ${ASSO}`, odj: ['Modification des statuts', 'Questions diverses'], ag: true },
  { k: 'autre', t: 'Autre réunion', dest: '', conv: [], intro: 'Vous êtes invité(e) à la réunion', odj: ['Questions diverses'] }
];
const GROUPES_CONV = [['bureau', '🗂️ Bureau'], ['ca', '🏛️ CA'], ['echasses', '🦩 Danseurs échasses'], ['sol', '💃 Danseurs au sol'], ['membre', '💙 Membres']];
const libConv = (c, comms) => (c === 'tous' ? '👥 Tout le monde' : c.startsWith('commission:') ? '🧩 ' + ((comms || []).find((x) => 'commission:' + x.id === c) || { titre: 'Commission' }).titre : (GROUPES_CONV.find((g) => g[0] === c) || [c, c === 'bureau' ? 'Bureau' : roleLabel(c)])[1]);
// Suis-je convoqué(e) à cette réunion ?
function estConvoque(r) {
  const cs = r.convoques || [];
  return cs.includes('tous') || cs.includes('membre') || (cs.includes('bureau') && isBureau()) || cs.some((c) => hasRole(c)) || cs.some((c) => c.startsWith('commission:') && mesCommissions().includes(c.slice(11)));
}
const cvCharger = () => { try { return JSON.parse(localStorage.getItem('bergers-convoc') || 'null'); } catch { return null; } };
const cvGarder = (d) => { try { localStorage.setItem('bergers-convoc', JSON.stringify(d)); } catch { /* plein */ } };
function cvDefaut(k) {
  const ty = CV_TYPES.find((x) => x.k === k) || CV_TYPES[0];
  return { type: ty.k, titre: ty.t, dest: ty.dest, intro: ty.intro, date: '', debut: '', fin: '', lieu: '', visio: '', odj: ty.odj.join('\n'), extra: '', pouvoir: !!ty.ag, ville: 'Ondres', signe: `Le Secrétariat des ${ASSO.replace(/^Les /, '')}`, nomSigne: '', convoques: [...ty.conv] };
}
const cvDateLongue = (iso) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '…');
const cvHeure = (h) => (h ? h.replace(':', 'h') : '');
function cvLettre(d, faiteLe) {
  const ty = CV_TYPES.find((x) => x.k === d.type) || CV_TYPES[0];
  const points = String(d.odj || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const quand = cvDateLongue(d.date) + (d.debut ? ' à ' + cvHeure(d.debut) : '') + (d.fin ? ' (fin prévue vers ' + cvHeure(d.fin) + ')' : '');
  const le = (faiteLe || new Date()).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<div class="cv-lettre"><div class="cv-in">
    <div class="cv-entete"><img src="/logo.png" alt=""><div><b>${esc(ASSO)}</b><span>Association de danses folkloriques · Ondres</span></div></div>
    <div class="cv-haut"><div class="cv-ville">${esc(d.ville || 'Ondres')}, le ${esc(le)}</div>${d.dest ? `<div class="cv-dest">${esc(d.dest)}</div>` : ''}</div>
    <div class="cv-objet"><b>Objet :</b> Convocation – ${esc(d.titre || ty.t)}</div>
    <p>Madame, Monsieur,</p>
    <p>${esc(d.intro || ty.intro)} qui se tiendra le <b>${esc(quand)}</b>${d.lieu ? ` à <b>${esc(d.lieu)}</b>` : ''}.</p>
    ${d.visio ? `<p>Il sera possible d’y participer en visioconférence : ${esc(d.visio)}</p>` : ''}
    <div class="cv-odj"><b>Ordre du jour :</b><ol>${points.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
    ${d.extra ? `<p class="cv-extra">${esc(d.extra)}</p>` : ''}
    ${ty.ag ? '<p>Seuls les adhérents à jour de leur cotisation pourront prendre part aux votes. En cas d’empêchement, vous pouvez vous faire représenter par un autre adhérent au moyen du pouvoir ci-dessous.</p>' : ty.excuse ? '<p>En cas d’empêchement, merci de prévenir le secrétariat au plus tôt.</p>' : ''}
    <p>Comptant sur votre présence, nous vous prions d’agréer, Madame, Monsieur, l’expression de nos salutations associatives.</p>
    <div class="cv-signe"><span>${esc(d.signe || 'Le Secrétariat')}</span>${d.nomSigne ? `<b>${esc(d.nomSigne)}</b>` : ''}</div>
    ${ty.ag && d.pouvoir ? `<div class="cv-pouvoir"><b>✂ POUVOIR</b><p>Je soussigné(e) ………………………………………………, adhérent(e) de l’association ${esc(ASSO)}, donne pouvoir à ……………………………………………… pour me représenter et voter en mon nom lors de l’${esc(d.titre || ty.t)} du ${esc(cvDateLongue(d.date))}.</p><p>Fait à ……………………, le ……………………    Signature (précédée de « Bon pour pouvoir ») :</p></div>` : ''}
  </div></div>`;
}
// Le texte doit tenir sur une page A4 : on réduit la police jusqu'à ce que tout rentre.
function cvAjuster(L) {
  if (!L || !L.isConnected) return;
  let k = 1; L.style.setProperty('--k', k);
  const I = L.querySelector('.cv-in');
  while (I.scrollHeight > I.clientHeight + 1 && k > 0.55) { k = Math.round((k - 0.03) * 100) / 100; L.style.setProperty('--k', k); }
}
function cvImprimer(html, titre) {
  document.querySelectorAll('.fiche-print').forEach((x) => x.remove());
  const f = document.createElement('div');
  f.className = 'fiche-print cv-print';
  f.innerHTML = html;
  document.body.appendChild(f);
  cvAjuster(f.querySelector('.cv-lettre'));
  const t = document.title;
  document.title = titre.replace(/[\\/:*?"<>|]/g, '-');
  setTimeout(() => { window.print(); document.title = t; }, 200);
}
// Convocation en PDF dans le Drive du secrétariat (demande de Rémi) : même script Google que les contrats.
const CV_PDF_CSS = `body{margin:0;font-family:Georgia,'Times New Roman',serif;font-size:11pt;line-height:1.45;color:#1a1a1a}
.cv-in p{margin:0 0 8pt}.cv-entete{border-bottom:2pt solid #1b3a9c;padding-bottom:6pt;margin-bottom:14pt}
.cv-entete img{width:52pt;height:52pt;vertical-align:middle;margin-right:10pt}.cv-entete div{display:inline-block;vertical-align:middle}
.cv-entete b{display:block;font-family:Arial,sans-serif;font-size:17pt;color:#1b3a9c}.cv-entete span{font-family:Arial,sans-serif;font-size:9pt;color:#586074}
.cv-haut{text-align:right;margin-bottom:14pt}.cv-dest{font-weight:bold;margin-top:4pt}.cv-objet{margin-bottom:12pt}
.cv-odj ol{margin:4pt 0 10pt;padding-left:18pt}.cv-extra{font-style:italic}.cv-signe{text-align:right;margin-top:14pt}.cv-signe span,.cv-signe b{display:block}
.cv-pouvoir{margin-top:22pt;border-top:1pt dashed #888;padding-top:10pt;font-size:10pt}.cv-pouvoir p{margin:5pt 0 0}`;
const cvNomFichier = (d) => `${d.date || ''} Convocation ${d.titre || 'réunion'}`.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 150);
async function cvPdf(d, faiteLe) {
  const logo = await ctDataUrl('/logo-contrat.png').catch(() => '');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(cvNomFichier(d))}</title><style>@page{size:A4;margin:16mm}${CV_PDF_CSS}</style></head><body>${cvLettre(d, faiteLe).replace('src="/logo.png"', `src="${logo}"`)}</body></html>`;
  return { etat: 'demande', html, nom: cvNomFichier(d) };
}
const cvBadgeDrive = (r) => (!r.pdf ? (isSecretariat() ? `<button class="btn petit secondaire" data-action="cv-drive" data-id="${esc(r.id)}">📁 Ranger dans le Drive</button>` : '')
  : r.pdf.etat === 'ok' && r.pdf.lien ? `<a class="btn petit secondaire" href="${esc(r.pdf.lien)}" target="_blank" rel="noopener noreferrer">📁 PDF dans le Drive</a>`
  : r.pdf.etat === 'erreur' ? `<span class="chip-nom non" title="${esc(r.pdf.erreur || '')}">⚠️ Pas rangé dans le Drive</span>` : '<span class="chip-nom">⏳ Drive d’ici 5 min</span>');
async function carteConvocs() {
  return `<a class="treso-carte convoc-carte" href="#convocations"><span class="pole-ico" aria-hidden="true">📨</span><span class="grow"><strong>Convocations</strong><span class="muted">Bureau, CA, AG, danseurs, commission… la lettre se fait toute seule</span></span><span class="fleche">→</span></a>`;
}

let cvBrouillon = null;
async function screenConvocations() {
  if (!isSecretariat()) { location.hash = '#bureau'; return; }
  cvBrouillon = cvBrouillon || cvCharger() || cvDefaut('bureau');
  const d = cvBrouillon;
  const [drive, reuSnap] = await Promise.all([chargerDrive().catch(() => null), getDocs(query(collection(db, 'reunions'), orderBy('debut'))).catch(() => null)]);
  const comms = listeCommissions(drive);
  const ty = CV_TYPES.find((x) => x.k === d.type) || CV_TYPES[0];
  const envoyees = reuSnap ? reuSnap.docs.map((x) => ({ id: x.id, ...x.data() })).filter((r) => toDate(r.debut) >= new Date(Date.now() - 86400e3)) : [];
  const reps = {};
  await Promise.all(envoyees.map(async (r) => { const s = await getDocs(collection(db, 'reunions', r.id, 'reponses')).catch(() => null); reps[r.id] = s ? s.docs.map((x) => x.data()) : []; }));
  const champ = (k, label, attrs = '') => `<label class="field">${label}<input data-cv="${k}" value="${esc(d[k] || '')}" ${attrs}></label>`;
  layout('Convocations', `
    <nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › <a href="#bureau/p-secretariat">🗒️ Secrétariat</a> › Convocations</nav>
    <section class="pole-tete secretariat">
      <span class="surtitre">Espace Bureau · Secrétariat</span>
      <h2><span aria-hidden="true">📨</span> Convocations</h2>
      <p>Choisissez la réunion, complétez la date, l’heure et l’ordre du jour : la lettre se fabrique toute seule. « Convoquer » l’envoie dans l’appli aux personnes choisies, qui répondent si elles viennent.</p>
    </section>
    <div class="cv-grille">
      <form id="form-cv" class="vue-col" novalidate>
        <section class="bloc"><h3 class="bloc-titre">1. Quelle réunion ?</h3>
          <div class="chips">${CV_TYPES.map((x) => `<button type="button" class="chip ${d.type === x.k ? 'on' : ''}" data-cvtype="${x.k}">${esc(x.t)}</button>`).join('')}</div>
          ${champ('titre', 'Titre de la réunion', 'maxlength="120"')}
          ${champ('dest', 'Destinataires (dans la lettre)', 'maxlength="160" placeholder="Ex. Aux membres de la commission Couture"')}
          <span class="muted">Qui est convoqué ?</span>
          <div class="chips">${GROUPES_CONV.map(([k, l]) => `<label class="check"><input type="checkbox" data-cvconv value="${esc(k)}" ${(d.convoques || []).includes(k) ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div>
          ${comms.length ? `<span class="muted">Commissions</span><div class="chips">${comms.map((c) => ['commission:' + c.id, emojiCommission(c.titre) + ' ' + c.titre]).map(([k, l]) => `<label class="check"><input type="checkbox" data-cvconv value="${esc(k)}" ${(d.convoques || []).includes(k) ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div>` : ''}
        </section>
        <section class="bloc"><h3 class="bloc-titre">2. Quand et où ?</h3>
          <div class="grid3">${champ('date', 'Date', 'type="date"')}${champ('debut', 'Heure de début', 'type="time"')}${champ('fin', 'Fin (facultatif)', 'type="time"')}</div>
          ${champ('lieu', 'Lieu', 'maxlength="160" placeholder="Ex. Salle des fêtes, Ondres"')}
          ${champ('visio', 'Lien visio (facultatif)', 'maxlength="300" placeholder="https://meet.google.com/…"')}
        </section>
        <section class="bloc"><h3 class="bloc-titre">3. Ordre du jour</h3>
          <label class="field">Un point par ligne<textarea data-cv="odj" rows="7" maxlength="3000">${esc(d.odj)}</textarea></label>
          <label class="field">Mot complémentaire (facultatif)<textarea data-cv="extra" rows="2" maxlength="600" placeholder="Ex. Un pot de l’amitié suivra la réunion.">${esc(d.extra)}</textarea></label>
          ${ty.ag ? `<label class="check"><input type="checkbox" id="cv-pouvoir" ${d.pouvoir ? 'checked' : ''}> Ajouter le pouvoir (procuration) en bas de la lettre</label>` : ''}
        </section>
        <section class="bloc"><h3 class="bloc-titre">4. Signature</h3>
          <div class="grid2">${champ('signe', 'Signé', 'maxlength="80"')}${champ('nomSigne', 'Nom (facultatif)', 'maxlength="80" placeholder="Prénom Nom"')}</div>
        </section>
        <p class="erreur" role="alert"></p>
        <div class="cv-actions">
          <button class="btn" type="submit">📣 Convoquer dans l’appli</button>
          <button class="btn secondaire" type="button" id="cv-print">🖨️ Imprimer / PDF</button>
          <button class="btn secondaire petit" type="button" id="cv-raz">↺ Repartir de zéro</button>
        </div>
      </form>
      <section class="bloc cv-apercu"><h3 class="bloc-titre">👀 Aperçu de la lettre</h3><div id="cv-prev"></div></section>
    </div>
    <section class="bloc"><h3 class="bloc-titre">📬 Convocations envoyées</h3>
      ${envoyees.length ? `<div class="liste">${envoyees.map((r) => { const l = reps[r.id] || [], oui = l.filter((x) => x.vient), non = l.filter((x) => !x.vient); const dd = toDate(r.debut);
        return `<div class="item cv-envoi"><div class="date t-reunion"><b>${dd.getDate()}</b><small>${fmtMois(dd)}</small></div><div class="grow"><b>${esc(r.titre)}</b><div class="muted">${esc(fmtDate(dd))}, ${fmtHeure(dd)}${r.lieu ? ' · ' + esc(r.lieu) : ''}</div><div class="muted">Convoqués : ${esc((r.convoques || []).map((c) => libConv(c, comms)).join(', ') || '—')}</div>
          <div class="cv-reps"><span class="chip-nom">✅ ${oui.length} viennent</span><span class="chip-nom non">❌ ${non.length} excusés</span></div>${l.length ? `<details><summary class="muted" style="cursor:pointer">Voir qui a répondu</summary><p class="muted"><b>Viennent :</b> ${oui.map((x) => esc(x.nom)).join(', ') || 'personne'}</p><p class="muted"><b>Ne viennent pas :</b> ${non.map((x) => esc(x.nom)).join(', ') || 'personne'}</p></details>` : ''}</div>
          ${r.lettre ? `<div class="vue-col" style="gap:6px"><button class="btn petit secondaire" data-action="voir-lettre" data-id="${esc(r.id)}">📄 Lettre</button>${cvBadgeDrive(r)}</div>` : ''}</div>`; }).join('')}</div>` : '<p class="muted">Aucune convocation à venir.</p>'}
    </section>
  `, { back: true });
  resumes.reunionsParId = Object.fromEntries(envoyees.map((r) => [r.id, r]));
  const f = document.getElementById('form-cv'), prev = document.getElementById('cv-prev');
  const maj = () => { cvGarder(d); prev.innerHTML = cvLettre(d); requestAnimationFrame(() => cvAjuster(prev.querySelector('.cv-lettre'))); };
  maj();
  f.addEventListener('input', (ev) => { const k = ev.target.dataset.cv; if (k) { d[k] = ev.target.value; maj(); } });
  f.addEventListener('change', (ev) => {
    if (ev.target.hasAttribute('data-cvconv')) {
      d.convoques = [...f.querySelectorAll('[data-cvconv]:checked')].map((x) => x.value);
      // Réunion de commission : le titre et les destinataires suivent la ou les commissions cochées.
      const cs = comms.filter((c) => d.convoques.includes('commission:' + c.id));
      if (d.type === 'commission' && cs.length) {
        const noms = cs.map((c) => c.titre).join(', ');
        d.titre = (cs.length > 1 ? 'Réunion des commissions ' : 'Réunion de la commission ') + noms;
        d.dest = (cs.length > 1 ? 'Aux membres des commissions ' : 'Aux membres de la commission ') + noms;
        d.intro = (cs.length > 1 ? 'Vous êtes invité(e) à la réunion des commissions ' : 'Vous êtes invité(e) à la réunion de la commission ') + noms + ` de l’association ${ASSO}`;
        const ti = f.querySelector('[data-cv=titre]'), de = f.querySelector('[data-cv=dest]');
        if (ti) ti.value = d.titre; if (de) de.value = d.dest;
      }
    }
    if (ev.target.id === 'cv-pouvoir') d.pouvoir = ev.target.checked;
    maj();
  });
  f.querySelectorAll('[data-cvtype]').forEach((b) => b.addEventListener('click', () => {
    const garde = { date: d.date, debut: d.debut, fin: d.fin, lieu: d.lieu, visio: d.visio, nomSigne: d.nomSigne, signe: d.signe, ville: d.ville };
    cvBrouillon = { ...cvDefaut(b.dataset.cvtype), ...garde }; cvGarder(cvBrouillon); render();
  }));
  document.getElementById('cv-raz').addEventListener('click', () => { if (confirm('Effacer la lettre en cours ?')) { cvBrouillon = cvDefaut('bureau'); cvGarder(cvBrouillon); render(); } });
  document.getElementById('cv-print').addEventListener('click', () => cvImprimer(cvLettre(d), `${d.date || ''} Convocation ${d.titre || 'réunion'}`));
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const err = f.querySelector('.erreur');
    if (!d.titre.trim()) { err.textContent = 'Indiquez le titre de la réunion.'; return; }
    if (!d.date || !d.debut) { err.textContent = 'Indiquez la date et l’heure de début.'; return; }
    if (!(d.convoques || []).length) { err.textContent = 'Choisissez qui reçoit la convocation dans l’appli.'; return; }
    const debut = new Date(`${d.date}T${d.debut}`);
    safe(async () => {
      const pdf = await cvPdf(d, new Date());
      await addDoc(collection(db, 'reunions'), {
        pdf,
        titre: d.titre.trim(), debut: Timestamp.fromDate(debut), fin: d.fin ? Timestamp.fromDate(new Date(`${d.date}T${d.fin}`)) : null, lieu: d.lieu.trim(),
        ordreDuJour: d.odj.trim(), convoques: d.convoques, creePar: state.profil ? state.profil.nom : '', creeLe: serverTimestamp(),
        lettre: { type: d.type, dest: d.dest, intro: d.intro, visio: d.visio, extra: d.extra, pouvoir: !!d.pouvoir, ville: d.ville, signe: d.signe, nomSigne: d.nomSigne, date: d.date, debut: d.debut, fin: d.fin, faiteLe: new Date().toISOString() }
      });
      confettis(ev.submitter);
      toast('📣 Convocation envoyée dans l’appli · PDF dans le Drive d’ici 5 min');
      render();
    });
  });
}
const lettreDeReunion = (r) => ({ ...r.lettre, titre: r.titre, lieu: r.lieu, odj: r.ordreDuJour || '' });
function voirLettre(r) {
  if (!r || !r.lettre) return;
  const html = cvLettre(lettreDeReunion(r), r.lettre.faiteLe ? new Date(r.lettre.faiteLe) : null);
  fenetre('📨 Convocation', `<div class="cv-fenetre">${html}</div><button class="btn secondaire" type="button" id="cv-print-r">🖨️ Imprimer / PDF</button>`);
  const L = document.querySelector('.fenetre .cv-lettre');
  requestAnimationFrame(() => cvAjuster(L));
  document.getElementById('cv-print-r').addEventListener('click', () => cvImprimer(html, `${r.lettre.date || ''} Convocation ${r.titre}`));
}

// ---------- Présidence : devis / contrats de prestation (d'après le modèle Word des Bergers) ----------
const CT_ASSO = { civilite: 'Mme', prenom: '', nom: '', tel: '', adresse1: '', adresse2: '', mail: 'lesbergersduseignanx@gmail.com', site: 'www.les-bergers-du-seignanx.fr', jo: 'Association Loi 1901 parue au J.O. n°1048 p.64 du 05/03/2016', signature: '' };
const CT_PARTICULIERES = 'L’organisateur devra prévoir une personne pour nous accueillir, afin de faciliter l’installation de tout le matériel : accès, places de parking pour plusieurs véhicules ou mini bus + 1 remorque.';
const ctAujourdhui = () => { const n = new Date(), p = (x) => String(x).padStart(2, '0'); return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`; };
const ctDefaut = () => ({ id: '', genre: 'contrat', orgNom: '', orgTel: '', orgMail: '', orgRep: '', lieu: '', animation: 'Démonstrations de danses échasses et sol', date: '', hDebut: '', hFin: '', prestation: '', frais: '', restauration: 'NON', hebergement: 'NON', personnes: '', faitLe: ctAujourdhui(), particulieres: CT_PARTICULIERES, signer: true });
const ctCharger = () => { try { return JSON.parse(localStorage.getItem('bergers-contrat') || 'null'); } catch { return null; } };
const ctGarder = (d) => { try { localStorage.setItem('bergers-contrat', JSON.stringify(d)); } catch { /* plein */ } };
const ctNum = (v) => Number(String(v || '').replace(/[\s  ]/g, '').replace(',', '.')) || 0;
const ctEur = (n) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/[  ]/g, ' ');
const ctDateLongue = (iso) => { if (!iso) return ''; const s = new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }); return s.replace(/ (\p{L})/u, (m, l) => ' ' + l.toUpperCase()); };
const ctDateCourte = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const ctHeure = (h) => (h ? h.replace(/^0(\d)/, '$1').replace(':00', 'H').replace(':', 'H') : '');
const ctInitiales = (a) => ((a.prenom || '').trim().charAt(0) + (a.nom || '').trim().charAt(0)).toUpperCase();
const CT_CSS = `.ct{font-family:"Times New Roman",Times,serif;color:#111;font-size:10.5pt;line-height:1.28}
.ct-page{width:186mm;box-sizing:border-box;background:#fff}
.ct-page + .ct-page{page-break-before:always;break-before:page}
.ct p{margin:0 0 3pt}.ct b{font-weight:bold}
.ct table{border-collapse:collapse;width:100%}.ct td{vertical-align:top;padding:0}
.ct-titre{font-family:Arial,Helvetica,sans-serif;font-size:30pt;color:#2f6fd6;text-align:center;font-weight:bold;letter-spacing:.5pt;padding-bottom:2pt}
.ct-logo{width:31mm;height:31mm}
.ct-cadre{border:1.5pt solid #111;text-align:center;padding:7pt 4pt;font-weight:bold;font-size:12.5pt;color:#c00000;margin-top:3mm;line-height:1.3}
.ct-cadre span{color:#111}
.ct-boite{border:1pt solid #111;padding:7pt 9pt;margin-top:2mm}
.ct-ind{padding-left:12mm}.ct-sec{margin-top:9pt !important}
.ct ul{margin:3pt 0 3pt 5mm;padding-left:5mm}.ct li{margin-bottom:4pt}
.ct-prix td.ct-tc{width:44%;vertical-align:middle;text-align:center}
.ct-total{border:1.5pt solid #111;padding:5pt 9pt;font-weight:bold;font-size:11.5pt;white-space:nowrap;display:inline-block}
.ct-tva{text-align:center;font-style:italic;font-size:8.5pt;margin-top:7pt !important}
.ct-payable{text-align:center;font-weight:bold;margin-top:5pt !important}
.ct-fait{font-size:11.5pt;margin-top:4pt !important}
.ct-signe td{padding-top:5pt}.ct-signe td.d{width:38%}
.ct-petit{font-size:7pt}.ct-sig{height:17mm;max-width:45mm;display:block;margin-top:2pt}
.ct-bandeau{border:1pt solid #111;background:#ffff00;text-align:center;font-weight:bold;font-size:9pt;padding:3pt}
.ct-pied td{border:1pt solid #111;padding:6pt 8pt;font-size:8.5pt;vertical-align:top}
.ct-pied a{color:#1155cc}
.ct-annexe h4{font-size:11pt;margin:12pt 0 6pt;text-decoration:underline}
.ct-annexe p{font-size:9pt;margin:0 0 4pt 9mm}
.ct-annexe .n{font-weight:bold;font-size:10.5pt;margin-right:5pt}
.ct-annexe .ct-b4{font-size:11pt;margin-left:4mm}
.ct-paraphe{border:1pt solid #111;padding:4pt 9mm;margin-top:3mm;font-style:italic}
.ct-vide{color:#999}`;
function ctHtml(d, a, img = {}) {
  const v = (x) => (String(x || '').trim() ? `<b>${esc(x)}</b>` : '<span class="ct-vide">………………</span>');
  const pres = ctNum(d.prestation), frais = ctNum(d.frais), total = pres + frais;
  const nomP = `${(a.nom || '').toUpperCase()} ${a.prenom || ''}`.trim();
  const titreP = a.civilite === 'M.' ? 'Président' : 'Présidente';
  const quand = (d.date ? ctDateCourte(d.date) : '') + (d.hDebut ? (d.hFin ? `, entre ${ctHeure(d.hDebut)} et ${ctHeure(d.hFin)}` : `, à ${ctHeure(d.hDebut)}`) : '');
  const logo = img.logo || '/logo-contrat.png';
  const sig = d.signer && (img.signature || a.signature);
  const devis = d.genre === 'devis', mot = devis ? 'devis' : 'contrat';
  return `<div class="ct"><div class="ct-page">
    <table><tr><td class="ct-titre" colspan="3">Les Bergers du Seignanx</td></tr>
    <tr><td style="width:31%"></td><td style="text-align:center"><img class="ct-logo" src="${esc(logo)}" alt=""></td><td style="width:31%"><div class="ct-cadre">${devis ? 'DEVIS' : 'CONTRAT'}</div></td></tr></table>
    <div class="ct-boite">
      <p><u><b>Entre les soussignés :</b></u>&nbsp; ${esc(a.civilite || 'Mme')} ${v(nomP)} agissant en tant que ${titreP} des <b><i>Bergers du Seignanx</i></b> d’une part, et d’autre part :</p>
      <p>nom et adresse : ${v(d.orgNom)} <i>dénommé ci-après <b>l’organisateur</b></i> ;</p>
      <p class="ct-ind">Téléphone : ${v(d.orgTel)}&nbsp;&nbsp; Mail : ${v(d.orgMail)}</p>
      <p>représenté par : ${v(d.orgRep)}</p>
      <p class="ct-sec"><u><b>Proposition de ${mot} :</b></u></p>
      <p>L’organisateur engage le Groupe Folklorique "Les Bergers du Seignanx" d’Ondres :</p>
      <ul><li>Lieu : ${v(d.lieu)}</li><li>Type d’animation : ${v(d.animation)}</li><li>Dates et horaires : ${v(quand)}</li>
        <li>Les aménagements matériels selon <i>l’annexe § A ci-jointe</i> devront être effectués par l’organisateur.</li></ul>
      <table class="ct-prix"><tr><td><ul><li>Prestation du Groupe, forfait pour un spectacle : ${v(d.prestation ? ctEur(pres) : '')} €uros</li><li>Frais déplacements : ${v(d.frais ? ctEur(frais) : '')} €uros</li></ul></td>
        <td class="ct-tc"><span class="ct-total">TOTAL = ${total ? ctEur(total) : '………'} €uros*</span></td></tr></table>
      <ul><li>Restauration à fournir par l’organisateur : ${v(d.restauration)}</li><li>Hébergement : ${v(d.hebergement)}</li>
        <li>Le nombre de personnes est fixé à environ ${v(d.personnes)} personnes.</li></ul>
      <p class="ct-tva">* TVA non applicable, article 261-7-1° b du CGI</p>
      <p class="ct-payable">PAYABLE IMMEDIATEMENT A L'ISSUE DE LA PRESTATION</p>
    </div>
    <div class="ct-boite">
      <p>Les conditions de maintien ou d’annulation de la manifestation sont précisées dans <b><i>l’annexe § B ci-jointe</i></b>.<br>Les points divers sont précisés dans <b><i>l’annexe § C ci-jointe</i></b>.</p>
      <p class="ct-fait">Fait à Ondres, en double exemplaires, le ${v(ctDateLongue(d.faitLe))},</p>
      <table class="ct-signe"><tr><td><b>L’organisateur,</b> ______________________________<br><span class="ct-petit">Indiquer : nom, prénom et faire précéder la signature de la mention « <b><i>lu et approuvé</i></b> »</span></td>
        <td class="d"><b>La ${titreP} du Groupe,</b><br>${esc(nomP.toUpperCase())}${sig ? `<img class="ct-sig" src="${esc(sig)}" alt="">` : '<div class="ct-sig"></div>'}</td></tr></table>
    </div>
    <table style="margin-top:2mm"><tr><td style="width:25%"></td><td><div class="ct-bandeau">1 EXEMPLAIRE A RETOURNER SIGNE PAR MAIL OU A L'ADRESSE CI-DESSOUS</div></td></tr></table>
    <table class="ct-pied" style="margin-top:2mm"><tr><td style="width:52%"><b>Les Bergers du Seignanx</b>, plus de 40 ans d’existence !<br>${esc(a.jo || '')}<br><a>${esc(a.site || '')}</a></td>
      <td>Adresse : <b>Les Bergers du Seignanx</b><br>${a.adresse1 ? `<b>${esc(a.adresse1)}</b><br>` : ''}${a.adresse2 ? `<b>${esc(a.adresse2)}</b><br>` : ''}Mail : ${esc(a.mail || '')}<br><b>Tel ${titreP}</b>${a.prenom || a.nom ? ` (${esc(`${a.prenom || ''} ${a.nom || ''}`.trim())})` : ''} : <b>${esc(a.tel || '')}</b></td></tr></table>
  </div><div class="ct-page">
    <table><tr><td style="width:66%"></td><td><div class="ct-cadre"><span>ANNEXES<br>Au ${mot}</span></div></td></tr></table>
    <div class="ct-boite ct-annexe">
      <h4>A]&nbsp;&nbsp; Aménagements matériels à respecter par l’organisateur :</h4>
      <p><span class="n">A.1</span> L’espace scénique devra comporter un espace central d’au moins 100 mètres carrés (environ 10 m X 10 m), dégagé de toute décoration et d’accès aisé pour les échassiers.</p>
      <p><span class="n">A.2</span> Le spectacle sera présenté sur un sol en dur comme : un plancher non ciré, de base stable, ou un sol goudronné mais dans tous les cas : sec, non plastifié ni carrelé. (NOTA : les sols sablonneux ne permettent pas la présentation de danses de qualité)</p>
      <p><span class="n">A.3</span> Aucune banderole, guirlande décorative, électrique ou non, aucune poutre, armature ou faux plafond ne devra se trouver à moins de <b>4 mètres</b> à partir du sol de l’espace scénique.</p>
      <p><span class="n">A.4</span> L'organisateur mettra à disposition des danseuses, des danseurs et des musiciens, des boissons désaltérantes.</p>
      <p><span class="n">A.5</span> L'organisateur devra prévoir la sonorisation de l’espace scénique avec au moins 5 entrées micros de type XLR qui devront être disponibles pour nos microphones.</p>
      <p><span class="n">A.6</span> L'organisateur devra prévoir un éclairage général de l’espace scénique (si nécessaire).</p>
      <h4>B]&nbsp;&nbsp; Conditions de maintien ou d'annulation de la manifestation :</h4>
      <p><span class="n">B.1</span> Il est précisé que la pluie ou le mauvais temps ne constituent pas un cas de force majeure. En cas de manifestation en plein air, l’organisateur se doit de prévoir une salle couverte de repli où les conditions de l’<i>Annexe §A</i> devront être respectées. Le coût total de la prestation : <b>${total ? ctEur(total) : '………'} €uros</b>, restant dû au Groupe qui est présent sur place, que la manifestation ait lieu ou non.</p>
      <p><span class="n">B.2</span> Les cas de force majeure pouvant annuler ou interrompre les représentations seront ceux définis au sens de la loi. Les divers scrutins électoraux ne rentrent pas dans les cas de force majeure.</p>
      <p><span class="n">B.3</span> En cas de résiliation du ${mot} par l'organisateur :<br>Passé le délai de 24 heures avant la prestation, 50 % du forfait prestation restent acquis pour le Groupe, soit : <b>${pres ? ctEur(Math.round(pres * 50) / 100) : '………'} €uros</b>.<br>Si l'annulation de la manifestation a lieu alors que le Groupe se trouve déjà sur place (ou en cas de conditions dangereuses : sol glissant par exemple, voir §B.1 ci-dessus), le coût total de la prestation : <b>${total ? ctEur(total) : '………'} €uros</b>, sera versé au Groupe.</p>
      ${String(d.particulieres || '').trim() ? `<p><span class="n">B.4</span> Conditions particulières :</p><p class="ct-b4">${esc(d.particulieres).replace(/\n/g, '<br>')}</p>` : ''}
      <h4>C]&nbsp;&nbsp; Divers :</h4>
      <p><span class="n">C.1</span> Le Groupe se réserve le droit de réévaluer le défraiement si les durées des animations sont dépassées à la demande de l’organisateur.</p>
      <p><span class="n">C.2</span> Le Groupe certifie être assuré pour ses activités. L’organisateur certifie qu’il est à jour des assurances en qualité d’organisateur de spectacles et qu’il a fait diligence nominale auprès des autorités de police, afin d’assurer le bon déroulement sur la voie publique de la manifestation faisant l’objet du présent ${mot}.</p>
      <p><span class="n">C.3</span> Le tribunal territorialement compétent sera celui dans le ressort duquel se trouve le siège de l’association Les Bergers du Seignanx. Les parties s’engagent à régler les litiges par voie amiable (conciliation, arbitrage, …) avant de les porter devant un tribunal.</p>
    </div>
    <div class="ct-paraphe"><u>Paraphes</u> : ${esc(ctInitiales(a))}</div>
  </div></div>`;
}
const ctNomFichier = (d) => `${d.date || ctAujourdhui()} ${d.genre === 'devis' ? 'Devis' : 'Contrat'} ${d.orgNom || 'prestation'}`.replace(/[\\/:*?"<>|\n]/g, '-').slice(0, 120);
async function ctDataUrl(url) {
  const b = await (await fetch(url)).blob();
  return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(b); });
}
// Document HTML complet, envoyé au script Google de la Gmail des Bergers qui le transforme en PDF dans le Drive.
async function ctDocumentPdf(d, a) {
  const logo = await ctDataUrl('/logo-contrat.png');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(ctNomFichier(d))}</title><style>@page{size:A4;margin:12mm}body{margin:0}${CT_CSS}</style></head><body>${ctHtml(d, a, { logo })}</body></html>`;
}
function ctImprimer(d, a) {
  document.querySelectorAll('.fiche-print').forEach((x) => x.remove());
  const f = document.createElement('div');
  f.className = 'fiche-print ct-print';
  f.innerHTML = `<style>${CT_CSS}</style>${ctHtml(d, a)}`;
  document.body.appendChild(f);
  const t = document.title;
  document.title = ctNomFichier(d);
  const img = f.querySelector('img');
  const go = () => setTimeout(() => { window.print(); document.title = t; }, 150);
  if (img && !img.complete) img.addEventListener('load', go, { once: true }); else go();
}
function ctZoom() {
  const w = document.getElementById('ct-prev');
  if (!w) return;
  const z = w.querySelector('.ct-zoom');
  if (z) z.style.zoom = Math.min(1, (w.clientWidth - 2) / 794);
}
window.addEventListener('resize', ctZoom);
// ---------- Présidence : participation de chaque membre (demande de Rémi) ----------
// Compte les « je viens » des rendez-vous passés de la saison (septembre à août), par type, pour tous les membres actifs.
const PART_COLS = [['entrainement', '👟', 'Entraînements', 'Entr.'], ['sortie', '🚌', 'Sorties', 'Sorties'], ['evenement', '🎉', 'Événements', 'Évén.'], ['reunion', '🗂️', 'Réunions', 'Réun.'], ['autre', '📅', 'Autres agendas', 'Autres']];
let partSaison = null, partDonnees = null, partMinuteur = null;
const debutSaison = (d = new Date()) => new Date(d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1, 8, 1);
const libSaison = (d) => `${d.getFullYear()}-${d.getFullYear() + 1}`;
function carteParticipation() {
  return `<section class="bloc part-carte" id="participation"><div class="row between wrap"><h3 class="bloc-titre">📊 Participation des membres</h3><span class="row" style="gap:6px"><button class="btn petit secondaire" type="button" data-action="part-maj" aria-label="Actualiser">↻</button><button class="btn petit secondaire" type="button" data-action="part-csv">⬇️ Fichier tableur</button>${isPresidence() ? '<button class="btn petit" type="button" data-action="part-extraire">📤 Extraire dans Google Sheets</button>' : ''}</span></div><div id="part-sheet" class="muted"></div><div id="part-corps"><p class="muted">Calcul en cours…</p></div></section>`;
}
async function calcParticipation(debut) {
  const fin = new Date(debut.getFullYear() + 1, 8, 1), now = new Date();
  const dans = (x) => { const d = toDate(x); return d && d >= debut && d < fin && d <= now; };
  const [evts, membres, reuSnap] = await Promise.all([loadEvents(), loadMembres().catch(() => []), getDocs(collection(db, 'reunions')).catch(() => ({ docs: [] }))]);
  const zero = () => Object.fromEntries(PART_COLS.map(([k]) => [k, 0]));
  const totaux = zero(), par = {}, liste = [];
  const ligne = (uid, nom) => (par[uid] = par[uid] || { nom: nom || '', ...zero() });
  membres.forEach((m) => ligne(m.id, m.nom));
  const passes = evts.filter((e) => dans(e.debut));
  await Promise.all(passes.map(async (e) => {
    const c = e.externe ? genreExt(e) || 'autre' : (TYPES[e.type] ? e.type : 'evenement');
    totaux[c]++;
    const sn = await getDocs(collection(db, ...evPath(e.id), presColl(e.id))).catch(() => null);
    let n = 0; const rep = {};
    if (sn) sn.docs.forEach((d) => { const v = d.data(); if (v.reponse === 'oui') { ligne(d.id, v.nom)[c]++; n++; } if (v.reponse === 'oui' || v.reponse === 'non') { rep[d.id] = v.reponse; ligne(d.id, v.nom); } });
    liste.push({ c, titre: e.titre, debut: toDate(e.debut), agenda: e.externe ? e.agenda : '', n, rep });
  }));
  const reus = reuSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => dans(r.debut));
  await Promise.all(reus.map(async (r) => {
    totaux.reunion++;
    const sn = await getDocs(collection(db, 'reunions', r.id, 'reponses')).catch(() => null);
    let n = 0; const rep = {};
    if (sn) sn.docs.forEach((d) => { const v = d.data(); if (v.vient) { ligne(d.id, v.nom).reunion++; n++; } rep[d.id] = v.vient ? 'oui' : 'non'; ligne(d.id, v.nom); });
    liste.push({ c: 'reunion', titre: r.titre, debut: toDate(r.debut), agenda: '', n, rep });
  }));
  const lignes = Object.entries(par).map(([uid, l]) => ({ uid, ...l, total: PART_COLS.reduce((a, [k]) => a + l[k], 0) }))
    .filter((l) => l.nom || l.total).sort((a, b) => b.total - a.total || String(a.nom).localeCompare(String(b.nom), 'fr'));
  // Sorties, événements, entraînements et réunions toujours affichés (demande de Rémi) ; « Autres agendas » seulement s'il y en a.
  const cols = PART_COLS.filter(([k]) => k !== 'autre' || totaux[k] > 0);
  liste.sort((a, b) => b.debut - a.debut);
  return { debut, totaux, lignes, cols, liste, maj: new Date() };
}
function htmlParticipation(D, imprime) {
  const max = Math.max(1, ...D.lignes.map((l) => l.total));
  const nbRdv = D.cols.reduce((a, [k]) => a + D.totaux[k], 0);
  const resume = D.cols.map(([k, e, t]) => `<span class="part-tot"><b>${D.totaux[k]}</b> ${e} ${t.toLowerCase()}</span>`).join('');
  const podium = D.lignes.filter((l) => l.total > 0).slice(0, 3);
  return `<p class="muted" style="margin:0">Saison ${libSaison(D.debut)}, rendez-vous passés depuis le 1er septembre ${D.debut.getFullYear()} : ${nbRdv} au total.</p>
    <div class="part-tots">${resume}</div>
    ${podium.length ? `<div class="part-podium">${podium.map((l, i) => `<div class="pp pp-${i + 1}"><span>${['🥇', '🥈', '🥉'][i]}</span><b>${esc(l.nom)}</b><small>${l.total} présence${l.total > 1 ? 's' : ''}</small></div>`).join('')}</div>` : ''}
    <div class="part-table-wrap"><table class="part-table"><thead><tr><th>Membre</th>${D.cols.map(([k, e, t, c]) => `<th title="${esc(t)}">${e}<br><small>${imprime ? t : c}</small></th>`).join('')}<th>Total</th></tr></thead><tbody>
    ${D.lignes.map((l) => `<tr class="${l.total ? '' : 'part-zero'}"><td>${esc(l.nom || '?')}</td>${D.cols.map(([k]) => `<td>${l[k] ? `${l[k]}<small>/${D.totaux[k]}</small>` : '<span class="muted">·</span>'}</td>`).join('')}<td class="part-total"><span class="part-barre"><i style="width:${Math.round((l.total / max) * 100)}%"></i></span><b>${l.total}</b></td></tr>`).join('')}
    </tbody></table></div>
    ${imprime ? '' : `<details class="part-liste"><summary>📋 Voir les ${D.liste.length} rendez-vous comptés</summary>${D.cols.map(([k, e, t]) => { const l = D.liste.filter((x) => x.c === k); return `<div class="part-groupe"><b>${e} ${t} (${l.length})</b>${l.length ? l.map((x) => `<div class="row between part-rdv"><span>${esc(fmtJour(x.debut))} ${x.debut.getDate()} ${esc(fmtMois(x.debut))} · ${esc(x.titre || '?')}${x.agenda ? ` <span class="muted">(${esc(x.agenda)})</span>` : ''}</span><span class="chip-nom">✅ ${x.n}</span></div>`).join('') : '<div class="muted">Aucun pour l’instant cette saison.</div>'}</div>`; }).join('')}</details>`}`;
}
// Anciennes saisons : copies des Google Sheets dont la présidence a collé le lien (presidence/archive_*), faites par la synchro.
let partArchives = null;
const SA_EMAIL = 'firebase-adminsdk-fbsvc@bergers-du-seignanx.iam.gserviceaccount.com';
async function chargerArchives() {
  const [conf, sn] = await Promise.all([getDoc(doc(db, 'presidence', 'archives')).catch(() => null), getDocs(collection(db, 'presidence')).catch(() => ({ docs: [] }))]);
  partArchives = { conf: conf && conf.exists() ? conf.data() : {}, liste: sn.docs.filter((d) => d.id.startsWith('archive_')).map((d) => ({ id: d.id, ...d.data() })) };
  return partArchives;
}
function htmlArchives(liste) {
  return liste.map((a) => `<div class="part-archive"><b>📁 D’après le fichier « ${esc(a.titre)} »</b>${(a.onglets || []).map((o) => { const v = JSON.parse(o.valeurs || '[]').filter((l) => l.some((c) => String(c).trim())); if (!v.length) return ''; const w = Math.max(...v.map((l) => l.length));
    return `${(a.onglets || []).length > 1 ? `<div class="muted" style="margin-top:6px">Onglet ${esc(o.nom)}</div>` : ''}<div class="part-table-wrap"><table class="part-table part-brut"><thead><tr>${Array.from({ length: w }, (_, i) => `<th>${esc(v[0][i] ?? '')}</th>`).join('')}</tr></thead><tbody>${v.slice(1).map((l) => `<tr>${Array.from({ length: w }, (_, i) => `<td>${esc(l[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }).join('')}</div>`).join('');
}
function reglagesArchives() {
  const c = (partArchives && partArchives.conf) || {}, etat = c.etat || {};
  const err = Object.values(etat).filter((x) => !x.ok).length;
  return `<details class="part-reglages"><summary>⚙️ Fichiers des anciennes saisons${err ? ` · ⚠️ ${err} fichier${err > 1 ? 's' : ''} pas accessible${err > 1 ? 's' : ''}` : ''}</summary>
    <label class="field">Liens des Google Sheets, un par ligne<textarea id="part-sources" rows="3" placeholder="https://docs.google.com/spreadsheets/d/…">${esc((c.sources || []).join('\n'))}</textarea></label>
    <span class="muted">Chaque fichier doit être partagé (lecteur) avec <b>${SA_EMAIL}</b>. La saison est reconnue dans le titre du fichier (ex. « 2024-2025 »). Copie faite d’ici 5 à 10 minutes.</span>
    <button class="btn petit" type="button" data-action="part-sources">Enregistrer</button></details>`;
}
async function remplirParticipation(force) {
  const box = document.getElementById('part-corps');
  if (!box) return;
  partSaison = partSaison || debutSaison();
  if (force || !partArchives) await chargerArchives().catch(() => null);
  const ans = new Set([0, 1, 2].map((k) => debutSaison().getFullYear() - k));
  ((partArchives && partArchives.liste) || []).forEach((a) => { const y = Number(String(a.saison || '').slice(0, 4)); if (y) ans.add(y); });
  const choix = [...ans].sort((x, y) => y - x).map((y) => new Date(y, 8, 1));
  const tete = `<div class="row wrap" style="gap:6px;margin-bottom:6px">${choix.map((d) => `<button type="button" class="chip ${d.getTime() === partSaison.getTime() ? 'on' : ''}" data-action="part-saison" data-y="${d.getFullYear()}">${libSaison(d)}</button>`).join('')}</div>`;
  if (force || !partDonnees || partDonnees.debut.getTime() !== partSaison.getTime()) {
    box.innerHTML = tete + '<p class="muted">Calcul en cours…</p>';
    try { partDonnees = await calcParticipation(partSaison); } catch (e) { box.innerHTML = tete + '<p class="erreur">Calcul impossible pour le moment.</p>'; return; }
  }
  const b2 = document.getElementById('part-corps');
  if (!b2) return;
  const arch = ((partArchives && partArchives.liste) || []).filter((a) => a.saison === libSaison(partSaison));
  const vide = !partDonnees.liste.length;
  b2.innerHTML = tete + (arch.length && vide ? htmlArchives(arch) : htmlParticipation(partDonnees) + (arch.length ? htmlArchives(arch) : '')) + `<p class="muted" style="margin:6px 0 0">Mis à jour à ${fmtHeure(partDonnees.maj)} · se met à jour tout seul toutes les 2 minutes.</p>` + (isPresidence() ? reglagesArchives() : '');
  clearTimeout(partMinuteur);
  partMinuteur = setTimeout(() => { if (document.getElementById('part-corps')) remplirParticipation(true); }, 120e3);
}
// Tableau (lignes de cellules) envoyé au Google Sheets ou téléchargé.
function tableauParticipation(D) {
  const t = [['Membre', ...D.cols.map(([, , n]) => n), 'Total']];
  D.lignes.forEach((l) => t.push([l.nom || '?', ...D.cols.map(([k]) => l[k]), l.total]));
  t.push(['', ...D.cols.map(() => ''), '']);
  t.push(['Rendez-vous de la saison', ...D.cols.map(([k]) => D.totaux[k]), D.cols.reduce((a, [k]) => a + D.totaux[k], 0)]);
  return t;
}
// Détail (demande de Rémi) : une ligne par membre, une colonne par rendez-vous, « Présent » / « Absent » / vide si pas de réponse.
function tableauDetail(D) {
  const evs = [...D.liste].sort((a, b) => a.debut - b.debut);
  const lib = (k) => (PART_COLS.find((c) => c[0] === k) || [k, '', k])[2].replace(/s$/, '');
  const jj = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const t = [['Membre', ...evs.map((e) => `${jj(e.debut)} · ${lib(e.c)} · ${e.titre || '?'}${e.agenda ? ' (' + e.agenda + ')' : ''}`), 'Présences', 'Absences', 'Sans réponse']];
  [...D.lignes].sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr')).forEach((l) => {
    const cells = evs.map((e) => (e.rep && e.rep[l.uid] === 'oui' ? 'Présent' : e.rep && e.rep[l.uid] === 'non' ? 'Absent' : ''));
    t.push([l.nom || '?', ...cells, cells.filter((x) => x === 'Présent').length, cells.filter((x) => x === 'Absent').length, cells.filter((x) => !x).length]);
  });
  t.push(['Présents', ...evs.map((e) => e.n), '', '', '']);
  return t;
}
// Le script Google de la Gmail des Bergers (celui des contrats) remplit l'onglet de la saison dans le Google Sheets « Participation des membres ».
function extraireParticipation() {
  const D = partDonnees;
  if (!D) { toast('Patientez, le calcul est en cours'); return; }
  safe(async () => {
    const arch = ((partArchives && partArchives.liste) || []).find((a) => a.saison === libSaison(D.debut));
    const brut = arch && !D.liste.length ? JSON.parse((arch.onglets[0] || {}).valeurs || '[]').filter((l) => l.some((c) => String(c).trim())) : null;
    const w = brut && brut.length ? Math.max(...brut.map((l) => l.length)) : 0;
    const tableau = w ? brut.map((l) => Array.from({ length: w }, (_, i) => l[i] ?? '')) : tableauParticipation(D);
    const onglets = w ? [{ nom: 'Saison ' + libSaison(D.debut), valeurs: tableau }] : [{ nom: 'Détail par rendez-vous', valeurs: tableauDetail(D) }, { nom: 'Résumé', valeurs: tableau }];
    await setDoc(doc(db, 'presidence', 'participation'), { etat: 'demande', saison: libSaison(D.debut), tableau: JSON.stringify(tableau), onglets: JSON.stringify(onglets), demandeLe: serverTimestamp(), par: (state.profil && state.profil.nom) || '' }, { merge: true });
    toast('📤 Envoyé : le Google Sheets se remplit d’ici 5 minutes');
    suivreSheet();
  });
}
let partSheetStop = null;
function suivreSheet() {
  if (partSheetStop) partSheetStop();
  partSheetStop = onSnapshot(doc(db, 'presidence', 'participation'), (s) => {
    const box = document.getElementById('part-sheet');
    if (!box) { partSheetStop(); partSheetStop = null; return; }
    const v = s.exists() ? s.data() : null;
    box.innerHTML = !v ? '' : v.etat === 'demande' ? '⏳ Extraction en cours vers Google Sheets (5 minutes au plus)…'
      : v.etat === 'erreur' ? `⚠️ Le Google Sheets n’a pas pu être rempli : ${esc(v.erreur || '')}`
      : v.lien ? `✅ <a href="${esc(v.lien)}" target="_blank" rel="noopener noreferrer">Ouvrir le Google Sheets « Participation des membres »</a>${v.majLe ? ' · rempli le ' + esc(fmtDate(toDate(v.majLe))) + ' à ' + fmtHeure(toDate(v.majLe)) : ''}` : '';
  }, () => {});
}
function telechargerParticipation() {
  const D = partDonnees;
  if (!D) { toast('Patientez, le calcul est en cours'); return; }
  const cel = (x) => { const v = String(x); return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const csv = '\ufeff' + tableauDetail(D).map((l) => l.map(cel).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `Participation des membres ${libSaison(D.debut)}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function carteContrats() {
  return `<a class="treso-carte convoc-carte" href="#contrats"><span class="pole-ico" aria-hidden="true">📝</span><span class="grow"><strong>Contrats et devis</strong><span class="muted">Le contrat ou le devis se remplit, se télécharge en PDF et part dans le Drive</span></span><span class="fleche">→</span></a>`;
}
// Petite image (signature) réduite avant d'être gardée dans la base.
function ctReduireImage(file) {
  return new Promise((ok, ko) => {
    const im = new Image();
    im.onload = () => { const k = Math.min(1, 420 / im.width, 200 / im.height); const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(im.src); ok(c.toDataURL('image/png')); };
    im.onerror = ko;
    im.src = URL.createObjectURL(file);
  });
}
let ctBrouillon = null, ctStop = null;
async function screenContrats() {
  if (!isPresidence()) { location.hash = '#bureau'; return; }
  ctBrouillon = ctBrouillon || { ...ctDefaut(), ...(ctCharger() || {}) };
  const d = ctBrouillon;
  const s = await getDoc(doc(db, 'presidence', 'contrat')).catch(() => null);
  const a = { ...CT_ASSO, ...(s && s.exists() ? s.data() : {}) };
  const asso = !!(a.nom && a.prenom);
  const champ = (k, label, attrs = '') => `<label class="field">${label}<input data-ct="${k}" value="${esc(d[k] || '')}" ${attrs}></label>`;
  const champA = (k, label, attrs = '') => `<label class="field">${label}<input name="${k}" value="${esc(a[k] || '')}" ${attrs}></label>`;
  layout('Contrats et devis', `
    <nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › <a href="#bureau/p-presidence">🥇 Présidence</a> › Contrats et devis</nav>
    <section class="pole-tete presidence">
      <span class="surtitre">Espace Bureau · Présidence</span>
      <h2><span aria-hidden="true">📝</span> Contrats et devis</h2>
      <p>Choisissez contrat ou devis, remplissez l’organisateur, la date et les montants : le document et ses annexes se fabriquent tout seuls, comme le modèle Word. « Enregistrer dans le Drive » range le PDF dans le dossier des contrats.</p>
    </section>
    <details class="bloc ct-reglages" ${asso ? '' : 'open'}><summary><b>⚙️ Coordonnées de l’association et signature</b>${asso ? '' : ' <span class="statut attente">à remplir une fois</span>'}</summary>
      <form id="form-ct-asso" class="vue-col">
        <div class="grid3"><label class="field">Civilité<select name="civilite">${['Mme', 'M.'].map((c) => `<option ${a.civilite === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>${champA('prenom', 'Prénom du/de la président(e)', 'maxlength="60"')}${champA('nom', 'Nom', 'maxlength="60"')}</div>
        <div class="grid2">${champA('tel', 'Téléphone', 'maxlength="30"')}${champA('mail', 'Mail de l’association', 'maxlength="100"')}</div>
        <div class="grid2">${champA('adresse1', 'Adresse (ligne 1)', 'maxlength="100" placeholder="Ex. Chez …"')}${champA('adresse2', 'Adresse (ligne 2)', 'maxlength="100" placeholder="Ex. rue, code postal, ville"')}</div>
        <div class="grid2">${champA('site', 'Site internet', 'maxlength="100"')}${champA('jo', 'Mention J.O.', 'maxlength="160"')}</div>
        <div class="row wrap" style="gap:12px;align-items:center">${a.signature ? `<img src="${esc(a.signature)}" alt="Signature" style="height:56px;background:#fff;border-radius:8px;padding:4px">` : '<span class="muted">Pas encore de signature.</span>'}
          <label class="btn secondaire petit">✍️ ${a.signature ? 'Changer' : 'Ajouter'} la signature (image)<input type="file" id="ct-sig" accept="image/*" hidden></label>
          ${a.signature ? '<button type="button" class="btn secondaire petit" id="ct-sig-x">Retirer</button>' : ''}</div>
        <span class="muted">Visible seulement par la présidence. La signature s’ajoute en bas du contrat si la case est cochée.</span>
        <button class="btn petit" type="submit">Enregistrer les coordonnées</button>
      </form>
    </details>
    <div class="cv-grille">
      <form id="form-ct" class="vue-col" novalidate>
        <section class="bloc"><h3 class="bloc-titre">Contrat ou devis ?</h3>
          <div class="chips">${[['contrat', '📝 Contrat'], ['devis', '🧾 Devis']].map(([k, l]) => `<button type="button" class="chip ${(d.genre || 'contrat') === k ? 'on' : ''}" data-ctgenre="${k}">${l}</button>`).join('')}</div>
        </section>
        <section class="bloc"><h3 class="bloc-titre">1. L’organisateur ${d.id ? `<span class="statut ok">${d.genre === 'devis' ? 'devis' : 'contrat'} enregistré, en modification</span>` : ''}</h3>
          ${champ('orgNom', 'Nom et adresse', 'maxlength="200" placeholder="Ex. Comité des fêtes de …"')}
          <div class="grid2">${champ('orgTel', 'Téléphone', 'maxlength="40"')}${champ('orgMail', 'Mail', 'maxlength="120" type="email"')}</div>
          ${champ('orgRep', 'Représenté par', 'maxlength="120" placeholder="Ex. M. Dupont"')}
        </section>
        <section class="bloc"><h3 class="bloc-titre">2. La prestation</h3>
          ${champ('lieu', 'Lieu', 'maxlength="160"')}
          <label class="field">Type d’animation<textarea data-ct="animation" rows="2" maxlength="400">${esc(d.animation)}</textarea></label>
          <div class="grid3">${champ('date', 'Date', 'type="date"')}${champ('hDebut', 'De', 'type="time"')}${champ('hFin', 'À', 'type="time"')}</div>
        </section>
        <section class="bloc"><h3 class="bloc-titre">3. Les montants</h3>
          <div class="grid2">${champ('prestation', 'Forfait spectacle (€)', 'inputmode="decimal" maxlength="12"')}${champ('frais', 'Frais de déplacement (€)', 'inputmode="decimal" maxlength="12"')}</div>
          <p class="ct-total-app">Total : <b id="ct-total">${ctEur(ctNum(d.prestation) + ctNum(d.frais))} €</b> · 50 % du forfait (annulation) : <b id="ct-moitie">${ctEur(ctNum(d.prestation) / 2)} €</b></p>
          <div class="grid3">${champ('restauration', 'Restauration', 'maxlength="60"')}${champ('hebergement', 'Hébergement', 'maxlength="60"')}${champ('personnes', 'Nombre de personnes', 'maxlength="10" inputmode="numeric"')}</div>
        </section>
        <section class="bloc"><h3 class="bloc-titre">4. Conditions et signature</h3>
          <label class="field">Conditions particulières (annexe B.4)<textarea data-ct="particulieres" rows="3" maxlength="1200">${esc(d.particulieres)}</textarea></label>
          ${champ('faitLe', 'Fait à Ondres, le', 'type="date"')}
          <label class="check"><input type="checkbox" id="ct-signer" ${d.signer ? 'checked' : ''} ${a.signature ? '' : 'disabled'}> Mettre la signature de la présidente${a.signature ? '' : ' (ajoutez-la dans ⚙️ Coordonnées)'}</label>
        </section>
        <p class="erreur" role="alert"></p>
        <div class="cv-actions">
          <button class="btn" type="submit">💾 Enregistrer dans le Drive</button>
          <button class="btn secondaire" type="button" id="ct-print">🖨️ Télécharger / imprimer en PDF</button>
          <button class="btn secondaire" type="button" id="ct-raz">↺ Réinitialiser</button>
        </div>
      </form>
      <section class="bloc cv-apercu"><h3 class="bloc-titre">👀 Aperçu</h3><div id="ct-prev"></div></section>
    </div>
    <section class="bloc"><h3 class="bloc-titre">🗄️ Contrats et devis enregistrés</h3><div id="ct-liste" class="liste"><p class="muted">Chargement…</p></div></section>
  `, { back: true });
  const f = document.getElementById('form-ct'), prev = document.getElementById('ct-prev');
  const maj = () => {
    ctGarder(d);
    prev.innerHTML = `<style>${CT_CSS}</style><div class="ct-zoom">${ctHtml(d, a)}</div>`;
    ctZoom();
    document.getElementById('ct-total').textContent = ctEur(ctNum(d.prestation) + ctNum(d.frais)) + ' €';
    document.getElementById('ct-moitie').textContent = ctEur(ctNum(d.prestation) / 2) + ' €';
  };
  maj();
  f.addEventListener('input', (ev) => { const k = ev.target.dataset.ct; if (k) { d[k] = ev.target.value; maj(); } });
  f.querySelectorAll('[data-ctgenre]').forEach((b) => b.addEventListener('click', () => { d.genre = b.dataset.ctgenre; f.querySelectorAll('[data-ctgenre]').forEach((x) => x.classList.toggle('on', x === b)); maj(); }));
  f.addEventListener('change', (ev) => { if (ev.target.id === 'ct-signer') { d.signer = ev.target.checked; maj(); } });
  document.getElementById('ct-print').addEventListener('click', () => ctImprimer(d, a));
  document.getElementById('ct-raz').addEventListener('click', () => { if (confirm('Réinitialiser ? Le formulaire sera vidé pour un nouveau contrat (les contrats déjà enregistrés ne bougent pas).')) { ctBrouillon = ctDefaut(); ctGarder(ctBrouillon); render(); } });
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const err = f.querySelector('.erreur');
    err.textContent = '';
    if (!asso) { err.textContent = 'Remplissez d’abord les coordonnées de l’association (⚙️ en haut).'; return; }
    if (!d.orgNom.trim()) { err.textContent = 'Indiquez le nom de l’organisateur.'; return; }
    if (!d.date) { err.textContent = 'Indiquez la date de la prestation.'; return; }
    safe(async () => {
      const html = await ctDocumentPdf(d, a);
      const { id, ...donnees } = d;
      const ref = id ? doc(db, 'contrats', id) : doc(collection(db, 'contrats'));
      await setDoc(ref, {
        donnees, organisateur: d.orgNom.trim().slice(0, 200), date: d.date, total: ctNum(d.prestation) + ctNum(d.frais),
        majPar: state.profil ? state.profil.nom : '', majLe: serverTimestamp(),
        pdf: { etat: 'demande', html, nom: ctNomFichier(d), demandeLe: serverTimestamp() }
      }, { merge: true });
      d.id = ref.id; ctGarder(d);
      confettis(ev.submitter);
      toast('💾 Enregistré : le PDF arrive dans le Drive d’ici 5 minutes');
      render();
    });
  });
  // Coordonnées de l'association (et signature), gardées à part, lisibles par la présidence seulement.
  const fa = document.getElementById('form-ct-asso');
  const garderAsso = (extra) => safe(async () => {
    const v = Object.fromEntries(new FormData(fa).entries());
    delete v[''];
    await setDoc(doc(db, 'presidence', 'contrat'), { ...v, ...extra, majLe: serverTimestamp() }, { merge: true });
    toast('✅ Coordonnées enregistrées'); render();
  });
  fa.addEventListener('submit', (ev) => { ev.preventDefault(); garderAsso({}); });
  document.getElementById('ct-sig').addEventListener('change', async (ev) => {
    const file = ev.target.files[0]; if (!file) return;
    const url = await ctReduireImage(file).catch(() => null);
    if (!url) { toast('Image illisible'); return; }
    d.signer = true; ctGarder(d);
    garderAsso({ signature: url });
  });
  const sx = document.getElementById('ct-sig-x');
  if (sx) sx.addEventListener('click', () => garderAsso({ signature: '' }));
  // Liste des contrats, mise à jour en direct quand le PDF arrive dans le Drive.
  if (ctStop) ctStop();
  ctStop = onSnapshot(query(collection(db, 'contrats'), orderBy('date', 'desc')), (snap) => {
    const el = document.getElementById('ct-liste');
    if (!el) { ctStop(); ctStop = null; return; }
    const l = snap.docs.map((x) => ({ id: x.id, ...x.data() }));
    el.innerHTML = l.length ? l.map((c) => {
      const p = c.pdf || {};
      const etat = p.etat === 'ok' ? `<a class="btn petit secondaire" href="${esc(p.lien)}" target="_blank" rel="noopener noreferrer">📄 PDF dans le Drive ↗</a>` : p.etat === 'erreur' ? `<span class="statut" title="${esc(p.erreur || '')}">⚠️ Pas enregistré</span>` : '<span class="statut attente">⏳ En route vers le Drive</span>';
      return `<div class="item ct-ligne"><div class="grow"><b>${(c.donnees || {}).genre === 'devis' ? '🧾 Devis' : '📝 Contrat'} · ${esc(c.organisateur || '')}</b><div class="muted">${esc(c.date ? fmtDate(new Date(c.date + 'T12:00:00')) : '')} · ${esc(ctEur(c.total || 0))} €${c.majPar ? ' · par ' + esc(c.majPar) : ''}</div></div>
        <div class="row wrap" style="gap:6px">${etat}<button class="btn petit secondaire" data-ct-ouvrir="${esc(c.id)}">✏️ Ouvrir</button><button class="btn petit danger" data-ct-suppr="${esc(c.id)}" aria-label="Supprimer">🗑️</button></div></div>`;
    }).join('') : '<p class="muted">Aucun contrat enregistré pour l’instant.</p>';
    el.querySelectorAll('[data-ct-ouvrir]').forEach((b) => b.addEventListener('click', () => {
      const c = l.find((x) => x.id === b.dataset.ctOuvrir);
      ctBrouillon = { ...ctDefaut(), ...(c.donnees || {}), id: c.id }; ctGarder(ctBrouillon); render(); window.scrollTo(0, 0);
    }));
    el.querySelectorAll('[data-ct-suppr]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('Supprimer ce contrat de l’appli ? (le PDF déjà rangé dans le Drive reste dans le Drive)')) return;
      safe(async () => { await deleteDoc(doc(db, 'contrats', b.dataset.ctSuppr)); if (d.id === b.dataset.ctSuppr) { d.id = ''; ctGarder(d); } toast('🗑️ Contrat supprimé'); });
    }));
  }, () => { const el = document.getElementById('ct-liste'); if (el) el.innerHTML = '<p class="muted">Impossible de charger les contrats.</p>'; });
}

// Cotisations (demande de Rémi) : encart visible et ludique ; la secrétaire et la trésorière les gèrent.
const gereCotis = () => canTreso() || isSecretariat();
function carteCotis(saison, payees, total) {
  const pct = total ? Math.round((payees / total) * 100) : 0, reste = total - payees;
  return `<a class="cotis-carte${reste ? '' : ' complet'}" href="#cotisations"><span class="cotis-anneau" style="--p:${pct}"><b>${pct}%</b></span>
    <span class="grow"><span class="surtitre">💶 Cotisations ${esc(saison)}</span><strong>${payees} / ${total} payées</strong>
    <span class="muted">${reste ? `${reste} membre${reste > 1 ? 's' : ''} à relancer` : '🎉 Tout le monde est à jour !'}</span></span>
    <span class="btn petit">${gereCotis() ? '✅ Gérer' : 'Voir'} →</span></a>`;
}
let cotisFiltre = 'apayer';
async function screenCotisations() {
  if (!isBureau()) { location.hash = '#accueil'; return; }
  const [membres, cotSnap] = await Promise.all([loadMembres(), getDocs(collection(db, 'cotisations'))]);
  const cot = {};
  cotSnap.docs.forEach((d) => { cot[d.id] = d.data(); });
  const annee = new Date().getMonth() >= 8 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const saison = `${annee}-${annee + 1}`;
  const peut = gereCotis();
  membres.sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr'));
  const paye = (m) => !!(cot[m.id] && cot[m.id].saison === saison && cot[m.id].payee);
  const nb = membres.filter(paye).length, reste = membres.length - nb, pct = membres.length ? Math.round((nb / membres.length) * 100) : 0;
  const filtres = [['apayer', `⏳ À payer (${reste})`, (m) => !paye(m)], ['payees', `✅ Payées (${nb})`, paye], ['toutes', `👥 Tous (${membres.length})`, () => true]];
  const f = (filtres.find((x) => x[0] === cotisFiltre) || filtres[0]);
  layout('Cotisations', `
    ${pageHead('Bureau des Bergers', '💶', 'Cotisations ' + saison, peut ? 'Touchez un membre quand il a payé sa cotisation. Tout repart à zéro chaque 1er septembre.' : 'En lecture seule : la secrétaire et la trésorière les mettent à jour.')}
    <section class="cotis-tete${reste ? '' : ' complet'}"><span class="cotis-anneau grand" style="--p:${pct}"><b>${pct}%</b></span>
      <div class="grow"><strong>${nb} sur ${membres.length} membres ont payé</strong><span>${reste ? `Encore ${reste} à relancer 💪` : '🎉 Bravo, tout le monde est à jour !'}</span></div></section>
    <div class="chips">${filtres.map(([k, l]) => `<button class="leg ${f[0] === k ? 'on' : ''}" data-cf="${k}">${l}</button>`).join('')}</div>
    <label class="field recherche"><input id="cotis-cherche" placeholder="🔎 Chercher un membre…" aria-label="Chercher un membre"></label>
    <div class="cotis-liste">${membres.filter(f[2]).map((m) => { const ok = paye(m);
      return `<button class="cotis-ligne${ok ? ' ok' : ''}" data-cotis="${esc(m.id)}" data-nom="${esc(String(m.nom || '').toLowerCase())}" ${peut ? '' : 'disabled'}><span class="avatar">${m.photo ? `<img src="${safeUrl(m.photo)}" alt="" referrerpolicy="no-referrer">` : initiales(m.nom)}</span><span class="grow"><b>${esc(m.nom)}</b><span class="muted">${roleBadgesCourts(m.roles, true)}</span></span><span class="cotis-etat">${ok ? '✅ Payée' : '⏳ À payer'}</span></button>`;
    }).join('') || `<div class="vide">${f[0] === 'apayer' ? '🎉 Plus personne à relancer !' : 'Personne ici.'}</div>`}</div>
  `, { back: true });
  document.querySelectorAll('[data-cf]').forEach((x) => x.addEventListener('click', () => { cotisFiltre = x.dataset.cf; render(); }));
  const ch = document.getElementById('cotis-cherche');
  ch.addEventListener('input', () => { const q = ch.value.trim().toLowerCase(); document.querySelectorAll('.cotis-ligne').forEach((l) => { l.hidden = q && !l.dataset.nom.includes(q); }); });
  if (peut) document.querySelectorAll('[data-cotis]').forEach((c) => c.addEventListener('click', () => safe(async () => {
    const m = membres.find((x) => x.id === c.dataset.cotis), ok = !paye(m);
    if (ok) confettis(c);
    await setDoc(doc(db, 'cotisations', m.id), { saison, payee: ok, modifieLe: serverTimestamp(), par: (state.profil && state.profil.nom) || '' });
    toast(ok ? `✅ Cotisation de ${m.nom} notée` : `↺ ${m.nom} remis à payer`);
    if (ok && reste === 1) setTimeout(() => toast('🎉 Tout le monde a payé !'), 900);
    render();
  })));
}

// ---------- Membres du fichier (demande de Rémi) ----------
// Liste des membres du fichier Google Sheets : ajouter (avec les listes déroulantes du fichier), supprimer, cocher la cotisation.
// Les demandes partent dans adherentsOps ; la synchro (scripts/sync-adherents.mjs) les écrit dans le fichier toutes les 5 minutes.
const gereAdh = () => canTreso() || isSecretariat();
const COMPTE_SERVICE = 'firebase-adminsdk-fbsvc@bergers-du-seignanx.iam.gserviceaccount.com';
const adh = { conf: null, data: null, ops: [], unsub: [], cle: '', filtre: 'tous', q: '' };
const adhT = (v) => String(v ?? '').trim();
const adhPaye = (v) => { const s = adhT(v).toLowerCase(); return !!s && !/^(non|no|n|false|faux|0|0[.,]0+|-|—|✗|❌)$|^non\b|impay|à payer|a payer|attente|relanc/.test(s); };
const adhCle = (r, cc) => (r || []).map((c, i) => (i === cc ? '' : adhT(c))).join('|').replace(/\|+$/, '');
function adhParse(d) {
  if (!d) return null;
  const j = (s, def) => { try { return JSON.parse(s || ''); } catch { return def; } };
  const entetes = j(d.entetes, []);
  const lignes = j(d.lignes, []).map(([row, ...v]) => ({ row, v }));
  return { ...d, entetes, lignes, options: j(d.options, {}), cases: d.cases || [], colCotis: d.colCotis ?? -1 };
}
function adhNomCols(ent) {
  const n = ent.findIndex((e) => /^nom\b|nom de famille|^nom$/i.test(adhT(e))), p = ent.findIndex((e) => /pr[ée]nom/i.test(adhT(e)));
  return n >= 0 || p >= 0 ? [p, n].filter((i) => i >= 0) : [0, 1].filter((i) => i < ent.length);
}
const adhNom = (l, cols) => cols.map((i) => adhT(l.v[i])).filter(Boolean).join(' ') || '(sans nom)';
function abonnerAdh() {
  if (adh.unsub.length) return;
  const rafraichir = () => {
    const cle = [!!adh.conf, !!adh.data, adh.data && adh.data.empreinte, adh.data && adh.data.error, adh.conf && adh.conf.lien, adh.ops.map((x) => x.id + x.status).join(',')].join('|');
    if (cle === adh.cle) return;
    adh.cle = cle;
    if (/^#adherents/.test(location.hash) && !document.querySelector('.fenetre-fond')) render();
  };
  adh.unsub.push(onSnapshot(doc(db, 'adherents', 'conf'), (d) => { adh.conf = d.exists() ? d.data() : {}; rafraichir(); }, () => { adh.conf = {}; rafraichir(); }));
  adh.unsub.push(onSnapshot(doc(db, 'adherents', 'fichier'), (d) => { adh.data = d.exists() ? adhParse(d.data()) : { vide: true }; rafraichir(); }, () => { adh.data = { error: 'lecture refusée' }; rafraichir(); }));
  adh.unsub.push(onSnapshot(query(collection(db, 'adherentsOps'), orderBy('at', 'desc'), limit(40)), (s) => { adh.ops = s.docs.map((d) => ({ id: d.id, ...d.data() })); rafraichir(); }, () => {}));
}
window.addEventListener('hashchange', () => {
  if (!/^#adherents/.test(location.hash) && adh.unsub.length) { adh.unsub.forEach((u) => u()); adh.unsub = []; adh.cle = ''; adh.data = null; adh.conf = null; adh.membres = null; }
});
// Un seul encart quand le fichier des membres est relié : cotisations + liste (Rémi ne voulait pas de doublon).
function carteCotisAdh(saison, info) {
  const n = info.n, p = info.p ?? 0;
  const pct = n ? Math.round((p / n) * 100) : 0, reste = n - p;
  return `<div class="cotis-carte adh-tout${n && !reste ? ' complet' : ''}"><a class="cotis-anneau" href="#adherents" style="--p:${pct}" aria-label="Ouvrir la liste"><b>${pct}%</b></a>
    <a class="grow" href="#adherents"><span class="surtitre">💶 Cotisations ${esc(saison)} · 📋 ${n} membre${n > 1 ? 's' : ''}</span><strong>${p} / ${n} payées</strong>
    <span class="muted">${reste ? `${reste} membre${reste > 1 ? 's' : ''} à relancer` : '🎉 Tout le monde est à jour !'}</span></a>
    <span class="cotis-actions"><a class="btn petit secondaire" href="#adherents/ajouter">➕ Ajouter</a><a class="btn petit" href="#adherents">✅ Gérer →</a></span></div>`;
}
const blocCotis = (saison, payees, total, info) => (info && info.n != null ? carteCotisAdh(saison, info) : carteCotis(saison, payees, total) + (gereAdh() ? carteAdh('') : ''));
function carteAdh(info) {
  return `<a class="treso-carte adh-carte" href="#adherents"><span class="pole-ico" aria-hidden="true">📋</span><span class="grow">${info ? `<b>${esc(info)}</b>` : ''}<strong>Liste des membres (fichier)</strong><span class="muted">ajouter, supprimer, cocher les cotisations</span></span><span class="fleche">→</span></a>`;
}
async function infoAdh() {
  try {
    const s = await getDoc(doc(db, 'adherents', 'fichier'));
    if (!s.exists() || s.data().error) return '';
    const d = adhParse(s.data());
    const n = d.lignes.length, p = d.colCotis >= 0 ? d.lignes.filter((l) => adhPaye(l.v[d.colCotis])).length : null;
    return { n, p };
  } catch { return ''; }
}
function adhReglage(conf) {
  return `<section class="bloc adh-reglage">
    <h3 class="bloc-titre">🔗 Relier le fichier des membres</h3>
    <ol class="adh-etapes">
      <li>Ouvrez le fichier dans Google Drive. S’il est en Excel (.xlsx), faites <b>Fichier › Enregistrer au format Google Sheets</b> et gardez le nouveau fichier.</li>
      <li>Bouton <b>Partager</b>, ajoutez cette adresse en <b>Éditeur</b> :<br><code class="adh-sa">${COMPTE_SERVICE}</code> <button type="button" class="btn petit secondaire" data-action="adh-copier">📋 Copier</button></li>
      <li>Collez ici le lien du fichier Google Sheets :</li>
    </ol>
    <form id="adh-lien" class="row wrap"><label class="field grow"><input name="lien" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc((conf && conf.lien) || '')}"></label><button class="btn">Enregistrer</button></form>
    <p class="muted">La liste arrive dans les 5 minutes.</p>
  </section>`;
}
// Relie les noms du fichier aux comptes de l'appli (demande de Rémi) : mêmes mots du nom (accents et ordre ignorés), ou même e-mail.
const adhMots = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((m) => m.length > 1);
function adhCompte(d, l, cols, membres) {
  const mc = d.entetes.findIndex((e) => /mail/i.test(adhT(e)));
  const mail = mc >= 0 ? adhT(l.v[mc]).toLowerCase() : '';
  if (mail) { const u = membres.find((m) => String(m.email || '').toLowerCase() === mail); if (u) return u; }
  const f = adhMots(cols.map((i) => l.v[i]).join(' '));
  if (f.length < 2) return null;
  return membres.find((m) => { const u = adhMots(m.nom); return u.length >= 2 && (f.every((x) => u.includes(x)) || u.every((x) => f.includes(x))); }) || null;
}
function adhCarteLigne(d, l, cols, attente, compte) {
  const cc = d.colCotis, op = attente[l.row];
  const sup = op && op.kind === 'delete';
  const paye = op && op.kind === 'cotis' ? !!op.payee : cc >= 0 && adhPaye(l.v[cc]);
  const autres = d.entetes.map((e, i) => [e, adhT(l.v[i]), i]).filter(([e, v, i]) => v && !cols.includes(i) && i !== cc).slice(0, 3);
  return `<div class="adh-ligne${paye ? ' ok' : ''}${sup ? ' sup' : ''}" data-nom="${esc(adhNom(l, cols).toLowerCase() + ' ' + l.v.join(' ').toLowerCase())}">
    <button class="adh-qui" data-adh-voir="${l.row}"><span class="avatar">${initiales(adhNom(l, cols))}</span><span class="grow"><b>${esc(adhNom(l, cols))}</b><span class="muted">${esc(autres.map(([, v]) => v).join(' · '))}</span>${compte === undefined ? '' : compte ? '<span class="adh-app oui">📱 Dans l’appli</span>' : '<span class="adh-app">📵 Pas encore dans l’appli</span>'}</span></button>
    ${sup ? '<span class="adh-etat attente">⏳ Suppression…</span>' : `<button class="adh-cotis${paye ? ' on' : ''}" data-adh-cotis="${l.row}" aria-pressed="${paye}">${paye ? '✅ Payée' : '⏳ À payer'}${op && op.kind === 'cotis' ? ' <small>⏳</small>' : ''}</button>`}
  </div>`;
}
async function screenAdherents() {
  if (!gereAdh()) { location.hash = '#bureau'; return; }
  abonnerAdh();
  const conf = adh.conf, d = adh.data;
  const fil = '<nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › Liste des membres</nav>';
  if (!conf || !d) { layout('Liste des membres', `${fil}<div class="vide">⏳ Chargement…</div>`, { back: true }); return; }
  const lien = conf.lien || '';
  const lu = d.at ? new Date(d.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const tete = pageHead('Bureau des Bergers', '📋', 'Liste des membres', 'La liste du fichier Google Sheets. Ce que vous faites ici s’écrit dans le fichier en moins de 5 minutes.',
    `<div class="row wrap">${lu ? `<span class="synchro">🔄 Lu le ${esc(lu)} · toutes les 5 min</span>` : ''}${lien ? `<a class="btn secondaire petit" href="${safeUrl(lien)}" target="_blank" rel="noopener noreferrer">Ouvrir le fichier ↗</a><button class="btn secondaire petit" data-action="adh-reglage">⚙️ Lien</button>` : ''}</div>`);
  const erreursOps = adh.ops.filter((o) => o.status === 'erreur' && o.by === state.user.uid && Date.now() - toDate(o.faitLe || o.at) < 86400e3);
  if (!lien || !d.entetes) {
    layout('Liste des membres', `${fil}${tete}${d.error && lien ? `<div class="alerte">⚠️ ${esc(d.error)}</div>` : ''}${lien && !d.error ? '<div class="vide">⏳ Le fichier est en cours de lecture (moins de 5 minutes)…</div>' : ''}${adhReglage(conf)}`, { back: true });
    brancherAdh(d);
    return;
  }
  if (!adh.membres) adh.membres = await loadMembres().catch(() => []);
  const cols = adhNomCols(d.entetes), cc = d.colCotis;
  const compteDe = {};
  d.lignes.forEach((l) => { compteDe[l.row] = adhCompte(d, l, cols, adh.membres); });
  const attente = {};
  adh.ops.filter((o) => o.status === 'pending' && o.row).sort((a, b) => String(a.at).localeCompare(String(b.at))).forEach((o) => { attente[o.row] = o; });
  const ajouts = adh.ops.filter((o) => o.status === 'pending' && o.kind === 'add');
  const payeL = (l) => (attente[l.row] && attente[l.row].kind === 'cotis' ? !!attente[l.row].payee : cc >= 0 && adhPaye(l.v[cc]));
  const tri = (l) => [...cols].reverse().map((i) => adhT(l.v[i])).join(' ');
  const lignes = [...d.lignes].sort((a, b) => tri(a).localeCompare(tri(b), 'fr'));
  const nb = lignes.filter(payeL).length, tot = lignes.length, pct = tot ? Math.round((nb / tot) * 100) : 0;
  const nApp = lignes.filter((l) => compteDe[l.row]).length;
  const filtres = [['tous', `👥 Tous (${tot})`, () => true], ['apayer', `⏳ À payer (${tot - nb})`, (l) => !payeL(l)], ['payees', `✅ Payées (${nb})`, payeL], ['sansapp', `📵 Pas dans l’appli (${tot - nApp})`, (l) => !compteDe[l.row]]];
  const f = filtres.find((x) => x[0] === adh.filtre) || filtres[0];
  // Menus déroulants (demande de Rémi) : par catégorie du fichier s'il y en a une, sinon par lettre du nom.
  const gc = (() => {
    const cand = d.entetes.map((e, i) => i).filter((i) => i !== cc && !cols.includes(i));
    const parNom = cand.find((i) => /cat[ée]gor|section|groupe|discipline|activit|type/i.test(adhT(d.entetes[i])));
    if (parNom != null) return parNom;
    return cand.find((i) => { const v = new Set(d.lignes.map((l) => adhT(l.v[i])).filter(Boolean)); return d.options[i] && v.size >= 2 && v.size <= 10; }) ?? -1;
  })();
  const cleG = (l) => (gc >= 0 ? adhT(l.v[gc]) || 'Sans ' + adhT(d.entetes[gc]).toLowerCase() : (adhMots(tri(l))[0] || '#')[0].toUpperCase());
  const visibles = lignes.filter(f[2]), groupes = {};
  visibles.forEach((l) => { (groupes[cleG(l)] = groupes[cleG(l)] || []).push(l); });
  const nomsG = Object.keys(groupes).sort((a, b) => a.localeCompare(b, 'fr'));
  const blocG = nomsG.map((g) => { const ls = groupes[g], p = ls.filter(payeL).length;
    return `<details class="adh-groupe"${nomsG.length === 1 ? ' open' : ''}><summary><b>${esc(g)}</b><span class="adh-g-n">${ls.length}</span><span class="muted">✅ ${p} payée${p > 1 ? 's' : ''} · 📱 ${ls.filter((l) => compteDe[l.row]).length} dans l’appli</span></summary>
      <div class="adh-liste">${ls.map((l) => adhCarteLigne(d, l, cols, attente, compteDe[l.row])).join('')}</div></details>`; }).join('');
  layout('Liste des membres', `${fil}${tete}
    ${d.error ? `<div class="alerte">⚠️ ${esc(d.error)}</div>` : ''}
    ${erreursOps.map((o) => `<div class="alerte">⚠️ ${o.kind === 'add' ? 'Ajout' : o.kind === 'delete' ? 'Suppression' : 'Cotisation'}${o.nom ? ' de ' + esc(o.nom) : ''} pas faite : ${esc(o.error || '')}</div>`).join('')}
    <section class="cotis-tete${tot && nb === tot ? ' complet' : ''}"><span class="cotis-anneau grand" style="--p:${pct}"><b>${pct}%</b></span>
      <div class="grow"><strong>${tot} membre${tot > 1 ? 's' : ''} dans le fichier · ${nb} cotisation${nb > 1 ? 's' : ''} payée${nb > 1 ? 's' : ''}</strong>
      <span>📱 ${nApp} sur ${tot} ont un compte dans l’appli · onglet « ${esc(d.onglet || '')} »</span>
      <span>${cc >= 0 ? `Colonne « ${esc(d.entetes[cc])} »` : `Pas encore de colonne cotisation : « Cotisation ${esc(d.saison || '')} » sera créée au premier coche.`}</span></div></section>
    <div class="row wrap"><button class="btn" data-action="adh-ajout">➕ Ajouter un membre</button></div>
    <div class="chips">${filtres.map(([k, l]) => `<button class="leg ${f[0] === k ? 'on' : ''}" data-adh-f="${k}">${l}</button>`).join('')}</div>
    <label class="field recherche"><input id="adh-cherche" placeholder="🔎 Chercher un membre…" aria-label="Chercher un membre" value="${esc(adh.q)}"></label>
    ${ajouts.length ? `<div class="adh-liste">${ajouts.map((o) => `<div class="adh-ligne attente"><span class="avatar">➕</span><span class="grow"><b>${esc(o.nom || 'Nouveau membre')}</b><span class="muted">⏳ Ajout dans le fichier (moins de 5 min)</span></span></div>`).join('')}</div>` : ''}
    <div id="adh-liste">${blocG || '<div class="vide">Personne ici.</div>'}</div>
    <p class="muted">Un nouvel onglet « Membres ${esc(d.saison || 'AAAA-AAAA')} » est créé dans le fichier à chaque rentrée (1er septembre), avec les mêmes colonnes.</p>
  `, { back: true });
  brancherAdh(d, { cols, attente, payeL });
  if (location.hash === '#adherents/ajouter') { history.replaceState(null, '', '#adherents'); const b = document.querySelector('[data-action="adh-ajout"]'); if (b) b.click(); }
}
function adhChamp(d, i, valeurs) {
  const e = d.entetes[i] || `Colonne ${i + 1}`, id = 'adh-c' + i;
  if (i === d.colCotis) return `<label class="adh-case"><input type="checkbox" name="payee"> 💶 ${esc(e)} : payée</label>`;
  if (d.cases.includes(i)) return `<label class="adh-case"><input type="checkbox" name="c${i}"> ${esc(e)}</label>`;
  const opts = d.options[i];
  if (opts && opts.length) return `<label class="field"><span>${esc(e)}</span><select name="c${i}"><option value="">—</option>${opts.map((o) => `<option>${esc(o)}</option>`).join('')}</select></label>`;
  const date = /naiss|^date|date d/i.test(e);
  // Sans liste déroulante dans le fichier : on propose les valeurs déjà utilisées quand elles se répètent.
  const vus = [...new Set(valeurs.map(adhT).filter(Boolean))];
  const dl = !date && vus.length && vus.length <= 15 && valeurs.filter(Boolean).length > vus.length;
  const type = date ? 'date' : /mail/i.test(e) ? 'email' : /t[ée]l|portable|mobile/i.test(e) ? 'tel' : 'text';
  return `<label class="field"><span>${esc(e)}</span><input name="c${i}" type="${type}"${dl ? ` list="${id}"` : ''} maxlength="300">${dl ? `<datalist id="${id}">${vus.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>` : ''}</label>`;
}
function brancherAdh(d, x = {}) {
  document.querySelectorAll('[data-action="adh-copier"]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard && navigator.clipboard.writeText(COMPTE_SERVICE).then(() => toast('📋 Adresse copiée')).catch(() => {}); }));
  const fl = document.getElementById('adh-lien');
  if (fl) fl.addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
    const lien = adhT(new FormData(fl).get('lien'));
    if (!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]{20,}/.test(lien)) { toast('Collez le lien d’un fichier Google Sheets (docs.google.com/spreadsheets/d/…)'); return; }
    await setDoc(doc(db, 'adherents', 'conf'), { lien, par: (state.profil && state.profil.nom) || '', le: serverTimestamp() });
    fermerFenetre(); toast('🔗 Lien enregistré : la liste arrive dans les 5 minutes');
  }); });
  document.querySelectorAll('[data-action="adh-reglage"]').forEach((b) => b.addEventListener('click', () => { fenetre('Fichier des membres', adhReglage(adh.conf)); brancherAdh(d); }));
  if (!d || !d.entetes || !x.cols) return;
  const { cols, attente, payeL } = x, cc = d.colCotis;
  const parRow = Object.fromEntries(d.lignes.map((l) => [l.row, l]));
  const demander = (o) => addDoc(collection(db, 'adherentsOps'), { ...o, by: state.user.uid, byName: (state.profil && state.profil.nom) || '', at: new Date().toISOString(), status: 'pending' });
  document.querySelectorAll('[data-adh-f]').forEach((b) => b.addEventListener('click', () => { adh.filtre = b.dataset.adhF; render(); }));
  const ch = document.getElementById('adh-cherche');
  const filtrer = () => { const q = ch.value.trim().toLowerCase(); adh.q = ch.value; document.querySelectorAll('#adh-liste .adh-ligne').forEach((l) => { l.hidden = q && !l.dataset.nom.includes(q); });
    document.querySelectorAll('#adh-liste .adh-groupe').forEach((g) => { const n = [...g.querySelectorAll('.adh-ligne')].filter((l) => !l.hidden).length; g.hidden = q && !n; if (q) g.open = !!n; }); };
  ch.addEventListener('input', filtrer); if (adh.q) filtrer();
  document.querySelectorAll('[data-adh-cotis]').forEach((b) => b.addEventListener('click', () => safe(async () => {
    const l = parRow[b.dataset.adhCotis], ok = !payeL(l);
    if (ok) confettis(b);
    await demander({ kind: 'cotis', row: l.row, expect: adhCle(l.v, cc), payee: ok, nom: adhNom(l, cols).slice(0, 80) });
    toast(ok ? `✅ Cotisation de ${adhNom(l, cols)} cochée` : `↺ ${adhNom(l, cols)} remis à payer`);
  })));
  document.querySelectorAll('[data-adh-voir]').forEach((b) => b.addEventListener('click', () => {
    const l = parRow[b.dataset.adhVoir], enCours = attente[l.row] && attente[l.row].kind === 'delete';
    fenetre(adhNom(l, cols), `<div class="kv">${d.entetes.map((e, i) => (adhT(l.v[i]) ? `<span>${esc(e || 'Colonne ' + (i + 1))}</span><span>${esc(l.v[i])}</span>` : '')).join('')}</div>
      <p class="muted">Ligne ${l.row} du fichier. Pour modifier une case, ouvrez le fichier.</p>
      <div class="row wrap">${enCours ? '<span class="muted">⏳ Suppression en cours…</span>' : `<button class="btn danger" id="adh-suppr">🗑️ Supprimer du fichier</button>`}</div>`);
    const s = document.getElementById('adh-suppr');
    if (s) s.addEventListener('click', () => safe(async () => {
      if (!confirm(`Supprimer ${adhNom(l, cols)} de la liste ET du fichier ?`)) return;
      await demander({ kind: 'delete', row: l.row, expect: adhCle(l.v, cc), nom: adhNom(l, cols).slice(0, 80) });
      fermerFenetre(); toast('🗑️ Suppression demandée : faite dans le fichier en moins de 5 minutes');
    }));
  }));
  document.querySelectorAll('[data-action="adh-ajout"]').forEach((b) => b.addEventListener('click', () => {
    const n = Math.max(d.entetes.length, 1);
    const champs = Array.from({ length: n }, (_, i) => i).filter((i) => adhT(d.entetes[i]) || i === cc);
    fenetre('➕ Ajouter un membre', `<form id="adh-form" class="vue-col" style="gap:10px">${champs.map((i) => adhChamp(d, i, d.lignes.map((l) => l.v[i]))).join('')}
      <button class="btn">➕ Ajouter au fichier</button><p class="muted">La ligne est ajoutée à la fin du fichier en moins de 5 minutes.</p></form>`);
    const fm = document.getElementById('adh-form');
    fm.addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
      const fd = new FormData(fm), vals = [];
      for (let i = 0; i < n; i++) {
        if (i === cc) { vals.push(''); continue; }
        if (d.cases.includes(i)) { vals.push(fd.get('c' + i) ? 'TRUE' : 'FALSE'); continue; }
        let v = adhT(fd.get('c' + i));
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const [a, m, j] = v.split('-'); v = `${j}/${m}/${a}`; }
        vals.push(v);
      }
      if (!vals.some((v) => v && v !== 'FALSE')) { toast('Remplissez au moins une case'); return; }
      const nom = cols.map((i) => vals[i]).filter(Boolean).join(' ') || vals.find(Boolean);
      const o = { kind: 'add', vals, nom: String(nom).slice(0, 80) };
      if (cc >= 0) o.payee = !!fd.get('payee');
      await demander(o);
      fermerFenetre(); toast(`➕ ${nom} sera ajouté au fichier en moins de 5 minutes`);
      if (o.payee) confettis(document.querySelector('[data-action="adh-ajout"]'));
    }); });
  }));
}

// ---------- Commandes de vêtements (demande de Rémi) ----------
// Chaque membre commande (vêtement, taille, quantité, prénom et nom à mettre dessus) ; le bureau suit les commandes.
// Tout s'écrit dans le fichier Google Sheets des commandes (lien collé dans l'appli) par la synchro des 5 minutes, et s'y modifie aussi.
const vet = { conf: null, data: null, ops: [], unsub: [], cle: '', q: '' };
const VET_PLUS_ANNULER = 'Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.';
const VET_STATUT_EMOJI = (s, i) => (/livr|remis|termin/i.test(s) ? '✅' : /re[çc]u|arriv/i.test(s) ? '📦' : /command|pass/i.test(s) ? '🛒' : /annul|retir/i.test(s) ? '❌' : i === 0 ? '📝' : '🔸');
function abonnerVet() {
  if (vet.unsub.length) return;
  const maj = () => {
    const cle = [!!vet.conf, !!vet.data, vet.data && vet.data.empreinte, vet.data && vet.data.error, vet.conf && vet.conf.lien, vet.ops.map((x) => x.id + x.status).join(',')].join('|');
    if (cle === vet.cle) return; vet.cle = cle;
    if (/^#vetements\/suivi/.test(location.hash) && !document.querySelector('.fenetre-fond')) render();
  };
  vet.unsub.push(onSnapshot(doc(db, 'vetements', 'conf'), (d) => { vet.conf = d.exists() ? d.data() : {}; maj(); }, () => { vet.conf = {}; maj(); }));
  vet.unsub.push(onSnapshot(doc(db, 'vetements', 'fichier'), (d) => { vet.data = d.exists() ? adhParse(d.data()) : { vide: true }; maj(); }, () => { vet.data = { vide: true }; maj(); }));
  vet.unsub.push(onSnapshot(query(collection(db, 'vetementsOps'), orderBy('at', 'desc'), limit(300)), (s) => { vet.ops = s.docs.map((d) => ({ id: d.id, ...d.data() })); maj(); }, () => {}));
}
window.addEventListener('hashchange', () => { if (!/^#vetements\/suivi/.test(location.hash) && vet.unsub.length) { vet.unsub.forEach((u) => u()); vet.unsub = []; vet.cle = ''; vet.data = null; vet.conf = null; } });
const demandeVet = (o) => addDoc(collection(db, 'vetementsOps'), { ...o, by: state.user.uid, byName: String((state.profil && state.profil.nom) || '').slice(0, 80), at: new Date().toISOString(), status: 'pending' });

async function screenVetements(param) {
  if (param === 'suivi') return screenVetSuivi();
  const [cs, ms, rs] = await Promise.all([getDoc(doc(db, 'vetements', 'catalogue')).catch(() => null), getDocs(query(collection(db, 'vetementsOps'), where('by', '==', state.user.uid))).catch(() => null), getDoc(doc(db, 'vetements', 'rib')).catch(() => null)]);
  const rib = rs && rs.exists() ? rs.data() : null;
  const [prenomR, ...resteR] = String((state.profil && state.profil.nom) || '').split(' ');
  const refVir = ('Vetements ' + [prenomR, ...resteR].join(' ')).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w ]/g, '').slice(0, 35);
  const ligneRib = (lib, v, k) => v ? `<div class="rib-ligne"><span class="muted">${lib}</span><code>${esc(v)}</code><button type="button" class="btn petit secondaire" data-copier="${esc(v)}" aria-label="Copier ${lib}">📋</button></div>` : '';
  // Payer par virement (demande de Rémi) : RIB de l'association, avec une référence pour que la trésorière retrouve le paiement.
  const blocRib = rib && rib.iban ? `<section class="card rib-carte"><h3 class="card-titre">🏦 Payer par virement</h3>
      <p class="muted">Faites le virement depuis votre banque avec ces coordonnées. La trésorière cochera « Payé » à réception.</p>
      ${ligneRib('Titulaire', rib.titulaire)}${ligneRib('IBAN', rib.iban)}${ligneRib('BIC', rib.bic)}${ligneRib('Banque', rib.banque)}${ligneRib('Référence à indiquer', refVir)}
    </section>` : '';
  const cat = cs && cs.exists() ? cs.data() : null;
  const prix = (cat && cat.prix) || {};
  const pu = (a) => (prix[a] != null ? Number(prix[a]) : null);
  const eur = (n) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') + ' €';
  const tous = ms ? ms.docs.map((d) => ({ id: d.id, ...d.data() })) : [];
  // Annulations demandées par le membre (demande de Rémi : un membre peut supprimer sa commande tant que le bureau ne l'a pas passée).
  const annul = {}; tous.filter((o) => o.kind === 'annuler').sort((a, b) => String(a.at).localeCompare(String(b.at))).forEach((o) => { annul[o.ref] = o; });
  const mes = tous.filter((o) => o.kind === 'commande').sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const [prenom0, ...reste] = String((state.profil && state.profil.nom) || '').split(' ');
  const statuts = (cat && cat.statuts) || [];
  const etat = (o) => (o.annulee ? ['🗑️', 'Annulée', 'annulee'] : annul[o.id] && annul[o.id].status === 'pending' ? ['⏳', 'Annulation en cours (moins de 5 min)', 'attente'] : o.status === 'pending' ? ['⏳', 'Envoi au bureau (moins de 5 min)', 'attente'] : o.status === 'erreur' ? ['⚠️', 'Pas enregistrée : ' + (o.error || ''), 'erreur'] : [VET_STATUT_EMOJI(o.suivi || '', statuts.indexOf(o.suivi)), o.suivi || statuts[0] || 'Demandée', /livr|remis/i.test(o.suivi || '') ? 'ok' : o.suivi === 'retirée' ? 'erreur' : '']);
  const peutAnnuler = (o) => !o.annulee && !(annul[o.id] && annul[o.id].status === 'pending') && ['pending', 'ok'].includes(o.status) && (!o.suivi || o.suivi === (statuts[0] || 'Demandée'));
  const articles = (cat && cat.articles) || [];
  const nomA = (a) => (cat && cat.noms && cat.noms[a]) || a;
  // Panier (demande de Rémi) : plusieurs vêtements à la fois, chacun choisi dans un menu, avec le total à payer d'après les prix du fichier.
  const ligneP = (i) => `<div class="vet-ligne" data-i="${i}">
      <label class="field vet-art"><span>Vêtement</span>${articles.length ? `<select name="article" required><option value="">— Choisir —</option>${articles.map((a) => `<option value="${esc(a)}">${esc(nomA(a))}${pu(a) != null ? ' · ' + eur(pu(a)) : ''}</option>`).join('')}</select>` : '<input name="article" required maxlength="100" placeholder="ex. Sweat, T-shirt…">'}</label>
      <label class="field"><span>Taille</span><select name="taille" required><option value="">—</option>${((cat && cat.tailles) || []).map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
      <label class="field"><span>Quantité</span><span class="vet-qte"><button type="button" class="btn petit secondaire" data-vq="-1" aria-label="Moins">−</button><input name="qte" type="number" min="1" max="99" value="1" inputmode="numeric"><button type="button" class="btn petit secondaire" data-vq="1" aria-label="Plus">+</button></span></label>
      <span class="vet-st"></span>${i ? '<button type="button" class="lien vet-retirer" aria-label="Retirer">✕</button>' : ''}</div>`;
  layout('Vêtements', `
    ${pageHead('Les Bergers', '👕', 'Je commande un vêtement des Bergers', 'Choisissez un ou plusieurs vêtements, la taille et la quantité, puis le prénom et nom à mettre dessus. Le bureau reçoit la commande et vous suivez où elle en est ici.')}
    ${cat && cat.pret ? `<form id="vet-form" class="card vet-form">
      <h3 class="card-titre">🛒 Mon panier</h3>
      <div id="vet-lignes">${ligneP(0)}</div>
      <button type="button" class="btn secondaire petit" id="vet-plus">➕ Ajouter un autre vêtement</button>
      <p class="vet-sous">✍️ Le prénom que vous voulez sur le vêtement</p>
      <label class="field"><span>Prénom à imprimer (facultatif)</span><input name="flocage" maxlength="40" placeholder="ex. Lili, Jojo…" autocomplete="off"></label>
      <div class="vet-total" id="vet-total"></div>
      <button class="btn" id="vet-envoyer">🛒 Commander</button>
    </form>` : '<div class="vide">👕 Les commandes de vêtements ouvrent bientôt.</div>'}
    ${blocRib}
    <section class="bloc"><h3 class="bloc-titre">📦 Mes commandes</h3>
      ${mes.length ? `<div class="vet-liste">${mes.map((o) => { const [e, l, k] = etat(o); const nomV = o.flocage != null ? o.flocage : [o.prenom, o.nom].filter(Boolean).join(' '), p = pu(o.article);
        return `<div class="vet-carte ${k}"><span class="vet-ico">${e}</span><span class="grow"><b>${esc(nomA(o.article))} · ${esc(o.taille || '')} × ${Number(o.qte) || 1}${p != null ? ' · ' + eur(p * (Number(o.qte) || 1)) : ''}</b><span class="muted">${nomV ? '✍️ ' + esc(nomV) + ' · ' : ''}${esc(fmtDate(new Date(o.at)))}</span></span><span class="vet-actions"><span class="vet-statut">${esc(l)}</span>${peutAnnuler(o) ? `<button type="button" class="btn petit secondaire" data-vet-annuler="${esc(o.id)}" aria-label="Supprimer ma commande">🗑️ Supprimer</button>` : ''}</span>${!peutAnnuler(o) && !o.annulee && o.status === 'ok' && o.suivi !== 'retirée' ? `<span class="vet-info">🔒 ${esc(VET_PLUS_ANNULER)}</span>` : ''}${annul[o.id] && annul[o.id].status === 'erreur' && !o.annulee ? `<span class="vet-err">⚠️ ${esc(annul[o.id].error || 'Suppression impossible')}</span>` : ''}</div>`; }).join('')}</div>` : '<p class="muted">Aucune commande pour l’instant.</p>'}
    </section>`);
  document.querySelectorAll('[data-copier]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copier).then(() => toast('📋 Copié')).catch(() => {}); }));
  document.querySelectorAll('[data-vet-annuler]').forEach((b) => b.addEventListener('click', () => safe(async () => {
    const o = mes.find((x) => x.id === b.dataset.vetAnnuler);
    if (!o || !confirm(`Supprimer votre commande « ${nomA(o.article)} » ? Elle sera aussi retirée du fichier du bureau.`)) return;
    b.disabled = true;
    await demandeVet({ kind: 'annuler', ref: o.id });
    toast('🗑️ Commande supprimée : retirée du fichier en moins de 5 minutes');
    render();
  })));
  const f = document.getElementById('vet-form');
  if (!f) return;
  const zone = document.getElementById('vet-lignes');
  let n = 1;
  const total = () => {
    let somme = 0, nb = 0, inconnu = false;
    zone.querySelectorAll('.vet-ligne').forEach((l) => {
      const a = l.querySelector('[name=article]').value, q = Math.max(1, Math.min(99, parseInt(l.querySelector('[name=qte]').value, 10) || 1)), p = pu(a);
      l.querySelector('.vet-st').textContent = a && p != null ? eur(p * q) : '';
      if (!a) return; nb += q; if (p == null) inconnu = true; else somme += p * q;
    });
    document.getElementById('vet-total').innerHTML = nb ? `<span>${nb} vêtement${nb > 1 ? 's' : ''}</span><b>${Object.keys(prix).length ? '💶 À payer : ' + eur(somme) + (inconnu ? ' + prix à confirmer' : '') : ''}</b>` : '<span class="muted">💶 Le prix à payer s’affiche ici dès que vous choisissez un vêtement.</span>';
  };
  const brancher = (l) => {
    l.querySelectorAll('select, input').forEach((x) => x.addEventListener('input', total));
    l.querySelectorAll('[data-vq]').forEach((b) => b.addEventListener('click', () => { const i = l.querySelector('[name=qte]'); i.value = Math.max(1, Math.min(99, (Number(i.value) || 1) + Number(b.dataset.vq))); total(); }));
    const r = l.querySelector('.vet-retirer'); if (r) r.addEventListener('click', () => { l.remove(); total(); });
  };
  zone.querySelectorAll('.vet-ligne').forEach(brancher);
  document.getElementById('vet-plus').addEventListener('click', () => { zone.insertAdjacentHTML('beforeend', ligneP(n++)); brancher(zone.lastElementChild); });
  total();
  f.addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
    // Prénom et nom du compte (pour retrouver la ligne du membre dans le fichier) ; le prénom à imprimer est libre.
    const prenom = adhT(prenom0 || '').slice(0, 60), nom = adhT(reste.join(' ')).slice(0, 60), flocage = adhT(f.querySelector('[name=flocage]').value).slice(0, 40);
    const lignes = [...zone.querySelectorAll('.vet-ligne')].map((l) => ({ article: adhT(l.querySelector('[name=article]').value).slice(0, 100), taille: adhT(l.querySelector('[name=taille]').value).slice(0, 40), qte: Math.max(1, Math.min(99, parseInt(l.querySelector('[name=qte]').value, 10) || 1)) })).filter((x) => x.article);
    if (!lignes.length) { toast('Choisissez au moins un vêtement'); return; }
    for (const x of lignes) await demandeVet({ kind: 'commande', ...x, prenom, nom, flocage });
    confettis(document.getElementById('vet-envoyer'));
    toast(`🛒 Commande envoyée : ${lignes.length} ligne${lignes.length > 1 ? 's' : ''}`);
    render();
  }); });
}

async function screenVetSuivi() {
  if (!isBureau()) { location.hash = '#vetements'; return; }
  abonnerVet();
  const conf = vet.conf, d = vet.data, peut = gereAdh();
  const fil = '<nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › <a href="#bureau/p-tresorerie">💶 Trésorerie</a> › Commandes de vêtements</nav>';
  if (!conf || !d) { layout('Commandes de vêtements', `${fil}<div class="vide">⏳ Chargement…</div>`, { back: true }); return; }
  const lien = conf.lien || '';
  const lu = d.at ? new Date(d.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const tete = pageHead('Bureau des Bergers', '📦', 'Commandes de vêtements', 'Les commandes passées par les membres, comme dans le fichier Google Sheets. Changer un statut ici le change dans le fichier en moins de 5 minutes, et inversement.',
    `<div class="row wrap">${lu ? `<span class="synchro">🔄 Lu le ${esc(lu)} · toutes les 5 min</span>` : ''}${lien ? `<a class="btn secondaire petit" href="${safeUrl(lien)}" target="_blank" rel="noopener noreferrer">Ouvrir le fichier ↗</a>` : ''}${peut ? '<button class="btn secondaire petit" id="vet-reglage">⚙️ Lien</button><button class="btn secondaire petit" id="vet-rib">🏦 RIB</button>' : ''}<a class="btn secondaire petit" href="#vetements">👕 Commander</a></div>`);
  const reglage = () => `<section class="bloc"><h3 class="bloc-titre">🔗 Relier le fichier des commandes</h3>
    <ol class="adh-etapes"><li>S’il est en Excel (.xlsx) : <b>Fichier › Enregistrer au format Google Sheets</b>, et gardez le nouveau fichier.</li>
    <li>Bouton <b>Partager</b>, ajoutez en <b>Éditeur</b> :<br><code class="adh-sa">${COMPTE_SERVICE}</code> <button type="button" class="btn petit secondaire" id="vet-copier">📋 Copier</button></li>
    <li>Collez ici le lien du fichier (avec le bon onglet ouvert) :</li></ol>
    <form id="vet-lien" class="row wrap"><label class="field grow"><input name="lien" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(lien)}"></label><button class="btn">Enregistrer</button></form>
    <p class="muted">Les colonnes qui manquent (Vêtement, Taille, Quantité, Nom sur le vêtement, Statut, Date, Commandé par, Réf appli) sont ajoutées au bout du fichier.</p></section>`;
  const brancherLien = () => {
    const c = document.getElementById('vet-copier'); if (c) c.addEventListener('click', () => { navigator.clipboard && navigator.clipboard.writeText(COMPTE_SERVICE).then(() => toast('📋 Adresse copiée')).catch(() => {}); });
    const fl = document.getElementById('vet-lien');
    if (fl) fl.addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
      const l = adhT(new FormData(fl).get('lien'));
      if (!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]{20,}/.test(l)) { toast('Collez le lien d’un fichier Google Sheets (docs.google.com/spreadsheets/d/…)'); return; }
      await setDoc(doc(db, 'vetements', 'conf'), { lien: l, par: (state.profil && state.profil.nom) || '', le: serverTimestamp() });
      fermerFenetre(); toast('🔗 Lien enregistré : les commandes arrivent dans les 5 minutes');
    }); });
    const rg = document.getElementById('vet-reglage'); if (rg) rg.addEventListener('click', () => { fenetre('Fichier des commandes', reglage()); brancherLien(); });
    const rb = document.getElementById('vet-rib');
    if (rb && !rb.dataset.ok) { rb.dataset.ok = '1'; rb.addEventListener('click', () => safe(async () => {
      const x = await getDoc(doc(db, 'vetements', 'rib')).catch(() => null), r = x && x.exists() ? x.data() : {};
      fenetre('🏦 RIB pour les virements', `<form id="vet-rib-f" class="vue-col"><p class="muted">Affiché aux membres sur la page « Je commande un vêtement », pour payer par virement. Recopiez-le depuis le RIB de l’association.</p>
        <label class="field">Titulaire du compte<input name="titulaire" maxlength="100" value="${esc(r.titulaire || '')}"></label>
        <label class="field">IBAN<input name="iban" maxlength="50" required value="${esc(r.iban || '')}" autocomplete="off" spellcheck="false"></label>
        <label class="field">BIC<input name="bic" maxlength="20" value="${esc(r.bic || '')}" autocomplete="off" spellcheck="false"></label>
        <label class="field">Banque<input name="banque" maxlength="100" value="${esc(r.banque || '')}"></label>
        <button class="btn">Enregistrer</button></form>`);
      document.getElementById('vet-rib-f').addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
        const f = new FormData(ev.target), g = (k, n) => adhT(f.get(k)).slice(0, n);
        const iban = g('iban', 50).toUpperCase().replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
        if (!/^[A-Z]{2}\d{2}[A-Z0-9 ]{10,}$/.test(iban)) { toast('IBAN incomplet : il commence par FR76…'); return; }
        await setDoc(doc(db, 'vetements', 'rib'), { titulaire: g('titulaire', 100), iban, bic: g('bic', 20).toUpperCase(), banque: g('banque', 100), par: (state.profil && state.profil.nom) || '', le: serverTimestamp() });
        fermerFenetre(); toast('🏦 RIB enregistré : les membres le voient sur leur page de commande');
      }); });
    })); }
  };
  if (!lien || !d.entetes) {
    layout('Commandes de vêtements', `${fil}${tete}${d.error && lien ? `<div class="alerte">⚠️ ${esc(d.error)}</div>` : ''}${lien && !d.error ? '<div class="vide">⏳ Le fichier est en cours de lecture (moins de 5 minutes)…</div>' : ''}${peut ? reglage() : '<p class="muted">La présidence, le secrétariat ou la trésorerie relie le fichier des commandes.</p>'}`, { back: true });
    brancherLien(); return;
  }
  const c = d.cols || {}, cat = d.catalogue || {}, statuts = cat.statuts || ['Demandée'];
  const val = (l, k) => (c[k] >= 0 ? adhT(l.v[c[k]]) : '');
  // Format « grille » (fichier de Rémi) : une ligne par membre, une colonne par vêtement avec le prix dans le titre.
  const grille = cat.mode === 'grille';
  const ent = d.entetes || [];
  const artsG = grille ? ent.map((e, i) => { const m = adhT(e).match(/(\d+(?:[.,]\d+)?)\s*€/); return m ? { i, nom: (cat.noms || {})[adhT(e)] || adhT(e), prix: Number(m[1].replace(',', '.')) } : null; }).filter(Boolean) : [];
  const colT = (() => { const l = ent.map((e, i) => [adhT(e), i]).filter(([e]) => /taille/i.test(e) && !/€/.test(e)); return l.length ? l.sort((a, b) => Number((b[0].match(/\d{4}/) || [0])[0]) - Number((a[0].match(/\d{4}/) || [0])[0]))[0][1] : -1; })();
  const estN = (x) => /^\d+([.,]\d+)?$/.test(x);
  // Vêtements d'une ligne de la grille : [{nom, taille, n, prix}]
  const itemsG = (l) => artsG.map((a) => { const x = adhT(l.v[a.i]); if (!x) return null; const n = estN(x) ? Number(x.replace(',', '.')) : 1; return { nom: a.nom, taille: estN(x) ? (colT >= 0 ? adhT(l.v[colT]) : '') : x, n, prix: a.prix * n }; }).filter(Boolean);
  // Payé / pas payé (demande de Rémi) : la trésorerie le note avant de commander chez le fournisseur.
  const estPaye = (x) => /^(oui|o|x|true|vrai|yes|ok|pay[ée]|r[ée]gl[ée]|✓|✔|✅)/i.test(adhT(x));
  const attente = {};
  vet.ops.filter((o) => o.status === 'pending' && o.row).sort((a, b) => String(a.at).localeCompare(String(b.at))).forEach((o) => { attente[o.row] = o; });
  const nouvelles = vet.ops.filter((o) => o.status === 'pending' && o.kind === 'commande');
  // Ligne telle qu'elle sera après les modifications en attente (pour que plusieurs changements de suite passent tous).
  const enAttente = (row) => vet.ops.filter((o) => o.status === 'pending' && o.kind === 'set' && o.row === row).sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const vApres = (l) => { const v = [...l.v]; enAttente(l.row).forEach((o) => Object.entries(o.cells || {}).forEach(([i, x]) => { while (v.length <= i) v.push(''); v[i] = x; })); return v; };
  const cleL = (l) => vApres(l).map(adhT).join('|').replace(/\|+$/, '');
  const statutDe = (l) => (c.statut >= 0 ? adhT(vApres(l)[c.statut]) : '') || statuts[0];
  const payeDe = (l) => c.paye >= 0 && estPaye(vApres(l)[c.paye]);
  const qui = (l) => (grille ? '' : val(l, 'membre')) || [val(l, 'prenom'), val(l, 'nom')].filter(Boolean).join(' ') || '—';
  // Qui a passé la commande dans l'appli (grille : la ligne du membre peut recevoir les commandes de plusieurs comptes, ex. un parent).
  const parLigne = {}; vet.ops.filter((o) => o.kind === 'commande' && o.status === 'ok' && o.ligne).forEach((o) => { const l = (parLigne[o.ligne] = parLigne[o.ligne] || []); if (o.byName && !l.includes(o.byName)) l.push(o.byName); });
  const surVet = (l) => grille ? (val(l, 'flocage') ? '✍️ « ' + val(l, 'flocage') + ' » · ' : '') + ((parLigne[l.row] || []).length ? '🙋 Commandé par ' + parLigne[l.row].join(', ') : '📄 Rempli dans le fichier') : val(l, 'flocage') || (c.flocage < 0 ? [val(l, 'prenom'), val(l, 'nom')].filter(Boolean).join(' ') : '');
  const qte = (l) => (grille ? itemsG(l).reduce((n, x) => n + x.n, 0) : parseInt(val(l, 'qte'), 10) || 1);
  const eur = (n) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') + ' €';
  const prixL = (l) => { const m = c.prix >= 0 ? String(val(l, 'prix')).replace(/\s/g, '').replace(',', '.').match(/\d+(\.\d+)?/) : null; if (m) return Number(m[0]); if (grille) return itemsG(l).reduce((n, x) => n + x.prix, 0); const p = (cat.prix || {})[val(l, 'article')]; return p != null ? p * qte(l) : null; };
  // En grille, seuls les membres qui ont commandé au moins un vêtement sont des commandes.
  const lignes = [...d.lignes].filter((l) => !grille || itemsG(l).length).sort((a, b) => (grille ? qui(a).localeCompare(qui(b), 'fr') : b.row - a.row));
  const aEncaisser = c.paye >= 0 ? lignes.filter((l) => !payeDe(l)).reduce((n, l) => n + (prixL(l) || 0), 0) : 0;
  const nbPayes = lignes.filter(payeDe).length;
  const totalEur = lignes.reduce((n, l) => n + (prixL(l) || 0), 0);
  const ordre = [...statuts, ...new Set(lignes.map(statutDe).filter((s) => !statuts.includes(s)))];
  const parStatut = {}; lignes.forEach((l) => { (parStatut[statutDe(l)] = parStatut[statutDe(l)] || []).push(l); });
  // À commander chez le fournisseur : total des commandes au premier statut, par vêtement et par taille.
  // À commander chez le fournisseur (demande de Rémi) : seulement les commandes « Demandée » déjà payées, détaillées par vêtement puis par taille.
  const aCmd = parStatut[statuts[0]] || [];
  const nonPayees = c.paye >= 0 ? (parStatut[statuts[0]] || []).filter((l) => !payeDe(l)).length : 0;
  const recap = {}; const ajouterR = (nom, taille, n, p) => { const g = (recap[nom] = recap[nom] || { n: 0, p: 0, tailles: {}, tp: {} }); g.n += n; const tk = taille || 'taille ?'; g.tailles[tk] = (g.tailles[tk] || 0) + n; if (p) { g.p += n; g.tp[tk] = (g.tp[tk] || 0) + n; } };
  aCmd.forEach((l) => { const p = payeDe(l); if (grille) itemsG(l).forEach((x) => ajouterR(x.nom, x.taille, x.n, p)); else ajouterR(val(l, 'article') || '?', val(l, 'taille'), qte(l), p); });
  const ordreT = (t) => { const i = ['xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', '2xl', '3xl', '4xl'].indexOf(String(t).toLowerCase()); const a = parseInt(t, 10); return i >= 0 ? 100 + i : !isNaN(a) ? a : 999; };
  const totalCmd = Object.values(recap).reduce((n, g) => n + g.n, 0);
  const erreurs = vet.ops.filter((o) => o.status === 'erreur' && o.by === state.user.uid && Date.now() - toDate(o.faitLe || o.at) < 86400e3);
  layout('Commandes de vêtements', `${fil}${tete}
    ${d.error ? `<div class="alerte">⚠️ ${esc(d.error)}</div>` : ''}
    ${erreurs.map((o) => `<div class="alerte">⚠️ ${o.kind === 'delete' ? 'Suppression' : 'Modification'} pas faite : ${esc(o.error || '')}</div>`).join('')}
    <div class="vet-tuiles">${ordre.filter((s) => (parStatut[s] || []).length || statuts.includes(s)).map((s, i) => `<a class="vet-tuile" href="#vg-${i}"><b>${(parStatut[s] || []).reduce((n, l) => n + qte(l), 0)}</b><span>${VET_STATUT_EMOJI(s, statuts.indexOf(s))} ${esc(s)}</span></a>`).join('')}</div>
    ${totalEur ? `<div class="vet-total"><span>💶 Montant de toutes les commandes</span><b>${eur(totalEur)}</b></div>` : ''}
    ${c.paye >= 0 && lignes.length ? `<div class="vet-paye-resume"><span class="vet-paye oui">✅ ${nbPayes} payée${nbPayes > 1 ? 's' : ''}</span><span class="vet-paye non">⏳ ${lignes.length - nbPayes} pas payée${lignes.length - nbPayes > 1 ? 's' : ''}${aEncaisser ? ' · ' + eur(aEncaisser) + ' à encaisser' : ''}</span></div>` : ''}
    <section class="bloc vet-recap"><h3 class="bloc-titre">🧾 À commander chez le fournisseur</h3>
      ${totalCmd ? `<p class="muted">${totalCmd} vêtement${totalCmd > 1 ? 's' : ''} au statut « ${esc(statuts[0])} »${c.paye >= 0 ? ` (✅ ${Object.values(recap).reduce((n, g) => n + g.p, 0)} payés, ⏳ ${Object.values(recap).reduce((n, g) => n + g.n - g.p, 0)} pas encore)` : ''}. Une fois commandés, passez-les en « ${esc(statuts[1] || 'Commandée')} ».</p>
      <div class="vet-recap-g">${Object.entries(recap).sort((a, b) => a[0].localeCompare(b[0], 'fr')).map(([nom, g]) => `<div class="vet-recap-art"><div class="row between"><b>👕 ${esc(nom)}</b><span class="vet-recap-n">× ${g.n}</span>${c.paye >= 0 ? `<span class="muted">✅ ${g.p} payé${g.p > 1 ? 's' : ''}</span>` : ''}</div><div class="vet-recap-l">${Object.entries(g.tailles).sort((a, b) => ordreT(a[0]) - ordreT(b[0]) || a[0].localeCompare(b[0], 'fr')).map(([t, n]) => `<span class="pill">${esc(t)} <b>× ${n}</b>${c.paye >= 0 ? ` <small>(✅ ${g.tp[t] || 0} · ⏳ ${n - (g.tp[t] || 0)})</small>` : ''}</span>`).join('')}</div></div>`).join('')}</div>` : '<p class="muted">Rien à commander pour l’instant.</p>'}
      ${nonPayees ? `<p class="vet-info">⏳ ${nonPayees} commande${nonPayees > 1 ? 's' : ''} pas encore payée${nonPayees > 1 ? 's' : ''} : comptée${nonPayees > 1 ? 's' : ''} ici, à vérifier avant de commander.</p>` : ''}
    </section>
    <label class="field recherche"><input id="vet-cherche" placeholder="🔎 Chercher un membre, un vêtement…" value="${esc(vet.q)}" aria-label="Chercher"></label>
    ${nouvelles.length ? `<div class="vet-liste">${nouvelles.map((o) => `<div class="vet-carte attente"><span class="vet-ico">⏳</span><span class="grow"><b>${esc(o.byName || '')} · ${esc((cat.noms || {})[o.article] || o.article)} ${esc(o.taille || '')} × ${Number(o.qte) || 1}</b><span class="muted">Nouvelle commande, arrive dans le fichier en moins de 5 min</span></span></div>`).join('')}</div>` : ''}
    <div id="vet-groupes">${ordre.map((s, i) => { const ls = parStatut[s] || []; if (!ls.length) return '';
      return `<details class="adh-groupe" id="vg-${i}"${i === 0 || ordre.length === 1 ? ' open' : ''}><summary><b>${VET_STATUT_EMOJI(s, statuts.indexOf(s))} ${esc(s)}</b><span class="adh-g-n">${ls.length}</span><span class="muted">${(() => { const n = ls.reduce((a, l) => a + qte(l), 0); return n + ' article' + (n > 1 ? 's' : ''); })()}</span></summary>
      <div class="vet-liste">${ls.map((l) => { const o = attente[l.row], sup = o && (o.kind === 'delete' || (grille && o.kind === 'set' && artsG.length && artsG.every((a) => o.cells && o.cells[a.i] === ''))), fl = surVet(l), dt = val(l, 'date');
        return `<div class="vet-carte${sup ? ' sup' : ''}" data-q="${esc((l.v.join(' ') + ' ' + fl).toLowerCase())}"><span class="vet-ico">👕</span><span class="grow"><b>${esc(qui(l))}</b><span>${grille ? itemsG(l).map((x) => `${esc(x.nom)}${x.taille ? ' · ' + esc(x.taille) : ''}${x.n > 1 ? ' × ' + x.n : ''}`).join('<br>') : `${esc(val(l, 'article') || '?')} · ${esc(val(l, 'taille') || '?')} × ${qte(l)}`}${prixL(l) != null ? (grille ? '<br>' : ' · ') + '<b>' + eur(prixL(l)) + '</b>' : ''}</span><span class="muted">${fl ? (grille ? esc(fl) : '✍️ ' + esc(fl)) : ''}${fl && dt ? ' · ' : ''}${esc(dt)}</span></span>
          ${sup ? '<span class="muted">⏳ Suppression…</span>' : peut && c.statut >= 0 ? `<span class="vet-actions"><select data-vet-statut="${l.row}" aria-label="Statut">${[...new Set([...statuts, statutDe(l)])].map((x) => `<option${x === statutDe(l) ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>${c.paye >= 0 ? `<button type="button" class="vet-paye ${payeDe(l) ? 'oui' : 'non'}" data-vet-paye="${l.row}" aria-pressed="${payeDe(l)}">${payeDe(l) ? '✅ Payé' : '💶 Pas payé'}</button>` : ''}${o ? '<small>⏳</small>' : ''}<button class="btn petit danger" data-vet-suppr="${l.row}" aria-label="Supprimer">🗑️</button></span>` : `<span class="vet-actions"><span class="vet-statut">${esc(statutDe(l))}</span>${c.paye >= 0 ? `<span class="vet-paye ${payeDe(l) ? 'oui' : 'non'}">${payeDe(l) ? '✅ Payé' : '💶 Pas payé'}</span>` : ''}</span>`}</div>`; }).join('')}</div></details>`; }).join('') || '<div class="vide">Aucune commande pour l’instant.</div>'}</div>
  `, { back: true });
  brancherLien();
  const parRow = Object.fromEntries(d.lignes.map((l) => [l.row, l]));
  const ch = document.getElementById('vet-cherche');
  const filtrer = () => { const q = ch.value.trim().toLowerCase(); vet.q = ch.value;
    document.querySelectorAll('#vet-groupes .vet-carte').forEach((x) => { x.hidden = q && !x.dataset.q.includes(q); });
    document.querySelectorAll('#vet-groupes .adh-groupe').forEach((g) => { const n = [...g.querySelectorAll('.vet-carte')].filter((x) => !x.hidden).length; g.hidden = q && !n; if (q) g.open = !!n; }); };
  ch.addEventListener('input', filtrer); if (vet.q) filtrer();
  document.querySelectorAll('[data-vet-statut]').forEach((s) => s.addEventListener('change', () => safe(async () => {
    const l = parRow[s.dataset.vetStatut];
    await demandeVet({ kind: 'set', row: l.row, expect: cleL(l), cells: { [c.statut]: s.value }, nom: qui(l).slice(0, 80) });
    if (/livr|remis/i.test(s.value)) confettis(s);
    toast(`${VET_STATUT_EMOJI(s.value, statuts.indexOf(s.value))} ${qui(l)} : ${s.value}`);
  })));
  document.querySelectorAll('[data-vet-paye]').forEach((b) => b.addEventListener('click', () => safe(async () => {
    const l = parRow[b.dataset.vetPaye], oui = !payeDe(l);
    b.disabled = true;
    await demandeVet({ kind: 'set', row: l.row, expect: cleL(l), cells: { [c.paye]: oui ? 'Oui' : 'Non' }, nom: qui(l).slice(0, 80) });
    if (oui) confettis(b);
    toast(oui ? `✅ ${qui(l)} : payé` : `💶 ${qui(l)} : pas payé`);
  })));
  document.querySelectorAll('[data-vet-suppr]').forEach((b) => b.addEventListener('click', () => safe(async () => {
    const l = parRow[b.dataset.vetSuppr];
    if (grille) {
      // Grille : la ligne du membre reste, ses cases de vêtements, statut, prix et « Payé » sont vidées.
      if (!confirm(`Supprimer la commande de ${qui(l)} (${itemsG(l).map((x) => x.nom).join(', ')}) de l’appli ET du fichier ?`)) return;
      const cells = Object.fromEntries([...artsG.map((a) => a.i), c.statut, c.prix, c.paye].filter((i) => i >= 0).map((i) => [i, '']));
      await demandeVet({ kind: 'set', row: l.row, expect: cleL(l), cells, nom: qui(l).slice(0, 80) });
    } else {
      if (!confirm(`Supprimer la commande de ${qui(l)} (${val(l, 'article')}) de l’appli ET du fichier ?`)) return;
      await demandeVet({ kind: 'delete', row: l.row, expect: cleL(l), nom: qui(l).slice(0, 80) });
    }
    toast('🗑️ Suppression demandée : faite dans le fichier en moins de 5 minutes');
  })));
}

// Journal des inscriptions (demande de Rémi) : chaque « je viens / je ne viens pas » est noté, lu seulement par la présidence.
async function journaliser(quoi, id, rep, enfant) {
  try {
    let e = quoi === 'reunion' ? (resumes.reunionsParId || {})[id] : resumes.evts[id] || extParId(id);
    if (!e && quoi !== 'reunion' && !String(id).startsWith('x~')) { const sn = await getDoc(doc(db, 'evenements', id)); if (sn.exists()) e = sn.data(); }
    if (!e && quoi === 'reunion') { const sn = await getDoc(doc(db, 'reunions', id)); if (sn.exists()) e = sn.data(); }
    const type = quoi === 'reunion' ? 'reunion' : e ? (e.externe ? genreExt(e) || 'autre' : e.type) : 'autre';
    const d = e && toDate(e.debut);
    await addDoc(collection(db, 'journal'), { uid: state.user.uid, nom: String((state.profil && state.profil.nom) || '').slice(0, 80), rep: rep ? 'oui' : 'non', type: String(type || 'autre').slice(0, 20),
      titre: String((e && e.titre) || 'Rendez-vous').slice(0, 120), evId: String(id).slice(0, 200), quand: d ? Timestamp.fromDate(d) : null, enfant: enfant ? String(enfant).slice(0, 40) : '', le: serverTimestamp() });
  } catch (err) { console.warn('journal', err.code || err); }
}
// ---------- Présidence : qui utilise l'appli et ce qu'on y fait le plus (demande de Rémi) ----------
// Gratuit : chaque personne a un document par jour (usage/<jour>__<uid>) avec ses compteurs de pages et d'actions.
// Les compteurs sont regroupés et envoyés au plus toutes les 30 secondes (ou quand on quitte l'appli) : très peu d'écritures.
const PAGES_NOM = { accueil: '🏠 Accueil', agenda: '🗓️ Agenda', evenement: '📄 Fiche d’un rendez-vous', evenements: '🎉 Événements', projet: '✅ Tâches d’un événement', editer: '✏️ Créer / modifier un rendez-vous', membres: '👥 Membres', roles: '✨ Rôles', bureau: '🗂️ Espace Bureau', cotisations: '💶 Cotisations', adherents: '📋 Liste des membres', tresorerie: '💰 Trésorerie', caisses: '🧾 Caisses d’un événement', caisse: '🧾 Encaisser', profil: '🙂 Mon profil', entraineur: '🎯 Moniteur', memo: '🎵 Mémo des danses', convocations: '📨 Convocations', contrats: '📝 Contrats', commissions: '🧩 Commissions', idees: '💡 Boîte à idées', analyse: '📈 Utilisation de l’appli' };
const ACTIONS_NOM = {
  repondre: '✅ Répondre à un rendez-vous', reunion: '📣 Répondre à une réunion', 'resume-evt': '👀 Ouvrir le résumé d’un rendez-vous', 'open-event': '👀 Ouvrir un rendez-vous',
  'tache-moi': '⭐ Prendre une tâche', 'tache-fait': '✔️ Finir une tâche', 'tache-retirer': '↩️ Se retirer d’une tâche', 'ajout-rapide': '➕ Ajout rapide dans l’agenda',
  'del-event': '🗑️ Supprimer un rendez-vous', dupliquer: '📄 Dupliquer un rendez-vous', 'notifs-on': '🔔 Activer les notifications', 'voir-lettre': '📄 Lire une convocation', 'tache-export': '⬇️ Exporter les tâches',
  'part-extraire': '📤 Extraire la participation', 'part-csv': '⬇️ Fichier de participation', musiciens: '🎶 Demander des musiciens', 'treso-form': '💰 Saisir une opération',
  'form-memo': '💾 Enregistrer un mémo', 'form-tache': '✅ Créer une tâche', 'form-cv': '📨 Faire une convocation', 'form-ct': '📝 Enregistrer un contrat', 'form-treso': '💰 Enregistrer une opération',
  'form-enfant': '👧 Ajouter un enfant', 'enfant-danse': '🔄 Changer la danse d’un enfant', 'enfant-musicien': '🎵 Mettre un enfant dans les musiciens', 'form-ext': '✏️ Modifier un rendez-vous d’agenda', 'adh-form': '📋 Ajouter un membre au fichier', 'adh-cotis': '💶 Cocher une cotisation (fichier)', cotis: '💶 Cocher une cotisation'
};
const suivi = { pages: {}, actions: {}, n: 0, minuteur: null, page: '' };
const jourLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cleSuivi = (k) => String(k).replace(/[^a-z0-9-]/gi, '').slice(0, 30);
function compter(type, k) {
  if (!state.user || !isActive() || useEmulators && !window.__suiviTest) return;
  k = cleSuivi(k); if (!k) return;
  suivi[type][k] = (suivi[type][k] || 0) + 1; suivi.n++;
  if (!suivi.minuteur) suivi.minuteur = setTimeout(envoyerSuivi, 30000);
}
async function envoyerSuivi() {
  clearTimeout(suivi.minuteur); suivi.minuteur = null;
  if (!suivi.n || !state.user) return;
  const p = suivi.pages, a = suivi.actions;
  suivi.pages = {}; suivi.actions = {}; suivi.n = 0;
  const data = { uid: state.user.uid, nom: String((state.profil && state.profil.nom) || '').slice(0, 80), jour: jourLocal(), derniere: serverTimestamp(),
    appareil: matchMedia('(pointer: coarse)').matches ? 'tel' : 'ordi', installee: estInstallee() };
  const ajout = (o) => Object.fromEntries(Object.entries(o).map(([k, n]) => [k, increment(n)]));
  if (Object.keys(p).length) data.pages = ajout(p);
  if (Object.keys(a).length) data.actions = ajout(a);
  try { await setDoc(doc(db, 'usage', `${data.jour}__${state.user.uid}`), data, { merge: true }); } catch (e) { console.warn('suivi', e.code || e); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') envoyerSuivi(); });
// Rouvrir l'appli après une mise en veille (demande de Rémi) : elle repart à neuf (dernière version, données fraîches), sur l'accueil.
// Pas pour un aller-retour de moins d'une minute (ex. copier l'IBAN dans l'appli de la banque), ni avec une fenêtre ou un formulaire ouvert.
// Toucher une notification (demande de Rémi) : l'appli s'ouvre directement là où il faut agir (fiche du rendez-vous…),
// même si elle était en veille : le rechargement se fait alors sur cette page au lieu de l'accueil.
let cacheeDepuis = 0, lienNotif = '', lienNotifLe = 0;
const surCaisse = () => /^#caisses?(\/|$)/.test(location.hash);
const lienFrais = () => (lienNotif && Date.now() - lienNotifLe < 15e3 ? lienNotif : '');
const recharger = () => { history.replaceState(null, '', location.pathname + location.search + (lienFrais() || '#accueil')); lienNotif = ''; location.reload(); };
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (ev) => {
  const d = ev.data || {};
  if (d.type !== 'ouvrir' || !d.lien) return;
  let h = ''; try { h = new URL(d.lien, location.origin).hash; } catch { h = ''; }
  if (!h) h = '#accueil';
  lienNotif = h; lienNotifLe = Date.now();
  if (document.visibilityState === 'visible' && !cacheeDepuis) { fermerFenetre(); if (location.hash === h) render(); else location.hash = h; }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { cacheeDepuis = Date.now(); return; }
  const longtemps = cacheeDepuis && Date.now() - cacheeDepuis > 60e3; cacheeDepuis = 0;
  // Laisse le temps au message de la notification d'arriver avant de décider.
  setTimeout(() => {
    const ln = lienFrais();
    if (!longtemps) { if (ln) { lienNotif = ''; fermerFenetre(); if (location.hash === ln) render(); else location.hash = ln; } return; }
    const saisie = [...document.querySelectorAll('input:not([type=hidden]):not([type=search]), textarea')].some((x) => x.value !== x.defaultValue);
    // Une caisse en cours garde son panier et reste ouverte.
    if (ln || (!document.querySelector('.fenetre-fond') && !saisie && !surCaisse())) recharger();
  }, 350);
});
window.addEventListener('pageshow', (ev) => {
  if (!ev.persisted) return;
  // Caisse ou comptage en cours : on reste sur la page (comme Folk'ondres, correctif du 22 déc.).
  if (surCaisse()) { if (!document.querySelector('.fenetre-fond')) setTimeout(() => location.reload(), 350); return; }
  setTimeout(recharger, 350);
});
window.addEventListener('hashchange', () => { const r = (location.hash || '#accueil').slice(1).split('/')[0] || 'accueil'; if (PAGES_NOM[r]) compter('pages', r); });
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action],[data-adh-cotis],[data-cotis]');
  if (!el) return;
  const k = el.dataset.action || (el.dataset.adhCotis ? 'adh-cotis' : 'cotis');
  if (ACTIONS_NOM[k]) compter('actions', k);
}, true);
document.addEventListener('submit', (ev) => { const id = ev.target && ev.target.id; if (ACTIONS_NOM[id]) compter('actions', id); }, true);

function carteAnalyse() {
  return `<a class="treso-carte convoc-carte" href="#analyse"><span class="pole-ico" aria-hidden="true">📈</span><span class="grow"><strong>Utilisation de l’appli</strong><span class="muted">Qui l’utilise, quand, et ce qu’on y fait le plus</span></span><span class="fleche">→</span></a>`;
}
let analysePeriode = 30, analyseQui = '', analyseFiltre = 'tous', analyseJournal = 'tous', analyseJournalOuvert = false;
async function screenAnalyse() {
  if (!isPresidence()) { location.hash = '#accueil'; return; }
  await envoyerSuivi();
  const P = analysePeriode, J = 86400e3;
  // On lit aussi la période d'avant, pour dire si l'appli est plus ou moins utilisée.
  const depuis = jourLocal(new Date(Date.now() - (P - 1) * J)), avant = jourLocal(new Date(Date.now() - (2 * P - 1) * J));
  const [snap, membres, jsnap] = await Promise.all([getDocs(query(collection(db, 'usage'), where('jour', '>=', avant))), loadMembres(),
    getDocs(query(collection(db, 'journal'), where('le', '>=', Timestamp.fromDate(new Date(new Date().setHours(0, 0, 0, 0) - (P - 1) * J))), orderBy('le', 'desc'), limit(400))).catch(() => ({ docs: [] }))]);
  const journal = jsnap.docs.map((d) => d.data()).filter((x) => !analyseQui || x.uid === analyseQui);
  const lus = snap.docs.map((d) => d.data());
  const tous = lus.filter((d) => d.jour >= depuis), precedents = lus.filter((d) => d.jour < depuis);
  const docs = analyseQui ? tous.filter((d) => d.uid === analyseQui) : tous;
  const venus = new Set(tous.map((d) => d.uid));
  const somme = (o) => Object.values(o || {}).reduce((n, x) => n + (Number(x) || 0), 0);
  const parPers = {}, pages = {}, actions = {}, parJour = {};
  let tel = 0;
  for (const d of docs) {
    const p = parPers[d.uid] || (parPers[d.uid] = { uid: d.uid, nom: d.nom, jours: 0, vues: 0, actions: 0, derniere: null, pages: {} });
    p.jours++; p.vues += somme(d.pages); p.actions += somme(d.actions);
    const der = toDate(d.derniere); if (der && (!p.derniere || der > p.derniere)) p.derniere = der;
    if (d.nom) p.nom = d.nom;
    Object.entries(d.pages || {}).forEach(([k, n]) => { pages[k] = (pages[k] || 0) + n; p.pages[k] = (p.pages[k] || 0) + n; });
    Object.entries(d.actions || {}).forEach(([k, n]) => { actions[k] = (actions[k] || 0) + n; });
    parJour[d.jour] = (parJour[d.jour] || 0) + 1;
    if (d.appareil === 'tel') tel++;
  }
  const nomDe = Object.fromEntries(membres.map((m) => [m.id, m.nom]));
  Object.values(parPers).forEach((p) => { if (nomDe[p.uid]) p.nom = nomDe[p.uid]; });
  const top = (o, noms, n) => Object.entries(o).filter(([k]) => noms[k]).sort((a, b) => b[1] - a[1]).slice(0, n);
  const quand = (d) => { if (!d) return ''; const j = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / J); return j === 0 ? 'aujourd’hui' : j === 1 ? 'hier' : `il y a ${j} j`; };
  const parMois = P > 90, nbB = parMois ? 12 : Math.min(P, 31);
  const jours = parMois ? Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 11 + i); return jourLocal(d).slice(0, 7); })
    : Array.from({ length: nbB }, (_, i) => jourLocal(new Date(Date.now() - (nbB - 1 - i) * J)));
  if (parMois) Object.entries({ ...parJour }).forEach(([j, n]) => { parJour[j.slice(0, 7)] = (parJour[j.slice(0, 7)] || 0) + n; });
  const mj = Math.max(1, ...jours.map((j) => parJour[j] || 0));
  const MOIS = ['jan', 'fév', 'mar', 'avr', 'mai', 'juin', 'juil', 'août', 'sep', 'oct', 'nov', 'déc'];
  const barres = (l, noms) => { const m = l.length ? l[0][1] : 1; return l.length ? `<div class="an-barres">${l.map(([k, n], i) => `<div class="an-barre"><span class="an-rang">${i + 1}</span><span class="an-lib">${esc(noms[k])}</span><span class="an-piste"><span style="width:${Math.max(4, Math.round((n / m) * 100))}%"></span></span><b>${n}</b></div>`).join('')}</div>` : '<p class="muted">Rien pour l’instant.</p>'; };
  const graphe = (titre) => `<section class="bloc"><h3 class="bloc-titre">${titre}</h3><div class="an-jours">${jours.map((j) => `<span class="an-jour${j === jourLocal() || j === jourLocal().slice(0, 7) ? ' auj' : ''}" title="${esc(j)} : ${parJour[j] || 0}"><span style="height:${Math.round(((parJour[j] || 0) / mj) * 100)}%"></span></span>`).join('')}</div>
    <div class="row between muted an-axe${parMois ? ' mois' : ''}">${parMois ? jours.map((m) => `<span>${MOIS[Number(m.slice(5, 7)) - 1]}</span>`).join('') : `<span>${esc(jours[0].slice(8))}/${esc(jours[0].slice(5, 7))}</span><span>aujourd’hui</span>`}</div></section>`;
  const periodes = `<div class="chips">${[[7, 'Semaine'], [30, 'Mois'], [90, '3 mois'], [365, 'Année']].map(([n, l]) => `<button class="leg ${P === n ? 'on' : ''}" data-an-p="${n}">${l}</button>`).join('')}</div>`;
  const choixMembre = `<label class="field an-qui"><select id="an-qui" aria-label="Voir un membre"><option value="">👥 Toute l’association</option>${[...membres].sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr')).map((m) => `<option value="${esc(m.id)}" ${analyseQui === m.id ? 'selected' : ''}>${venus.has(m.id) ? '🟢' : '⚪'} ${esc(m.nom)}</option>`).join('')}</select></label>`;
  const fil = '<nav class="fil" aria-label="Fil d’Ariane"><a href="#bureau">🗂️ Espace Bureau</a> › <a href="#bureau/p-presidence">🥇 Présidence</a> › Utilisation</nav>';
  const libP = { 7: 'cette semaine', 30: 'ce mois-ci', 90: 'ces 3 mois', 365: 'cette année' }[P];
  let corps;
  if (analyseQui) {
    // Fiche d'un membre : tout ce qu'il fait, d'un coup d'œil.
    const p = parPers[analyseQui] || { jours: 0, vues: 0, actions: 0, pages: {} }, nom = nomDe[analyseQui] || p.nom || 'Ce membre';
    const visites = [...docs].sort((a, b) => String(b.jour).localeCompare(String(a.jour))).slice(0, 10);
    const tp = top(p.pages, PAGES_NOM, 1)[0], ta = top(actions, ACTIONS_NOM, 1)[0];
    corps = `<section class="an-heros${p.jours ? '' : ' froid'}"><span class="avatar">${initiales(nom)}</span><div class="grow"><b>${esc(nom)}</b>
      <span>${p.jours ? `Venu <strong>${p.jours} jour${p.jours > 1 ? 's' : ''}</strong> ${libP}, la dernière fois <strong>${esc(quand(p.derniere))}</strong>.${tp ? ` Il va surtout sur <strong>${esc(PAGES_NOM[tp[0]])}</strong>.` : ''}${ta ? ` Ce qu’il fait le plus : <strong>${esc(ACTIONS_NOM[ta[0]])}</strong>.` : ''}` : `Pas encore venu ${libP}.`}</span></div>
      <button class="btn petit secondaire" id="an-tous" aria-label="Revenir à toute l’association">✕</button></section>
      <div class="an-tuiles"><div class="an-tuile"><b>${p.jours}</b><span>jour${p.jours > 1 ? 's' : ''}</span></div><div class="an-tuile"><b>${p.vues}</b><span>pages vues</span></div><div class="an-tuile"><b>${p.actions}</b><span>actions</span></div></div>
      ${p.jours ? `<div class="an-deux"><section class="bloc"><h3 class="bloc-titre">📱 Ses pages</h3>${barres(top(p.pages, PAGES_NOM, 5), PAGES_NOM)}</section><section class="bloc"><h3 class="bloc-titre">👆 Ce qu’il fait</h3>${barres(top(actions, ACTIONS_NOM, 5), ACTIONS_NOM)}</section></div>
      ${graphe(parMois ? '📅 Ses visites par mois' : '📅 Ses jours de visite')}
      <section class="bloc"><h3 class="bloc-titre">🕒 Ses dernières visites</h3>${visites.map((d) => `<div class="an-visite"><b>${esc(new Date(d.jour + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</b><span class="muted">${esc([...top(d.pages || {}, PAGES_NOM, 6).map(([k]) => PAGES_NOM[k]), ...top(d.actions || {}, ACTIONS_NOM, 6).map(([k, n]) => ACTIONS_NOM[k] + (n > 1 ? ' ×' + n : ''))].join(' · ') || '—')}</span></div>`).join('')}</section>` : ''}`;
  } else {
    const actifs = Object.values(parPers), nA = actifs.length, nM = membres.length || 1;
    const prec = new Set(precedents.map((d) => d.uid)).size, diff = nA - prec;
    const pct = Math.round((nA / nM) * 100), aujN = docs.filter((d) => d.jour === jourLocal()).length;
    const fideles = actifs.filter((p) => p.jours >= Math.min(3, P)).length;
    const tp = top(pages, PAGES_NOM, 1)[0], ta = top(actions, ACTIONS_NOM, 1)[0];
    const humeur = pct >= 70 ? ['🎉', 'Super', 'chaud'] : pct >= 40 ? ['👍', 'Bien', 'moyen'] : ['💤', 'À relancer', 'froid'];
    const liste = membres.map((m) => ({ ...(parPers[m.id] || { jours: 0, vues: 0, actions: 0, pages: {} }), uid: m.id, nom: m.nom }))
      .sort((a, b) => (b.derniere || 0) - (a.derniere || 0) || String(a.nom).localeCompare(String(b.nom), 'fr'));
    const filtres = [['tous', `Tous (${membres.length})`, () => true], ['actifs', `🟢 Venus (${nA})`, (p) => p.jours], ['jamais', `⚪ Pas venus (${membres.length - nA})`, (p) => !p.jours]];
    const f = filtres.find((x) => x[0] === analyseFiltre) || filtres[0];
    corps = `<section class="an-heros ${humeur[2]}"><span class="cotis-anneau grand" style="--p:${pct}"><b>${pct}%</b></span><div class="grow"><b>${humeur[0]} ${humeur[1]} : ${nA} membre${nA > 1 ? 's' : ''} sur ${membres.length} ${libP}</b>
      <span>${prec || nA ? (diff > 0 ? `📈 ${diff} de plus que la période d’avant.` : diff < 0 ? `📉 ${-diff} de moins que la période d’avant.` : '➡️ Autant que la période d’avant.') : ''}${tp ? ` La page n°1 : <strong>${esc(PAGES_NOM[tp[0]])}</strong>.` : ''}${ta ? ` On y fait surtout : <strong>${esc(ACTIONS_NOM[ta[0]])}</strong>.` : ''}</span></div></section>
      <div class="an-tuiles"><div class="an-tuile"><b>${aujN}</b><span>aujourd’hui</span></div><div class="an-tuile"><b>${fideles}</b><span>fidèles${P >= 3 ? ' (3 j et +)' : ''}</span></div><div class="an-tuile"><b>${docs.length ? Math.round((tel / docs.length) * 100) : 0}%</b><span>sur téléphone</span></div></div>
      <div class="an-deux"><section class="bloc"><h3 class="bloc-titre">📱 Pages les plus vues</h3>${barres(top(pages, PAGES_NOM, 5), PAGES_NOM)}</section><section class="bloc"><h3 class="bloc-titre">👆 Ce qu’on y fait</h3>${barres(top(actions, ACTIONS_NOM, 5), ACTIONS_NOM)}</section></div>
      ${graphe(parMois ? '📅 Visites par mois' : '📅 Personnes par jour')}
      <section class="bloc"><h3 class="bloc-titre">🙋 Les membres</h3><p class="muted an-astuce">Touchez un nom pour voir ce qu’il fait.</p>
        <div class="chips">${filtres.map(([k, l]) => `<button class="leg ${f[0] === k ? 'on' : ''}" data-an-f="${k}">${l}</button>`).join('')}</div>
        <div class="an-gens">${liste.filter(f[2]).map((p) => `<button class="an-pers${p.jours ? '' : ' absent'}" data-an-uid="${esc(p.uid)}"><span class="an-point" aria-hidden="true">${p.jours ? '🟢' : '⚪'}</span><span class="grow"><b>${esc(p.nom || 'Sans nom')}</b><span class="muted">${p.jours ? `${p.jours} j · ${p.actions} action${p.actions > 1 ? 's' : ''}` : 'pas venu'}</span></span><span class="an-quand">${esc(quand(p.derniere))}</span></button>`).join('') || '<p class="muted">Personne ici.</p>'}</div></section>`;
  }
  const JT = { evenement: ['🎉', 'Événements'], sortie: ['🚌', 'Sorties'], entrainement: ['👟', 'Entraînements'], reunion: ['📣', 'Réunions'] };
  const jType = (x) => (JT[x.type] ? x.type : 'autre');
  const jf = [['tous', 'Tout'], ...Object.entries(JT).map(([k, [e, l]]) => [k, `${e} ${l}`])].map(([k, l]) => [k, l, journal.filter((x) => k === 'tous' || jType(x) === k).length]);
  const jListe = journal.filter((x) => analyseJournal === 'tous' || jType(x) === analyseJournal);
  const jHeure = (d) => { if (!d) return ''; const j = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / J); return (j === 0 ? 'aujourd’hui' : j === 1 ? 'hier' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })) + ' à ' + fmtHeure(d); };
  const journalHtml = `<details class="bloc an-journal"${analyseJournalOuvert ? ' open' : ''}><summary><span class="bloc-titre">📜 Tout ce que font les gens</span><span class="an-nb">${journal.length}</span></summary>
    <p class="muted an-astuce">Chaque inscription à un événement, une sortie, un entraînement ou une réunion, la plus récente en haut.</p>
    <div class="chips">${jf.filter(([k, , n]) => k === 'tous' || n).map(([k, l, n]) => `<button class="leg ${analyseJournal === k ? 'on' : ''}" data-an-j="${k}">${l} (${n})</button>`).join('')}</div>
    <div class="an-fil">${jListe.slice(0, 200).map((x) => { const t = JT[jType(x)] || ['📅', ''], q = toDate(x.quand);
      return `<div class="an-ev ${x.rep === 'oui' ? 'oui' : 'non'}"><span class="an-ev-ico" aria-hidden="true">${x.rep === 'oui' ? '✅' : '❌'}</span><span class="grow"><span><b>${esc(x.enfant ? `${x.enfant} (enfant de ${x.nom})` : x.nom)}</b> ${x.rep === 'oui' ? 'vient' : 'ne vient pas'} ${x.type === 'reunion' ? 'à la réunion' : 'à'} ${t[0]} <b>${esc(x.titre)}</b>${q ? ` <span class="muted">du ${esc(q.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}</span>` : ''}</span><span class="muted an-ev-h">${esc(jHeure(toDate(x.le)))}</span></span></div>`; }).join('') || '<p class="muted">Aucune inscription sur cette période pour l’instant.</p>'}</div></details>`;
  layout('Utilisation de l’appli', `${fil}
    <section class="module-tete an-tete"><h2>Utilisation de l’appli <span class="emoji" aria-hidden="true">📈</span></h2>${periodes}${choixMembre}</section>
    ${corps}
    ${journalHtml}
    <p class="muted an-note">Compté depuis le 5 décembre 2026 · visible seulement par la présidence.</p>
  `, { back: true });
  const voir = (u) => { analyseQui = u; render(); window.scrollTo(0, 0); };
  document.querySelectorAll('[data-an-p]').forEach((b) => b.addEventListener('click', () => { analysePeriode = Number(b.dataset.anP); render(); }));
  document.querySelectorAll('[data-an-j]').forEach((b) => b.addEventListener('click', () => { analyseJournal = b.dataset.anJ; analyseJournalOuvert = true; render(); }));
  const jd = document.querySelector('.an-journal'); if (jd) jd.addEventListener('toggle', () => { analyseJournalOuvert = jd.open; });
  document.querySelectorAll('[data-an-f]').forEach((b) => b.addEventListener('click', () => { analyseFiltre = b.dataset.anF; render(); }));
  document.getElementById('an-qui').addEventListener('change', (ev) => voir(ev.target.value));
  const tousB = document.getElementById('an-tous'); if (tousB) tousB.addEventListener('click', () => voir(''));
  document.querySelectorAll('[data-an-uid]').forEach((b) => b.addEventListener('click', () => voir(b.dataset.anUid)));
}

// ---------- Échasses de la commission Matériel (demande de Rémi) ----------
// Copie du fichier Google Sheets (echasses/fichier) ; les changements faits ici partent dans echassesOps et sont écrits dans le fichier en 5 minutes au plus.
// Même mini-appli pour l'inventaire des costumes (commission Costumes, 2e onglet du même fichier) : demande de Rémi.
const INV_UI = {
  echasses: { coll: 'echasses', ops: 'echassesOps', route: '#echasses', comm: 'Matériel', page: 'Échasses', emoji: '🦩', titre: 'Les échasses', plur: 'échasses', un: 'échasse', Un: 'Échasse', fem: true, role: 'echasses', intro: 'Disponibles ou attribuées, et à qui.' },
  costumes: { coll: 'costumes', ops: 'costumesOps', route: '#costumes', comm: 'Costumes', page: 'Costumes fille', emoji: '👗', titre: 'Les costumes fille', plur: 'costumes fille', un: 'costume', Un: 'Costume', fem: false, role: '', intro: 'Jupe, tablier, châle, coiffe : disponibles ou attribués, et à qui.' },
  // Costumes garçon (demande de Rémi) : onglet « Costume garçon » du même fichier (béret, gilet, guêtres avec le n°, pantalon, chemise).
  costumesGarcon: { coll: 'costumesGarcon', ops: 'costumesGarconOps', route: '#costumes-garcon', comm: 'Costumes', page: 'Costumes garçon', emoji: '👦', titre: 'Les costumes garçon', plur: 'costumes garçon', un: 'costume', Un: 'Costume', fem: false, role: '', intro: 'Béret, gilet, guêtres (avec le n°), pantalon, chemise : disponibles ou attribués, et à qui.' }
};
// Choix « fille / garçon » en haut des deux pages de costumes.
const choixCostume = (kind, commId) => (kind === 'costumes' || kind === 'costumesGarcon') ? `<div class="cos-choix" role="tablist" aria-label="Costume fille ou garçon"><a role="tab" class="cos-onglet${kind === 'costumes' ? ' actif' : ''}" aria-selected="${kind === 'costumes'}" href="#costumes/${esc(commId)}">👗 Costume fille</a><a role="tab" class="cos-onglet${kind === 'costumesGarcon' ? ' actif' : ''}" aria-selected="${kind === 'costumesGarcon'}" href="#costumes-garcon/${esc(commId)}">👦 Costume garçon</a></div>` : '';
Object.values(INV_UI).forEach((k) => { k.g = (f, m) => (k.fem ? f : m); k.nouveau = k.g('Nouvelle ', 'Nouveau ') + k.un; k.aucun = k.g('Aucune ', 'Aucun ') + k.un + ' ici.'; });
const echParK = Object.fromEntries(Object.keys(INV_UI).map((k) => [k, { conf: null, data: null, ops: [], unsub: [], cle: '', filtre: 'tous', q: '' }]));
let ech = echParK.echasses, K = INV_UI.echasses;
function abonnerEch() {
  if (ech.unsub.length) return;
  const ech0 = ech, k = K;
  const maj = () => {
    const cle = [!!ech0.conf, !!ech0.data, ech0.data && ech0.data.empreinte, ech0.data && ech0.data.error, ech0.conf && ech0.conf.lien, ech0.ops.map((x) => x.id + x.status).join(',')].join('|');
    if (cle === ech0.cle) return; ech0.cle = cle;
    if (location.hash.split('/')[0] === k.route && !document.querySelector('.fenetre-fond')) render();
  };
  ech0.unsub.push(onSnapshot(doc(db, k.coll, 'conf'), (d) => { ech0.conf = d.exists() ? d.data() : {}; maj(); }, () => { ech0.conf = {}; maj(); }));
  ech0.unsub.push(onSnapshot(doc(db, k.coll, 'fichier'), (d) => { ech0.data = d.exists() ? adhParse(d.data()) : { vide: true }; maj(); }, () => { ech0.data = { vide: true }; maj(); }));
  ech0.unsub.push(onSnapshot(query(collection(db, k.ops), orderBy('at', 'desc'), limit(60)), (s) => { ech0.ops = s.docs.map((d) => ({ id: d.id, ...d.data() })); maj(); }, () => {}));
}
window.addEventListener('hashchange', () => { Object.entries(echParK).forEach(([k, e]) => { if (location.hash.split('/')[0] !== INV_UI[k].route && e.unsub.length) { e.unsub.forEach((u) => u()); e.unsub = []; e.cle = ''; e.data = null; e.conf = null; } }); });
const echCols = (ent) => {
  const f = (re, sauf = []) => ent.findIndex((e, i) => !sauf.includes(i) && re.test(adhT(e)));
  let id = f(/^n°|^no\b|num[ée]ro|^num|r[ée]f|code|^id$/i); if (id < 0) id = 0;
  const st = f(/statut|dispo|[ée]tat/i, [id]);
  const att = f(/attribu|danseu|porteu|pr[êe]t[ée]e? [àa]|^qui|membre|nom/i, [id, st]);
  return { id, st, att };
};
const echCleLigne = (v) => (v || []).map(adhT).join('|').replace(/\|+$/, '');
function echEtat(v, c) {
  const s = c.st >= 0 ? adhT(v[c.st]).toLowerCase() : '', a = c.att >= 0 ? adhT(v[c.att]) : '';
  if (/r[ée]par|cass|ab[îi]m|hs\b|hors/.test(s)) return 'autre';
  if (/attrib|pr[êe]t|sortie/.test(s) || (a && !/dispo|libre/.test(s))) return 'attribuee';
  if (!s || /dispo|libre|stock|rang/.test(s)) return 'dispo';
  return 'autre';
}
const screenEchasses = (commId) => screenInventaire('echasses', commId);
async function screenInventaire(kind, commId) {
  ech = echParK[kind]; K = INV_UI[kind];
  if (!(isBureau() || mesCommissions().includes(commId))) { location.hash = '#commissions'; return; }
  abonnerEch();
  const conf = ech.conf, d = ech.data, peut = gereMat() || mesCommissions().includes(commId);
  const fil = `<nav class="fil" aria-label="Fil d’Ariane"><a href="#commissions">🧩 Commissions</a> › <a href="#commissions/${esc(commId)}">${K.comm}</a> › ${K.page}</nav>`;
  if (!conf || !d) { layout(K.page, `${fil}<div class="vide">⏳ Chargement…</div>`, { back: true }); return; }
  const lien = conf.lien || d.lienUtilise || '';
  // Les costumes : la commission est retenue à la première visite de la présidence (pour donner l'accès à ses membres).
  if ((kind === 'costumes' || kind === 'costumesGarcon') && canTreso() && !conf.comm && !(echParK.costumes.conf || {}).comm) setDoc(doc(db, 'costumes', 'conf'), { comm: commId }, { merge: true }).catch(() => {});
  const lu = d.at ? new Date(d.at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const tete = choixCostume(kind, commId) + pageHead('Commission ' + K.comm, K.emoji, K.titre, K.intro + ' Le fichier Google Sheets et l’appli se mettent à jour l’un l’autre en 5 minutes au plus.',
    `<div class="row wrap">${lu ? `<span class="synchro">🔄 Lu le ${esc(lu)}</span>` : ''}${lien && (isPresidence() || (kind !== 'echasses' && canTreso())) ? `<a class="btn secondaire petit" href="${safeUrl(lien)}" target="_blank" rel="noopener noreferrer">Ouvrir le fichier ↗</a><button class="btn secondaire petit" id="ech-reglage">⚙️ Lien</button>` : ''}</div>`);
  const reglage = () => `<section class="bloc adh-reglage"><h3 class="bloc-titre">🔗 Relier le fichier des ${K.plur}</h3><ol class="adh-etapes">
      <li>Dans le fichier Google Sheets, bouton <b>Partager</b>, ajoutez en <b>Éditeur</b> :<br><code class="adh-sa">${COMPTE_SERVICE}</code> <button type="button" class="btn petit secondaire" data-action="adh-copier">📋 Copier</button></li>
      <li>Collez ici le lien du fichier (avec le bon onglet ouvert) :</li></ol>
    <form id="ech-lien" class="row wrap"><label class="field grow"><input name="lien" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(lien)}"></label><button class="btn">Enregistrer</button></form>
    <p class="muted">La liste arrive dans les 5 minutes.</p></section>`;
  const brancherLien = () => {
    const fl = document.getElementById('ech-lien');
    if (fl) fl.addEventListener('submit', (ev) => { ev.preventDefault(); safe(async () => {
      const l = adhT(new FormData(fl).get('lien'));
      if (!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]{20,}/.test(l)) { toast('Collez le lien d’un fichier Google Sheets'); return; }
      await setDoc(doc(db, K.coll, 'conf'), { lien: l, comm: commId, par: (state.profil && state.profil.nom) || '', le: serverTimestamp() });
      fermerFenetre(); toast('🔗 Lien enregistré : la liste arrive dans les 5 minutes');
    }); });
    document.querySelectorAll('[data-action="adh-copier"]').forEach((b) => b.addEventListener('click', () => { navigator.clipboard && navigator.clipboard.writeText(COMPTE_SERVICE).then(() => toast('📋 Adresse copiée')).catch(() => {}); }));
    const rg = document.getElementById('ech-reglage'); if (rg) rg.addEventListener('click', () => { fenetre('Fichier des ' + K.plur, reglage()); brancherLien(); });
  };
  if (!lien || !d.entetes) {
    layout(K.page, `${fil}${tete}${d.error && (lien || kind === 'costumesGarcon') ? `<div class="alerte">⚠️ ${esc(d.error)}</div>` : ''}${(lien || kind === 'costumesGarcon') && !d.error ? `<div class="vide">⏳ ${kind === 'costumesGarcon' && !lien ? 'L’onglet « Costume garçon » du fichier des costumes est créé et lu (moins de 5 minutes)…' : 'Le fichier est en cours de lecture (moins de 5 minutes)…'}</div>` : ''}${kind === 'costumesGarcon' && !lien ? '' : isPresidence() ? reglage() : `<div class="vide">${K.emoji} La présidence n’a pas encore relié le fichier des ${K.plur}.</div>`}`, { back: true });
    brancherLien(); return;
  }
  const c = echCols(d.entetes), opts = d.options || {};
  // Les demandes pas encore écrites dans le fichier s'affichent déjà.
  const attente = {}, ajouts = [];
  [...ech.ops].filter((o) => o.status === 'pending').sort((a, b) => String(a.at).localeCompare(String(b.at))).forEach((o) => { if (o.kind === 'add') ajouts.push(o); else (attente[o.row] = attente[o.row] || []).push(o); });
  const lignes = d.lignes.map((l) => { const v = [...l.v]; let sup = false; (attente[l.row] || []).forEach((o) => { if (o.kind === 'delete') sup = true; else Object.entries(o.cells || {}).forEach(([i, x]) => { v[i] = x; }); }); return { row: l.row, v, orig: l.v, sup, enCours: !!attente[l.row] }; });
  const nb = { dispo: 0, attribuee: 0, autre: 0 }; lignes.forEach((l) => { if (!l.sup) nb[echEtat(l.v, c)]++; });
  const filtres = [['tous', `${K.g('Toutes', 'Tous')} (${lignes.length})`], ['dispo', `🟢 Dispo (${nb.dispo})`], ['attribuee', `🔵 ${K.g('Attribuées', 'Attribués')} (${nb.attribuee})`], ...(nb.autre ? [['autre', `🛠️ Autres (${nb.autre})`]] : [])];
  if (!filtres.some((f) => f[0] === ech.filtre)) ech.filtre = 'tous';
  const tri = (a, b) => String(a.v[c.id]).localeCompare(String(b.v[c.id]), 'fr', { numeric: true });
  const vis = lignes.filter((l) => ech.filtre === 'tous' || echEtat(l.v, c) === ech.filtre).sort(tri);
  const ET = { dispo: ['🟢 Disponible', 'vert'], attribuee: [K.g('🔵 Attribuée', '🔵 Attribué'), 'bleu'], autre: ['🛠️', 'orange'] };
  const erreurs = ech.ops.filter((o) => o.status === 'erreur' && o.by === state.user.uid && Date.now() - toDate(o.faitLe || o.at) < 86400e3);
  layout(K.page, `${fil}${tete}
    ${d.error ? `<div class="alerte">⚠️ ${esc(d.error)}</div>` : ''}${erreurs.map((o) => `<div class="alerte">⚠️ ${esc(o.nom || 'Modification')} pas faite : ${esc(o.error || '')}</div>`).join('')}
    <div class="ech-tuiles"><button class="ech-tuile vert" data-ech-f="dispo"><b>${nb.dispo}</b><span>disponible${nb.dispo > 1 ? 's' : ''}</span></button><button class="ech-tuile bleu" data-ech-f="attribuee"><b>${nb.attribuee}</b><span>${K.g('attribuée', 'attribué')}${nb.attribuee > 1 ? 's' : ''}</span></button>${nb.autre ? `<button class="ech-tuile orange" data-ech-f="autre"><b>${nb.autre}</b><span>autre${nb.autre > 1 ? 's' : ''}</span></button>` : ''}</div>
    ${peut ? `<div class="row wrap"><button class="btn" id="ech-ajout">➕ Ajouter ${K.g('une', 'un')} ${K.un}</button></div>` : ''}
    <div class="chips">${filtres.map(([k, l]) => `<button class="leg ${ech.filtre === k ? 'on' : ''}" data-ech-f="${k}">${l}</button>`).join('')}</div>
    <label class="field recherche"><input id="ech-cherche" placeholder="🔎 Chercher un numéro, une personne…" value="${esc(ech.q)}" aria-label="Chercher"></label>
    ${ajouts.map((o) => `<div class="ech-carte attente"><span class="ech-num">➕</span><span class="grow"><b>${esc(o.nom || K.nouveau)}</b><span class="muted">⏳ Ajout dans le fichier (moins de 5 min)</span></span></div>`).join('')}
    <div class="ech-liste">${vis.map((l) => { const et = echEtat(l.v, c), [lib, coul] = ET[et], att = c.att >= 0 ? adhT(l.v[c.att]) : '';
      const autres = d.entetes.map((e, i) => [e, adhT(l.v[i]), i]).filter(([e, v, i]) => v && ![c.id, c.att, c.st].includes(i));
      return `<div class="ech-carte ${et}${l.sup ? ' sup' : ''}" data-q="${esc(l.v.join(' ').toLowerCase())}">
        <span class="ech-num">${esc(adhT(l.v[c.id]) || '?')}</span>
        <span class="grow"><span class="row wrap" style="gap:6px"><span class="bes-st ${coul}">${et === 'autre' ? lib + ' ' + esc(adhT(l.v[c.st])) : lib}</span>${l.enCours ? '<span class="muted">⏳ envoi au fichier…</span>' : ''}</span>
          ${att ? `<b class="ech-qui">👤 ${esc(att)}</b>` : ''}${autres.length ? `<span class="muted">${autres.map(([e, v]) => `${esc(e)} : ${esc(v)}`).join(' · ')}</span>` : ''}</span>
        ${peut && !l.sup ? `<span class="ech-actions">${c.att >= 0 ? (et === 'attribuee' ? `<button class="btn petit secondaire" data-ech-rendre="${l.row}">↩️ Rendre</button>` : et === 'dispo' ? `<button class="btn petit" data-ech-attr="${l.row}">👤 Attribuer</button>` : '') : ''}<button class="lien" data-ech-edit="${l.row}" aria-label="Modifier">✎</button></span>` : ''}
      </div>`; }).join('') || `<div class="vide">${K.aucun}</div>`}</div>`, { back: true });
  brancherLien();
  const parRow = Object.fromEntries(lignes.map((l) => [l.row, l]));
  const demander = (o) => addDoc(collection(db, K.ops), { ...o, by: state.user.uid, byName: (state.profil && state.profil.nom) || '', at: new Date().toISOString(), status: 'pending' });
  const optVal = (re, def) => ((opts[c.st] || []).find((x) => re.test(x)) || def);
  const nomL = (l) => K.Un + ' ' + (adhT(l.v[c.id]) || l.row);
  document.querySelectorAll('[data-ech-f]').forEach((b) => b.addEventListener('click', () => { ech.filtre = b.dataset.echF; render(); }));
  const ch = document.getElementById('ech-cherche');
  const sansAcc = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const filtrer = () => { const q = sansAcc(ch.value.trim()); ech.q = ch.value; document.querySelectorAll('.ech-liste .ech-carte').forEach((x) => { x.hidden = !!q && !q.split(/\s+/).every((m) => sansAcc(x.dataset.q || x.textContent).includes(m)); }); };
  ch.addEventListener('input', filtrer); if (ech.q) filtrer();
  document.querySelectorAll('[data-ech-rendre]').forEach((b) => b.addEventListener('click', () => safe(async () => {
    const l = parRow[b.dataset.echRendre], cells = { [c.att]: '' }; if (c.st >= 0) cells[c.st] = optVal(/dispo|libre/i, 'Disponible');
    await demander({ kind: 'set', row: l.row, expect: echCleLigne(l.orig), cells, nom: nomL(l) }); toast(`↩️ ${nomL(l)} ${K.g('rendue', 'rendu')} : de nouveau disponible`);
  })));
  document.querySelectorAll('[data-ech-attr]').forEach((b) => b.addEventListener('click', async () => {
    const l = parRow[b.dataset.echAttr], membres = (await loadMembres().catch(() => [])).sort((x, y) => (x.roles || []).includes(K.role) === (y.roles || []).includes(K.role) ? String(x.nom).localeCompare(String(y.nom), 'fr') : (y.roles || []).includes(K.role) - (x.roles || []).includes(K.role));
    fenetre(`👤 Attribuer : ${nomL(l)}`, `<form id="form-ech-attr" class="vue-col"><label class="field">À qui ?<input name="qui" list="ech-gens" required maxlength="80" placeholder="Choisissez ou tapez un nom"><datalist id="ech-gens">${membres.map((m) => `<option value="${esc(m.nom)}">${K.role && (m.roles || []).includes(K.role) ? '🦩 danseur échasses' : ''}</option>`).join('')}</datalist></label><button class="btn" type="submit">👤 Attribuer</button></form>`);
    document.getElementById('form-ech-attr').addEventListener('submit', (ev) => { ev.preventDefault(); const qui = adhT(new FormData(ev.target).get('qui')); if (!qui) return;
      safe(async () => { const cells = { [c.att]: qui }; if (c.st >= 0) cells[c.st] = optVal(/attrib|pr[êe]t/i, K.g('Attribuée', 'Attribué'));
        await demander({ kind: 'set', row: l.row, expect: echCleLigne(l.orig), cells, nom: nomL(l) }); fermerFenetre(); confettis(document.body); toast(`👤 ${nomL(l)} ${K.g('attribuée', 'attribué')} à ${qui}`); }); });
  }));
  const champ = (i, val) => { const e = d.entetes[i] || `Colonne ${i + 1}`, o = opts[i];
    return o && o.length ? `<label class="field">${esc(e)}<select name="c${i}"><option value="">—</option>${[...new Set([...(val ? [val] : []), ...o])].map((x) => `<option ${x === val ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`
      : `<label class="field">${esc(e)}<input name="c${i}" maxlength="300" value="${esc(val || '')}"${i === c.att ? ' list="ech-gens2"' : ''}></label>`; };
  const formEch = async (l) => {
    const n = d.entetes.length, membres = c.att >= 0 ? await loadMembres().catch(() => []) : [];
    fenetre(l ? `✎ ${nomL(l)}` : '➕ ' + K.nouveau, `<form id="form-ech" class="vue-col">${Array.from({ length: n }, (_, i) => i).filter((i) => adhT(d.entetes[i])).map((i) => champ(i, l ? adhT(l.v[i]) : '')).join('')}
      <datalist id="ech-gens2">${membres.map((m) => `<option value="${esc(m.nom)}">`).join('')}</datalist>
      <div class="row wrap"><button class="btn" type="submit">${l ? 'Enregistrer' : '➕ Ajouter au fichier'}</button>${l ? '<button class="btn danger" type="button" id="ech-suppr">🗑️ Supprimer</button>' : ''}</div><p class="muted">Écrit dans le fichier en moins de 5 minutes.</p></form>`);
    document.getElementById('form-ech').addEventListener('submit', (ev) => { ev.preventDefault(); const fd = new FormData(ev.target);
      safe(async () => {
        if (l) { const cells = {}; for (let i = 0; i < n; i++) { if (!fd.has('c' + i)) continue; const v = adhT(fd.get('c' + i)); if (v !== adhT(l.v[i])) cells[i] = v; }
          if (!Object.keys(cells).length) { fermerFenetre(); return; }
          await demander({ kind: 'set', row: l.row, expect: echCleLigne(l.orig), cells, nom: nomL(l) }); toast('✔ Modification envoyée au fichier');
        } else { const vals = Array.from({ length: n }, (_, i) => adhT(fd.get('c' + i))); if (!vals.some(Boolean)) { toast('Remplissez au moins une case'); return; }
          await demander({ kind: 'add', vals, nom: K.Un + ' ' + (vals[c.id] || '') }); toast('➕ Ajoutée au fichier dans moins de 5 minutes'); }
        fermerFenetre();
      }); });
    const s = document.getElementById('ech-suppr');
    if (s) s.addEventListener('click', () => { if (confirm(`Supprimer ${nomL(l)} de la liste ET du fichier ?`)) safe(async () => { await demander({ kind: 'delete', row: l.row, expect: echCleLigne(l.orig), nom: nomL(l) }); fermerFenetre(); toast('🗑️ Suppression envoyée au fichier'); }); });
  };
  document.querySelectorAll('[data-ech-edit]').forEach((b) => b.addEventListener('click', () => formEch(parRow[b.dataset.echEdit])));
  const aj = document.getElementById('ech-ajout'); if (aj) aj.addEventListener('click', () => formEch(null));
}

// ---------- Notifications sur téléphone (Firebase Cloud Messaging, gratuit) ----------
// Le téléphone s'inscrit ici ; la synchro (scripts/notifier.mjs) envoie une notification à chaque nouveau rendez-vous.
const notifPossible = () => 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
const estIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const estInstallee = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const notifEtat = () => (!notifPossible() ? (estIOS() && !estInstallee() ? 'ios' : 'impossible') : Notification.permission === 'granted' && localStorage.getItem('bergers-notif') ? 'ok' : Notification.permission === 'denied' ? 'refuse' : 'non');
async function activerNotifs(demander) {
  if (useEmulators || !notifPossible() || !(await messagingPossible().catch(() => false))) return 'impossible';
  if (Notification.permission === 'denied') return 'refuse';
  if (Notification.permission !== 'granted') {
    if (!demander) return 'non';
    const r = await Notification.requestPermission();
    if (r !== 'granted') return r === 'denied' ? 'refuse' : 'non';
  }
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const t = await getToken(getMessaging(app), { serviceWorkerRegistration: reg });
  if (!t) return 'impossible';
  await setDoc(doc(db, 'notifJetons', t), { uid: state.user.uid, jeton: t, le: serverTimestamp(), appareil: navigator.userAgent.slice(0, 120) });
  localStorage.setItem('bergers-notif', t);
  return 'ok';
}
// Notifications obligatoires (demande de Rémi) : à chaque ouverture, tant qu'elles ne sont pas activées, une fenêtre le demande.
// (Le navigateur exige que la personne touche « Autoriser » elle-même : on ne peut pas l'activer à sa place.)
function demanderNotifs() {
  if (voeux.ouverte()) { setTimeout(demanderNotifs, 3500); return; } // d'abord la carte de vœux et son feu d'artifice
  const e = notifEtat();
  if (e === 'ok' || e === 'impossible' || document.querySelector('.fenetre-fond')) return;
  fenetre('🔔 Notifications', `<div class="vue-col" style="gap:10px">${carteNotifs(false).replace('<h3 class="bloc-titre">🔔 Notifications</h3>', '')}</div>`);
}
function carteNotifs(accueil) {
  const e = notifEtat();
  if (accueil && (e === 'ok' || e === 'impossible')) return '';
  const txt = {
    ok: '✅ Ce téléphone reçoit une notification à chaque nouveau rendez-vous qui vous concerne.',
    non: 'Les notifications sont obligatoires pour tous les membres : vous recevez une notification sur ce téléphone à chaque nouvelle sortie, entraînement, événement ou convocation qui vous concerne, même appli fermée.',
    refuse: '⚠️ Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur (cadenas à côté de l’adresse), puis revenez ici.',
    ios: 'Sur iPhone : touchez <b>Partager</b> puis <b>« Sur l’écran d’accueil »</b>, ouvrez l’appli depuis la nouvelle icône, et activez les notifications ici.',
    impossible: 'Ce navigateur ne permet pas les notifications.'
  }[e];
  return `<section class="bloc carte-notifs"><h3 class="bloc-titre">🔔 Notifications</h3><p style="margin:0">${txt}</p>
    <div class="row wrap" style="gap:8px">${e === 'non' ? '<button class="btn petit" data-action="notifs-on">🔔 Activer les notifications</button>' : ''}${e === 'ok' && !accueil ? '<button class="btn petit secondaire" data-action="notifs-on">↻ Réinscrire ce téléphone</button>' : ''}</div></section>`;
}
function screenProfil() {
  const p = state.profil || {};
  layout('Profil', `
    <section class="carte-membre">
      ${p.photo ? `<img class="avatar xl" src="${safeUrl(p.photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar xl">${initiales(p.nom)}</span>`}
      <h2>${esc(p.nom || state.user.displayName || '')}</h2>
      <span class="muted">${esc(state.user.email)}</span>
      <div class="badges centre">${roleBadgesCourts(p.roles) || (isOwner() ? '<span class="role r-presidente"><i>🔑</i>Administrateur</span>' : '<span class="muted">Aucun rôle</span>')}</div>
    </section>
    <form class="card" id="form-profil">
      <strong class="card-titre">✏️ Mes informations</strong>
      <label class="field">Nom affiché<input name="nom" required maxlength="80" value="${esc(p.nom || '')}"></label>
      <label class="field">Téléphone<input name="telephone" type="tel" maxlength="20" value="${esc(p.telephone || '')}"></label>
      <button class="btn" type="submit">Enregistrer</button>
    </form>
    ${isParent() ? `<section class="card"><strong class="card-titre">👨‍👧 Mes enfants</strong>
      <p class="muted" style="margin:0">Ajoutez vos enfants ici : vous pourrez ensuite répondre pour eux aux événements, entraînements et sorties, et le moniteur les verra pour ses danses.</p>
      ${(p.enfants || []).map((en) => `<div class="enfant-ligne"><span class="grow">${en.categorie === 'echasses' ? '🦩 Échasses' : '💃 Au sol'} · <b>${esc(en.prenom)}</b></span><button class="nav-btn" data-action="enfant-suppr" data-id="${esc(en.id)}" aria-label="Retirer ${esc(en.prenom)}">✕</button></div>`).join('') || '<p class="muted" style="margin:0">Aucun enfant ajouté pour l’instant.</p>'}
      ${(p.enfants || []).length < 8 ? `<form id="form-enfant" class="vue-col"><div class="grid2"><input class="champ" name="prenom" required maxlength="40" placeholder="Prénom de l’enfant"><select class="champ" name="categorie"><option value="sol">💃 Danse au sol</option><option value="echasses">🦩 Danse sur échasses</option></select></div><button class="btn petit" type="submit">➕ Ajouter mon enfant</button></form>` : ''}
    </section>` : ''}
    ${carteNotifs(false)}
    <button class="btn danger" data-action="logout">Se déconnecter</button>
  `);
  const fe = document.getElementById('form-enfant');
  if (fe) fe.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(fe), prenom = String(fd.get('prenom') || '').trim();
    if (!prenom) return;
    const enfants = [...(p.enfants || []), { id: Math.random().toString(36).slice(2, 10), prenom, categorie: fd.get('categorie') === 'echasses' ? 'echasses' : 'sol' }];
    safe(async () => { await updateDoc(doc(db, 'users', state.user.uid), { enfants }); await loadProfil(); toast(`👧 ${prenom} est ajouté(e)`); render(); });
  });
  document.getElementById('form-profil').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    safe(async () => {
      await updateDoc(doc(db, 'users', state.user.uid), { nom: String(fd.get('nom')).trim(), telephone: String(fd.get('telephone') || '').trim() });
      await loadProfil();
      toast('Profil enregistré');
      render();
    });
  });
}

// ---------- Actions ----------
const actions = {
  login: () => safe(() => signInWithPopup(auth, new GoogleAuthProvider())),
  logout: () => safe(() => signOut(auth)),
  refresh: () => safe(async () => { await loadProfil(); render(); }),
  back: () => (history.length > 1 ? history.back() : (location.hash = '#accueil')),
  'open-event': (el) => { const x = el.dataset.id.startsWith('x~') && extParId(el.dataset.id); if (x) { ouvrirExt(x); return; } location.hash = '#evenement/' + el.dataset.id; },
  musiciens: (el) => safe(async () => {
    const id = el.dataset.id;
    if (String(id).startsWith('x~')) {
      const x = extParId(id);
      if (!x) return;
      const ref = doc(db, 'musiciens', x.key + '__' + x.gid);
      if (x.besoinMusiciens) await deleteDoc(ref);
      else await setDoc(ref, { titre: x.titre || '', lieu: x.lieu || '', description: (x.description || '').slice(0, 3000), debut: Timestamp.fromDate(toDate(x.debut)), fin: x.fin ? Timestamp.fromDate(toDate(x.fin)) : null, journee: !!x.journee, agenda: x.agenda || '', par: state.profil ? state.profil.nom : '', le: serverTimestamp() });
      x.besoinMusiciens = !x.besoinMusiciens;
      agendasExt.at = 0;
      fermerFenetre();
      toast(x.besoinMusiciens ? '🎵 Les musiciens voient maintenant ce rendez-vous' : '🎵 Demande de musiciens retirée');
    } else {
      const ref = doc(db, 'evenements', id);
      const s = await getDoc(ref);
      if (!s.exists()) return;
      const v = !s.data().besoinMusiciens;
      await updateDoc(ref, { besoinMusiciens: v, modifieLe: serverTimestamp(), modifiePar: state.profil ? state.profil.nom : '' });
      fermerFenetre();
      toast(v ? '🎵 Les musiciens voient maintenant ce rendez-vous' : '🎵 Demande de musiciens retirée');
    }
    render();
  }),
  'ext-editer': (el) => { const x = extParId(el.dataset.id); if (x) formExt(x); },
  'ext-ajouter': () => formExt(null),
  // Accueil (présidence) : un seul bouton, puis on choisit quoi et dans quel agenda.
  'ajout-rapide': async () => {
    const l = (await loadAgendasExt().catch(() => ({ liste: [] }))).liste.filter(peutModifierAgenda);
    fenetre('➕ J’ajoute…', `<form id="form-ajout" class="vue-col">
      <span class="muted">Quoi ?</span>
      <div class="chips">${[['entrainement', '👟 Un entraînement'], ['sortie', '🚌 Une sortie'], ['evenement', '🎉 Un événement'], ['reunion', '📣 Une réunion']].map(([k, t], i) => `<label class="check"><input type="radio" name="quoi" value="${k}" ${i === 0 ? 'checked' : ''}>${t}</label>`).join('')}</div>
      <label class="field">Dans quel agenda ?<select name="agenda"><option value="">📒 Agenda des Bergers (principal)</option>${l.map((a) => `<option value="${esc(a.key)}">📅 ${esc(a.nom)}</option>`).join('')}</select></label>
      <span class="muted">Une réunion avec convocation passe par le Secrétariat (lettre et réponses « je viens »). Pour un simple rendez-vous dans un agenda, choisissez l’agenda.</span>
      <button class="btn" type="submit">Continuer →</button></form>`);
    document.getElementById('form-ajout').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = Object.fromEntries(new FormData(ev.target).entries());
      fermerFenetre();
      if (v.quoi === 'reunion' && !v.agenda) { location.hash = '#convocations'; return; }
      if (v.agenda) { formExt(null, { key: v.agenda, titre: v.quoi === 'reunion' ? 'Réunion' : '' }); return; }
      location.hash = '#editer/nouveau-' + v.quoi;
    });
  },
  'ext-suppr': (el) => {
    const x = extParId(el.dataset.id);
    if (!x || !confirm(`Supprimer « ${x.titre} » de l’agenda ${x.agenda} ?`)) return;
    safe(async () => { await addDoc(collection(db, 'agendasOps'), { kind: 'delete', key: x.key, eventId: x.gid, titre: x.titre, status: 'pending', uid: state.user.uid, at: serverTimestamp() }); if (x.besoinMusiciens) await deleteDoc(doc(db, 'musiciens', x.key + '__' + x.gid)).catch(() => {}); masquerExt(x.id); fermerFenetre(); toast('🗑️ Supprimé : retiré de l’agenda Google d’ici 5 minutes'); render(); });
  },
  filtre: (el) => { agendaFiltre = el.dataset.id; render(); },
  vue: (el) => { agendaVue = el.dataset.v; localStorage.setItem('agendaVue', agendaVue); agendaJour = null; render(); },
  'cal-nav': (el) => {
    const d = Number(el.dataset.d);
    if (!d) agendaRef = new Date();
    else if (agendaVue === 'mois') agendaRef = new Date(agendaRef.getFullYear(), agendaRef.getMonth() + d, 1);
    else agendaRef = plusJours(agendaRef, 7 * d);
    agendaJour = null;
    render();
  },
  jour: (el) => { agendaJour = new Date(Number(el.dataset.jour)); render(); },
  passes: () => { agendaPasses = !agendaPasses; render(); },
  menu: () => document.body.classList.toggle('menu-ouvert'),
  fermer: () => fermerFenetre(),
  resume: (el) => {
    const k = el.dataset.k;
    const titres = { sortie: '🚌 Sorties à venir', entrainement: '👟 Entraînements ce mois-ci', evenement: '🎉 Événements à venir', repondre: '✋ Présences à confirmer', reunions: '📣 Réunions à venir' };
    if (k === 'reunions') {
      const l = resumes.reunions;
      fenetre(titres[k], l.length ? `<div class="resume-liste">${l.map((r) => { const d = toDate(r.debut); return `<div class="rdv t-reunion"><span class="rdv-d"><b>${d.getDate()}</b> ${esc(fmtMois(d))}</span><span class="rdv-t">${esc(r.titre)}${r.lieu ? `<small class="muted"> · ${esc(r.lieu)}</small>` : ''}</span><span class="rdv-h">${fmtHeure(d)}</span></div>`; }).join('')}</div><a class="btn petit secondaire" href="#bureau">Répondre dans l’Espace Bureau →</a>` : '<p class="muted">Aucune réunion prévue.</p>');
      return;
    }
    fenetre(titres[k] || 'Résumé', listeResume(resumes.listes[k] || []));
  },
  'tache-filtre': (el) => { projetFiltre = el.dataset.k; render(); },
  dupliquer: (el) => safe(() => duplication.ouvrir(el.dataset.id)),
  'tache-form': (el) => formTache(el.dataset.id ? tacheParId(el.dataset.id) : null),
  'tache-export': () => exporterTaches(),
  'tache-moi': (el) => safe(async () => { const t = tacheParId(el.dataset.id); if (!t) return; if (complet(t)) { toast('Désolé, c’est complet.'); return; } confettis(el); await majGens(t, state.user.uid, (state.profil && state.profil.nom) || '', true); toast('⭐ Merci, la tâche est pour vous !'); render(); }),
  'tache-retirer': (el) => safe(async () => { const t = tacheParId(el.dataset.id); if (!t) return; await majGens(t, el.dataset.u, '', false); render(); }),
  'tache-fait': (el) => safe(async () => { const t = tacheParId(el.dataset.id); if (!t) return; const fait = t.statut !== 'fait'; if (fait) confettis(el); await updateDoc(doc(db, 'taches', t.id), { statut: fait ? 'fait' : 'a_faire', majLe: serverTimestamp() }); render(); }),
  'tache-cours': (el) => safe(async () => { const t = tacheParId(el.dataset.id); if (!t) return; await updateDoc(doc(db, 'taches', t.id), { statut: t.statut === 'en_cours' ? 'a_faire' : 'en_cours', majLe: serverTimestamp() }); render(); }),
  'tache-suppr': (el) => { if (confirm('Supprimer cette tâche ?')) safe(async () => { await deleteDoc(doc(db, 'taches', el.dataset.id)); fermerFenetre(); render(); }); },
  'tache-ajout-pers': (el) => {
    const t = tacheParId(el.dataset.id), membres = (resumes.projet || {}).membres || [];
    if (!t) return;
    fenetre('👤 Ajouter quelqu’un', `<div class="liste">${membres.filter((m) => !gensDe(t).includes(m.id)).map((m) => `<button class="item" data-action="tache-ajout-choix" data-id="${esc(t.id)}" data-u="${esc(m.id)}"><span class="grow">${esc(m.nom)}</span><span>＋</span></button>`).join('') || '<p class="muted">Tout le monde est déjà dessus.</p>'}</div>`);
  },
  'tache-ajout-choix': (el) => safe(async () => { const t = tacheParId(el.dataset.id), m = ((resumes.projet || {}).membres || []).find((x) => x.id === el.dataset.u); if (!t || !m) return; await majGens(t, m.id, m.nom, true); fermerFenetre(); toast(`📋 ${m.nom} est prévenu(e) d’ici 5 minutes`); render(); }),
  'resume-evt': (el) => {
    const e = resumes.evts[el.dataset.id] || extParId(el.dataset.id);
    if (e && e.externe) { ouvrirExt(e); return; }
    if (!e) { location.hash = '#evenement/' + el.dataset.id; return; }
    fenetre(`${TYPE_EMOJI[e.type] || ''} ${TYPES[e.type] || 'Événement'}`, resumeEvt(e));
  },
  'enfant-danse': (el) => safe(() => modifierEnfant(el.dataset, { categorie: el.dataset.v }, (en) => `${DANSE_ENF[el.dataset.v][0]} ${en.prenom} : ${DANSE_ENF[el.dataset.v][1].toLowerCase()}, réponses gardées`)),
  'enfant-musicien': (el) => safe(() => modifierEnfant(el.dataset, { musicien: el.dataset.v === '1' }, (en) => `🎵 ${en.prenom} ${el.dataset.v === '1' ? 'est aussi dans les musiciens' : 'n’est plus dans les musiciens'}`)),
  surnom: (el) => safe(async () => {
    const { uid } = el.dataset, membres = await loadMembres(), m = membres.find((x) => x.id === uid);
    if (!m) { toast('Ce membre n’est plus dans la liste.'); render(); return; }
    fenetre('🏷️ Surnom', `<form id="form-surnom" class="vue-col">
      <p style="margin:0"><b>${esc(m.nom)}</b></p>
      <label class="field">Surnom<input name="surnom" maxlength="${SURNOM_MAX}" value="${esc(m.surnom || '')}" autocomplete="off" placeholder="ex. Titi"></label>
      <p class="muted" style="margin:0">Il remplace le nom complet sur les programmes du moniteur et leurs PDF. Laissez vide pour garder le nom complet.</p>
      <button class="btn" type="submit">Enregistrer</button></form>`);
    document.getElementById('form-surnom').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const surnom = String(new FormData(ev.target).get('surnom') || '').trim().replace(/\s+/g, ' ');
      // Deux personnes avec le même surnom seraient impossibles à distinguer sur le programme.
      const pris = surnom && membres.find((x) => x.id !== uid && String(x.surnom || '').toLowerCase() === surnom.toLowerCase());
      if (pris) { toast(`« ${surnom} » est déjà le surnom de ${pris.nom}.`); return; }
      safe(async () => {
        await updateDoc(doc(db, 'users', uid), { surnom });
        if (uid === state.user.uid) await loadProfil();
        // Mise à jour sur place : un membre peut être dans plusieurs groupes.
        document.querySelectorAll(`[data-surnom-de="${CSS.escape(uid)}"]`).forEach((x) => { x.innerHTML = libSurnom({ surnom }); });
        fermerFenetre();
        toast(surnom ? `🏷️ ${m.nom} : « ${surnom} »` : `🏷️ ${m.nom} : nom complet`);
      });
    });
  }),
  'enfant-suppr': (el) => { const p = state.profil || {}, en = (p.enfants || []).find((x) => x.id === el.dataset.id); if (en && confirm(`Retirer ${en.prenom} de vos enfants ?`)) safe(async () => { await updateDoc(doc(db, 'users', state.user.uid), { enfants: (p.enfants || []).filter((x) => x.id !== en.id) }); await loadProfil(); render(); }); },
  repondre: (el) => safe(async () => {
    if (verrouille(el.dataset.id)) { toast(MSG_VERROU); return; }
    if (el.dataset.rep === 'oui') confettis(el);
    // Famille (parent + enfants) : la fenêtre reste ouverte pour répondre pour chacun à la suite (Rémi, 20 déc.).
    const resteOuverte = mesEnfants().length > 0 && !!el.closest('.fenetre');
    if (resteOuverte) {
      const g = el.closest('.pres-rapide');
      if (g) g.querySelectorAll('.pr').forEach((b) => { const on = b === el; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    } else fermerFenetre();
    const en = el.dataset.enfant && mesEnfants().find((x) => x.id === el.dataset.enfant);
    if (en) {
      toast(el.dataset.rep === 'oui' ? `✅ C’est noté, ${en.prenom} vient !` : `❌ Noté : ${en.prenom} ne vient pas`);
      journaliser('presence', el.dataset.id, el.dataset.rep === 'oui', en.prenom);
      await setDoc(presDoc(el.dataset.id, cleEnfant(en)), { reponse: el.dataset.rep, categorie: en.categorie === 'echasses' ? 'echasses' : 'sol', nom: en.prenom + ' (enfant de ' + ((state.profil && state.profil.nom) || '') + ')', parent: state.user.uid, enfant: true, le: serverTimestamp() });
      render(); return;
    }
    toast(el.dataset.rep === 'oui' ? '✅ C’est noté, vous venez !' : '❌ Noté : vous ne venez pas');
    journaliser('presence', el.dataset.id, el.dataset.rep === 'oui');
    await setDoc(presDoc(el.dataset.id, state.user.uid), {
      reponse: el.dataset.rep, categorie: maCat(evtDe(el.dataset.id)), nom: state.profil ? state.profil.nom : '', le: serverTimestamp()
    });
    render();
  }),
  'repondre-famille': (el) => safe(async () => {
    if (verrouille(el.dataset.id)) { toast(MSG_VERROU); return; }
    const id = el.dataset.id, oui = el.dataset.rep === 'oui', l = mesEnfants().filter((en) => concerneDanse(evtDe(id), en.categorie));
    if (oui) confettis(el);
    fermerFenetre();
    const ecr = l.map((en) => { journaliser('presence', id, oui, en.prenom); return setDoc(presDoc(id, cleEnfant(en)), { reponse: el.dataset.rep, categorie: en.categorie === 'echasses' ? 'echasses' : 'sol', nom: en.prenom + ' (enfant de ' + ((state.profil && state.profil.nom) || '') + ')', parent: state.user.uid, enfant: true, le: serverTimestamp() }); });
    if (el.dataset.moi === '1') { journaliser('presence', id, oui); ecr.push(setDoc(presDoc(id, state.user.uid), { reponse: el.dataset.rep, categorie: maCat(evtDe(id)), nom: state.profil ? state.profil.nom : '', le: serverTimestamp() })); }
    await Promise.all(ecr);
    toast(oui ? `✅ C’est noté pour tout le monde (${ecr.length}) !` : `❌ Noté : personne ne vient (${ecr.length})`);
    render();
  }),
  tache: (el) => safe(async () => {
    const ref = doc(db, 'evenements', el.dataset.id, 'benevoles', state.user.uid);
    const s = await getDoc(ref);
    const cur = (s.exists() && s.data().taches) || [];
    const i = Number(el.dataset.i);
    const taches = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i];
    if (!cur.includes(i)) confettis(el);
    await setDoc(ref, { taches, nom: state.profil ? state.profil.nom : '' });
    render();
  }),
  'del-event': (el) => { if (confirm('Supprimer cet événement ? Il sera aussi retiré de l’agenda Google.')) safe(async () => { await deleteDoc(doc(db, 'evenements', el.dataset.id)); fermerFenetre(); toast('🗑️ Supprimé : retiré de l’agenda Google d’ici 5 minutes'); if (location.hash.startsWith('#evenement')) location.hash = '#agenda'; else render(); }); },
  reunion: (el) => safe(async () => {
    if (el.dataset.v === '1') confettis(el);
    journaliser('reunion', el.dataset.id, el.dataset.v === '1');
    await setDoc(doc(db, 'reunions', el.dataset.id, 'reponses', state.user.uid), { vient: el.dataset.v === '1', nom: state.profil ? state.profil.nom : '' });
    render();
  }),
  'notifs-on': () => safe(async () => {
    const r = await activerNotifs(true);
    toast(r === 'ok' ? '🔔 Notifications activées sur ce téléphone' : r === 'refuse' ? '⚠️ Notifications refusées : autorisez-les dans les réglages du navigateur' : r === 'non' ? 'Notifications pas activées' : 'Ce téléphone ne permet pas les notifications');
    render();
  }),
  'part-maj': () => remplirParticipation(true),
  'part-saison': (el) => { partSaison = new Date(Number(el.dataset.y), 8, 1); remplirParticipation(); },
  'part-extraire': () => extraireParticipation(),
  'part-csv': () => telechargerParticipation(),
  'part-sources': () => safe(async () => {
    const sources = String(document.getElementById('part-sources').value || '').split(/\s+/).map((x) => x.trim()).filter((x) => /docs\.google\.com\/spreadsheets\/d\//.test(x) || /^[A-Za-z0-9_-]{25,}$/.test(x)).slice(0, 10);
    await setDoc(doc(db, 'presidence', 'archives'), { sources }, { merge: true });
    toast(`📁 ${sources.length} fichier${sources.length > 1 ? 's' : ''} enregistré${sources.length > 1 ? 's' : ''} : copie d’ici 5 à 10 minutes`);
  }),
  'cv-drive': (el) => safe(async () => {
    const r = (resumes.reunionsParId || {})[el.dataset.id];
    if (!r || !r.lettre) return;
    await updateDoc(doc(db, 'reunions', r.id), { pdf: await cvPdf(lettreDeReunion(r), r.lettre.faiteLe ? new Date(r.lettre.faiteLe) : null) });
    toast('📁 Le PDF arrive dans le Drive d’ici 5 minutes');
    render();
  }),
  'voir-lettre': (el) => voirLettre((resumes.reunionsParId || {})[el.dataset.id]),
  'treso-tab': (el) => { treso.tab = el.dataset.k; render(); },
  'treso-ev': (el) => { Object.assign(treso, { tab: 'ops', ev: el.dataset.ev, q: '', bud: '', cpt: '', sens: '' }); render(); },
  'treso-effacer': () => { Object.assign(treso, { q: '', ev: '', bud: '', cpt: '', sens: '' }); render(); },
  'treso-form': (el) => formTreso(null, el.dataset.sens),
  'treso-op': (el) => { const o = trOps().find((x) => x.row === Number(el.dataset.row)); if (o) formTreso(o); },
  'del-reunion': (el) => { if (confirm('Supprimer cette réunion ?')) safe(async () => { await deleteDoc(doc(db, 'reunions', el.dataset.id)); toast('Réunion supprimée'); render(); }); },
  refuser: (el) => { if (confirm('Confirmer ?')) safe(async () => { await updateDoc(doc(db, 'users', el.dataset.id), { statut: 'refuse', roles: [] }); toast('Accès retiré'); history.back(); }); }
};
document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-action]');
  if (!el || el.tagName === 'INPUT') return;
  const fn = actions[el.dataset.action];
  if (fn) { ev.preventDefault(); fn(el); }
});

// ---------- Routeur ----------
let renderSeq = 0;
// ---------- Thèmes de saison (demande de Rémi) ----------
// Noël (1er → 31 déc.) : neige ; Nouvel An (1er → 11 janv.) : carte de vœux et feu d'artifice (src/voeux.js) ; Pâques (une semaine avant → une semaine après) ; été (21 juin → 31 août) ; Halloween (20 oct. → 2 nov.).
// En dehors de ces périodes : rien. Aperçu possible avec ?theme=noel|nouvelan|paques|ete|halloween dans l'adresse.
function datePaques(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31), jour = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, mois - 1, jour);
}
const THEMES = {
  noel: { motifs: [], neige: true, message: '🎄 Joyeuses fêtes !' },
  nouvelan: { motifs: [], message: '🎆 Bonne année !' },
  paques: { motifs: ['🥚', '🐣', '🌷', '🐰', '🌼'], message: '🐣 Joyeuses Pâques !' },
  ete: { motifs: ['☀️', '🌻', '🏖️', '🍉', '🌴'], message: '☀️ Bel été !' },
  halloween: { motifs: ['🎃', '🦇', '👻', '🕸️', '🍬'], message: '🎃 Joyeux Halloween !' }
};
function themeDuJour(d = new Date()) {
  const forcé = new URLSearchParams(location.search).get('theme');
  if (forcé && THEMES[forcé]) return forcé;
  const m = d.getMonth(), j = d.getDate(), y = d.getFullYear();
  if (m === 11) return 'noel';
  if (periodeVoeux(d)) return 'nouvelan';
  const p = datePaques(y), ecart = (d - p) / 86400e3;
  if (ecart >= -7 && ecart <= 8) return 'paques';
  if ((m === 5 && j >= 21) || m === 6 || m === 7) return 'ete';
  if ((m === 9 && j >= 20) || (m === 10 && j <= 2)) return 'halloween';
  return '';
}
function appliquerTheme() {
  const t = themeDuJour();
  Object.keys(THEMES).forEach((k) => document.body.classList.toggle('theme-' + k, k === t));
  document.querySelectorAll('.saison').forEach((x) => { if (x.dataset.t !== t) x.remove(); });
  const th = THEMES[t];
  if (!th || !(th.neige || th.motifs.length) || document.querySelector('.saison')) return;
  const calque = document.createElement('div');
  calque.className = 'saison saison-' + t; calque.dataset.t = t; calque.setAttribute('aria-hidden', 'true');
  const n = th.neige ? 90 : 16;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('span');
    if (th.neige) {
      // De la vraie neige : de petites boules blanches, floues et de tailles variées (demande de Rémi).
      const t = (2 + Math.random() * 6).toFixed(1) + 'px';
      s.className = 'boule'; s.style.width = t; s.style.height = t;
    } else s.textContent = th.motifs[i % th.motifs.length];
    s.style.left = (Math.random() * 100).toFixed(1) + 'vw';
    if (!th.neige) s.style.fontSize = (14 + Math.random() * 12).toFixed(0) + 'px';
    s.style.animationDuration = (th.neige ? 9 + Math.random() * 10 : 12 + Math.random() * 12).toFixed(1) + 's';
    s.style.animationDelay = (-Math.random() * 20).toFixed(1) + 's';
    s.style.setProperty('--derive', ((Math.random() - 0.5) * 80).toFixed(0) + 'px');
    s.style.opacity = (th.neige ? 0.55 + Math.random() * 0.4 : 0.5 + Math.random() * 0.35).toFixed(2);
    calque.appendChild(s);
  }
  document.body.appendChild(calque);
}
const messageSaison = () => { const t = themeDuJour(); return t && t !== 'noel' && t !== 'nouvelan' ? `<span class="msg-saison">${THEMES[t].message}</span>` : ''; };
// Noël (demande de Rémi) : guirlande de houx et boules autour de l'encart, « Joyeuses fêtes » en haut qui coupe la guirlande.
const decorSaison = () => (themeDuJour() === 'noel' ? `<div class="guirlande" aria-hidden="true"></div><span class="guirlande-titre">🎄 ${esc(THEMES.noel.message.replace(/^\S+\s*/, ''))} 🎁</span>` :
  themeDuJour() === 'nouvelan' ? `<span class="guirlande-titre nouvelan-titre">🎆 Bonne année ${anneeVoeux()} ! 🎆</span>` : '');
const voeux = creerVoeux({ actif: () => themeDuJour() === 'nouvelan' && !!state.user && isActive() });
// ---------- Caisses des événements (src/caisse.js) ----------
const caisse = creerCaisse({ db, state, esc, toast, safe, fenetre, fermerFenetre, layout, pageHead, canTreso, loadMembres, trouverProjet, toDate, proposerPdf });
const duplication = creerDuplication({ db, state, esc, toast, safe, fenetre, fermerFenetre, toDate, loadEvents, loadTaches, loadBesoins, typeDe, canAgenda, canTreso, gereBes });
const idees = creerIdees({ db, state, esc, toast, safe, fenetre, fermerFenetre, layout, pageHead, confettis, toDate, chargerCommEvt, isBureau, isPresidence, mesCommissions });
async function render() {
  appliquerTheme();
  const seq = ++renderSeq;
  if (state.loading) return;
  if (!state.user) { screenLogin(); return; }
  if (!isActive()) { screenAttente(); return; }
  const [route, param] = (location.hash || '#accueil').slice(1).split('/');
  try {
    const screens = {
      accueil: screenAccueil, agenda: screenAgenda, evenement: () => screenEvenement(param), evenements: screenEvenements, projet: () => screenProjet(param), editer: () => screenEditer(param),
      membres: screenMembres, roles: () => screenRoles(param), bureau: () => screenBureau(param), cotisations: screenCotisations, adherents: screenAdherents, echasses: () => screenEchasses(param), costumes: () => screenInventaire('costumes', param), 'costumes-garcon': () => screenInventaire('costumesGarcon', param), vetements: () => screenVetements(param), analyse: screenAnalyse, tresorerie: screenTresorerie, caisses: () => caisse.screenCaisses(param), caisse: () => caisse.screenCaisse(param), profil: screenProfil,
      entraineur: () => screenEntraineur(param), convocations: screenConvocations, contrats: screenContrats, memo: () => screenMemo(param), commissions: () => screenCommissions(param), idees: () => idees.screenIdees()
    };
    if (seq !== renderSeq) return;
    await (screens[route] || screenAccueil)();
    if (seq === renderSeq && (route === 'accueil' || !screens[route])) voeux.montrer();
  } catch (e) {
    console.error(e);
    layout('Erreur', `<div class="alerte">Impossible de charger cette page (${esc(e.code || e.message)}).</div>`);
  }
}
window.addEventListener('hashchange', render);

async function loadProfil() {
  const ref = doc(db, 'users', state.user.uid);
  let s = await getDoc(ref);
  if (!s.exists()) {
    const owner = isOwner();
    await setDoc(ref, {
      nom: state.user.displayName || state.user.email, email: state.user.email, photo: state.user.photoURL || '',
      statut: owner ? 'actif' : 'en_attente', roles: owner ? ['presidente'] : [], creeLe: serverTimestamp()
    });
    s = await getDoc(ref);
  }
  state.profil = s.data();
}

onAuthStateChanged(auth, async (user) => {
  state.user = user;
  state.profil = null;
  state.loading = true;
  if (user) {
    try { await loadProfil(); if (state.profil && state.profil.statut === 'actif' && notifPossible() && Notification.permission === 'granted') activerNotifs(false).catch(() => {}); else if (state.profil && state.profil.statut === 'actif') setTimeout(demanderNotifs, 1200); } catch (e) { console.error(e); state.loading = false; screenLogin('Connexion impossible : ' + (e.code || e.message)); return; }
  }
  state.loading = false;
  render();
  if (user && isActive()) caisse.viderFile();
  if (user) setTimeout(() => { const r = (location.hash || '#accueil').slice(1).split('/')[0] || 'accueil'; compter('pages', PAGES_NOM[r] ? r : 'accueil'); }, 1500);
});
