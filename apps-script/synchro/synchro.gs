/**
 * Bergers du Seignanx – synchro presque instantanée de la trésorerie (essai).
 * À coller dans un projet Apps Script ouvert avec la Gmail des Bergers. Étapes : LISEZMOI.md.
 *
 *  - Fichier → appli : Google prévient ce script à chaque modification du fichier (déclencheur surChangement).
 *  - Appli → fichier : l'appli appelle doPost juste après une saisie.
 *  - Filet de sécurité : controle, toutes les 30 minutes.
 *
 * Tant que ce script marche, il écrit l'heure dans tresorerie/relais (champ battement) et la synchro GitHub
 * laisse la trésorerie de côté. S'il s'arrête plus de 75 minutes, ou s'il échoue, GitHub reprend tout seul.
 * Le journal n'affiche que des nombres. Même traitement que scripts/sync-tresorerie.mjs : modifier les deux ensemble.
 */
const PROJET = 'bergers-du-seignanx';
const CLE_WEB = 'AIzaSyBwBiPfMEE3hiseJ2E8FlVxQEZy-evbERU'; // clé publique de l'appli (src/config.js), pas un secret
const FICHIER = '170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs';
const DETAIL = 'Détail';
const APPLI = 'https://bergers-du-seignanx.web.app';
const DOCS = 'projects/' + PROJET + '/databases/(default)/documents';
const FIRESTORE = 'https://firestore.googleapis.com/v1/';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/' + FICHIER;

// ---------- À lancer à la main ----------
// Une fois : crée les déclencheurs et fait un premier passage.
function installer() {
  desinstaller();
  ScriptApp.newTrigger('surChangement').forSpreadsheet(FICHIER).onChange().create();
  ScriptApp.newTrigger('controle').timeBased().everyMinutes(30).create();
  const r = passer_('installation');
  console.log('Installé. Lignes lues : ' + r.lignes);
}
// Pour arrêter l'essai : la synchro GitHub reprend la trésorerie à son prochain tour.
function desinstaller() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ecrireRelais_({ battement: null });
}

// ---------- Déclencheurs ----------
function surChangement() { passer_('fichier'); }
function controle() { passer_('controle'); }

// Ouvrir l'adresse de l'application web une fois suffit pour que l'appli la connaisse.
function doGet() {
  let ok = false;
  try { ok = noterAdresse_(); } catch (e) { console.error(String(e)); }
  return ContentService.createTextOutput(ok ? 'C\'est bon : la synchro rapide des Bergers est reliée à l\'appli.' : 'Adresse pas encore reliée : ouvrez le lien qui finit par /exec.');
}
// Appelé par l'appli. Seule une personne connectée, dont le compte est actif, peut réveiller la synchro.
function doPost(e) {
  let rep = 'refus';
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const uid = personne_(d.jeton);
    if (uid && d.quoi === 'tresorerie') { passer_('appli'); rep = 'ok'; }
    else if (uid && d.quoi === 'notif-test') { rep = 'envoyes:' + notifTest_(uid); }
  } catch (err) { console.error(String(err)); rep = 'erreur'; }
  return ContentService.createTextOutput(rep);
}

// ---------- Passage ----------
function passer_(origine) {
  const debut = Date.now(), verrou = LockService.getScriptLock();
  verrou.waitLock(60000); // un seul passage à la fois
  try {
    ecrireRelais_({ battement: new Date() }); // GitHub laisse la main dès maintenant
    const r = synchroniserTresorerie_();
    noterMesures_(origine, Date.now() - debut, r);
    console.log(JSON.stringify({ origine: origine, ms: Date.now() - debut, lignes: r.lignes, ecrites: r.ecrites, erreurs: r.erreurs, change: r.change }));
    return r;
  } catch (e) {
    // GitHub reprend la main au tour suivant.
    try { ecrireRelais_({ battement: null, erreur: String(e.message || e).slice(0, 300), erreurLe: new Date() }); } catch (e2) { console.error(String(e2)); }
    throw e;
  } finally { verrou.releaseLock(); }
}

// Mesures de l'essai : temps consommé dans la journée, et délai entre la saisie et l'écriture dans le fichier.
function noterMesures_(origine, ms, r) {
  const jour = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  const avant = (lire_('tresorerie/relais') || {}).mesures || {};
  const m = avant.jour === jour ? avant : { jour: jour, msDeclencheurs: 0, msAppli: 0, passages: 0, veille: avant.jour ? { jour: avant.jour, msDeclencheurs: avant.msDeclencheurs, msAppli: avant.msAppli, passages: avant.passages } : null };
  m[origine === 'appli' ? 'msAppli' : 'msDeclencheurs'] += ms;
  m.passages += 1;
  if (r.delaiMs != null) m.dernierDelaiMs = r.delaiMs;
  ecrireRelais_({ mesures: m });
}
function noterAdresse_() {
  const url = ScriptApp.getService().getUrl() || '';
  if (!/\/exec$/.test(url)) return false;
  ecrireRelais_({ url: url });
  return true;
}
function ecrireRelais_(champs) { modifier_('tresorerie/relais', champs); }

// ---------- Trésorerie ----------
const texte_ = function (v) { const s = String(v == null ? '' : v).trim().slice(0, 500); return /^[=+\-@]/.test(s) ? "'" + s : s; };
const montant_ = function (v) { if (v === '' || v == null) return ''; const n = Number(String(v).replace(/\s|€/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : ''; };
const dateIso_ = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''; };
const vide_ = function (v) { return v == null ? '' : v; };
const formuleSolde_ = function (n) { return '=H' + (n - 1) + '-F' + n + '+G' + n; };
function derniereLigne_(rows) { let n = 1; rows.forEach(function (r, i) { if (r && (String(vide_(r[0])) !== '' || String(vide_(r[1])).trim() !== '')) n = i + 1; }); return n; }

function synchroniserTresorerie_() {
  const enAttente = chercher_('tresoOps', 'status', ['pending', 'encours']).sort(function (a, b) { return String(a.data.at).localeCompare(String(b.data.at)); });
  let ecrites = 0, erreurs = 0, delaiMs = null;
  enAttente.forEach(function (d) {
    if (d.data.status === 'encours') {
      // Un passage a été coupé au milieu : on ne sait pas si la ligne est écrite, donc on ne la réécrit pas.
      if (Date.now() - Date.parse(d.majLe) > 10 * 60000) { modifier_(d.chemin, { status: 'erreur', error: 'synchro interrompue : vérifiez dans le fichier', faitLe: new Date() }); erreurs++; }
      return;
    }
    if (!reserver_(d)) return; // déjà prise par la synchro GitHub
    try {
      const ligne = ecrireOperation_(d.data);
      modifier_(d.chemin, { status: 'ok', ligne: ligne, faitLe: new Date() });
      delaiMs = Date.now() - Date.parse(d.data.at);
      ecrites++;
    } catch (e) {
      modifier_(d.chemin, { status: 'erreur', error: String(e.message || e).slice(0, 300), faitLe: new Date() });
      erreurs++;
    }
  });
  const rows = plage_(DETAIL, 'A1:K3000');
  const data = { rows: JSON.stringify(rows), budget: JSON.stringify(plage_('Budget', 'A1:F60')), synthese: JSON.stringify(plage_('Synthèse', 'I1:N60')), lists: JSON.stringify(listes_()) };
  const empreinte = sha1_(JSON.stringify(data));
  const avant = lire_('tresorerie/sheet');
  const change = !avant || avant.empreinte !== empreinte || !!avant.error;
  const at = new Date().toISOString();
  modifier_('tresorerie/sheet', change ? Object.assign(data, { empreinte: empreinte, at: at, majLe: new Date(), error: null }) : { at: at });
  return { lignes: Math.max(0, rows.length - 1), ecrites: ecrites, erreurs: erreurs, change: change, delaiMs: delaiMs };
}

function ecrireOperation_(op) {
  const rows = plage_(DETAIL, 'A1:B3000');
  const ligneAG = [dateIso_(op.date), texte_(op.nature), texte_(op.budget), texte_(op.compta), texte_(op.event), montant_(op.debit), montant_(op.credit)];
  const ligneIK = [texte_(op.pointage), texte_(op.comment), texte_(op.action)];
  const ecrire = function (data) { sheets_('/values:batchUpdate', { valueInputOption: 'USER_ENTERED', data: data }); };
  const verifier = function () {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n < 2 || n > rows.length) throw new Error('ligne introuvable');
    if (String(vide_(rows[n - 1][1])).trim() !== String(vide_(op.expect)).trim()) throw new Error('la ligne a changé dans le fichier, rien n’a été modifié');
    return n;
  };
  if (!op.nature && op.kind !== 'delete') throw new Error('nature manquante');
  if (op.kind === 'add') {
    if (!montant_(op.debit) && !montant_(op.credit)) throw new Error('montant manquant');
    const n = derniereLigne_(rows) + 1;
    ecrire([{ range: "'" + DETAIL + "'!A" + n + ':K' + n, values: [ligneAG.concat([n > 2 ? formuleSolde_(n) : '=G2-F2'], ligneIK)] }]);
    return n;
  }
  if (op.kind === 'edit') {
    const n = verifier();
    ecrire([{ range: "'" + DETAIL + "'!A" + n + ':G' + n, values: [ligneAG] }, { range: "'" + DETAIL + "'!I" + n + ':K' + n, values: [ligneIK] }]);
    return n;
  }
  if (op.kind === 'delete') {
    const n = verifier();
    const onglet = (sheets_('?fields=sheets.properties(title,sheetId)').sheets || []).find(function (s) { return s.properties.title === DETAIL; });
    if (!onglet) throw new Error('onglet « ' + DETAIL + ' » introuvable');
    sheets_(':batchUpdate', { requests: [{ deleteDimension: { range: { sheetId: onglet.properties.sheetId, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }] });
    // La ligne suivante remonte : sa formule de solde doit repartir de la ligne du dessus.
    if (n > 2 && n <= derniereLigne_(rows) - 1) ecrire([{ range: "'" + DETAIL + "'!H" + n, values: [[formuleSolde_(n)]] }]);
    return n;
  }
  throw new Error('type d’opération inconnu');
}

// Listes déroulantes de la ligne 2 de l'onglet Détail.
function listes_() {
  const j = sheets_('?ranges=' + a1_(DETAIL, 'A2:K2') + '&fields=sheets.data.rowData.values.dataValidation');
  const s = (j.sheets || [])[0] || {}, l = (((s.data || [])[0] || {}).rowData || [])[0] || {}, out = {};
  (l.values || []).forEach(function (cel, i) {
    const c = cel && cel.dataValidation && cel.dataValidation.condition;
    if (!c) return;
    if (c.type === 'ONE_OF_LIST') out[i] = (c.values || []).map(function (v) { return String(v.userEnteredValue || '').trim(); }).filter(Boolean);
    else if (c.type === 'ONE_OF_RANGE') {
      const m = String(((c.values || [])[0] || {}).userEnteredValue || '').replace(/^=/, '').match(/^'?(.+?)'?!(.+)$/);
      if (m) out[i] = [].concat.apply([], plage_(m[1], m[2], 'FORMATTED_VALUE')).map(function (v) { return String(v).trim(); }).filter(Boolean);
    }
  });
  return out;
}

// ---------- Notification de test : seulement sur les téléphones de la personne qui la demande ----------
function notifTest_(uid) {
  let n = 0;
  chercher_('notifJetons', 'uid', [uid]).forEach(function (d) {
    const r = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + PROJET + '/messages:send', {
      method: 'post', contentType: 'application/json', headers: entetes_(), muteHttpExceptions: true,
      payload: JSON.stringify({ message: { token: d.data.jeton, webpush: { headers: { Urgency: 'high', TTL: '3600' }, data: { titre: '🔔 Essai réussi', corps: 'Notification envoyée par la synchro rapide.', lien: APPLI + '/#tresorerie', tag: 'essai-' + Date.now() } } } })
    });
    if (r.getResponseCode() === 200) n++; else console.error('Notification : code ' + r.getResponseCode());
  });
  ecrireRelais_({ notifTest: { le: new Date(), envoyes: n } });
  return n;
}

// ---------- Qui appelle ? ----------
function personne_(jeton) {
  if (!jeton || typeof jeton !== 'string') return '';
  const r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + CLE_WEB, {
    method: 'post', contentType: 'application/json', headers: { Referer: APPLI + '/' }, payload: JSON.stringify({ idToken: jeton }), muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) return '';
  const u = (JSON.parse(r.getContentText()).users || [])[0];
  if (!u || !/^[\w-]+$/.test(u.localId)) return '';
  const profil = lire_('users/' + u.localId);
  return profil && profil.statut === 'actif' ? u.localId : '';
}

// ---------- Google Sheets et Firestore ----------
function entetes_() { return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': PROJET }; }
function appel_(quoi, url, methode, corps, tolere) {
  const o = { method: methode, headers: entetes_(), muteHttpExceptions: true };
  if (corps) { o.contentType = 'application/json'; o.payload = JSON.stringify(corps); }
  const r = UrlFetchApp.fetch(url, o), code = r.getResponseCode();
  if ((tolere || []).indexOf(code) >= 0) return null;
  let j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { /* réponse sans JSON */ }
  if (code >= 300) throw new Error(quoi + ' ' + code + ' : ' + ((j.error && j.error.message) || ''));
  return j;
}
function sheets_(chemin, corps) { return appel_('Google Sheets', SHEETS + chemin, corps ? 'post' : 'get', corps); }
function a1_(onglet, a1) { return encodeURIComponent("'" + onglet + "'!" + a1); }
function plage_(onglet, a1, rendu) { return sheets_('/values/' + a1_(onglet, a1) + '?valueRenderOption=' + (rendu || 'UNFORMATTED_VALUE') + '&dateTimeRenderOption=SERIAL_NUMBER').values || []; }
function sha1_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, s, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

function coder_(v) {
  if (v == null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(coder_) } };
  if (typeof v === 'object') return { mapValue: { fields: champs_(v) } };
  return { stringValue: String(v) };
}
function champs_(o) { const f = {}; Object.keys(o).forEach(function (k) { f[k] = coder_(o[k]); }); return f; }
function decoder_(v) {
  if ('integerValue' in v) return Number(v.integerValue);
  if ('mapValue' in v) return objet_(v.mapValue.fields);
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decoder_);
  if ('nullValue' in v) return null;
  return v[Object.keys(v)[0]];
}
function objet_(f) { const o = {}; Object.keys(f || {}).forEach(function (k) { o[k] = decoder_(f[k]); }); return o; }

function lire_(chemin) {
  const d = appel_('Firestore', FIRESTORE + DOCS + '/' + chemin, 'get', null, [404]);
  return d ? objet_(d.fields) : null;
}
// Écrit seulement les champs donnés (le document est créé s'il n'existe pas).
function modifier_(chemin, champs) {
  const masque = Object.keys(champs).map(function (k) { return 'updateMask.fieldPaths=' + k; }).join('&');
  return appel_('Firestore', FIRESTORE + DOCS + '/' + chemin + '?' + masque, 'patch', { fields: champs_(champs) });
}
function chercher_(collection, champ, valeurs) {
  const q = { structuredQuery: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: champ }, op: 'IN', value: coder_(valeurs) } }, limit: 100 } };
  return (appel_('Firestore', FIRESTORE + DOCS + ':runQuery', 'post', q) || []).filter(function (x) { return x.document; }).map(function (x) {
    return { chemin: collection + '/' + x.document.name.split('/').pop(), data: objet_(x.document.fields), majLe: x.document.updateTime };
  });
}
// Réserve une demande, seulement si personne n'y a touché depuis sa lecture (pas de ligne en double avec la synchro GitHub).
function reserver_(d) {
  const r = UrlFetchApp.fetch(FIRESTORE + DOCS + ':commit', {
    method: 'post', contentType: 'application/json', headers: entetes_(), muteHttpExceptions: true,
    payload: JSON.stringify({ writes: [{ update: { name: DOCS + '/' + d.chemin, fields: champs_({ status: 'encours' }) }, updateMask: { fieldPaths: ['status'] }, currentDocument: { updateTime: d.majLe } }] })
  });
  if (r.getResponseCode() === 200) return true;
  if (r.getResponseCode() === 409 || /FAILED_PRECONDITION|NOT_FOUND|ABORTED/.test(r.getContentText())) return false;
  throw new Error('Firestore ' + r.getResponseCode() + ' : réservation impossible');
}
