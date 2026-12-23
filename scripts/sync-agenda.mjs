// Synchronisation automatique entre l'appli (Firestore) et l'agenda Google des Bergers.
// Lancée toutes les 5 minutes par GitHub Actions (.github/workflows/sync-agenda.yml), gratuitement.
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
// Anniversaires, réservations lues dans Gmail, absences… : visibles seulement par la propriétaire de l'agenda, donc jamais ajoutés à l'appli.
const ordinaire = (g) => !g.eventType || g.eventType === 'default';

export async function synchroniser(options = {}) {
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
  // Pour rester dans les limites gratuites de Firebase, on garde un index (googleId → événement)
  // dans un seul document, et on ne relit tous les événements qu'une fois toutes les 30 minutes.
  const cfgRef = db.collection('config').doc('agenda');
  const cfgSnap = await cfgRef.get();
  const cfg = cfgSnap.exists ? cfgSnap.data() : {};
  const index = { ...(cfg.index || {}) };
  const derniere = cfg.derniereSynchro ? cfg.derniereSynchro.toMillis() : 0;
  const complet = options.complet ?? (!cfg.index || maintenant.getMinutes() % 30 < 5 || maintenant - derniere > 20 * 60e3);

  const charge = new Map();
  const garder = (d) => { const e = { id: d.id, ref: d.ref, ...d.data() }; charge.set(e.id, e); return e; };
  if (complet) {
    (await db.collection('evenements').where('debut', '>=', Timestamp.fromDate(timeMin)).get()).docs.forEach(garder);
  } else {
    (await db.collection('evenements').where('modifieLe', '>', Timestamp.fromMillis(derniere - 120e3)).get()).docs.forEach(garder);
  }
  const parGoogleId = new Map([...charge.values()].filter((e) => e.googleId).map((e) => [e.googleId, e]));
  const lire = async (id) => { if (charge.has(id)) return charge.get(id); const d = await db.collection('evenements').doc(id).get(); return d.exists ? garder(d) : null; };
  const vusGoogle = new Set();
  const vusAppli = new Set();

  for (const g of google) {
    vusGoogle.add(g.id);
    if (!ordinaire(g) && !index[g.id] && !parGoogleId.has(g.id)) continue;
    const bergersId = g.extendedProperties && g.extendedProperties.private && g.extendedProperties.private.bergersId;
    const entree = index[g.id];
    let e = parGoogleId.get(g.id) || (bergersId && charge.get(bergersId)) || null;
    if (!e && entree) {
      // Connu : on ne relit l'événement que si Google l'a modifié, ou lors du passage complet.
      if (!complet && g.updated === entree.u) { vusAppli.add(entree.id); continue; }
      e = await lire(entree.id);
      if (!e) {
        // Supprimé dans l'appli : on le retire de Google.
        await api('DELETE', '/' + encodeURIComponent(g.id));
        delete index[g.id];
        stats.supprGoogle++;
        continue;
      }
    }
    if (!e && bergersId) {
      e = await lire(bergersId);
      if (!e) {
        await api('DELETE', '/' + encodeURIComponent(g.id));
        stats.supprGoogle++;
        continue;
      }
    }
    const now = Timestamp.now();
    if (!e) {
      // Ajouté directement dans Google Agenda : on l'ajoute à l'appli.
      const f = depuisGoogle(g);
      const ref = await db.collection('evenements').add({
        type: devinerType(f.titre), ...f, rdv: '', tenue: '', description: String(g.description || '').slice(0, 2000),
        besoinEchasses: 0, besoinSol: 0, taches: [], googleId: g.id, gMaj: g.updated || '', origine: 'google',
        modifieLe: now, gSyncLe: now, modifiePar: 'Google Agenda'
      });
      index[g.id] = { id: ref.id, u: g.updated || '', d: f.debut.toMillis() };
      vusAppli.add(ref.id);
      stats.importes++;
      continue;
    }
    vusAppli.add(e.id);
    const reparer = (e.titre === 'Sans titre' && !!g.summary) || (!bergersId && e.type === 'evenement' && devinerType(e.titre) !== 'evenement');
    const googleChange = reparer || (!!e.gMaj && g.updated !== e.gMaj);
    const appliChange = !e.gMaj || !e.gSyncLe || (e.modifieLe && e.modifieLe.toMillis() > e.gSyncLe.toMillis() + 1500);
    let u = e.gMaj || g.updated || '';
    if (googleChange) {
      // Modifié dans Google Agenda : la modification revient dans l'appli.
      const f = depuisGoogle(g);
      if (!bergersId) {
        f.description = String(g.description || '').slice(0, 2000);
        if (e.type === 'evenement') f.type = devinerType(f.titre);
      }
      await e.ref.update({ ...f, googleId: g.id, gMaj: g.updated || '', modifieLe: now, gSyncLe: now, modifiePar: 'Google Agenda' });
      u = g.updated || '';
      stats.versAppli++;
    } else if (appliChange) {
      // Modifié dans l'appli : on met à jour Google.
      const r = await api('PATCH', '/' + encodeURIComponent(g.id), versGoogle(e.id, e));
      await e.ref.update({ googleId: g.id, gMaj: r.updated || '', gSyncLe: now, modifieLe: now });
      u = r.updated || '';
      stats.versGoogle++;
    }
    const d = versDate(e.debut);
    index[g.id] = { id: e.id, u, d: d ? d.getTime() : 0 };
  }

  // Supprimés dans Google Agenda : on les retire aussi de l'appli.
  for (const [gid, entree] of Object.entries(index)) {
    if (vusGoogle.has(gid)) continue;
    if (entree.d >= timeMin.getTime() && entree.d <= timeMax.getTime()) {
      await db.recursiveDelete(db.collection('evenements').doc(entree.id));
      vusAppli.add(entree.id);
      stats.supprAppli++;
    }
    delete index[gid];
  }

  for (const e of charge.values()) {
    if (vusAppli.has(e.id)) continue;
    const d = versDate(e.debut);
    if (!d) continue;
    if (e.googleId) {
      if (!vusGoogle.has(e.googleId) && d >= timeMin && d <= timeMax) {
        await db.recursiveDelete(e.ref);
        stats.supprAppli++;
      }
    } else if (d >= timeMin) {
      // Nouveau dans l'appli : on l'ajoute à Google Agenda.
      const r = await api('POST', '', versGoogle(e.id, e));
      const now = Timestamp.now();
      await e.ref.update({ googleId: r.id, gMaj: r.updated || '', gSyncLe: now, modifieLe: now });
      index[r.id] = { id: e.id, u: r.updated || '', d: d.getTime() };
      stats.envoyes++;
    }
  }
  await cfgRef.set({ derniereSynchro: Timestamp.now(), complet, index, ...stats });
  return stats;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniser()
    .then((s) => { console.log('Synchro terminée', JSON.stringify(s)); process.exit(0); })
    .catch((e) => { console.error(e.message || e); process.exit(1); });
}
