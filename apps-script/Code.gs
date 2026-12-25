// Bergers du Seignanx : range les PDF et la participation dans le Drive, toutes les 5 minutes.
// Les synchros (agendas, Drive, fichiers, notifications) sont faites par GitHub.
const PROJET_BERGERS = 'bergers-du-seignanx';

// À lancer à la main dans un nouveau projet seulement.
function installer() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('battement').timeBased().everyMinutes(5).create();
  console.log('Installé : les PDF sont rangés toutes les 5 minutes.');
}
function battement() {
  if (PropertiesService.getScriptProperties().getProperty('mode') !== 'pdf') arreterSynchroRapide_();
  toutRanger();
}
// Une seule fois : arrête l'ancienne synchro rapide et rend toutes les synchros à GitHub.
function arreterSynchroRapide_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() !== 'battement') ScriptApp.deleteTrigger(t); });
  const vide = { mapValue: { fields: {} } };
  const r = UrlFetchApp.fetch(BASE_CONTRATS + '/config/synchro', {
    method: 'patch', contentType: 'application/json', headers: entetes_(), muteHttpExceptions: true,
    payload: JSON.stringify({ fields: { passages: vide, maj: vide, url: { stringValue: '' } } })
  });
  if (r.getResponseCode() !== 200) throw new Error('config/synchro : ' + r.getResponseCode()); // nouvel essai dans 5 minutes
  const p = PropertiesService.getScriptProperties();
  p.deleteAllProperties(); p.setProperty('mode', 'pdf');
}
// Anciens points d'entrée de la synchro rapide : ils ne font plus rien.
function surChangement() {}
function doGet() { return ContentService.createTextOutput('La synchro rapide est arrêtée : GitHub fait les synchros.'); }
function doPost() { return ContentService.createTextOutput('arret'); }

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
