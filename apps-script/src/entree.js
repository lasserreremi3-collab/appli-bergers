// Réunit les synchros de scripts/ pour Google Apps Script : une fonction par tâche.
// change(résultat) dit si l'appli a quelque chose de nouveau à montrer.
import { getFirestore, Timestamp, entetesGoogle, process } from './plateforme.js';
import { synchroniser } from '../../scripts/sync-agenda.mjs';
import { synchroniserAgendas } from '../../scripts/sync-agendas.mjs';
import { main as notifier } from '../../scripts/notifier.mjs';
import { synchroniserDrive } from '../../scripts/sync-drive.mjs';
import { synchroniserTresorerie } from '../../scripts/sync-tresorerie.mjs';
import { synchroniserAdherents, idDuLien } from '../../scripts/sync-adherents.mjs';
import { synchroniserInventaire, INVENTAIRES } from '../../scripts/sync-echasses.mjs';
import { synchroniserVetements } from '../../scripts/sync-vetements.mjs';
import { main as archives } from '../../scripts/import-archives.mjs';

export { getFirestore, Timestamp, entetesGoogle, process, idDuLien };
export const TACHES = {
  'sync-agenda': { faire: () => synchroniser(), change: (r) => !!(r.importes || r.envoyes || r.versAppli || r.versGoogle || r.supprAppli || r.supprGoogle) },
  'sync-agendas': { faire: () => synchroniserAgendas(), change: (r) => !!(r.ecrits || r.ops || r.retires) },
  notifier: { faire: () => notifier() },
  'sync-tresorerie': { faire: () => synchroniserTresorerie() },
  'sync-adherents': { faire: () => synchroniserAdherents() },
  'sync-echasses': { faire: () => Object.values(INVENTAIRES).map((c) => synchroniserInventaire(c)) },
  'sync-vetements': { faire: () => synchroniserVetements() },
  'import-archives': { faire: () => archives() },
  'sync-drive': { faire: () => synchroniserDrive() }
};
