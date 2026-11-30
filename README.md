# Neon Magnet

A 3D neon magnetism puzzle built with Three.js. A metal core rests on a neon arena floor. Tap magnet pylons to cycle their polarity — attract pulls the core, repel pushes it away. Light every energy pad, then route the core into the gate before the void pits drain your charges. Momentum management is the skill.

**Status: v0.1.1 — M1 core, live.** Play it: https://namdev-muse.github.io/neon-magnet/ — 3 hand-crafted arenas with the full loop: live 3D menu, screen stack, HUD, Web Audio SFX + generative music, particles/trauma shake/hit-stop, settings, FPS guard, and bot-verified sim rules. v0.1.1 is the first live-playtest fix pass: bigger pad/gate sensors, the Crown Field gate moved into its gap mouth, field spin-up ramp, visible charge pips, a gold core with a glow ring, and crash-proof event draining.

![Menu](docs/screenshots/menu-1280x720.png)
![Gameplay](docs/screenshots/gameplay-1280x720.png)

## How to play

- **Toggle pylons** (keys 1–6, numbered on-screen buttons, or tap a pylon in the arena): cycle off → attract (cyan) → repel (magenta) → off. Magnets are the only force.
- **Pads**: route the core over every energy pad to light it. Pylons are solid — an attracted core settles against the post until you toggle it away. Repel to brake and redirect.
- **Gate**: once every pad is lit, the gate opens. Route the core into it to clear the arena.
- **Void pits**: cost a charge and send the core back to spawn (pads stay lit). Lose every charge and the arena fails.
- Score: pads 500, gate 1000, plus 500 per charge remaining and a time bonus on the clear. Best score and rank (S/A/B) are saved per arena; clearing unlocks the next.

## Arenas (M1 — 3 arenas)

| # | Arena | Pads | Charges | Par score | Identity |
|---|-------|------|---------|-----------|----------|
| 1 | First Pull | 3 | 3 | 4000 | Teaching arena — first pad on the pull-up line, one wall with an east gap |
| 2 | Cross Currents | 4 | 3 | 7000 | Two void pits and a west-gap wall force routing |
| 3 | The Crown Field | 6 | 3 | 10000 | Ring of 6 pylons, 3 pits, gate behind a centre-gap wall |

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
npm run smoke       # sim rules (82 checks)
npm run bot         # anti-slop gates: decision bot clears all 3 arenas;
                    # no-input / random-toggle / spam-one-pylon bots fail
npm run render-check  # headless Chromium: menu, toggle moves core on screen,
                      # autopilot clears, FPS guard, portrait, zero errors
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
npm run serve         # local server on port 8946
```

## Playtest path (not in the player UI)

- `?arena=N` jumps straight into arena N; `?unlock=1` unlocks all arenas; `?seed=N` fixes the run seed.

## License

MIT — see [LICENSE](LICENSE).
