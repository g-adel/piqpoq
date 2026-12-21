# PIQPOQ

A minimal, top-down rhythm runner. Five lanes and two kinds of gate: slanted **deflectors** turn you one lane over (hold one direction), and flat **panes** break when you **buzz** through them (hold both).

## Run

Use Node 22.13+ and npm. Run `npm install`, then `npm run dev`. Open the local URL printed by the server.

- Arrow keys: hold left or right.
- Mouse: hold the left or right button anywhere in the track.
- Touch: hold a screen half; drag across the midpoint to switch.
- Enter/Space: start or retry. Escape: pause/resume.
- At a deflector, hold exactly its direction; buzzing (both held) crashes into it.
- At a pane, buzz; one direction or none crashes into it.

## Architecture

`lib/game/input.ts` records timestamped input from independent sources. It has no simulation reference. `engine.ts` advances the run timeline and samples that record only at entry collisions. Transfers and exit reflections are automatic. `renderer.ts` draws SVG geometry; `audio.ts` synthesizes and schedules sound. `controller.ts` connects their lifecycles without rendering React on every frame.

140 BPM; half-beat lateral travel; a one-bar (four-beat) lead-in. World speed stays constant. `rhythm.ts` places every entry on an eighth-note grid, counted in fours: 4-beat bars grouped into 4-bar phrases. Each phrase plays a 2-bar groove as A B A, then a fill that leads into the next downbeat. Hits are voiced like a kit: kicks become deflectors, and snares on the backbeat (beats 2 and 4) become panes. The opening tier is all kick; from tier 1 on, backbeat hits are snares 50–65% of the time, and a repeated bar keeps its voicing. Grooves are loosely drawn from drum and clave patterns (half time, backbeat, charleston, tresillo, son and rumba clave, offbeat runs) and arranged in tiers that open every two phrases, with occasional easier phrases for breathing room. Entries are always at least one beat apart. A pane takes no time and no turn, so the run carries straight on. A seeded generator keeps transfers inside five lanes and maintains a bounded lookahead.

`motion.ts` samples presentation without modifying simulation state: a 30° held-direction lean that deepens to 45° (parallel to the deflector face) during the final 180 ms of approach, a springy impact squish, and a small exponential camera follow through both reflections. Each lane has walls on both sides. Turn heights fall on multiples of the lane width, so the track is a grid of square cells. Deflector faces are placed only by the run's turn points, not by the arrow's size: each face is a diagonal of one cell through its turn point, ending on wall corners. Both faces of a turn span the same rows, each turn opens exactly one cell of the wall it crosses, and a quick reversal meets in a wedge at the wall. A pane is a flat line across its lane, wall to wall, through its turn point, and leaves the walls closed. The arrow is drawn around its centre. Holding a direction leans it 30°; it deepens to 45° before an entry, swings out to 65° mid-transfer and back to 45° by the exit, so its tip lies along both faces at contact, then points straight up the new lane. Each contact squishes it along its length (30% shorter) with a small springy overshoot. Buzzing shakes it ±14° on 32nd notes; breaking a pane squishes it a little less and scatters the pane's shards forward. Holding a direction drifts: faint streaks spray from the tail, away from the lean. Buzzing throws short streaks off both wing tips. The renderer keeps gates and wall gaps on screen until they scroll off, even after the engine has dropped those gates. Contact flashes, directional sparks, and a short corner-preserving trail share the run timeline and freeze on pause. Reduced-motion preferences disable camera motion, deformation, and sparks, but keep a static hold lean (and drop the buzz shake). Deflector hits are untuned filtered-noise thuds (entry low, exit quieter and brighter; `?hit=tick|thud|snap|knock|tone` auditions alternatives), and a break is a short snare-like crack. While running, drifting adds a faint mid hiss panned toward the held side, and buzzing a faint noise rattle chopped on 32nd notes.

## Checks

`npm test` runs deterministic simulation, input, and WebMCP action-contract tests. `npm run typecheck` checks TypeScript. `npm run build` creates the Sites deployment build. Browser-native WebMCP registration requires a supported browser context; the unit tests do not substitute for that integration check.
