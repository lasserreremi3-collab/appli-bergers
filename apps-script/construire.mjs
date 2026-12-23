// Fabrique apps-script/Code.gs, le fichier à coller dans Google Apps Script, à partir des synchros de scripts/.
// npm run build:synchro. Une seule version du traitement : GitHub (secours) et Google exécutent le même code.
import { build } from 'esbuild';
import { parseAst } from 'rollup/parseAst';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ici = (p) => fileURLToPath(new URL(p, import.meta.url));
const plateforme = ici('src/plateforme.js');

// Retire async / await et remplace x.catch(h) par attraper(() => x, h). Les positions viennent de l'analyse du code, pas de texte cherché.
export function synchrone(code) {
  const ast = parseAst(code), coupes = [];
  const remplacer = (debut, fin, par) => coupes.push([debut, fin, par]);
  (function visiter(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(visiter); return; }
    if (n.type === 'AwaitExpression') { remplacer(n.start, n.argument.start, code.slice(n.start + 5, n.argument.start)); }
    if (n.type === 'ForOfStatement' && n.await) throw new Error('for await non prévu');
    if (n.async) {
      const i = code.indexOf('async', n.start);
      if (i < 0 || i > n.end || code.slice(n.start, i).trim()) throw new Error('fonction async non reconnue');
      remplacer(i, i + 5, '');
    }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed) {
      const p = n.callee.property.name, o = n.callee.object;
      if (p === 'then') throw new Error('.then non prévu : utiliser await');
      if (p === 'catch') { remplacer(n.start, n.start, 'attraper(() => '); remplacer(o.end, n.arguments[0].start, ', '); }
    }
    for (const k of Object.keys(n)) if (k !== 'start' && k !== 'end') visiter(n[k]);
  })(ast.body);
  // De la fin vers le début ; à position égale, une insertion passe avant une coupe.
  coupes.map((c, i) => [...c, i]).sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[3] - a[3]).forEach(([d, f, par]) => { code = code.slice(0, d) + par + code.slice(f); });
  parseAst(code);
  return code;
}

export async function construire() {
  const { outputFiles } = await build({
    entryPoints: [ici('src/entree.js')], bundle: true, write: false, format: 'esm', target: 'es2020', charset: 'utf8', legalComments: 'none',
    define: { 'import.meta.url': '""', Promise: 'Promesse' }, inject: [plateforme],
    plugins: [
      { name: 'plateforme', setup(b) { b.onResolve({ filter: /^(firebase-admin\/(app|firestore)|google-auth-library|node:crypto)$/ }, () => ({ path: plateforme })); } },
      // Le bas de chaque script (lancement en ligne de commande) ne sert pas ici.
      { name: 'sans-lancement', setup(b) { b.onLoad({ filter: /[\\/]scripts[\\/][\w-]+\.mjs$/ }, ({ path }) => { const s = readFileSync(path, 'utf8'), i = s.search(/^if \((import\.meta\.url === |process\.argv\[1\] && )/m); return { contents: i < 0 ? s : s.slice(0, i), loader: 'js' }; }); } }
    ]
  });
  let code = outputFiles[0].text;
  const m = code.match(/export \{([\s\S]*?)\};?\s*$/);
  const sorties = m[1].split(',').map((x) => x.trim()).filter(Boolean).map((x) => { const [a, b] = x.split(' as '); return b ? `${b}: ${a}` : a; });
  code = synchrone(code.slice(0, m.index));
  return `// Synchro presque instantanée des Bergers du Seignanx. FICHIER FABRIQUÉ par apps-script/construire.mjs : ne pas le modifier ici.
// Installation et arrêt : apps-script/LISEZMOI.md.

${readFileSync(ici('src/declencheurs.gs'), 'utf8')}
// ================= PDF et tableaux rangés dans le Drive =================
${readFileSync(ici('src/contrats.gs'), 'utf8')}
// ================= Synchros (scripts/ du dépôt) =================
var Bergers = (function () {
function attraper(f, h) { try { return f(); } catch (e) { return h(e); } } // p.catch(h) des scripts d'origine
${code}
return { ${sorties.join(', ')} };
})();
`;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(ici('Code.gs'), await construire());
  console.log('apps-script/Code.gs fabriqué');
}
