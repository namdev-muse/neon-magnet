// Neon Magnet v1.0.0 — headless browser render check.
// Serves the game dir over local HTTP, loads it in a headless browser,
// and asserts the M1 build by hook and by eye:
//   - the menu renders over a LIVE 3D demo (the decision bot plays
//     arena 1 behind the menu), with no version/engine text
//     anywhere the player can see, one clear primary Play action,
//     and 12 arena cards
//   - Play starts arena 1 with the HUD; toggling a pylon to attract
//     visibly pulls the core ON SCREEN (screen-space asserted) and
//     lights the teaching pad
//   - named denied cues: toggling a nonexistent pylon names the
//     reason (Tide lesson), never silence
//   - the autopilot (decision bot, 4x sim) clears arena 1 in the
//     real browser; the complete screen shows score + parts + rank;
//     the best score is saved; arena 2 unlocks
//   - pause focuses Resume; Enter resumes
//   - ?arena=2 / ?arena=12 jump straight into those arenas (the
//     playtest path); arena 12 is the last arena (All Arenas Clear)
//   - Endless Magnet (M4): ?endless=1 starts depth 1, the HUD names
//     the depth, the autopilot clears it, the depth-cleared screen
//     banks the endless best, Next Depth advances, quitting to the
//     menu keeps the best line, ?depth=5 jumps deep
//   - feel state returns to rest; shake/flash/music toggles work; the
//     FPS guard steps the DPR cap down on a 2x-DPI page
//   - portrait layout fits with the HUD visible
//   - zero console errors and zero page errors
//
// Run: node tests/render-check.js (chromium headless shell; Three.js is
// fulfilled from a local curl cache via page.route so the check does
// not depend on CDN reachability from the browser — the shipped game
// still loads Three.js from the CDN, same setup as neon-pinball).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'neon-magnet-render-check');
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const THREE_CACHE = path.join(os.tmpdir(), 'neon-magnet-three-0.160.0.module.js');
const THREE_CACHE_FALLBACK = path.join(os.tmpdir(), 'neon-pinball-three-0.160.0.module.js');

async function fetchThreeModule() {
  for (const candidate of [THREE_CACHE, THREE_CACHE_FALLBACK]) {
    try {
      const st = fs.statSync(candidate);
      if (st.size > 100000) return candidate;
    } catch { /* not cached yet */ }
  }
  await new Promise((resolve, reject) => {
    execFile('curl', ['-s', '-o', THREE_CACHE, THREE_URL], (err) => (err ? reject(err) : resolve()));
  });
  const st = fs.statSync(THREE_CACHE);
  if (st.size < 100000) throw new Error('downloaded Three.js module is unexpectedly small');
  return THREE_CACHE;
}

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
function findHeadlessShell() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of fs.readdirSync(base)) {
      const candidate = path.join(base, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* cache dir missing */ }
  return null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    '../node_modules/playwright-core',
    '../../neon-pinball/node_modules/playwright-core',
    '../../neon-tumble/node_modules/playwright-core',
    '../../neon-surge/node_modules/playwright-core',
    '../../neon-hexfall/node_modules/playwright-core',
  ];
  for (const c of candidates) {
    try { return require(fileURLToPath(new URL(c, import.meta.url))); } catch { /* try next */ }
  }
  throw new Error('playwright-core not found (looked in neon-magnet, neon-pinball, neon-tumble, neon-surge and neon-hexfall node_modules)');
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium } = loadPlaywright();
const errors = [];
const failures = [];
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failures.push(name); console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

let browser;
try {
  const cached = await fetchThreeModule();
  const executablePath = findHeadlessShell();
  browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  async function newPage(context, tag) {
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${tag} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${tag} pageerror: ${String(err)}`));
    await page.route(THREE_URL, (route) => route.fulfill({ path: cached }));
    return page;
  }

  // --- menu ---------------------------------------------------------------
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page = await newPage(context, 'menu');
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const menuText = await page.evaluate(() => document.body.innerText);
  check('menu shows the game title', /NEON\s*MAGNET/i.test(menuText));
  check('menu has one clear primary Play action', await page.evaluate(() => {
    const b = document.getElementById('btn-play');
    return b && !b.classList.contains('hidden') && b.textContent.includes('Play');
  }));
  check('Play label names the selected arena (M5 Next-up fix)', await page.evaluate(() =>
    /Play — Arena 1/.test(document.getElementById('btn-play').textContent) &&
    document.getElementById('menu-hint').textContent.includes('Next up: Arena 1')),
    await page.evaluate(() => document.getElementById('btn-play').textContent + ' / ' + document.getElementById('menu-hint').textContent));
  check('no version text on the player-facing menu', !/v0\.\d+\.\d+|0\.\d+\.\d+/.test(menuText), menuText.slice(0, 200));
  check('no engine text on the player-facing menu', !/three\.js|canvas 2d|webgl/i.test(menuText));
  check('menu lists 12 arenas', await page.evaluate(() => window.__game.arenas.length === 12));
  const demo1 = await page.evaluate(() => window.__game.info());
  check('live demo core exists behind the menu', demo1.phase === 'menu' && demo1.orb !== null, JSON.stringify(demo1));
  await page.waitForTimeout(4000);
  const demo2 = await page.evaluate(() => window.__game.info());
  check('live demo plays behind the menu (core moves / demo steps)',
    demo1.orb.x !== demo2.orb.x || demo1.orb.y !== demo2.orb.y || demo1.demoStep !== demo2.demoStep,
    `(${demo1.orb.x.toFixed(2)},${demo1.orb.y.toFixed(2)},step ${demo1.demoStep}) -> (${demo2.orb.x.toFixed(2)},${demo2.orb.y.toFixed(2)},step ${demo2.demoStep})`);
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'menu-1280x720.png') });
  console.log('render-check: menu shot captured');

  // --- arena select ---------------------------------------------------------
  await page.click('#btn-arenas');
  await page.waitForFunction(() => !document.getElementById('arenas').classList.contains('hidden'), null, { timeout: 5000 });
  check('arena select shows 12 arena cards', await page.evaluate(() => document.querySelectorAll('#arena-grid .track-card').length === 12));
  check('arena 1 unlocked, arenas 2-12 locked on a fresh save', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#arena-grid .track-card')];
    return !cards[0].disabled && cards.slice(1).every((c) => c.disabled);
  }));
  check('locked cards show no rank badge', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#arena-grid .track-card')];
    return cards.slice(1).every((c) => !c.querySelector('.tc-rank') && c.textContent.includes('Locked'));
  }));
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'arenas-1280x720.png') });
  await page.click('#btn-arenas-back');
  await page.waitForFunction(() => window.__game.state.phase === 'menu', null, { timeout: 5000 });

  // --- play: toggle moves core on screen + teaching pad -----------------------
  await page.click('#btn-play');
  await page.waitForFunction(() => window.__game.state.phase === 'playing', null, { timeout: 5000 });
  check('Play starts arena 1', await page.evaluate(() => window.__game.state.arenaId === 1));
  check('HUD is visible while playing', await page.evaluate(() => !document.getElementById('hud').classList.contains('hidden')));
  check('pylon controls are visible while playing', await page.evaluate(() => !document.getElementById('pylon-controls').classList.contains('hidden')));
  check('pylon buttons built (3 on arena 1)', await page.evaluate(() => document.querySelectorAll('#pylon-controls .pylon-btn').length === 3));
  const audio = await page.evaluate(() => window.__game.audio());
  check('music loop runs after Play (audio live, scheduler on)', audio.hasAudio && audio.musicOn && audio.musicPlaying, JSON.stringify(audio));
  await page.waitForTimeout(800); // ready beat
  const before = await page.evaluate(() => window.__game.info());
  check('core starts at rest at spawn (all pylons off)', before.polarities.every((p) => p === 0), JSON.stringify(before));
  // Toggle pylon 3 (index 2, straight above spawn) to attract: the
  // core must visibly move up-arena ON SCREEN and light the pad.
  // Headless sim time runs slower than wall time (frame dt is
  // clamped) and the far-field magnet force is gentle, so wait for
  // real screen movement instead of assuming 1.5s of wall time.
  await page.evaluate(() => window.__game.toggle(2));
  await page.waitForFunction((b) => {
    const s = window.__game.info().orbScreen;
    return Math.hypot(s.x - b.x, s.y - b.y) > 20;
  }, before.orbScreen, { timeout: 60000 }).catch(() => {});
  const afterToggle = await page.evaluate(() => window.__game.info());
  check('screen space: attract toggle moves the core ON SCREEN',
    Math.hypot(afterToggle.orbScreen.x - before.orbScreen.x, afterToggle.orbScreen.y - before.orbScreen.y) > 20,
    `(${before.orbScreen.x.toFixed(0)},${before.orbScreen.y.toFixed(0)}) -> (${afterToggle.orbScreen.x.toFixed(0)},${afterToggle.orbScreen.y.toFixed(0)})`);
  check('pylon button shows ATTRACT state', await page.evaluate(() =>
    document.getElementById('btn-pylon-2').classList.contains('pol-attract')));
  // Headless sim time runs slower than wall time (frame dt is
  // clamped), so wait for the teaching pad to light.
  await page.waitForFunction(() => window.__game.info().lit >= 1, null, { timeout: 30000 }).catch(() => {});
  const litInfo = await page.evaluate(() => window.__game.info());
  check('attract pull lights the teaching pad', litInfo.lit >= 1, JSON.stringify(litInfo));
  check('HUD pads counter follows', await page.evaluate(() =>
    document.getElementById('hud-pads').textContent.includes('Pads 1/3')),
    await page.evaluate(() => document.getElementById('hud-pads').textContent));
  check('toggle bundle fired (toggle counter)', await page.evaluate(() => window.__game.feel().fxCounts.toggle >= 1));
  check('pad bundle fired (pad counter)', await page.evaluate(() => window.__game.feel().fxCounts.pad >= 1));
  check('music lifts with the first pad (lift >= 1)', await page.evaluate(() => window.__game.audio().lift >= 1),
    await page.evaluate(() => JSON.stringify(window.__game.audio())));
  // Denied cue: toggle a nonexistent pylon.
  await page.evaluate(() => window.__game.toggle(99));
  check('bad pylon toggle is denied by name (toast, never silence)', await page.evaluate(() =>
    window.__game.info().lastDenied === 'badindex' &&
    document.getElementById('hud-toast').textContent.includes('No pylon there')));
  check('denied bundle fired (denied counter)', await page.evaluate(() => window.__game.feel().fxCounts.denied >= 1));
  check('core trail particles are alive after the pull', await page.evaluate(() => window.__game.feel().particlesAlive > 0),
    await page.evaluate(() => String(window.__game.feel().particlesAlive)));
  check('field beams active for the attracting pylon (M3 field lines)', await page.evaluate(() => window.__game.feel().fieldBeamsActive >= 1),
    await page.evaluate(() => JSON.stringify(window.__game.feel())));
  check('pad beacons visible for every pad (M3 occlusion fix)', await page.evaluate(() => window.__game.feel().beaconsVisible === 3),
    await page.evaluate(() => JSON.stringify(window.__game.feel())));
  // Autopilot clear from a fresh arena 1.
  await page.evaluate(() => window.__game.startArena(1));
  await page.evaluate(() => window.__game.autopilot(true));
  await page.waitForTimeout(3000);
  await page.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'gameplay-1280x720.png') });
  console.log('render-check: gameplay shot captured');
  await page.waitForFunction(() => window.__game.state.phase === 'complete', null, { timeout: 240000 });
  const final = await page.evaluate(() => window.__game.state.run);
  check('autopilot (decision bot) clears arena 1 in the real browser', final.phase === 'won' && final.arena.id === 1, JSON.stringify({ phase: final.phase, score: final.score }));
  check('complete screen shows the score', await page.evaluate(() => /Score \d/.test(document.getElementById('complete-score').textContent)));
  check('complete screen names the score parts', await page.evaluate(() =>
    /Play \d+ \+ Charges \d+ \+ Time \d+ = \d+/.test(document.getElementById('complete-parts').textContent)),
    await page.evaluate(() => document.getElementById('complete-parts').textContent));
  check('complete screen shows the clear rank badge', await page.evaluate(() =>
    /^RANK [SAB]$/.test(document.getElementById('complete-rank').textContent.trim())));
  check('clear bundle fired (clear counter)', await page.evaluate(() => window.__game.feel().fxCounts.clear >= 1));
  check('gate-open bundle fired when the last pad lit (M3)', await page.evaluate(() => window.__game.feel().fxCounts.gateopen >= 1),
    await page.evaluate(() => JSON.stringify(window.__game.feel().fxCounts)));
  check('best score is saved after the clear', await page.evaluate(() => {
    const s = window.__game.save;
    return s.best && s.best[1] && s.best[1].score > 0;
  }));
  check('clearing arena 1 unlocks arena 2', await page.evaluate(() => window.__game.save.unlocked >= 2));
  check('rank is saved per arena (best.rank set)', await page.evaluate(() =>
    ['S', 'A', 'B'].includes(window.__game.save.best[1].rank)));
  await page.evaluate(() => window.__game.autopilot(false));
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__game.state.phase === 'playing', null, { timeout: 5000 });
  check('R restarts the arena from the complete screen', true);
  await page.evaluate(() => window.__game.quitToMenu());
  await page.waitForFunction(() => window.__game.state.phase === 'menu', null, { timeout: 5000 });
  // Trauma decays on clamped frame dt, so at headless frame rates
  // it needs longer than a fixed 2.5s of wall time to settle.
  await page.waitForFunction(() => {
    const f = window.__game.feel();
    return f.trauma === 0 && f.flashT === 0;
  }, null, { timeout: 30000 }).catch(() => {});
  const feelRest = await page.evaluate(() => window.__game.feel());
  check('feel state returns to rest (trauma 0, timeScale 1, flash 0)',
    feelRest.trauma === 0 && feelRest.timeScale === 1 && feelRest.flashT === 0,
    JSON.stringify(feelRest));
  check('arena card shows the saved rank badge', await page.evaluate(() => {
    const card = document.querySelector('#arena-select .track-card');
    const badge = card && card.querySelector('.tc-rank');
    return badge && /^RANK [SAB]$/.test(badge.textContent.trim()) && /rank-[SAB]/.test(badge.className);
  }));
  await context.close();

  // --- pause + ?arena=2 playtest path -----------------------------------------
  const context2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page2 = await newPage(context2, 'pause');
  await page2.goto(`http://127.0.0.1:${port}/?arena=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page2.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await page2.waitForFunction(() => window.__game.state.phase === 'playing', null, { timeout: 5000 });
  check('?arena=2 jumps straight into arena 2', await page2.evaluate(() => window.__game.state.arenaId === 2));
  check('arena 2 has 5 pylon buttons', await page2.evaluate(() => document.querySelectorAll('#pylon-controls .pylon-btn').length === 5));
  await page2.evaluate(() => window.__game.pause());
  await page2.waitForFunction(() => window.__game.state.phase === 'paused', null, { timeout: 5000 });
  check('pause shows the pause screen with Resume focused', await page2.evaluate(() => document.activeElement && document.activeElement.id === 'btn-resume'));
  await page2.keyboard.press('Enter');
  await page2.waitForFunction(() => window.__game.state.phase === 'playing', null, { timeout: 5000 });
  check('Enter resumes the run', true);
  // HUD resets on restart (no stale max — Tide lesson).
  await page2.evaluate(() => window.__game.startArena(2));
  check('HUD resets on restart (pads 0, full charges, gate locked)',
    await page2.evaluate(() =>
      document.getElementById('hud-pads').textContent.includes('Pads 0/4') &&
      document.getElementById('hud-gate').textContent.includes('locked') &&
      document.querySelectorAll('#hud-charges-pips .ball-pip:not(.spent)').length === 3 &&
      [...document.querySelectorAll('#hud-charges-pips .ball-pip')].every((p) => p.getBoundingClientRect().width > 0)),
    await page2.evaluate(() => document.getElementById('hud-pads').textContent + ' / ' + document.getElementById('hud-gate').textContent));
  await context2.close();

  // --- ?arena=12 last-arena playtest path (loads + autopilot progress) ----------
  const context3 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const page3 = await newPage(context3, 'arena12');
  await page3.goto(`http://127.0.0.1:${port}/?arena=12`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page3.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await page3.waitForFunction(() => window.__game.state.phase === 'playing', null, { timeout: 5000 });
  check('?arena=12 jumps straight into arena 12', await page3.evaluate(() => window.__game.state.arenaId === 12));
  const c3 = await page3.evaluate(() => window.__game.info());
  check('arena 12 has 10 pads', c3.total === 10, JSON.stringify(c3));
  await page3.evaluate(() => window.__game.autopilot(true));
  await page3.waitForFunction(() => window.__game.info().lit >= 2, null, { timeout: 180000 }).catch(() => {});
  const c3b = await page3.evaluate(() => window.__game.info());
  check('autopilot makes real progress on arena 12 (2+ pads lit)', c3b.lit >= 2, JSON.stringify(c3b));
  await page3.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'arena12-1280x720.png') });
  console.log('render-check: arena 12 shot captured');
  await context3.close();

  // --- endless magnet (M4) -------------------------------------------------------
  const contextE = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageE = await newPage(contextE, 'endless');
  await pageE.goto(`http://127.0.0.1:${port}/?endless=1&seed=7`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageE.waitForFunction(() => window.__game && window.__game.state.phase === 'playing', null, { timeout: 30000 });
  check('?endless=1 starts Endless Magnet at depth 1', await pageE.evaluate(() => {
    const i = window.__game.info();
    return i.mode === 'endless' && i.depth === 1;
  }), await pageE.evaluate(() => JSON.stringify(window.__game.info())));
  check('endless HUD names the depth', await pageE.evaluate(() =>
    document.getElementById('hud-arena').textContent.includes('Endless Magnet · Depth 1')),
    await pageE.evaluate(() => document.getElementById('hud-arena').textContent));
  check('endless depth 1 builds its pylon buttons (template 1: 3)', await pageE.evaluate(() =>
    document.querySelectorAll('#pylon-controls .pylon-btn').length === 3));
  await pageE.evaluate(() => window.__game.autopilot(true));
  await pageE.waitForFunction(() => window.__game.state.phase === 'complete', null, { timeout: 240000 });
  check('autopilot clears endless depth 1 (depth-cleared screen)', await pageE.evaluate(() =>
    document.getElementById('complete-title').textContent.includes('Depth 1 Cleared')),
    await pageE.evaluate(() => document.getElementById('complete-title').textContent));
  check('depth-cleared screen shows the rank badge', await pageE.evaluate(() =>
    /^RANK [SAB]$/.test(document.getElementById('complete-rank').textContent.trim())));
  check('endless best banks on the clear (depth + score)', await pageE.evaluate(() => {
    const e = window.__game.endlessInfo();
    return e.cleared === 1 && e.totalScore > 0 && e.best.bestDepth >= 1 && e.best.bestScore >= e.totalScore;
  }), await pageE.evaluate(() => JSON.stringify(window.__game.endlessInfo())));
  check('Next Depth button is offered and focused', await pageE.evaluate(() => {
    const b = document.getElementById('btn-next');
    return !b.classList.contains('hidden') && b.textContent.includes('Next Depth') && document.activeElement === b;
  }));
  await pageE.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'endless-depth1-cleared.png') });
  console.log('render-check: endless depth-cleared shot captured');
  await pageE.evaluate(() => window.__game.autopilot(false));
  await pageE.click('#btn-next');
  await pageE.waitForFunction(() => window.__game.state.phase === 'playing' && window.__game.info().depth === 2, null, { timeout: 10000 });
  check('Next Depth advances to depth 2', true);
  check('endless HUD follows to depth 2 with the banked total', await pageE.evaluate(() =>
    document.getElementById('hud-arena').textContent.includes('Depth 2') &&
    /Score \d+/.test(document.getElementById('hud-score').textContent)),
    await pageE.evaluate(() => document.getElementById('hud-arena').textContent + ' / ' + document.getElementById('hud-score').textContent));
  await pageE.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'endless-depth2-1280x720.png') });
  console.log('render-check: endless depth 2 shot captured');
  await pageE.evaluate(() => window.__game.quitToMenu());
  await pageE.waitForFunction(() => window.__game.state.phase === 'menu', null, { timeout: 5000 });
  check('menu shows the endless best after quitting', await pageE.evaluate(() =>
    /Endless best: 1 depth · \d+ pts/.test(document.getElementById('menu-endless-best').textContent)),
    await pageE.evaluate(() => document.getElementById('menu-endless-best').textContent));
  check('menu has the Endless Magnet button (secondary to Play)', await pageE.evaluate(() => {
    const b = document.getElementById('btn-endless');
    return b && b.textContent.includes('Endless Magnet') && !b.classList.contains('primary');
  }));
  await pageE.click('#btn-endless');
  await pageE.waitForFunction(() => window.__game.state.phase === 'playing' && window.__game.info().mode === 'endless', null, { timeout: 10000 });
  check('Endless Magnet button starts a fresh endless run at depth 1', await pageE.evaluate(() =>
    window.__game.info().depth === 1 && window.__game.endlessInfo().totalScore === 0));
  await contextE.close();
  const contextE2 = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageE2 = await newPage(contextE2, 'endless-depth');
  await pageE2.goto(`http://127.0.0.1:${port}/?endless=1&seed=7&depth=5`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageE2.waitForFunction(() => window.__game && window.__game.state.phase === 'playing', null, { timeout: 30000 });
  check('?depth=5 jumps straight to endless depth 5 (template 5: 7 pads)', await pageE2.evaluate(() => {
    const i = window.__game.info();
    return i.depth === 5 && i.total === 7;
  }), await pageE2.evaluate(() => JSON.stringify(window.__game.info())));
  await contextE2.close();

  // --- toggles + FPS guard -------------------------------------------------------
  const contextG = await browser.newContext({ viewport: { width: 1280, height: 720 }, timezoneId: 'Asia/Bangkok' });
  const pageG = await newPage(contextG, 'fps-guard');
  await pageG.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageG.waitForFunction(() => window.__game, null, { timeout: 30000 });
  await pageG.evaluate(() => window.__game.setFlash(false));
  check('flash toggle turns flashing off (persisted)', await pageG.evaluate(() => window.__game.feel().flashEnabled === false && window.__game.save.settings.flash === false));
  check('reduce-flashing stills CSS pulses via body class (M5)', await pageG.evaluate(() => document.body.classList.contains('reduce-flashing')));
  await pageG.evaluate(() => window.__game.setFlash(true));
  check('reduce-flashing class clears when flashing re-enabled', await pageG.evaluate(() => !document.body.classList.contains('reduce-flashing')));
  await pageG.evaluate(() => window.__game.setMusic(false));
  check('music toggle stops the loop', await pageG.evaluate(() => window.__game.audio().musicPlaying === false));
  await pageG.evaluate(() => window.__game.setMusic(true));
  await pageG.evaluate(() => window.__game.setShake(0));
  check('shake slider at 0 gates the shake (amplitude 0)', await pageG.evaluate(() => {
    const f = window.__game.feel();
    return f.shakeSetting === 0 && f.shakeAmp === 0;
  }));
  await pageG.evaluate(() => window.__game.setShake(1));
  check('shake slider restores to 100%', await pageG.evaluate(() => window.__game.feel().shakeSetting === 1));
  await pageG.evaluate(() => window.__game.setTextSize('large'));
  check('large text applies the text-large body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('text-large') && window.__game.save.settings.textSize === 'large'));
  await pageG.evaluate(() => window.__game.setContrast(true));
  check('high contrast applies the high-contrast body class and persists',
    await pageG.evaluate(() => document.body.classList.contains('high-contrast') && window.__game.save.settings.contrast === true));
  await pageG.evaluate(() => { window.__game.setTextSize('normal'); window.__game.setContrast(false); });
  check('accessibility toggles switch back off',
    await pageG.evaluate(() => !document.body.classList.contains('text-large') && !document.body.classList.contains('high-contrast')));
  // The perf line updates on accumulated frame time, which runs
  // slower than wall time headless — wait for it, don't assume 1.2s.
  await pageG.waitForFunction(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent), null, { timeout: 30000 }).catch(() => {});
  check('perf readout names fps and render scale',
    await pageG.evaluate(() => /\d+ fps · render scale [\d.]+x/.test(document.getElementById('perf-line').textContent)),
    await pageG.evaluate(() => document.getElementById('perf-line').textContent));
  check('fps hook reports the guard state',
    await pageG.evaluate(() => { const f = window.__game.fps(); return typeof f.fps === 'number' && f.dprCap <= 2 && f.dprCap >= 1; }));
  const backingBefore = await pageG.evaluate(() => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
    window.dispatchEvent(new Event('resize'));
    return document.querySelector('#game-container canvas').width;
  });
  const capBefore = await pageG.evaluate(() => window.__game.dprCap);
  check('high-DPI backing store matches the current DPR cap', backingBefore === Math.round(1280 * capBefore), `canvas width=${backingBefore} cap=${capBefore}`);
  await pageG.evaluate(() => { window.__game.triggerFpsGuard(); window.__game.triggerFpsGuard(); });
  check('FPS guard drops the DPR cap to 1', await pageG.evaluate(() => window.__game.dprCap === 1));
  const backingAfter = await pageG.evaluate(() => document.querySelector('#game-container canvas').width);
  check('canvas backing store shrinks to 1x after the guard', backingAfter === 1280, `canvas width=${backingAfter}`);
  check('fps hook names the active FPS guard', await pageG.evaluate(() => window.__game.fps().guardActive === true));
  await contextG.close();

  // --- portrait framing ------------------------------------------------------------
  const contextP = await browser.newContext({ viewport: { width: 540, height: 1170 }, timezoneId: 'Asia/Bangkok' });
  const pageP = await newPage(contextP, 'portrait');
  await pageP.goto(`http://127.0.0.1:${port}/?arena=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await pageP.waitForFunction(() => window.__game && window.__game.state.phase === 'playing', null, { timeout: 30000 });
  check('portrait HUD is visible (no clipped HUD)',
    await pageP.evaluate(() => {
      const hud = document.getElementById('hud');
      const r = hud.getBoundingClientRect();
      return !hud.classList.contains('hidden') && r.width > 0 && r.top >= 0;
    }));
  const portraitSpan = await pageP.evaluate(() => window.__game.info().arenaSpanFrac);
  check('portrait arena fills the width (span frac 0.7-1.02)',
    portraitSpan > 0.7 && portraitSpan < 1.02, `frac=${portraitSpan}`);
  await pageP.screenshot({ timeout: 120000, path: path.join(SHOTS_DIR, 'portrait-gameplay.png') });
  console.log('render-check: portrait shot captured');
  await contextP.close();

  if (errors.length > 0) {
    console.error('render-check: console/page errors:');
    for (const e of errors) console.error('  ' + e);
    failures.push(`${errors.length} console/page error(s)`);
  }
} catch (err) {
  console.error('render-check: FAIL —', err.message);
  failures.push(err.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

if (failures.length > 0) { console.error(`render-check: ${failures.length} failure(s)`); process.exit(1); }
console.log(`render-check: PASS — shots in ${SHOTS_DIR} — INSPECT BY EYE (menu, arenas, gameplay, arena 12, endless, portrait)`);
