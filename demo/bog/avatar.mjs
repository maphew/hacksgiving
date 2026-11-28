/**
 * Live procedural canvas animator for Seeps Boggin's circular medallion avatar.
 *
 * Anchored on `assets/seeps-boggin-portrait-02.png`, it adds:
 *  - Subtle living breathing, head sway, natural eye blinks, and bog firefly spores
 *  - Frame-accurate lip-sync & jaw articulation driven by real speech amplitude [0..1]
 *  - Tactile Andean khipu (knotted bead cords) rising in the foreground with a curling
 *    mossy tendril leafing through the beads to locate the glowing thing worth doing
 *
 * Works identically in headless 30fps Chromium rendering (`renderAt(tSec)`) and
 * live interactive browser playback (`demo/bog/stage.html` via AnalyserNode).
 */

export const KHIPU_BEADS = Object.freeze([
  { color: '#7d9b6f', rim: '#b8d89a', knots: 2, label: 'fok.3' },
  { color: '#c48f47', rim: '#f0d295', knots: 3, label: 'assets' },
  { color: '#5c8c78', rim: '#9fd8be', knots: 2, label: 'readme' },
  { color: '#b56e4b', rim: '#e6a882', knots: 1, label: 'fok.16' },
  { color: '#8f9e59', rim: '#d5e496', knots: 2, label: 'k2o.4' },
  { color: '#d8b454', rim: '#fff0b3', knots: 3, label: 'fok.7' },
]);

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic natural blink curve [0 = open, 1 = closed] at time tSec.
 * Produces organic ~3.9s intervals with an occasional quick double-blink.
 */
export function blinkAmountAt(tSec) {
  const period = 3.9;
  const cycle = Math.floor(tSec / period);
  const phase = (tSec % period + period) % period;
  // Single blink around 0.45s into each cycle (duration ~0.18s)
  const b1 = phase >= 0.45 && phase <= 0.63
    ? Math.sin(((phase - 0.45) / 0.18) * Math.PI)
    : 0;
  // Occasional double-blink every 3rd cycle
  const b2 = (cycle % 3 === 1) && phase >= 0.72 && phase <= 0.88
    ? Math.sin(((phase - 0.72) / 0.16) * Math.PI)
    : 0;
  return clamp01(Math.max(b1, b2));
}

/**
 * Samples a precomputed 30fps speech amplitude envelope at time tSec.
 */
export function sampleSpeechEnvelope(speech, tSec) {
  if (!speech || tSec < speech.startSec || tSec > speech.endSec) return 0;
  const env = speech.envelope;
  if (Array.isArray(env) && env.length > 0) {
    const rel = tSec - speech.startSec;
    const fps = Number(speech.envelopeFps) || 30;
    const pos = rel * fps;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = env[Math.max(0, Math.min(env.length - 1, idx))] || 0;
    const b = env[Math.max(0, Math.min(env.length - 1, idx + 1))] || a;
    return clamp01(a + (b - a) * frac);
  }
  // Fallback cadence if no envelope array was precomputed
  const rel = tSec - speech.startSec;
  const syll = Math.max(0, Math.sin(rel * 17.5) * 0.55 + Math.sin(rel * 9.3 + 1.1) * 0.35 + 0.25);
  return clamp01(syll * 0.85);
}

/**
 * Draws the animated Seeps Boggin portrait + lip-sync + khipu onto a square 2D canvas.
 */
export function renderSeepsAvatar(ctx, {
  portrait,
  size = 224,
  tSec = 0,
  working = false,
  speaking = false,
  speechAmp = 0,
  khipuWeight = 0,
  khipuScan = 0,
  selectedBeadIndex = -1,
  layer = '',
} = {}) {
  if (!ctx || !portrait) return;
  const W = size;
  const H = size;
  const amp = speaking ? clamp01(speechAmp) : 0;
  const kw = clamp01(khipuWeight);
  const blink = blinkAmountAt(tSec);

  ctx.save();
  ctx.clearRect(0, 0, W, H);

  // Clip everything cleanly to the circular medallion
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, W / 2, 0, Math.PI * 2);
  ctx.clip();

  // Deep bog backdrop
  const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.45, W * 0.1, W * 0.5, H * 0.5, W * 0.55);
  bgGrad.addColorStop(0, '#163529');
  bgGrad.addColorStop(1, '#081510');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Organic breathing, gentle sway, and speech/khipu head posture
  const breathe = 1 + 0.012 * Math.sin(tSec * 1.45) + amp * 0.018;
  const swayAngle = Math.sin(tSec * 0.85) * 0.022
    + (speaking ? Math.sin(tSec * 5.2) * 0.026 * amp : 0)
    + (kw > 0.05 ? Math.sin(khipuScan * Math.PI * 2) * 0.032 * kw : 0);
  const headShiftY = Math.sin(tSec * 1.45 - 0.5) * (W * 0.008)
    - amp * (W * 0.012)
    - kw * (W * 0.036); // slightly lift head up to give room for the khipu below

  // Slight zoom into portrait so Seeps fills the circular medallion warmly
  const drawScale = 1.07 * breathe;

  ctx.save();
  ctx.translate(W / 2, H * 0.52 + headShiftY);
  ctx.rotate(swayAngle);
  ctx.scale(drawScale, drawScale);
  ctx.translate(-W / 2, -H * 0.52);

  // 1. Base portrait image
  ctx.drawImage(portrait, 0, 0, W, H);

  // 2. Audio-synced mouth cavity + lower-lip/chin displacement
  // Exact normalized smile line on seeps-boggin-portrait-02.png:
  //   left corner (0.445, 0.514), mid (0.545, 0.488), right corner (0.625, 0.466)
  if (amp > 0.025) {
    const openPx = Math.pow(amp, 0.82) * W * 0.048;
    const lx = W * 0.446, ly = H * 0.514;
    const mx = W * 0.542, my = H * 0.488;
    const rx = W * 0.622, ry = H * 0.466;

    // Displace the actual bark/chin slice downward so texture moves organically
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lx - W * 0.015, ly);
    ctx.quadraticCurveTo(mx, my + openPx * 0.2, rx + W * 0.015, ry);
    ctx.lineTo(rx + W * 0.025, H * 0.62);
    ctx.quadraticCurveTo(mx, H * 0.655, lx - W * 0.025, H * 0.62);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(portrait, 0, openPx * 0.92, W, H);
    ctx.restore();

    // Rich dark interior mouth opening nestled along the natural smile curve
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lx + W * 0.004, ly - H * 0.001);
    ctx.quadraticCurveTo(mx, my - openPx * 0.14, rx - W * 0.004, ry + H * 0.001);
    ctx.quadraticCurveTo(mx + W * 0.008, my + openPx * 1.18, lx + W * 0.004, ly - H * 0.001);
    ctx.closePath();

    const cavityGrad = ctx.createLinearGradient(mx, my - openPx * 0.2, mx, my + openPx * 1.15);
    cavityGrad.addColorStop(0, '#120b06');
    cavityGrad.addColorStop(0.55, '#27170d');
    cavityGrad.addColorStop(1, '#4c3019');
    ctx.fillStyle = cavityGrad;
    ctx.fill();

    // Subtle warm inner lower-lip highlight so the bark mouth feels 3D, never flat
    ctx.strokeStyle = `rgba(182, 134, 72, ${(0.42 * amp).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.2, W * 0.007);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Living eyes: subtle gaze shift toward khipu + warm glint + natural blinks
  const eyes = [
    { cx: W * 0.382, cy: H * 0.422, rx: W * 0.072, ry: H * 0.031, tilt: 0.08 },
    { cx: W * 0.642, cy: H * 0.414, rx: W * 0.055, ry: H * 0.020, tilt: -0.06 },
  ];

  // Subtle amber eye glint & glance down when inspecting khipu
  const lookX = kw > 0.05 ? (khipuScan - 0.5) * W * 0.018 * kw : Math.sin(tSec * 0.6) * W * 0.004;
  const lookY = kw > 0.05 ? H * 0.009 * kw : 0;
  for (const eye of eyes) {
    if (blink < 0.72) {
      ctx.save();
      ctx.translate(eye.cx + lookX, eye.cy + lookY);
      ctx.fillStyle = `rgba(255, 232, 154, ${(0.38 + amp * 0.22).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(-eye.rx * 0.22, -eye.ry * 0.25, Math.max(1.4, W * 0.011), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Natural mossy-bark eyelids sweeping down on blink
  if (blink > 0.02) {
    for (const eye of eyes) {
      ctx.save();
      ctx.translate(eye.cx, eye.cy);
      ctx.rotate(eye.tilt);
      ctx.beginPath();
      ctx.ellipse(0, 0, eye.rx * 1.04, eye.ry * 1.12, 0, 0, Math.PI * 2);
      ctx.clip();

      const lidBottom = -eye.ry * 1.15 + eye.ry * 2.35 * blink;
      const lidGrad = ctx.createLinearGradient(0, -eye.ry * 1.2, 0, lidBottom);
      lidGrad.addColorStop(0, '#7c5c29');
      lidGrad.addColorStop(0.7, '#9f7b3a');
      lidGrad.addColorStop(1, '#3d2a13');
      ctx.fillStyle = lidGrad;
      ctx.fillRect(-eye.rx * 1.2, -eye.ry * 1.3, eye.rx * 2.4, lidBottom + eye.ry * 1.3);

      // Eyelid crease line
      ctx.strokeStyle = 'rgba(34, 22, 10, 0.75)';
      ctx.lineWidth = Math.max(1.2, W * 0.007);
      ctx.beginPath();
      ctx.moveTo(-eye.rx, lidBottom);
      ctx.quadraticCurveTo(0, lidBottom + eye.ry * 0.28, eye.rx, lidBottom);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore(); // end head transform

  // 4. Tactile Andean Khipu (knotted bead cords) rising in the lower foreground
  if (kw > 0.01) {
    drawKhipuOverlay(ctx, { W, H, tSec, kw, khipuScan, selectedBeadIndex });
  }

  // 5. Drifting bog firefly spores (livelier during growing / speaking)
  const sporeCount = (layer === 'growing' || speaking) ? 7 : 4;
  for (let i = 0; i < sporeCount; i++) {
    const speed = 0.35 + (i % 3) * 0.18;
    const angle = tSec * speed + i * 1.73;
    const r = W * (0.34 + 0.12 * Math.sin(tSec * 0.7 + i * 2.1));
    const sx = W * 0.5 + Math.cos(angle) * r;
    const sy = H * 0.48 + Math.sin(angle * 0.85 + i) * (H * 0.34);
    const alpha = (0.28 + 0.35 * (0.5 + 0.5 * Math.sin(tSec * 2.4 + i * 1.9))) * (speaking ? 1.2 : 0.9);
    const rad = W * (0.01 + (i % 2) * 0.006);
    const sg = ctx.createRadialGradient(sx, sy, 0, sx, sy, rad * 2.4);
    sg.addColorStop(0, `rgba(235, 225, 150, ${clamp01(alpha).toFixed(3)})`);
    sg.addColorStop(1, 'rgba(184, 216, 154, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(sx, sy, rad * 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // 6. Voice-reactive warm inner rim glow while speaking
  if (amp > 0.03) {
    const rimGrad = ctx.createRadialGradient(W / 2, H / 2, W * 0.36, W / 2, H / 2, W * 0.5);
    rimGrad.addColorStop(0, 'rgba(231, 213, 159, 0)');
    rimGrad.addColorStop(1, `rgba(231, 213, 159, ${(0.36 * amp).toFixed(3)})`);
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, W, H);
  }

  ctx.restore();
}

function drawKhipuOverlay(ctx, { W, H, tSec, kw, khipuScan, selectedBeadIndex }) {
  ctx.save();
  const rise = smoothstep(0, 1, kw);
  const offsetY = (1 - rise) * H * 0.32;
  ctx.globalAlpha = rise;
  ctx.translate(0, offsetY);

  // Soft dark vignette behind khipu so the knotted cords & beads pop crisply
  const shade = ctx.createLinearGradient(0, H * 0.58, 0, H);
  shade.addColorStop(0, 'rgba(7, 17, 13, 0)');
  shade.addColorStop(0.35, 'rgba(7, 17, 13, 0.58)');
  shade.addColorStop(1, 'rgba(7, 17, 13, 0.86)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, H * 0.56, W, H * 0.44);

  // Braided primary horizontal cord (catenary across lower third)
  const cordY = H * 0.695;
  const sag = H * 0.042;
  const catenaryY = u => cordY + Math.sin(u * Math.PI) * sag;

  // Main cord shadow + braided twine strokes
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(18, 12, 7, 0.72)';
  ctx.lineWidth = W * 0.034;
  ctx.beginPath();
  ctx.moveTo(W * 0.04, cordY + H * 0.008);
  ctx.quadraticCurveTo(W * 0.5, cordY + sag * 1.4 + H * 0.008, W * 0.96, cordY + H * 0.008);
  ctx.stroke();

  ctx.strokeStyle = '#9c7c4a';
  ctx.lineWidth = W * 0.024;
  ctx.beginPath();
  ctx.moveTo(W * 0.04, cordY);
  ctx.quadraticCurveTo(W * 0.5, cordY + sag * 1.4, W * 0.96, cordY);
  ctx.stroke();

  ctx.strokeStyle = '#d4b87c';
  ctx.lineWidth = W * 0.009;
  ctx.setLineDash([W * 0.022, W * 0.016]);
  ctx.beginPath();
  ctx.moveTo(W * 0.06, cordY - H * 0.003);
  ctx.quadraticCurveTo(W * 0.5, cordY + sag * 1.4 - H * 0.003, W * 0.94, cordY - H * 0.003);
  ctx.stroke();
  ctx.setLineDash([]);

  // Current finger/tendril X position scanning across the pendant cords
  const scanNorm = clamp01(khipuScan);
  const fingerX = W * (0.16 + scanNorm * 0.68);
  const activeIdx = Math.round(scanNorm * (KHIPU_BEADS.length - 1));

  // Pendant cords + knots + wooden/gemstone beads
  const count = KHIPU_BEADS.length;
  for (let i = 0; i < count; i++) {
    const bead = KHIPU_BEADS[i];
    const u = 0.16 + (i / (count - 1)) * 0.68;
    const anchorX = W * u;
    const anchorY = catenaryY(u);
    const len = H * (0.18 + (i % 3) * 0.028);

    // Physical pendulum deflection when Seeps's mossy tendril brushes past this cord
    const dist = (fingerX - anchorX) / (W * 0.16);
    const brushPush = Math.exp(-dist * dist) * (dist >= 0 ? -1 : 1) * 0.24;
    const idleSway = Math.sin(tSec * 2.1 + i * 1.3) * 0.05;
    const isChosen = selectedBeadIndex === i;
    const isTouched = Math.abs(i - activeIdx) === 0;
    const angle = brushPush + idleSway;

    const endX = anchorX + Math.sin(angle) * len;
    const endY = anchorY + Math.cos(angle) * len;
    const midX = anchorX + Math.sin(angle) * (len * 0.56);
    const midY = anchorY + Math.cos(angle) * (len * 0.56);

    // Pendant twine
    ctx.strokeStyle = isChosen ? '#f0d88a' : '#8a6f44';
    ctx.lineWidth = Math.max(1.5, W * 0.011);
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.quadraticCurveTo(midX + W * 0.006 * Math.sin(angle * 3), midY, endX, endY);
    ctx.stroke();

    // Small figure-8 knots along the cord above the bead
    for (let k = 0; k < bead.knots; k++) {
      const f = 0.22 + k * 0.16;
      const kx = anchorX + Math.sin(angle) * (len * f);
      const ky = anchorY + Math.cos(angle) * (len * f);
      ctx.fillStyle = isChosen ? '#e7d59f' : '#b7975f';
      ctx.beginPath();
      ctx.arc(kx, ky, W * 0.012, 0, Math.PI * 2);
      ctx.fill();
    }

    // Main bead at lower end of pendant cord
    const beadR = W * (isChosen ? 0.036 : isTouched ? 0.031 : 0.026);
    if (isChosen || isTouched) {
      const pulse = 0.72 + 0.28 * Math.sin(tSec * 6.0);
      const glow = ctx.createRadialGradient(endX, endY, beadR * 0.3, endX, endY, beadR * 2.8);
      glow.addColorStop(0, isChosen
        ? `rgba(255, 232, 138, ${(0.88 * pulse).toFixed(3)})`
        : 'rgba(184, 216, 154, 0.52)');
      glow.addColorStop(1, 'rgba(231, 213, 159, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(endX, endY, beadR * 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    const bg = ctx.createRadialGradient(endX - beadR * 0.3, endY - beadR * 0.35, beadR * 0.1, endX, endY, beadR);
    bg.addColorStop(0, isChosen ? '#fff5c4' : bead.rim);
    bg.addColorStop(0.55, isChosen ? '#e6bc55' : bead.color);
    bg.addColorStop(1, '#261a0e');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(endX, endY, beadR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isChosen ? '#fff1b5' : 'rgba(22, 16, 10, 0.75)';
    ctx.lineWidth = Math.max(1, W * 0.006);
    ctx.stroke();
  }

  // Seeps's curling mossy root-tendril leafing along the khipu beads
  const tipY = catenaryY(0.16 + scanNorm * 0.68) + H * 0.135;
  ctx.save();
  ctx.strokeStyle = '#6f8f4d';
  ctx.lineWidth = W * 0.024;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(W * 0.06, H * 0.99);
  ctx.bezierCurveTo(
    W * 0.18, H * 0.88,
    fingerX - W * 0.11, tipY + H * 0.06,
    fingerX, tipY,
  );
  ctx.stroke();

  // Warm sunlit mossy highlight vein along the tendril
  ctx.strokeStyle = '#b9d88e';
  ctx.lineWidth = W * 0.009;
  ctx.beginPath();
  ctx.moveTo(W * 0.07, H * 0.985);
  ctx.bezierCurveTo(
    W * 0.19, H * 0.875,
    fingerX - W * 0.105, tipY + H * 0.055,
    fingerX, tipY,
  );
  ctx.stroke();

  // Delicate curled root-tip touching the current bead
  ctx.strokeStyle = '#d9c27d';
  ctx.lineWidth = W * 0.011;
  ctx.beginPath();
  ctx.arc(fingerX + W * 0.012, tipY - H * 0.004, W * 0.017, Math.PI * 0.65, Math.PI * 2.15);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}
