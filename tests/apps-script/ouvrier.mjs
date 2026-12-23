import { parentPort, workerData } from 'node:worker_threads';
import { chargerCode } from './google.mjs';
const { ctx } = chargerCode({ env: workerData.env });
parentPort.on('message', ({ n, nom, args }) => {
  try {
    ctx.__args = args.map((a) => (a && a.coll ? { cfg: a.cle } : a));
    const f = nom === 'main' ? { notifier: 'TACHES.notifier.faire()', 'import-archives': 'TACHES["import-archives"].faire()' }[workerData.module]
      : nom === 'synchroniserInventaire' ? 'synchroniserInventaire(INVENTAIRES[__args[0].cfg])'
        : nom === 'synchroniserEchasses' ? 'synchroniserInventaire(INVENTAIRES.echasses)' : nom === 'synchroniserCostumes' ? 'synchroniserInventaire(INVENTAIRES.costumes)' : `${nom}(...__args)`;
    const r = ctx.Bergers.executer(f);
    parentPort.postMessage({ n, r: r === undefined ? undefined : JSON.parse(JSON.stringify(r)) });
  } catch (e) { parentPort.postMessage({ n, e: String((e && e.message) || e) }); }
});
