# Neon Magnet — devlog

## v1.0.0 — release (2026-12-01)

Release build: the exact v0.5.0 game that passed the live FUN playtest, version-bumped to 1.0.0 with refreshed README + screenshots and a known-issues list. No gameplay or physics changes — the M2 difficulty curve (decision-bot clears 24.8s → 79.5s, strictly increasing) and all bot gates stand as shipped. 12 hand-crafted arenas + Endless Magnet, per-arena S/A/B ranks, full feel pass, FPS guard.

## v0.5.0 — M5 polish & robustness (2026-12-01)

Presentation-only pass, physics frozen (campaign curve unchanged 24.8s → 79.5s): portrait framing tightened (steeper top-down rig + tighter width margin so the arena stretches taller and the vertical bands shrink; menu panel centres in portrait, pylon buttons and HUD type enlarge for touch), landscape menu demo shifted right of the panel so the live arena is fully visible, Play now names its arena ("Play — Arena N") and defaults to the next uncleared arena so Play and the "Next up" hint always agree, core stretch is now directional (elongates along travel, reads in a still frame), reduce-flashing also stills the CSS pulse animations, FPS guard refreshes the perf readout immediately. HUD already showed current-run state only (verified, no stale max). Gates: smoke + bot + render check + size sweep by eye; live FUN playtest decides M5.

## v0.4.0 — M4 progression & depth: Endless Magnet (2026-12-01)

**Endless Magnet** is in: seeded depths that ride the 12-arena difficulty curve in order (depth 1 = First Pull's field, depth 12 = The Apex Field), then loop with extra void pits and rising par. Each depth is a mirror-flipped variant of its campaign template, deterministic per (seed, depth). One failed depth ends the run; pads banked on the loss still count; best depth + total score persist. Per-arena S/A/B ranks (saved since M1) are verified with explicit tier tests and now also show on endless depth-cleared screens.

**Design lesson (bot-driven, again):** free-form procedural arenas were built first — seeded pylon/pad/pit/wall placement with campaign-style clearances — and the bot gates rejected them across three tuning rounds: pits beside wall gaps trap routing in hover equilibria, pads shadowed by pylon posts trap the settle-and-release cycle, and even ±0.25 positional jitter on proven layouts re-routes the decision bot into traps (campaign margins are that thin). Endless therefore inherits clearability from the hand-tuned layouts: mirror flips preserve every distance exactly, so a depth clears in exactly its template's bot time (24.8s → 79.5s across depths 1–12). Loop pits (depth 13+) sit at strict clearances and are bot-gated (depths 13–16 clear on both test seeds).

Gates: smoke 172/172; decision bot clears endless depths 1–8 + loop depths 13–16, random-toggle 0/10 on depths 1/5/8, no-input fails; campaign curve unchanged (physics frozen); render check PASS incl. endless flow (depth clear → bank → Next Depth → menu best); size sweep inspected by eye.

## v0.3.1 — M3 feel & juice (2026-12-01)

Presentation-layer pass, physics frozen: field-line rings + force beams with pull/push chevrons (direction reads by motion, not colour alone), tall pad beacons so unlit pads stay readable behind pylon posts, core stretch + trail sparks + white stuck-ring when pressed to a post, polarity-audible toggle SFX (attract rises, repel falls, off clicks), gate-open beat, charge-loss HUD pip flash. Live playtest: FUN GO (Arena 1 cleared 4000/A, chevrons confirmed, gate entry first try).


## v0.2.1 — M2 live-playtest fix pass (2026-12-01)

First hand playtest of the 12-arena set on the live build (tap-only, arenas 1/6/12): Arena 1 cleared (4000, rank A) but MIXED — the wall gap was effectively invisible; Arena 6 FUN (cleared on run 2, 5000, rank A) with sharp edges — centre pit brutal, low pit on the wall-slide line, hint text had the gap order reversed; Arena 12 MIXED (4/10 pads, zero pit deaths) — pads behind pylon posts are hard to see (noted for the M3 feel pass: pad beacons), and cycling through REPEL to OFF still knocks the core around despite the spin-up ramp. No hard bugs, no softlocks.

Fixes: Arena 1's wall shortened (-6..3.5 → -6..2.2) so the east gap reads at a glance; Arena 6's centre pit shrunk (r1.35 → 1.2) and low pit moved off the slide line (y3.8 → 3.0, r1.05) — the decision bot now clears Arena 6 with all 3 charges; Arena 6/11 hint texts corrected. Bot curve re-verified after the pass: 24.8s → 79.5s, strictly increasing.

## v0.2.0 — M2 arena craft: 12 arenas (2026-12-01)

The full 12-arena set is in, each with its own pylon layout, pad tour, pit/wall routing and par score, tuned against the decision bot so clear effort strictly increases arena by arena (mean clear times 22.2s → 79.5s, toggle counts 167 → 597). Random-toggle (0/20), spam-one-pylon (0/10) and no-input bots still fail on all 12.

**Arena design lessons (bot-driven, as in M1):**
- Bot clear time is dominated by pad-to-pylon distance (settle speed), tour length, pits on tour lines (avoidance detours) and wall gaps — in that order. Pads pulled 1 unit closer to pylons halved Arena 1's clear time; corner pads and lane pits are the reliable difficulty dials.
- The decision bot needed one navigation fix for multi-wall arenas: aim at an exit point diagonally past the gap end (along the wall AND across to the target's side) and never re-target the gap once across the wall line. The old along-wall gap point oscillated at gap thresholds. The same fix is in the in-game autopilot (menu demo).
- Pads must sit ≥ ~3.6 units from pit centres or the bot's pit avoidance makes them unreachable; exit points must not land inside pits; a pad within 1.0 of spawn lights for free (caught by the no-input gate on Arena 10).
- Arena 1 went back to 3 pylons: a 5-pylon teaching arena let the random-toggle bot clear 2–4/20 — the anti-slop gate caught it. Its low pads moved in to (±2.8, 6.4) so the decision bot still clears it fastest (22.2s).
- Pars recalibrated from bot scores (par ≈ 85% of the bot's score at parTime ≈ 3.5× bot time): 3900 → 8000 across the set.

Gates: smoke 154/154; decision bot clears all 12 (22.2/27.8/38.0/40.4/41.2/47.5/56.0/61.0/61.2/61.8/72.8/79.5s); random 0/20, spam 0/10, no-input fails on all 12; render check PASS; size sweep inspected by eye. The decision bot loses one charge on Arenas 6 and 10 (pit falls) — noted for M5 tuning. Live FUN playtest on a spread of arenas decides whether M2 is done.

## v0.1.1 — first live-playtest fix pass (2026-12-01)

v0.1.0 went live (repo + Pages at the 06:00 milestone run) and got its first real-browser, tap-only hand playtest. Verdict: the magnet steering is genuinely fun (Arena 3 "sings"), but NOT YET FUN overall — gate entry was effectively unreachable (6/6 pads lit, never entered the gate), pad triggers felt too precise, the charges HUD showed no pips, the pale core blended into pylon tops, cycling through REPEL to OFF shoved the core, and one pit fall looked like a soft-lock. Fixes:

- **Gate**: GATE_R 0.7 → 0.95; the Crown Field gate moved from (0, 1.5) into its wall-gap mouth (0, 2.6) — rolling through the gap now enters the gate.
- **Pads**: PAD_R 0.5 → 0.65 and Arena 1's corner pads pulled in to (±4.2, 4.9). (0.75 was tried first: the random-toggle bot wander-cleared Arena 1 2/20 — the anti-slop gate caught it, exactly as designed.)
- **Field spin-up**: a freshly toggled field ramps 0 → full over 0.12s (deterministic run state), so a quick double-tap through REPEL to OFF barely shoves the core. (0.25s was tried first: decision-bot clears ballooned to 369s — the bot gate caught that too.)
- **Charges HUD**: the pips were invisible — CSS targeted `#hud-balls-pips` while the HTML id is `hud-charges-pips`, and the pip spans were inline. Fixed; the render check now asserts pip bounding boxes are non-zero.
- **Core readability**: gold emissive core + a gold glow ring on the floor under it.
- **Robustness**: event draining snapshots + clears first and guards each event, so one bad event can never wedge the frame loop; the trail resets on respawn.
- **Teaching**: How to Play now explains field falloff and the spin-up.

Gates after the pass: smoke 82/82; decision bot clears all 3 arenas (49.1s / 61.1s / 43.8s); random-toggle 0/20, spam-one 0/10, no-input never clears. Re-playtest on the live build decides whether M1 is done.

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
