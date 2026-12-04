// Fausse connexion : la démo s'ouvre directement avec un compte « Entraîneur » inventé.
export class GoogleAuthProvider { static credential() { return {}; } }
export const getAuth = () => ({});
export const connectAuthEmulator = () => {};
const user = { uid: 'coach-demo', email: 'coach@demo.invalid', displayName: 'Coach Démo', photoURL: '' };
export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(user), 0); return () => {}; };
export const signInWithPopup = async () => ({ user });
export const signInWithCredential = async () => ({ user });
export const signOut = async () => { (await import('./fs.js')).reinitialiserDemo(); };
