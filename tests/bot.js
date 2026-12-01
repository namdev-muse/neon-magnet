// Neon Magnet v0.4.0 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Decision bot (reads core pos/vel + lit mask through the public
//    sim state, acts only through toggle() with real routing
//    decisions) clears all 12 arenas on seeds 1/7/42.
//  - Difficulty curve: mean decision-bot clear time strictly
//    increases arena by arena (M2 gate).
//  - No-input bot (never toggles) never clears: the core never
//    moves, so magnets are provably the only force.
//  - Random-toggle bot (random pylon every 0.5s, 20 seeds per
//    arena) clears 0/20 on every arena: polarity routing is the
//    skill, flailing is not.
//  - Spam-one-pylon bots (same pylon every 0.25s, 10 seeds) fail
//    every arena: one pylon cannot tour every pad + the gate.
//  - Spam-all is reported for honesty (not a hard gate).
import {
  ARENAS, startRun, createRun, generateEndlessArena, toggle, step, padsLit, allLit, mulberry32, clamp,
} from '../physics.js';

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

// ---------------------------------------------------------------- decision bot
// Every 0.12s: target = nearest unlit pad else gate; desiredVel =
// clamp(target-pos)*1.2 capped; desiredAccel = (desiredVel-vel)*2.0;
// for each pylon compute attract/repel unit vectors from the core;
// pick (pylon, polarity) maximizing dot(dir, desiredAccel); set
// that pylon to that polarity (toggle until it matches), all
// others off. Pit-avoidance and wall-waypoint overrides on top.
function segIntersects(p, q, w) {
  // Does segment p->q cross wall segment w?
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
  // Wall waypoint: if a wall blocks the straight line, aim just
  // beyond a GAP end of the blocking wall (an end that does not
  // touch the arena boundary — a boundary end is sealed, not a gap).
  for (const w of run.arena.walls) {
    // skip the 4 outer shell walls (they bound the arena, never block
    // interior routes) — matched exactly, since interior walls may
    // also start on the boundary.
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
      // Aim at an exit point diagonally past the gap end (along the
      // wall AND across to the target's side), so the core rounds
      // the corner instead of pressing the wall face. Once the core
      // is on the target's side of the wall line, head for the real
      // target — never re-target the gap from past the corner.
      // (M2: the along-wall-only gap point made the bot oscillate at
      // gap thresholds on multi-wall arenas.)
      const dx = best.x - mid.x, dy = best.y - mid.y;
      const len = Math.hypot(dx, dy) || 1;
      const ax = dx / len, ay = dy / len; // along-wall, toward gap end
      let nx = -ay, ny = ax; // wall normal
      if ((target.x - best.x) * nx + (target.y - best.y) * ny < 0) { nx = -nx; ny = -ny; } // toward target side
      if ((orb.x - mid.x) * nx + (orb.y - mid.y) * ny > 0) return target;
      const gap = { x: best.x + ax * 1.3 + nx * 1.3, y: best.y + ay * 1.3 + ny * 1.3 };
      if (Math.hypot(orb.x - gap.x, orb.y - gap.y) < 0.9) return target;
      return gap;
    }
  }
  return target;
}

function setPolarity(run, index, polarity) {
  // toggle() cycles off->attract->repel->off; call until it matches.
  let guard = 0;
  while (run.polarities[index] !== polarity && guard < 4) {
    toggle(run, index);
    guard++;
  }
}

function decisionBot(run, maxTime = 400) {
  const DT = 1 / 60;
  let toggles = 0;
  let nextAct = 0;
  let commit = { index: -1, pol: 0, until: -1 };
  let stuckSince = -1;
  let lastPos = { x: run.orb.x, y: run.orb.y };
  let unstickUntil = -1;
  let unstickIndex = -1;
  while (run.phase !== 'won' && run.phase !== 'lost' && run.time < maxTime) {
    if (run.time >= nextAct) {
      nextAct = run.time + 0.12;
      const orb = run.orb;
      const target = botTarget(run);
      const distToTarget = Math.hypot(target.x - orb.x, target.y - orb.y);
      // Desired velocity toward the target, capped for control.
      let dvx = (target.x - orb.x) * 1.2;
      let dvy = (target.y - orb.y) * 1.2;
      const dvLen = Math.hypot(dvx, dvy);
      const DV_CAP = 6;
      if (dvLen > DV_CAP) { dvx = (dvx / dvLen) * DV_CAP; dvy = (dvy / dvLen) * DV_CAP; }
      let dax = (dvx - orb.vx) * 2.0;
      let day = (dvy - orb.vy) * 2.0;
      // Pit avoidance: if the core (or its near-future position) is
      // close to a pit, add a strong away-from-pit accel.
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
      // Stuck detection: barely moved while far from target -> break free.
      const moved = Math.hypot(orb.x - lastPos.x, orb.y - lastPos.y);
      if (moved < 0.05 && distToTarget > 0.7 && Math.hypot(orb.vx, orb.vy) < 0.6) {
        if (stuckSince < 0) stuckSince = run.time;
        if (run.time - stuckSince > 1.0 && run.time >= unstickUntil) {
          // Repel from the nearest pylon to pop the core loose.
          let bestI = -1; let bestD = Infinity;
          run.arena.pylons.forEach((p, i) => {
            const d = Math.hypot(p.x - orb.x, p.y - orb.y);
            if (d < bestD) { bestD = d; bestI = i; }
          });
          unstickIndex = bestI;
          unstickUntil = run.time + 0.6;
          stuckSince = -1;
        }
      } else {
        stuckSince = -1;
      }
      lastPos = { x: orb.x, y: orb.y };

      if (run.time < unstickUntil && unstickIndex >= 0) {
        run.arena.pylons.forEach((_, i) => setPolarity(run, i, i === unstickIndex ? -1 : 0));
        commit = { index: unstickIndex, pol: -1, until: unstickUntil };
      } else if (Math.hypot(dax, day) < 1.0 && Math.hypot(orb.vx, orb.vy) > 0.4) {
        // Coast: velocity already matches the desired velocity —
        // any magnet burst would overshoot (bang-bang chatter).
        // Only with real momentum: a stopped core must act.
        run.arena.pylons.forEach((_, i) => setPolarity(run, i, 0));
        commit = { index: -1, pol: 0, until: run.time + 0.2 };
      } else {
        // Pick (pylon, polarity) whose PREDICTED accel (direction x
        // distance falloff, same formula as the sim) best matches
        // the desired accel vector. Direction-only scoring picks
        // the strongest near magnet every time and oscillates;
        // magnitude-aware scoring prefers gentle far magnets for
        // small corrections. Attracting to a pylon the core already
        // touches is useless (the solid post holds it) — skip those.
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
        // Commitment: hold the current choice briefly so the core
        // actually travels instead of chattering between polarities.
        if (commit.index >= 0 && run.time < commit.until &&
            (bestI !== commit.index || bestPol !== commit.pol)) {
          bestI = commit.index;
          bestPol = commit.pol;
        } else {
          commit = { index: bestI, pol: bestPol, until: run.time + 0.25 };
        }
        run.arena.pylons.forEach((_, i) => setPolarity(run, i, i === bestI ? bestPol : 0));
      }
      toggles++;
    }
    step(run, DT);
    run.events.length = 0;
  }
  return { phase: run.phase, time: run.time, score: run.score, chargesLeft: run.chargesLeft, lit: padsLit(run), toggles };
}

// ---------------------------------------------------------------- dumb bots
function dumbBotRun(kind, run, seed, rngSalt, maxTime = 240) {
  const DT = 1 / 60;
  const rng = mulberry32(seed * 7919 + rngSalt);
  let tick = 0;
  while (run.phase !== 'won' && run.phase !== 'lost' && run.time < maxTime) {
    if (kind === 'random' && tick % 30 === 0) {
      toggle(run, Math.floor(rng() * run.arena.pylons.length));
    }
    if (kind === 'spamOne' && tick % 15 === 0) toggle(run, seed % run.arena.pylons.length);
    if (kind === 'spamAll' && tick % 15 === 0) {
      for (let i = 0; i < run.arena.pylons.length; i++) toggle(run, i);
    }
    step(run, DT);
    run.events.length = 0;
    tick++;
  }
  return run;
}
function dumbBot(kind, arenaId, seed, maxTime = 240) {
  return dumbBotRun(kind, startRun(arenaId, seed), seed, arenaId, maxTime);
}

// ---------------------------------------------------------------- gates
const effort = [];
for (const arena of ARENAS) {
  let totalTime = 0;
  let clears = 0;
  for (const seed of [1, 7, 42]) {
    const r = decisionBot(startRun(arena.id, seed));
    check(`arena ${arena.id} ${arena.name} seed ${seed}: decision bot clears`,
      r.phase === 'won',
      `phase=${r.phase} time=${r.time.toFixed(1)} lit=${r.lit}/${arena.pads.length} chargesLeft=${r.chargesLeft}`);
    if (r.phase === 'won') {
      console.log(`    (cleared in ${r.time.toFixed(1)}s, score ${r.score}, ${r.chargesLeft} charges left)`);
      totalTime += r.time;
      clears++;
    }
  }
  effort.push(clears > 0 ? totalTime / clears : Infinity);
}
console.log('  INFO mean clear times: ' + effort.map((v, i) => `A${i + 1}=${v.toFixed(1)}s`).join(' '));
check('difficulty curve: mean decision-bot clear time strictly increases across all 12 arenas',
  effort.every((v, i) => i === 0 || v > effort[i - 1]),
  effort.map((v) => v.toFixed(1)).join(','));

for (const arena of ARENAS) {
  const idle = dumbBot('none', arena.id, 1);
  check(`arena ${arena.id}: no-input bot never clears (core never moves)`,
    idle.phase !== 'won' && padsLit(idle) === 0,
    `phase=${idle.phase} lit=${padsLit(idle)}`);
}

for (const arena of ARENAS) {
  let wins = 0;
  const SEEDS = 20;
  for (let s = 0; s < SEEDS; s++) {
    const run = dumbBot('random', arena.id, 100 + s * 13);
    if (run.phase === 'won') wins++;
  }
  check(`arena ${arena.id}: random-toggle bot clears 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

for (const arena of ARENAS) {
  let wins = 0;
  const SEEDS = 10;
  for (let s = 0; s < SEEDS; s++) {
    const run = dumbBot('spamOne', arena.id, 100 + s * 13);
    if (run.phase === 'won') wins++;
  }
  check(`arena ${arena.id}: spam-one-pylon bot fails every run (0/${SEEDS} clears)`, wins === 0, `wins=${wins}`);
}

// Reported, not gated: toggling every pylon constantly.
for (const arena of ARENAS) {
  let wins = 0;
  const SEEDS = 10;
  for (let s = 0; s < SEEDS; s++) {
    const run = dumbBot('spamAll', arena.id, 100 + s * 13);
    if (run.phase === 'won') wins++;
  }
  console.log(`  INFO arena ${arena.id}: spamAll bot cleared ${wins}/${SEEDS} (reported, not gated)`);
}

// ---------------------------------------------------------------- endless gates (M4)
// Endless Magnet: the decision bot rides deep (clears depths 1-8 on
// two seeds), the random-toggle bot fails near the start, and depth
// 8 takes measurably longer than depth 1 (scaling is real).
console.log('endless gates (M4):');
const endlessEffort = [];
for (let depth = 1; depth <= 8; depth++) {
  let totalTime = 0;
  let clears = 0;
  for (const seed of [1, 7]) {
    const arena = generateEndlessArena(seed, depth);
    const r = decisionBot(createRun(arena, seed));
    check(`endless depth ${depth} seed ${seed}: decision bot clears`,
      r.phase === 'won',
      `phase=${r.phase} time=${r.time.toFixed(1)} lit=${r.lit}/${arena.pads.length} chargesLeft=${r.chargesLeft}`);
    if (r.phase === 'won') {
      console.log(`    (cleared in ${r.time.toFixed(1)}s, score ${r.score}, ${r.chargesLeft} charges left)`);
      totalTime += r.time;
      clears++;
    }
  }
  endlessEffort.push(clears > 0 ? totalTime / clears : Infinity);
}
console.log('  INFO endless mean clear times: ' + endlessEffort.map((v, i) => `D${i + 1}=${v.toFixed(1)}s`).join(' '));
check('endless scaling: depth 8 takes longer than depth 1',
  endlessEffort[7] > endlessEffort[0],
  endlessEffort.map((v) => v.toFixed(1)).join(','));
// Loop depths (13-16 = templates 1-4 + extra void pits) must stay
// clearable too — the loop pit placement is gated, not assumed.
for (let depth = 13; depth <= 16; depth++) {
  for (const seed of [1, 7]) {
    const arena = generateEndlessArena(seed, depth);
    const r = decisionBot(createRun(arena, seed));
    check(`endless depth ${depth} seed ${seed} (loop pits): decision bot clears`,
      r.phase === 'won',
      `phase=${r.phase} time=${r.time.toFixed(1)} lit=${r.lit}/${arena.pads.length} chargesLeft=${r.chargesLeft}`);
    if (r.phase === 'won') console.log(`    (cleared in ${r.time.toFixed(1)}s, score ${r.score}, ${r.chargesLeft} charges left)`);
  }
}
{
  const idle = dumbBotRun('none', createRun(generateEndlessArena(1, 1), 1), 1, 101);
  check('endless depth 1: no-input bot never clears', idle.phase !== 'won' && padsLit(idle) === 0);
}
for (const depth of [1, 5, 8]) {
  let wins = 0;
  const SEEDS = 10;
  for (let s = 0; s < SEEDS; s++) {
    const seed = 100 + s * 13;
    const run = dumbBotRun('random', createRun(generateEndlessArena(seed, depth), seed), seed, 100 + depth);
    if (run.phase === 'won') wins++;
  }
  check(`endless depth ${depth}: random-toggle bot clears 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
