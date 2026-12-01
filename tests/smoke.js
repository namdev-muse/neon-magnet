// Neon Magnet v0.4.0 — smoke tests for the pure sim (physics.js).
// Run: node tests/smoke.js
import {
  VERSION, ARENAS, arenaById, createRun, startRun, generateEndlessArena,
  toggle, step, padsLit, allLit, liveScore, rankFor, SCORE,
  defaultSave, serializeSave, parseSave, recordBest, recordEndlessBest,
  isArenaUnlocked, FEEDBACK, FEEDBACK_TIERS, FEEDBACK_LAYERS,
  nextPolarity, polarityName, MAX_SPEED, ORB_R, PYLON_R,
} from '../physics.js';

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

function runSteps(run, seconds) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) step(run, 1 / 60);
  run.events.length = 0;
}

console.log('smoke: Neon Magnet ' + VERSION);
check('version is 0.4.0', VERSION === '0.4.0', VERSION);
check('12 arenas defined', ARENAS.length === 12);
check('arena ids run 1..12 in order', ARENAS.every((a, i) => a.id === i + 1),
  ARENAS.map((a) => a.id).join(','));
check('arena names are distinct', new Set(ARENAS.map((a) => a.name)).size === ARENAS.length);
check('arena accents are distinct', new Set(ARENAS.map((a) => a.accent)).size === ARENAS.length);
check('arena pars strictly increasing', ARENAS.every((a, i) => i === 0 || a.parScore > ARENAS[i - 1].parScore),
  ARENAS.map((a) => a.parScore).join(','));

for (const a of ARENAS) {
  check(`arena ${a.id} ${a.name}: has pylons, pads, gate, charges`,
    a.pylons.length >= 3 && a.pads.length >= 3 && a.gate && a.charges >= 3);
  const inside = (x, y) => x >= -6 && x <= 6 && y >= 0 && y <= 18;
  check(`arena ${a.id}: everything inside bounds`,
    inside(a.spawn.x, a.spawn.y) && inside(a.gate.x, a.gate.y) &&
    a.pylons.every((p) => inside(p.x, p.y)) && a.pads.every((p) => inside(p.x, p.y)) &&
    a.pits.every((p) => inside(p.x, p.y)));
  check(`arena ${a.id}: spawn not in a pit`,
    a.pits.every((p) => Math.hypot(a.spawn.x - p.x, a.spawn.y - p.y) > p.r));
  check(`arena ${a.id}: spawn not inside a pylon`,
    a.pylons.every((p) => Math.hypot(a.spawn.x - p.x, a.spawn.y - p.y) > ORB_R + PYLON_R));
  check(`arena ${a.id}: gate not inside a pit (reachable region)`,
    a.pits.every((p) => Math.hypot(a.gate.x - p.x, a.gate.y - p.y) > p.r));
  check(`arena ${a.id}: pads not inside pits`,
    a.pads.every((pad) => a.pits.every((p) => Math.hypot(pad.x - p.x, pad.y - p.y) > p.r)));
  const run = createRun(a, 1);
  check(`arena ${a.id}: starting state is playing, NOT won (no-input loses)`,
    run.phase === 'playing' && padsLit(run) === 0);
  check(`arena ${a.id}: core starts at rest at spawn, all pylons off`,
    run.orb.x === a.spawn.x && run.orb.y === a.spawn.y && run.orb.vx === 0 && run.orb.vy === 0 &&
    run.polarities.every((p) => p === 0));
}
check('arenaById finds arena 2', arenaById(2) && arenaById(2).id === 2);
check('arenaById returns null for a bad id', arenaById(99) === null);
check('startRun rejects unknown arena', startRun(999) === null);
check('arena 1 teaches via a pad on the pull-up line',
  ARENAS[0].pads[0].x === 0 && ARENAS[0].pads[0].y < ARENAS[0].spawn.y);

// --- toggle cycles polarity + names denials ----------------------------------
{
  check('nextPolarity cycles off->attract->repel->off',
    nextPolarity(0) === 1 && nextPolarity(1) === -1 && nextPolarity(-1) === 0);
  check('polarityName names every state',
    polarityName(0) === 'off' && polarityName(1) === 'attract' && polarityName(-1) === 'repel');
  const run = startRun(1, 1);
  check('toggle returns attract first', toggle(run, 0) === 'attract' && run.polarities[0] === 1);
  check('toggle returns repel second', toggle(run, 0) === 'repel' && run.polarities[0] === -1);
  check('toggle returns off third', toggle(run, 0) === 'off' && run.polarities[0] === 0);
  check('toggle pushes toggle events', run.events.filter((e) => e.type === 'toggle').length === 3);
  const bad = toggle(run, 99);
  check('toggle out of range is denied by name', bad === 'badindex' && run.deniedReason === 'badindex');
  const bad2 = toggle(run, -1);
  check('toggle negative index is denied by name', bad2 === 'badindex');
  const bad3 = toggle(run, 1.5);
  check('toggle non-integer index is denied by name', bad3 === 'badindex');
  check('denied toggles push denied events', run.events.filter((e) => e.type === 'denied').length >= 3);
  check('denied toggle changes no polarity', run.polarities.every((p) => p === 0));
}
{
  const run = startRun(1, 1);
  run.phase = 'won';
  const out = toggle(run, 0);
  check('toggle after the run ends is denied (named reason)', out === 'over' && run.deniedReason === 'over');
}

// --- magnet forces: attract pulls, repel pushes, off does nothing --------------
{
  const run = startRun(1, 1);
  const p = run.arena.pylons[2]; // (0, 5.5), straight above spawn
  const before = Math.hypot(run.orb.x - p.x, run.orb.y - p.y);
  toggle(run, 2); // attract
  runSteps(run, 3.0);
  const after = Math.hypot(run.orb.x - p.x, run.orb.y - p.y);
  check('attract measurably pulls the core toward the pylon', after < before - 1.0,
    `before=${before.toFixed(2)} after=${after.toFixed(2)}`);
  check('attract moves the core up-arena (toward the pylon)', run.orb.y < run.arena.spawn.y - 1.0);
}
{
  const run = startRun(1, 1);
  const p = run.arena.pylons[2];
  const before = Math.hypot(run.orb.x - p.x, run.orb.y - p.y);
  toggle(run, 2); toggle(run, 2); // repel
  runSteps(run, 2.0); // 2s: field ramp (0.12s spin-up) fully engaged
  const after = Math.hypot(run.orb.x - p.x, run.orb.y - p.y);
  check('repel pushes the core away from the pylon', after > before + 0.3,
    `before=${before.toFixed(2)} after=${after.toFixed(2)}`);
}
{
  const run = startRun(1, 1);
  runSteps(run, 2.0);
  check('off = no force (core stays exactly at spawn)',
    run.orb.x === run.arena.spawn.x && run.orb.y === run.arena.spawn.y && run.phase === 'playing');
}

// --- pads light once on overlap -------------------------------------------------
{
  const run = startRun(1, 1);
  const pad = run.arena.pads[0];
  run.orb.x = pad.x; run.orb.y = pad.y;
  runSteps(run, 0.1);
  check('pad lights on overlap', (run.litMask & (1 << pad.index)) !== 0 && padsLit(run) === 1);
  check('pad scores', run.score === SCORE.pad, `score=${run.score}`);
  const scoreAfter = run.score;
  runSteps(run, 0.5);
  check('pad lights only once (no double score)', run.score === scoreAfter && padsLit(run) === 1);
}

// --- gate: locked until all pads lit ----------------------------------------------
{
  const run = startRun(1, 1);
  const g = run.arena.gate;
  run.orb.x = g.x; run.orb.y = g.y;
  runSteps(run, 0.1);
  check('gate without all pads lit does NOT clear', run.phase === 'playing');
  // gatelocked event fired (runSteps cleared events; re-enter to check)
  run.orb.x = g.x; run.orb.y = g.y; run.gateCool = 0;
  step(run, 1 / 60);
  check('touching the locked gate names the reason (gatelocked event)',
    run.events.some((e) => e.type === 'gatelocked'));
}
{
  const run = startRun(1, 1);
  run.litMask = (1 << run.arena.pads.length) - 1;
  run.score = run.arena.pads.length * SCORE.pad;
  const g = run.arena.gate;
  run.orb.x = g.x; run.orb.y = g.y;
  runSteps(run, 0.1);
  check('gate entry with all pads lit clears the arena', run.phase === 'won', `phase=${run.phase}`);
  check('clear names its score parts', run.scoreParts && run.scoreParts.play >= SCORE.gate);
  check('score parts sum to the score',
    run.scoreParts.play + run.scoreParts.charges + run.scoreParts.time === run.score,
    JSON.stringify(run.scoreParts) + ' vs ' + run.score);
  check('clear banks a charges-remaining bonus', run.scoreParts.charges === run.chargesLeft * SCORE.chargeBonus);
  check('won run ranks S/A/B', ['S', 'A', 'B'].includes(rankFor(run)));
}

// --- pits cost a charge + respawn with pads kept ------------------------------------
{
  const run = startRun(2, 1);
  const pad = run.arena.pads[0];
  run.orb.x = pad.x; run.orb.y = pad.y;
  runSteps(run, 0.1);
  check('setup: pad lit before pit', padsLit(run) === 1);
  const pit = run.arena.pits[0];
  run.orb.x = pit.x; run.orb.y = pit.y;
  const chargesBefore = run.chargesLeft;
  runSteps(run, 0.1);
  check('pit costs a charge', run.chargesLeft === chargesBefore - 1, `charges=${run.chargesLeft}`);
  check('pit respawns the core at spawn', run.orb.x === run.arena.spawn.x && run.orb.y === run.arena.spawn.y);
  check('respawn keeps pads lit', padsLit(run) === 1);
  check('respawn resets polarities', run.polarities.every((p) => p === 0));
  check('run continues after a pit (not lost)', run.phase === 'playing');
}
{
  const run = startRun(2, 1);
  run.chargesLeft = 1;
  const pit = run.arena.pits[0];
  run.orb.x = pit.x; run.orb.y = pit.y;
  runSteps(run, 0.1);
  check('losing the last charge fails the arena', run.phase === 'lost' && run.failReason === 'pits');
}

// --- speed cap + determinism ---------------------------------------------------------
{
  const run = startRun(1, 5);
  run.orb.vx = 40; run.orb.vy = 40;
  runSteps(run, 0.1);
  check('core speed is capped', Math.hypot(run.orb.vx, run.orb.vy) <= MAX_SPEED + 0.01,
    `speed=${Math.hypot(run.orb.vx, run.orb.vy).toFixed(2)}`);
}
{
  const a = startRun(2, 42);
  const b = startRun(2, 42);
  toggle(a, 0); toggle(b, 0);
  toggle(a, 4); toggle(a, 4); toggle(b, 4); toggle(b, 4);
  runSteps(a, 3); runSteps(b, 3);
  check('sim is deterministic for identical (arena, seed, inputs)',
    a.orb.x === b.orb.x && a.orb.y === b.orb.y && a.score === b.score,
    `a=(${a.orb.x.toFixed(3)},${a.orb.y.toFixed(3)}) b=(${b.orb.x.toFixed(3)},${b.orb.y.toFixed(3)})`);
}

// --- save round-trip + unlock bookkeeping ----------------------------------------------
{
  const save = defaultSave();
  check('default save unlocks arena 1 only', isArenaUnlocked(save, 1) && !isArenaUnlocked(save, 2));
  recordBest(save, 1, { won: true, score: 9000, time: 120, rank: 'A' });
  check('recordBest banks the best score + rank', save.best[1].score === 9000 && save.best[1].rank === 'A');
  check('recordBest unlocks arena 2 on a clear', isArenaUnlocked(save, 2));
  recordBest(save, 1, { won: false, score: 100, time: 10, rank: null });
  check('a worse score never erases the best', save.best[1].score === 9000);
  const rt = parseSave(serializeSave(save));
  check('save round-trips through JSON', rt.best[1].score === 9000 && rt.unlocked === 2 && rt.best[1].rank === 'A');
  check('parseSave survives garbage', parseSave('not json').unlocked === 1);
  check('parseSave tolerates a missing settings block', parseSave('{"unlocked":2}').settings.volume === 60);
}
{
  check('liveScore starts at 0 and tolerates null', liveScore(startRun(1, 1)) === 0 && liveScore(null) === 0);
  check('rank null when not won', rankFor(startRun(1, 1)) === null);
  check('allLit false at start', allLit(startRun(1, 1)) === false);
}
{
  check('feedback bundles cover every event',
    ['toggle', 'pad', 'gatelocked', 'gate', 'gateopen', 'pit', 'respawn', 'clear', 'gameover', 'denied'].every((k) => FEEDBACK[k]));
  check('feedback tiers are ordered small<medium<large',
    FEEDBACK_TIERS.small.trauma[1] < FEEDBACK_TIERS.medium.trauma[0] && FEEDBACK_TIERS.medium.trauma[1] < FEEDBACK_TIERS.large.trauma[0]);
  check('feedback layers named', FEEDBACK_LAYERS.length >= 5);
}

// --- endless generator (M4) -----------------------------------------------------
{
  const inside = (x, y) => x >= -6 && x <= 6 && y >= 0 && y <= 18;
  let allValid = true;
  let detail = '';
  for (const seed of [1, 7, 42, 2026]) {
    for (let d = 1; d <= 24; d++) {
      const a = generateEndlessArena(seed, d);
      const t = ARENAS[(d - 1) % ARENAS.length];
      const ok = a.endless === true && a.depth === d && a.templateId === t.id &&
        a.pads.length === t.pads.length && a.pylons.length === t.pylons.length &&
        a.pits.length >= t.pits.length && a.charges === t.charges &&
        inside(a.spawn.x, a.spawn.y) && inside(a.gate.x, a.gate.y) &&
        a.pylons.every((p) => inside(p.x, p.y)) && a.pads.every((p) => inside(p.x, p.y)) &&
        a.pits.every((p) => inside(p.x, p.y)) &&
        a.pits.every((p) => Math.hypot(a.spawn.x - p.x, a.spawn.y - p.y) > p.r) &&
        a.pits.every((p) => Math.hypot(a.gate.x - p.x, a.gate.y - p.y) > p.r) &&
        a.pads.every((pad) => a.pits.every((p) => Math.hypot(pad.x - p.x, pad.y - p.y) > p.r));
      if (!ok) { allValid = false; detail = `seed=${seed} depth=${d}`; }
    }
  }
  check('endless depths 1-24 x 4 seeds: valid arenas riding the campaign templates', allValid, detail);
  const e1 = generateEndlessArena(7, 5);
  const e2 = generateEndlessArena(7, 5);
  check('endless generation is deterministic per (seed, depth)',
    JSON.stringify(e1.pads) === JSON.stringify(e2.pads) && JSON.stringify(e1.pits) === JSON.stringify(e2.pits));
  check('endless depths differ from each other',
    JSON.stringify(generateEndlessArena(7, 5).pads) !== JSON.stringify(generateEndlessArena(7, 6).pads));
  check('endless depth 1 rides template 1 (teaching field, par preserved)',
    generateEndlessArena(1, 1).templateId === 1 && generateEndlessArena(1, 1).parScore === ARENAS[0].parScore);
  check('endless loop depths raise par (rank pressure scales)',
    generateEndlessArena(1, 13).parScore === ARENAS[0].parScore + 500);
  check('endless depth 13 adds loop pits over its template',
    generateEndlessArena(1, 13).pits.length > ARENAS[0].pits.length);
  const run = createRun(generateEndlessArena(3, 4), 3);
  check('endless run starts playing at spawn with pylons off',
    run.phase === 'playing' && run.orb.x === run.arena.spawn.x && run.polarities.every((p) => p === 0));
  check('endless arena ranks via its par (rankFor works on endless)',
    (() => { const r = createRun(generateEndlessArena(3, 4), 3); r.phase = 'won'; r.score = r.arena.parScore; r.time = r.arena.parTime; return rankFor(r) === 'S'; })());
}
{
  const save = defaultSave();
  check('default save has empty endless bests', save.endless.bestDepth === 0 && save.endless.bestScore === 0);
  recordEndlessBest(save, 5, 20000);
  check('recordEndlessBest banks depth + score', save.endless.bestDepth === 5 && save.endless.bestScore === 20000);
  recordEndlessBest(save, 3, 99999);
  check('recordEndlessBest is max-only per field', save.endless.bestDepth === 5 && save.endless.bestScore === 99999);
  const rt = parseSave(serializeSave(save));
  check('endless bests round-trip through JSON', rt.endless.bestDepth === 5 && rt.endless.bestScore === 99999);
  check('parseSave tolerates a pre-M4 save (no endless block)',
    parseSave('{"unlocked":2,"best":{}}').endless.bestDepth === 0);
  check('parseSave rejects garbage endless values',
    parseSave('{"endless":{"bestDepth":-3,"bestScore":"x"}}').endless.bestScore === 0);
}

// --- rank tiers (M4 verify: S/A/B thresholds) -----------------------------------
{
  const mk = (score, time) => {
    const r = startRun(1, 1);
    r.phase = 'won'; r.score = score; r.time = time;
    return r;
  };
  const par = ARENAS[0].parScore;
  const parT = ARENAS[0].parTime;
  check('rank S needs par score within par time', rankFor(mk(par, parT)) === 'S');
  check('rank S denied when slow (falls to A)', rankFor(mk(par, parT + 1)) === 'A');
  check('rank A at 70% of par', rankFor(mk(Math.ceil(par * 0.7), parT + 60)) === 'A');
  check('rank B below 70% of par', rankFor(mk(Math.floor(par * 0.7) - 1, parT + 60)) === 'B');
}

console.log(`smoke: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
