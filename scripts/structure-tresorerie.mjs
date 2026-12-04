// Diagnostic : affiche seulement la structure du fichier de trésorerie (onglets, en-têtes, listes, intitulés du budget).
// Aucun montant ni libellé d'opération n'est affiché : les journaux du dépôt sont publics.
import { GoogleAuth } from 'google-auth-library';
const ID = process.env.TRESO_SHEET_ID || '170bCBLbvTwqTGwxJo5B262G9wlWGMpCGWpBpT8CAPVs';
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
const tok = (await (await auth.getClient()).getAccessToken()).token;
const get = async (u) => { const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + ID + u, { headers: { Authorization: 'Bearer ' + tok } }); const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, j }; };
const s = await get('?fields=properties(locale,timeZone),sheets(properties(title,sheetId,gridProperties))');
console.log('Sheets :', s.status, s.ok ? JSON.stringify(s.j.properties) : s.j.error?.message);
if (!s.ok) process.exit(0);
const masque = (c) => (/\d/.test(String(c)) ? '#' : c);
for (const sh of s.j.sheets) {
  const p = sh.properties; const v = await get(`/values/${encodeURIComponent("'" + p.title + "'!A1:P80")}`);
  const rows = v.j.values || [];
  console.log(`\nOnglet « ${p.title} » gid=${p.sheetId} grille ${p.gridProperties.rowCount}x${p.gridProperties.columnCount}`);
  if (p.title === 'Détail') { console.log('  L1:', JSON.stringify(rows[0])); continue; }
  rows.forEach((r, i) => { if (r.some((c) => c !== '')) console.log(`  L${i + 1}:`, JSON.stringify(r.map(masque))); });
}
const dv = await get(`/?ranges=${encodeURIComponent("'Détail'!A2:K2")}&fields=sheets.data.rowData.values.dataValidation`);
(dv.j.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values || []).forEach((c, i) => { if (c.dataValidation) console.log('Liste col', 'ABCDEFGHIJK'[i], JSON.stringify(c.dataValidation.condition).slice(0, 300)); });
