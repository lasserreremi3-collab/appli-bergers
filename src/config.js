// Configuration du projet Firebase « bergers-du-seignanx » (compte lesbergersduseignanx@gmail.com).
// Ces valeurs ne sont pas secrètes : elles identifient le projet, la sécurité est assurée par firestore.rules.
export const firebaseConfig = {
  apiKey: 'AIzaSyBwBiPfMEE3hiseJ2E8FlVxQEZy-evbERU',
  authDomain: 'bergers-du-seignanx.firebaseapp.com',
  projectId: 'bergers-du-seignanx',
  storageBucket: 'bergers-du-seignanx.firebasestorage.app',
  messagingSenderId: '731578789281',
  appId: '1:731578789281:web:17dbc85926142b7a58efe0'
};

// La Gmail des Bergers : ce compte est administrateur et peut tout gérer.
// La même adresse est inscrite dans firestore.rules (fonction ownerEmail).
export const OWNER_EMAIL = 'lesbergersduseignanx@gmail.com';
