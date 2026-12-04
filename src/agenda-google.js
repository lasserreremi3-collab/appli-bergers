// Synchronisation avec l'agenda Google des Bergers (gratuit, sans serveur).
// Seuls les membres du bureau synchronisent : ils doivent avoir le droit de modifier
// l'agenda Google des Bergers (partage « Apporter des modifications aux événements »).
import { GoogleAuthProvider, reauthenticateWithPopup } from 'firebase/auth';
import { collection, getDocs, addDoc, updateDoc, doc, Timestamp, serverTimestamp } from 'firebase/firestore';

const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const API = 'https://www.googleapis.com/calendar/v3/calendars/';
const APP_URL = 'https://bergers-du-seignanx.web.app/#evenement/';
const LABELS = { sortie: 'Sortie', entrainement: 'Entraînement', evenement: 'Événement' };
const EMOJI = { sortie: '🚌', entrainement: '👟', evenement: '🎉' };

let jeton = null;
let expire = 0;
let calId = '';
let ctx = null;

export function initAgendaGoogle({ auth, db, calendarId }) {
  ctx = { auth, db };
  calId = calendarId;
  try {
    const s = JSON.parse(sessionStorage.getItem('gcal') || 'null');
    if (s && s.expire > Date.now()) { jeton = s.jeton; expire = s.expire; }
  } catch (e) { /* rien */ }
}

export const agendaConnecte = () => !!jeton && Date.now() < expire;

// Ouvre la fenêtre Google : à appeler directement depuis un clic.
export async function connecterAgenda() {
  if (agendaConnecte()) return jeton;
  const p = new GoogleAuthProvider();
  p.addScope(SCOPE);
  p.setCustomParameters({ login_hint: ctx.auth.currentUser.email });
  const r = await reauthenticateWithPopup(ctx.auth.currentUser, p);
  const cred = GoogleAuthProvider.credentialFromResult(r);
  if (!cred || !cred.accessToken) throw new Error('Autorisation Google refusée');
  jeton = cred.accessToken;
  expire = Date.now() + 50 * 60e3;
  try { sessionStorage.setItem('gcal', JSON.stringify({ jeton, expire })); } catch (e) { /* rien */ }
  return jeton;
}

async function api(method, chemin, corps) {
  if (!agendaConnecte()) throw new Error('Agenda Google non connecté');
  const r = await fetch(API + encodeURIComponent(calId) + '/events' + chemin, {
    method,
    headers: { Authorization: 'Bearer ' + jeton, 'Content-Type': 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined
  });
  if (r.status === 401) { jeton = null; sessionStorage.removeItem('gcal'); throw new Error('Connexion Google expirée, reconnectez l’agenda'); }
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error((j.error && j.error.message) || 'Erreur Google ' + r.status);
    err.status = r.status;
    throw err;
  }
  return j;
}

const versDate = (ts) => (ts && ts.toDate ? ts.toDate() : ts ? new Date(ts) : null);

function versGoogle(id, e) {
  const debut = versDate(e.debut);
  const fin = versDate(e.fin) || new Date(debut.getTime() + 2 * 3600e3);
  const lignes = [
    `${EMOJI[e.type] || ''} ${LABELS[e.type] || 'Événement'} des Bergers du Seignanx`,
    e.rdv ? 'Rendez-vous : ' + e.rdv : '',
    e.tenue ? 'Tenue : ' + e.tenue : '',
    e.description || '',
    '',
    'Je réponds dans l’appli : ' + APP_URL + id
  ].filter((l, i, a) => l || (i > 0 && a[i - 1]));
  const g = {
    summary: `${EMOJI[e.type] || ''} ${e.titre}`.trim(),
    location: e.lieu || '',
    description: lignes.join('\n'),
    extendedProperties: { private: { bergersId: id } }
  };
  if (e.journee) {
    const j = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    g.start = { date: j(debut) };
    g.end = { date: j(new Date(Math.max(fin.getTime(), debut.getTime() + 86400e3))) };
  } else {
    g.start = { dateTime: debut.toISOString(), timeZone: 'Europe/Paris' };
    g.end = { dateTime: fin.toISOString(), timeZone: 'Europe/Paris' };
  }
  return g;
}

// Envoie un événement de l'appli vers l'agenda Google (création ou mise à jour).
export async function envoyerVersGoogle(id, e) {
  const corps = versGoogle(id, e);
  if (e.googleId) {
    try { await api('PATCH', '/' + encodeURIComponent(e.googleId), corps); return e.googleId; } catch (err) { if (err.status !== 404 && err.status !== 410) throw err; }
  }
  const cree = await api('POST', '', corps);
  await updateDoc(doc(ctx.db, 'evenements', id), { googleId: cree.id });
  return cree.id;
}

export async function supprimerDeGoogle(e) {
  if (!e.googleId) return;
  try { await api('DELETE', '/' + encodeURIComponent(e.googleId)); } catch (err) { if (err.status !== 404 && err.status !== 410) throw err; }
}

function devinerType(titre) {
  const t = titre.toLowerCase();
  if (/entra[iî]nement|r[ée]p[ée]t|cours/.test(t)) return 'entrainement';
  if (/sortie|d[ée]fil[ée]|f[êe]te|festival|march[ée]|animation|spectacle|prestation/.test(t)) return 'sortie';
  return 'evenement';
}

// Synchronisation complète dans les deux sens (une seule à la fois).
let enCours = null;
export function synchroniser(nomAuteur) {
  if (!enCours) enCours = synchro(nomAuteur).finally(() => { enCours = null; });
  return enCours;
}
async function synchro(nomAuteur) {
  const snap = await getDocs(collection(ctx.db, 'evenements'));
  const evts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const parGoogleId = new Map(evts.filter((e) => e.googleId).map((e) => [e.googleId, e]));
  const maintenant = Date.now();
  let envoyes = 0, importes = 0, misAJour = 0;

  // 1. Appli → Google : les événements à venir pas encore dans l'agenda.
  for (const e of evts) {
    const d = versDate(e.debut);
    if (!e.googleId && d && d.getTime() > maintenant - 86400e3) {
      e.googleId = await envoyerVersGoogle(e.id, e);
      parGoogleId.set(e.googleId, e);
      envoyes++;
    }
  }

  // 2. Google → appli : les événements des 12 prochains mois.
  const params = new URLSearchParams({
    timeMin: new Date(maintenant - 86400e3).toISOString(),
    timeMax: new Date(maintenant + 365 * 86400e3).toISOString(),
    singleEvents: 'true', orderBy: 'startTime', maxResults: '250'
  });
  const res = await api('GET', '?' + params.toString());
  for (const g of res.items || []) {
    if (g.status === 'cancelled' || !g.start) continue;
    const journee = !!g.start.date;
    const debut = journee ? new Date(g.start.date + 'T00:00:00') : new Date(g.start.dateTime);
    const fin = g.end ? (journee ? new Date(new Date(g.end.date + 'T00:00:00').getTime() - 60e3) : new Date(g.end.dateTime)) : null;
    const titre = String(g.summary || 'Sans titre').replace(/^[🚌👟🎉]\s*/u, '').slice(0, 120);
    const lieu = String(g.location || '').slice(0, 200);
    const existant = parGoogleId.get(g.id);
    if (existant) {
      // Une modification faite dans Google Agenda revient dans l'appli.
      const avant = versDate(existant.debut);
      if (existant.titre !== titre || (lieu && existant.lieu !== lieu) || !avant || avant.getTime() !== debut.getTime()) {
        await updateDoc(doc(ctx.db, 'evenements', existant.id), {
          titre, lieu: lieu || existant.lieu || '', debut: Timestamp.fromDate(debut), fin: fin ? Timestamp.fromDate(fin) : null,
          journee, modifieLe: serverTimestamp(), modifiePar: 'Google Agenda'
        });
        misAJour++;
      }
      continue;
    }
    const prive = g.extendedProperties && g.extendedProperties.private;
    if (prive && prive.bergersId) continue; // créé par l'appli, puis supprimé dans l'appli
    await addDoc(collection(ctx.db, 'evenements'), {
      type: devinerType(titre), titre, lieu, rdv: '', tenue: '', description: String(g.description || '').slice(0, 2000),
      debut: Timestamp.fromDate(debut), fin: fin ? Timestamp.fromDate(fin) : null, journee,
      besoinEchasses: 0, besoinSol: 0, taches: [], googleId: g.id,
      modifieLe: serverTimestamp(), modifiePar: nomAuteur || 'Google Agenda'
    });
    importes++;
  }
  try { localStorage.setItem('gcal-derniere', String(Date.now())); } catch (e) { /* rien */ }
  return { envoyes, importes, misAJour };
}

export const derniereSynchro = () => Number(localStorage.getItem('gcal-derniere') || 0);
