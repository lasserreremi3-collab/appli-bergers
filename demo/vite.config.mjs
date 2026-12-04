// Démo de la section entraîneur (demande de Rémi) : la vraie page, avec un faux Firestore en mémoire et des noms inventés.
// Construite avec l'appli (npm run build) dans dist/demo-entraineur, servie sur /demo-entraineur. Aucune vraie donnée.
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
const D = fileURLToPath(new URL('./', import.meta.url));
const R = fileURLToPath(new URL('../', import.meta.url));
export default defineConfig({
  root: R, base: '/demo-entraineur/', publicDir: false,
  build: { outDir: R + 'dist/demo-entraineur', emptyOutDir: true },
  resolve: { alias: [
    { find: /^firebase\/firestore$/, replacement: D + 'fs.js' },
    { find: /^firebase\/auth$/, replacement: D + 'auth.js' },
    { find: /^firebase\/(app|messaging)$/, replacement: D + 'autres.js' }
  ] },
  plugins: [{
    name: 'demo-entraineur',
    transformIndexHtml: (h) => h.replace(/<link rel="manifest"[^>]*>\n?/, '').replace('<title>Bergers du Seignanx</title>', '<title>Démo entraîneur · Bergers du Seignanx</title>'),
    transform(code, id) {
      if (!id.endsWith('/src/main.js')) return;
      let c = code.replace('setTimeout(demanderNotifs, 1200)', 'null')
        .replace(/'bergers-danses-connues'/g, "'bergers-demo-danses-connues'")
        .replace("import { firebaseConfig, OWNER_EMAIL } from './config.js';",
          "const firebaseConfig = {}; const OWNER_EMAIL = 'proprietaire@demo.invalid';\n" +
          "import { reinitialiserDemo } from '" + D + "fs.js';\nimport '" + D + "demo.css';\n" +
          "if (!location.hash) location.hash = '#entraineur';\n" +
          "setTimeout(() => { const b = document.createElement('div'); b.id = 'demo-bandeau'; b.innerHTML = '🎭 <b>Démo</b> · noms inventés <button type=\"button\">↺ Recommencer</button>'; b.querySelector('button').onclick = reinitialiserDemo; document.body.appendChild(b); }, 50);");
      return c;
    }
  }]
});
