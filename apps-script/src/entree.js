// Réunit les synchros de scripts/ pour Google Apps Script : une fonction par tâche.
// change(résultat) dit si l'appli a quelque chose de nouveau à montrer.
import { getFirestore, Timestamp, entetesGoogle, process, adresses } from './plateforme.js';
import { synchroniser } from '../../scripts/sync-agenda.mjs';
import { synchroniserAgendas } from '../../scripts/sync-agendas.mjs';
import { main as notifier } from '../../scripts/notifier.mjs';
import { synchroniserDrive, synchroniserDriveChangements } from '../../scripts/sync-drive.mjs';
import { synchroniserTresorerie } from '../../scripts/sync-tresorerie.mjs';
import { synchroniserAdherents, idDuLien } from '../../scripts/sync-adherents.mjs';
import { synchroniserInventaire, INVENTAIRES } from '../../scripts/sync-echasses.mjs';
import { synchroniserVetements } from '../../scripts/sync-vetements.mjs';
import { main as archives } from '../../scripts/import-archives.mjs';

export { getFirestore, Timestamp, entetesGoogle, process, adresses, idDuLien };
export const TACHES = {
  'sync-agenda': { faire: () => synchroniser(), change: (r) => !!(r.importes || r.envoyes || r.versAppli || r.versGoogle || r.supprAppli || r.supprGoogle) },
  'sync-agendas': { faire: () => synchroniserAgendas(), change: (r) => !!(r.ecrits || r.ops || r.retires) },
  notifier: { faire: () => notifier() },
  'sync-tresorerie': { faire: () => synchroniserTresorerie() },
  'sync-adherents': { faire: () => synchroniserAdherents() },
  'sync-echasses': { faire: () => Object.values(INVENTAIRES).map((c) => synchroniserInventaire(c)) },
  'sync-vetements': { faire: () => synchroniserVetements() },
  'import-archives': { faire: () => archives() },
  // changements : ce que Google Drive a signalé, ou rien pour tout relire.
  'sync-drive': { faire: (changements) => (changements && synchroniserDriveChangements(changements)) || synchroniserDrive() }
};
