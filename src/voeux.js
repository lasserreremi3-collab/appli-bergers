// « Bonne année » (demande de Rémi, 27 déc.) : du 1er au 11 janvier, une carte de vœux du conseil d'administration
// s'ouvre sur l'accueil (une fois par ouverture de l'appli) ; quand on la ferme, feu d'artifice de 3 secondes.
// Même principe que dans Folk'ondres, avec le logo et la photo du site des Bergers.
const PHOTO = '/voeux-bergers.jpg';
const COULEURS = ['#ffd84d', '#ff5d73', '#5cc8ff', '#7dff9a', '#d68bff', '#ff9d4d', '#ffffff'];
const LANCEMENT = 1450; // dernière fusée ; les étincelles finissent de s'éteindre avant 3 s
const DUREE = 3000;

// L'année fêtée. En décembre (aperçu ?theme=nouvelan) : l'année qui arrive.
export const anneeVoeux = (d = new Date()) => d.getFullYear() + (d.getMonth() >= 6 ? 1 : 0);
export const periodeVoeux = (d = new Date()) => d.getMonth() === 0 && d.getDate() <= 11;

const animationsReduites = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function lancerFusees(cv) {
  const g = cv.getContext('2d'), R = Math.random, debut = performance.now();
  let fusees = [], etincelles = [], avant = debut, prochaine = debut, W = 0, H = 0, image = 0;
  const cadre = () => {
    const d = Math.min(2, window.devicePixelRatio || 1), w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    W = w; H = h; g.setTransform(d, 0, 0, d, 0, 0);
  };
  const couleur = () => COULEURS[Math.floor(R() * COULEURS.length)];
  const eclater = (f) => {
    const rayon = Math.min(W * 1.35, H * 0.8) * (0.42 + R() * 0.28), genre = R(), anneau = genre < 0.2, saule = genre > 0.8, n = anneau ? 44 : 78, c2 = couleur();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + R() * 0.08, v = anneau || i % 3 === 0 ? 1 : Math.sqrt(R());
      etincelles.push({ x: f.cx, y: f.cy, vx: Math.cos(a) * v * rayon, vy: Math.sin(a) * v * rayon, t: 0, d: 0.7 + R() * 0.25, c: saule ? '#ffcf5c' : i % 2 ? f.c : c2, g: saule ? 95 : 60, l: saule ? 0.13 : 0.07 });
    }
  };
  const pas = (t) => {
    const dt = Math.min(0.05, Math.max(0, (t - avant) / 1000)); avant = t; cadre();
    if (t >= prochaine && t - debut < LANCEMENT) {
      const cx = W * (0.12 + R() * 0.76);
      fusees.push({ x0: cx + (R() - 0.5) * 60, cx, cy: H * (0.1 + R() * 0.32), t: 0, d: 0.45 + R() * 0.15, c: couleur() });
      prochaine = t + 80 + R() * 110;
    }
    g.clearRect(0, 0, W, H); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
    fusees = fusees.filter((f) => {
      f.t += dt;
      const k = Math.min(1, f.t / f.d), e = 1 - (1 - k) * (1 - k), x = f.x0 + (f.cx - f.x0) * e, y = H + (f.cy - H) * e;
      g.globalAlpha = 0.9 * (1 - k * 0.6); g.strokeStyle = '#ffe9b0'; g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 26 * (1 - k) + 5); g.stroke();
      if (k < 1) return true;
      eclater(f); return false;
    });
    etincelles = etincelles.filter((p) => {
      p.t += dt;
      const k = p.t / p.d; if (k >= 1) return false;
      const frein = Math.exp(-2.6 * dt);
      p.vx *= frein; p.vy = p.vy * frein + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      g.globalAlpha = (k < 0.55 ? 1 : (1 - k) / 0.45) * (k > 0.6 && R() < 0.3 ? 0.4 : 1);
      g.strokeStyle = p.c; g.lineWidth = 2.6 * (1 - k * 0.5);
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * p.l - 0.1, p.y - p.vy * p.l); g.stroke();
      return true;
    });
    image = requestAnimationFrame(pas);
  };
  image = requestAnimationFrame(pas);
  return () => cancelAnimationFrame(image);
}

export function feuDArtifice() {
  if (animationsReduites()) return;
  const cv = document.createElement('canvas');
  cv.className = 'voeux-feux'; cv.setAttribute('aria-hidden', 'true');
  document.body.appendChild(cv);
  const arreter = lancerFusees(cv);
  setTimeout(() => cv.classList.add('fin'), DUREE - 350);
  setTimeout(() => { arreter(); cv.remove(); }, DUREE);
}

// Ciel de la carte : étoiles et bouquets dessinés, toujours les mêmes.
const bouquet = (x, y, r, c) => `<g transform="translate(${x} ${y})" stroke="${c}" stroke-width="3" stroke-linecap="round">${Array.from({ length: 20 }, (_, i) => {
  const a = (i * Math.PI) / 10, l = i % 2 ? r : r * 0.72;
  return `<path d="M${(Math.cos(a) * r * 0.32).toFixed(1)} ${(Math.sin(a) * r * 0.32).toFixed(1)}L${(Math.cos(a) * l).toFixed(1)} ${(Math.sin(a) * l).toFixed(1)}"/>`;
}).join('')}</g>`;
const etoiles = Array.from({ length: 46 }, (_, i) => `<circle cx="${(i * 197) % 900}" cy="${(i * 83) % 430}" r="${1 + (i % 3) * 0.6}"/>`).join('');
const ciel = (an) => `<svg class="voeux-ciel" viewBox="0 0 900 460" aria-hidden="true">
  <defs><linearGradient id="voeux-or" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".45" stop-color="#f3cd6b"/><stop offset=".6" stop-color="#dfab48"/><stop offset="1" stop-color="#f9e2a0"/></linearGradient></defs>
  <g fill="#fff" opacity=".75">${etoiles}</g>
  ${bouquet(105, 330, 78, '#7fd0ff')}${bouquet(790, 345, 86, '#ff9ec4')}${bouquet(80, 80, 52, '#ffe07a')}${bouquet(600, 62, 44, '#a8e6ff')}
  <g class="voeux-titre" text-anchor="middle" fill="url(#voeux-or)"><text x="450" y="232" font-size="164">Bonne année</text><text x="450" y="392" font-size="168">${an}</text></g></svg>`;

export function creerVoeux({ actif }) {
  let vue = 0, carte = null;
  const cle = (an) => 'bergers-voeux-' + an;
  const dejaVue = (an) => { if (vue === an) return true; try { return sessionStorage.getItem(cle(an)) === '1'; } catch { return false; } };
  const noter = (an) => { vue = an; try { sessionStorage.setItem(cle(an), '1'); } catch { /* navigation privée : la mémoire suffit */ } };

  async function montrer() {
    const an = anneeVoeux();
    if (!actif() || carte || dejaVue(an) || document.querySelector('.fenetre-fond')) return;
    const retour = document.activeElement;
    const fond = carte = document.createElement('div');
    fond.className = 'voeux-fond';
    fond.innerHTML = `<div class="voeux" role="dialog" aria-modal="true" aria-label="Bonne année ${an}">
      <div class="voeux-carte">
        <img class="voeux-photo" src="${PHOTO}" alt="Les Bergers du Seignanx sur leurs échasses, au bord de l’océan">
        ${ciel(an)}
        <button type="button" class="voeux-x" aria-label="Fermer">✕</button>
        <div class="voeux-mot"><div><p>Que ${an} vous apporte la santé, la joie et de belles danses ensemble !</p><p class="voeux-signe">Le conseil d’administration des&nbsp;Bergers du Seignanx</p></div><img src="/logo.png" alt="Logo des Bergers du Seignanx"></div>
      </div>
      <button type="button" class="voeux-ok">Merci, bonne année&nbsp;! 🎆</button></div>`;
    // On attend la photo et l'écriture pour que la carte s'affiche d'un coup. Sans réseau, elle s'ouvre quand même au bout de 4 s.
    const photo = fond.querySelector('.voeux-photo');
    await Promise.race([
      Promise.all([photo.decode().catch(() => photo.remove()), document.fonts ? document.fonts.load('40px "Great Vibes Voeux"', 'Bonne année').catch(() => {}) : null]),
      new Promise((ok) => setTimeout(ok, 4000))
    ]);
    const route = (location.hash || '#accueil').slice(1).split('/')[0];
    if (!actif() || route !== 'accueil' || document.querySelector('.fenetre-fond')) { carte = null; return; } // la personne est déjà ailleurs : au prochain accueil
    const boutons = [...fond.querySelectorAll('button')];
    const touche = (ev) => {
      if (ev.key === 'Escape') fermer();
      else if (ev.key === 'Tab') { ev.preventDefault(); boutons[document.activeElement === boutons[1] ? 0 : 1].focus(); }
    };
    function fermer() {
      if (carte !== fond) return;
      carte = null; noter(an);
      fond.remove(); document.removeEventListener('keydown', touche);
      document.body.classList.remove('fenetre-ouverte');
      if (retour && retour.isConnected && retour.focus) retour.focus({ preventScroll: true });
      feuDArtifice();
    }
    boutons.forEach((b) => b.addEventListener('click', fermer));
    fond.addEventListener('click', (ev) => { if (ev.target === fond || ev.target.classList.contains('voeux')) fermer(); });
    document.addEventListener('keydown', touche);
    document.body.appendChild(fond);
    document.body.classList.add('fenetre-ouverte');
    boutons[1].focus({ preventScroll: true });
  }
  return { montrer, ouverte: () => !!carte };
}
