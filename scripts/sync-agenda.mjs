// Synchronisation automatique entre l'appli (Firestore) et l'agenda Google des Bergers.
// Lancée toutes les 30 minutes par GitHub Actions (.github/workflows/sync-agenda.yml), gratuitement.
// Le compte de service Firebase doit avoir le droit « Apporter des modifications aux événements »
// sur l'agenda Google des Bergers.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';

process.env.TZ = process.env.TZ || 'Europe/Paris';

const CAL = process.env.CALENDAR_ID || 'lesbergersduseignanx@gmail.com';
const BASE = process.env.CALENDAR_API_BASE || 'https://www.googleapis.com/calendar/v3';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
const APP_URL = 'https://bergers-du-seignanx.web.app/#evenement/';
const LABELS = { sortie: 'Sortie', entrainement: 'Entraînement', evenement: 'Événement' };
const EMOJI = { sortie: '🚌', entrainement: '👟', evenement: '🎉' };

initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.CALENDAR_FAKE_TOKEN || null;
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/calendar.events'] });
  const t = await (await auth.getClient()).getAccessToken();
  jeton = t.token;
  return jeton;
}

async function api(method, chemin, corps) {
  const r = await fetch(`${BASE}/calendars/${encodeURIComponent(CAL)}/events${chemin}`, {
    method,
    headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined
  });
  if (r.status === 204) return null;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(`Google Agenda ${method} ${r.status} : ${(j.error && j.error.message) || ''}`);
    err.status = r.status;
    throw err;
  }
  return j;
}

const versDate = (ts) => (ts && ts.toDate ? ts.toDate() : ts ? new Date(ts) : null);
const jour = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function versGoogle(id, e) {
  const debut = versDate(e.debut);
  const fin = versDate(e.fin) || new Date(debut.getTime() + 2 * 3600e3);
  const lignes = [
    `${EMOJI[e.type] || ''} ${LABELS[e.type] || 'Événement'} des Bergers du Seignanx`,
    e.rdv ? 'Rendez-vous : ' + e.rdv : '',
    e.tenue ? 'Tenue : ' + e.tenue : '',
    e.description || '',
    'Je réponds dans l’appli : ' + APP_URL + id
  ].filter(Boolean);
  const g = {
    summary: `${EMOJI[e.type] || ''} ${e.titre || ''}`.trim(),
    location: e.lieu || '',
    description: lignes.join('\n\n'),
    extendedProperties: { private: { bergersId: id } }
  };
  if (e.journee) {
    g.start = { date: jour(debut) };
    g.end = { date: jour(new Date(Math.max(fin.getTime(), debut.getTime()) + 86400e3)) };
  } else {
    g.start = { dateTime: debut.toISOString(), timeZone: 'Europe/Paris' };
    g.end = { dateTime: (fin > debut ? fin : new Date(debut.getTime() + 2 * 3600e3)).toISOString(), timeZone: 'Europe/Paris' };
  }
  return g;
}

function depuisGoogle(g) {
  const journee = !!g.start.date;
  const debut = journee ? new Date(g.start.date + 'T00:00:00') : new Date(g.start.dateTime);
  let fin = null;
  if (g.end) fin = journee ? new Date(new Date(g.end.date + 'T00:00:00').getTime() - 60e3) : new Date(g.end.dateTime);
  return {
    titre: String(g.summary || 'Sans titre').replace(/^(🚌|👟|🎉)\s*/u, '').slice(0, 120),
    lieu: String(g.location || '').slice(0, 200),
    debut: Timestamp.fromDate(debut),
    fin: fin ? Timestamp.fromDate(fin) : null,
    journee
  };
}

function devinerType(titre) {
  const t = titre.toLowerCase();
  if (/entra[iî]nement|r[ée]p[ée]t|cours/.test(t)) return 'entrainement';
  if (/sortie|d[ée]fil[ée]|f[êe]te|festival|march[ée]|animation|spectacle|prestation/.test(t)) return 'sortie';
  return 'evenement';
}

async function listerGoogle(timeMin, timeMax) {
  const items = [];
  let pageToken = '';
  do {
    const p = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: 'true', maxResults: '250' });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await api('GET', '?' + p.toString());
    items.push(...(r.items || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return items.filter((g) => g.status !== 'cancelled' && g.start);
}

export async function synchroniser() {
  const maintenant = new Date();
  const timeMin = new Date(maintenant.getTime() - 86400e3);
  const timeMax = new Date(maintenant.getTime() + 365 * 86400e3);
  const stats = { importes: 0, envoyes: 0, versAppli: 0, versGoogle: 0, supprAppli: 0, supprGoogle: 0 };

  const google = await listerGoogle(timeMin, timeMax);
  // Sans le droit de modifier l'agenda, Google ne donne que les créneaux (sans titre) : on s'arrête.
  const sansDetails = google.length > 0 && google.every((g) => !g.summary && !g.location && !g.description);
  if (sansDetails) {
    throw new Error('Google ne donne que les disponibilités : partagez l’agenda des Bergers avec le compte de service, droit « Apporter des modifications aux événements ».');
  }
  const snap = await db.collection('evenements').get();
  const appli = snap.docs.map((d) => ({ id: d.id, ref: d.ref, ...d.data() }));
  const parId = new Map(appli.map((e) => [e.id, e]));
  const parGoogleId = new Map(appli.filter((e) => e.googleId).map((e) => [e.googleId, e]));
  const vus = new Set();

  for (const g of google) {
    const bergersId = g.extendedProperties && g.extendedProperties.private && g.extendedProperties.private.bergersId;
    const e = parGoogleId.get(g.id) || (bergersId && parId.get(bergersId));
    const now = Timestamp.now();
    if (!e) {
      if (bergersId) {
        // Créé par l'appli puis supprimé dans l'appli : on le retire de Google.
        await api('DELETE', '/' + encodeURIComponent(g.id));
        stats.supprGoogle++;
      } else {
        // Ajouté directement dans Google Agenda : on l'ajoute à l'appli.
        const f = depuisGoogle(g);
        await db.collection('evenements').add({
          type: devinerType(f.titre), ...f, rdv: '', tenue: '', description: String(g.description || '').slice(0, 2000),
          besoinEchasses: 0, besoinSol: 0, taches: [], googleId: g.id, gMaj: g.updated || '',
          modifieLe: now, gSyncLe: now, modifiePar: 'Google Agenda'
        });
        stats.importes++;
      }
      continue;
    }
    vus.add(e.id);
    const reparer = e.titre === 'Sans titre' && !!g.summary;
    const googleChange = reparer || (!!e.gMaj && g.updated !== e.gMaj);
    const appliChange = !e.gMaj || !e.gSyncLe || (e.modifieLe && e.modifieLe.toMillis() > e.gSyncLe.toMillis() + 1500);
    if (googleChange) {
      // Modifié dans Google Agenda : la modification revient dans l'appli.
      const f = depuisGoogle(g);
      if (!bergersId) f.description = String(g.description || '').slice(0, 2000);
      await e.ref.update({ ...f, googleId: g.id, gMaj: g.updated || '', modifieLe: now, gSyncLe: now, modifiePar: 'Google Agenda' });
      stats.versAppli++;
    } else if (appliChange) {
      // Modifié dans l'appli : on met à jour Google.
      const r = await api('PATCH', '/' + encodeURIComponent(g.id), versGoogle(e.id, e));
      await e.ref.update({ googleId: g.id, gMaj: r.updated || '', gSyncLe: now, modifieLe: now });
      stats.versGoogle++;
    }
  }

  for (const e of appli) {
    if (vus.has(e.id)) continue;
    const d = versDate(e.debut);
    if (!d) continue;
    if (e.googleId) {
      if (d >= timeMin && d <= timeMax) {
        // Supprimé dans Google Agenda : on le retire aussi de l'appli.
        await db.recursiveDelete(e.ref);
        stats.supprAppli++;
      }
    } else if (d >= timeMin) {
      // Nouveau dans l'appli : on l'ajoute à Google Agenda.
      const r = await api('POST', '', versGoogle(e.id, e));
      const now = Timestamp.now();
      await e.ref.update({ googleId: r.id, gMaj: r.updated || '', gSyncLe: now, modifieLe: now });
      stats.envoyes++;
    }
  }
  await db.collection('config').doc('agenda').set({ derniereSynchro: Timestamp.now(), ...stats });
  return stats;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniser()
    .then((s) => { console.log('Synchro terminée', JSON.stringify(s)); process.exit(0); })
    .catch((e) => { console.error(e.message || e); process.exit(1); });
}
