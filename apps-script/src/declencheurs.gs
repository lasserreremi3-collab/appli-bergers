/**
 *  - Google → appli : Google prévient surChangement à chaque modification d'un agenda ou d'un fichier.
 *  - Appli → Google : l'appli appelle doPost juste après chaque enregistrement.
 *  - battement, toutes les 5 minutes : Drive (Google ne prévient pas pour un dossier), reprises après une erreur,
 *    et toutes les 100 minutes un passage complet, au cas où un signal se serait perdu.
 *
 * Partage avec la synchro GitHub (secours) : config/synchro.passages note le dernier passage réussi de chaque tâche.
 * GitHub laisse une tâche tranquille tant que ce passage a moins de 130 minutes, et la reprend sinon (scripts/tour.mjs).
 * Le journal n'affiche ni nom ni contenu.
 */
const PROJET_BERGERS = 'bergers-du-seignanx';
const APPLI_BERGERS = 'https://bergers-du-seignanx.web.app';
const CLE_WEB = 'AIzaSyBwBiPfMEE3hiseJ2E8FlVxQEZy-evbERU'; // clé publique de l'appli (src/config.js), pas un secret
const AGENDA_PRINCIPAL = 'lesbergersduseignanx@gmail.com';
const FICHIER_TRESORERIE = '170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs';
// Dans l'ordre d'importance : à chaque tour, la première tâche demandée passe d'abord.
const ORDRE = ['sync-agenda', 'sync-agendas', 'notifier', 'sync-tresorerie', 'sync-adherents', 'sync-echasses', 'sync-vetements', 'pdf', 'import-archives', 'sync-drive'];
const VERSION = '3';               // à changer pour repartir sur de bonnes bases après une mise à jour (échecs oubliés, passage complet)
const SIGNAUX_MAX = 150;           // passages d'une même tâche par jour ; au-delà (fichier modifié en boucle), seulement aux passages complets
const MINUTE = 60000;
const FRAIS = 125 * MINUTE;        // au-delà, GitHub a pu reprendre la tâche
const DUREE_MAX = 4 * MINUTE;      // Google coupe un script à 6 minutes
const COMPLET = 98 * MINUTE;       // entre deux passages complets : assez court pour réessayer avant que GitHub reprenne
const ECONOMIE = 60 * MINUTE;      // temps du jour (sur 90) au-delà duquel le Drive n'est plus vérifié qu'aux passages complets
const ADRESSES_ECO = 14000;        // même chose pour les adresses ouvertes (sur 20 000 par jour)
const props_ = function () { return PropertiesService.getScriptProperties(); };
const etat_ = function () { return Bergers.getFirestore().doc('config/synchro'); };

// ---------- À lancer à la main ----------
function installer() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); }); // dont l'ancien « Contrats Bergers »
  props_().deleteAllProperties();
  ScriptApp.newTrigger('battement').timeBased().everyMinutes(5).create();
  const r = reglerDeclencheurs_();
  console.log('Installé : ' + r.actifs + ' agendas et fichiers suivis' + (r.refuses ? ', ' + r.refuses + ' non accessibles (GitHub continue de s’en occuper)' : '') + '. Ouvrez maintenant une fois l’adresse de l’application Web.');
}
// Arrêt : la synchro GitHub reprend tout.
function desinstaller() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  props_().deleteAllProperties();
  etat_().set({ passages: {}, url: '', maj: {} });
  console.log('Arrêté : la synchro GitHub reprend dans l’heure.');
}

// ---------- Déclencheurs ----------
function surChangement(e) {
  const suivis = JSON.parse(props_().getProperty('suivis') || '{}');
  const s = Object.keys(suivis).map(function (k) { return suivis[k]; }).find(function (x) { return e && x.uid === e.triggerUid; });
  if (enPause_()) return;
  const faits = mesures_().taches || {};
  const taches = (s ? s.taches : ORDRE.slice(0, 7)).filter(function (t) { return !(faits[t] && faits[t].n >= SIGNAUX_MAX); });
  if (taches.length) mesurer_('declencheurs', function () { lancer_(taches); });
}

function battement() {
  if (props_().getProperty('version') !== VERSION) nouvelleVersion_();
  if (enPause_()) return;
  mesurer_('declencheurs', function () {
    const p = props_(), tous = p.getProperties(), maintenant = Date.now(), taches = [];
    if (!relie_()) { lancer_(['pdf']); return; } // adresse pas encore ouverte : GitHub garde les synchros
    const complet = maintenant - Number(tous.complet || 0) > COMPLET;
    if (complet) {
      p.setProperty('complet', String(maintenant));
      reglerDeclencheurs_();
      ORDRE.forEach(function (t) { if (t !== 'sync-drive') taches.push(t); });
    }
    ORDRE.forEach(function (t) {
      // Relire tout le Drive coûte cher : après un échec, on attend une demi-heure.
      if (t === 'sync-drive' && maintenant - Number(tous.drive_echec || 0) < 30 * MINUTE) return;
      if (tous['reprendre_' + t] && taches.indexOf(t) < 0) taches.push(t);
    });
    const m = JSON.parse(tous.mesures || '{}');
    if (complet || !m.jour || (m.declencheurs < ECONOMIE && !(m.adresses > ADRESSES_ECO))) {
      if (driveModifie_()) { if (taches.indexOf('sync-drive') < 0 && maintenant - Number(tous.drive_echec || 0) >= 30 * MINUTE) taches.push('sync-drive'); }
      else if (complet && taches.indexOf('sync-drive') < 0 && tous['ok_sync-drive']) {
        noterReussite_('sync-drive');
        Bergers.getFirestore().doc('config/drive').update({ verifieLe: Bergers.Timestamp.now() });
      }
    }
    lancer_(taches);
    if (complet) publierMesures_();
  });
}

// Ouvrir l'adresse de l'application Web une fois : l'appli la connaît, et la synchro rapide prend la main.
function doGet() {
  let ok = false;
  try {
    const url = ScriptApp.getService().getUrl() || '';
    if (/\/exec$/.test(url)) { etat_().set({ url: url }, { merge: true }); props_().setProperty('relie', '1'); ok = true; }
  } catch (e) { console.error(String(e)); }
  return ContentService.createTextOutput(ok ? 'C\'est bon : la synchro rapide des Bergers démarre dans les 5 minutes.' : 'Pas encore relié : ouvrez l\'adresse qui finit par /exec.');
}
// Appelé par l'appli. Seule une personne connectée, dont le compte est actif, peut réveiller la synchro. Aucune donnée n'est renvoyée.
function doPost(e) {
  let rep = 'refus';
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}'), uid = personne_(d.jeton);
    if (uid && d.quoi === 'notif-test') rep = 'envoyes:' + notifTest_(uid);
    else if (uid && relie_()) {
      const taches = (Array.isArray(d.quoi) ? d.quoi : []).filter(function (t) { return ORDRE.indexOf(t) >= 0; });
      mesurer_('appli', function () { lancer_(taches); });
      rep = 'ok';
    }
  } catch (err) { console.error(String(err)); rep = 'erreur'; }
  return ContentService.createTextOutput(rep);
}
function relie_() { return props_().getProperty('relie') === '1'; }

// ---------- File des tâches ----------
// Une demande est un petit drapeau. Si un passage tourne déjà, il verra le drapeau : inutile d'attendre.
function lancer_(taches) {
  const p = props_(), debut = Date.now();
  taches.forEach(function (t) { p.setProperty('demande_' + t, '1'); });
  for (;;) {
    const verrou = LockService.getScriptLock();
    if (!prochaine_() || Date.now() - debut > DUREE_MAX || !verrou.tryLock(200)) return;
    try { let t; while (Date.now() - debut < DUREE_MAX && (t = prochaine_())) faire_(t); } finally { verrou.releaseLock(); }
  }
}
function prochaine_() {
  const tous = props_().getProperties();
  return ORDRE.find(function (t) { return tous['demande_' + t]; });
}

function faire_(t) {
  const p = props_();
  p.deleteProperty('demande_' + t); // avant de commencer : un changement pendant le passage redemandera la tâche
  if (t === 'pdf') {
    try { toutRanger(); p.deleteProperty('reprendre_pdf'); } catch (e) { p.setProperty('reprendre_pdf', '1'); }
    return;
  }
  const maintenant = Date.now(), dernier = Number(p.getProperty('ok_' + t) || 0), abandon = Number(p.getProperty('abandon_' + t) || 0);
  if (abandon && maintenant - abandon < 12 * 60 * MINUTE) return; // laissée à GitHub, nouvel essai deux fois par jour
  if (maintenant - dernier > FRAIS) prendreLaMain_(t);
  const debut = Date.now(), adr = Bergers.adresses();
  try {
    const attente = t === 'sync-drive' ? p.getProperty('drive_ids') : null, partiel = !!attente && attente !== 'tout';
    const r = Bergers.TACHES[t].faire(partiel ? JSON.parse(attente) : undefined), ch = Bergers.TACHES[t].change;
    if (t === 'sync-drive') {
      if (p.getProperty('drive_ids') === attente) p.deleteProperty('drive_ids'); // sinon, un autre changement est arrivé entre-temps
      if (!partiel) p.setProperty('drive_tout', String(Date.now()));
      p.deleteProperty('drive_echec');
    }
    noterReussite_(t, !!(ch && ch(r)));
    noterMesure_(t, debut, adr, '');
    console.log(t + ' : ' + (Date.now() - debut) + ' ms');
  } catch (e) {
    console.error(t + ' : échec, ' + String((e && e.message) || e).slice(0, 200));
    const genre = genreErreur_(e);
    noterMesure_(t, debut, adr, genre);
    if (t === 'sync-drive') p.setProperty('drive_echec', String(Date.now()));
    if (genre === 'quota') { // Google n'accorde plus rien pour l'instant : on n'insiste pas, GitHub prend le relais
      p.setProperty('pause', String(Date.now())); p.setProperty('reprendre_' + t, '1');
      ORDRE.forEach(function (x) { if (p.getProperty('demande_' + x)) { p.deleteProperty('demande_' + x); p.setProperty('reprendre_' + x, '1'); } });
      return;
    }
    if (maintenant - dernier > FRAIS) {
      // Jamais réussie, ou en panne depuis deux heures : GitHub la reprend.
      p.deleteProperty('reprendre_' + t);
      p.setProperty('abandon_' + t, String(maintenant));
      const o = {}; o[t] = null;
      try { etat_().set({ passages: o }, { merge: true }); } catch (e2) { console.error(String(e2)); }
    } else p.setProperty('reprendre_' + t, '1');
  }
}
function noterReussite_(t, change) {
  const p = props_(), o = { passages: {} };
  p.setProperty('ok_' + t, String(Date.now())); p.deleteProperty('reprendre_' + t); p.deleteProperty('abandon_' + t);
  o.passages[t] = Bergers.Timestamp.now();
  if (change) o.maj = { agenda: Bergers.Timestamp.now() }; // les pages ouvertes se mettent à jour
  etat_().set(o, { merge: true });
}
// Avant de prendre des tâches à GitHub : on le lui dit, puis on laisse finir celle qu'il a peut-être commencée.
// Seulement les tâches demandées, et pour un quart d'heure : sans passage réussi, GitHub les reprend.
function prendreLaMain_(t) {
  const p = props_(), tous = p.getProperties(), maintenant = Date.now(), o = {};
  if (maintenant - Number(tous['main_' + t] || 0) < 10 * MINUTE) return;
  ORDRE.forEach(function (x) {
    if (x === 'pdf' || (x !== t && !tous['demande_' + x]) || maintenant - Number(tous['ok_' + x] || 0) <= FRAIS) return;
    if (tous['abandon_' + x] && maintenant - Number(tous['abandon_' + x]) < 12 * 60 * MINUTE) return;
    o[x] = Bergers.Timestamp.fromMillis(maintenant - 115 * MINUTE);
  });
  etat_().set({ passages: o }, { merge: true });
  Utilities.sleep(MINUTE);
  Object.keys(o).forEach(function (x) { p.setProperty('main_' + x, String(Date.now())); });
}
// Limite du jour atteinte : une heure sans rien demander à Google.
function nouvelleVersion_() {
  const p = props_();
  Object.keys(p.getProperties()).forEach(function (k) { if (/^(abandon_|reprendre_|demande_|main_|main$|pause$|complet$|mesures)/.test(k)) p.deleteProperty(k); });
  p.setProperty('version', VERSION);
}
function enPause_() { return Date.now() - Number(props_().getProperty('pause') || 0) < 60 * MINUTE; }

// ---------- Agendas et fichiers suivis ----------
function reglerDeclencheurs_() {
  const bdd = Bergers.getFirestore(), voulus = {}, r = { actifs: 0, refuses: 0 };
  const vouloir = function (genre, id, tache) {
    if (!id) return;
    const k = genre + id; voulus[k] = voulus[k] || { genre: genre, id: id, taches: [] };
    if (voulus[k].taches.indexOf(tache) < 0) voulus[k].taches.push(tache);
  };
  const lien = function (chemin) { return Bergers.idDuLien(((bdd.doc(chemin).get().data()) || {}).lien); };
  vouloir('agenda:', AGENDA_PRINCIPAL, 'sync-agenda');
  ((bdd.doc('agendasConf/trouves').get().data() || {}).liste || []).forEach(function (a) { vouloir('agenda:', a.id, 'sync-agendas'); });
  vouloir('fichier:', FICHIER_TRESORERIE, 'sync-tresorerie');
  vouloir('fichier:', lien('adherents/conf'), 'sync-adherents');
  ['echasses/conf', 'costumes/conf', 'costumesGarcon/conf'].forEach(function (c) { vouloir('fichier:', lien(c), 'sync-echasses'); });
  vouloir('fichier:', lien('vetements/conf'), 'sync-vetements');

  const suivis = JSON.parse(props_().getProperty('suivis') || '{}'), actifs = {}, nouveaux = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { actifs[t.getUniqueId()] = t; });
  Object.keys(suivis).forEach(function (k) { if (!voulus[k] && actifs[suivis[k].uid]) ScriptApp.deleteTrigger(actifs[suivis[k].uid]); });
  Object.keys(voulus).forEach(function (k) {
    const v = voulus[k];
    try {
      const t = suivis[k] && actifs[suivis[k].uid] ? actifs[suivis[k].uid]
        : v.genre === 'agenda:' ? ScriptApp.newTrigger('surChangement').forUserCalendar(v.id).onEventUpdated().create()
          : ScriptApp.newTrigger('surChangement').forSpreadsheet(v.id).onChange().create();
      const taches = v.genre === 'agenda:' ? v.taches.concat(['notifier']) : v.taches;
      nouveaux[k] = { uid: t.getUniqueId(), taches: taches }; r.actifs++;
    } catch (e) { r.refuses++; }
  });
  props_().setProperty('suivis', JSON.stringify(nouveaux));
  return r;
}

// Y a-t-il quelque chose à relire dans le Drive ? Une seule petite demande.
// drive_ids garde ce qui a changé jusqu'à une relecture réussie : [{ id, parents }], ou « tout » (une fois par jour, par sécurité).
function driveModifie_() {
  const p = props_(), base = 'https://www.googleapis.com/drive/v3/changes';
  const lire = function (u) {
    const r = UrlFetchApp.fetch(u, { headers: Bergers.entetesGoogle(), muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) { p.deleteProperty('drive'); throw new Error('Google Drive ' + r.getResponseCode()); }
    return JSON.parse(r.getContentText());
  };
  try {
    let jeton = p.getProperty('drive'), attente = p.getProperty('drive_ids') || '';
    if (!jeton) { p.setProperty('drive', lire(base + '/startPageToken?supportsAllDrives=true').startPageToken); attente = 'tout'; }
    else {
      const liste = attente && attente !== 'tout' ? JSON.parse(attente) : [];
      let fini = false;
      for (let i = 0; i < 20 && !fini; i++) {
        const j = lire(base + '?pageToken=' + encodeURIComponent(jeton) + '&pageSize=500&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=nextPageToken,newStartPageToken,changes(fileId,file(parents))');
        (j.changes || []).forEach(function (c) { if (c.fileId) liste.push({ id: c.fileId, parents: (c.file && c.file.parents) || [] }); });
        jeton = j.nextPageToken || j.newStartPageToken || jeton; fini = !j.nextPageToken;
      }
      if (attente !== 'tout') attente = liste.length ? JSON.stringify(liste) : '';
      if (attente.length > 8000 || Date.now() - Number(p.getProperty('drive_tout') || 0) > 24 * 60 * MINUTE) attente = 'tout';
      // Le reste à lire d'abord, le repère ensuite : une coupure entre les deux ne perd rien.
      if (attente) p.setProperty('drive_ids', attente);
      p.setProperty('drive', jeton);
      return !!attente;
    }
    p.setProperty('drive_ids', attente);
    return true;
  } catch (e) { console.error(String(e)); return false; }
}

// ---------- Mesures du jour ----------
// À comparer aux limites de Google : 90 minutes (declencheurs) et 20 000 adresses par jour. Seulement des nombres.
function mesures_() {
  const p = props_(), jour = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd'), m = JSON.parse(p.getProperty('mesures') || '{}');
  if (m.jour === jour) return m;
  if (m.jour) { delete m.hier; p.setProperty('mesures_hier', JSON.stringify(m)); }
  return { jour: jour, declencheurs: 0, appli: 0, passages: 0, adresses: 0, taches: {} };
}
function mesurer_(origine, f) {
  const debut = Date.now();
  try { f(); } finally {
    const m = mesures_();
    m[origine] += Date.now() - debut; m.passages++; m.adresses = (m.adresses || 0) + Bergers.adresses();
    props_().setProperty('mesures', JSON.stringify(m));
  }
}
function noterMesure_(t, debut, adresses, genre) {
  const m = mesures_(); m.taches = m.taches || {};
  const x = m.taches[t] = m.taches[t] || { n: 0, ms: 0, max: 0, adresses: 0, echecs: 0 }, ms = Date.now() - debut;
  x.n++; x.ms += ms; x.max = Math.max(x.max, ms); x.adresses += Bergers.adresses() - adresses;
  if (genre) { x.echecs++; x.erreur = genre; }
  props_().setProperty('mesures', JSON.stringify(m));
}
// Le genre de l'erreur, jamais son texte.
function genreErreur_(e) {
  const s = String((e && e.message) || e), c = s.match(/\b[45]\d\d\b/);
  return /too many times|too much computer|bandwidth quota|trop de (fois|temps)/i.test(s) ? 'quota' : /incomplète/.test(s) ? 'incomplet' : c ? c[0] : /time|délai/i.test(s) ? 'delai' : 'autre';
}
// Lu par scripts/tour.mjs, qui l'écrit dans le journal de la synchro de secours.
function publierMesures_() {
  try { Bergers.getFirestore().doc('config/synchroMesures').set({ jour: mesures_(), hier: JSON.parse(props_().getProperty('mesures_hier') || '{}') }); } catch (e) { console.error(String(e)); }
}

// ---------- Qui appelle ? Et notification de test, seulement vers ses propres téléphones ----------
function personne_(jeton) {
  if (!jeton || typeof jeton !== 'string') return '';
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + CLE_WEB, {
    method: 'post', contentType: 'application/json', headers: { Referer: APPLI_BERGERS + '/' }, payload: JSON.stringify({ idToken: jeton }), muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) return '';
  const u = (JSON.parse(r.getContentText()).users || [])[0];
  if (!u || !/^[\w-]+$/.test(u.localId)) return '';
  const profil = Bergers.getFirestore().doc('users/' + u.localId).get().data();
  return profil && profil.statut === 'actif' ? u.localId : '';
}
function notifTest_(uid) {
  let n = 0;
  Bergers.getFirestore().collection('notifJetons').where('uid', '==', uid).get().docs.forEach(function (d) {
    const r = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + PROJET_BERGERS + '/messages:send', {
      method: 'post', contentType: 'application/json', headers: Bergers.entetesGoogle(), muteHttpExceptions: true,
      payload: JSON.stringify({ message: { token: d.data().jeton, webpush: { headers: { Urgency: 'high', TTL: '3600' }, data: { titre: '🔔 Essai réussi', corps: 'Notification envoyée par la synchro rapide.', lien: APPLI_BERGERS + '/#profil', tag: 'essai-' + Date.now() } } } })
    });
    if (r.getResponseCode() === 200) n++; else console.error('Notification : code ' + r.getResponseCode());
  });
  return n;
}
