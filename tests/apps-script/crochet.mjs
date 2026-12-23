// node --import ./tests/apps-script/crochet.mjs --test tests/sync-*.test.mjs
// Les tests des synchros s'exécutent alors sur apps-script/Code.gs (la version Google) au lieu de scripts/*.mjs.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
const pont = new URL('./pont.mjs', import.meta.url).href;
registerHooks({ resolve(s, c, suite) {
  const m = s.match(/^\.\.\/scripts\/([\w-]+)\.mjs$/);
  return m && c.parentURL && /\/tests\/[\w-]+\.test\.mjs$/.test(c.parentURL) ? { url: `${pont}?${m[1]}`, shortCircuit: true, format: 'module' } : suite(s, c);
}, load(u, c, suite) {
  if (!u.startsWith(pont + '?')) return suite(u, c);
  const nom = u.split('?')[1];
  return { format: 'module', shortCircuit: true, source: `
import { Worker } from 'node:worker_threads';
import * as vrai from ${JSON.stringify(new URL(`../../scripts/${nom}.mjs`, import.meta.url).href)};
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /_API_BASE$|_FAKE_TOKEN$|_ID$|FIREBASE_PROJECT|ATTENTE/.test(k)));
const w = new Worker(new URL(${JSON.stringify(new URL('./ouvrier.mjs', import.meta.url).href)}), { workerData: { env: { TZ: 'Europe/Paris', ...env }, module: ${JSON.stringify(nom)} }, execArgv: [] });
let n = 0; const attente = new Map();
w.on('message', (m) => { const [ok, ko] = attente.get(m.n); attente.delete(m.n); if (!attente.size) w.unref(); 'e' in m ? ko(new Error(m.e)) : ok(m.r); });
w.on('error', (e) => { attente.forEach(([, ko]) => ko(e)); });
w.unref();
const appeler = (nom) => (...args) => new Promise((ok, ko) => { attente.set(++n, [ok, ko]); w.ref(); w.postMessage({ n, nom, args }); });
// Les fonctions pures viennent du script d'origine.
const S = (k) => (/^(synchroniser|main$)/.test(k) ? appeler(k) : vrai[k]);
${sorties(nom)}
` };
} });
function sorties(nom) {
  const src = readFileSync(new URL(`../../scripts/${nom}.mjs`, import.meta.url), 'utf8');
  return [...src.matchAll(/^export (?:async )?(?:const|function|let) (\w+)/gm)].map((m) => `const _${m[1]} = S('${m[1]}'); export { _${m[1]} as ${m[1]} };`).join('\n');
}
