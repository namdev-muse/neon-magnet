// Neon Magnet v1.0.0 — pure simulation core (no DOM, no Three.js).
//
// A 3D neon magnetism puzzle: a metal core (orb) rests on a neon
// arena floor. Fixed magnet pylons each have a polarity: attract /
// repel / off. The player TAPS a pylon (a discrete tap, never a
// hold) to cycle its polarity off -> attract -> repel -> off.
// Magnets are the ONLY force: attract pulls the core toward the
// pylon, repel pushes it away. Guide the core over every energy
// pad to light it, then into the exit gate (locked until every pad
// is lit) to clear the arena. Void pits cost a charge and respawn
// the core at spawn (pads stay lit); lose all charges and the
// arena fails.
//
// Momentum management is the skill: attract too long and the core
// sticks to the pylon (pylons are solid posts the core settles
// against) or overshoots; repel to brake and redirect. There is
// no auto-pilot, no aim assist and no trajectory oracle: the
// core's trail is live feedback of where the core IS, never a
// preview of where it will go.
//
// Coordinates: arena units, x in [-6, 6] (west..east), y in
// [0, 18] (gate end .. spawn end). The core spawns low (y ~16.5)
// and the gate sits high (y ~1.5). Render maps (x, y) to world
// (x, 0, y).
//
// Deterministic: arenas are hand-built from fixed definitions and
// the sim has no randomness of its own, so identical
// (arena, seed, inputs) always produce identical runs.

export const VERSION = '1.0.0';

// ---------------------------------------------------------------- helpers
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function maskCount(mask) {
  let n = 0;
  let m = mask;
  while (m) { n += m & 1; m >>= 1; }
  return n;
}

// ---------------------------------------------------------------- constants
export const ARENA_W = 12;          // x in [-6, 6]
export const ARENA_H = 18;          // y in [0, 18]
export const ORB_R = 0.35;
export const MAX_SPEED = 9;         // hard core-speed cap
export const DAMPING = 1.8;         // vel *= exp(-DAMPING * dt)
export const MAGNET_STRENGTH = 40;  // accel = polarity * STRENGTH / max(dist, 1)^1.5, capped
export const MAGNET_CAP = 30;       // accel magnitude cap (units/s^2)
export const WALL_RESTITUTION = 0.4;
export const PAD_R = 0.65;
export const GATE_R = 0.95;
// A freshly toggled field spins up over this many seconds (0 -> full
// strength), so cycling a pylon through REPEL to OFF with a quick
// double-tap barely shoves the core. Part of run state: deterministic.
export const FIELD_RAMP = 0.12;
export const PYLON_R = 0.4;         // pylons are SOLID posts
export const STEP_DT = 1 / 240;     // fixed physics substep

export const SCORE = {
  pad: 500,
  gate: 1000,
  chargeBonus: 500,   // per charge remaining at clear
  timeBonusPerSec: 10,
};

// Polarity values: 0 = off, 1 = attract, -1 = repel.
// Tap cycles off -> attract -> repel -> off.
export const POLARITY = { OFF: 0, ATTRACT: 1, REPEL: -1 };
export function nextPolarity(p) {
  if (p === 0) return 1;
  if (p === 1) return -1;
  return 0;
}
export function polarityName(p) {
  return p === 1 ? 'attract' : p === -1 ? 'repel' : 'off';
}

// ---------------------------------------------------------------- arenas
// Shared shell: outer walls. Each arena adds its own pylons
// (solid magnet posts), pads (sensors to light), gate (sensor,
// locked until every pad is lit), pits (void sensors) and extra
// wall segments.
function shellWalls() {
  return [
    { x1: -6, y1: 0, x2: -6, y2: 18 },
    { x1: 6, y1: 0, x2: 6, y2: 18 },
    { x1: -6, y1: 0, x2: 6, y2: 0 },
    { x1: -6, y1: 18, x2: 6, y2: 18 },
  ];
}

function parseArena(def) {
  const walls = shellWalls().concat(def.walls || []);
  const pads = (def.pads || []).map((p, i) => ({ x: p.x, y: p.y, index: i }));
  const pylons = (def.pylons || []).map((p, i) => ({ x: p.x, y: p.y, index: i }));
  const pits = (def.pits || []).map((p) => ({ x: p.x, y: p.y, r: p.r }));
  return { ...def, walls, pads, pylons, pits };
}

export const ARENAS = [
  parseArena({
    id: 1,
    name: 'First Pull',
    hint: 'Tap a pylon to cycle it: attract (cyan) pulls the core, repel (magenta) pushes it away. Light every pad, then reach the gate.',
    accent: '#22e6ff',
    charges: 3,
    parScore: 3900,
    parTime: 90,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 1.8 },
    pylons: [
      { x: -2.8, y: 12 }, { x: 2.8, y: 12 }, { x: 0, y: 5.5 },
    ],
    pads: [
      { x: 0, y: 13.8 },   // first pad on the natural pull-up line
      { x: -2.8, y: 6.4 }, { x: 2.8, y: 6.4 },
    ],
    pits: [],
    walls: [
      // one wall with an east gap — the first routing lesson
      { x1: -6, y1: 9, x2: 2.2, y2: 9 },
    ],
  }),
  parseArena({
    id: 2,
    name: 'Cross Currents',
    hint: 'Void pits cost a charge. Route around them — the wall only opens at its gap.',
    accent: '#ff3df0',
    charges: 3,
    parScore: 4400,
    parTime: 100,
    spawn: { x: 0, y: 16.5 },
    gate: { x: -3.5, y: 1.8 },
    pylons: [
      { x: -4, y: 13 }, { x: 4, y: 13 }, { x: -4, y: 6 }, { x: 4, y: 6 }, { x: 0, y: 9.5 },
    ],
    pads: [
      { x: -3.5, y: 10 }, { x: 3.5, y: 10 }, { x: 0, y: 4.8 }, { x: -3.5, y: 13.8 },
    ],
    pits: [
      { x: 0, y: 11.5, r: 1.2 },
    ],
    walls: [
      // horizontal wall with a west gap — forces routing
      { x1: -1.5, y1: 8.2, x2: 6, y2: 8.2 },
    ],
  }),
  parseArena({
    id: 3,
    name: 'The Crown Field',
    hint: 'A ring of pylons guards the crown gate. Thread the centre gap and mind the pits.',
    accent: '#b26bff',
    charges: 3,
    parScore: 5500,
    parTime: 140,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 2.6 },   // in the gate-wall gap mouth: rolling through the gap enters
    pylons: [
      { x: -4.2, y: 12.5 }, { x: 4.2, y: 12.5 },
      { x: -4.6, y: 7.5 }, { x: 4.6, y: 7.5 },
      { x: -3.2, y: 4.2 }, { x: 3.2, y: 4.2 },
    ],
    pads: [
      { x: 0, y: 13.5 },
      { x: -3.6, y: 10.2 }, { x: 3.6, y: 10.2 },
      { x: -3.6, y: 5.8 }, { x: 3.6, y: 5.8 },
      { x: 0, y: 8.8 },
    ],
    pits: [
      { x: -1.8, y: 11.8, r: 1.3 }, { x: 1.8, y: 11.8, r: 1.3 }, { x: 0, y: 6.2, r: 1.45 },
    ],
    walls: [
      // gate wall with a centre gap
      { x1: -6, y1: 3.1, x2: -1.8, y2: 3.1 },
      { x1: 1.8, y1: 3.1, x2: 6, y2: 3.1 },
    ],
  }),
  parseArena({
    id: 4,
    name: 'Slingshot Row',
    hint: 'Two pylon rows and a centre post: slingshot across the lanes, mind the centre pits.',
    accent: '#ffb02e',
    charges: 3,
    parScore: 5600,
    parTime: 150,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 1.8 },
    pylons: [
      { x: -3.4, y: 13.5 }, { x: 3.4, y: 13.5 }, { x: -3.4, y: 7.5 }, { x: 3.4, y: 7.5 }, { x: 0, y: 9 },
    ],
    pads: [
      { x: 0, y: 15.2 }, { x: -4.6, y: 11 }, { x: 4.6, y: 11 },
      { x: -4.6, y: 4 }, { x: 4.6, y: 4 }, { x: 0, y: 3.2 },
    ],
    pits: [
      { x: 0, y: 11.6, r: 1.2 }, { x: 0, y: 7.5, r: 1.3 },
      { x: -4.6, y: 7.5, r: 1.0 }, { x: 4.6, y: 7.5, r: 1.0 },
    ],
    walls: [
      // east-gap wall across the middle
      { x1: -6, y1: 8.8, x2: 3, y2: 8.8 },
    ],
  }),
  parseArena({
    id: 5,
    name: 'Twin Wells',
    hint: 'Twin pits guard the middle lanes. Brake with repel before you drift into a well.',
    accent: '#3dff8f',
    charges: 3,
    parScore: 6000,
    parTime: 150,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 2.6 },
    pylons: [
      { x: -4.2, y: 12.5 }, { x: 4.2, y: 12.5 },
      { x: -4.6, y: 7.5 }, { x: 4.6, y: 7.5 },
      { x: -3.2, y: 4.2 }, { x: 3.2, y: 4.2 },
    ],
    pads: [
      { x: -2.2, y: 15.6 }, { x: 2.2, y: 15.6 },
      { x: -4.8, y: 11.2 }, { x: 4.8, y: 11.2 },
      { x: -4.8, y: 5 }, { x: 4.8, y: 5 },
      { x: 0, y: 3.9 },
    ],
    pits: [
      { x: 0, y: 11.2, r: 1.1 }, { x: 0, y: 7, r: 1.3 }, { x: 0, y: 8.8, r: 1.2 },
      { x: -5, y: 7.8, r: 0.9 }, { x: 5, y: 7.8, r: 0.9 },
    ],
    walls: [
      { x1: -6, y1: 3.1, x2: -1.0, y2: 3.1 },
      { x1: 1.0, y1: 3.1, x2: 6, y2: 3.1 },
    ],
  }),
  parseArena({
    id: 6,
    name: 'The Gauntlet',
    hint: 'Two staggered walls: east gap, then west gap. Work them in order.',
    accent: '#ff5d5d',
    charges: 3,
    parScore: 6100,
    parTime: 170,
    spawn: { x: 0, y: 16.5 },
    gate: { x: -4, y: 1.8 },
    pylons: [
      { x: -4, y: 14 }, { x: 4, y: 14 }, { x: 0, y: 9.5 }, { x: -4, y: 4.5 }, { x: 4, y: 4.5 },
    ],
    pads: [
      { x: -4.8, y: 16.2 }, { x: 4.8, y: 16.2 },
      { x: -4.8, y: 11.8 }, { x: 4.8, y: 11.8 },
      { x: -4.8, y: 6.8 }, { x: 4.8, y: 6.8 },
    ],
    pits: [
      { x: 0, y: 12.5, r: 1.3 }, { x: 0, y: 3.0, r: 1.05 },
    ],
    walls: [
      { x1: -6, y1: 10.8, x2: 2.5, y2: 10.8 },
      { x1: -2.5, y1: 5.8, x2: 6, y2: 5.8 },
    ],
  }),
  parseArena({
    id: 7,
    name: 'Orbit Ring',
    hint: 'Pads orbit outside the ring. Swing wide, then dive for the centre.',
    accent: '#4d7cff',
    charges: 3,
    parScore: 6300,
    parTime: 200,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 1.9 },
    pylons: [
      { x: -4.2, y: 13 }, { x: 4.2, y: 13 },
      { x: -4.6, y: 9.5 }, { x: 4.6, y: 9.5 },
      { x: -4.2, y: 6 }, { x: 4.2, y: 6 },
    ],
    pads: [
      { x: -5, y: 16 }, { x: 5, y: 16 },
      { x: -5, y: 3 }, { x: 5, y: 3 },
      { x: 0, y: 9.5 }, { x: 0, y: 13.8 }, { x: 0, y: 6.2 },
    ],
    pits: [
      { x: -3, y: 12, r: 1.0 }, { x: 3, y: 12, r: 1.0 },
      { x: -3, y: 7, r: 1.0 }, { x: 3, y: 7, r: 1.0 },
    ],
    walls: [
      { x1: -6, y1: 2.6, x2: -1.3, y2: 2.6 },
      { x1: 1.3, y1: 2.6, x2: 6, y2: 2.6 },
    ],
  }),
  parseArena({
    id: 8,
    name: 'Crossfire Deep',
    hint: 'A grid of pylons over deep lanes. Pick a lane and commit.',
    accent: '#ffe93d',
    charges: 3,
    parScore: 6400,
    parTime: 220,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 1.8 },
    pylons: [
      { x: -4, y: 14 }, { x: 0, y: 14 }, { x: 4, y: 14 },
      { x: -4, y: 8 }, { x: 0, y: 8 }, { x: 4, y: 8 },
    ],
    pads: [
      { x: -3.2, y: 11.5 }, { x: 3.2, y: 11.5 },
      { x: -4.8, y: 5 }, { x: 4.8, y: 5 },
      { x: 0, y: 3.4 }, { x: -5, y: 16.4 }, { x: 5, y: 16.4 },
    ],
    pits: [
      { x: -4.8, y: 11, r: 1.2 }, { x: 4.8, y: 11, r: 1.2 },
      { x: 0, y: 6.8, r: 1.2 }, { x: 0, y: 14.6, r: 1.0 },
    ],
    walls: [
      { x1: -6, y1: 9.8, x2: -2, y2: 9.8 },
      { x1: 2, y1: 9.8, x2: 6, y2: 9.8 },
    ],
  }),
  parseArena({
    id: 9,
    name: 'Void Garden',
    hint: 'Pads grow between pits. Short hops, soft landings — never build speed here.',
    accent: '#2effd5',
    charges: 3,
    parScore: 6500,
    parTime: 220,
    spawn: { x: 0, y: 16.5 },
    gate: { x: -5, y: 1.6 },
    pylons: [
      { x: -3.8, y: 14.5 }, { x: 3.8, y: 14.5 },
      { x: -3.8, y: 9.5 }, { x: 3.8, y: 9.5 },
      { x: 0, y: 6 }, { x: 0, y: 12 },
    ],
    pads: [
      { x: -4.8, y: 16 }, { x: 4.8, y: 16 },
      { x: -4.8, y: 10.4 }, { x: 4.8, y: 10.4 },
      { x: -4.8, y: 4 }, { x: 4.8, y: 4 }, { x: 0, y: 2.8 },
    ],
    pits: [
      { x: 0, y: 12.2, r: 1.2 }, { x: 0, y: 6.2, r: 1.4 },
      { x: -2.2, y: 13.5, r: 1.0 }, { x: 2.2, y: 13.5, r: 1.0 },
      { x: -4.8, y: 7.2, r: 1.1 }, { x: 4.8, y: 7.2, r: 1.1 },
    ],
    walls: [
      { x1: -6, y1: 8.6, x2: -2, y2: 8.6 },
      { x1: 2, y1: 8.6, x2: 6, y2: 8.6 },
    ],
  }),
  parseArena({
    id: 10,
    name: 'Serpent Bands',
    hint: 'Bands of pads above and below the wall. Cross at the east gap, then sweep the low band.',
    accent: '#ff7a3d',
    charges: 3,
    parScore: 6600,
    parTime: 260,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 4.5, y: 1.8 },
    pylons: [
      { x: -3.6, y: 14 }, { x: 3.6, y: 14 },
      { x: -3.6, y: 8.5 }, { x: 3.6, y: 8.5 },
      { x: 0, y: 10 },
    ],
    pads: [
      { x: 0, y: 15.2 },
      { x: -5.1, y: 12 }, { x: 5.1, y: 12 },
      { x: -5.1, y: 5.6 }, { x: 5.1, y: 5.6 },
      { x: -3.4, y: 2.6 }, { x: 3.4, y: 2.6 }, { x: 0, y: 4 },
    ],
    pits: [
      { x: 0, y: 12.4, r: 1.1 }, { x: 0, y: 7.8, r: 1.2 },
      { x: -5, y: 8.8, r: 0.9 }, { x: 5, y: 8.8, r: 0.9 },
    ],
    walls: [
      { x1: -6, y1: 9.2, x2: 2.5, y2: 9.2 },
    ],
  }),
  parseArena({
    id: 11,
    name: 'Magnet Storm',
    hint: 'Nine pads in the storm lanes. Chain the side pylons and ride the centre gaps.',
    accent: '#c6ff3d',
    charges: 3,
    parScore: 7500,
    parTime: 260,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 2.6 },
    pylons: [
      { x: -3.8, y: 15.5 }, { x: 3.8, y: 15.5 },
      { x: -3.8, y: 10 }, { x: 3.8, y: 10 },
      { x: -3.8, y: 5 }, { x: 3.8, y: 5 },
    ],
    pads: [
      { x: -4.2, y: 14.6 }, { x: 4.2, y: 14.6 },
      { x: -4.2, y: 8.8 }, { x: 4.2, y: 8.8 },
      { x: -4.2, y: 3.8 }, { x: 4.2, y: 3.8 },
      { x: 0, y: 6.2 }, { x: -4.8, y: 6.5 }, { x: 4.8, y: 6.5 },
    ],
    pits: [
      { x: -5, y: 12, r: 0.95 }, { x: 5, y: 12, r: 0.95 },
      { x: 0, y: 1.2, r: 1.0 },
    ],
    walls: [
      { x1: -6, y1: 12.2, x2: -1.5, y2: 12.2 },
      { x1: 1.5, y1: 12.2, x2: 6, y2: 12.2 },
      { x1: -6, y1: 7.2, x2: -1.5, y2: 7.2 },
      { x1: 1.5, y1: 7.2, x2: 6, y2: 7.2 },
      { x1: -6, y1: 3.2, x2: -1.2, y2: 3.2 },
      { x1: 1.2, y1: 3.2, x2: 6, y2: 3.2 },
    ],
  }),
  parseArena({
    id: 12,
    name: 'The Apex Field',
    hint: 'Every lesson at once: ring control, pit lanes, gap threading. The apex gate waits.',
    accent: '#ff3d7a',
    charges: 3,
    parScore: 8000,
    parTime: 280,
    spawn: { x: 0, y: 16.5 },
    gate: { x: 0, y: 2.2 },
    pylons: [
      { x: -4.5, y: 13.5 }, { x: 4.5, y: 13.5 },
      { x: -4.8, y: 8.5 }, { x: 4.8, y: 8.5 },
      { x: -3.6, y: 4.2 }, { x: 3.6, y: 4.2 },
    ],
    pads: [
      { x: 0, y: 15.3 },
      { x: -5.3, y: 11.8 }, { x: 5.3, y: 11.8 },
      { x: 0, y: 10.8 }, { x: 0, y: 13 },
      { x: -5.1, y: 5.8 }, { x: 5.1, y: 5.8 },
      { x: 0, y: 5.5 },
      { x: -2.2, y: 2.4 }, { x: 2.2, y: 2.4 },
    ],
    pits: [
      { x: -2.5, y: 8.5, r: 1.15 }, { x: 2.5, y: 8.5, r: 1.15 },
    ],
    walls: [
      { x1: -6, y1: 9.5, x2: -1.5, y2: 9.5 },
      { x1: 1.5, y1: 9.5, x2: 6, y2: 9.5 },
      { x1: -6, y1: 6.8, x2: -2, y2: 6.8 },
      { x1: 2, y1: 6.8, x2: 6, y2: 6.8 },
      { x1: -6, y1: 3.2, x2: -1.2, y2: 3.2 },
      { x1: 1.2, y1: 3.2, x2: 6, y2: 3.2 },
    ],
  }),
];

export function arenaById(id) {
  return ARENAS.find((a) => a.id === id) || null;
}

// ---------------------------------------------------------------- endless
// M4: Endless Magnet — seeded scaling depths. Each depth is a
// seeded variant of one of the 12 hand-crafted campaign arenas
// (depth 1-12 ride the bot-verified difficulty curve in order;
// deeper loops replay the curve with extra void pits): the layout
// is mirror-flipped by the seed (and gains extra void pits on
// deeper loops), so depths are deterministic per (seed, depth)
// yet never identical to the campaign run. Free-form procedural layouts were tried first and
// rejected by the bot gates — generated fields kept trapping
// routing in ways the hand-tuned arenas never do (M4 tuning log) —
// so endless inherits clearability from proven layouts instead of
// hoping for it. One fail (all charges lost) ends the run; cleared
// depths + total score bank into the endless bests.
export const ENDLESS_ACCENTS = ['#22e6ff', '#ff3df0', '#b26bff', '#ffb02e', '#3dff8f', '#ff5d5d', '#4d7cff', '#ffe93d'];

export function generateEndlessArena(seed, depth) {
  const d = Math.max(1, Math.floor(depth) || 1);
  const rng = mulberry32((Math.imul((seed >>> 0) + 1, 2654435761) + Math.imul(d, 40503)) >>> 0);
  const jit = (amt) => (rng() * 2 - 1) * amt;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const loop = Math.floor((d - 1) / ARENAS.length);
  const template = ARENAS[(d - 1) % ARENAS.length];
  const mirror = rng() < 0.5 ? -1 : 1;
  const mx = (x) => x * mirror;

  // Mirror only, NO positional jitter: the campaign layouts are
  // tuned to thin bot margins (M2/M3), and even +-0.25 jitter
  // re-routes the decision bot into hover traps (M4 tuning log).
  // A mirror flip preserves every distance exactly, so a depth
  // inherits its template's verified clearability bit-for-bit.
  const spawn = { x: mx(template.spawn.x), y: template.spawn.y };
  const gate = { x: mx(template.gate.x), y: template.gate.y };
  const pylons = template.pylons.map((p) => ({ x: mx(p.x), y: p.y }));
  const pads = template.pads.map((p) => ({ x: mx(p.x), y: p.y }));
  const pits = template.pits.map((p) => ({ x: mx(p.x), y: p.y, r: p.r }));
  // Interior walls (template walls minus the shared shell), mirrored.
  const shell = shellWalls();
  const isShell = (w) => shell.some((s) => s.x1 === w.x1 && s.y1 === w.y1 && s.x2 === w.x2 && s.y2 === w.y2);
  const walls = template.walls.filter((w) => !isShell(w)).map((w) => ({
    x1: mx(w.x1), y1: w.y1, x2: mx(w.x2), y2: w.y2,
  }));
  const wallYs = [...new Set(walls.map((w) => w.y1))];
  // Deeper loops add void pits at strictly-clear spots.
  const extraPits = Math.min(3, loop);
  if (extraPits > 0) {
    const pool = [];
    for (let y = 3.5; y <= 15; y += 1.4) {
      for (let x = -4.8; x <= 4.9; x += 1.4) pool.push({ x: x + jit(0.3), y: y + jit(0.3) });
    }
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    let added = 0;
    for (const s of pool) {
      if (added >= extraPits) break;
      const r = 1.05 + rng() * 0.2;
      if (dist(s, spawn) < 3.5 || dist(s, gate) < 3.0) continue;
      if (pylons.some((p) => dist(p, s) < 2.4)) continue;
      if (pads.some((p) => dist(p, s) < r + 2.2)) continue;
      if (pits.some((p) => dist(p, s) < 3.0)) continue;
      if (wallYs.some((wy) => Math.abs(s.y - wy) < 2.0)) continue;
      pits.push({ x: clamp(s.x, -5, 5), y: clamp(s.y, 2.5, 16), r });
      added++;
    }
  }

  const arena = parseArena({
    id: 'E' + d,
    name: 'Depth ' + d,
    hint: d === 1
      ? 'Endless Magnet — clear depths to climb. One failed depth ends the run; every depth is a harder field than the last.'
      : `Endless depth ${d} — light every pad, then the gate. The deeper you go, the denser the field.`,
    accent: ENDLESS_ACCENTS[(d - 1) % ENDLESS_ACCENTS.length],
    charges: template.charges,
    parScore: template.parScore + loop * 500,
    parTime: template.parTime,
    spawn, gate, pylons, pads, pits, walls,
  });
  arena.endless = true;
  arena.seed = seed >>> 0;
  arena.depth = d;
  arena.templateId = template.id;
  return arena;
}

// ---------------------------------------------------------------- run state
export function createRun(arena, seed = 1) {
  return {
    arena,
    phase: 'playing', // 'playing' | 'won' | 'lost'
    orb: { x: arena.spawn.x, y: arena.spawn.y, vx: 0, vy: 0 },
    polarities: arena.pylons.map(() => 0),
    ramp: arena.pylons.map(() => 0),
    chargesLeft: arena.charges,
    chargesUsed: 0,
    score: 0,
    scoreParts: null,
    litMask: 0,
    time: 0,
    gateCool: 0,
    events: [],
    deniedReason: 'none',
    failReason: null,
    seed: seed >>> 0,
    rng: mulberry32(seed >>> 0),
    acc: 0,
  };
}

export function startRun(id, seed = 1) {
  const arena = arenaById(id);
  if (!arena) return null;
  return createRun(arena, seed);
}

export function padsLit(run) { return maskCount(run.litMask); }
export function allLit(run) { return padsLit(run) === run.arena.pads.length; }
export function liveScore(run) { return run ? run.score : 0; }

function pushEvent(run, type, x, y, extra = {}) {
  run.events.push({ type, x, y, ...extra });
}

function capSpeed(orb) {
  const sp = Math.hypot(orb.vx, orb.vy);
  if (sp > MAX_SPEED) {
    orb.vx = (orb.vx / sp) * MAX_SPEED;
    orb.vy = (orb.vy / sp) * MAX_SPEED;
  }
}

// ---------------------------------------------------------------- inputs
// Every input either acts or names its denial — never silence.
export function toggle(run, pylonIndex) {
  if (!run) return 'over';
  if (run.phase === 'won' || run.phase === 'lost') {
    run.deniedReason = 'over';
    pushEvent(run, 'denied', run.orb.x, run.orb.y, { reason: 'over' });
    return 'over';
  }
  if (!Number.isInteger(pylonIndex) || pylonIndex < 0 || pylonIndex >= run.arena.pylons.length) {
    run.deniedReason = 'badindex';
    pushEvent(run, 'denied', run.orb.x, run.orb.y, { reason: 'badindex' });
    return 'badindex';
  }
  const pylon = run.arena.pylons[pylonIndex];
  run.polarities[pylonIndex] = nextPolarity(run.polarities[pylonIndex]);
  run.ramp[pylonIndex] = 0; // field spins up from zero (FIELD_RAMP)
  run.deniedReason = 'none';
  pushEvent(run, 'toggle', pylon.x, pylon.y, {
    index: pylonIndex,
    polarity: run.polarities[pylonIndex],
  });
  return polarityName(run.polarities[pylonIndex]);
}

// ---------------------------------------------------------------- collisions
function collideSegment(orb, seg, radius, restitution) {
  const dx = seg.x2 - seg.x1;
  const dy = seg.y2 - seg.y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((orb.x - seg.x1) * dx + (orb.y - seg.y1) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  const cx = seg.x1 + dx * t;
  const cy = seg.y1 + dy * t;
  let nx = orb.x - cx;
  let ny = orb.y - cy;
  const dist = Math.hypot(nx, ny);
  const minDist = ORB_R + radius;
  if (dist >= minDist || dist === 0) return null;
  nx /= dist; ny /= dist;
  orb.x = cx + nx * minDist;
  orb.y = cy + ny * minDist;
  const vn = orb.vx * nx + orb.vy * ny;
  if (vn < 0) {
    orb.vx -= (1 + restitution) * vn * nx;
    orb.vy -= (1 + restitution) * vn * ny;
  }
  return { nx, ny };
}

function collideCircle(orb, cx, cy, radius, restitution) {
  let nx = orb.x - cx;
  let ny = orb.y - cy;
  const dist = Math.hypot(nx, ny);
  const minDist = ORB_R + radius;
  if (dist >= minDist || dist === 0) return null;
  nx /= dist; ny /= dist;
  orb.x = cx + nx * minDist;
  orb.y = cy + ny * minDist;
  const vn = orb.vx * nx + orb.vy * ny;
  if (vn < 0) {
    orb.vx -= (1 + restitution) * vn * nx;
    orb.vy -= (1 + restitution) * vn * ny;
  }
  return { nx, ny };
}

// ---------------------------------------------------------------- step
function finishClear(run) {
  run.phase = 'won';
  const chargeBonus = run.chargesLeft * SCORE.chargeBonus;
  const timeBonus = Math.max(0, Math.round((run.arena.parTime - run.time) * SCORE.timeBonusPerSec));
  run.scoreParts = {
    play: run.score,
    charges: chargeBonus,
    time: timeBonus,
  };
  run.score += chargeBonus + timeBonus;
  pushEvent(run, 'clear', run.arena.gate.x, run.arena.gate.y, { score: run.score });
}

function hitPit(run, pit) {
  run.chargesLeft--;
  run.chargesUsed++;
  pushEvent(run, 'pit', pit.x, pit.y, { chargesLeft: run.chargesLeft });
  if (run.chargesLeft <= 0) {
    run.phase = 'lost';
    run.failReason = 'pits';
    run.scoreParts = { play: run.score, charges: 0, time: 0 };
    pushEvent(run, 'gameover', run.orb.x, run.orb.y);
  } else {
    // Respawn at spawn with pads kept lit — only the charge is lost.
    run.orb.x = run.arena.spawn.x;
    run.orb.y = run.arena.spawn.y;
    run.orb.vx = 0;
    run.orb.vy = 0;
    run.polarities = run.arena.pylons.map(() => 0);
    run.ramp = run.arena.pylons.map(() => 0);
    pushEvent(run, 'respawn', run.orb.x, run.orb.y, { chargesLeft: run.chargesLeft });
  }
}

function substep(run, dt) {
  if (run.phase !== 'playing') return;
  const orb = run.orb;
  run.time += dt;
  if (run.gateCool > 0) run.gateCool -= dt;

  // magnet forces — the ONLY force in the arena
  let ax = 0;
  let ay = 0;
  for (let i = 0; i < run.arena.pylons.length; i++) {
    const pol = run.polarities[i];
    if (run.ramp[i] < 1) run.ramp[i] = Math.min(1, run.ramp[i] + dt / FIELD_RAMP);
    if (pol === 0) continue;
    const p = run.arena.pylons[i];
    const dx = p.x - orb.x;
    const dy = p.y - orb.y;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) continue;
    const mag = Math.min(MAGNET_CAP, MAGNET_STRENGTH / Math.pow(Math.max(dist, 1.0), 1.5)) * run.ramp[i];
    ax += (dx / dist) * pol * mag;
    ay += (dy / dist) * pol * mag;
  }
  orb.vx += ax * dt;
  orb.vy += ay * dt;
  // damping (rolling friction) — momentum bleeds off slowly
  const damp = Math.exp(-DAMPING * dt);
  orb.vx *= damp;
  orb.vy *= damp;
  capSpeed(orb);
  orb.x += orb.vx * dt;
  orb.y += orb.vy * dt;

  // walls + solid pylons
  for (const w of run.arena.walls) {
    collideSegment(orb, w, 0.06, WALL_RESTITUTION);
  }
  for (const p of run.arena.pylons) {
    collideCircle(orb, p.x, p.y, PYLON_R, WALL_RESTITUTION);
  }
  // hard clamp safety net — the core can never leave the world
  orb.x = clamp(orb.x, -6 + ORB_R, 6 - ORB_R);
  orb.y = clamp(orb.y, 0 + ORB_R, 18 - ORB_R);
  capSpeed(orb);

  // pads (sensors — light once on overlap)
  for (const pad of run.arena.pads) {
    if (run.litMask & (1 << pad.index)) continue;
    const d = Math.hypot(orb.x - pad.x, orb.y - pad.y);
    if (d < ORB_R + PAD_R) {
      run.litMask |= (1 << pad.index);
      run.score += SCORE.pad;
      pushEvent(run, 'pad', pad.x, pad.y, { index: pad.index, lit: padsLit(run) });
    }
  }
  // gate (sensor — locked until every pad is lit)
  {
    const g = run.arena.gate;
    const d = Math.hypot(orb.x - g.x, orb.y - g.y);
    if (d < ORB_R + GATE_R) {
      if (allLit(run)) {
        run.score += SCORE.gate;
        pushEvent(run, 'gate', g.x, g.y);
        finishClear(run);
        return;
      }
      if (run.gateCool <= 0) {
        run.gateCool = 1.0;
        pushEvent(run, 'gatelocked', g.x, g.y, { lit: padsLit(run), total: run.arena.pads.length });
      }
    }
  }
  // pits (void sensors — centre inside the pit costs a charge)
  for (const pit of run.arena.pits) {
    const d = Math.hypot(orb.x - pit.x, orb.y - pit.y);
    if (d < pit.r) {
      hitPit(run, pit);
      return;
    }
  }
}

export function step(run, dt) {
  if (!run) return;
  run.acc += Math.min(dt, 0.25);
  while (run.acc >= STEP_DT) {
    substep(run, STEP_DT);
    run.acc -= STEP_DT;
    if (run.phase === 'won' || run.phase === 'lost') { run.acc = 0; break; }
  }
}

export function rankFor(run) {
  if (!run || run.phase !== 'won') return null;
  if (run.score >= run.arena.parScore && run.time <= run.arena.parTime) return 'S';
  if (run.score >= run.arena.parScore * 0.7) return 'A';
  return 'B';
}

// ---------------------------------------------------------------- save
export function defaultSave() {
  return {
    version: 1,
    unlocked: 1,
    best: {},
    endless: { bestDepth: 0, bestScore: 0 }, // M4: Endless Magnet bests (depths cleared, total score)
    settings: {
      volume: 60,
      shake: 100,
      music: true,
      sfx: true,
      muted: false,
      flash: true,
      textSize: 'normal',
      contrast: false,
    },
  };
}

export function serializeSave(save) {
  return JSON.stringify(save);
}

export function parseSave(text) {
  const base = defaultSave();
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') return base;
    if (typeof data.unlocked === 'number') base.unlocked = clamp(Math.floor(data.unlocked), 1, ARENAS.length);
    if (data.best && typeof data.best === 'object') {
      for (const [k, v] of Object.entries(data.best)) {
        if (v && typeof v.score === 'number') {
          base.best[k] = { score: v.score, time: typeof v.time === 'number' ? v.time : 0, rank: ['S', 'A', 'B'].includes(v.rank) ? v.rank : null };
        }
      }
    }
    if (data.endless && typeof data.endless === 'object') {
      base.endless = {
        bestDepth: Number.isInteger(data.endless.bestDepth) && data.endless.bestDepth > 0 ? data.endless.bestDepth : 0,
        bestScore: Number.isInteger(data.endless.bestScore) && data.endless.bestScore > 0 ? data.endless.bestScore : 0,
      };
    }
    if (data.settings && typeof data.settings === 'object') {
      Object.assign(base.settings, data.settings);
    }
    return base;
  } catch {
    return base;
  }
}

export function recordBest(save, arenaId, result) {
  const prev = save.best[arenaId];
  if (!prev || result.score > prev.score) {
    save.best[arenaId] = { score: result.score, time: result.time || 0, rank: result.rank || null };
  }
  if (result.won) {
    save.unlocked = Math.max(save.unlocked, Math.min(ARENAS.length, arenaId + 1));
  }
  return save;
}

export function isArenaUnlocked(save, arenaId) {
  return arenaId <= (save.unlocked || 1);
}

// M4: bank an Endless Magnet run's cleared depths + total score
// (max-only, so banking twice — end screen, then quit — is harmless).
export function recordEndlessBest(save, depthsCleared, totalScore) {
  if (!save.endless) save.endless = { bestDepth: 0, bestScore: 0 };
  if (depthsCleared > save.endless.bestDepth) save.endless.bestDepth = depthsCleared;
  if (totalScore > save.endless.bestScore) save.endless.bestScore = totalScore;
  return save;
}

// ---------------------------------------------------------------- feedback tiers
export const FEEDBACK_TIERS = {
  small: { trauma: [0.10, 0.20], hitStop: 0 },
  medium: { trauma: [0.30, 0.50], hitStop: 0.05 },
  large: { trauma: [0.70, 1.00], hitStop: 0.12 },
};
export const FEEDBACK_LAYERS = ['sound', 'particles', 'shake', 'flash', 'pop', 'hitstop'];
export const FEEDBACK = {
  toggle: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'toggle', particles: 8, flash: 0 },
  pad: { tier: 'medium', trauma: 0.36, hitStop: 0.05, sfx: 'pad', particles: 22, flash: 0.25 },
  gatelocked: { tier: 'small', trauma: 0.14, hitStop: 0, sfx: 'denied', particles: 6, flash: 0 },
  gate: { tier: 'medium', trauma: 0.40, hitStop: 0.05, sfx: 'pad', particles: 26, flash: 0.3 },
  pit: { tier: 'medium', trauma: 0.42, hitStop: 0.05, sfx: 'pit', particles: 18, flash: 0.2 },
  respawn: { tier: 'small', trauma: 0.14, hitStop: 0, sfx: 'respawn', particles: 10, flash: 0 },
  gateopen: { tier: 'medium', trauma: 0.38, hitStop: 0.05, sfx: 'gateopen', particles: 30, flash: 0.35 },
  clear: { tier: 'large', trauma: 0.80, hitStop: 0.12, sfx: 'clear', particles: 60, flash: 0.5 },
  gameover: { tier: 'large', trauma: 0.70, hitStop: 0.10, sfx: 'gameover', particles: 30, flash: 0.3 },
  denied: { tier: 'small', trauma: 0.12, hitStop: 0, sfx: 'denied', particles: 4, flash: 0 },
};
