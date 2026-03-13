'use strict';

// ═══════════════════════════════════════════════════════════════════════════════
// GRIDFIRE — Aim Trainer  |  game.js
// 3D perspective scene rendered on canvas (no external libs)
// ═══════════════════════════════════════════════════════════════════════════════

// ── Config ────────────────────────────────────────────────────────────────────
const CFG = {
  fov:          75,          // degrees
  wallDist:     14,          // how far away the back wall is
  wallW:        22,
  wallH:        14,
  floorY:       -4,          // world Y of floor
  ceilY:        10,          // world Y of ceiling
  targetSizes:  { small: 0.42, medium: 0.68, large: 1.0 },
  flickLifetime:{ small: 700, medium: 900,  large: 1200 }, // ms targets live in flick mode
  trackSpeed:   { small: 3.2, medium: 2.4,  large: 1.7  },
  maxTargets:   6,
};

// ── DOM ───────────────────────────────────────────────────────────────────────
const menuEl     = document.getElementById('menu');
const gameEl     = document.getElementById('game');
const resultsEl  = document.getElementById('results');
const canvas     = document.getElementById('gameCanvas');
const ctx        = canvas.getContext('2d');
const lockOverlay = document.getElementById('lock-overlay');
const hitFlashEl  = document.getElementById('hit-flash');
const missFlashEl = document.getElementById('miss-flash');
const crosshair   = document.getElementById('crosshair');
const hudScore    = document.getElementById('hud-score');
const hudTimer    = document.getElementById('hud-timer');
const hudAcc      = document.getElementById('hud-acc');
const timerBar    = document.getElementById('timer-bar');
const hitsN       = document.getElementById('hits-n');
const missN       = document.getElementById('miss-n');
const streakN     = document.getElementById('streak-n');
const pillHits    = document.getElementById('pill-hits');
const pillMiss    = document.getElementById('pill-miss');

// ── Settings state ────────────────────────────────────────────────────────────
let settings = {
  mode:       'precision',
  duration:   30,
  targetSize: 'medium',
  sensitivity: 8,
};

// ── Session state ─────────────────────────────────────────────────────────────
let session = {
  score: 0, hits: 0, misses: 0, streak: 0, bestStreak: 0,
  timeLeft: 30, running: false,
  totalShotTime: 0, shotCount: 0, // for avg time-to-hit
};

let targets     = [];
let animId      = null;
let timerHandle = null;
let lastTime    = 0;

// ── Camera / mouse ────────────────────────────────────────────────────────────
const cam = { yaw: 0, pitch: 0 };
let isLocked = false;

// ── Resize canvas ─────────────────────────────────────────────────────────────
function resize() {
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

// ═══════════════════════════════════════════════════════════════════════════════
// MENU INTERACTIONS
// ═══════════════════════════════════════════════════════════════════════════════
document.querySelectorAll('.mode-card').forEach(card => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.mode-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    settings.mode = card.dataset.mode;
  });
});

document.querySelectorAll('.dur-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.dur-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    settings.duration = parseInt(btn.dataset.dur);
  });
});

document.querySelectorAll('.size-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.size-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    settings.targetSize = btn.dataset.size;
  });
});

const sensSlider = document.getElementById('sens-slider');
const sensVal    = document.getElementById('sens-val');
sensSlider.addEventListener('input', () => {
  settings.sensitivity = parseInt(sensSlider.value);
  sensVal.textContent = sensSlider.value;
});

document.getElementById('play-btn').addEventListener('click', startGame);
document.getElementById('retry-btn').addEventListener('click', () => startGame());
document.getElementById('menu-btn').addEventListener('click', showMenu);

// ── Best scores ───────────────────────────────────────────────────────────────
function getBestKey() { return `gf_best_${settings.mode}_${settings.duration}_${settings.targetSize}`; }
function loadBest()   { return parseInt(localStorage.getItem(getBestKey()) || '0'); }
function saveBest(s)  { const b = loadBest(); if (s > b) localStorage.setItem(getBestKey(), s); }

function refreshBestDisplay() {
  const b = loadBest();
  document.getElementById('best-scores').textContent = b > 0 ? `BEST: ${b} PTS` : '';
}
refreshBestDisplay();

// Update best when mode/size/duration changes
document.querySelectorAll('.mode-card, .dur-btn, .size-btn').forEach(el => {
  el.addEventListener('click', () => setTimeout(refreshBestDisplay, 0));
});

// ═══════════════════════════════════════════════════════════════════════════════
// SCREEN MANAGEMENT
// ═══════════════════════════════════════════════════════════════════════════════
function showScreen(el) {
  [menuEl, gameEl, resultsEl].forEach(s => s.classList.remove('active'));
  el.classList.add('active');
}

function showMenu() {
  stopGame();
  showScreen(menuEl);
  refreshBestDisplay();
}

// ═══════════════════════════════════════════════════════════════════════════════
// MOUSE LOCK
// ═══════════════════════════════════════════════════════════════════════════════
lockOverlay.addEventListener('click', requestLock);

function requestLock() {
  canvas.requestPointerLock();
}

document.addEventListener('pointerlockchange', () => {
  isLocked = document.pointerLockElement === canvas;
  if (isLocked) {
    lockOverlay.classList.add('hidden');
    if (!session.running) beginSession();
  } else {
    if (session.running) lockOverlay.classList.remove('hidden');
  }
});

document.addEventListener('mousemove', e => {
  if (!isLocked || !session.running) return;
  const sens = settings.sensitivity * 0.0012;
  cam.yaw   += e.movementX * sens;
  cam.pitch -= e.movementY * sens;
  cam.pitch  = Math.max(-0.55, Math.min(0.55, cam.pitch));
});

document.addEventListener('keydown', e => {
  if (e.code === 'Escape' && gameEl.classList.contains('active')) {
    document.exitPointerLock();
    if (session.running) lockOverlay.classList.remove('hidden');
  }
});

// ── Click to shoot ────────────────────────────────────────────────────────────
canvas.addEventListener('click', () => {
  if (!isLocked) { requestLock(); return; }
  if (!session.running) return;
  shoot();
});
canvas.addEventListener('mousedown', e => {
  if (e.button === 0 && isLocked && session.running) shoot();
});

// ═══════════════════════════════════════════════════════════════════════════════
// GAME START / STOP
// ═══════════════════════════════════════════════════════════════════════════════
function startGame() {
  showScreen(gameEl);
  lockOverlay.classList.remove('hidden');
  stopGame();

  session = {
    score: 0, hits: 0, misses: 0, streak: 0, bestStreak: 0,
    timeLeft: settings.duration, running: false,
    totalShotTime: 0, shotCount: 0,
    lastSpawnTime: performance.now(),
  };

  cam.yaw = 0; cam.pitch = 0;
  targets = [];

  updateHUD();
  render(performance.now());
}

function beginSession() {
  session.running = true;
  lastTime = performance.now();

  // Spawn initial targets
  for (let i = 0; i < initialTargetCount(); i++) spawnTarget();

  // Timer tick
  timerHandle = setInterval(() => {
    if (!session.running) return;
    session.timeLeft--;
    updateHUD();
    if (session.timeLeft <= 0) endSession();
  }, 1000);

  if (!animId) animId = requestAnimationFrame(renderLoop);
}

function initialTargetCount() {
  return settings.mode === 'precision' ? 1
       : settings.mode === 'tracking'  ? 3
       : 1; // flick starts with 1
}

function stopGame() {
  session.running = false;
  if (timerHandle) { clearInterval(timerHandle); timerHandle = null; }
  if (animId)      { cancelAnimationFrame(animId); animId = null; }
  targets = [];
}

function endSession() {
  session.running = false;
  clearInterval(timerHandle);
  document.exitPointerLock();
  setTimeout(showResults, 200);
}

// ═══════════════════════════════════════════════════════════════════════════════
// TARGETS
// ═══════════════════════════════════════════════════════════════════════════════
let targetIdCounter = 0;

function spawnTarget(avoidX, avoidY) {
  const radius = CFG.targetSizes[settings.targetSize];
  const margin = 1.5;

  // Random position on the back wall
  let wx, wy, attempts = 0;
  do {
    wx = (Math.random() - 0.5) * (CFG.wallW - margin * 2);
    wy = CFG.floorY + margin + Math.random() * (CFG.ceilY - CFG.floorY - margin * 2);
    attempts++;
  } while (
    attempts < 20 &&
    avoidX !== undefined &&
    Math.hypot(wx - avoidX, wy - avoidY) < radius * 3
  );

  const t = {
    id: targetIdCounter++,
    x: wx, y: wy,
    radius,
    // Velocity for tracking mode
    vx: (Math.random() - 0.5) * CFG.trackSpeed[settings.targetSize],
    vy: (Math.random() - 0.5) * CFG.trackSpeed[settings.targetSize],
    // Flick mode: born timestamp + lifetime
    born: performance.now(),
    lifetime: CFG.flickLifetime[settings.targetSize] - (session.timeLeft < 15 ? 200 : 0),
    // Hit animation
    hitAnim: 0,
    // Ring pulse (idle animation)
    pulsePhase: Math.random() * Math.PI * 2,
    active: true,
  };
  targets.push(t);
  return t;
}

function removeTarget(t, wasHit) {
  t.active = false;
  targets = targets.filter(x => x.id !== t.id);

  if (settings.mode === 'flick' || settings.mode === 'precision') {
    // Immediately spawn a new one
    setTimeout(() => {
      if (session.running) spawnTarget(t.x, t.y);
    }, 80);
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// SHOOTING
// ═══════════════════════════════════════════════════════════════════════════════
function shoot() {
  // Project camera ray to back wall and check target hits
  const hit = getTargetUnderCrosshair();

  if (hit) {
    // Hit!
    session.hits++;
    session.streak++;
    if (session.streak > session.bestStreak) session.bestStreak = session.streak;

    const basePoints   = 100;
    const sizeBonus    = settings.targetSize === 'small' ? 3 : settings.targetSize === 'medium' ? 1.5 : 1;
    const streakBonus  = 1 + (session.streak - 1) * 0.1;
    const points       = Math.round(basePoints * sizeBonus * streakBonus);
    session.score     += points;

    showHitFeedback(true, points);
    removeTarget(hit, true);
  } else {
    // Miss
    session.misses++;
    session.streak = 0;
    showHitFeedback(false, 0);
  }

  updateHUD();
}

function getTargetUnderCrosshair() {
  // Convert camera yaw/pitch to a ray direction, intersect with wall at z = -wallDist
  // Then check each target's 2D position on that wall
  const rayDX = Math.sin(cam.yaw) * Math.cos(cam.pitch);
  const rayDY = Math.sin(cam.pitch);
  const rayDZ = -Math.cos(cam.yaw) * Math.cos(cam.pitch);

  // t where ray hits z = -wallDist plane
  const wallZ  = -CFG.wallDist;
  const tParam = wallZ / rayDZ;
  if (tParam < 0) return null;

  const hitX = rayDX * tParam;
  const hitY = rayDY * tParam;

  let closest = null, closestD = Infinity;
  for (const t of targets) {
    const d = Math.hypot(hitX - t.x, hitY - t.y);
    if (d < t.radius && d < closestD) {
      closestD = d;
      closest  = t;
    }
  }
  return closest;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 3D RENDERING (pure canvas — no external deps)
// ═══════════════════════════════════════════════════════════════════════════════

// Project a world point (x, y, z) to screen coords given camera yaw/pitch
function project(wx, wy, wz) {
  // Translate relative to camera (camera is at origin looking -Z)
  // Apply yaw rotation (around Y axis)
  const cosY = Math.cos(-cam.yaw),  sinY = Math.sin(-cam.yaw);
  const rx    =  cosY * wx + sinY * wz;
  const ry    = wy;
  const rz    = -sinY * wx + cosY * wz;

  // Apply pitch rotation (around X axis)
  const cosP = Math.cos(-cam.pitch), sinP = Math.sin(-cam.pitch);
  const fx    = rx;
  const fy    = cosP * ry - sinP * rz;
  const fz    = sinP * ry + cosP * rz;

  if (fz >= 0) return null; // behind camera

  const W = canvas.width, H = canvas.height;
  const fovRad = (CFG.fov * Math.PI) / 180;
  const scale  = (H / 2) / Math.tan(fovRad / 2);
  const sx     = W / 2 + (fx / -fz) * scale;
  const sy     = H / 2 - (fy / -fz) * scale;
  const depth  = -fz;
  return { sx, sy, depth, scale: scale / depth };
}

function renderLoop(now) {
  animId = requestAnimationFrame(renderLoop);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (session.running) {
    updateTargets(dt, now);
  }
  render(now);
}

function updateTargets(dt, now) {
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];

    if (settings.mode === 'tracking') {
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      const hw = CFG.wallW / 2 - t.radius;
      const hh = (CFG.ceilY - CFG.floorY) / 2 - t.radius;
      const cy = (CFG.ceilY + CFG.floorY) / 2;
      if (t.x < -hw || t.x > hw) { t.vx *= -1; t.x = Math.max(-hw, Math.min(hw, t.x)); }
      if (t.y < cy - hh || t.y > cy + hh) { t.vy *= -1; t.y = Math.max(cy-hh, Math.min(cy+hh, t.y)); }
    }

    if (settings.mode === 'flick') {
      const age = now - t.born;
      if (age > t.lifetime) {
        // Expired without being hit — counts as a miss
        session.misses++;
        session.streak = 0;
        updateHUD();
        showHitFeedback(false, 0);
        removeTarget(t, false);
      }
    }
  }
}

function render(now) {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  drawEnvironment(W, H);
  drawTargets(now, W, H);
}

function drawEnvironment(W, H) {
  // Sky gradient (top half)
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.5);
  sky.addColorStop(0, '#07090e');
  sky.addColorStop(1, '#0d1018');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Floor gradient (bottom half)
  const flr = ctx.createLinearGradient(0, H * 0.5, 0, H);
  flr.addColorStop(0, '#0b0e14');
  flr.addColorStop(1, '#060809');
  ctx.fillStyle = flr;
  ctx.fillRect(0, H * 0.5, W, H * 0.5);

  // Back wall — project 4 corners
  const wallZ = -CFG.wallDist;
  const corners = [
    project(-CFG.wallW/2, CFG.ceilY,  wallZ),
    project( CFG.wallW/2, CFG.ceilY,  wallZ),
    project( CFG.wallW/2, CFG.floorY, wallZ),
    project(-CFG.wallW/2, CFG.floorY, wallZ),
  ];
  if (corners.every(Boolean)) {
    ctx.beginPath();
    ctx.moveTo(corners[0].sx, corners[0].sy);
    corners.slice(1).forEach(c => ctx.lineTo(c.sx, c.sy));
    ctx.closePath();
    ctx.fillStyle = '#0f1319';
    ctx.fill();
    ctx.strokeStyle = 'rgba(232,255,71,0.06)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Grid lines on back wall
  drawWallGrid(wallZ);

  // Floor grid lines (perspective)
  drawFloorGrid(W, H, wallZ);
}

function drawWallGrid(wallZ) {
  const cols = 8, rows = 5;
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;

  for (let c = 0; c <= cols; c++) {
    const wx = -CFG.wallW/2 + c * (CFG.wallW / cols);
    const p1 = project(wx, CFG.ceilY,  wallZ);
    const p2 = project(wx, CFG.floorY, wallZ);
    if (p1 && p2) {
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
    }
  }
  for (let r = 0; r <= rows; r++) {
    const wy = CFG.floorY + r * ((CFG.ceilY - CFG.floorY) / rows);
    const p1 = project(-CFG.wallW/2, wy, wallZ);
    const p2 = project( CFG.wallW/2, wy, wallZ);
    if (p1 && p2) {
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
    }
  }
}

function drawFloorGrid(W, H, wallZ) {
  const steps = 12;
  ctx.strokeStyle = 'rgba(232,255,71,0.03)';
  ctx.lineWidth = 1;

  for (let i = 0; i <= steps; i++) {
    const wx = -CFG.wallW/2 + i * (CFG.wallW / steps);
    const near = project(wx, CFG.floorY, -1.5);
    const far  = project(wx, CFG.floorY, wallZ);
    if (near && far) {
      ctx.beginPath(); ctx.moveTo(near.sx, near.sy); ctx.lineTo(far.sx, far.sy); ctx.stroke();
    }
  }
  for (let j = 1; j <= 6; j++) {
    const wz = -1.5 - j * ((CFG.wallDist - 1.5) / 6);
    const p1 = project(-CFG.wallW/2, CFG.floorY, wz);
    const p2 = project( CFG.wallW/2, CFG.floorY, wz);
    if (p1 && p2) {
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
    }
  }
}

function drawTargets(now, W, H) {
  // Sort back-to-front (all targets are on the same wall, so depth is equal — still sort for consistency)
  const wallZ = -CFG.wallDist;

  for (const t of targets) {
    const p = project(t.x, t.y, wallZ);
    if (!p) continue;

    const r = t.radius * p.scale * 60; // screen radius
    if (r < 1) continue;

    const pulse = Math.sin(now * 0.003 + t.pulsePhase) * 0.5 + 0.5;

    // Flick mode: urgency ring that shrinks
    if (settings.mode === 'flick') {
      const age      = now - t.born;
      const progress = age / t.lifetime; // 0 → 1
      const urgency  = progress > 0.6 ? (progress - 0.6) / 0.4 : 0;

      // Countdown ring
      const ringR = r * 1.7;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, ringR, -Math.PI/2, -Math.PI/2 + (1 - progress) * Math.PI * 2);
      ctx.strokeStyle = urgency > 0
        ? `rgba(255,${Math.floor(68 + (1-urgency)*100)},68,${0.5 + urgency * 0.4})`
        : 'rgba(232,255,71,0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Outer glow ring
    const grad = ctx.createRadialGradient(p.sx, p.sy, r * 0.3, p.sx, p.sy, r * 1.6);
    grad.addColorStop(0,   'rgba(232,255,71,0.0)');
    grad.addColorStop(0.5, `rgba(232,255,71,${0.04 + pulse * 0.04})`);
    grad.addColorStop(1,   'rgba(232,255,71,0.0)');
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, r * 1.6, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Target circles (classic aim trainer rings)
    // Outer ring
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#1a1f2a';
    ctx.fill();
    ctx.strokeStyle = `rgba(232,255,71,${0.7 + pulse * 0.3})`;
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.stroke();

    // Inner ring
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, r * 0.6, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255,255,255,${0.15 + pulse * 0.1})`;
    ctx.lineWidth = Math.max(1, r * 0.05);
    ctx.stroke();

    // Centre dot
    ctx.beginPath();
    ctx.arc(p.sx, p.sy, Math.max(2, r * 0.18), 0, Math.PI * 2);
    ctx.fillStyle = '#e8ff47';
    ctx.fill();

    // Cross-hairs on target
    const cLen = r * 0.45;
    ctx.strokeStyle = 'rgba(232,255,71,0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.sx - cLen, p.sy); ctx.lineTo(p.sx + cLen, p.sy);
    ctx.moveTo(p.sx, p.sy - cLen); ctx.lineTo(p.sx, p.sy + cLen);
    ctx.stroke();
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// HIT FEEDBACK
// ═══════════════════════════════════════════════════════════════════════════════
function showHitFeedback(isHit, points) {
  const flashEl = isHit ? hitFlashEl : missFlashEl;
  flashEl.classList.add('show');
  setTimeout(() => flashEl.classList.remove('show'), 80);

  crosshair.classList.add(isHit ? 'hit' : 'miss');
  setTimeout(() => crosshair.classList.remove(isHit ? 'hit' : 'miss'), 150);

  const pill = isHit ? pillHits : pillMiss;
  pill.classList.add('flash');
  setTimeout(() => pill.classList.remove('flash'), 200);
}

// ═══════════════════════════════════════════════════════════════════════════════
// HUD UPDATE
// ═══════════════════════════════════════════════════════════════════════════════
function updateHUD() {
  hudScore.textContent   = session.score;
  hudTimer.textContent   = session.timeLeft;
  hitsN.textContent      = session.hits;
  missN.textContent      = session.misses;
  streakN.textContent    = session.streak;

  const total = session.hits + session.misses;
  const acc   = total > 0 ? Math.round((session.hits / total) * 100) : 0;
  hudAcc.textContent = total > 0 ? acc + '%' : '—';

  const pct = session.timeLeft / settings.duration;
  timerBar.style.width = (pct * 100) + '%';
  timerBar.classList.toggle('low', pct < 0.25);
}

// ═══════════════════════════════════════════════════════════════════════════════
// RESULTS
// ═══════════════════════════════════════════════════════════════════════════════
function showResults() {
  showScreen(resultsEl);

  const total = session.hits + session.misses;
  const acc   = total > 0 ? Math.round((session.hits / total) * 100) : 0;

  document.getElementById('res-mode').textContent  = settings.mode.toUpperCase() + ' MODE';
  document.getElementById('res-score').textContent = session.score;

  // Stats grid
  const statsGrid = document.getElementById('res-stats');
  statsGrid.innerHTML = [
    { val: session.hits,        label: 'HITS'       },
    { val: session.misses,      label: 'MISSES'     },
    { val: session.bestStreak,  label: 'BEST STREAK'},
    { val: acc + '%',           label: 'ACCURACY'   },
    { val: total,               label: 'TOTAL SHOTS'},
    { val: session.score,       label: 'SCORE'      },
  ].map(s => `
    <div class="stat-box">
      <div class="stat-box-val">${s.val}</div>
      <div class="stat-box-label">${s.label}</div>
    </div>
  `).join('');

  // Accuracy bar (animate after paint)
  document.getElementById('res-acc-val').textContent = acc + '%';
  const bar = document.getElementById('res-acc-bar');
  bar.style.width = '0%';
  setTimeout(() => { bar.style.width = acc + '%'; }, 100);

  // Rank
  const rankEl = document.getElementById('res-rank');
  saveBest(session.score);
  const best = loadBest();
  const isNewBest = session.score >= best;

  const rankLabel = acc >= 90 ? '★ ELITE'
                  : acc >= 75 ? '◆ SHARP'
                  : acc >= 60 ? '▲ SOLID'
                  : acc >= 40 ? '● ROOKIE'
                  :             '○ TRAINEE';

  rankEl.innerHTML = isNewBest && session.score > 0
    ? `<span class="rank-hi">🏆 NEW BEST — ${rankLabel}</span>`
    : `RANK: ${rankLabel}  |  BEST: ${best} PTS`;

  // Title flavour
  document.getElementById('res-title').textContent =
    acc >= 90 ? 'FLAWLESS EXECUTION' :
    acc >= 75 ? 'CLEAN PERFORMANCE'  :
    acc >= 50 ? 'SESSION COMPLETE'   :
    'KEEP TRAINING';
}
