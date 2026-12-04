// Diagnostic temporaire : lit un fichier du Drive (texte seulement) et le chiffre avec une clé publique.
// Rien de lisible n'apparaît dans les journaux publics du dépôt.
import { GoogleAuth } from 'google-auth-library';
import { writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const ID = '1qD2d9nGW16yw7VfXjd99sqI16XyZ6wAF', DOSSIER = '1IxdCNcof66eWDa3vIIsthyl_g_GljqMY';
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
const tok = (await (await auth.getClient()).getAccessToken()).token;
const H = { Authorization: 'Bearer ' + tok };
const meta = async (id) => { const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,mimeType,parents,capabilities(canEdit,canAddChildren)&supportsAllDrives=true`, { headers: H }); return { status: r.status, j: await r.json() }; };
const m = await meta(ID), f = await meta(DOSSIER);
console.log('modèle', m.status, m.j.mimeType || m.j.error?.message, 'dossier', f.status, f.j.mimeType || f.j.error?.message, JSON.stringify(f.j.capabilities || {}));
let sortie = JSON.stringify({ modele: m.j, dossier: f.j }) + '\n\n';
if (m.status === 200) {
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${ID}?alt=media&supportsAllDrives=true`, { headers: H });
  writeFileSync('/tmp/m.docx', Buffer.from(await r.arrayBuffer()));
  execSync('cd /tmp && rm -rf mx && mkdir mx && cd mx && unzip -q ../m.docx');
  sortie += execSync('cat /tmp/mx/word/document.xml').toString();
}
writeFileSync('/tmp/s.txt', sortie);
execSync('openssl rand -hex 32 > /tmp/k && openssl enc -aes-256-cbc -pbkdf2 -in /tmp/s.txt -out diag.enc -pass file:/tmp/k && openssl pkeyutl -encrypt -pubin -inkey .github/diag/pub.pem -in /tmp/k -out diag.key');
console.log('chiffré');
