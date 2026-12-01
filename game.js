// Neon Magnet v0.5.0 — Three.js presentation layer.
// Pure sim lives in physics.js (no DOM, no Three.js). This file owns
// rendering, input, audio, game feel and the screen stack.
import * as THREE from 'three';
import {
  VERSION, ARENAS, arenaById, createRun, startRun, generateEndlessArena,
  toggle, step, padsLit, allLit, liveScore, rankFor, recordBest,
  recordEndlessBest, isArenaUnlocked,
  defaultSave, parseSave, serializeSave,
  FEEDBACK, clamp, mulberry32, SCORE, polarityName,
} from './physics.js';

const SAVE_KEY = 'neon-magnet-save-v1';
const $ = (id) => document.getElementById(id);

let save;
try {
  save = parseSave(localStorage.getItem(SAVE_KEY) || '');
} catch {
  save = defaultSave();
}
function persistSave() {
  try { localStorage.setItem(SAVE_KEY, serializeSave(save)); } catch { /* private mode */ }
}
const settings = save.settings;

const params = new URLSearchParams(location.search);
const urlArena = Number(params.get('arena') || 0);
const urlUnlock = params.get('unlock') === '1';
const urlSeed = Number(params.get('seed') || 0);
const urlEndless = params.get('endless') === '1';
const urlDepth = Number(params.get('depth') || 0);

// ------------------------------------------------------------------ state
const state = {
  phase: 'menu', // 'menu' | 'playing' | 'paused' | 'complete' | 'gameover'
  screenStack: ['menu'],
  arenaId: 1,
  run: null,
  demoRun: null,
  demoStep: 0,
  timeScale: 1,
  hitStopUntil: 0,
  trauma: 0,
  flashT: 0,
  lastDenied: null,
  autopilot: false,
  readyTimer: 0,
  selectedArena: 1,
  seedCounter: 1,
  mode: 'campaign', // 'campaign' | 'endless' (M4)
  endless: { seed: 1, depth: 1, totalScore: 0, cleared: 0 },
};
const fxCounts = { toggle: 0, pad: 0, gatelocked: 0, gate: 0, gateopen: 0, pit: 0, respawn: 0, clear: 0, gameover: 0, denied: 0 };

function currentArena() {
  const run = activeRun();
  return run ? run.arena : arenaById(1);
}
function activeRun() {
  return state.phase === 'menu' ? state.demoRun : state.run;
}
function nextSeed() {
  state.seedCounter += 1;
  return (urlSeed > 0 ? urlSeed : 1000 + state.seedCounter * 37) >>> 0;
}

// ------------------------------------------------------------------ audio
let audioCtx = null;
let masterGain = null;
let musicOn = settings.music !== false;
let musicPlaying = false;
let musicTimer = null;
let nextNoteTime = 0;
let musicStep = 0;

function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = (settings.volume ?? 60) / 100 * 0.9;
    masterGain.connect(audioCtx.destination);
  } catch { audioCtx = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null, delay = 0) {
  if (!audioCtx || settings.sfx === false || settings.muted) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
function playSfx(name, polarity = 0) {
  if (!audioCtx) return;
  switch (name) {
    case 'toggle':
      // Polarity is audible without looking: attract rises, repel
      // falls, off clicks flat — so cycling through REPEL to OFF is
      // never a surprise knockback you didn't hear coming (M3).
      if (polarity === 1) tone(520, 0.10, 'square', 0.10, 880);
      else if (polarity === -1) tone(880, 0.10, 'square', 0.10, 440);
      else tone(440, 0.06, 'square', 0.08);
      break;
    case 'pad': tone(880, 0.16, 'sine', 0.2); tone(1320, 0.22, 'sine', 0.14, null, 0.05); break;
    case 'gateopen': [659, 880, 1174].forEach((f, i) => tone(f, 0.20, 'triangle', 0.16, null, i * 0.07)); break;
    case 'respawn': tone(330, 0.12, 'sine', 0.12, 660); break;
    case 'denied': tone(140, 0.14, 'square', 0.12, 90); break;
    case 'pit': tone(420, 0.35, 'sawtooth', 0.14, 70); break;
    case 'clear': [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.18, null, i * 0.09)); break;
    case 'gameover': [392, 311, 233, 155].forEach((f, i) => tone(f, 0.26, 'triangle', 0.16, null, i * 0.12)); break;
    default: break;
  }
}
const SCALE = [0, 3, 5, 7, 10, 12, 15];
function musicLift() {
  const run = activeRun();
  if (!run) return 0;
  return Math.min(4, padsLit(run));
}
function scheduleMusic() {
  if (!audioCtx || !musicPlaying) return;
  const lift = musicLift();
  while (nextNoteTime < audioCtx.currentTime + 0.25) {
    const beat = 60 / 112;
    const stepIdx = musicStep % 16;
    const root = 110; // A2
    if (stepIdx % 4 === 0) {
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = lift >= 2 && stepIdx === 8 ? root * 2 : root;
      g.gain.setValueAtTime(0.10, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 1.8);
      osc.connect(g); g.connect(masterGain);
      osc.start(t0); osc.stop(t0 + beat * 1.9);
    }
    if (stepIdx === 0) {
      const padNotes = lift >= 1 ? [0, 3, 7, 10] : [0, 3, 7];
      for (const semis of padNotes) {
        const t0 = nextNoteTime;
        const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = root * 2 * Math.pow(2, semis / 12);
        g.gain.setValueAtTime(0.035, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 8);
        osc.connect(g); g.connect(masterGain);
        osc.start(t0); osc.stop(t0 + beat * 8.1);
      }
    }
    const density = stepIdx % Math.max(1, 5 - lift) === 0;
    if (density && stepIdx % 2 === 0) {
      const semis = SCALE[(musicStep * 3 + lift) % SCALE.length] + (lift >= 3 ? 12 : 0);
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = root * 4 * Math.pow(2, semis / 12);
      g.gain.setValueAtTime(0.05, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + beat * 0.9);
      osc.connect(g); g.connect(masterGain);
      osc.start(t0); osc.stop(t0 + beat);
    }
    nextNoteTime += beat / 2;
    musicStep += 1;
  }
}
function startMusic() {
  ensureAudio();
  if (!audioCtx || !musicOn || musicPlaying) return;
  musicPlaying = true;
  nextNoteTime = audioCtx.currentTime + 0.05;
  musicTimer = setInterval(scheduleMusic, 80);
}
function stopMusic() {
  musicPlaying = false;
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
}
function audioInfo() {
  return {
    hasAudio: !!audioCtx,
    musicOn,
    musicPlaying,
    lift: musicLift(),
    muted: !!settings.muted,
  };
}

// ------------------------------------------------------------------ three setup
let renderer = null;
let scene = null;
let camera = null;
let arenaGroup = null;
let orbMesh = null;
let orbRing = null;
let orbTrail = null;
let pylonVisuals = [];
let padVisuals = [];
let gateVisual = null;
let dprCap = 2;
let particleScale = 1;
const cameraTarget = new THREE.Vector3(0, 0, 0.4);
const cameraPos = new THREE.Vector3(0, 12.5, 11.5);
const camOffset = new THREE.Vector3();
let webglOk = true;
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();

function arenaToWorld(x, y, h = 0) {
  // Arena coords (x: -6..6, y: 0..18 gate..spawn) -> group-local
  // world coords: x stays, arena y becomes z (gate far from camera).
  return new THREE.Vector3(x, h, y - 9);
}

function initThree() {
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    webglOk = false;
    $('webgl-error').classList.remove('hidden');
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  $('game-container').appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (state.phase === 'playing') pauseGame();
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => { onResize(); });
  // Click/tap a pylon in 3D to toggle it (buttons + keys also work).
  renderer.domElement.addEventListener('pointerdown', onCanvasPointer);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050514);
  scene.fog = new THREE.Fog(0x050514, 26, 60);
  camera = new THREE.PerspectiveCamera(50, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 120);
  camera.position.copy(cameraPos);
  camera.lookAt(cameraTarget);

  const hemi = new THREE.HemisphereLight(0x8fd8ff, 0x1a0a3a, 0.95);
  scene.add(hemi);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
  dirLight.position.set(4, 12, 6);
  scene.add(dirLight);
  const rim = new THREE.PointLight(0x22e6ff, 50, 45);
  rim.position.set(0, 5, -6);
  scene.add(rim);

  // starfield backdrop
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(400 * 3);
  for (let i = 0; i < 400; i++) {
    const r = 34 + Math.random() * 20;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.6 - 4;
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x8fd8ff, size: 0.14, transparent: true, opacity: 0.8 }));
  scene.add(stars);

  arenaGroup = new THREE.Group();
  arenaGroup.rotation.x = -0.16; // tilt the far end away — reads as a real arena
  scene.add(arenaGroup);

  initParticles();
  window.addEventListener('resize', onResize);
  onResize();
}

function onCanvasPointer(e) {
  if (state.phase !== 'playing' || !state.run || !camera) return;
  pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const meshes = [];
  for (const v of pylonVisuals) { meshes.push(v.post); meshes.push(v.top); }
  const hits = raycaster.intersectObjects(meshes, false);
  if (hits.length > 0) {
    const idx = hits[0].object.userData.pylonIndex;
    if (typeof idx === 'number') doToggle(idx);
  }
}

function onResize() {
  if (!renderer || !camera) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
  camera.updateProjectionMatrix();
  frameCamera(currentArena());
}

// Frame the whole arena: landscape fits by height, portrait by width.
// M5 polish: portrait uses a tighter width margin and a steeper
// (more top-down) rig so the arena stretches taller on screen and
// the vertical bands shrink; in the menu (landscape) the rig shifts
// so the live demo sits in the free space right of the panel
// instead of hiding half behind it.
function frameCamera(arena) {
  if (!camera) return;
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const portrait = aspect < 1;
  const needH = (9.6 / tanHalfV); // arena half-length 9 + margin
  const needW = ((portrait ? 6.3 : 6.6) / (tanHalfV * Math.max(0.3, aspect)));
  const dist = Math.max(needH, needW) * 1.02;
  if (portrait) {
    cameraPos.set(0, dist * 0.80, dist * 0.52 + 2.2);
  } else {
    cameraPos.set(0, dist * 0.72, dist * 0.62 + 2.2);
  }
  cameraTarget.set(0, 0, 0.6);
  if (state.phase === 'menu' && !portrait) {
    // Panel hugs the left ~40% in landscape; aim left of centre so
    // the demo arena renders right of centre, fully visible.
    cameraTarget.x = -2.4;
    cameraPos.x = -2.4;
  }
}
function arenaSpanFrac() {
  if (!camera) return 0;
  const left = worldToScreen(-6, 0, 0);
  const right = worldToScreen(6, 0, 0);
  return Math.abs(right.x - left.x) / Math.max(1, window.innerWidth);
}

// ------------------------------------------------------------------ particles
const P_MAX = 300;
const pPos = new Float32Array(P_MAX * 3);
const pCol = new Float32Array(P_MAX * 3);
const pVel = new Float32Array(P_MAX * 3);
const pLife = new Float32Array(P_MAX);
let pGeo = null;
let pCursor = 0;
function initParticles() {
  pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const mat = new THREE.PointsMaterial({ size: 0.15, vertexColors: true, transparent: true, opacity: 0.95 });
  const pts = new THREE.Points(pGeo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  for (let i = 0; i < P_MAX; i++) pPos[i * 3 + 1] = -100;
}
function spawnParticles(x, y, z, hex, n, spread = 1.6, up = 2.4) {
  if (!pGeo) return;
  const c = new THREE.Color(hex);
  const count = Math.max(1, Math.round(n * particleScale));
  for (let k = 0; k < count; k++) {
    const idx = pCursor; pCursor = (pCursor + 1) % P_MAX;
    pPos[idx * 3] = x; pPos[idx * 3 + 1] = y; pPos[idx * 3 + 2] = z;
    pVel[idx * 3] = (Math.random() - 0.5) * spread * 2;
    pVel[idx * 3 + 1] = Math.random() * up;
    pVel[idx * 3 + 2] = (Math.random() - 0.5) * spread * 2;
    pCol[idx * 3] = c.r; pCol[idx * 3 + 1] = c.g; pCol[idx * 3 + 2] = c.b;
    pLife[idx] = 0.5 + Math.random() * 0.5;
  }
}
function updateParticles(dt) {
  if (!pGeo) return;
  for (let i = 0; i < P_MAX; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt;
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -100; continue; }
    pVel[i * 3 + 1] -= 3.5 * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}
function particlesAlive() {
  let n = 0;
  for (let i = 0; i < P_MAX; i++) if (pLife[i] > 0) n++;
  return n;
}

// ------------------------------------------------------------------ feel
function addTrauma(amount) { state.trauma = clamp(state.trauma + amount, 0, 1); }
function hitStop(dur) {
  if (dur <= 0) return;
  state.hitStopUntil = performance.now() + dur * 1000;
}
function flashScreen(strength) {
  if (settings.flash === false) return;
  state.flashT = Math.max(state.flashT, strength);
}
function worldToScreen(x, y, z) {
  const v = new THREE.Vector3(x, y, z);
  if (arenaGroup) arenaGroup.localToWorld(v);
  v.project(camera);
  return {
    x: (v.x * 0.5 + 0.5) * window.innerWidth,
    y: (-v.y * 0.5 + 0.5) * window.innerHeight,
  };
}
function scorePop(text, screenX, screenY) {
  const el = document.createElement('div');
  el.className = 'pop';
  el.textContent = text;
  el.style.left = screenX + 'px';
  el.style.top = screenY + 'px';
  $('pops').appendChild(el);
  setTimeout(() => el.remove(), 1250);
}
let toastTimer = null;
function toast(msg, seconds = 2.2) {
  const el = $('hud-toast');
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), seconds * 1000);
}
function hideToast() {
  $('hud-toast').classList.remove('show');
}
function feedback(event, worldPos = null, popText = null, polarity = 0) {
  const tier = FEEDBACK[event] || FEEDBACK.denied;
  fxCounts[event] = (fxCounts[event] || 0) + 1;
  playSfx(tier.sfx, polarity);
  addTrauma(tier.trauma);
  hitStop(tier.hitStop);
  if (tier.flash > 0) flashScreen(tier.flash);
  if (worldPos && tier.particles > 0) {
    const accent = currentArena().accent;
    spawnParticles(worldPos.x, worldPos.y + 0.4, worldPos.z, accent, tier.particles);
  }
  if (popText && worldPos) {
    const s = worldToScreen(worldPos.x, worldPos.y + 0.8, worldPos.z);
    scorePop(popText, s.x, s.y);
  }
}
function feelInfo() {
  const shakeSetting = (settings.shake ?? 100) / 100;
  const run = activeRun();
  let fieldBeamsActive = 0;
  if (run) for (const p of run.polarities) if (p !== 0) fieldBeamsActive++;
  return {
    trauma: state.trauma,
    shakeSetting,
    shakeAmp: state.trauma * state.trauma * shakeSetting,
    timeScale: performance.now() < state.hitStopUntil ? 0.05 : 1,
    flashT: state.flashT,
    flashEnabled: settings.flash !== false,
    fxCounts: { ...fxCounts },
    particlesAlive: particlesAlive(),
    fieldBeamsActive,
    beaconsVisible: padVisuals.filter((v) => v.beacon && v.beacon.material.opacity > 0.05).length,
    coreSpeed: run ? Math.hypot(run.orb.vx, run.orb.vy) : 0,
  };
}

// ------------------------------------------------------------------ arena scene
function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
  group.clear();
}

const POL_COLORS = { attract: 0x22e6ff, repel: 0xff3df0, off: 0x3a4a6a };

function numberSprite(n) {
  const canvas = document.createElement('canvas');
  canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(5,5,20,0.85)';
  ctx.beginPath(); ctx.arc(64, 64, 52, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#eaf6ff'; ctx.lineWidth = 6; ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 64, 68);
  const tex = new THREE.CanvasTexture(canvas);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  spr.scale.set(0.9, 0.9, 1);
  return spr;
}

function buildArenaScene(arena) {
  if (!arenaGroup) return;
  disposeGroup(arenaGroup);
  pylonVisuals = [];
  padVisuals = [];
  gateVisual = null;
  const accent = new THREE.Color(arena.accent);

  // arena floor
  const bed = new THREE.Mesh(
    new THREE.BoxGeometry(12.6, 0.35, 18.6),
    new THREE.MeshStandardMaterial({ color: 0x0d1440, emissive: 0x081030, roughness: 0.4, metalness: 0.3 }),
  );
  bed.position.set(0, -0.18, 0);
  arenaGroup.add(bed);
  const bedEdge = new THREE.LineSegments(
    new THREE.EdgesGeometry(bed.geometry),
    new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.9 }),
  );
  bedEdge.position.copy(bed.position);
  arenaGroup.add(bedEdge);
  // floor grid lines for speed read
  const gridMat = new THREE.LineBasicMaterial({ color: 0x2a4a8a, transparent: true, opacity: 0.5 });
  const gridPts = [];
  for (let gx = -4; gx <= 4; gx += 2) gridPts.push(new THREE.Vector3(gx, 0.01, -9), new THREE.Vector3(gx, 0.01, 9));
  for (let gz = -7; gz <= 7; gz += 2) gridPts.push(new THREE.Vector3(-6, 0.01, gz), new THREE.Vector3(6, 0.01, gz));
  const grid = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gridPts), gridMat);
  arenaGroup.add(grid);

  // walls as glowing rails
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a1450, emissive: accent, emissiveIntensity: 0.35, roughness: 0.45 });
  for (const w of arena.walls) {
    const a = arenaToWorld(w.x1, w.y1, 0.22);
    const b = arenaToWorld(w.x2, w.y2, 0.22);
    const len = a.distanceTo(b);
    if (len < 0.01) continue;
    const geo = new THREE.BoxGeometry(len, 0.44, 0.16);
    const mesh = new THREE.Mesh(geo, wallMat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    arenaGroup.add(mesh);
  }
  // spawn marker
  {
    const w = arenaToWorld(arena.spawn.x, arena.spawn.y, 0);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.06, 10, 24),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.4 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(w.x, 0.05, w.z);
    arenaGroup.add(ring);
  }
  // pits: dark voids with warning rims
  for (const pit of arena.pits) {
    const w = arenaToWorld(pit.x, pit.y, 0);
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(pit.r, pit.r, 0.06, 28),
      new THREE.MeshStandardMaterial({ color: 0x010108, emissive: 0x000000, roughness: 0.9 }),
    );
    disc.position.set(w.x, 0.02, w.z);
    arenaGroup.add(disc);
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(pit.r, 0.09, 10, 32),
      new THREE.MeshStandardMaterial({ color: 0x401005, emissive: 0xff5200, emissiveIntensity: 0.9, roughness: 0.4 }),
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.set(w.x, 0.06, w.z);
    arenaGroup.add(rim);
  }
  // pylons: solid glowing posts with pulsing floor rings + number badges
  const postGeo = new THREE.CylinderGeometry(0.4, 0.48, 1.2, 18);
  const topGeo = new THREE.SphereGeometry(0.32, 16, 12);
  const ringGeo = new THREE.TorusGeometry(0.85, 0.07, 10, 28);
  arena.pylons.forEach((p, i) => {
    const w = arenaToWorld(p.x, p.y, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1a2a4a, emissive: POL_COLORS.off, emissiveIntensity: 0.5, roughness: 0.35 });
    const post = new THREE.Mesh(postGeo, mat);
    post.position.set(w.x, 0.6, w.z);
    post.userData.pylonIndex = i;
    arenaGroup.add(post);
    const topMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: POL_COLORS.off, emissiveIntensity: 0.9, roughness: 0.25 });
    const top = new THREE.Mesh(topGeo, topMat);
    top.position.set(w.x, 1.35, w.z);
    top.userData.pylonIndex = i;
    arenaGroup.add(top);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshStandardMaterial({ color: 0x111111, emissive: POL_COLORS.off, emissiveIntensity: 0.6, roughness: 0.4, transparent: true, opacity: 0.8 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(w.x, 0.05, w.z);
    arenaGroup.add(ring);
    const badge = numberSprite(i + 1);
    badge.position.set(w.x, 2.15, w.z);
    arenaGroup.add(badge);
    // Field-line visuals (M3): three flat rings that flow inward
    // for attract / outward for repel, plus a faint force beam to
    // the core showing the CURRENT pull direction (live feedback,
    // never a trajectory prediction). Hidden while off.
    const fieldRings = [];
    for (let k = 0; k < 3; k++) {
      const fr = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.035, 8, 36),
        new THREE.MeshBasicMaterial({ color: POL_COLORS.off, transparent: true, opacity: 0, depthWrite: false }),
      );
      fr.rotation.x = Math.PI / 2;
      fr.position.set(w.x, 0.12, w.z);
      arenaGroup.add(fr);
      fieldRings.push(fr);
    }
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const beam = new THREE.Line(beamGeo, new THREE.LineBasicMaterial({ color: POL_COLORS.off, transparent: true, opacity: 0 }));
    beam.frustumCulled = false;
    arenaGroup.add(beam);
    // Beam chevrons (v0.3.1): two cones ride the beam — toward the
    // pylon for attract, away for repel — so pull vs push reads by
    // MOTION, not colour alone (M3 playtest gap).
    const chevrons = [];
    for (let k = 0; k < 2; k++) {
      const ch = new THREE.Mesh(
        new THREE.ConeGeometry(0.14, 0.36, 10),
        new THREE.MeshBasicMaterial({ color: POL_COLORS.off, transparent: true, opacity: 0 }),
      );
      arenaGroup.add(ch);
      chevrons.push(ch);
    }
    pylonVisuals.push({ post, top, ring, badge, fieldRings, beam, chevrons, index: i, flashT: 0, wx: w.x, wz: w.z });
  });
  // pads: floor rings with a floating gem; lit = gold, unlit = dim cyan
  const padGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.08, 20);
  const gemGeo = new THREE.OctahedronGeometry(0.28);
  for (const pad of arena.pads) {
    const w = arenaToWorld(pad.x, pad.y, 0);
    const padMesh = new THREE.Mesh(padGeo, new THREE.MeshStandardMaterial({ color: 0x0a2a3a, emissive: 0x22e6ff, emissiveIntensity: 0.5, roughness: 0.4 }));
    padMesh.position.set(w.x, 0.04, w.z);
    arenaGroup.add(padMesh);
    const gem = new THREE.Mesh(gemGeo, new THREE.MeshStandardMaterial({ color: 0x22e6ff, emissive: 0x22e6ff, emissiveIntensity: 0.9, roughness: 0.25 }));
    gem.position.set(w.x, 0.55, w.z);
    arenaGroup.add(gem);
    // Pad beacon (M3): a tall light pillar so an unlit pad stays
    // readable even when a pylon post occludes the floor ring on
    // dense arenas. Lit pads keep a short gold beacon.
    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.30, 0.45, 3.4, 14, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }),
    );
    beacon.position.set(w.x, 1.7, w.z);
    arenaGroup.add(beacon);
    padVisuals.push({ pad: padMesh, gem, beacon, index: pad.index, popT: 0 });
  }
  // gate: upright torus over a disc
  {
    const w = arenaToWorld(arena.gate.x, arena.gate.y, 0);
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(0.7, 0.11, 12, 32),
      new THREE.MeshStandardMaterial({ color: 0x554400, emissive: 0xffdf2e, emissiveIntensity: 0.45, roughness: 0.3 }),
    );
    torus.position.set(w.x, 0.85, w.z);
    arenaGroup.add(torus);
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 0.7, 0.06, 24),
      new THREE.MeshStandardMaterial({ color: 0x332a00, emissive: 0xffdf2e, emissiveIntensity: 0.3, transparent: true, opacity: 0.5 }),
    );
    disc.position.set(w.x, 0.03, w.z);
    arenaGroup.add(disc);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.7, 3.2, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffdf2e, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }),
    );
    beam.position.set(w.x, 1.6, w.z);
    arenaGroup.add(beam);
    gateVisual = { torus, disc, beam };
  }
  // core + trail — vivid gold so it never blends into the pale pylon tops
  orbMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.35, 20, 16),
    new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffc21f, emissiveIntensity: 1.15, roughness: 0.15, metalness: 0.6 }),
  );
  arenaGroup.add(orbMesh);
  orbRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.05, 10, 32),
    new THREE.MeshStandardMaterial({ color: 0xffd23d, emissive: 0xffd23d, emissiveIntensity: 1.2, roughness: 0.3, metalness: 0.2 }),
  );
  orbRing.rotation.x = Math.PI / 2;
  arenaGroup.add(orbRing);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
  orbTrail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.55 }));
  orbTrail.frustumCulled = false;
  arenaGroup.add(orbTrail);
  frameCamera(arena);
}

const trailPts = [];
let trailSparkAcc = 0;
function syncOrbVisuals(run, t) {
  if (!orbMesh || !run) return;
  const w = arenaToWorld(run.orb.x, run.orb.y, 0.35);
  orbMesh.position.copy(w);
  if (orbRing) orbRing.position.set(w.x, 0.06, w.z);
  orbMesh.rotation.x += run.orb.vy * 0.02;
  orbMesh.rotation.z -= run.orb.vx * 0.02;
  // trail: live feedback of where the core IS (never a prediction)
  trailPts.unshift(w.clone());
  if (trailPts.length > 24) trailPts.pop();
  if (orbTrail) {
    const attr = orbTrail.geometry.attributes.position;
    for (let i = 0; i < 24; i++) {
      const p = trailPts[Math.min(i, trailPts.length - 1)] || w;
      attr.setXYZ(i, p.x, p.y, p.z);
    }
    attr.needsUpdate = true;
  }
  // Core feel (M3, presentation only): squash/stretch along the
  // velocity vector so speed reads at a glance, trail particles
  // while moving, and a white-hot ring when the core is pressed
  // against an attracting pylon (the "stuck" state is named by
  // eye — toggle away to release).
  const speed = Math.hypot(run.orb.vx, run.orb.vy);
  if (orbMesh) {
    // M5: directional stretch — elongate along the velocity axis
    // only (local +z, rotated to the travel direction) so speed
    // and heading read even in a still frame. Presentation only.
    const stretch = Math.min(0.6, speed * 0.08);
    orbMesh.scale.set(1 - stretch * 0.3, 1 - stretch * 0.55, 1 + stretch);
    if (speed > 0.01) orbMesh.rotation.y = Math.atan2(run.orb.vx, run.orb.vy);
  }
  let stuck = false;
  for (const p of run.arena.pylons) {
    if (Math.hypot(run.orb.x - p.x, run.orb.y - p.y) < 0.95 && speed < 1.2) { stuck = true; break; }
  }
  if (orbRing) {
    orbRing.material.emissive.setHex(stuck ? 0xffffff : 0xffd23d);
    orbRing.material.color.setHex(stuck ? 0xffffff : 0xffd23d);
    const rs = stuck ? 1.25 + Math.sin(t * 10) * 0.12 : 1;
    orbRing.scale.set(rs, rs, 1);
  }
  if (speed > 1.5 && state.phase === 'playing') {
    // Throttled trail sparks (presentation only; physics frozen).
    trailSparkAcc += 0.016;
    if (trailSparkAcc > 0.05) {
      trailSparkAcc = 0;
      spawnParticles(w.x, w.y, w.z, 0xffd23d, 2, 0.5, 0.8);
    }
  }
  // pylons: colour by polarity, pulsing rings, field lines
  for (const v of pylonVisuals) {
    const pol = run.polarities[v.index];
    const name = polarityName(pol);
    const hex = POL_COLORS[name];
    if (v.flashT > 0) v.flashT = Math.max(0, v.flashT - 0.016);
    const pulse = pol === 0 ? 1 : 1 + Math.sin(t * 4 + v.index * 1.3) * 0.12 + v.flashT * 0.4;
    v.ring.scale.set(pulse, pulse, 1);
    v.post.material.emissive.setHex(hex);
    v.post.material.emissiveIntensity = (pol === 0 ? 0.35 : 1.0) + v.flashT * 1.5;
    v.top.material.emissive.setHex(hex);
    v.top.material.emissiveIntensity = (pol === 0 ? 0.5 : 1.4) + v.flashT * 1.5;
    v.ring.material.emissive.setHex(hex);
    v.ring.material.emissiveIntensity = pol === 0 ? 0.3 : 0.9;
    v.top.position.y = 1.35 + Math.sin(t * 2.5 + v.index) * 0.05;
    // Field rings flow with the polarity; beam shows current pull.
    const ramp = run.ramp ? run.ramp[v.index] : 1;
    for (let k = 0; k < v.fieldRings.length; k++) {
      const fr = v.fieldRings[k];
      if (pol === 0) { fr.material.opacity = 0; continue; }
      const phase = ((t * 0.9 + k / 3 + v.index * 0.17) % 1 + 1) % 1;
      const r = pol === 1 ? 2.6 - phase * 1.7 : 0.9 + phase * 1.7;
      fr.scale.set(r, r, 1);
      fr.material.color.setHex(hex);
      fr.material.opacity = (pol === 1 ? phase : 1 - phase) * 0.55 * ramp;
    }
    if (v.beam) {
      const attr = v.beam.geometry.attributes.position;
      attr.setXYZ(0, v.wx, 0.9, v.wz);
      attr.setXYZ(1, w.x, w.y, w.z);
      attr.needsUpdate = true;
      v.beam.material.color.setHex(hex);
      v.beam.material.opacity = pol === 0 ? 0 : 0.35 * ramp;
    }
    if (v.chevrons) {
      const from = new THREE.Vector3(v.wx, 0.9, v.wz);
      const dir = new THREE.Vector3().subVectors(w, from);
      const len = dir.length() || 1;
      dir.normalize();
      for (let k = 0; k < v.chevrons.length; k++) {
        const ch = v.chevrons[k];
        if (pol === 0 || len < 1.2) { ch.material.opacity = 0; continue; }
        // Attract: chevrons flow core->pylon; repel: pylon->core.
        let phase = ((t * 1.4 + k * 0.5 + v.index * 0.23) % 1 + 1) % 1;
        if (pol === 1) phase = 1 - phase;
        ch.position.copy(from).addScaledVector(dir, 0.6 + phase * (len - 1.2));
        const aim = pol === 1 ? dir.clone().negate() : dir;
        ch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aim);
        ch.material.color.setHex(hex);
        ch.material.opacity = 0.85 * ramp;
      }
    }
  }
  // pads: lit = gold + raised gem
  for (const v of padVisuals) {
    const lit = (run.litMask & (1 << v.index)) !== 0;
    if (v.popT > 0) v.popT = Math.max(0, v.popT - 0.016);
    const pop = 1 + v.popT * 0.8;
    v.gem.scale.set(pop, pop, pop);
    v.gem.rotation.y = t * 2 + v.index;
    v.gem.position.y = (lit ? 0.8 : 0.55) + Math.sin(t * 3 + v.index * 1.7) * 0.06;
    v.gem.material.emissive.setHex(lit ? 0xffdf2e : 0x22e6ff);
    v.gem.material.color.setHex(lit ? 0xffdf2e : 0x22e6ff);
    v.gem.material.emissiveIntensity = lit ? 1.6 : 0.9;
    v.pad.material.emissive.setHex(lit ? 0xffdf2e : 0x22e6ff);
    v.pad.material.emissiveIntensity = lit ? 1.1 : 0.4 + Math.sin(t * 4 + v.index) * 0.12;
    if (v.beacon) {
      v.beacon.material.color.setHex(lit ? 0xffdf2e : 0x22e6ff);
      v.beacon.material.opacity = lit ? 0.12 : 0.24 + Math.sin(t * 3 + v.index * 1.4) * 0.07;
      v.beacon.scale.y = lit ? 0.45 : 1;
      v.beacon.position.y = lit ? 0.77 : 1.7;
    }
  }
  // gate pulses when open
  if (gateVisual) {
    const open = allLit(run);
    const s = 1 + Math.sin(t * 3) * 0.06;
    gateVisual.torus.scale.set(s, s, s);
    gateVisual.torus.material.emissiveIntensity = open ? 1.5 + Math.sin(t * 5) * 0.35 : 0.45;
    gateVisual.disc.material.opacity = open ? 0.6 : 0.25;
    gateVisual.beam.material.opacity = open ? 0.42 + Math.sin(t * 4) * 0.10 : 0;
  }
}

// ------------------------------------------------------------------ decision bot
// The attract-mode / autopilot brain: the same routing bot the test
// harness uses. Reads public sim state, acts only through toggle().
// Every 0.12s of sim time it picks the (pylon, polarity) whose
// predicted accel best matches the desired accel toward the nearest
// unlit pad (or the gate), with wall-gap waypoints, pit avoidance,
// a coast deadband and switch commitment.
function segIntersects(p, q, w) {
  const d1x = q.x - p.x, d1y = q.y - p.y;
  const d2x = w.x2 - w.x1, d2y = w.y2 - w.y1;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-9) return false;
  const t = ((w.x1 - p.x) * d2y - (w.y1 - p.y) * d2x) / denom;
  const u = ((w.x1 - p.x) * d1y - (w.y1 - p.y) * d1x) / denom;
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98;
}
function botTarget(run) {
  const orb = run.orb;
  let target = null;
  if (allLit(run)) {
    target = run.arena.gate;
  } else {
    let bestD = Infinity;
    for (const pad of run.arena.pads) {
      if (run.litMask & (1 << pad.index)) continue;
      const d = Math.hypot(pad.x - orb.x, pad.y - orb.y);
      if (d < bestD) { bestD = d; target = pad; }
    }
  }
  for (const w of run.arena.walls) {
    const isShell =
      (w.x1 === -6 && w.y1 === 0 && w.x2 === -6 && w.y2 === 18) ||
      (w.x1 === 6 && w.y1 === 0 && w.x2 === 6 && w.y2 === 18) ||
      (w.y1 === 0 && w.y2 === 0) ||
      (w.y1 === 18 && w.y2 === 18);
    if (isShell) continue;
    if (segIntersects(orb, target, w)) {
      const mid = { x: (w.x1 + w.x2) / 2, y: (w.y1 + w.y2) / 2 };
      const ends = [{ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }]
        .filter((e) => Math.abs(e.x) < 5.9 && e.y > 0.1 && e.y < 17.9);
      if (ends.length === 0) continue;
      let best = null;
      let bestCost = Infinity;
      for (const e of ends) {
        const cost = Math.hypot(e.x - orb.x, e.y - orb.y) + Math.hypot(e.x - target.x, e.y - target.y);
        if (cost < bestCost) { bestCost = cost; best = e; }
      }
      // Exit point diagonally past the gap end (along the wall AND
      // across to the target's side) so the core rounds the corner;
      // once across the wall line, head for the real target. (M2 —
      // mirrors tests/bot.js.)
      const dx = best.x - mid.x, dy = best.y - mid.y;
      const len = Math.hypot(dx, dy) || 1;
      const ax = dx / len, ay = dy / len;
      let nx = -ay, ny = ax;
      if ((target.x - best.x) * nx + (target.y - best.y) * ny < 0) { nx = -nx; ny = -ny; }
      if ((orb.x - mid.x) * nx + (orb.y - mid.y) * ny > 0) return target;
      const gap = { x: best.x + ax * 1.3 + nx * 1.3, y: best.y + ay * 1.3 + ny * 1.3 };
      if (Math.hypot(orb.x - gap.x, orb.y - gap.y) < 0.9) return target;
      return gap;
    }
  }
  return target;
}
function botSetPolarity(run, index, polarity) {
  let guard = 0;
  while (run.polarities[index] !== polarity && guard < 4) {
    toggle(run, index);
    guard++;
  }
}
const botState = {
  nextAct: 0,
  commit: { index: -1, pol: 0, until: -1 },
  stuckSince: -1,
  lastPos: { x: 0, y: 0 },
  unstickUntil: -1,
  unstickIndex: -1,
};
function botReset() {
  botState.nextAct = 0;
  botState.commit = { index: -1, pol: 0, until: -1 };
  botState.stuckSince = -1;
  botState.unstickUntil = -1;
  botState.unstickIndex = -1;
}
function botTick(run) {
  if (!run || run.phase !== 'playing') return;
  if (run.time < botState.nextAct) return;
  botState.nextAct = run.time + 0.12;
  const orb = run.orb;
  const target = botTarget(run);
  const distToTarget = Math.hypot(target.x - orb.x, target.y - orb.y);
  let dvx = (target.x - orb.x) * 1.2;
  let dvy = (target.y - orb.y) * 1.2;
  const dvLen = Math.hypot(dvx, dvy);
  if (dvLen > 6) { dvx = (dvx / dvLen) * 6; dvy = (dvy / dvLen) * 6; }
  let dax = (dvx - orb.vx) * 2.0;
  let day = (dvy - orb.vy) * 2.0;
  for (const pit of run.arena.pits) {
    const px = orb.x + orb.vx * 0.6;
    const py = orb.y + orb.vy * 0.6;
    const dNow = Math.hypot(orb.x - pit.x, orb.y - pit.y);
    const dFut = Math.hypot(px - pit.x, py - pit.y);
    const d = Math.min(dNow, dFut);
    if (d < pit.r + 2.0) {
      const away = 20 * (1 - Math.max(0, d - pit.r) / 2.0);
      const ux = (orb.x - pit.x) / (dNow || 1);
      const uy = (orb.y - pit.y) / (dNow || 1);
      dax += ux * away;
      day += uy * away;
    }
  }
  const moved = Math.hypot(orb.x - botState.lastPos.x, orb.y - botState.lastPos.y);
  if (moved < 0.05 && distToTarget > 0.7 && Math.hypot(orb.vx, orb.vy) < 0.6) {
    if (botState.stuckSince < 0) botState.stuckSince = run.time;
    if (run.time - botState.stuckSince > 1.0 && run.time >= botState.unstickUntil) {
      let bestI = -1; let bestD = Infinity;
      run.arena.pylons.forEach((p, i) => {
        const d = Math.hypot(p.x - orb.x, p.y - orb.y);
        if (d < bestD) { bestD = d; bestI = i; }
      });
      botState.unstickIndex = bestI;
      botState.unstickUntil = run.time + 0.6;
      botState.stuckSince = -1;
    }
  } else {
    botState.stuckSince = -1;
  }
  botState.lastPos = { x: orb.x, y: orb.y };
  if (run.time < botState.unstickUntil && botState.unstickIndex >= 0) {
    run.arena.pylons.forEach((_, i) => botSetPolarity(run, i, i === botState.unstickIndex ? -1 : 0));
    botState.commit = { index: botState.unstickIndex, pol: -1, until: botState.unstickUntil };
  } else if (Math.hypot(dax, day) < 1.0 && Math.hypot(orb.vx, orb.vy) > 0.4) {
    run.arena.pylons.forEach((_, i) => botSetPolarity(run, i, 0));
    botState.commit = { index: -1, pol: 0, until: run.time + 0.2 };
  } else {
    let bestI = -1; let bestPol = 0; let bestErr = Infinity;
    run.arena.pylons.forEach((p, i) => {
      const dx = p.x - orb.x, dy = p.y - orb.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist, uy = dy / dist;
      const mag = Math.min(30, 40 / Math.pow(Math.max(dist, 1.0), 1.5));
      if (dist > 0.95) {
        const errA = Math.hypot(ux * mag - dax, uy * mag - day);
        if (errA < bestErr) { bestErr = errA; bestI = i; bestPol = 1; }
      }
      const errR = Math.hypot(-ux * mag - dax, -uy * mag - day);
      if (errR < bestErr) { bestErr = errR; bestI = i; bestPol = -1; }
    });
    if (botState.commit.index >= 0 && run.time < botState.commit.until &&
        (bestI !== botState.commit.index || bestPol !== botState.commit.pol)) {
      bestI = botState.commit.index;
      bestPol = botState.commit.pol;
    } else {
      botState.commit = { index: bestI, pol: bestPol, until: run.time + 0.25 };
    }
    run.arena.pylons.forEach((_, i) => botSetPolarity(run, i, i === bestI ? bestPol : 0));
  }
}

// ------------------------------------------------------------------ screens (stack)
const SCREENS = ['menu', 'arenas', 'howto', 'settings', 'complete', 'gameover', 'pause'];
function showScreen(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  const playing = id === null;
  $('hud').classList.toggle('hidden', !playing);
  $('pylon-controls').classList.toggle('hidden', !playing);
}
function pushScreen(id, focusId) {
  state.screenStack.push(id);
  showScreen(id);
  if (focusId && $(focusId)) $(focusId).focus();
}
function popScreen(focusId) {
  state.screenStack.pop();
  const top = state.screenStack[state.screenStack.length - 1] || null;
  showScreen(top);
  if (focusId && $(focusId)) $(focusId).focus();
  return top;
}
function resetScreens(top) {
  state.screenStack = top ? [top] : [];
  showScreen(top);
}

// ------------------------------------------------------------------ HUD
function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
let lastHudLit = -1;
let lastHudCharges = -1;
function updateHud() {
  const run = state.run;
  if (!run) return;
  const arena = run.arena;
  $('hud-arena').textContent = state.mode === 'endless'
    ? `Endless Magnet · Depth ${state.endless.depth}`
    : `Arena ${arena.id} — ${arena.name}`;
  $('hud-time').textContent = fmtTime(run.time);
  // Current run state only, never a stale max (Tide lesson). In
  // endless the HUD shows the run total so far plus this depth's
  // live score — the same number the end screens bank.
  const banked = state.mode === 'endless' ? state.endless.totalScore : 0;
  $('hud-score').textContent = 'Score ' + (banked + liveScore(run));
  const litNow = padsLit(run);
  const padsEl = $('hud-pads');
  padsEl.textContent = `Pads ${litNow}/${arena.pads.length}`;
  if (litNow > lastHudLit && lastHudLit >= 0) {
    padsEl.classList.remove('pulse');
    void padsEl.offsetWidth;
    padsEl.classList.add('pulse');
  }
  lastHudLit = litNow;
  if (run.chargesLeft !== lastHudCharges) {
    const lostCharge = lastHudCharges >= 0 && run.chargesLeft < lastHudCharges;
    lastHudCharges = run.chargesLeft;
    const pips = $('hud-charges-pips');
    pips.innerHTML = '';
    for (let i = 0; i < arena.charges; i++) {
      const pip = document.createElement('span');
      pip.className = 'ball-pip' + (i < run.chargesLeft ? '' : ' spent');
      pips.appendChild(pip);
    }
    if (lostCharge) {
      const wrap = $('hud-charges');
      wrap.classList.remove('charge-lost');
      void wrap.offsetWidth;
      wrap.classList.add('charge-lost');
    }
  }
  const gateEl = $('hud-gate');
  const open = allLit(run);
  gateEl.textContent = open ? 'Gate OPEN — route in!' : 'Gate locked';
  gateEl.classList.toggle('open', open);
  syncPylonButtons();
}

// Pylon toggle buttons, one per pylon in the current arena.
function buildPylonButtons(arena) {
  const bar = $('pylon-controls');
  bar.innerHTML = '';
  arena.pylons.forEach((p, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'touch-btn pylon-btn pol-off';
    btn.id = 'btn-pylon-' + i;
    btn.setAttribute('aria-label', 'Toggle pylon ' + (i + 1));
    btn.innerHTML = `<span class="pylon-num">${i + 1}</span><span class="pylon-pol">OFF</span>`;
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.classList.add('flash');
      setTimeout(() => btn.classList.remove('flash'), 120);
      doToggle(i);
    });
    bar.appendChild(btn);
  });
}
function syncPylonButtons() {
  const run = state.run;
  if (!run) return;
  run.arena.pylons.forEach((_, i) => {
    const btn = $('btn-pylon-' + i);
    if (!btn) return;
    const name = polarityName(run.polarities[i]);
    btn.classList.toggle('pol-attract', name === 'attract');
    btn.classList.toggle('pol-repel', name === 'repel');
    btn.classList.toggle('pol-off', name === 'off');
    const label = btn.querySelector('.pylon-pol');
    if (label) label.textContent = name.toUpperCase();
  });
}

// ------------------------------------------------------------------ flow
function startArena(id) {
  const arena = arenaById(id);
  if (!arena) return;
  state.mode = 'campaign';
  $('btn-next').textContent = 'Next Arena';
  $('btn-replay').textContent = 'Play Again';
  $('btn-retry').textContent = 'Try Again';
  state.arenaId = id;
  state.selectedArena = id;
  lastHudLit = -1;
  lastHudCharges = -1;
  state.run = startRun(id, nextSeed());
  state.lastDenied = null;
  state.readyTimer = 0.6;
  state.phase = 'playing';
  botReset();
  trailPts.length = 0;
  resetScreens(null);
  buildArenaScene(arena);
  buildPylonButtons(arena);
  updateHud();
  ensureAudio();
  startMusic();
  toast(arena.hint, 3);
}
// M4: Endless Magnet — seeded scaling depths. One fail ends the
// run; the total score and cleared-depth count bank into the
// endless bests. Restarting a depth regenerates the identical
// arena (same seed + depth), so a retry is always fair.
function depthWord(n) { return n === 1 ? 'depth' : 'depths'; }
function startEndless(seed) {
  state.mode = 'endless';
  state.endless = {
    seed: (Number.isInteger(seed) && seed > 0 ? seed : nextSeed()) >>> 0,
    depth: 1,
    totalScore: 0,
    cleared: 0,
  };
  loadEndlessDepth(1);
}
function loadEndlessDepth(depth) {
  const arena = generateEndlessArena(state.endless.seed, depth);
  state.endless.depth = depth;
  lastHudLit = -1;
  lastHudCharges = -1;
  state.run = createRun(arena, state.endless.seed);
  state.lastDenied = null;
  state.readyTimer = 0.6;
  state.phase = 'playing';
  botReset();
  trailPts.length = 0;
  resetScreens(null);
  buildArenaScene(arena);
  buildPylonButtons(arena);
  updateHud();
  ensureAudio();
  startMusic();
  toast(arena.hint, 3);
}
function bankEndlessBest() {
  recordEndlessBest(save, state.endless.cleared, state.endless.totalScore);
  persistSave();
}
function restartCurrent() {
  if (state.mode === 'endless') {
    if (state.phase === 'complete') loadEndlessDepth(state.endless.depth + 1);
    else if (state.phase === 'gameover') startEndless(state.endless.seed);
    else loadEndlessDepth(state.endless.depth);
  } else {
    startArena(state.arenaId);
  }
}
function startDemo() {
  state.demoRun = startRun(1, 7);
  state.demoStep = 0;
  botReset();
  trailPts.length = 0;
  buildArenaScene(arenaById(1));
}
function quitToMenu() {
  // Banking first: quitting mid-depth still keeps the endless
  // total (cleared depths + pads lit on the unfinished depth).
  if (state.mode === 'endless' && state.run && state.run.phase === 'playing') {
    recordEndlessBest(save, state.endless.cleared, state.endless.totalScore + state.run.score);
    persistSave();
  }
  hideToast();
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  state.phase = 'menu';
  state.autopilot = false;
  // M5: Play must agree with the "Next up" hint — default the
  // selection to the next uncleared arena on return to the menu
  // (the player can still pick any unlocked card to override).
  state.selectedArena = nextUnclearedId();
  resetScreens('menu');
  renderArenaCards();
  updateMenuLines();
  startDemo();
  $('btn-play').focus();
}
function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  pushScreen('pause', 'btn-resume');
}
function resumeGame() {
  if (state.phase !== 'paused') return;
  state.phase = 'playing';
  popScreen();
  showScreen(null);
}
function onRunEnd() {
  hideToast();
  const run = state.run;
  const arena = run.arena;
  const endless = state.mode === 'endless';
  if (run.phase === 'won') {
    if (endless) {
      // Bank the depth, then reuse the complete screen as the
      // depth-cleared beat (rank badge included — ranks work on
      // endless arenas via their par score/time).
      if (state.endless.depth > state.endless.cleared) {
        state.endless.totalScore += run.score;
        state.endless.cleared = state.endless.depth;
      }
      bankEndlessBest();
      state.phase = 'complete';
      $('complete-title').textContent = `Depth ${state.endless.depth} Cleared`;
      $('complete-score').textContent = 'Score ' + run.score;
      const p = run.scoreParts || { play: run.score, charges: 0, time: 0 };
      $('complete-parts').textContent = `Play ${p.play} + Charges ${p.charges} + Time ${p.time} = ${run.score}`;
      $('complete-detail').textContent = `Depth ${state.endless.depth} cleared in ${fmtTime(run.time)} with ${run.chargesLeft} charge${run.chargesLeft === 1 ? '' : 's'} to spare · Endless total ${state.endless.totalScore}`;
      $('complete-best').textContent = save.endless.bestScore > 0
        ? `Endless best: ${save.endless.bestDepth} ${depthWord(save.endless.bestDepth)} · ${save.endless.bestScore} pts` : '';
      const rank = rankFor(run);
      const rankEl = $('complete-rank');
      rankEl.textContent = rank ? `RANK ${rank}` : '';
      rankEl.className = 'complete-best complete-rank-badge' + (rank ? ` rank-${rank}` : '');
      $('complete-rank-hint').textContent = rank === 'S'
        ? ''
        : `Rank S: score ${arena.parScore} or more within ${fmtTime(arena.parTime)}.`;
      $('btn-next').classList.remove('hidden');
      $('btn-next').textContent = 'Next Depth';
      $('btn-replay').textContent = 'Restart Run';
      pushScreen('complete', 'btn-next');
      return;
    }
    recordBest(save, arena.id, { won: true, score: run.score, time: run.time, rank: rankFor(run) });
    persistSave();
    state.phase = 'complete';
    const last = arena.id >= ARENAS.length;
    $('complete-title').textContent = last ? 'All Arenas Clear' : 'Arena Cleared';
    $('complete-score').textContent = 'Score ' + run.score;
    const p = run.scoreParts || { play: run.score, charges: 0, time: 0 };
    $('complete-parts').textContent = `Play ${p.play} + Charges ${p.charges} + Time ${p.time} = ${run.score}`;
    $('complete-detail').textContent = `${arena.name} cleared in ${fmtTime(run.time)} with ${run.chargesLeft} charge${run.chargesLeft === 1 ? '' : 's'} to spare.`;
    const best = save.best[arena.id];
    $('complete-best').textContent = best ? `Best on this arena: ${best.score}` : '';
    const rank = rankFor(run);
    const rankEl = $('complete-rank');
    rankEl.textContent = rank ? `RANK ${rank}` : '';
    rankEl.className = 'complete-best complete-rank-badge' + (rank ? ` rank-${rank}` : '');
    $('complete-rank-hint').textContent = rank === 'S'
      ? ''
      : `Rank S: score ${arena.parScore} or more within ${fmtTime(arena.parTime)}.`;
    $('btn-next').classList.toggle('hidden', last);
    pushScreen('complete', last ? 'btn-replay' : 'btn-next');
  } else if (endless) {
    state.endless.totalScore += run.score; // pads banked on the loss
    bankEndlessBest();
    state.phase = 'gameover';
    $('gameover-title').textContent = 'Endless Run Over';
    $('gameover-detail').textContent = `Out of charges on depth ${state.endless.depth}. ${state.endless.cleared} ${depthWord(state.endless.cleared)} cleared · Total score ${state.endless.totalScore}.`;
    $('gameover-best').textContent = `Endless best: ${save.endless.bestDepth} ${depthWord(save.endless.bestDepth)} · ${save.endless.bestScore} pts`;
    $('btn-retry').textContent = 'New Run';
    pushScreen('gameover', 'btn-retry');
  } else {
    recordBest(save, arena.id, { won: false, score: run.score, time: run.time, rank: null });
    persistSave();
    state.phase = 'gameover';
    $('gameover-title').textContent = 'Arena Failed';
    $('gameover-detail').textContent = `Out of charges on ${arena.name}. You lit ${padsLit(run)} of ${arena.pads.length} pads and scored ${run.score}.`;
    const best = save.best[arena.id];
    $('gameover-best').textContent = best ? `Best on this arena: ${best.score}` : '';
    pushScreen('gameover', 'btn-retry');
  }
}

// ------------------------------------------------------------------ arena cards / menu lines
function arenaCard(arena) {
  const unlocked = urlUnlock || isArenaUnlocked(save, arena.id);
  const best = save.best[arena.id];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'track-card' + (arena.id === state.selectedArena ? ' selected' : '');
  btn.disabled = !unlocked;
  const rankBadge = best && best.rank ? `<span class="tc-rank rank-${best.rank}">RANK ${best.rank}</span>` : '';
  btn.innerHTML = unlocked
    ? `<span class="tc-name">${arena.id}. ${arena.name}${rankBadge}</span>` +
      `<span class="tc-meta">${arena.pads.length} pads · ${arena.charges} charges · par ${arena.parScore}</span>` +
      `<span class="tc-best">${best ? 'Best ' + best.score : 'Not cleared yet'}</span>`
    : `<span class="tc-name">${arena.id}. ${arena.name}</span><span class="tc-meta">Locked — clear arena ${arena.id - 1} first</span>`;
  btn.addEventListener('click', () => {
    if (!unlocked) return;
    state.selectedArena = arena.id;
    renderArenaCards();
    updatePlayLabel();
    $('arena-hint').textContent = arena.hint;
    $('arenas-hint').textContent = arena.hint;
    playSfx('toggle');
  });
  btn.addEventListener('dblclick', () => { if (unlocked) startArena(arena.id); });
  return btn;
}
function renderArenaCards() {
  const strip = $('arena-select');
  const grid = $('arena-grid');
  strip.innerHTML = '';
  grid.innerHTML = '';
  for (const a of ARENAS) {
    strip.appendChild(arenaCard(a));
    grid.appendChild(arenaCard(a));
  }
  const sel = arenaById(state.selectedArena);
  if (sel) {
    $('arena-hint').textContent = sel.hint;
    $('arenas-hint').textContent = sel.hint;
  }
}
function nextUnclearedId() {
  const next = ARENAS.find((a) => !(save.best[a.id] && save.best[a.id].rank));
  return next ? next.id : ARENAS.length;
}
function updatePlayLabel() {
  const sel = arenaById(state.selectedArena);
  $('btn-play').textContent = sel ? `Play — Arena ${sel.id}` : 'Play';
}
function updateMenuLines() {
  const cleared = ARENAS.filter((a) => save.best[a.id] && save.best[a.id].rank).length;
  const ranks = { S: 0, A: 0, B: 0 };
  for (const a of ARENAS) {
    const r = save.best[a.id] && save.best[a.id].rank;
    if (r) ranks[r] += 1;
  }
  $('menu-best').textContent = cleared > 0
    ? `${cleared} of ${ARENAS.length} arenas cleared · Ranks S×${ranks.S} A×${ranks.A} B×${ranks.B}`
    : '';
  const next = ARENAS.find((a) => !(save.best[a.id] && save.best[a.id].rank));
  $('menu-hint').textContent = next ? `Next up: Arena ${next.id} — ${next.name}` : 'Every arena cleared. Chase the S ranks!';
  $('menu-endless-best').textContent = save.endless && save.endless.bestScore > 0
    ? `Endless best: ${save.endless.bestDepth} ${depthWord(save.endless.bestDepth)} · ${save.endless.bestScore} pts` : '';
  updatePlayLabel();
}

// ------------------------------------------------------------------ input
const DENIED_TEXT = {
  badindex: 'No pylon there.',
  over: 'Arena over — restart to play again.',
};
function doToggle(index) {
  const run = state.run;
  if (!run || state.phase !== 'playing') return;
  const out = toggle(run, index);
  if (out === 'badindex' || out === 'over') {
    state.lastDenied = out;
    toast(DENIED_TEXT[out] || 'Toggle denied.', 1.6);
  }
  drainEvents(run);
}
function drainEvents(run) {
  if (!run) return;
  // Snapshot + clear first: one bad event can never wedge the frame loop
  // (a wedged drain would freeze the core visual mid-arena).
  const pending = run.events.splice(0, run.events.length);
  for (const e of pending) {
    try {
    const w = arenaToWorld(e.x ?? run.orb.x, e.y ?? run.orb.y, 0.35);
    switch (e.type) {
      case 'toggle': {
        feedback('toggle', w, null, e.polarity ?? 0);
        const v = pylonVisuals[e.index];
        if (v) v.flashT = 1;
        break;
      }
      case 'pad': {
        feedback('pad', w, '+500');
        const v = padVisuals[e.index];
        if (v) v.popT = 1;
        if (allLit(run)) {
          // Gate-open is its own beat (M3): arpeggio + flash +
          // burst at the gate, not just a toast.
          const gw = arenaToWorld(run.arena.gate.x, run.arena.gate.y, 0.35);
          feedback('gateopen', gw, 'GATE OPEN');
          toast('All pads lit — route the core into the gate!', 2.6);
        }
        break;
      }
      case 'gatelocked':
        feedback('gatelocked', w);
        toast(`Gate locked — ${e.lit}/${e.total} pads lit.`, 2);
        break;
      case 'gate':
        feedback('gate', w, '+1000');
        break;
      case 'pit':
        feedback('pit', w, 'VOID!');
        toast(e.chargesLeft > 0 ? `Void pit! ${e.chargesLeft} charge${e.chargesLeft === 1 ? '' : 's'} left — core back at spawn.` : 'Void pit — last charge gone.', 2.2);
        break;
      case 'respawn':
        feedback('respawn', w);
        trailPts.length = 0; // no streak across the arena from the pit
        break;
      case 'clear':
        feedback('clear', w, state.mode === 'endless' ? 'DEPTH CLEAR' : 'ARENA CLEAR');
        break;
      case 'gameover':
        feedback('gameover', w);
        break;
      case 'denied':
        feedback('denied', w);
        state.lastDenied = e.reason;
        break;
      default: break;
    }
    } catch (err) { /* one bad event must never wedge the loop */ }
  }
}

// ------------------------------------------------------------------ settings wiring
function applySettings() {
  document.body.classList.toggle('text-large', settings.textSize === 'large');
  document.body.classList.toggle('text-xlarge', settings.textSize === 'xlarge');
  document.body.classList.toggle('high-contrast', !!settings.contrast);
  document.body.classList.toggle('reduce-flashing', settings.flash === false);
  $('volume-range').value = settings.volume ?? 60;
  $('volume-value').textContent = (settings.volume ?? 60) + '%';
  $('shake-range').value = settings.shake ?? 100;
  $('shake-value').textContent = (settings.shake ?? 100) + '%';
  $('shake-range-pause').value = settings.shake ?? 100;
  $('shake-value-pause').textContent = (settings.shake ?? 100) + '%';
  $('music-toggle').checked = settings.music !== false;
  $('sfx-toggle').checked = settings.sfx !== false;
  $('reduce-flashing').checked = settings.flash === false;
  $('text-size-select').value = settings.textSize || 'normal';
  $('high-contrast-toggle').checked = !!settings.contrast;
  const muteLabel = settings.muted ? 'Sound: Off' : 'Sound: On';
  $('btn-mute-menu').textContent = muteLabel;
  $('btn-mute-hud').textContent = muteLabel;
  $('btn-mute-pause').textContent = muteLabel;
  if (masterGain) masterGain.gain.value = (settings.volume ?? 60) / 100 * 0.9;
}
function setMuted(muted) {
  settings.muted = muted;
  persistSave();
  applySettings();
}
function wireSettings() {
  $('volume-range').addEventListener('input', (e) => {
    settings.volume = Number(e.target.value);
    persistSave();
    applySettings();
  });
  const shakeHandler = (e) => {
    settings.shake = Number(e.target.value);
    persistSave();
    applySettings();
  };
  $('shake-range').addEventListener('input', shakeHandler);
  $('shake-range-pause').addEventListener('input', shakeHandler);
  $('music-toggle').addEventListener('change', (e) => {
    settings.music = e.target.checked;
    musicOn = settings.music;
    persistSave();
    if (musicOn) startMusic(); else stopMusic();
  });
  $('sfx-toggle').addEventListener('change', (e) => {
    settings.sfx = e.target.checked;
    persistSave();
  });
  $('reduce-flashing').addEventListener('change', (e) => {
    settings.flash = !e.target.checked;
    persistSave();
    applySettings();
  });
  $('text-size-select').addEventListener('change', (e) => {
    settings.textSize = e.target.value;
    persistSave();
    applySettings();
  });
  $('high-contrast-toggle').addEventListener('change', (e) => {
    settings.contrast = e.target.checked;
    persistSave();
    applySettings();
  });
  const muteHandler = () => { ensureAudio(); setMuted(!settings.muted); };
  $('btn-mute-menu').addEventListener('click', muteHandler);
  $('btn-mute-hud').addEventListener('click', muteHandler);
  $('btn-mute-pause').addEventListener('click', muteHandler);
}

// ------------------------------------------------------------------ fps guard
let fpsValue = 60;
let lowFpsStreak = 0;
let fpsFrames = 0;
let fpsTime = 0;
function triggerFpsGuard() {
  if (dprCap > 1) {
    dprCap = Math.max(1, dprCap - 0.5);
    particleScale = Math.max(0.35, particleScale - 0.3);
    onResize();
    updatePerfLine();
  }
}
function fpsInfo() {
  return { fps: Math.round(fpsValue), dprCap, guardActive: dprCap < 2, particleScale };
}
function updatePerfLine() {
  $('perf-line').textContent = `Performance: ${Math.round(fpsValue)} fps · render scale ${dprCap.toFixed(2).replace(/\.?0+$/, '')}x`;
}

// ------------------------------------------------------------------ main loop
let lastFrame = performance.now();
let elapsed = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const rawDt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  fpsFrames += 1;
  fpsTime += rawDt;
  if (fpsTime >= 0.5) {
    fpsValue = fpsFrames / fpsTime;
    fpsFrames = 0;
    fpsTime = 0;
    if (fpsValue < 28) {
      lowFpsStreak += 1;
      if (lowFpsStreak >= 3) { triggerFpsGuard(); lowFpsStreak = 0; }
    } else {
      lowFpsStreak = 0;
    }
    updatePerfLine();
  }
  const inHitStop = now < state.hitStopUntil;
  const dt = inHitStop ? rawDt * 0.05 : rawDt;
  elapsed += dt;
  // trauma decay uses real time so shake settles during hit-stop
  state.trauma = Math.max(0, state.trauma - rawDt * 1.6);
  if (state.flashT > 0) {
    state.flashT = Math.max(0, state.flashT - rawDt * 2.2);
    $('hit-flash').style.opacity = String(state.flashT);
  }

  if (state.phase === 'menu' && state.demoRun) {
    const demo = state.demoRun;
    if (demo.phase === 'won' || demo.phase === 'lost') {
      state.demoRun = startRun(1, nextSeed());
      botReset();
    } else {
      botTick(demo);
      step(demo, dt);
      state.demoStep += 1;
      demo.events.length = 0;
    }
    syncOrbVisuals(state.demoRun, elapsed);
  } else if (state.phase === 'playing' && state.run) {
    const run = state.run;
    if (state.readyTimer > 0) state.readyTimer -= rawDt;
    if (state.autopilot) {
      // Autopilot plays at 4x so test runs finish in reasonable time.
      for (let i = 0; i < 4; i++) {
        botTick(run);
        step(run, dt);
        if (run.phase === 'won' || run.phase === 'lost') break;
      }
    } else {
      step(run, dt);
    }
    drainEvents(run);
    syncOrbVisuals(run, elapsed);
    updateHud();
    if ((run.phase === 'won' || run.phase === 'lost') && state.phase === 'playing') {
      onRunEnd();
    }
  } else if (state.run) {
    syncOrbVisuals(state.run, elapsed);
  }

  updateParticles(dt);
  // camera: fixed framing + trauma shake on a visual offset only
  if (camera) {
    const shakeSetting = (settings.shake ?? 100) / 100;
    const amp = state.trauma * state.trauma * shakeSetting * 0.5;
    camOffset.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, 0);
    camera.position.copy(cameraPos).add(camOffset);
    camera.lookAt(cameraTarget);
  }
  if (renderer && scene && camera) renderer.render(scene, camera);
}

// ------------------------------------------------------------------ wiring
function press(id, fn) {
  $(id).addEventListener('click', () => { ensureAudio(); playSfx('toggle'); fn(); });
}
function wireUi() {
  press('btn-play', () => startArena(state.selectedArena));
  press('btn-endless', () => startEndless());
  press('btn-arenas', () => { renderArenaCards(); pushScreen('arenas', 'btn-arenas-back'); });
  press('btn-arenas-back', () => popScreen('btn-play'));
  press('btn-howto', () => pushScreen('howto', 'btn-howto-close'));
  press('btn-howto-close', () => popScreen('btn-play'));
  press('btn-settings', () => pushScreen('settings', 'btn-settings-close'));
  press('btn-settings-close', () => popScreen('btn-play'));
  press('btn-pause', () => pauseGame());
  press('btn-resume', () => resumeGame());
  press('btn-restart', () => { resumeGame(); restartCurrent(); });
  press('btn-quit', () => quitToMenu());
  press('btn-next', () => {
    if (state.mode === 'endless') loadEndlessDepth(state.endless.depth + 1);
    else startArena(Math.min(ARENAS.length, state.arenaId + 1));
  });
  press('btn-replay', () => {
    if (state.mode === 'endless') startEndless(state.endless.seed);
    else startArena(state.arenaId);
  });
  press('btn-menu-complete', () => quitToMenu());
  press('btn-retry', () => {
    if (state.mode === 'endless') startEndless(state.endless.seed);
    else startArena(state.arenaId);
  });
  press('btn-menu-over', () => quitToMenu());

  document.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (key === 'escape') {
      if (state.phase === 'paused') { resumeGame(); return; }
      if (state.screenStack.length > 1) { popScreen('btn-play'); return; }
      if (state.phase === 'playing') { pauseGame(); return; }
      return;
    }
    if (state.phase === 'paused' && key === 'enter') { resumeGame(); return; }
    // R restarts the current arena from play and from the
    // complete / game-over screens.
    if (key === 'r' && (state.phase === 'playing' || state.phase === 'complete' || state.phase === 'gameover')) {
      restartCurrent();
      return;
    }
    if (state.phase !== 'playing') return;
    if (key >= '1' && key <= '6') { e.preventDefault(); doToggle(Number(key) - 1); }
    else if (key === 'r') { restartCurrent(); }
    else if (key === 'p') { pauseGame(); }
    else if (key === 'm') { setMuted(!settings.muted); }
  });
  document.addEventListener('pointerdown', () => ensureAudio(), { once: true });
}

// ------------------------------------------------------------------ test hooks
function info() {
  const run = activeRun();
  const orbW = run ? arenaToWorld(run.orb.x, run.orb.y, 0.35) : null;
  const screen = orbW && camera ? worldToScreen(orbW.x, orbW.y, orbW.z) : { x: 0, y: 0 };
  return {
    version: VERSION,
    phase: state.phase,
    arenaId: run ? run.arena.id : state.arenaId,
    runPhase: run ? run.phase : null,
    orb: run ? { x: run.orb.x, y: run.orb.y, vx: run.orb.vx, vy: run.orb.vy } : null,
    orbScreen: screen,
    polarities: run ? [...run.polarities] : [],
    chargesLeft: run ? run.chargesLeft : 0,
    lit: run ? padsLit(run) : 0,
    total: run ? run.arena.pads.length : 0,
    allLit: run ? allLit(run) : false,
    score: run ? liveScore(run) : 0,
    time: run ? run.time : 0,
    lastDenied: state.lastDenied,
    demoStep: state.demoStep,
    arenaSpanFrac: arenaSpanFrac(),
    autopilot: state.autopilot,
    mode: state.mode,
    depth: state.mode === 'endless' ? state.endless.depth : null,
    endlessTotal: state.mode === 'endless' ? state.endless.totalScore : null,
    endlessBest: save.endless ? { ...save.endless } : null,
  };
}

window.__game = {
  version: VERSION,
  arenas: ARENAS,
  get state() { return { phase: state.phase, arenaId: state.arenaId, run: state.run, screenStack: [...state.screenStack] }; },
  get save() { return save; },
  get dprCap() { return dprCap; },
  info,
  toggle: (i) => doToggle(i),
  startArena: (id) => startArena(id),
  startEndless: (seed) => startEndless(seed),
  endlessInfo: () => ({
    seed: state.endless.seed,
    depth: state.endless.depth,
    totalScore: state.endless.totalScore,
    cleared: state.endless.cleared,
    best: save.endless ? { ...save.endless } : null,
  }),
  autopilot: (on) => { state.autopilot = !!on; },
  pause: () => pauseGame(),
  resume: () => resumeGame(),
  quitToMenu: () => quitToMenu(),
  feel: feelInfo,
  audio: audioInfo,
  fps: fpsInfo,
  triggerFpsGuard,
  setShake: (v) => { settings.shake = Math.round(v * 100); persistSave(); applySettings(); },
  setFlash: (on) => { settings.flash = !!on; persistSave(); applySettings(); },
  setMusic: (on) => { settings.music = !!on; musicOn = !!on; persistSave(); if (on) startMusic(); else stopMusic(); },
  setTextSize: (v) => { settings.textSize = v; persistSave(); applySettings(); },
  setContrast: (on) => { settings.contrast = !!on; persistSave(); applySettings(); },
};

// ------------------------------------------------------------------ boot
initThree();
applySettings();
wireSettings();
wireUi();
state.selectedArena = nextUnclearedId();
renderArenaCards();
updateMenuLines();
if (urlEndless) {
  // Playtest path (not in the player UI): ?endless=1&seed=N&depth=N
  startEndless(urlSeed > 0 ? urlSeed : undefined);
  if (urlDepth > 1) loadEndlessDepth(urlDepth);
} else if (urlArena >= 1 && urlArena <= ARENAS.length) {
  startArena(urlArena);
} else {
  resetScreens('menu');
  startDemo();
}
requestAnimationFrame(loop);
