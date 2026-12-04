// Diagnostic : affiche seulement la structure du fichier de trésorerie (onglets, en-têtes, nombre de lignes).
// Aucun montant ni libellé d'opération n'est affiché : les journaux du dépôt sont publics.
import { GoogleAuth } from 'google-auth-library';
const ID = process.env.TRESO_FILE_ID || '1IDrlVsQVzYpqLU8x1J_eYqXhvDQcV4vb';
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/spreadsheets.readonly'] });
const tok = (await (await auth.getClient()).getAccessToken()).token;
const get = async (u) => { const r = await fetch(u, { headers: { Authorization: 'Bearer ' + tok } }); const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, j }; };
const m = await get(`https://www.googleapis.com/drive/v3/files/${ID}?fields=name,mimeType,parents,capabilities(canEdit)&supportsAllDrives=true`);
console.log('Drive :', m.status, m.ok ? JSON.stringify({ name: m.j.name, mimeType: m.j.mimeType, canEdit: m.j.capabilities?.canEdit }) : m.j.error?.message);
const s = await get(`https://sheets.googleapis.com/v4/spreadsheets/${ID}?fields=sheets(properties(title,sheetId,gridProperties))`);
console.log('Sheets :', s.status, s.ok ? '' : s.j.error?.message);
if (s.ok) for (const sh of s.j.sheets) {
  const p = sh.properties; console.log(`\nOnglet « ${p.title} » gid=${p.sheetId} ${p.gridProperties.rowCount}x${p.gridProperties.columnCount}`);
  const v = await get(`https://sheets.googleapis.com/v4/spreadsheets/${ID}/values/${encodeURIComponent("'" + p.title + "'!A1:P400")}`);
  const rows = v.j.values || [];
  console.log('  lignes remplies :', rows.length);
  // Les lignes d'en-tête : seulement celles sans aucun chiffre (pas de montant).
  rows.slice(0, 6).forEach((r, i) => { if (!r.some((c) => /\d/.test(c))) console.log(`  L${i + 1}:`, JSON.stringify(r)); else console.log(`  L${i + 1}: (${r.length} cellules, contient des chiffres)`); });
}
