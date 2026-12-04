// Diagnostic : affiche seulement la structure du fichier de trésorerie (onglets, en-têtes, listes, nombre de lignes).
// Aucun montant ni libellé d'opération n'est affiché : les journaux du dépôt sont publics.
import { GoogleAuth } from 'google-auth-library';
import ExcelJS from 'exceljs';
const ID = process.env.TRESO_FILE_ID || '1IDrlVsQVzYpqLU8x1J_eYqXhvDQcV4vb';
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
const tok = (await (await auth.getClient()).getAccessToken()).token;
const r = await fetch(`https://www.googleapis.com/drive/v3/files/${ID}?alt=media&supportsAllDrives=true`, { headers: { Authorization: 'Bearer ' + tok } });
console.log('Téléchargement :', r.status);
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(Buffer.from(await r.arrayBuffer()));
const txt = (c) => { const v = c.value; if (v == null) return ''; if (typeof v === 'object') { if (v.formula || v.sharedFormula) return '=' + (v.formula || '(partagée)'); if (v.richText) return v.richText.map((x) => x.text).join(''); if (v instanceof Date) return '(date)'; return JSON.stringify(v).slice(0, 60); } return String(v); };
const sur = (s) => !/\d/.test(s) || s.startsWith('=');
for (const ws of wb.worksheets) {
  console.log(`\nOnglet « ${ws.name} » ${ws.rowCount} lignes x ${ws.columnCount} col, état=${ws.state}`);
  for (let i = 1; i <= Math.min(8, ws.rowCount); i++) {
    const cells = []; ws.getRow(i).eachCell({ includeEmpty: true }, (c) => cells.push(txt(c)));
    console.log(`  L${i}:`, JSON.stringify(cells.map((s) => (sur(s) ? s : '#'))));
  }
  // formules de la dernière ligne remplie (structure seulement)
  let last = ws.rowCount; const row = ws.getRow(last); const f = []; row.eachCell((c) => { if (c.value && c.value.formula) f.push(c.address + ' ' + c.value.formula); });
  console.log('  formules dernière ligne :', f.join(' | ').slice(0, 400));
  const dv = ws.dataValidations?.model || {}; const keys = Object.keys(dv);
  console.log('  validations :', keys.length, keys.slice(0, 12).map((k) => k + '→' + (dv[k].formulae || []).join(',').slice(0, 80)).join(' ; '));
}
