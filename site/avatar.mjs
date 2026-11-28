/**
 * Lightweight standalone Seeps Boggin portrait animator for the GitHub Pages hero medallion.
 * Preserves Seeps' painted face with organic breathing, periodic natural eye blinks,
 * and bioluminescent bog spores. Respects prefers-reduced-motion cleanly.
 */

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

export function blinkAmountAt(tSec) {
  const period = 4.2;
  const cycle = Math.floor(tSec / period);
  const phase = ((tSec % period) + period) % period;
  const b1 = phase >= 0.45 && phase <= 0.63
    ? Math.sin(((phase - 0.45) / 0.18) * Math.PI)
    : 0;
  const b2 = cycle % 3 === 1 && phase >= 0.72 && phase <= 0.88
    ? Math.sin(((phase - 0.72) / 0.16) * Math.PI)
    : 0;
  return clamp01(Math.max(b1, b2));
}

export function drawMedallionFrame(ctx, portrait, size, tSec) {
  const W = size;
  const H = size;
  const blink = blinkAmountAt(tSec);

  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, W / 2, 0, Math.PI * 2);
  ctx.clip();

  const bg = ctx.createRadialGradient(W * 0.5, H * 0.45, W * 0.1, W * 0.5, H * 0.5, W * 0.55);
  bg.addColorStop(0, '#163529');
  bg.addColorStop(1, '#07120e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const breathe = 1 + 0.012 * Math.sin(tSec * 1.35);
  const sway = Math.sin(tSec * 0.8) * 0.016;
  const bobY = Math.sin(tSec * 1.35 - 0.5) * (W * 0.008);
  const scale = 1.06 * breathe;

  ctx.save();
  ctx.translate(W / 2, H * 0.51 + bobY);
  ctx.rotate(sway);
  ctx.scale(scale, scale);
  ctx.drawImage(portrait, -W / 2, -H / 2, W, H);

  if (blink > 0.04) {
    const eyes = [
      { x: -W * 0.115, y: -H * 0.075, rx: W * 0.068, ry: H * 0.036, rot: -0.05 },
      { x: W * 0.135, y: -H * 0.088, rx: W * 0.064, ry: H * 0.032, rot: 0.07 },
    ];
    for (const eye of eyes) {
      ctx.save();
      ctx.translate(eye.x, eye.y);
      ctx.rotate(eye.rot);
      ctx.fillStyle = 'rgba(136, 114, 58, 0.94)';
      ctx.beginPath();
      ctx.ellipse(0, -eye.ry * (1 - blink), eye.rx, eye.ry * blink * 1.15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(42, 34, 16, 0.85)';
      ctx.lineWidth = Math.max(1.2, W * 0.006);
      ctx.beginPath();
      ctx.moveTo(-eye.rx * 0.88, eye.ry * (blink - 0.2));
      ctx.quadraticCurveTo(0, eye.ry * (blink + 0.35), eye.rx * 0.88, eye.ry * (blink - 0.1));
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();

  // Subtle drifting bioluminescent spores
  for (let i = 0; i < 6; i++) {
    const angle = tSec * (0.28 + i * 0.07) + i * 1.15;
    const px = W * (0.14 + ((i * 0.17 + Math.sin(angle) * 0.06 + 1) % 0.72));
    const py = H * (0.88 - ((tSec * (0.045 + i * 0.009) + i * 0.19) % 0.76));
    const r = W * (0.006 + (i % 3) * 0.0025);
    const alpha = 0.22 + 0.25 * Math.sin(tSec * 2 + i);
    ctx.fillStyle = i % 2 === 0
      ? `rgba(184, 216, 154, ${alpha.toFixed(2)})`
      : `rgba(34, 211, 238, ${(alpha * 0.85).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function mountHeroAvatar(canvas, fallbackImg) {
  if (!canvas || !fallbackImg) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const img = new Image();
  img.src = fallbackImg.getAttribute('src') || 'media/seeps-boggin-portrait-02.jpg';

  img.onload = () => {
    const size = canvas.width;
    drawMedallionFrame(ctx, img, size, 0);
    if (reduced) return;

    const start = performance.now();
    const tick = now => {
      drawMedallionFrame(ctx, img, size, (now - start) / 1000);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  img.onerror = () => {
    canvas.hidden = true;
    fallbackImg.hidden = false;
  };
}
