# Neon Magnet

A 3D neon magnetism puzzle built with Three.js. A metal core rests on a neon arena floor. Tap magnet pylons to cycle their polarity — attract pulls the core, repel pushes it away. Light every energy pad, then route the core into the gate before the void pits drain your charges. Momentum management is the skill.

**Status: v1.0.0 — released, live.** Play it: https://namdev-muse.github.io/neon-magnet/ — 12 hand-crafted arenas in a bot-verified difficulty curve, plus **Endless Magnet**: seeded depths that ride the arena curve and keep going (mirror-flipped fields, extra void pits on deeper loops, one fail ends the run, best depth + total score saved). Full loop: live 3D menu, screen stack, HUD, Web Audio SFX + generative music, particles/trauma shake/hit-stop, per-arena S/A/B clear ranks, settings, FPS guard, and bot-verified sim rules. Physics stays frozen since M2 — the difficulty curve is unchanged; v0.3.x added the feel pass (field-line rings + force beams with pull/push chevrons, pad beacons, core stretch/sparks/stuck flash, polarity-audible toggle SFX, gate-open beat, charge-loss HUD pulse); v0.5.0 polished portrait framing, menu demo framing, Play/Next-up agreement, directional core stretch, and reduce-flashing coverage. v1.0.0 is the release build of that exact playtested game — no gameplay changes from v0.5.0.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Toggle pylons** (keys 1–6, numbered on-screen buttons, or tap a pylon in the arena): cycle off → attract (cyan) → repel (magenta) → off. Magnets are the only force.
- **Pads**: route the core over every energy pad to light it. Pylons are solid — an attracted core settles against the post until you toggle it away. Repel to brake and redirect.
- **Gate**: once every pad is lit, the gate opens. Route the core into it to clear the arena.
- **Void pits**: cost a charge and send the core back to spawn (pads stay lit). Lose every charge and the arena fails.
- Score: pads 500, gate 1000, plus 500 per charge remaining and a time bonus on the clear. Best score and rank (S/A/B) are saved per arena; clearing unlocks the next.
- **Endless Magnet**: seeded depths climb the 12-arena curve (mirror-flipped variants), then loop with extra void pits and rising par. One failed depth ends the run; pads banked on the loss still count. Best depth + total score saved.

## Arenas (M2 — 12 arenas)

| # | Arena | Pads | Charges | Par score | Identity |
|---|-------|------|---------|-----------|----------|
| 1 | First Pull | 3 | 3 | 3900 | Teaching arena — first pad on the pull-up line, one wall with an east gap |
| 2 | Cross Currents | 4 | 3 | 4400 | Centre pit and a west-gap wall force routing |
| 3 | The Crown Field | 6 | 3 | 5500 | Ring of 6 pylons, 3 pits, gate behind a centre-gap wall |
| 4 | Slingshot Row | 6 | 3 | 5600 | Pylon rows + centre post, lane pits, east-gap wall |
| 5 | Twin Wells | 7 | 3 | 6000 | Twin centre wells guard the middle lanes |
| 6 | The Gauntlet | 6 | 3 | 6100 | Two staggered walls: east gap, then west gap |
| 7 | Orbit Ring | 7 | 3 | 6300 | Corner pads orbit outside the pylon ring |
| 8 | Crossfire Deep | 7 | 3 | 6400 | Pylon grid over deep lanes, centre-gap wall |
| 9 | Void Garden | 7 | 3 | 6500 | Pads grow between six pits — short hops only |
| 10 | Serpent Bands | 8 | 3 | 6600 | Pad bands above/below one long wall, corner gate |
| 11 | Magnet Storm | 9 | 3 | 7500 | Three centre-gap wall lines, storm-lane pads |
| 12 | The Apex Field | 10 | 3 | 8000 | Everything at once: ring, pit lanes, three wall lines |

## Design rules

- **One mechanic: polarity routing.** Discrete taps only, never holds — so tap-only playtest tooling can genuinely play it.
- **No assist**: no auto-pilot for the player, no aim assist, no trajectory oracle. The core trail shows where the core *is*, never where it will go.
- **Every denied input names its reason** (bad pylon, arena over, gate locked with pad count) — never silence.
- Core speed is capped and pylons are solid posts, so release timing off a pylon is a real decision.

## Tech

- Three.js 0.160.0 via import map (pinned CDN module), no build step, static files.
- `physics.js` is a pure, deterministic simulation core (fixed 1/240s substeps, no DOM/Three.js). `game.js` is the presentation layer (rendering, input, audio, feel, screen stack).
- Web Audio synth SFX + generative music that lifts as pads light. Accessibility toggles: shake %, reduce flashing, text size, high contrast, plus a performance readout and an FPS guard.

## Tests

```sh
npm test            # smoke + bot gates
npm run smoke       # sim rules (172 checks)
npm run bot         # anti-slop gates: decision bot clears all 12 arenas with
                    # strictly increasing clear times + endless depths 1-8
                    # and loop depths 13-16; no-input / random-toggle /
                    # spam-one-pylon bots fail
npm run render-check  # headless Chromium: menu, toggle moves core on screen,
                      # autopilot clears, FPS guard, portrait, zero errors
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
npm run serve         # local server on port 8946
```

## Playtest path (not in the player UI)

- `?arena=N` jumps straight into arena N; `?unlock=1` unlocks all arenas; `?seed=N` fixes the run seed.
- `?endless=1&seed=N&depth=N` starts Endless Magnet at a fixed seed/depth.

## Known issues (v1.0.0)

- **Gate entry is a skill move.** The core sticks to gate-adjacent pylon faces; entering the gate often needs a repel-orbit off the neighbouring pylon's face rather than a straight attract line. Documented in How to Play; physics is frozen by design.
- **Cycle-through knockback.** Cycling a pylon from attract to repel (or off) while the core rests against it gives the core a visible shove — intended, but it can surprise first-time players.
- **Portrait framing.** On tall phone aspect ratios the arena fits the width, leaving vertical bands above/below. Reduced in v0.5.0, not eliminated — a geometry limit of fitting a wide arena in a narrow viewport.
- **Endless variety.** Endless depths are mirror-flipped variants of the 12 campaign arenas, looping with extra void pits — deliberately not free-form procedural, so every depth inherits bot-verified clearability.

## License

MIT — see [LICENSE](LICENSE).
