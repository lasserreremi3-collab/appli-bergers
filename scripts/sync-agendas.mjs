// Copie dans l'appli les AUTRES agendas Google partagés avec le compte de service
// (l'agenda principal des Bergers est géré à part, dans les deux sens, par sync-agenda.mjs).
// Chaque agenda devient un document agendasEvts/<clé> lisible seulement par les rôles choisis
// par la présidente (agendasConf/main). Lancée toutes les 5 minutes par GitHub Actions.
// Le dépôt est public : on n'écrit dans les journaux que des nombres, jamais de noms.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';

process.env.TZ = process.env.TZ || 'Europe/Paris';
const PRINCIPAL = process.env.CALENDAR_ID || 'lesbergersduseignanx@gmail.com';
const BASE = process.env.CALENDAR_API_BASE || 'https://www.googleapis.com/calendar/v3';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';

initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.CALENDAR_FAKE_TOKEN || null;
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/calendar'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}
async function api(method, chemin, corps) {
  const r = await fetch(BASE + chemin, { method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: corps ? JSON.stringify(corps) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(`Google Agenda ${method} ${r.status}`); e.status = r.status; throw e; }
  return j;
}

// Accepte un ID d'agenda, ou un lien Google Agenda (intégration, ical…) contenant l'ID.
export function idAgenda(v) {
  let t = String(v || '').trim();
  try { const u = new URL(t); t = u.searchParams.get('src') || u.searchParams.get('cid') || decodeURIComponent(u.pathname.split('/').find((x) => x.includes('%40') || x.includes('@')) || t); } catch { /* pas un lien */ }
  t = decodeURIComponent(t).trim();
  return /^[^\s@]+@[^\s@]+$/.test(t) ? t : '';
}
export const cle = (id) => createHash('sha1').update(id).digest('hex').slice(0, 16);
const plier = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Rôles proposés d'après le nom de l'agenda, tant que la présidente n'a rien choisi.
export function rolesParDefaut(nom) {
  const n = plier(nom);
  if (/bureau/.test(n)) return ['bureau'];
  if (/\bca\b|conseil/.test(n)) return ['ca'];
  if (/entrain|repet|sortie|prestation|spectacle|danse/.test(n)) return ['echasses', 'sol', 'entraineur'];
  if (/commission/.test(n)) return ['bureau'];
  if (/feri|vacances|holiday|anniv|evenement|evenements|membre|association/.test(n)) return ['tous'];
  return [];
}

const jour = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Opération demandée dans l'appli → événement Google (date 'AAAA-MM-JJ', heures 'HH:MM').
export function versGoogle(o) {
  const g = { summary: String(o.titre || '').slice(0, 200), location: String(o.lieu || '').slice(0, 200), description: String(o.description || '').slice(0, 2000) };
  if (o.kind === 'delete') return null;
  if (o.journee || !o.heure) {
    const d = new Date(o.date + 'T12:00:00'), f = new Date((o.dateFin || o.date) + 'T12:00:00');
    g.start = { date: jour(d) }; g.end = { date: jour(new Date(Math.max(f, d) + 86400e3)) };
  } else {
    const debut = new Date(`${o.date}T${o.heure}:00`);
    let fin = o.heureFin ? new Date(`${o.dateFin || o.date}T${o.heureFin}:00`) : new Date(debut.getTime() + 2 * 3600e3);
    if (!(fin > debut)) fin = new Date(debut.getTime() + 2 * 3600e3);
    g.start = { dateTime: debut.toISOString(), timeZone: 'Europe/Paris' }; g.end = { dateTime: fin.toISOString(), timeZone: 'Europe/Paris' };
  }
  return g;
}

async function lister(calId, timeMin, timeMax) {
  const items = [];
  let pageToken = '';
  do {
    const p = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await api('GET', `/calendars/${encodeURIComponent(calId)}/events?${p}`);
    items.push(...(r.items || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken && items.length < 1500);
  return items.filter((g) => g.status !== 'cancelled' && g.start).slice(0, 800).map((g) => ({
    i: g.id, t: String(g.summary || 'Occupé').slice(0, 120), l: String(g.location || '').slice(0, 160),
    d: g.start.date || g.start.dateTime, f: g.end ? (g.end.date || g.end.dateTime) : '', j: !!g.start.date,
    x: String(g.description || '').replace(/<[^>]+>/g, ' ').slice(0, 400)
  }));
}

export async function synchroniserAgendas() {
  const confSnap = await db.collection('agendasConf').doc('main').get();
  const conf = confSnap.exists ? confSnap.data() : {};
  const stats = { agendas: 0, ajoutes: 0, evenements: 0, ecrits: 0, retires: 0, erreurs: 0 };

  // Agendas ajoutés à la main par la présidente (identifiant d'agenda) : on les met dans la liste du compte.
  const liste = await api('GET', '/users/me/calendarList?maxResults=250&showHidden=true');
  const connus = new Set((liste.items || []).map((c) => c.id));
  const echecs = [];
  for (const id of (conf.ajouts || []).map(idAgenda)) {
    if (!id || connus.has(id) || id === PRINCIPAL) continue;
    try { await api('POST', '/users/me/calendarList', { id }); stats.ajoutes++; } catch (e) { stats.erreurs++; echecs.push({ id, code: e.status || 0 }); }
  }
  // Lancé avec la Gmail des Bergers (Apps Script), on ne prend que les agendas déjà reliés à l'appli, jamais ses autres agendas.
  // S'il en manque un, on s'arrête avant d'écrire : la synchro GitHub, qui y a accès, garde la main.
  let permis = null;
  if (process.env.AGENDAS_CONNUS) {
    const trouves = (await db.collection('agendasConf').doc('trouves').get()).data();
    if (!trouves) throw new Error('liste des agendas reliés introuvable');
    permis = new Set([...(trouves.liste || []).map((x) => x.id), ...(conf.ajouts || []).map(idAgenda)].filter((id) => id && !(conf.masques || []).includes(id)));
    for (const x of trouves.liste || []) {
      if (!permis.has(x.id) || connus.has(x.id)) continue;
      try { await api('POST', '/users/me/calendarList', { id: x.id }); stats.ajoutes++; } catch (e) { throw new Error('un agenda relié n’est pas partagé avec ce compte (code ' + (e.status || 0) + ')'); }
    }
  }
  const items = stats.ajoutes ? (await api('GET', '/users/me/calendarList?maxResults=250&showHidden=true')).items || [] : liste.items || [];
  if (permis && (await db.collection('agendasConf').doc('trouves').get()).data().liste.some((x) => ['owner', 'writer'].includes(x.acces) && !items.some((c) => c.id === x.id && ['owner', 'writer'].includes(c.accessRole)))) throw new Error('un agenda relié n’est pas modifiable avec ce compte');
  const agendas = items.filter((c) => !permis || permis.has(c.id)).filter((c) => c.id !== PRINCIPAL && !c.primary && !/gserviceaccount\.com$/.test(c.id) && !(conf.masques || []).includes(c.id));

  // Sens appli → Google : ajouts, modifications et suppressions demandés depuis l'appli (file agendasOps).
  const parCle = new Map(agendas.map((c) => [cle(c.id), c]));
  const ops = await db.collection('agendasOps').where('status', '==', 'pending').limit(50).get();
  for (const d of ops.docs) {
    const o = d.data(), c = parCle.get(o.key);
    try {
      if (!c) throw new Error('agenda inconnu');
      if (!['owner', 'writer'].includes(c.accessRole)) throw new Error('pas le droit de modifier cet agenda');
      const corps = versGoogle(o);
      const base = `/calendars/${encodeURIComponent(c.id)}/events`;
      if (o.kind === 'add') await api('POST', base, corps);
      else if (o.kind === 'edit') await api('PATCH', `${base}/${encodeURIComponent(o.eventId)}`, corps);
      else if (o.kind === 'delete') await api('DELETE', `${base}/${encodeURIComponent(o.eventId)}`).catch((e) => { if (e.status !== 410 && e.status !== 404) throw e; });
      await d.ref.update({ status: 'ok', fait: Timestamp.now() });
      stats.ops = (stats.ops || 0) + 1;
    } catch (e) {
      await d.ref.update({ status: 'error', erreur: String(e.message || e).slice(0, 200) });
      stats.erreurs++;
    }
  }

  const maintenant = new Date();
  // Depuis le début de la saison (1er septembre) pour compter la participation des membres, et au moins 31 jours en arrière.
  const debutSaison = new Date(maintenant.getMonth() >= 8 ? maintenant.getFullYear() : maintenant.getFullYear() - 1, 8, 1);
  const timeMin = new Date(Math.min(debutSaison.getTime(), maintenant.getTime() - 31 * 86400e3)), timeMax = new Date(maintenant.getTime() + 365 * 86400e3);
  const trouves = [], publics = [], gardes = new Set();
  for (const c of agendas) {
    const k = cle(c.id), nom = c.summaryOverride || c.summary || 'Agenda';
    const roles = Array.isArray((conf.roles || {})[c.id]) ? conf.roles[c.id] : rolesParDefaut(nom);
    trouves.push({ id: c.id, key: k, nom, acces: c.accessRole || '', choisi: Array.isArray((conf.roles || {})[c.id]), roles });
    let evts;
    try { evts = await lister(c.id, timeMin, timeMax); } catch { stats.erreurs++; continue; }
    stats.agendas++; stats.evenements += evts.length; gardes.add(k);
    publics.push({ key: k, nom, couleur: c.backgroundColor || '#5b8def', roles, genre: String((conf.genres || {})[c.id] || ''), modifiable: ['owner', 'writer'].includes(c.accessRole) });
    const empreinte = createHash('sha1').update(JSON.stringify([nom, roles, c.backgroundColor, evts])).digest('hex');
    const ref = db.collection('agendasEvts').doc(k);
    const avant = await ref.get();
    if (avant.exists && avant.data().empreinte === empreinte) continue;
    await ref.set({ nom, couleur: c.backgroundColor || '#5b8def', roles, evts, empreinte, modifiable: ['owner', 'writer'].includes(c.accessRole), maj: Timestamp.now() });
    stats.ecrits++;
  }
  for (const d of (await db.collection('agendasEvts').get()).docs) {
    if (!gardes.has(d.id)) { await d.ref.delete(); stats.retires++; }
  }
  await db.collection('agendasConf').doc('trouves').set({ liste: trouves, echecs, maj: Timestamp.now() });
  await db.collection('config').doc('agendasListe').set({ liste: publics, maj: Timestamp.now() });
  return stats;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniserAgendas()
    .then((s) => { console.log('Autres agendas', JSON.stringify(s)); process.exit(0); })
    .catch((e) => { console.error('Autres agendas : erreur', e.status || '', String(e.message || e).slice(0, 120)); process.exit(1); });
}
