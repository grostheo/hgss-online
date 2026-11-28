// Petit dresseur dessiné en code (sprite original, provisoire pour l'étape de test).
// u = taille d'un pixel DS à l'écran. (x, y) = position des pieds.
// facing : 0 = haut, 1 = bas, 2 = gauche, 3 = droite. step : 0 ou 1 (pas de marche).
(function (root) {
  'use strict';
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function drawTrainer(ctx, x, y, u, color, facing, step, moving) {
    const px = (cx, cy, w, h, fill) => {
      ctx.fillStyle = fill;
      ctx.fillRect(Math.round(x + cx * u), Math.round(y + cy * u), Math.ceil(w * u), Math.ceil(h * u));
    };
    const K = '#1b1b24', SKIN = '#f3c9a0', PANTS = '#3a3f5c', WHITE = '#f4f4f4';
    const main = color, dark = shade(color, 0.65);
    const bob = moving && step ? -1 : 0;

    // ombre
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath(); ctx.ellipse(x, y, 6 * u, 2 * u, 0, 0, Math.PI * 2); ctx.fill();

    // jambes
    const l = moving ? (step ? -1 : 1) : 0;
    if (facing === 2 || facing === 3) {
      px(-3 + l, -6, 3, 6, K); px(-2 + l, -6, 2, 5, PANTS);
      px(0 - l, -6, 3, 6, K); px(1 - l, -6, 2, 5, PANTS);
    } else {
      px(-4, -6 + (l > 0 ? -1 : 0), 4, 6, K); px(-3, -6 + (l > 0 ? -1 : 0), 2, 5, PANTS);
      px(0, -6 + (l < 0 ? -1 : 0), 4, 6, K); px(1, -6 + (l < 0 ? -1 : 0), 2, 5, PANTS);
    }

    // corps
    const by = -13 + bob;
    px(-6, by, 12, 8, K);
    px(-5, by + 1, 10, 6, main);
    px(-5, by + 5, 10, 2, dark);
    if (facing === 1) px(-1, by + 1, 2, 5, WHITE);             // fermeture veste
    if (facing === 2) px(-6, by + 2, 3, 5, SKIN);               // bras
    if (facing === 3) px(3, by + 2, 3, 5, SKIN);
    if (facing === 0 || facing === 1) { px(-7, by + 2, 2, 5, K); px(5, by + 2, 2, 5, K); }

    // tête
    const hy = -24 + bob;
    px(-6, hy, 12, 11, K);
    px(-5, hy + 3, 10, 7, facing === 0 ? '#5a3b26' : SKIN);     // visage ou cheveux (dos)
    // casquette
    px(-5, hy + 1, 10, 3, main);
    px(-3, hy + 1, 6, 1, WHITE);
    if (facing === 1) px(-6, hy + 4, 12, 1, dark);                         // visière face
    if (facing === 2) px(-8, hy + 4, 5, 1, dark);                          // visière gauche
    if (facing === 3) px(3, hy + 4, 5, 1, dark);                           // visière droite
    // yeux
    if (facing === 1) { px(-3, hy + 6, 1, 2, K); px(2, hy + 6, 1, 2, K); }
    if (facing === 2) px(-4, hy + 6, 1, 2, K);
    if (facing === 3) px(3, hy + 6, 1, 2, K);
    if (facing === 2) px(1, hy + 4, 4, 5, '#5a3b26');                     // cheveux côté
    if (facing === 3) px(-5, hy + 4, 4, 5, '#5a3b26');
  }

  function drawNameTag(ctx, x, y, u, name, color) {
    const size = Math.max(10, Math.round(6 * u));
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    const w = ctx.measureText(name).width + size;
    const h = size * 1.5;
    const top = y - 30 * u - h;
    ctx.fillStyle = 'rgba(15,13,20,.8)';
    ctx.beginPath(); ctx.roundRect(x - w / 2, top, w, h, h / 2); ctx.fill();
    ctx.fillStyle = color; ctx.fillRect(x - w / 2 + size * 0.4, top + h / 2 - 2, 4, 4);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(name, x + 3, top + h / 2 + 1);
  }

  root.TrainerSprite = { drawTrainer, drawNameTag };
})(window);
