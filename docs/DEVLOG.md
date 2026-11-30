# Neon Magnet — devlog

## v0.1.0 — M1 core (2026-12-01, local build)

First build of Neon Magnet, game #21 in the sprint chain (third 3D game of the current loop). Built locally by the Neon Pinball finale run; the GitHub repo, Pages deploy and live FUN playtest land at the first milestone run.

**The game**: 3D neon magnetism puzzle. A metal core rests on a neon arena floor. Tap a magnet pylon to cycle its polarity off → attract → repel → off; magnets are the only force. Guide the core over every energy pad, then into the exit gate (locked until all pads lit). Void pits cost a charge and respawn the core at spawn with pads kept.

**What's in M1**:
- Pure deterministic sim (`physics.js`): fixed 1/240s substeps, inverse-falloff magnet forces (accel = polarity × 40 / max(dist,1)^1.5, capped at 30), rolling damping, solid pylons, circle/segment collisions, capped core speed.
- 3 hand-crafted arenas (First Pull / Cross Currents / The Crown Field), pars 4000/7000/10000.
- Live 3D menu with the decision bot playing arena 1 behind it (attract mode), screen stack, HUD (score/pads/charges/gate), numbered pylon buttons + keys 1–6 + tap pylons in 3D.
- Feedback bundles per event (sound/particles/shake/flash/pop), Web Audio synth SFX + generative music lifting with pads lit, accessibility toggles, FPS guard.
- Tests: smoke (82 checks), bot anti-slop gates, headless render check, size-sweep screenshots.

**Tuning notes (bot-driven)**: the spec's starting constants (strength 26, damping 0.6, pad r 0.75) let a random-toggle bot clear the teaching arena by wandering — no pits means nothing punishes flailing. Fixed by tuning (strength 40, damping 1.8, max speed 9, restitution 0.4, pad r 0.5, gate r 0.7), giving arena 1 one east-gap wall with corner pads, and enlarging arenas 2–3 pits. Final gates: decision bot clears all 3 arenas (50.0s / 46.6s / 35.3s); random-toggle clears 0/20 per arena (0/40 in extended checks); spam-one-pylon 0/10; no-input never moves. The decision bot itself needed three fixes found by tracing: gap-end waypoints must skip boundary-sealed wall ends, magnitude-aware magnet scoring (direction-only scoring bang-bang oscillates against strong near magnets), and a coast deadband that requires real momentum.

**Honest limits**: no human hand has played this yet. The FUN verdict rests on the decision bot clearing all 3 arenas headlessly plus screenshot eye-checks until the first milestone live playtest. Known tuning risks for that playtest: the heavy damping (core drifts slowly far from magnets) and whether corner pads on the teaching arena read as fair to a first-time player.
