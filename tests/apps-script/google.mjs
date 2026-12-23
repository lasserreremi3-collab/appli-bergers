// Faux services Google Apps Script, synchrones comme les vrais, pour exécuter apps-script/Code.gs dans Node.
// À utiliser dans un worker : les faux serveurs du test tournent dans le fil principal.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export function chargerCode({ env = {}, reseau } = {}) {
  const EMU = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  const monde = { props: {}, declencheurs: [], sommeil: 0, refuses: new Set(), pdf: 0 };
  const reponse = (code, texte) => ({ getResponseCode: () => code, getContentText: () => texte });
  const UrlFetchApp = { fetch(url, o = {}) {
    if (url.length > 2048) throw new Error('adresse trop longue pour Apps Script : ' + url.length);
    const special = reseau && reseau(url, o);
    if (special) return reponse(special[0], JSON.stringify(special[1]));
    let u = url;
    const args = ['-s', '--noproxy', '*', '-g', '-X', (o.method || 'get').toUpperCase(), '-w', '\n%{http_code}'];
    if (url.startsWith('https://firestore.googleapis.com')) { u = url.replace('https://firestore.googleapis.com', 'http://' + EMU); args.push('-H', 'Authorization: Bearer owner'); }
    else if (!url.startsWith('http://127.0.0.1')) throw new Error('adresse inattendue : ' + url);
    if (o.payload !== undefined) args.push('-H', 'Content-Type: ' + (o.contentType || 'application/json'), '--data-binary', '@-');
    const s = execFileSync('curl', [...args, u], { input: o.payload || '', encoding: 'utf8', maxBuffer: 1e8 }), i = s.lastIndexOf('\n');
    return reponse(Number(s.slice(i + 1)), s.slice(0, i));
  } };
  UrlFetchApp.fetchAll = (l) => l.map((o) => UrlFetchApp.fetch(o.url, o));
  const creer = (f, source) => ({ create() { if (monde.refuses.has(source)) throw new Error('accès refusé'); const t = { uid: 'u' + randomUUID(), f, source, getUniqueId() { return this.uid; }, getHandlerFunction: () => f }; monde.declencheurs.push(t); return t; } });
  const P = {
    getProperty: (k) => monde.props[k] ?? null, getProperties: () => ({ ...monde.props }),
    setProperty(k, v) { if (typeof v !== 'string') throw new Error('propriété non texte'); if (v.length > 9000) throw new Error('propriété trop longue'); monde.props[k] = v; },
    deleteProperty(k) { delete monde.props[k]; }, deleteAllProperties() { monde.props = {}; }
  };
  const ctx = vm.createContext({
    console: { log() {}, error: (...a) => (monde.erreurs = monde.erreurs || []).push(a.join(' ')) },
    UrlFetchApp, PropertiesService: { getScriptProperties: () => P },
    LockService: { getScriptLock: () => ({ tryLock: () => !monde.occupe, releaseLock() {} }) },
    Utilities: {
      DigestAlgorithm: { SHA_1: 1 }, Charset: { UTF_8: 1 }, getUuid: randomUUID, sleep: (ms) => { monde.sommeil += ms; },
      computeDigest: (_a, s) => [...createHash('sha1').update(s).digest()].map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d) => d.toISOString().slice(0, 10)
    },
    ContentService: { createTextOutput: (t) => t },
    DriveApp: { getFolderById: () => ({}) },
    ScriptApp: {
      getOAuthToken: () => 'x', getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/ID/exec' }),
      getProjectTriggers: () => [...monde.declencheurs], deleteTrigger: (t) => { monde.declencheurs = monde.declencheurs.filter((x) => x !== t); },
      newTrigger: (f) => ({ timeBased: () => ({ everyMinutes: () => creer(f, 'horloge') }), forUserCalendar: (id) => ({ onEventUpdated: () => creer(f, id) }), forSpreadsheet: (id) => ({ onChange: () => creer(f, id) }) })
    }
  });
  let code = readFileSync(new URL('../../apps-script/Code.gs', import.meta.url), 'utf8');
  const changer = (de, vers) => { if (!code.includes(de)) throw new Error('repère absent : ' + de); code = code.replaceAll(de, vers); };
  changer('env: { TZ: "Europe/Paris", AGENDAS_CONNUS: "1" }', 'env: ' + JSON.stringify(env));
  changer('\nreturn { ', '\nreturn { executer: (s) => eval(s), ');
  vm.runInContext(code + '\nglobalThis.Bergers = Bergers;', ctx);
  return { ctx, monde };
}
