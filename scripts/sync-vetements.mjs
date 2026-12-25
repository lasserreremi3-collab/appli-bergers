// Commandes de vêtements (demande de Rémi) : les membres commandent dans l'appli, le bureau suit les commandes,
// et tout s'écrit dans le fichier Google Sheets des commandes (et s'y modifie aussi).
// Le lien du fichier est collé dans l'appli (vetements/conf) : il n'est jamais écrit dans ce dépôt public.
// Toutes les 5 minutes :
//  1. ajoute les colonnes utiles qui manquent (Vêtement, Taille, Quantité, Nom sur le vêtement, Statut, Date, Commandé par, Réf appli) ;
//  2. applique les demandes (vetementsOps) : nouvelle commande (membre), changer le statut / une case, supprimer (bureau) ;
//  3. recopie le fichier pour le bureau (vetements/fichier), le catalogue pour tous (vetements/catalogue)
//     et le statut de chaque commande dans la demande du membre (pour « Mes commandes »).
// Les journaux ne montrent que des nombres (dépôt public).
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { GoogleAuth } from 'google-auth-library';
import { createHash } from 'node:crypto';
import { idDuLien, colonne, ligneEntete } from './sync-adherents.mjs';

const BASE = process.env.SHEETS_API_BASE || 'https://sheets.googleapis.com/v4/spreadsheets';
const PROJECT = process.env.FIREBASE_PROJECT || 'bergers-du-seignanx';
if (!getApps().length) initializeApp({ projectId: PROJECT });
const db = getFirestore();

let jeton = process.env.SHEETS_FAKE_TOKEN || null, ID = '';
async function token() {
  if (jeton) return jeton;
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  jeton = (await (await auth.getClient()).getAccessToken()).token;
  return jeton;
}
async function api(chemin, { method = 'GET', body } = {}) {
  const r = await fetch(BASE + '/' + ID + chemin, { method, headers: { Authorization: 'Bearer ' + (await token()), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || '';
    if (/not supported for this document/i.test(m)) throw new Error('Le fichier est au format Excel : ouvrez-le puis Fichier › Enregistrer au format Google Sheets, et collez le lien du nouveau fichier.');
    if (r.status === 403) throw new Error('Le fichier n’est pas partagé avec l’appli (en Éditeur).');
    if (r.status === 404) throw new Error('Fichier introuvable : vérifiez le lien.');
    throw new Error(`Google Sheets ${r.status} : ${m}`);
  }
  return j;
}
const t = (v) => String(v ?? '').trim();
const vide = (r) => !r || r.every((c) => t(c) === '');
const texte = (v) => { const s = t(v).slice(0, 300); return /^[=+\-@]/.test(s) ? "'" + s : s; };
const plage = (o, a1) => encodeURIComponent(`'${o}'!${a1}`);
export const cleVet = (r) => (r || []).map(t).join('|').replace(/\|+$/, '');
const gidDuLien = (l) => { const m = String(l || '').match(/[#&?]gid=(\d+)/); return m ? Number(m[1]) : null; };

// Colonnes reconnues d'après leur titre. « Nom / Prénom » servent au nom sur le vêtement quand il n'y a pas de colonne « flocage ».
const TESTS = {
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
export const NOUVELLES = { date: 'Date', membre: 'Commandé par', article: 'Vêtement', taille: 'Taille', qte: 'Quantité', flocage: 'Nom sur le vêtement', statut: 'Statut', ref: 'Réf appli' };
export function colonnesVet(entetes) {
  const c = {}, pris = new Set();
  for (const k of Object.keys(TESTS)) {
    const i = entetes.findIndex((e, j) => !pris.has(j) && TESTS[k].test(t(e)));
    c[k] = i; if (i >= 0) pris.add(i);
  }
  return c;
}
// Colonnes à ajouter au bout de la ligne d'en-têtes. Le nom sur le vêtement peut être « Nom + Prénom » à la place de « flocage ».
export function manquantes(c, avecPrix = false) {
  const l = Object.keys(NOUVELLES).filter((k) => c[k] < 0 && !(k === 'flocage' && (c.nom >= 0 || c.prenom >= 0)));
  return avecPrix && c.prix < 0 ? [...l, 'prix'] : l;
}
export const PRIX_TITRE = 'Prix à payer';
export const PAYE_TITRE = 'Payé';
export const FLOCAGE_GRILLE = 'Prénom sur le vêtement';
// « 25 € », « 12,50 » → 25, 12.5
export const nombre = (v) => { const m = String(v ?? '').replace(/\s/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
export const euros = (n) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') + ' €';
// Grille des prix : dans un autre onglet du fichier, une colonne de vêtements et une colonne « Prix / Tarif ».
export function grillePrix(rows) {
  const hdr = ligneEntete(rows), ent = (rows[hdr] || []).map(t);
  const pc = ent.findIndex((e) => /prix|tarif|co[uû]t|montant|€/i.test(e));
  if (pc < 0) return {};
  let ac = ent.findIndex((e, i) => i !== pc && TESTS.article.test(e)); if (ac < 0) ac = pc === 0 ? 1 : 0;
  const out = {};
  rows.slice(hdr + 1).forEach((r) => { const a = t((r || [])[ac]), n = nombre((r || [])[pc]); if (a && n != null && n >= 0) out[a] = n; });
  return out;
}
export const STATUTS = ['Demandée', 'Commandée', 'Reçue', 'Livrée'];
export const TAILLES = ['4 ans', '6 ans', '8 ans', '10 ans', '12 ans', '14 ans', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];

async function lireTout(o) { return (await api(`/values/${plage(o, 'A1:AZ3000')}?valueRenderOption=FORMATTED_VALUE`)).values || []; }
async function listes(o, hdr) {
  const j = await api(`?ranges=${plage(o, `A${hdr + 2}:AZ${hdr + 8}`)}&fields=sheets.data.rowData.values.dataValidation`);
  const opt = {};
  for (const l of j.sheets?.[0]?.data?.[0]?.rowData || []) (l.values || []).forEach((v, i) => {
    const c = v?.dataValidation?.condition;
    if (!c || opt[i]) return;
    if (c.type === 'ONE_OF_LIST') opt[i] = (c.values || []).map((x) => t(x.userEnteredValue)).filter(Boolean);
    else if (c.type === 'ONE_OF_RANGE') opt[i] = { ref: t(c.values?.[0]?.userEnteredValue).replace(/^=/, '') };
  });
  for (const [i, o2] of Object.entries(opt)) {
    if (Array.isArray(o2)) continue;
    const m = o2.ref.match(/^'?(.+?)'?!(.+)$/);
    try { opt[i] = m ? (((await api(`/values/${plage(m[1], m[2])}?valueRenderOption=FORMATTED_VALUE`)).values) || []).flat().map(t).filter(Boolean) : []; } catch { opt[i] = []; }
    if (!opt[i].length) delete opt[i];
  }
  return opt;
}
// Format « grille » (fichier de Rémi) : une ligne par membre (Prénom, Nom, Taille 2026…) et une colonne par vêtement,
// avec le prix dans le titre (« TEE SHIRT NOIR 15€ »). Une commande remplit la case du vêtement sur la ligne du membre.
const RE_PRIX = /(\d+(?:[.,]\d+)?)\s*€/;
export function articlesGrille(ent) {
  return ent.map((e, i) => { const m = t(e).match(RE_PRIX); return m ? { i, titre: t(e), nom: t(e).replace(RE_PRIX, '').replace(/\s+/g, ' ').trim(), prix: Number(m[1].replace(',', '.')) } : null; }).filter(Boolean);
}
export const estGrille = (ent) => articlesGrille(ent).length >= 2;
// Colonne de taille la plus récente (« Taille 2026 » plutôt que « Taille 2025 »).
export function colTaille(ent) {
  const l = ent.map((e, i) => [t(e), i]).filter(([e]) => /taille/i.test(e) && !RE_PRIX.test(e));
  if (!l.length) return -1;
  return l.sort((a, b) => (Number((b[0].match(/\d{4}/) || [0])[0]) - Number((a[0].match(/\d{4}/) || [0])[0])))[0][1];
}
const normNom = (x) => t(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const estNum = (v) => /^\d+([.,]\d+)?$/.test(t(v));
// Total d'une ligne : chaque case de vêtement remplie compte (quantité si c'est un nombre, sinon 1) × le prix du titre.
export function totalLigne(r, arts) { return arts.reduce((n, a) => { const v = t((r || [])[a.i]); return v ? n + a.prix * (estNum(v) ? Number(v.replace(',', '.')) : 1) : n; }, 0); }
const AJOUTEES = ['Date', 'Commandé par', 'Vêtement', 'Quantité', 'Nom sur le vêtement', 'Réf appli', 'Taille'];
async function appliquerGrille(op, ctx, rows, hdr, ent, opt) {
  const arts = articlesGrille(ent), a = arts.find((x) => x.titre === t(op.article) || normNom(x.nom) === normNom(op.article));
  if (!a) throw new Error('vêtement introuvable dans le fichier');
  const c = colonnesVet(ent), ct = colTaille(ent);
  const qui = normNom([op.prenom, op.nom].join(' '));
  let n = 0;
  rows.forEach((r, i) => { if (!n && i > hdr && c.prenom >= 0 && c.nom >= 0 && normNom([r[c.prenom], r[c.nom]].join(' ')) === qui) n = i + 1; });
  const r = n ? [...rows[n - 1]] : [];
  if (!n) { n = hdr + 2; rows.forEach((x, i) => { if (i > hdr && !vide(x)) n = i + 2; }); if (c.prenom >= 0) r[c.prenom] = t(op.prenom); if (c.nom >= 0) r[c.nom] = t(op.nom); }
  const qte = Math.max(1, Math.min(99, Number(op.qte) || 1)), o = opt[a.i] || [];
  const optNum = o.length && o.every(estNum);
  // Case du vêtement : la taille si la liste déroulante propose des tailles, sinon la quantité.
  if (o.length && !optNum && o.includes(t(op.taille))) r[a.i] = t(op.taille);
  else { const avant = estNum(r[a.i]) ? Number(t(r[a.i]).replace(',', '.')) : 0; r[a.i] = String(avant + qte); if (ct >= 0 && t(op.taille)) r[ct] = t(op.taille); }
  if (c.statut >= 0 && !t(r[c.statut])) r[c.statut] = STATUTS[0];
  if (c.paye >= 0 && !t(r[c.paye])) r[c.paye] = 'Non';
  // Prénom choisi par le membre pour être imprimé (plusieurs prénoms différents sont mis à la suite).
  if (c.flocage >= 0 && t(op.flocage)) { const deja = t(r[c.flocage]).split(/\s*,\s*/).filter(Boolean); if (!deja.includes(t(op.flocage))) r[c.flocage] = [...deja, t(op.flocage)].join(', '); }
  if (c.prix >= 0) r[c.prix] = euros(totalLigne(r, arts));
  const data = [];
  for (let i = 0; i < Math.max(r.length, ent.length); i++) if (t(r[i]) !== t((rows[n - 1] || [])[i])) data.push({ range: `'${ctx.onglet}'!${colonne(i)}${n}`, values: [[texte(r[i])]] });
  if (data.length) await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
  return n;
}
// Un membre annule sa commande : seulement la sienne, et tant qu'elle est au premier statut (« Demandée ») et pas payée.
async function annuler(op, ctx, rows, hdr, ent, c) {
  const ref = db.collection('vetementsOps').doc(String(op.ref)), x = await ref.get(), o = x.exists ? x.data() : null;
  if (!o || o.kind !== 'commande' || o.by !== op.by) throw new Error('commande introuvable');
  if (o.annulee) return o.ligne || 0;
  if (o.status === 'pending' || o.status === 'encours') throw new Error('commande pas encore arrivée dans le fichier, réessayez dans 5 minutes');
  if (o.status !== 'ok') { await ref.update({ annulee: true, suivi: 'annulée' }); return 0; }
  const n = Number(o.ligne), r = [...(rows[n - 1] || [])];
  if (!n || n <= hdr + 1) throw new Error('ligne introuvable');
  const premier = (s) => !t(s) || t(s).toLowerCase() === STATUTS[0].toLowerCase();
  if (estGrille(ent)) {
    const qui = normNom([o.prenom, o.nom].join(' '));
    if (c.prenom >= 0 && c.nom >= 0 && normNom([r[c.prenom], r[c.nom]].join(' ')) !== qui) throw new Error('la ligne a changé dans le fichier');
    if (c.statut >= 0 && !premier(r[c.statut])) throw new Error('Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.');
    if (c.paye >= 0 && /^(oui|o|x|true|vrai|pay)/i.test(t(r[c.paye]))) throw new Error('Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.');
    const arts = articlesGrille(ent), a = arts.find((y) => y.titre === t(o.article) || normNom(y.nom) === normNom(o.article));
    if (!a) throw new Error('vêtement introuvable dans le fichier');
    const v = t(r[a.i]);
    if (estNum(v)) { const reste = Number(v.replace(',', '.')) - Math.max(1, Number(o.qte) || 1); r[a.i] = reste > 0 ? String(reste) : ''; } else r[a.i] = '';
    const total = totalLigne(r, arts);
    if (c.prix >= 0) r[c.prix] = total ? euros(total) : '';
    if (!total) { if (c.statut >= 0) r[c.statut] = ''; if (c.paye >= 0) r[c.paye] = ''; }
    const data = [];
    for (let i = 0; i < Math.max(r.length, ent.length); i++) if (t(r[i]) !== t((rows[n - 1] || [])[i])) data.push({ range: `'${ctx.onglet}'!${colonne(i)}${n}`, values: [[texte(r[i])]] });
    if (data.length) await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
  } else {
    // Format classique : la ligne de la commande (retrouvée par sa Réf appli) est supprimée.
    let m = 0; rows.forEach((y, i) => { if (!m && i > hdr && c.ref >= 0 && t((y || [])[c.ref]) === x.id) m = i + 1; });
    if (!m) throw new Error('commande introuvable dans le fichier');
    if (c.statut >= 0 && !premier(rows[m - 1][c.statut])) throw new Error('Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.');
    if (c.paye >= 0 && /^(oui|o|x|true|vrai|pay)/i.test(t(rows[m - 1][c.paye]))) throw new Error('Vous ne pouvez plus annuler votre commande. Merci de vous rapprocher de Sandrine pour le remboursement ou la modification de la commande.');
    await api(':batchUpdate', { method: 'POST', body: { requests: [{ deleteDimension: { range: { sheetId: ctx.sheetId, dimension: 'ROWS', startIndex: m - 1, endIndex: m } } }] } });
  }
  await ref.update({ annulee: true, suivi: 'annulée' });
  return n;
}
// Ligne du fichier pour une commande faite dans l'appli.
export function ligneCommande(op, c, n0) {
  const v = Array(Math.max(n0, 1)).fill('');
  const mettre = (k, x) => { if (c[k] >= 0) v[c[k]] = texte(x); };
  mettre('date', new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }));
  mettre('membre', op.byName || '');
  mettre('article', op.article); mettre('taille', op.taille); mettre('qte', String(Math.max(1, Math.min(99, Number(op.qte) || 1))));
  if (c.flocage >= 0) mettre('flocage', op.flocage != null ? t(op.flocage) : [op.prenom, op.nom].map(t).filter(Boolean).join(' '));
  else { mettre('prenom', op.prenom); mettre('nom', op.nom); }
  mettre('statut', op.statutDepart || STATUTS[0]);
  mettre('ref', op.ref);
  mettre('paye', 'Non');
  if (op.prixTotal != null) mettre('prix', euros(op.prixTotal));
  while (v.length && v[v.length - 1] === '') v.pop();
  return v;
}
async function appliquer(op, ctx) {
  const { onglet, sheetId } = ctx;
  const rows = await lireTout(onglet), hdr = ligneEntete(rows), ent = (rows[hdr] || []).map(t), c = colonnesVet(ent);
  const verifier = () => {
    const n = Number(op.row);
    if (!Number.isInteger(n) || n <= hdr + 1 || n > rows.length) throw new Error('ligne introuvable');
    if (cleVet(rows[n - 1]) !== t(op.expect)) throw new Error('la ligne a changé dans le fichier, rien n’a été modifié');
    return n;
  };
  if (op.kind === 'annuler') return annuler(op, ctx, rows, hdr, ent, c);
  if (op.kind === 'commande' && estGrille(ent)) return appliquerGrille(op, ctx, rows, hdr, ent, await listes(onglet, hdr));
  if (op.kind === 'commande') {
    if (!t(op.article)) throw new Error('vêtement manquant');
    const pu = ctx.prix && ctx.prix[t(op.article)];
    const vals = ligneCommande({ ...op, prixTotal: pu != null ? pu * Math.max(1, Math.min(99, Number(op.qte) || 1)) : null }, c, ent.length);
    let n = hdr + 2; rows.forEach((r, i) => { if (i > hdr && !vide(r)) n = i + 2; });
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [{ range: `'${onglet}'!A${n}:${colonne(vals.length - 1)}${n}`, values: [vals] }] } });
    return n;
  }
  if (op.kind === 'set') {
    const n = verifier(), data = Object.entries(op.cells || {}).filter(([i]) => Number(i) >= 0 && Number(i) < Math.max(ent.length, 1))
      .map(([i, v]) => ({ range: `'${onglet}'!${colonne(Number(i))}${n}`, values: [[texte(v)]] }));
    if (!data.length) throw new Error('rien à modifier');
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
    return n;
  }
  if (op.kind === 'delete') {
    const n = verifier();
    await api(':batchUpdate', { method: 'POST', body: { requests: [{ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }] } });
    return n;
  }
  throw new Error('type de demande inconnu');
}
export async function synchroniserVetements() {
  const conf = (await db.collection('vetements').doc('conf').get()).data() || {};
  ID = idDuLien(conf.lien);
  if (!ID) return { relie: false };
  const meta = await api('?fields=properties.title,sheets.properties(title,sheetId)');
  const ps = (meta.sheets || []).map((s) => s.properties), gid = gidDuLien(conf.lien);
  const p = ps.find((x) => gid != null && x.sheetId === gid) || ps.find((x) => /command|v[êe]tement|tenue/i.test(x.title)) || ps[0];
  if (!p) throw new Error('Le fichier n’a pas d’onglet.');
  const ctx = { onglet: p.title, sheetId: p.sheetId, prix: {} };
  for (const autre of ps.filter((x) => x.sheetId !== p.sheetId)) {
    try { Object.assign(ctx.prix, grillePrix(await lireTout(autre.title))); } catch {}
  }
  const avecPrix = Object.keys(ctx.prix).length > 0;

  // 1. Colonnes manquantes ajoutées au bout des en-têtes (ou en-têtes créés si l'onglet est vide).
  let rows = await lireTout(ctx.onglet);
  let hdr = vide(rows[0]) && rows.every(vide) ? 0 : ligneEntete(rows);
  let ent = (rows[hdr] || []).map(t);
  const grille = estGrille(ent);
  if (grille) {
    // Colonnes ajoutées par erreur avant que l'appli connaisse ce format : retirées si elles sont restées vides.
    const aRetirer = ent.map((e, i) => [e, i]).filter(([e, i]) => AJOUTEES.includes(e) && rows.slice(hdr + 1).every((r) => !t((r || [])[i]))).map(([, i]) => i).sort((x, y) => y - x);
    if (aRetirer.length) {
      await api(':batchUpdate', { method: 'POST', body: { requests: aRetirer.map((i) => ({ deleteDimension: { range: { sheetId: ctx.sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 } } })) } });
      rows = await lireTout(ctx.onglet); ent = (rows[hdr] || []).map(t);
    }
  }
  const cv = colonnesVet(ent);
  // « Payé » (Oui / Non) : la trésorerie note si la commande est réglée avant de commander chez le fournisseur.
  const aAjouter = grille ? ['statut', 'prix', 'paye', 'flocage'].filter((k) => cv[k] < 0) : [...manquantes(cv, avecPrix), ...(cv.paye < 0 ? ['paye'] : [])];
  if (aAjouter.length) {
    let fin = ent.length; while (fin > 0 && !ent[fin - 1]) fin--;
    const titres = aAjouter.map((k) => (k === 'prix' ? PRIX_TITRE : k === 'paye' ? PAYE_TITRE : k === 'flocage' && grille ? FLOCAGE_GRILLE : NOUVELLES[k]));
    await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: [{ range: `'${ctx.onglet}'!${colonne(fin)}${hdr + 1}:${colonne(fin + titres.length - 1)}${hdr + 1}`, values: [titres] }] } });
  }

  // 2. Demandes en attente.
  const ops = (await db.collection('vetementsOps').where('status', '==', 'pending').get()).docs.sort((a, b) => String(a.data().at).localeCompare(String(b.data().at)));
  let faites = 0;
  for (const d of ops) {
    // Réservée d'abord (une autre synchro lancée en même temps ne la refait pas).
    const prise = await db.runTransaction(async (tx) => { const x = await tx.get(d.ref); if (x.data().status !== 'pending') return false; tx.update(d.ref, { status: 'encours' }); return true; });
    if (!prise) continue;
    try {
      const o = d.data();
      const ligne = await appliquer(o.kind === 'commande' ? { ...o, ref: d.id } : o, ctx);
      await d.ref.update({ status: 'ok', ligne, faitLe: Timestamp.now() }); faites++;
    } catch (e) { await d.ref.update({ status: 'erreur', error: String(e.message || e).slice(0, 300), faitLe: Timestamp.now() }); }
  }

  // 2 bis. Grille : « Prix à payer » recalculé sur chaque ligne (aussi celles remplies à la main dans le fichier).
  // La case est comparée en nombre : le fichier peut afficher « 15 € » pour 15,00 €. La réécrire à chaque passage relancerait la synchro sans fin.
  let prixEcrits = 0;
  if (grille) {
    rows = await lireTout(ctx.onglet); ent = (rows[hdr] || []).map(t);
    const ag = articlesGrille(ent), cp = colonnesVet(ent).prix, maj = [];
    if (cp >= 0) rows.forEach((r, i) => { if (i <= hdr) return; const n = totalLigne(r, ag), a = t((r || [])[cp]); if (n ? nombre(a) !== Math.round(n * 100) / 100 : a) maj.push({ range: `'${ctx.onglet}'!${colonne(cp)}${i + 1}`, values: [[n ? euros(n) : '']] }); });
    prixEcrits = maj.length;
    if (maj.length) await api('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data: maj } });
  }

  // 3. Copies pour l'appli.
  rows = await lireTout(ctx.onglet); hdr = ligneEntete(rows); ent = (rows[hdr] || []).map(t);
  const c = colonnesVet(ent), opt = await listes(ctx.onglet, hdr);
  const lignes = []; rows.forEach((r, i) => { if (i > hdr && !vide(r)) lignes.push([i + 1, ...r.map(t)]); });
  const distincts = (i) => (i < 0 ? [] : [...new Set(lignes.map((l) => t(l[i + 1])).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')));
  const catalogue = {
    articles: (c.article >= 0 && opt[c.article]) || distincts(c.article),
    tailles: (c.taille >= 0 && opt[c.taille]) || TAILLES,
    statuts: (c.statut >= 0 && opt[c.statut]) || STATUTS,
    listeArticles: !!(c.article >= 0 && opt[c.article]),
    prix: ctx.prix
  };
  const arts = articlesGrille(ent);
  if (arts.length >= 2) {
    const ct = colTaille(ent);
    catalogue.mode = 'grille';
    catalogue.articles = arts.map((a) => a.titre);
    catalogue.noms = Object.fromEntries(arts.map((a) => [a.titre, a.nom]));
    catalogue.prix = Object.fromEntries(arts.map((a) => [a.titre, a.prix]));
    catalogue.listeArticles = true;
    // Tailles : liste déroulante de « Taille 2026 », sinon celle d'un vêtement si elle propose des tailles.
    const tailleOpt = (ct >= 0 && opt[ct]) || arts.map((a) => opt[a.i]).find((o) => o && o.length && !o.every((v) => /^\d+$/.test(v)));
    if (tailleOpt) catalogue.tailles = tailleOpt;
  }
  // Les vêtements de la grille des prix complètent la liste.
  if (avecPrix && !catalogue.listeArticles && catalogue.mode !== 'grille') catalogue.articles = [...new Set([...Object.keys(ctx.prix), ...catalogue.articles])];
  const data = { entetes: JSON.stringify(ent), lignes: JSON.stringify(lignes), options: JSON.stringify(opt), cols: c, catalogue, onglet: ctx.onglet, titre: t(meta.properties && meta.properties.title) };
  const empreinte = createHash('sha1').update(JSON.stringify(data)).digest('hex');
  const ref = db.collection('vetements').doc('fichier'), avant = await ref.get();
  const change = !avant.exists || avant.data().empreinte !== empreinte || !!avant.data().error;
  if (change) {
    await ref.set({ ...data, empreinte, at: new Date().toISOString(), majLe: Timestamp.now(), error: null });
    await db.collection('vetements').doc('catalogue').set({ ...catalogue, pret: true, at: new Date().toISOString() });
    // Statut de chaque commande de l'appli recopié dans la demande du membre (« Mes commandes »), retrouvée par la Réf appli.
    if (c.ref >= 0 || arts.length >= 2) {
      const parRef = new Map(lignes.map((l) => [t(l[c.ref + 1]), l]).filter(([k]) => k));
      const parRow = new Map(lignes.map((l) => [l[0], l]));
      const mes = (await db.collection('vetementsOps').where('kind', '==', 'commande').where('status', '==', 'ok').get()).docs;
      for (const d of mes) {
        if (d.data().annulee) continue;
        // Grille : si la case du vêtement a été vidée dans le fichier (ou par la trésorerie), la commande est « retirée ».
        const ag = arts.length >= 2 ? arts.find((y) => y.titre === t(d.data().article) || normNom(y.nom) === normNom(d.data().article)) : null;
        let l = arts.length >= 2 ? parRow.get(d.data().ligne) : parRef.get(d.id);
        if (l && ag && !t(l[ag.i + 1])) l = null;
        const suivi = l ? (c.statut >= 0 ? t(l[c.statut + 1]) || '—' : '—') : 'retirée';
        if (d.data().suivi !== suivi) await d.ref.update({ suivi });
      }
    }
  } else await ref.update({ at: new Date().toISOString() });
  return { relie: true, lignes: lignes.length, faites, erreurs: ops.length - faites, change, colonnesAjoutees: aAjouter.length, prixEcrits, grille: arts.length >= 2, articles: arts.length, payeCol: c.paye >= 0 };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  synchroniserVetements()
    .then((s) => { console.log('Vêtements', JSON.stringify(s)); process.exit(0); })
    .catch(async (e) => {
      console.error('Vêtements : échec');
      try { await db.collection('vetements').doc('fichier').set({ error: String(e.message || e).slice(0, 300), at: new Date().toISOString() }, { merge: true }); } catch {}
      process.exit(1);
    });
}
