// Synchro presque instantanée des Bergers du Seignanx. FICHIER FABRIQUÉ par apps-script/construire.mjs : ne pas le modifier ici.
// Installation et arrêt : apps-script/LISEZMOI.md.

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

// ================= PDF et tableaux rangés dans le Drive =================
/**
 * Range dans le Drive :
 *  - les contrats et devis de la présidence, en PDF ;
 *  - les convocations du secrétariat, en PDF ;
 *  - le tableau « Participation des membres » extrait par la présidence (Google Sheets ;
 *    chaque extraction remplace la précédente, qui part à la corbeille).
 */
const DOSSIER = '1IxdCNcof66eWDa3vIIsthyl_g_GljqMY';              // Contrats et devis
const DOSSIER_CONVOCATIONS = '1y7A37xQ5f5GMmuitCFMSdWSDb7YAlIiZ'; // Convocations
const DOSSIER_PRESENCES = '1A-K62PvtK1bnqU7rJaSpCqXdmYeZ6ws1';    // Extractions des présences
const BASE_CONTRATS = 'https://firestore.googleapis.com/v1/projects/' + PROJET_BERGERS + '/databases/(default)/documents';

function toutRanger() {
  // Chaque étape est indépendante : si l'une échoue, les autres se font quand même.
  let erreur = null;
  [function () { ranger_('contrats', DOSSIER, 'Contrat'); },
   function () { ranger_('reunions', DOSSIER_CONVOCATIONS, 'Convocation'); },
   function () { remplirParticipation_(); }].forEach(function (f) { try { f(); } catch (e) { console.error(e); erreur = e; } });
  if (erreur) throw erreur;
}

function entetes_() {
  return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': PROJET_BERGERS };
}

function ranger_(collection, dossierId, nomParDefaut) {
  const q = { structuredQuery: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: 'pdf.etat' }, op: 'EQUAL', value: { stringValue: 'demande' } } }, limit: 10 } };
  const rep = UrlFetchApp.fetch(BASE_CONTRATS + ':runQuery', { method: 'post', contentType: 'application/json', headers: entetes_(), payload: JSON.stringify(q), muteHttpExceptions: true });
  if (rep.getResponseCode() !== 200) throw new Error('Lecture de « ' + collection + ' » impossible : ' + rep.getContentText().slice(0, 300));
  const dossier = DriveApp.getFolderById(dossierId);
  JSON.parse(rep.getContentText()).filter(function (x) { return x.document; }).forEach(function (x) {
    const f = x.document.fields.pdf.mapValue.fields;
    const nom = (f.nom && f.nom.stringValue) || nomParDefaut;
    const ancien = f.fileId && f.fileId.stringValue;
    let pdf;
    try {
      const blob = Utilities.newBlob(f.html.stringValue, 'text/html', nom + '.html').getAs('application/pdf').setName(nom + '.pdf');
      if (ancien) { try { DriveApp.getFileById(ancien).setTrashed(true); } catch (e) { /* déjà supprimé */ } }
      const fichier = dossier.createFile(blob);
      pdf = { etat: { stringValue: 'ok' }, nom: { stringValue: nom }, lien: { stringValue: fichier.getUrl() }, fileId: { stringValue: fichier.getId() }, rangeLe: { timestampValue: new Date().toISOString() } };
    } catch (e) {
      pdf = { etat: { stringValue: 'erreur' }, nom: { stringValue: nom }, erreur: { stringValue: String(e).slice(0, 300) } };
      if (ancien) pdf.fileId = { stringValue: ancien };
    }
    // Remplace tout le champ pdf : le HTML (lourd) est effacé une fois le PDF rangé.
    UrlFetchApp.fetch('https://firestore.googleapis.com/v1/' + x.document.name + '?updateMask.fieldPaths=pdf', {
      method: 'patch', contentType: 'application/json', headers: entetes_(), payload: JSON.stringify({ fields: { pdf: { mapValue: { fields: pdf } } } })
    });
  });
}

// Participation des membres : à chaque extraction, un nouveau Google Sheets dans le dossier des présences ;
// l'extraction précédente est mise à la corbeille (récupérable 30 jours).
function remplirParticipation_() {
  const url = BASE_CONTRATS + '/presidence/participation';
  const rep = UrlFetchApp.fetch(url, { headers: entetes_(), muteHttpExceptions: true });
  if (rep.getResponseCode() !== 200) return;
  const f = JSON.parse(rep.getContentText()).fields || {};
  if (!f.etat || f.etat.stringValue !== 'demande') return;
  const champs = {};
  try {
    // Plusieurs onglets (détail par rendez-vous + résumé) ; anciennes versions : un seul tableau.
    const onglets = f.onglets ? JSON.parse(f.onglets.stringValue) : [{ nom: 'Saison ' + f.saison.stringValue, valeurs: JSON.parse(f.tableau.stringValue) }];
    const ancien = f.feuilleId && f.feuilleId.stringValue;
    const titre = 'Participation des membres ' + f.saison.stringValue + ' (extrait le ' + Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM/yyyy HH:mm') + ')';
    const ss = SpreadsheetApp.create(titre);
    DriveApp.getFileById(ss.getId()).moveTo(DriveApp.getFolderById(DOSSIER_PRESENCES));
    onglets.forEach(function (o, n) {
      const sh = n === 0 ? ss.getSheets()[0] : ss.insertSheet();
      sh.setName(String(o.nom).slice(0, 90));
      const t = o.valeurs, h = t.length, w = t[0].length;
      sh.getRange(1, 1, h, w).setValues(t);
      sh.getRange(1, 1, 1, w).setFontWeight('bold').setBackground('#2f86c6').setFontColor('#ffffff').setWrap(true).setVerticalAlignment('middle');
      sh.getRange(h, 1, 1, w).setFontWeight('bold').setBackground('#e2f1fb');
      if (w > 1) sh.getRange(1, 2, h, w - 1).setHorizontalAlignment('center');
      sh.setFrozenRows(1);
      sh.setFrozenColumns(1);
      // Couleurs : Présent en vert, Absent en rouge.
      const fonds = t.map(function (l, i) { return l.map(function (c) { return i === 0 || i === h - 1 ? null : c === 'Présent' ? '#dcf3e6' : c === 'Absent' ? '#fde4e1' : null; }); });
      if (h > 2) sh.getRange(2, 1, h - 2, w).setBackgrounds(fonds.slice(1, h - 1));
      sh.getRange(1, 1, h, w).setBorder(true, true, true, true, true, true, '#d6e8f4', SpreadsheetApp.BorderStyle.SOLID);
      sh.autoResizeColumn(1);
      if (w > 1 && /tail/.test(o.nom)) { sh.setColumnWidths(2, w - 1, 110); sh.setRowHeight(1, 90); } else if (w > 1) sh.autoResizeColumns(2, w - 1);
    });
    if (ancien && ancien !== ss.getId()) { try { DriveApp.getFileById(ancien).setTrashed(true); } catch (e) { /* déjà supprimé */ } }
    champs.etat = { stringValue: 'ok' };
    champs.lien = { stringValue: ss.getUrl() };
    champs.feuilleId = { stringValue: ss.getId() };
    champs.majLe = { timestampValue: new Date().toISOString() };
  } catch (e) {
    champs.etat = { stringValue: 'erreur' };
    champs.erreur = { stringValue: String(e).slice(0, 300) };
  }
  const masque = Object.keys(champs).map(function (k) { return 'updateMask.fieldPaths=' + k; }).join('&');
  UrlFetchApp.fetch(url + '?' + masque, { method: 'patch', contentType: 'application/json', headers: entetes_(), payload: JSON.stringify({ fields: champs }) });
}

// ================= Synchros (scripts/ du dépôt) =================
var Bergers = (function () {
function attraper(f, h) { try { return f(); } catch (e) { return h(e); } } // p.catch(h) des scripts d'origine
// apps-script/src/plateforme.js
var PROJET = "bergers-du-seignanx";
var process = { env: { TZ: "Europe/Paris", AGENDAS_CONNUS: "1" }, argv: ["", ""], exit() {
} };
var ouvertes = 0;
var adresses = () => ouvertes;
function entetesGoogle() {
  return { Authorization: "Bearer " + ScriptApp.getOAuthToken(), "X-Goog-User-Project": process.env.FIREBASE_PROJECT || PROJET };
}
function fetch(url, { method = "GET", headers = {}, body } = {}) {
  const h = { ...headers, "X-Goog-User-Project": PROJET }, o = { method: method.toLowerCase(), headers: h, muteHttpExceptions: true };
  if (body !== void 0) {
    o.contentType = h["Content-Type"] || "application/json";
    o.payload = body;
  }
  delete h["Content-Type"];
  let r, code;
  for (let essai = 0; ; essai++) {
    ouvertes++;
    r = UrlFetchApp.fetch(String(url), o);
    code = r.getResponseCode();
    if (method !== "GET" || essai >= 2 || !(code === 429 || code >= 500)) break;
    Utilities.sleep(essai ? 4e3 : 1e3);
  }
  return { ok: code >= 200 && code < 300, status: code, text: () => r.getContentText(), json: () => JSON.parse(r.getContentText()) };
}
function fetchEnsemble(urls, { headers = {} } = {}) {
  const demande = (url) => ({ url, method: "get", headers: { ...headers, "X-Goog-User-Project": PROJET }, muteHttpExceptions: true });
  ouvertes += urls.length;
  const rs = UrlFetchApp.fetchAll(urls.map(demande));
  return rs.map((r, i) => {
    const c = r.getResponseCode();
    return c === 429 || c >= 500 ? fetch(urls[i], { headers }) : { ok: c >= 200 && c < 300, status: c, json: () => JSON.parse(r.getContentText()) };
  });
}
function setTimeout(f, ms) {
  Utilities.sleep(ms || 0);
  f();
}
function Promesse(f) {
  f(() => {
  }, (e) => {
    throw e;
  });
}
Promesse.all = (l) => l;
var enc = (s) => encodeURIComponent(s).replace(/%20/g, "+");
var dec = (s) => decodeURIComponent(String(s).replace(/\+/g, " "));
var URLSearchParams = class {
  constructor(o) {
    this.l = typeof o === "string" ? o.replace(/^\?/, "").split("&").filter(Boolean).map((x) => {
      const i = x.indexOf("=");
      return i < 0 ? [dec(x), ""] : [dec(x.slice(0, i)), dec(x.slice(i + 1))];
    }) : Object.entries(o || {}).map(([k, v]) => [k, String(v)]);
  }
  get(k) {
    const x = this.l.find((e) => e[0] === k);
    return x ? x[1] : null;
  }
  set(k, v) {
    const x = this.l.find((e) => e[0] === k);
    if (x) x[1] = String(v);
    else this.l.push([k, String(v)]);
  }
  toString() {
    return this.l.map(([k, v]) => enc(k) + "=" + enc(v)).join("&");
  }
};
var URL = class {
  constructor(t4) {
    const m = String(t4).match(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)(\?[^#]*)?/i);
    if (!m) throw new Error("adresse invalide");
    this.pathname = m[1] || "/";
    this.searchParams = new URLSearchParams(m[2] || "");
  }
};
function createHash() {
  let s = "";
  return { update(x) {
    s += x;
    return this;
  }, digest: () => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, s, Utilities.Charset.UTF_8).map((b) => ("0" + (b & 255).toString(16)).slice(-2)).join("") };
}
var GoogleAuth = class {
  getClient() {
    return { getAccessToken: () => ({ token: ScriptApp.getOAuthToken() }) };
  }
};
var initializeApp = () => ({});
var getApps = () => [1];
var Timestamp = class _Timestamp {
  constructor(ms, iso) {
    this.ms = ms;
    this.iso = iso || new Date(ms).toISOString();
  }
  static now() {
    return new _Timestamp(Date.now());
  }
  static fromDate(d) {
    return new _Timestamp(d.getTime());
  }
  static fromMillis(ms) {
    return new _Timestamp(ms);
  }
  toDate() {
    return new Date(this.ms);
  }
  toMillis() {
    return this.ms;
  }
};
var horodatage = (iso) => new Timestamp(Date.parse(iso.replace(/(\.\d{3})\d+/, "$1")), iso);
var estObjet = (v) => v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Timestamp) && Object.prototype.toString.call(v) !== "[object Date]";
function coder(v) {
  if (v === null) return { nullValue: null };
  if (v === void 0) throw new Error("valeur manquante");
  if (v instanceof Timestamp) return { timestampValue: v.iso };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return Number.isSafeInteger(v) ? { integerValue: String(v) } : { doubleValue: Number.isFinite(v) ? v : String(v) };
  if (typeof v === "string") return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(coder) } };
  if (estObjet(v)) return { mapValue: { fields: champs(v) } };
  return { timestampValue: v.toISOString() };
}
var champs = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, coder(v)]));
function decoder(v) {
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("timestampValue" in v) return horodatage(v.timestampValue);
  if ("mapValue" in v) return objet(v.mapValue.fields);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decoder);
  if ("nullValue" in v) return null;
  return v[Object.keys(v)[0]];
}
var objet = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, decoder(v)]));
var nomChamp = (k) => /^[A-Za-z_]\w*$/.test(k) ? k : "`" + k.replace(/\\/g, "\\\\").replace(/`/g, "\\`") + "`";
var feuilles = (o, avant = "") => Object.entries(o).flatMap(([k, v]) => estObjet(v) && Object.keys(v).length ? feuilles(v, avant + nomChamp(k) + ".") : [avant + nomChamp(k)]);
var racine = () => `projects/${process.env.FIREBASE_PROJECT || PROJET}/databases/(default)/documents`;
function rest(suite, corps, tolere404) {
  const o = { method: corps ? "post" : "get", headers: entetesGoogle(), muteHttpExceptions: true };
  if (corps) {
    o.contentType = "application/json";
    o.payload = JSON.stringify(corps);
  }
  let r, code;
  for (let essai = 0; ; essai++) {
    ouvertes++;
    r = UrlFetchApp.fetch("https://firestore.googleapis.com/v1/" + racine() + suite, o);
    code = r.getResponseCode();
    if (essai >= 2 || !(code === 503 || code === 429)) break;
    Utilities.sleep(1e3 * (essai + 1));
  }
  if (code === 404 && tolere404) return null;
  if (code !== 200) {
    const e = new Error("Firestore " + code + " : " + r.getContentText().slice(0, 300));
    e.code = code;
    e.conflit = code === 409 || /FAILED_PRECONDITION|ABORTED/.test(e.message);
    throw e;
  }
  return JSON.parse(r.getContentText());
}
var ecrire = (writes) => rest(":commit", { writes });
var Instantane = class {
  constructor(ref, d) {
    this.ref = ref;
    this.id = ref.id;
    this.exists = !!d;
    this.d = d;
    this.updateTime = d ? horodatage(d.updateTime) : void 0;
  }
  data() {
    return this.exists ? objet(this.d.fields) : void 0;
  }
};
var Doc = class {
  constructor(chemin) {
    this.path = chemin;
    this.id = chemin.split("/").pop();
  }
  get nom() {
    return racine() + "/" + this.path;
  }
  collection(n) {
    return new Collection(this.path + "/" + n);
  }
  get() {
    return new Instantane(this, rest("/" + this.path.split("/").map(encodeURIComponent).join("/"), null, true));
  }
  ecritureSet(o, opt) {
    const w = { update: { name: this.nom, fields: champs(o) } };
    if (opt && opt.merge) w.updateMask = { fieldPaths: feuilles(o) };
    return w;
  }
  ecritureUpdate(o, quand2) {
    return { update: { name: this.nom, fields: champs(o) }, updateMask: { fieldPaths: Object.keys(o).map(nomChamp) }, currentDocument: quand2 ? { updateTime: quand2 } : { exists: true } };
  }
  set(o, opt) {
    ecrire([this.ecritureSet(o, opt)]);
  }
  update(o) {
    ecrire([this.ecritureUpdate(o)]);
  }
  delete() {
    ecrire([{ delete: this.nom }]);
  }
};
var OPS = { "==": "EQUAL", ">=": "GREATER_THAN_OR_EQUAL", ">": "GREATER_THAN", "<=": "LESS_THAN_OR_EQUAL", "<": "LESS_THAN", in: "IN" };
var Requete = class _Requete {
  constructor(chemin, filtres = [], max = 0) {
    this.path = chemin;
    this.filtres = filtres;
    this.max = max;
  }
  where(k, op, v) {
    return new _Requete(this.path, [...this.filtres, { fieldFilter: { field: { fieldPath: nomChamp(k) }, op: OPS[op], value: coder(v) } }], this.max);
  }
  limit(n) {
    return new _Requete(this.path, this.filtres, n);
  }
  get() {
    const p = this.path.split("/"), id = p.pop(), f = this.filtres;
    const q = { from: [{ collectionId: id }] };
    if (f.length) q.where = f.length === 1 ? f[0] : { compositeFilter: { op: "AND", filters: f } };
    if (this.max) q.limit = this.max;
    const docs = rest((p.length ? "/" + p.map(encodeURIComponent).join("/") : "") + ":runQuery", { structuredQuery: q }).filter((x) => x.document).map((x) => new Instantane(new Doc(this.path + "/" + x.document.name.split("/").pop()), x.document));
    return { docs, size: docs.length, empty: !docs.length };
  }
};
var Collection = class extends Requete {
  doc(id) {
    return new Doc(this.path + "/" + (id || Utilities.getUuid().replace(/-/g, "").slice(0, 20)));
  }
  add(o) {
    const r = this.doc();
    ecrire([{ update: { name: r.nom, fields: champs(o) }, currentDocument: { exists: false } }]);
    return r;
  }
};
var base = {
  collection: (n) => new Collection(n),
  doc: (p) => new Doc(p),
  // Chaque document lu dans la transaction doit être resté le même au moment d'écrire ; sinon on recommence.
  runTransaction(f) {
    for (let essai = 0; ; essai++) {
      const lus = {}, writes = [];
      const r = f({ get: (ref) => {
        const s = ref.get();
        lus[ref.path] = s;
        return s;
      }, update: (ref, o) => {
        writes.push(ref.ecritureUpdate(o, lus[ref.path] && lus[ref.path].d.updateTime));
      } });
      if (!writes.length) return r;
      try {
        ecrire(writes);
        return r;
      } catch (e) {
        if (!e.conflit || essai >= 4) throw e;
      }
    }
  },
  recursiveDelete(ref) {
    const ids = rest("/" + ref.path.split("/").map(encodeURIComponent).join("/") + ":listCollectionIds", { pageSize: 100 }).collectionIds || [];
    ids.forEach((c) => ref.collection(c).get().docs.forEach((d) => base.recursiveDelete(d.ref)));
    ref.delete();
  }
};
var getFirestore = () => base;

// scripts/sync-agenda.mjs
process.env.TZ = process.env.TZ || "Europe/Paris";
var CAL = process.env.CALENDAR_ID || "lesbergersduseignanx@gmail.com";
var BASE = process.env.CALENDAR_API_BASE || "https://www.googleapis.com/calendar/v3";
var PROJECT = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
var APP_URL = "https://bergers-du-seignanx.web.app/#evenement/";
var LABELS = { sortie: "Sortie", entrainement: "Entraînement", evenement: "Événement" };
var EMOJI = { sortie: "🚌", entrainement: "👟", evenement: "🎉" };
initializeApp({ projectId: PROJECT });
var db = getFirestore();
var jeton = process.env.CALENDAR_FAKE_TOKEN || null;
 function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/calendar.events"] });
  const t4 =  ( auth.getClient()).getAccessToken();
  jeton = t4.token;
  return jeton;
}
 function api(method, chemin, corps) {
  const r =  fetch(`${BASE}/calendars/${encodeURIComponent(CAL)}/events${chemin}`, {
    method,
    headers: { Authorization: "Bearer " +  token(), "Content-Type": "application/json" },
    body: corps ? JSON.stringify(corps) : void 0
  });
  if (r.status === 204) return null;
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) {
    const err = new Error(`Google Agenda ${method} ${r.status} : ${j.error && j.error.message || ""}`);
    err.status = r.status;
    throw err;
  }
  return j;
}
var versDate = (ts) => ts && ts.toDate ? ts.toDate() : ts ? new Date(ts) : null;
var jour = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function versGoogle(id, e) {
  const debut = versDate(e.debut);
  const fin = versDate(e.fin) || new Date(debut.getTime() + 2 * 36e5);
  const lignes = [
    `${EMOJI[e.type] || ""} ${LABELS[e.type] || "Événement"} des Bergers du Seignanx`,
    e.rdv ? "Rendez-vous : " + e.rdv : "",
    e.tenue ? "Tenue : " + e.tenue : "",
    e.description || "",
    "Je réponds dans l’appli : " + APP_URL + id
  ].filter(Boolean);
  const g = {
    summary: `${EMOJI[e.type] || ""} ${e.titre || ""}`.trim(),
    location: e.lieu || "",
    description: lignes.join("\n\n"),
    extendedProperties: { private: { bergersId: id } }
  };
  if (e.journee) {
    g.start = { date: jour(debut) };
    g.end = { date: jour(new Date(Math.max(fin.getTime(), debut.getTime()) + 864e5)) };
  } else {
    g.start = { dateTime: debut.toISOString(), timeZone: "Europe/Paris" };
    g.end = { dateTime: (fin > debut ? fin : new Date(debut.getTime() + 2 * 36e5)).toISOString(), timeZone: "Europe/Paris" };
  }
  return g;
}
function depuisGoogle(g) {
  const journee = !!g.start.date;
  const debut = journee ? /* @__PURE__ */ new Date(g.start.date + "T00:00:00") : new Date(g.start.dateTime);
  let fin = null;
  if (g.end) fin = journee ? new Date((/* @__PURE__ */ new Date(g.end.date + "T00:00:00")).getTime() - 6e4) : new Date(g.end.dateTime);
  return {
    titre: String(g.summary || "Sans titre").replace(/^(🚌|👟|🎉)\s*/u, "").slice(0, 120),
    lieu: String(g.location || "").slice(0, 200),
    debut: Timestamp.fromDate(debut),
    fin: fin ? Timestamp.fromDate(fin) : null,
    journee
  };
}
function devinerType(titre) {
  const t4 = titre.toLowerCase();
  if (/entra[iî]nement|r[ée]p[ée]t|cours/.test(t4)) return "entrainement";
  if (/sortie|d[ée]fil[ée]|f[êe]te|festival|march[ée]|animation|spectacle|prestation/.test(t4)) return "sortie";
  return "evenement";
}
 function listerGoogle(timeMin, timeMax) {
  const items = [];
  let pageToken = "";
  do {
    const p = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: "true", maxResults: "250" });
    if (pageToken) p.set("pageToken", pageToken);
    const r =  api("GET", "?" + p.toString());
    items.push(...r.items || []);
    pageToken = r.nextPageToken || "";
  } while (pageToken);
  return items.filter((g) => g.status !== "cancelled" && g.start);
}
var ordinaire = (g) => !g.eventType || g.eventType === "default";
 function synchroniser(options = {}) {
  const maintenant = /* @__PURE__ */ new Date();
  const timeMin = new Date(maintenant.getTime() - 864e5);
  const timeMax = new Date(maintenant.getTime() + 365 * 864e5);
  const stats = { importes: 0, envoyes: 0, versAppli: 0, versGoogle: 0, supprAppli: 0, supprGoogle: 0 };
  const google =  listerGoogle(timeMin, timeMax);
  const sansDetails = google.length > 0 && google.every((g) => !g.summary && !g.location && !g.description);
  if (sansDetails) {
    throw new Error("Google ne donne que les disponibilités : partagez l’agenda des Bergers avec le compte de service, droit « Apporter des modifications aux événements ».");
  }
  const cfgRef = db.collection("config").doc("agenda");
  const cfgSnap =  cfgRef.get();
  const cfg = cfgSnap.exists ? cfgSnap.data() : {};
  const index = { ...cfg.index || {} };
  const derniere = cfg.derniereSynchro ? cfg.derniereSynchro.toMillis() : 0;
  const complet = options.complet ?? (!cfg.index || maintenant.getMinutes() % 30 < 5 || maintenant - derniere > 20 * 6e4);
  const charge = /* @__PURE__ */ new Map();
  const garder = (d) => {
    const e = { id: d.id, ref: d.ref, ...d.data() };
    charge.set(e.id, e);
    return e;
  };
  if (complet) {
    ( db.collection("evenements").where("debut", ">=", Timestamp.fromDate(timeMin)).get()).docs.forEach(garder);
  } else {
    ( db.collection("evenements").where("modifieLe", ">", Timestamp.fromMillis(derniere - 12e4)).get()).docs.forEach(garder);
  }
  const parGoogleId = new Map([...charge.values()].filter((e) => e.googleId).map((e) => [e.googleId, e]));
  const lire2 =  (id) => {
    if (charge.has(id)) return charge.get(id);
    const d =  db.collection("evenements").doc(id).get();
    return d.exists ? garder(d) : null;
  };
  const vusGoogle = /* @__PURE__ */ new Set();
  const vusAppli = /* @__PURE__ */ new Set();
  for (const g of google) {
    vusGoogle.add(g.id);
    if (!ordinaire(g) && !index[g.id] && !parGoogleId.has(g.id)) continue;
    const bergersId = g.extendedProperties && g.extendedProperties.private && g.extendedProperties.private.bergersId;
    const entree = index[g.id];
    let e = parGoogleId.get(g.id) || bergersId && charge.get(bergersId) || null;
    if (!e && entree) {
      if (!complet && g.updated === entree.u) {
        vusAppli.add(entree.id);
        continue;
      }
      e =  lire2(entree.id);
      if (!e) {
         api("DELETE", "/" + encodeURIComponent(g.id));
        delete index[g.id];
        stats.supprGoogle++;
        continue;
      }
    }
    if (!e && bergersId) {
      e =  lire2(bergersId);
      if (!e) {
         api("DELETE", "/" + encodeURIComponent(g.id));
        stats.supprGoogle++;
        continue;
      }
    }
    const now = Timestamp.now();
    if (!e) {
      const f = depuisGoogle(g);
      const ref =  db.collection("evenements").add({
        type: devinerType(f.titre),
        ...f,
        rdv: "",
        tenue: "",
        description: String(g.description || "").slice(0, 2e3),
        besoinEchasses: 0,
        besoinSol: 0,
        taches: [],
        googleId: g.id,
        gMaj: g.updated || "",
        origine: "google",
        modifieLe: now,
        gSyncLe: now,
        modifiePar: "Google Agenda"
      });
      index[g.id] = { id: ref.id, u: g.updated || "", d: f.debut.toMillis() };
      vusAppli.add(ref.id);
      stats.importes++;
      continue;
    }
    vusAppli.add(e.id);
    const reparer = e.titre === "Sans titre" && !!g.summary || !bergersId && e.type === "evenement" && devinerType(e.titre) !== "evenement";
    const googleChange = reparer || !!e.gMaj && g.updated !== e.gMaj;
    const appliChange = !e.gMaj || !e.gSyncLe || e.modifieLe && e.modifieLe.toMillis() > e.gSyncLe.toMillis() + 1500;
    let u = e.gMaj || g.updated || "";
    if (googleChange) {
      const f = depuisGoogle(g);
      if (!bergersId) {
        f.description = String(g.description || "").slice(0, 2e3);
        if (e.type === "evenement") f.type = devinerType(f.titre);
      }
       e.ref.update({ ...f, googleId: g.id, gMaj: g.updated || "", modifieLe: now, gSyncLe: now, modifiePar: "Google Agenda" });
      u = g.updated || "";
      stats.versAppli++;
    } else if (appliChange) {
      const r =  api("PATCH", "/" + encodeURIComponent(g.id), versGoogle(e.id, e));
       e.ref.update({ googleId: g.id, gMaj: r.updated || "", gSyncLe: now, modifieLe: now });
      u = r.updated || "";
      stats.versGoogle++;
    }
    const d = versDate(e.debut);
    index[g.id] = { id: e.id, u, d: d ? d.getTime() : 0 };
  }
  for (const [gid, entree] of Object.entries(index)) {
    if (vusGoogle.has(gid)) continue;
    if (entree.d >= timeMin.getTime() && entree.d <= timeMax.getTime()) {
       db.recursiveDelete(db.collection("evenements").doc(entree.id));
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
         db.recursiveDelete(e.ref);
        stats.supprAppli++;
      }
    } else if (d >= timeMin) {
      const r =  api("POST", "", versGoogle(e.id, e));
      const now = Timestamp.now();
       e.ref.update({ googleId: r.id, gMaj: r.updated || "", gSyncLe: now, modifieLe: now });
      index[r.id] = { id: e.id, u: r.updated || "", d: d.getTime() };
      stats.envoyes++;
    }
  }
   cfgRef.set({ derniereSynchro: Timestamp.now(), complet, index, ...stats });
  return stats;
}

// scripts/sync-agendas.mjs
process.env.TZ = process.env.TZ || "Europe/Paris";
var PRINCIPAL = process.env.CALENDAR_ID || "lesbergersduseignanx@gmail.com";
var BASE2 = process.env.CALENDAR_API_BASE || "https://www.googleapis.com/calendar/v3";
var PROJECT2 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
initializeApp({ projectId: PROJECT2 });
var db2 = getFirestore();
var jeton2 = process.env.CALENDAR_FAKE_TOKEN || null;
 function token2() {
  if (jeton2) return jeton2;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/calendar"] });
  jeton2 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton2;
}
 function api2(method, chemin, corps) {
  const r =  fetch(BASE2 + chemin, { method, headers: { Authorization: "Bearer " +  token2(), "Content-Type": "application/json" }, body: corps ? JSON.stringify(corps) : void 0 });
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) {
    const e = new Error(`Google Agenda ${method} ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return j;
}
function idAgenda(v) {
  let t4 = String(v || "").trim();
  try {
    const u = new URL(t4);
    t4 = u.searchParams.get("src") || u.searchParams.get("cid") || decodeURIComponent(u.pathname.split("/").find((x) => x.includes("%40") || x.includes("@")) || t4);
  } catch {
  }
  t4 = decodeURIComponent(t4).trim();
  return /^[^\s@]+@[^\s@]+$/.test(t4) ? t4 : "";
}
var cle = (id) => createHash("sha1").update(id).digest("hex").slice(0, 16);
var plier = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
function rolesParDefaut(nom) {
  const n = plier(nom);
  if (/bureau/.test(n)) return ["bureau"];
  if (/\bca\b|conseil/.test(n)) return ["ca"];
  if (/entrain|repet|sortie|prestation|spectacle|danse/.test(n)) return ["echasses", "sol", "entraineur"];
  if (/commission/.test(n)) return ["bureau"];
  if (/feri|vacances|holiday|anniv|evenement|evenements|membre|association/.test(n)) return ["tous"];
  return [];
}
var jour2 = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function versGoogle2(o) {
  const g = { summary: String(o.titre || "").slice(0, 200), location: String(o.lieu || "").slice(0, 200), description: String(o.description || "").slice(0, 2e3) };
  if (o.kind === "delete") return null;
  if (o.journee || !o.heure) {
    const d = /* @__PURE__ */ new Date(o.date + "T12:00:00"), f = /* @__PURE__ */ new Date((o.dateFin || o.date) + "T12:00:00");
    g.start = { date: jour2(d) };
    g.end = { date: jour2(new Date(Math.max(f, d) + 864e5)) };
  } else {
    const debut = /* @__PURE__ */ new Date(`${o.date}T${o.heure}:00`);
    let fin = o.heureFin ? /* @__PURE__ */ new Date(`${o.dateFin || o.date}T${o.heureFin}:00`) : new Date(debut.getTime() + 2 * 36e5);
    if (!(fin > debut)) fin = new Date(debut.getTime() + 2 * 36e5);
    g.start = { dateTime: debut.toISOString(), timeZone: "Europe/Paris" };
    g.end = { dateTime: fin.toISOString(), timeZone: "Europe/Paris" };
  }
  return g;
}
 function lister(calId, timeMin, timeMax) {
  const items = [];
  let pageToken = "";
  do {
    const p = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250" });
    if (pageToken) p.set("pageToken", pageToken);
    const r =  api2("GET", `/calendars/${encodeURIComponent(calId)}/events?${p}`);
    items.push(...r.items || []);
    pageToken = r.nextPageToken || "";
  } while (pageToken && items.length < 1500);
  return items.filter((g) => g.status !== "cancelled" && g.start).slice(0, 800).map((g) => ({
    i: g.id,
    t: String(g.summary || "Occupé").slice(0, 120),
    l: String(g.location || "").slice(0, 160),
    d: g.start.date || g.start.dateTime,
    f: g.end ? g.end.date || g.end.dateTime : "",
    j: !!g.start.date,
    x: String(g.description || "").replace(/<[^>]+>/g, " ").slice(0, 400)
  }));
}
 function synchroniserAgendas() {
  const confSnap =  db2.collection("agendasConf").doc("main").get();
  const conf = confSnap.exists ? confSnap.data() : {};
  const stats = { agendas: 0, ajoutes: 0, evenements: 0, ecrits: 0, retires: 0, erreurs: 0 };
  const liste =  api2("GET", "/users/me/calendarList?maxResults=250&showHidden=true");
  const connus = new Set((liste.items || []).map((c) => c.id));
  const echecs = [];
  for (const id of (conf.ajouts || []).map(idAgenda)) {
    if (!id || connus.has(id) || id === PRINCIPAL) continue;
    try {
       api2("POST", "/users/me/calendarList", { id });
      stats.ajoutes++;
    } catch (e) {
      stats.erreurs++;
      echecs.push({ id, code: e.status || 0 });
    }
  }
  let permis = null;
  if (process.env.AGENDAS_CONNUS) {
    const trouves2 = ( db2.collection("agendasConf").doc("trouves").get()).data();
    if (!trouves2) throw new Error("liste des agendas reliés introuvable");
    permis = new Set([...(trouves2.liste || []).map((x) => x.id), ...(conf.ajouts || []).map(idAgenda)].filter((id) => id && !(conf.masques || []).includes(id)));
    for (const x of trouves2.liste || []) {
      if (!permis.has(x.id) || connus.has(x.id)) continue;
      try {
         api2("POST", "/users/me/calendarList", { id: x.id });
        stats.ajoutes++;
      } catch (e) {
        throw new Error("un agenda relié n’est pas partagé avec ce compte (code " + (e.status || 0) + ")");
      }
    }
  }
  const items = stats.ajoutes ? ( api2("GET", "/users/me/calendarList?maxResults=250&showHidden=true")).items || [] : liste.items || [];
  if (permis && ( db2.collection("agendasConf").doc("trouves").get()).data().liste.some((x) => ["owner", "writer"].includes(x.acces) && !items.some((c) => c.id === x.id && ["owner", "writer"].includes(c.accessRole)))) throw new Error("un agenda relié n’est pas modifiable avec ce compte");
  const agendas = items.filter((c) => !permis || permis.has(c.id)).filter((c) => c.id !== PRINCIPAL && !c.primary && !/gserviceaccount\.com$/.test(c.id) && !(conf.masques || []).includes(c.id));
  const parCle = new Map(agendas.map((c) => [cle(c.id), c]));
  const ops =  db2.collection("agendasOps").where("status", "==", "pending").limit(50).get();
  for (const d of ops.docs) {
    const o = d.data(), c = parCle.get(o.key);
    try {
      if (!c) throw new Error("agenda inconnu");
      if (!["owner", "writer"].includes(c.accessRole)) throw new Error("pas le droit de modifier cet agenda");
      const corps = versGoogle2(o);
      const base2 = `/calendars/${encodeURIComponent(c.id)}/events`;
      if (o.kind === "add")  api2("POST", base2, corps);
      else if (o.kind === "edit")  api2("PATCH", `${base2}/${encodeURIComponent(o.eventId)}`, corps);
      else if (o.kind === "delete")  attraper(() => api2("DELETE", `${base2}/${encodeURIComponent(o.eventId)}`), (e) => {
        if (e.status !== 410 && e.status !== 404) throw e;
      });
       d.ref.update({ status: "ok", fait: Timestamp.now() });
      stats.ops = (stats.ops || 0) + 1;
    } catch (e) {
       d.ref.update({ status: "error", erreur: String(e.message || e).slice(0, 200) });
      stats.erreurs++;
    }
  }
  const maintenant = /* @__PURE__ */ new Date();
  const debutSaison = new Date(maintenant.getMonth() >= 8 ? maintenant.getFullYear() : maintenant.getFullYear() - 1, 8, 1);
  const timeMin = new Date(Math.min(debutSaison.getTime(), maintenant.getTime() - 31 * 864e5)), timeMax = new Date(maintenant.getTime() + 365 * 864e5);
  const trouves = [], publics = [], gardes = /* @__PURE__ */ new Set();
  for (const c of agendas) {
    const k = cle(c.id), nom = c.summaryOverride || c.summary || "Agenda";
    const roles = Array.isArray((conf.roles || {})[c.id]) ? conf.roles[c.id] : rolesParDefaut(nom);
    trouves.push({ id: c.id, key: k, nom, acces: c.accessRole || "", choisi: Array.isArray((conf.roles || {})[c.id]), roles });
    let evts;
    try {
      evts =  lister(c.id, timeMin, timeMax);
    } catch {
      stats.erreurs++;
      continue;
    }
    stats.agendas++;
    stats.evenements += evts.length;
    gardes.add(k);
    publics.push({ key: k, nom, couleur: c.backgroundColor || "#5b8def", roles, genre: String((conf.genres || {})[c.id] || ""), modifiable: ["owner", "writer"].includes(c.accessRole) });
    const empreinte = createHash("sha1").update(JSON.stringify([nom, roles, c.backgroundColor, evts])).digest("hex");
    const ref = db2.collection("agendasEvts").doc(k);
    const avant =  ref.get();
    if (avant.exists && avant.data().empreinte === empreinte) continue;
     ref.set({ nom, couleur: c.backgroundColor || "#5b8def", roles, evts, empreinte, modifiable: ["owner", "writer"].includes(c.accessRole), maj: Timestamp.now() });
    stats.ecrits++;
  }
  for (const d of ( db2.collection("agendasEvts").get()).docs) {
    if (!gardes.has(d.id)) {
       d.ref.delete();
      stats.retires++;
    }
  }
   db2.collection("agendasConf").doc("trouves").set({ liste: trouves, echecs, maj: Timestamp.now() });
   db2.collection("config").doc("agendasListe").set({ liste: publics, maj: Timestamp.now() });
  return stats;
}

// scripts/notifier.mjs
var PROJECT3 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
var FCM = process.env.FCM_API_BASE || `https://fcm.googleapis.com/v1/projects/${PROJECT3}/messages:send`;
var APPLI = "https://bergers-du-seignanx.web.app";
if (!getApps().length) initializeApp({ projectId: PROJECT3 });
var db3 = getFirestore();
var jeton3 = process.env.FCM_FAKE_TOKEN || null;
 function token3() {
  if (jeton3) return jeton3;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
  jeton3 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton3;
}
var BUREAU = ["presidente", "vice_president", "secretaire", "tresoriere", "bureau"];
var PRESIDENCE = ["presidente", "vice_president"];
var a = (u, rs) => (u.roles || []).some((r) => rs.includes(r));
function concernes(cible, users) {
  const actifs = users.filter((u) => u.statut === "actif");
  if (cible.genre === "tous") return actifs;
  if (cible.genre === "uid") return actifs.filter((u) => u.id === cible.uid);
  if (cible.genre === "musiciens") return actifs.filter((u) => a(u, ["musicien"]));
  if (cible.genre === "danse") return actifs.filter((u) => a(u, [...cible.danse ? [cible.danse] : ["echasses", "sol"], "entraineur", ...PRESIDENCE]));
  if (cible.genre === "roles") {
    const rs = cible.roles || [];
    if (rs.includes("tous") || rs.includes("membre")) return actifs;
    return actifs.filter((u) => a(u, rs) || rs.includes("bureau") && a(u, BUREAU) || rs.some((c) => c.startsWith("commission:") && (u.commissions || []).includes(c.slice(11))));
  }
  return [];
}
function danseDe(e, titre) {
  if (e && (e.danse === "echasses" || e.danse === "sol")) return e.danse;
  if (titre == null) return "";
  const ech = /[ée]chass/i.test(titre), sol = /\bsol\b/i.test(titre);
  return ech && !sol ? "echasses" : sol && !ech ? "sol" : "";
}
var genreNom = (n) => /entra[iî]n/i.test(n || "") ? "entrainement" : /sortie/i.test(n || "") ? "sortie" : /[ée]v[èéeê]n/i.test(n || "") ? "evenement" : "";
var genreAgenda = (nom, choix) => choix === "autre" ? "" : choix || genreNom(nom) || "";
var voitAgendaU = (u, roles) => a(u, BUREAU) || roles.some((r) => r === "tous" || r === "membre") || a(u, ["parent"]) && roles.some((r) => r === "echasses" || r === "sol") || roles.some((r) => r === "bureau" ? a(u, BUREAU) : a(u, [r]));
var quand = (d, journee) => {
  const j = d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Paris" });
  return journee ? j : j + " à " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).replace(":", "h");
};
var TITRES = { sortie: "🚌 Nouvelle sortie", entrainement: "👟 Nouvel entraînement", evenement: "🎉 Nouvel événement" };
var toD = (v) => v && v.toDate ? v.toDate() : v ? new Date(v) : null;
 function envoyer(jetonFcm, m) {
  const r =  fetch(FCM, {
    method: "POST",
    headers: { Authorization: "Bearer " +  token3(), "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token: jetonFcm, webpush: { headers: { Urgency: "high", TTL: "86400" }, data: { titre: m.titre, corps: m.corps, lien: m.lien, tag: m.tag } } } })
  });
  if (r.ok) return "ok";
  const j =  attraper(() => r.json(), () => ({}));
  const code = j.error && (j.error.details || []).map((x) => x.errorCode).find(Boolean) || j.error && j.error.status || "";
  return r.status === 404 || code === "UNREGISTERED" || code === "INVALID_ARGUMENT" ? "perime" : "erreur:" + r.status;
}
 function main() {
  const maintenant = /* @__PURE__ */ new Date();
  const refEtat = db3.doc("notifsEtat/main");
  const etatSnap =  refEtat.get();
  const init = !etatSnap.exists;
  const etat = etatSnap.exists ? etatSnap.data() : {};
  const vus = { app: new Set(etat.app || []), reu: new Set(etat.reu || []), ext: new Set(etat.ext || []), mus: new Set(etat.mus || []), tac: new Set(etat.tac || []), rap: new Set(etat.rap || []) };
  const aEnvoyer = [];
  const futur = (d) => d && d >= maintenant;
  const evs = ( db3.collection("evenements").where("debut", ">=", Timestamp.fromDate(new Date(maintenant.getTime() - 864e5))).get()).docs;
  const garderApp = /* @__PURE__ */ new Set(), garderMus = /* @__PURE__ */ new Set();
  for (const d of evs) {
    const e = d.data(), debut = toD(e.debut);
    if (!futur(debut)) continue;
    garderApp.add(d.id);
    const corps = [e.titre || "Rendez-vous", quand(debut, e.journee), e.lieu].filter(Boolean).join(" · ");
    const lien = `${APPLI}/#evenement/${d.id}`;
    if (!vus.app.has(d.id)) aEnvoyer.push({ cible: { genre: e.type === "evenement" ? "tous" : "danse", danse: danseDe(e) }, titre: TITRES[e.type] || "📅 Nouveau rendez-vous", corps, lien, tag: d.id });
    if (e.besoinMusiciens) {
      garderMus.add(d.id);
      if (!vus.mus.has(d.id)) aEnvoyer.push({ cible: { genre: "musiciens" }, titre: "🎵 On a besoin de musiciens", corps, lien, tag: "m-" + d.id });
    }
  }
  const garderRap = /* @__PURE__ */ new Set(), rappels = [];
  for (const d of evs) {
    const e = d.data(), debut = toD(e.debut);
    if (!futur(debut) || !["sortie", "entrainement"].includes(e.type)) continue;
    const reste = debut - maintenant;
    if (reste > 3 * 864e5 || reste <= 2 * 864e5) continue;
    garderRap.add(d.id);
    if (vus.rap.has(d.id)) continue;
    const reps = new Set(( d.ref.collection("presences").get()).docs.filter((x) => ["oui", "non"].includes(x.data().reponse)).map((x) => x.id));
    const ferme = new Date(debut.getTime() - 2 * 864e5);
    rappels.push({ id: d.id, reps, danse: danseDe(e), pour: () => true, titre: (e.type === "sortie" ? "🚌" : "👟") + " Vous venez ? Pensez à répondre", corps: [e.titre || "Rendez-vous", quand(debut, e.journee), "réponses fermées le " + quand(ferme)].filter(Boolean).join(" · "), lien: `${APPLI}/#evenement/${d.id}`, tag: "rap-" + d.id });
  }
  const liste = Object.fromEntries(((( db3.doc("config/agendasListe").get()).data() || {}).liste || []).map((x) => [x.key, x]));
  for (const c of ( db3.collection("agendasEvts").get()).docs) {
    const ag = c.data(), info = liste[c.id] || {}, genre = genreAgenda(ag.nom || info.nom, info.genre);
    if (!["sortie", "entrainement"].includes(genre)) continue;
    const roles = ag.roles || [];
    for (const x of ag.evts || []) {
      const debut = x.j ? /* @__PURE__ */ new Date(x.d + "T00:00:00+01:00") : new Date(x.d);
      if (!futur(debut)) continue;
      const reste = debut - maintenant;
      if (reste > 3 * 864e5 || reste <= 2 * 864e5) continue;
      const id = c.id + "__" + x.i;
      garderRap.add("x-" + id);
      if (vus.rap.has("x-" + id)) continue;
      const reps = new Set(( db3.collection("agendasPres").doc(id).collection("reponses").get()).docs.filter((y) => ["oui", "non"].includes(y.data().reponse)).map((y) => y.id));
      const ferme = new Date(debut.getTime() - 2 * 864e5);
      rappels.push({ id, reps, danse: danseDe(null, x.t || ""), pour: (u) => voitAgendaU(u, roles), titre: (genre === "sortie" ? "🚌" : "👟") + " Vous venez ? Pensez à répondre", corps: [x.t || "Rendez-vous", quand(debut, x.j), "réponses fermées le " + quand(ferme, x.j)].filter(Boolean).join(" · "), lien: `${APPLI}/#evenement/${encodeURIComponent("x~" + c.id + "~" + x.i)}`, tag: "rap-x-" + id });
    }
  }
  const reus = ( db3.collection("reunions").where("debut", ">=", Timestamp.fromDate(maintenant)).get()).docs;
  const garderReu = /* @__PURE__ */ new Set();
  for (const d of reus) {
    const r = d.data(), debut = toD(r.debut);
    garderReu.add(d.id);
    if (!vus.reu.has(d.id)) aEnvoyer.push({ cible: { genre: "roles", roles: r.convoques || [] }, titre: "📨 Vous êtes convoqué(e)", corps: [r.titre || "Réunion", quand(debut), r.lieu].filter(Boolean).join(" · "), lien: `${APPLI}/#accueil`, tag: "r-" + d.id });
  }
  const garderExt = /* @__PURE__ */ new Set();
  for (const c of ( db3.collection("agendasEvts").get()).docs) {
    const ag = c.data();
    for (const x of ag.evts || []) {
      const debut = x.j ? /* @__PURE__ */ new Date(x.d + "T00:00:00") : new Date(x.d);
      if (!futur(debut)) continue;
      const id = c.id + "~" + x.i;
      garderExt.add(id);
      if (!vus.ext.has(id)) aEnvoyer.push({ cible: { genre: "roles", roles: ag.roles || [] }, titre: "📅 Nouveau · " + (ag.nom || "Agenda"), corps: [x.t || "Rendez-vous", quand(debut, x.j), x.l].filter(Boolean).join(" · "), lien: `${APPLI}/#evenement/${encodeURIComponent("x~" + id)}`, tag: "x-" + id });
    }
  }
  for (const m of ( db3.collection("musiciens").get()).docs) {
    const v = m.data(), debut = toD(v.debut);
    if (!futur(debut)) continue;
    const id = "x-" + m.id;
    garderMus.add(id);
    if (!vus.mus.has(id)) aEnvoyer.push({ cible: { genre: "musiciens" }, titre: "🎵 On a besoin de musiciens", corps: [v.titre || "Rendez-vous", quand(debut, v.journee), v.lieu].filter(Boolean).join(" · "), lien: `${APPLI}/#evenement/${encodeURIComponent("x~" + m.id.replace("__", "~"))}`, tag: id });
  }
  const garderTac = /* @__PURE__ */ new Set();
  for (const t4 of ( db3.collection("taches").get()).docs) {
    const v = t4.data();
    const gens = Array.isArray(v.gens) ? v.gens : v.qui ? [v.qui] : [];
    const dejaVue = vus.tac.has(t4.id);
    for (const u of gens) {
      const k = t4.id + ":" + u;
      garderTac.add(k);
      if (v.statut === "fait" || dejaVue || vus.tac.has(k) || !etat.tac || (v.parSoi || []).includes(u)) continue;
      aEnvoyer.push({ cible: { genre: "uid", uid: u }, titre: "📋 Nouvelle tâche pour vous", corps: [v.titre, v.evTitre, v.echeance ? "avant le " + (/* @__PURE__ */ new Date(v.echeance + "T12:00:00")).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : ""].filter(Boolean).join(" · "), lien: `${APPLI}/#projet/${encodeURIComponent(v.evId)}`, tag: "t-" + k });
    }
  }
  if (rappels.length) {
    const users = ( db3.collection("users").get()).docs.map((x) => ({ id: x.id, ...x.data() })).filter((u) => u.statut === "actif");
    for (const rp of rappels) for (const u of users) {
      if (!rp.pour(u)) continue;
      const danseur = a(u, rp.danse ? [rp.danse] : ["echasses", "sol"]) && !rp.reps.has(u.id);
      const enfants = a(u, ["parent"]) && (u.enfants || []).some((en) => (!rp.danse || (en.categorie || "sol") === rp.danse) && !rp.reps.has(u.id + "__" + en.id));
      if (danseur || enfants) aEnvoyer.push({ cible: { genre: "uid", uid: u.id }, titre: rp.titre, corps: rp.corps, lien: rp.lien, tag: rp.tag, rappel: true });
    }
  }
  const stats = { nouveaux: aEnvoyer.length, rappels: aEnvoyer.filter((m) => m.rappel).length, envoyes: 0, perimes: 0, erreurs: 0, appareils: 0, premiereFois: init };
  if (!init && aEnvoyer.length) {
    const users = ( db3.collection("users").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    const jetons = ( db3.collection("notifJetons").get()).docs.map((d) => ({ ref: d.ref, ...d.data() }));
    stats.appareils = jetons.length;
    const parUid = /* @__PURE__ */ new Map();
    jetons.forEach((j) => {
      if (!parUid.has(j.uid)) parUid.set(j.uid, []);
      parUid.get(j.uid).push(j);
    });
    const morts = /* @__PURE__ */ new Set();
    for (const m of [...aEnvoyer.filter((x) => !x.rappel).slice(0, 40), ...aEnvoyer.filter((x) => x.rappel).slice(0, 400)]) {
      for (const u of concernes(m.cible, users)) {
        for (const j of parUid.get(u.id) || []) {
          if (morts.has(j.jeton)) continue;
          const r =  attraper(() => envoyer(j.jeton, m), () => "erreur");
          if (r === "ok") stats.envoyes++;
          else if (r === "perime") {
            morts.add(j.jeton);
            stats.perimes++;
             attraper(() => j.ref.delete(), () => {
            });
          } else stats.erreurs++;
        }
      }
    }
  }
   refEtat.set({ app: [...garderApp], reu: [...garderReu], ext: [...garderExt], mus: [...garderMus], tac: [...garderTac], rap: [...garderRap], maj: Timestamp.now() });
  console.log("Notifications", JSON.stringify(stats));
}

// scripts/sync-drive.mjs
var RACINE = process.env.DRIVE_FOLDER_ID || "1Lm26g9a79dZwJVv4RuJMbJb_mAV1Pe2z";
var BASE3 = process.env.DRIVE_API_BASE || "https://www.googleapis.com/drive/v3";
var PROJECT4 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
var MAX = 15e3;
var PAR_DOC = 2500;
var DOSSIER = "application/vnd.google-apps.folder";
var RACCOURCI = "application/vnd.google-apps.shortcut";
if (!getApps().length) initializeApp({ projectId: PROJECT4 });
var db4 = getFirestore();
var jeton4 = process.env.DRIVE_FAKE_TOKEN || null;
 function token4() {
  if (jeton4) return jeton4;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
  jeton4 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton4;
}
var ensemble = (urls, options) => typeof fetchEnsemble === "function" ? fetchEnsemble(urls, options) : Promesse.all(urls.map((u) => fetch(u, options)));
var LOT = typeof fetchEnsemble === "function" ? 40 : 8;
 function lister2(parents) {
  const out = parents.map(() => []);
  let reste = parents.map((parent, k) => ({ parent, k, page: "" }));
  while (reste.length) {
    const urls = reste.map(({ parent, page }) => {
      const p = new URLSearchParams({
        q: `'${parent}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, name, mimeType, modifiedTime, lastModifyingUser(displayName), shortcutDetails(targetId, targetMimeType))",
        pageSize: "1000",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        orderBy: "folder, name"
      });
      if (page) p.set("pageToken", page);
      return `${BASE3}/files?${p}`;
    });
    const reponses =  ensemble(urls, { headers: { Authorization: "Bearer " +  token4() } }), suite = [];
    for (let i = 0; i < reponses.length; i++) {
      const r = reponses[i], j =  attraper(() => r.json(), () => ({}));
      if (!r.ok) throw new Error(`Google Drive ${r.status} : ${j.error && j.error.message || ""}`);
      out[reste[i].k].push(...j.files || []);
      if (j.nextPageToken) suite.push({ ...reste[i], page: j.nextPageToken });
    }
    reste = suite;
  }
  return out;
}
var cibleDe = (f) => f.mimeType === RACCOURCI && f.shortcutDetails ? f.shortcutDetails : null;
function enItem(f, parent) {
  const cible = cibleDe(f);
  return {
    i: f.id,
    n: String(f.name || "").slice(0, 200),
    p: parent,
    m: cible ? cible.targetMimeType : f.mimeType,
    t: String(f.modifiedTime || "").slice(0, 16),
    u: f.lastModifyingUser && f.lastModifyingUser.displayName || ""
  };
}
 function parcourir(contenu) {
  const items = [];
  const vus = /* @__PURE__ */ new Set([RACINE]);
  const file = [{ id: RACINE, profondeur: 0 }];
  while (file.length && items.length < MAX) {
    const lot = file.splice(0, LOT);
    const resultats =  contenu(lot.map((x) => x.id));
    lot.forEach(({ profondeur }, k) => {
      for (const { item, dossier } of resultats[k]) {
        if (items.length >= MAX) break;
        items.push(item);
        if (dossier && profondeur < 8 && !vus.has(dossier)) {
          vus.add(dossier);
          file.push({ id: dossier, profondeur: profondeur + 1 });
          if (dossier !== item.i) item.c = dossier;
        }
      }
    });
  }
  return { items, dossiers: vus.size };
}
 function lireDossiers(ids) {
  const listes5 =  lister2(ids);
  return listes5.map((l, k) => l.map((f) => {
    const item = enItem(f, ids[k]), cible = cibleDe(f);
    return { item, dossier: item.m === DOSSIER ? cible ? cible.targetId : f.id : "" };
  }));
}
 function enregistrer({ items, dossiers }, avant) {
  const empreinte = createHash("sha1").update(JSON.stringify(items)).digest("hex");
  const ref = db4.collection("config").doc("drive");
  const nbAvant = avant.exists && avant.data().nb || 0;
  if (nbAvant > 200 && items.length < nbAvant / 2) throw new Error(`liste incomplète (${items.length} éléments au lieu de ${nbAvant}), rien n’est changé`);
  const data = { verifieLe: Timestamp.now(), racine: RACINE, nb: items.length };
  const change = !avant.exists || avant.data().empreinte !== empreinte;
  if (change) {
    const parts = Math.max(1, Math.ceil(items.length / PAR_DOC));
    for (let k = 0; k < parts; k++) {
       db4.collection("config").doc("drive-" + (k + 1)).set({ items: items.slice(k * PAR_DOC, (k + 1) * PAR_DOC) });
    }
    const ancien = avant.exists ? avant.data().parts || 0 : 0;
    for (let k = parts; k < ancien; k++)  db4.collection("config").doc("drive-" + (k + 1)).delete();
    Object.assign(data, { parts, empreinte, majLe: Timestamp.now(), complet: items.length < MAX });
  }
  if (change)  ref.set(data);
  else  ref.update(data);
  return { nb: items.length, dossiers, change };
}
 function synchroniserDrive() {
  const liste =  parcourir(lireDossiers);
  return enregistrer(liste,  db4.collection("config").doc("drive").get());
}
 function synchroniserDriveChangements(changements) {
  const avant =  db4.collection("config").doc("drive").get();
  const d = avant.exists ? avant.data() : {};
  if (!d.parts || !d.empreinte || d.racine !== RACINE || d.complet === false) return null;
  const anciens = [];
  for (let k = 1; k <= d.parts; k++) {
    const x =  db4.collection("config").doc("drive-" + k).get();
    if (!x.exists) return null;
    anciens.push(...x.data().items);
  }
  if (anciens.length !== d.nb) return null;
  const contenu = /* @__PURE__ */ new Map([[RACINE, []]]);
  for (const x of anciens) if (x.m === DOSSIER) contenu.set(x.c || x.i, []);
  for (const { c, ...item } of anciens) {
    if (!contenu.has(item.p)) return null;
    contenu.get(item.p).push({ item, dossier: item.m === DOSSIER ? c || item.i : "" });
  }
  const touches = new Set(changements.map((x) => x.id)), aRelire = /* @__PURE__ */ new Set();
  for (const x of anciens) if (touches.has(x.i) || touches.has(x.c)) aRelire.add(x.p);
  for (const x of changements) for (const p of x.parents || []) if (contenu.has(p)) aRelire.add(p);
  if (!aRelire.size) return { nb: d.nb, dossiers: 0, change: false };
  if (aRelire.size > 60) return null;
  const relus = [...aRelire];
  for (let k = 0; k < relus.length; k += LOT) {
    const lot = relus.slice(k, k + LOT), r =  lireDossiers(lot);
    lot.forEach((id, i) => contenu.set(id, r[i]));
  }
  let lus = relus.length;
  const liste =  parcourir( (ids) => {
    const nouveaux = ids.filter((id) => !contenu.has(id));
    if (nouveaux.length) {
      const r =  lireDossiers(nouveaux);
      nouveaux.forEach((id, i) => contenu.set(id, r[i]));
      lus += nouveaux.length;
    }
    return ids.map((id) => contenu.get(id));
  });
  return enregistrer({ items: liste.items, dossiers: lus }, avant);
}

// scripts/sync-tresorerie.mjs
var ID = process.env.TRESO_SHEET_ID || "170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs";
var BASE4 = process.env.SHEETS_API_BASE || "https://sheets.googleapis.com/v4/spreadsheets";
var PROJECT5 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
var DETAIL = "Détail";
if (!getApps().length) initializeApp({ projectId: PROJECT5 });
var db5 = getFirestore();
var jeton5 = process.env.SHEETS_FAKE_TOKEN || null;
 function token5() {
  if (jeton5) return jeton5;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
  jeton5 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton5;
}
 function api3(chemin, { method = "GET", body } = {}) {
  const r =  fetch(BASE4 + "/" + ID + chemin, {
    method,
    headers: { Authorization: "Bearer " +  token5(), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : void 0
  });
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) throw new Error(`Google Sheets ${r.status} : ${j.error && j.error.message || ""}`);
  return j;
}
var plage = (onglet, a1) => encodeURIComponent(`'${onglet}'!${a1}`);
 function lire(onglet, a1, rendu = "UNFORMATTED_VALUE") {
  const j =  api3(`/values/${plage(onglet, a1)}?valueRenderOption=${rendu}&dateTimeRenderOption=SERIAL_NUMBER`);
  return j.values || [];
}
var texte = (v) => {
  const s = String(v ?? "").trim().slice(0, 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
};
var montant = (v) => {
  if (v === "" || v == null) return "";
  const n = Number(String(v).replace(/\s|€/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : "";
};
var dateIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "";
var derniereLigne = (rows) => {
  let n = 1;
  rows.forEach((r, i) => {
    if (r && (String(r[0] ?? "") !== "" || String(r[1] ?? "").trim() !== "")) n = i + 1;
  });
  return n;
};
var formuleSolde = (n) => `=H${n - 1}-F${n}+G${n}`;
 function ecrireOperation(op, idOnglet) {
  const rows =  lire(DETAIL, "A1:B3000");
  const ligneAD = (n) => [dateIso(op.date), texte(op.nature), texte(op.budget), texte(op.compta), texte(op.event), montant(op.debit), montant(op.credit)];
  const ligneIK = () => [texte(op.pointage), texte(op.comment), texte(op.action)];
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n < 2 || n > rows.length) throw new Error("ligne introuvable");
    if (String(rows[n - 1][1] ?? "").trim() !== String(op.expect ?? "").trim()) throw new Error("la ligne a changé dans le fichier, rien n’a été modifié");
    return n;
  };
  if (!op.nature && op.kind !== "delete") throw new Error("nature manquante");
  if (op.kind === "add") {
    if (!montant(op.debit) && !montant(op.credit)) throw new Error("montant manquant");
    const n = derniereLigne(rows) + 1;
     api3("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [
      { range: `'${DETAIL}'!A${n}:K${n}`, values: [[...ligneAD(n), n > 2 ? formuleSolde(n) : "=G2-F2", ...ligneIK()]] }
    ] } });
    return n;
  }
  if (op.kind === "edit") {
    const n = verifier();
     api3("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [
      { range: `'${DETAIL}'!A${n}:G${n}`, values: [ligneAD(n)] },
      { range: `'${DETAIL}'!I${n}:K${n}`, values: [ligneIK()] }
    ] } });
    return n;
  }
  if (op.kind === "delete") {
    const n = verifier();
     api3(":batchUpdate", { method: "POST", body: { requests: [{ deleteDimension: { range: { sheetId: idOnglet, dimension: "ROWS", startIndex: n - 1, endIndex: n } } }] } });
    if (n > 2 && n <= derniereLigne(rows) - 1) {
       api3("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [{ range: `'${DETAIL}'!H${n}`, values: [[formuleSolde(n)]] }] } });
    }
    return n;
  }
  throw new Error("type d’opération inconnu");
}
 function listes() {
  const j =  api3(`?ranges=${plage(DETAIL, "A2:K2")}&fields=sheets.data.rowData.values.dataValidation`);
  const cellules = j.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values || [];
  const out = {};
  for (let i = 0; i < cellules.length; i++) {
    const c = cellules[i]?.dataValidation?.condition;
    if (!c) continue;
    if (c.type === "ONE_OF_LIST") out[i] = (c.values || []).map((v) => String(v.userEnteredValue || "").trim()).filter(Boolean);
    else if (c.type === "ONE_OF_RANGE") {
      const ref = String(c.values?.[0]?.userEnteredValue || "").replace(/^=/, "");
      const m = ref.match(/^'?(.+?)'?!(.+)$/);
      if (m) out[i] = ( lire(m[1], m[2], "FORMATTED_VALUE")).flat().map((v) => String(v).trim()).filter(Boolean);
    }
  }
  return out;
}
 function synchroniserTresorerie() {
  const ref = db5.collection("tresorerie").doc("sheet");
  const ouvertes2 = ( db5.collection("tresoOps").where("status", "in", ["pending", "encours"]).get()).docs;
  for (const d of ouvertes2) if (d.data().status === "encours" && Date.now() - d.updateTime.toMillis() > 10 * 6e4)  d.ref.update({ status: "erreur", error: "synchro interrompue : vérifiez dans le fichier", faitLe: Timestamp.now() });
  const enAttente = ouvertes2.filter((d) => d.data().status === "pending").sort((a2, b) => String(a2.data().at).localeCompare(String(b.data().at)));
  let ecrites = 0;
  if (enAttente.length) {
    const meta =  api3("?fields=sheets.properties(title,sheetId)");
    const onglet = (meta.sheets || []).find((s) => s.properties.title === DETAIL);
    for (const d of enAttente) {
      const prise =  db5.runTransaction( (tx) => {
        const x =  tx.get(d.ref);
        if (x.data().status !== "pending") return false;
        tx.update(d.ref, { status: "encours" });
        return true;
      });
      if (!prise) continue;
      try {
        const ligne =  ecrireOperation(d.data(), onglet ? onglet.properties.sheetId : 0);
         d.ref.update({ status: "ok", ligne, faitLe: Timestamp.now() });
        ecrites++;
      } catch (e) {
         d.ref.update({ status: "erreur", error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() });
      }
    }
  }
  const [rows, budget, synthese, lst] =  Promesse.all([
    lire(DETAIL, "A1:K3000"),
    lire("Budget", "A1:F60"),
    lire("Synthèse", "I1:N60"),
    listes()
  ]);
  const data = { rows: JSON.stringify(rows), budget: JSON.stringify(budget), synthese: JSON.stringify(synthese), lists: JSON.stringify(lst) };
  const empreinte = createHash("sha1").update(JSON.stringify(data)).digest("hex");
  const avant =  ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte;
  if (change)  ref.set({ ...data, empreinte, at: (/* @__PURE__ */ new Date()).toISOString(), majLe: Timestamp.now(), error: null });
  else  ref.update({ at: (/* @__PURE__ */ new Date()).toISOString() });
  return { lignes: Math.max(0, rows.length - 1), ecrites, erreurs: enAttente.length - ecrites, change };
}

// scripts/sync-adherents.mjs
var BASE5 = process.env.SHEETS_API_BASE || "https://sheets.googleapis.com/v4/spreadsheets";
var PROJECT6 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
if (!getApps().length) initializeApp({ projectId: PROJECT6 });
var db6 = getFirestore();
var jeton6 = process.env.SHEETS_FAKE_TOKEN || null;
 function token6() {
  if (jeton6) return jeton6;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
  jeton6 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton6;
}
var ID2 = "";
var dormir = (ms) => new Promesse((ok) => setTimeout(ok, ms));
 function api4(chemin, opts = {}, essai = 0) {
  const { method = "GET", body } = opts;
  const r =  fetch(BASE5 + "/" + ID2 + chemin, {
    method,
    headers: { Authorization: "Bearer " +  token6(), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : void 0
  });
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) {
    const m = j.error && j.error.message || "";
    if ((r.status === 429 || r.status >= 500) && essai < 3) {
       dormir(Number(process.env.SHEETS_ATTENTE_MS ?? 15e3) * (essai + 1));
      return api4(chemin, opts, essai + 1);
    }
    if (/not supported for this document/i.test(m)) throw new Error("Le fichier est encore au format Excel : ouvrez-le puis Fichier › Enregistrer au format Google Sheets, et collez le lien du nouveau fichier.");
    if (r.status === 403) throw new Error("Le fichier n’est pas partagé avec l’appli (en Éditeur).");
    if (r.status === 404) throw new Error("Fichier introuvable : vérifiez le lien.");
    throw new Error(`Google Sheets ${r.status} : ${m}`);
  }
  return j;
}
var idDuLien = (l) => {
  const s = String(l || "").trim();
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : /^[a-zA-Z0-9_-]{20,}$/.test(s) ? s : "";
};
var colonne = (i) => {
  let s = "";
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
};
var t = (v) => String(v ?? "").trim();
var vide = (r) => !r || r.every((c) => t(c) === "");
var texte2 = (v) => {
  const s = t(v).slice(0, 300);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
};
var plage2 = (onglet, a1) => encodeURIComponent(`'${onglet}'!${a1}`);
function saison(d = /* @__PURE__ */ new Date()) {
  const a2 = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
  return `${a2}-${a2 + 1}`;
}
var estPaye = (v) => {
  const s = t(v).toLowerCase();
  return !!s && !/^(non|no|n|false|faux|0|0[.,]0+|-|—|✗|❌)$|^non\b|impay|à payer|a payer|attente|relanc/.test(s);
};
function ligneEntete(rows) {
  for (let i = 0; i < Math.min(15, rows.length); i++) if ((rows[i] || []).filter((c) => t(c)).length >= 2) return i;
  return 0;
}
function colonneCotis(entetes, s = saison()) {
  const c = entetes.map((e, i) => [t(e).toLowerCase(), i]).filter(([e]) => e.includes("cotis"));
  if (!c.length) return -1;
  const an = s.slice(0, 4), an2 = s.slice(5), a2 = an.slice(2), b = an2.slice(2);
  const formes = [an + "-" + an2, an + "/" + an2, an + " - " + an2, a2 + "-" + b, a2 + "/" + b];
  const bon = c.find(([e]) => formes.some((f) => e.includes(f)));
  return (bon || c[c.length - 1])[1];
}
var cleLigne = (r, cc) => (r || []).map((c, i) => i === cc ? "" : t(c)).join("|").replace(/\|+$/, "");
function choisirOnglet(meta) {
  const s = (meta.sheets || []).map((x) => x.properties);
  return s.find((p) => /membre|adh[ée]rent|inscri/i.test(p.title)) || s[0];
}
var RE_SAISON = /(\d{4})\s*([-/])\s*(\d{4})/;
var formesSaison = (s) => {
  const an = s.slice(0, 4), an2 = s.slice(5);
  return [an + "-" + an2, an + "/" + an2, an + " - " + an2, an + " / " + an2];
};
function ongletSaison(sheets, s, memo, lienId) {
  const props = (sheets || []).map((x) => x.properties || x);
  const deCetteSaison = props.filter((p) => formesSaison(s).some((f) => p.title.includes(f)));
  if (deCetteSaison.length) return { onglet: deCetteSaison.find((p) => /membre|adh[ée]rent|inscri/i.test(p.title)) || deCetteSaison[0] };
  const nom = "Membres " + s;
  const m = memo && memo.lienId === lienId ? props.find((p) => p.sheetId === memo.sheetId) : null;
  if (m) return memo.saison === s ? { onglet: m } : { creer: { source: m, nom } };
  const anciens = props.map((p) => [p, p.title.match(RE_SAISON)]).filter(([, x]) => x && Number(x[1]) + 1 === Number(x[3]) && x[1] < s.slice(0, 4)).sort((a2, b) => Number(b[1][1]) - Number(a2[1][1]));
  if (anciens.length) return { creer: { source: anciens[0][0], nom } };
  return { onglet: choisirOnglet({ sheets }) };
}
 function creerOngletSaison(source, nom, s) {
  const j =  api4(":batchUpdate", { method: "POST", body: { requests: [{ duplicateSheet: { sourceSheetId: source.sheetId, insertSheetIndex: 0, newSheetName: nom } }] } });
  const p = j.replies?.[0]?.duplicateSheet?.properties || { title: nom };
  const rows =  lireTout(p.title);
  const hdr = ligneEntete(rows), [a2, b] = [s.slice(0, 4), s.slice(5)];
  const entetes = (rows[hdr] || []).map((e) => t(e).replace(RE_SAISON, (_, x, sep, y) => a2 + sep + b));
  const data = [];
  if (entetes.some((e, i) => e !== t((rows[hdr] || [])[i]))) data.push({ range: `'${p.title}'!A${hdr + 1}:${colonne(entetes.length - 1)}${hdr + 1}`, values: [entetes] });
  if (data.length)  api4("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
   api4(`/values/${plage2(p.title, `A${hdr + 2}:AZ3000`)}:clear`, { method: "POST", body: {} });
  return p;
}
 function lireTout(onglet) {
  const j =  api4(`/values/${plage2(onglet, "A1:AZ3000")}?valueRenderOption=FORMATTED_VALUE`);
  return j.values || [];
}
 function listes2(onglet, hdr) {
  const j =  api4(`?ranges=${plage2(onglet, `A${hdr + 2}:AZ${hdr + 8}`)}&fields=sheets.data.rowData.values.dataValidation`);
  const opt = {}, cases = /* @__PURE__ */ new Set();
  for (const ligne of j.sheets?.[0]?.data?.[0]?.rowData || []) {
    (ligne.values || []).forEach((v, i) => {
      const c = v?.dataValidation?.condition;
      if (!c || opt[i] || cases.has(i)) return;
      if (c.type === "BOOLEAN") cases.add(i);
      else if (c.type === "ONE_OF_LIST") opt[i] = (c.values || []).map((x) => t(x.userEnteredValue)).filter(Boolean);
      else if (c.type === "ONE_OF_RANGE") opt[i] = { ref: t(c.values?.[0]?.userEnteredValue).replace(/^=/, "") };
    });
  }
  for (const [i, o] of Object.entries(opt)) {
    if (Array.isArray(o)) continue;
    const m = o.ref.match(/^'?(.+?)'?!(.+)$/);
    try {
      opt[i] = m ? (( api4(`/values/${plage2(m[1], m[2])}?valueRenderOption=FORMATTED_VALUE`)).values || []).flat().map(t).filter(Boolean) : [];
    } catch {
      opt[i] = [];
    }
    if (!opt[i].length) delete opt[i];
  }
  return { options: opt, cases: [...cases] };
}
function valeurCotis(payee, valeursColonne, estCase) {
  if (estCase) return payee ? "TRUE" : "FALSE";
  const v = valeursColonne.map(t).filter(Boolean);
  if (!payee) {
    const non = v.find((x) => !estPaye(x));
    return non || "";
  }
  const oui = v.filter(estPaye);
  if (!oui.length) return "Oui";
  const freq = {};
  oui.forEach((x) => {
    freq[x] = (freq[x] || 0) + 1;
  });
  const plus = Object.entries(freq).sort((a2, b) => b[1] - a2[1])[0][0];
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(plus)) return (/* @__PURE__ */ new Date()).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  return plus;
}
 function appliquer(op, ctx) {
  const { onglet, sheetId } = ctx;
  if (!ctx.rows) {
    ctx.rows =  lireTout(onglet);
    ctx.hdr = ligneEntete(ctx.rows);
    ctx.cases = ( listes2(onglet, ctx.hdr)).cases;
  }
  const { rows, hdr, cases } = ctx;
  if (!rows[hdr]) rows[hdr] = [];
  const entetes = rows[hdr];
  let cc = colonneCotis(entetes);
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n <= hdr + 1 || n > rows.length) throw new Error("ligne introuvable");
    if (cleLigne(rows[n - 1], cc) !== t(op.expect)) throw new Error("la ligne a changé dans le fichier, rien n’a été modifié");
    return n;
  };
  if (op.kind === "add") {
    const vals = (Array.isArray(op.vals) ? op.vals : []).slice(0, Math.max(entetes.length, 1)).map(texte2);
    if (!vals.some(Boolean) && op.payee == null) throw new Error("ligne vide");
    if (cc >= 0 && op.payee != null) vals[cc] = valeurCotis(!!op.payee, rows.slice(hdr + 1).map((r) => r[cc]), cases.includes(cc));
    let n = hdr + 2;
    rows.forEach((r, i) => {
      if (i > hdr && !vide(r)) n = i + 2;
    });
    while (vals.length && vals[vals.length - 1] === "") vals.pop();
     api4("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [{ range: `'${onglet}'!A${n}:${colonne(Math.max(vals.length - 1, 0))}${n}`, values: [vals] }] } });
    while (rows.length < n) rows.push([]);
    rows[n - 1] = vals.map((v) => v === "TRUE" || v === "FALSE" ? v : String(v).replace(/^'/, ""));
    return n;
  }
  if (op.kind === "delete") {
    const n = verifier();
     api4(":batchUpdate", { method: "POST", body: { requests: [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: n - 1, endIndex: n } } }] } });
    rows.splice(n - 1, 1);
    return n;
  }
  if (op.kind === "cotis") {
    const n = verifier();
    const data = [];
    if (cc < 0) {
      cc = entetes.length;
      while (cc > 0 && !t(entetes[cc - 1])) cc--;
      data.push({ range: `'${onglet}'!${colonne(cc)}${hdr + 1}`, values: [["Cotisation " + saison()]] });
    }
    const v = valeurCotis(!!op.payee, rows.slice(hdr + 1).map((r2) => r2[cc]), cases.includes(cc));
    data.push({ range: `'${onglet}'!${colonne(cc)}${n}`, values: [[v]] });
     api4("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
    if (data.length > 1) entetes[cc] = "Cotisation " + saison();
    const r = rows[n - 1];
    while (r.length <= cc) r.push("");
    r[cc] = v;
    return n;
  }
  throw new Error("type de demande inconnu");
}
 function synchroniserAdherents() {
  const conf = ( db6.collection("adherents").doc("conf").get()).data() || {};
  ID2 = idDuLien(conf.lien);
  const ref = db6.collection("adherents").doc("fichier");
  if (!ID2) return { relie: false };
  const meta =  api4("?fields=properties.title,sheets.properties(title,sheetId)");
  const avantDoc =  ref.get();
  const memo = avantDoc.exists ? avantDoc.data().saisonOnglet : null;
  const choix = ongletSaison(meta.sheets, saison(), memo, ID2);
  let p = choix.onglet, cree = false;
  if (choix.creer) {
    p =  creerOngletSaison(choix.creer.source, choix.creer.nom, saison());
    cree = true;
  }
  if (!p) throw new Error("Le fichier n’a pas d’onglet.");
  const ctx = { onglet: p.title, sheetId: p.sheetId };
  const ilYa = Date.now() - 7 * 864e5;
  for (const d of ( db6.collection("adherentsOps").where("status", "==", "erreur").get()).docs) {
    const x = d.data();
    if (/\b429\b|quota/i.test(String(x.error || "")) && (!x.faitLe || x.faitLe.toMillis() > ilYa))  d.ref.update({ status: "pending", error: null });
  }
  const enAttente = ( db6.collection("adherentsOps").where("status", "==", "pending").get()).docs.sort((a2, b) => String(a2.data().at).localeCompare(String(b.data().at)));
  let faites = 0;
  for (const d of enAttente) {
    try {
      const ligne =  appliquer(d.data(), ctx);
       d.ref.update({ status: "ok", ligne, faitLe: Timestamp.now() });
      faites++;
    } catch (e) {
       d.ref.update({ status: "erreur", error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() });
    }
  }
  const rows =  lireTout(ctx.onglet);
  const hdr = ligneEntete(rows), entetes = (rows[hdr] || []).map(t);
  const lst =  listes2(ctx.onglet, hdr);
  const lignes = [];
  rows.forEach((r, i) => {
    if (i > hdr && !vide(r)) lignes.push([i + 1, ...r.map(t)]);
  });
  const data = {
    entetes: JSON.stringify(entetes),
    lignes: JSON.stringify(lignes),
    options: JSON.stringify(lst.options),
    cases: lst.cases,
    colCotis: colonneCotis(entetes),
    saison: saison(),
    onglet: ctx.onglet,
    titre: t(meta.properties && meta.properties.title),
    lienId: ID2,
    saisonOnglet: { lienId: ID2, saison: saison(), sheetId: p.sheetId ?? null }
  };
  const empreinte = createHash("sha1").update(JSON.stringify(data)).digest("hex");
  const avant =  ref.get();
  const change = cree || !avant.exists || avant.data().empreinte !== empreinte || !!avant.data().error;
  if (change)  ref.set({ ...data, empreinte, at: (/* @__PURE__ */ new Date()).toISOString(), majLe: Timestamp.now(), error: null });
  else  ref.update({ at: (/* @__PURE__ */ new Date()).toISOString() });
  return { relie: true, lignes: lignes.length, faites, erreurs: enAttente.length - faites, change, ...cree ? { ongletCree: true } : {} };
}

// scripts/sync-echasses.mjs
var BASE6 = process.env.SHEETS_API_BASE || "https://sheets.googleapis.com/v4/spreadsheets";
var PROJECT7 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
if (!getApps().length) initializeApp({ projectId: PROJECT7 });
var db7 = getFirestore();
var jeton7 = process.env.SHEETS_FAKE_TOKEN || null;
var ID3 = "";
 function token7() {
  if (jeton7) return jeton7;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
  jeton7 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton7;
}
 function api5(chemin, { method = "GET", body } = {}) {
  const r =  fetch(BASE6 + "/" + ID3 + chemin, { method, headers: { Authorization: "Bearer " +  token7(), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : void 0 });
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) {
    const m = j.error && j.error.message || "";
    if (/not supported for this document/i.test(m)) throw new Error("Le fichier est au format Excel : ouvrez-le puis Fichier › Enregistrer au format Google Sheets, et collez le lien du nouveau fichier.");
    if (r.status === 403) throw new Error("Le fichier n’est pas partagé avec l’appli (en Éditeur).");
    if (r.status === 404) throw new Error("Fichier introuvable : vérifiez le lien.");
    throw new Error(`Google Sheets ${r.status} : ${m}`);
  }
  return j;
}
var t2 = (v) => String(v ?? "").trim();
var vide2 = (r) => !r || r.every((c) => t2(c) === "");
var texte3 = (v) => {
  const s = t2(v).slice(0, 300);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
};
var plage3 = (o, a1) => encodeURIComponent(`'${o}'!${a1}`);
var cleEch = (r) => (r || []).map(t2).join("|").replace(/\|+$/, "");
var gidDuLien = (l) => {
  const m = String(l || "").match(/[#&?]gid=(\d+)/);
  return m ? Number(m[1]) : null;
};
 function lireTout2(o) {
  return ( api5(`/values/${plage3(o, "A1:AZ3000")}?valueRenderOption=FORMATTED_VALUE`)).values || [];
}
 function listes3(o, hdr) {
  const j =  api5(`?ranges=${plage3(o, `A${hdr + 2}:AZ${hdr + 8}`)}&fields=sheets.data.rowData.values.dataValidation`);
  const opt = {}, cases = /* @__PURE__ */ new Set();
  for (const l of j.sheets?.[0]?.data?.[0]?.rowData || []) (l.values || []).forEach((v, i) => {
    const c = v?.dataValidation?.condition;
    if (!c || opt[i] || cases.has(i)) return;
    if (c.type === "BOOLEAN") cases.add(i);
    else if (c.type === "ONE_OF_LIST") opt[i] = (c.values || []).map((x) => t2(x.userEnteredValue)).filter(Boolean);
    else if (c.type === "ONE_OF_RANGE") opt[i] = { ref: t2(c.values?.[0]?.userEnteredValue).replace(/^=/, "") };
  });
  for (const [i, o2] of Object.entries(opt)) {
    if (Array.isArray(o2)) continue;
    const m = o2.ref.match(/^'?(.+?)'?!(.+)$/);
    try {
      opt[i] = m ? (( api5(`/values/${plage3(m[1], m[2])}?valueRenderOption=FORMATTED_VALUE`)).values || []).flat().map(t2).filter(Boolean) : [];
    } catch {
      opt[i] = [];
    }
    if (!opt[i].length) delete opt[i];
  }
  return { options: opt, cases: [...cases] };
}
 function appliquer2(op, { onglet, sheetId }) {
  const rows =  lireTout2(onglet), hdr = ligneEntete(rows), n0 = fusionEntetes(rows, hdr).entetes.length;
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n <= hdr + 1 || n > rows.length) throw new Error("ligne introuvable");
    if (cleEch(rows[n - 1]) !== t2(op.expect)) throw new Error("la ligne a changé dans le fichier, rien n’a été modifié");
    return n;
  };
  if (op.kind === "set") {
    const n = verifier(), data = Object.entries(op.cells || {}).filter(([i]) => Number(i) >= 0 && Number(i) < Math.max(n0, 52)).map(([i, v]) => ({ range: `'${onglet}'!${colonne(Number(i))}${n}`, values: [[texte3(v)]] }));
    if (!data.length) throw new Error("rien à modifier");
     api5("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
    return n;
  }
  if (op.kind === "add") {
    const vals = (Array.isArray(op.vals) ? op.vals : []).slice(0, Math.max(n0, 1)).map(texte3);
    if (!vals.some(Boolean)) throw new Error("ligne vide");
    while (vals.length && vals[vals.length - 1] === "") vals.pop();
    let n = hdr + 2;
    rows.forEach((r, i) => {
      if (i > hdr && !vide2(r)) n = i + 2;
    });
     api5("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [{ range: `'${onglet}'!A${n}:${colonne(vals.length - 1)}${n}`, values: [vals] }] } });
    return n;
  }
  if (op.kind === "delete") {
    const n = verifier();
     api5(":batchUpdate", { method: "POST", body: { requests: [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: n - 1, endIndex: n } } }] } });
    return n;
  }
  throw new Error("type de demande inconnu");
}
var estNombre = (v) => /^[\d\s.,?/-]+$/.test(t2(v));
function fusionEntetes(rows, hdr) {
  const H = (rows[hdr] || []).map(t2), S = (rows[hdr + 1] || []).map(t2);
  const n = Math.max(H.length, S.length), remplisS = S.filter(Boolean);
  const videsH = Array.from({ length: n }, (_, i) => i).filter((i) => !H[i]);
  const sousTitres = remplisS.length >= 3 && videsH.length >= 1 && videsH.filter((i) => S[i]).length >= Math.ceil(videsH.length / 2) && remplisS.filter((v) => !estNombre(v)).length >= remplisS.length * 0.7 && remplisS.every((v) => v.length <= 30);
  if (!sousTitres) return { entetes: H, debut: hdr + 1 };
  let groupe = "";
  const entetes = Array.from({ length: n }, (_, i) => {
    if (H[i]) groupe = H[i];
    return S[i] ? groupe && groupe !== S[i] ? groupe + " · " + S[i] : S[i] : H[i];
  });
  return { entetes, debut: hdr + 2 };
}
var INVENTAIRES = {
  echasses: { coll: "echasses", ops: "echassesOps", nomOnglet: /[ée]chasse/i, rang: 0, nom: "Échasses" },
  costumes: { coll: "costumes", ops: "costumesOps", nomOnglet: /costume|tenue/i, sauf: /gar[çc]on/i, rang: 1, nom: "Costumes", lienDe: ["echasses"] },
  // Costumes garçon (demande de Rémi) : onglet « Costume garçon » du même fichier, créé s'il n'existe pas.
  costumesGarcon: {
    coll: "costumesGarcon",
    ops: "costumesGarconOps",
    nomOnglet: /gar[çc]on/i,
    nom: "Costumes garçon",
    lienDe: ["costumes", "echasses"],
    creer: { titre: "Costume garçon", entetes: ["N°", "Attribué à", "Béret", "Gilet", "Guêtres (n°)", "Pantalon", "Chemise", "Statut"] }
  }
};
var ongletDe = (ps, cfg) => ps.find((x) => cfg.nomOnglet.test(x.title) && !(cfg.sauf && cfg.sauf.test(x.title))) || (cfg.rang != null ? ps[cfg.rang] || ps[0] : null);
function choisirOngletInv(ps, gid, cfg) {
  return ps.find((x) => gid != null && x.sheetId === gid) || ongletDe(ps, cfg);
}
 function synchroniserInventaire(cfg) {
  const conf = ( db7.collection(cfg.coll).doc("conf").get()).data() || {};
  let lien = conf.lien || "";
  for (const de of cfg.lienDe || []) {
    if (idDuLien(lien)) break;
    lien = (( db7.collection(de).doc("conf").get()).data() || {}).lien || "";
  }
  ID3 = idDuLien(lien);
  if (!ID3) return { relie: false };
  const meta =  api5("?fields=properties.title,sheets.properties(title,sheetId)");
  let ps = (meta.sheets || []).map((s) => s.properties);
  if (cfg.creer && !ps.some((x) => cfg.nomOnglet.test(x.title))) {
     api5(":batchUpdate", { method: "POST", body: { requests: [{ addSheet: { properties: { title: cfg.creer.titre } } }] } });
     api5("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [{ range: `'${cfg.creer.titre}'!A1:${colonne(cfg.creer.entetes.length - 1)}1`, values: [cfg.creer.entetes] }] } });
    ps = (( api5("?fields=sheets.properties(title,sheetId)")).sheets || []).map((s) => s.properties);
  }
  const gid = conf.lien ? gidDuLien(conf.lien) : null;
  const p = cfg.lienDe && !conf.lien ? ongletDe(ps, cfg) : choisirOngletInv(ps, gid, cfg);
  if (!p) throw new Error("Le fichier n’a pas d’onglet.");
  const ctx = { onglet: p.title, sheetId: p.sheetId };
  const ops = ( db7.collection(cfg.ops).where("status", "==", "pending").get()).docs.sort((a2, b) => String(a2.data().at).localeCompare(String(b.data().at)));
  let faites = 0;
  for (const d of ops) {
    const prise =  db7.runTransaction( (tx) => {
      const x =  tx.get(d.ref);
      if (x.data().status !== "pending") return false;
      tx.update(d.ref, { status: "encours" });
      return true;
    });
    if (!prise) continue;
    try {
      const ligne =  appliquer2(d.data(), ctx);
       d.ref.update({ status: "ok", ligne, faitLe: Timestamp.now() });
      faites++;
    } catch (e) {
       d.ref.update({ status: "erreur", error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() });
    }
  }
  const rows =  lireTout2(ctx.onglet), hdr = ligneEntete(rows), fu = fusionEntetes(rows, hdr), lst =  listes3(ctx.onglet, fu.debut - 1);
  const lignes = [];
  rows.forEach((r, i) => {
    if (i >= fu.debut && !vide2(r)) lignes.push([i + 1, ...r.map(t2)]);
  });
  const data = { entetes: JSON.stringify(fu.entetes), lignes: JSON.stringify(lignes), options: JSON.stringify(lst.options), cases: lst.cases, onglet: ctx.onglet, titre: t2(meta.properties && meta.properties.title), lienUtilise: lien };
  const empreinte = createHash("sha1").update(JSON.stringify(data)).digest("hex");
  const ref = db7.collection(cfg.coll).doc("fichier"), avant =  ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte || !!avant.data().error;
  if (change)  ref.set({ ...data, empreinte, at: (/* @__PURE__ */ new Date()).toISOString(), majLe: Timestamp.now(), error: null });
  else  ref.update({ at: (/* @__PURE__ */ new Date()).toISOString() });
  return { relie: true, lignes: lignes.length, faites, erreurs: ops.length - faites, change };
}

// scripts/sync-vetements.mjs
var BASE7 = process.env.SHEETS_API_BASE || "https://sheets.googleapis.com/v4/spreadsheets";
var PROJECT8 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
if (!getApps().length) initializeApp({ projectId: PROJECT8 });
var db8 = getFirestore();
var jeton8 = process.env.SHEETS_FAKE_TOKEN || null;
var ID4 = "";
 function token8() {
  if (jeton8) return jeton8;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] });
  jeton8 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton8;
}
 function api6(chemin, { method = "GET", body } = {}) {
  const r =  fetch(BASE7 + "/" + ID4 + chemin, { method, headers: { Authorization: "Bearer " +  token8(), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : void 0 });
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) {
    const m = j.error && j.error.message || "";
    if (/not supported for this document/i.test(m)) throw new Error("Le fichier est au format Excel : ouvrez-le puis Fichier › Enregistrer au format Google Sheets, et collez le lien du nouveau fichier.");
    if (r.status === 403) throw new Error("Le fichier n’est pas partagé avec l’appli (en Éditeur).");
    if (r.status === 404) throw new Error("Fichier introuvable : vérifiez le lien.");
    throw new Error(`Google Sheets ${r.status} : ${m}`);
  }
  return j;
}
var t3 = (v) => String(v ?? "").trim();
var vide3 = (r) => !r || r.every((c) => t3(c) === "");
var texte4 = (v) => {
  const s = t3(v).slice(0, 300);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
};
var plage4 = (o, a1) => encodeURIComponent(`'${o}'!${a1}`);
var cleVet = (r) => (r || []).map(t3).join("|").replace(/\|+$/, "");
var gidDuLien2 = (l) => {
  const m = String(l || "").match(/[#&?]gid=(\d+)/);
  return m ? Number(m[1]) : null;
};
var TESTS = {
  flocage: /floc|marquage|brod|inscription|personnalis|sur le v[êe]t|[àa] (imprimer|mettre|floquer)/i,
  article: /v[êe]tement|article|produit|mod[èe]le|^type|d[ée]signation/i,
  taille: /taille/i,
  qte: /quantit|^qt[ée]|^nombre|^nb\b/i,
  statut: /statut|[ée]tat|suivi/i,
  date: /^date/i,
  membre: /command[ée]e? par|demand[ée]e? par|demandeur|^membre|^adh[ée]rent|^qui\b/i,
  ref: /r[ée]f/i,
  paye: /^(pay[ée]|r[ée]gl[ée])|encaiss/i,
  prix: /prix|montant|total|tarif|[àa] payer/i,
  prenom: /pr[ée]nom/i,
  nom: /^nom\b/i
};
var NOUVELLES = { date: "Date", membre: "Commandé par", article: "Vêtement", taille: "Taille", qte: "Quantité", flocage: "Nom sur le vêtement", statut: "Statut", ref: "Réf appli" };
function colonnesVet(entetes) {
  const c = {}, pris = /* @__PURE__ */ new Set();
  for (const k of Object.keys(TESTS)) {
    const i = entetes.findIndex((e, j) => !pris.has(j) && TESTS[k].test(t3(e)));
    c[k] = i;
    if (i >= 0) pris.add(i);
  }
  return c;
}
function manquantes(c, avecPrix = false) {
  const l = Object.keys(NOUVELLES).filter((k) => c[k] < 0 && !(k === "flocage" && (c.nom >= 0 || c.prenom >= 0)));
  return avecPrix && c.prix < 0 ? [...l, "prix"] : l;
}
var PRIX_TITRE = "Prix à payer";
var PAYE_TITRE = "Payé";
var FLOCAGE_GRILLE = "Prénom sur le vêtement";
var nombre = (v) => {
  const m = String(v ?? "").replace(/\s/g, "").replace(",", ".").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};
var euros = (n) => (Math.round(n * 100) / 100).toFixed(2).replace(".", ",") + " €";
function grillePrix(rows) {
  const hdr = ligneEntete(rows), ent = (rows[hdr] || []).map(t3);
  const pc = ent.findIndex((e) => /prix|tarif|co[uû]t|montant|€/i.test(e));
  if (pc < 0) return {};
  let ac = ent.findIndex((e, i) => i !== pc && TESTS.article.test(e));
  if (ac < 0) ac = pc === 0 ? 1 : 0;
  const out = {};
  rows.slice(hdr + 1).forEach((r) => {
    const a2 = t3((r || [])[ac]), n = nombre((r || [])[pc]);
    if (a2 && n != null && n >= 0) out[a2] = n;
  });
  return out;
}
var STATUTS = ["Demandée", "Commandée", "Reçue", "Livrée"];
var TAILLES = ["4 ans", "6 ans", "8 ans", "10 ans", "12 ans", "14 ans", "XS", "S", "M", "L", "XL", "XXL", "3XL"];
 function lireTout3(o) {
  return ( api6(`/values/${plage4(o, "A1:AZ3000")}?valueRenderOption=FORMATTED_VALUE`)).values || [];
}
 function listes4(o, hdr) {
  const j =  api6(`?ranges=${plage4(o, `A${hdr + 2}:AZ${hdr + 8}`)}&fields=sheets.data.rowData.values.dataValidation`);
  const opt = {};
  for (const l of j.sheets?.[0]?.data?.[0]?.rowData || []) (l.values || []).forEach((v, i) => {
    const c = v?.dataValidation?.condition;
    if (!c || opt[i]) return;
    if (c.type === "ONE_OF_LIST") opt[i] = (c.values || []).map((x) => t3(x.userEnteredValue)).filter(Boolean);
    else if (c.type === "ONE_OF_RANGE") opt[i] = { ref: t3(c.values?.[0]?.userEnteredValue).replace(/^=/, "") };
  });
  for (const [i, o2] of Object.entries(opt)) {
    if (Array.isArray(o2)) continue;
    const m = o2.ref.match(/^'?(.+?)'?!(.+)$/);
    try {
      opt[i] = m ? (( api6(`/values/${plage4(m[1], m[2])}?valueRenderOption=FORMATTED_VALUE`)).values || []).flat().map(t3).filter(Boolean) : [];
    } catch {
      opt[i] = [];
    }
    if (!opt[i].length) delete opt[i];
  }
  return opt;
}
var RE_PRIX = /(\d+(?:[.,]\d+)?)\s*€/;
function articlesGrille(ent) {
  return ent.map((e, i) => {
    const m = t3(e).match(RE_PRIX);
    return m ? { i, titre: t3(e), nom: t3(e).replace(RE_PRIX, "").replace(/\s+/g, " ").trim(), prix: Number(m[1].replace(",", ".")) } : null;
  }).filter(Boolean);
}
var estGrille = (ent) => articlesGrille(ent).length >= 2;
function colTaille(ent) {
  const l = ent.map((e, i) => [t3(e), i]).filter(([e]) => /taille/i.test(e) && !RE_PRIX.test(e));
  if (!l.length) return -1;
  return l.sort((a2, b) => Number((b[0].match(/\d{4}/) || [0])[0]) - Number((a2[0].match(/\d{4}/) || [0])[0]))[0][1];
}
var normNom = (x) => t3(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ");
var estNum = (v) => /^\d+([.,]\d+)?$/.test(t3(v));
function totalLigne(r, arts) {
  return arts.reduce((n, a2) => {
    const v = t3((r || [])[a2.i]);
    return v ? n + a2.prix * (estNum(v) ? Number(v.replace(",", ".")) : 1) : n;
  }, 0);
}
var AJOUTEES = ["Date", "Commandé par", "Vêtement", "Quantité", "Nom sur le vêtement", "Réf appli", "Taille"];
 function appliquerGrille(op, ctx, rows, hdr, ent, opt) {
  const arts = articlesGrille(ent), a2 = arts.find((x) => x.titre === t3(op.article) || normNom(x.nom) === normNom(op.article));
  if (!a2) throw new Error("vêtement introuvable dans le fichier");
  const c = colonnesVet(ent), ct = colTaille(ent);
  const qui = normNom([op.prenom, op.nom].join(" "));
  let n = 0;
  rows.forEach((r2, i) => {
    if (!n && i > hdr && c.prenom >= 0 && c.nom >= 0 && normNom([r2[c.prenom], r2[c.nom]].join(" ")) === qui) n = i + 1;
  });
  const r = n ? [...rows[n - 1]] : [];
  if (!n) {
    n = hdr + 2;
    rows.forEach((x, i) => {
      if (i > hdr && !vide3(x)) n = i + 2;
    });
    if (c.prenom >= 0) r[c.prenom] = t3(op.prenom);
    if (c.nom >= 0) r[c.nom] = t3(op.nom);
  }
  const qte = Math.max(1, Math.min(99, Number(op.qte) || 1)), o = opt[a2.i] || [];
  const optNum = o.length && o.every(estNum);
  if (o.length && !optNum && o.includes(t3(op.taille))) r[a2.i] = t3(op.taille);
  else {
    const avant = estNum(r[a2.i]) ? Number(t3(r[a2.i]).replace(",", ".")) : 0;
    r[a2.i] = String(avant + qte);
    if (ct >= 0 && t3(op.taille)) r[ct] = t3(op.taille);
  }
  if (c.statut >= 0 && !t3(r[c.statut])) r[c.statut] = STATUTS[0];
  if (c.paye >= 0 && !t3(r[c.paye])) r[c.paye] = "Non";
  if (c.flocage >= 0 && t3(op.flocage)) {
    const deja = t3(r[c.flocage]).split(/\s*,\s*/).filter(Boolean);
    if (!deja.includes(t3(op.flocage))) r[c.flocage] = [...deja, t3(op.flocage)].join(", ");
  }
  if (c.prix >= 0) r[c.prix] = euros(totalLigne(r, arts));
  const data = [];
  for (let i = 0; i < Math.max(r.length, ent.length); i++) if (t3(r[i]) !== t3((rows[n - 1] || [])[i])) data.push({ range: `'${ctx.onglet}'!${colonne(i)}${n}`, values: [[texte4(r[i])]] });
  if (data.length)  api6("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
  return n;
}
 function annuler(op, ctx, rows, hdr, ent, c) {
  const ref = db8.collection("vetementsOps").doc(String(op.ref)), x =  ref.get(), o = x.exists ? x.data() : null;
  if (!o || o.kind !== "commande" || o.by !== op.by) throw new Error("commande introuvable");
  if (o.annulee) return o.ligne || 0;
  if (o.status === "pending" || o.status === "encours") throw new Error("commande pas encore arrivée dans le fichier, réessayez dans 5 minutes");
  if (o.status !== "ok") {
     ref.update({ annulee: true, suivi: "annulée" });
    return 0;
  }
  const n = Number(o.ligne), r = [...rows[n - 1] || []];
  if (!n || n <= hdr + 1) throw new Error("ligne introuvable");
  const premier = (s) => !t3(s) || t3(s).toLowerCase() === STATUTS[0].toLowerCase();
  if (estGrille(ent)) {
    const qui = normNom([o.prenom, o.nom].join(" "));
    if (c.prenom >= 0 && c.nom >= 0 && normNom([r[c.prenom], r[c.nom]].join(" ")) !== qui) throw new Error("la ligne a changé dans le fichier");
    if (c.statut >= 0 && !premier(r[c.statut])) throw new Error("Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.");
    if (c.paye >= 0 && /^(oui|o|x|true|vrai|pay)/i.test(t3(r[c.paye]))) throw new Error("Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.");
    const arts = articlesGrille(ent), a2 = arts.find((y) => y.titre === t3(o.article) || normNom(y.nom) === normNom(o.article));
    if (!a2) throw new Error("vêtement introuvable dans le fichier");
    const v = t3(r[a2.i]);
    if (estNum(v)) {
      const reste = Number(v.replace(",", ".")) - Math.max(1, Number(o.qte) || 1);
      r[a2.i] = reste > 0 ? String(reste) : "";
    } else r[a2.i] = "";
    const total = totalLigne(r, arts);
    if (c.prix >= 0) r[c.prix] = total ? euros(total) : "";
    if (!total) {
      if (c.statut >= 0) r[c.statut] = "";
      if (c.paye >= 0) r[c.paye] = "";
    }
    const data = [];
    for (let i = 0; i < Math.max(r.length, ent.length); i++) if (t3(r[i]) !== t3((rows[n - 1] || [])[i])) data.push({ range: `'${ctx.onglet}'!${colonne(i)}${n}`, values: [[texte4(r[i])]] });
    if (data.length)  api6("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
  } else {
    let m = 0;
    rows.forEach((y, i) => {
      if (!m && i > hdr && c.ref >= 0 && t3((y || [])[c.ref]) === x.id) m = i + 1;
    });
    if (!m) throw new Error("commande introuvable dans le fichier");
    if (c.statut >= 0 && !premier(rows[m - 1][c.statut])) throw new Error("Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.");
    if (c.paye >= 0 && /^(oui|o|x|true|vrai|pay)/i.test(t3(rows[m - 1][c.paye]))) throw new Error("Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.");
     api6(":batchUpdate", { method: "POST", body: { requests: [{ deleteDimension: { range: { sheetId: ctx.sheetId, dimension: "ROWS", startIndex: m - 1, endIndex: m } } }] } });
  }
   ref.update({ annulee: true, suivi: "annulée" });
  return n;
}
function ligneCommande(op, c, n0) {
  const v = Array(Math.max(n0, 1)).fill("");
  const mettre = (k, x) => {
    if (c[k] >= 0) v[c[k]] = texte4(x);
  };
  mettre("date", (/* @__PURE__ */ new Date()).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" }));
  mettre("membre", op.byName || "");
  mettre("article", op.article);
  mettre("taille", op.taille);
  mettre("qte", String(Math.max(1, Math.min(99, Number(op.qte) || 1))));
  if (c.flocage >= 0) mettre("flocage", op.flocage != null ? t3(op.flocage) : [op.prenom, op.nom].map(t3).filter(Boolean).join(" "));
  else {
    mettre("prenom", op.prenom);
    mettre("nom", op.nom);
  }
  mettre("statut", op.statutDepart || STATUTS[0]);
  mettre("ref", op.ref);
  mettre("paye", "Non");
  if (op.prixTotal != null) mettre("prix", euros(op.prixTotal));
  while (v.length && v[v.length - 1] === "") v.pop();
  return v;
}
 function appliquer3(op, ctx) {
  const { onglet, sheetId } = ctx;
  const rows =  lireTout3(onglet), hdr = ligneEntete(rows), ent = (rows[hdr] || []).map(t3), c = colonnesVet(ent);
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n <= hdr + 1 || n > rows.length) throw new Error("ligne introuvable");
    if (cleVet(rows[n - 1]) !== t3(op.expect)) throw new Error("la ligne a changé dans le fichier, rien n’a été modifié");
    return n;
  };
  if (op.kind === "annuler") return annuler(op, ctx, rows, hdr, ent, c);
  if (op.kind === "commande" && estGrille(ent)) return appliquerGrille(op, ctx, rows, hdr, ent,  listes4(onglet, hdr));
  if (op.kind === "commande") {
    if (!t3(op.article)) throw new Error("vêtement manquant");
    const pu = ctx.prix && ctx.prix[t3(op.article)];
    const vals = ligneCommande({ ...op, prixTotal: pu != null ? pu * Math.max(1, Math.min(99, Number(op.qte) || 1)) : null }, c, ent.length);
    let n = hdr + 2;
    rows.forEach((r, i) => {
      if (i > hdr && !vide3(r)) n = i + 2;
    });
     api6("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [{ range: `'${onglet}'!A${n}:${colonne(vals.length - 1)}${n}`, values: [vals] }] } });
    return n;
  }
  if (op.kind === "set") {
    const n = verifier(), data = Object.entries(op.cells || {}).filter(([i]) => Number(i) >= 0 && Number(i) < Math.max(ent.length, 1)).map(([i, v]) => ({ range: `'${onglet}'!${colonne(Number(i))}${n}`, values: [[texte4(v)]] }));
    if (!data.length) throw new Error("rien à modifier");
     api6("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data } });
    return n;
  }
  if (op.kind === "delete") {
    const n = verifier();
     api6(":batchUpdate", { method: "POST", body: { requests: [{ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: n - 1, endIndex: n } } }] } });
    return n;
  }
  throw new Error("type de demande inconnu");
}
 function synchroniserVetements() {
  const conf = ( db8.collection("vetements").doc("conf").get()).data() || {};
  ID4 = idDuLien(conf.lien);
  if (!ID4) return { relie: false };
  const meta =  api6("?fields=properties.title,sheets.properties(title,sheetId)");
  const ps = (meta.sheets || []).map((s) => s.properties), gid = gidDuLien2(conf.lien);
  const p = ps.find((x) => gid != null && x.sheetId === gid) || ps.find((x) => /command|v[êe]tement|tenue/i.test(x.title)) || ps[0];
  if (!p) throw new Error("Le fichier n’a pas d’onglet.");
  const ctx = { onglet: p.title, sheetId: p.sheetId, prix: {} };
  for (const autre of ps.filter((x) => x.sheetId !== p.sheetId)) {
    try {
      Object.assign(ctx.prix, grillePrix( lireTout3(autre.title)));
    } catch {
    }
  }
  const avecPrix = Object.keys(ctx.prix).length > 0;
  let rows =  lireTout3(ctx.onglet);
  let hdr = vide3(rows[0]) && rows.every(vide3) ? 0 : ligneEntete(rows);
  let ent = (rows[hdr] || []).map(t3);
  const grille = estGrille(ent);
  if (grille) {
    const aRetirer = ent.map((e, i) => [e, i]).filter(([e, i]) => AJOUTEES.includes(e) && rows.slice(hdr + 1).every((r) => !t3((r || [])[i]))).map(([, i]) => i).sort((x, y) => y - x);
    if (aRetirer.length) {
       api6(":batchUpdate", { method: "POST", body: { requests: aRetirer.map((i) => ({ deleteDimension: { range: { sheetId: ctx.sheetId, dimension: "COLUMNS", startIndex: i, endIndex: i + 1 } } })) } });
      rows =  lireTout3(ctx.onglet);
      ent = (rows[hdr] || []).map(t3);
    }
  }
  const cv = colonnesVet(ent);
  const aAjouter = grille ? ["statut", "prix", "paye", "flocage"].filter((k) => cv[k] < 0) : [...manquantes(cv, avecPrix), ...cv.paye < 0 ? ["paye"] : []];
  if (aAjouter.length) {
    let fin = ent.length;
    while (fin > 0 && !ent[fin - 1]) fin--;
    const titres = aAjouter.map((k) => k === "prix" ? PRIX_TITRE : k === "paye" ? PAYE_TITRE : k === "flocage" && grille ? FLOCAGE_GRILLE : NOUVELLES[k]);
     api6("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: [{ range: `'${ctx.onglet}'!${colonne(fin)}${hdr + 1}:${colonne(fin + titres.length - 1)}${hdr + 1}`, values: [titres] }] } });
  }
  const ops = ( db8.collection("vetementsOps").where("status", "==", "pending").get()).docs.sort((a2, b) => String(a2.data().at).localeCompare(String(b.data().at)));
  let faites = 0;
  for (const d of ops) {
    const prise =  db8.runTransaction( (tx) => {
      const x =  tx.get(d.ref);
      if (x.data().status !== "pending") return false;
      tx.update(d.ref, { status: "encours" });
      return true;
    });
    if (!prise) continue;
    try {
      const o = d.data();
      const ligne =  appliquer3(o.kind === "commande" ? { ...o, ref: d.id } : o, ctx);
       d.ref.update({ status: "ok", ligne, faitLe: Timestamp.now() });
      faites++;
    } catch (e) {
       d.ref.update({ status: "erreur", error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() });
    }
  }
  let prixEcrits = 0;
  if (grille) {
    rows =  lireTout3(ctx.onglet);
    ent = (rows[hdr] || []).map(t3);
    const ag = articlesGrille(ent), cp = colonnesVet(ent).prix, maj = [];
    if (cp >= 0) rows.forEach((r, i) => {
      if (i <= hdr) return;
      const n = totalLigne(r, ag), a2 = t3((r || [])[cp]);
      if (n ? nombre(a2) !== Math.round(n * 100) / 100 : a2) maj.push({ range: `'${ctx.onglet}'!${colonne(cp)}${i + 1}`, values: [[n ? euros(n) : ""]] });
    });
    prixEcrits = maj.length;
    if (maj.length)  api6("/values:batchUpdate", { method: "POST", body: { valueInputOption: "USER_ENTERED", data: maj } });
  }
  rows =  lireTout3(ctx.onglet);
  hdr = ligneEntete(rows);
  ent = (rows[hdr] || []).map(t3);
  const c = colonnesVet(ent), opt =  listes4(ctx.onglet, hdr);
  const lignes = [];
  rows.forEach((r, i) => {
    if (i > hdr && !vide3(r)) lignes.push([i + 1, ...r.map(t3)]);
  });
  const distincts = (i) => i < 0 ? [] : [...new Set(lignes.map((l) => t3(l[i + 1])).filter(Boolean))].sort((a2, b) => a2.localeCompare(b, "fr"));
  const catalogue = {
    articles: c.article >= 0 && opt[c.article] || distincts(c.article),
    tailles: c.taille >= 0 && opt[c.taille] || TAILLES,
    statuts: c.statut >= 0 && opt[c.statut] || STATUTS,
    listeArticles: !!(c.article >= 0 && opt[c.article]),
    prix: ctx.prix
  };
  const arts = articlesGrille(ent);
  if (arts.length >= 2) {
    const ct = colTaille(ent);
    catalogue.mode = "grille";
    catalogue.articles = arts.map((a2) => a2.titre);
    catalogue.noms = Object.fromEntries(arts.map((a2) => [a2.titre, a2.nom]));
    catalogue.prix = Object.fromEntries(arts.map((a2) => [a2.titre, a2.prix]));
    catalogue.listeArticles = true;
    const tailleOpt = ct >= 0 && opt[ct] || arts.map((a2) => opt[a2.i]).find((o) => o && o.length && !o.every((v) => /^\d+$/.test(v)));
    if (tailleOpt) catalogue.tailles = tailleOpt;
  }
  if (avecPrix && !catalogue.listeArticles && catalogue.mode !== "grille") catalogue.articles = [.../* @__PURE__ */ new Set([...Object.keys(ctx.prix), ...catalogue.articles])];
  const data = { entetes: JSON.stringify(ent), lignes: JSON.stringify(lignes), options: JSON.stringify(opt), cols: c, catalogue, onglet: ctx.onglet, titre: t3(meta.properties && meta.properties.title) };
  const empreinte = createHash("sha1").update(JSON.stringify(data)).digest("hex");
  const ref = db8.collection("vetements").doc("fichier"), avant =  ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte || !!avant.data().error;
  if (change) {
     ref.set({ ...data, empreinte, at: (/* @__PURE__ */ new Date()).toISOString(), majLe: Timestamp.now(), error: null });
     db8.collection("vetements").doc("catalogue").set({ ...catalogue, pret: true, at: (/* @__PURE__ */ new Date()).toISOString() });
    if (c.ref >= 0 || arts.length >= 2) {
      const parRef = new Map(lignes.map((l) => [t3(l[c.ref + 1]), l]).filter(([k]) => k));
      const parRow = new Map(lignes.map((l) => [l[0], l]));
      const mes = ( db8.collection("vetementsOps").where("kind", "==", "commande").where("status", "==", "ok").get()).docs;
      for (const d of mes) {
        if (d.data().annulee) continue;
        const ag = arts.length >= 2 ? arts.find((y) => y.titre === t3(d.data().article) || normNom(y.nom) === normNom(d.data().article)) : null;
        let l = arts.length >= 2 ? parRow.get(d.data().ligne) : parRef.get(d.id);
        if (l && ag && !t3(l[ag.i + 1])) l = null;
        const suivi = l ? c.statut >= 0 ? t3(l[c.statut + 1]) || "—" : "—" : "retirée";
        if (d.data().suivi !== suivi)  d.ref.update({ suivi });
      }
    }
  } else  ref.update({ at: (/* @__PURE__ */ new Date()).toISOString() });
  return { relie: true, lignes: lignes.length, faites, erreurs: ops.length - faites, change, colonnesAjoutees: aAjouter.length, prixEcrits, grille: arts.length >= 2, articles: arts.length, payeCol: c.paye >= 0 };
}

// scripts/import-archives.mjs
var BASE8 = process.env.SHEETS_API_BASE || "https://sheets.googleapis.com/v4/spreadsheets";
var PROJECT9 = process.env.FIREBASE_PROJECT || "bergers-du-seignanx";
if (!getApps().length) initializeApp({ projectId: PROJECT9 });
var db9 = getFirestore();
var jeton9 = process.env.SHEETS_FAKE_TOKEN || null;
 function token9() {
  if (jeton9) return jeton9;
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"] });
  jeton9 = ( ( auth.getClient()).getAccessToken()).token;
  return jeton9;
}
 function api7(chemin) {
  const r =  fetch(BASE8 + chemin, { headers: { Authorization: "Bearer " +  token9() } });
  const j =  attraper(() => r.json(), () => ({}));
  if (!r.ok) {
    const e = new Error("Google Sheets " + r.status);
    e.code = r.status;
    throw e;
  }
  return j;
}
var idFeuille = (v) => {
  const m = String(v || "").match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : /^[A-Za-z0-9_-]{20,}$/.test(String(v || "").trim()) ? String(v).trim() : "";
};
var saisonDe = (...textes) => {
  for (const t4 of textes) {
    const s = String(t4 || "");
    let m = s.match(/(20\d\d)\s*[-/_ ]\s*(20\d\d)/);
    if (m && Number(m[2]) === Number(m[1]) + 1) return `${m[1]}-${m[2]}`;
    m = s.match(/(20\d\d)\s*[-/_ ]\s*(\d\d)(?!\d)/);
    if (m && Number(m[2]) === (Number(m[1]) + 1) % 100) return `${m[1]}-${Number(m[1]) + 1}`;
  }
  return "";
};
 function main2() {
  const conf = ( db9.doc("presidence/archives").get()).data() || {};
  const sources = (conf.sources || []).map(idFeuille).filter(Boolean).slice(0, 10);
  const etat = {}, stats = { sources: sources.length, ok: 0, erreurs: 0, ecrits: 0 };
  for (const id of sources) {
    const k = createHash("sha1").update(id).digest("hex").slice(0, 16);
    try {
      const meta =  api7(`/${id}?fields=properties.title,sheets.properties.title`);
      const noms = (meta.sheets || []).map((x) => x.properties.title).slice(0, 12);
      const plages = noms.map((n) => "ranges=" + encodeURIComponent(`'${n}'!A1:Z300`)).join("&");
      const vals = noms.length ?  api7(`/${id}/values:batchGet?${plages}&valueRenderOption=FORMATTED_VALUE`) : { valueRanges: [] };
      const onglets = noms.map((n, i) => ({ nom: n, valeurs: JSON.stringify(((vals.valueRanges || [])[i] || {}).values || []) }));
      const titre = meta.properties && meta.properties.title || "Ancienne saison";
      const debut = onglets.map((o) => JSON.parse(o.valeurs).slice(0, 5).flat().join(" ")).join(" ");
      const saison2 = saisonDe(titre, ...noms, debut);
      const empreinte = createHash("sha1").update(JSON.stringify([titre, saison2, onglets])).digest("hex");
      const ref = db9.doc("presidence/archive_" + k);
      const avant =  ref.get();
      if (!avant.exists || avant.data().empreinte !== empreinte) {
         ref.set({ source: id, titre, saison: saison2, onglets, empreinte, maj: Timestamp.now() });
        stats.ecrits++;
      }
      etat[k] = { ok: true, saison: saison2 };
      stats.ok++;
    } catch (e) {
      etat[k] = { ok: false, code: e.code || 0 };
      stats.erreurs++;
    }
  }
   db9.doc("presidence/archives").set({ etat, verifieLe: Timestamp.now() }, { merge: true });
  console.log("Anciennes saisons", JSON.stringify(stats));
}

// apps-script/src/entree.js
var TACHES = {
  "sync-agenda": { faire: () => synchroniser(), change: (r) => !!(r.importes || r.envoyes || r.versAppli || r.versGoogle || r.supprAppli || r.supprGoogle) },
  "sync-agendas": { faire: () => synchroniserAgendas(), change: (r) => !!(r.ecrits || r.ops || r.retires) },
  notifier: { faire: () => main() },
  "sync-tresorerie": { faire: () => synchroniserTresorerie() },
  "sync-adherents": { faire: () => synchroniserAdherents() },
  "sync-echasses": { faire: () => Object.values(INVENTAIRES).map((c) => synchroniserInventaire(c)) },
  "sync-vetements": { faire: () => synchroniserVetements() },
  "import-archives": { faire: () => main2() },
  // changements : ce que Google Drive a signalé, ou rien pour tout relire.
  "sync-drive": { faire: (changements) => changements && synchroniserDriveChangements(changements) || synchroniserDrive() }
};

return { TACHES, Timestamp, adresses, entetesGoogle, getFirestore, idDuLien, process };
})();
