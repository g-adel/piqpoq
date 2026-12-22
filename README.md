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

`lib/game/input.ts` records timestamped input from independent sources. It has no simulation reference. `engine.ts` advances the run timeline and samples that record only at entry collisions. Transfers and exit reflections are automatic. `controller.ts` connects the pieces without rendering React on every frame.

Presentation reads the run and never writes to it. `theme.ts` holds the lights and when they step up, `motion.ts` samples poses and camera from run time, `renderer.ts` turns a moment of the run into shapes, and `stage.ts` lights and draws them with WebGL 2. `arrangement.ts` holds the backing track as data, `synth.ts` makes every sound, and `audio.ts` keeps the synth on the run's clock.

140 BPM; half-beat lateral travel; a one-bar (four-beat) lead-in. World speed stays constant. `rhythm.ts` places every entry on an eighth-note grid, counted in fours: 4-beat bars grouped into 4-bar phrases. Each phrase plays a 2-bar groove as A B A, then a fill that leads into the next downbeat. Hits are voiced like a kit: kicks become deflectors, and snares on the backbeat (beats 2 and 4) become panes. The opening tier is all kick; from tier 1 on, backbeat hits are snares 50–65% of the time, and a repeated bar keeps its voicing. Grooves are loosely drawn from drum and clave patterns (half time, backbeat, charleston, tresillo, son and rumba clave, offbeat runs) and arranged in tiers that open every two phrases, with occasional easier phrases for breathing room. Entries are always at least one beat apart. A pane takes no time and no turn, so the run carries straight on. A seeded generator keeps transfers inside five lanes and maintains a bounded lookahead.

## Look

The scene is black, and everything visible is a light or is lit by one. Shapes stay flat, opaque and vector-sharp. Each carries two colours: how much light it gives off, and how much it reflects. `stage.ts` gathers the light into progressively softer copies, then uses them as the halo around each source and as the illumination on lane floors. Nothing else lights the scene, so anything far from a source is black.

Each colour means one thing, named after the gas in a tube of that colour: neon (orange-red) is an edge you must hit, argon (pale blue) is a pane you must buzz through, and krypton (white) is you. Rails are the same tubes barely powered.

Everything on the track is a string under tension: it hums with the beat, bends when struck, and rings down. Everything struck also gets hot, and cools along one ramp: white, amber, orange, deep red, dark.

- **Lanes.** Each lane is its own channel, with a pair of rails, a floor lit from the rails inwards, and a dark gutter before the next one. Where a turn passes, its strings run on across the gutter at their own angle and the rails are cut along them, so turns in a row form one unbroken diagonal.
- **Current.** The lane the path runs through is powered up to its next gate. The light swells from just behind the arrow, takes on the gate's colour close to it, and never starts or stops at a line. Each beat sends a brighter packet ahead.
- **Turns.** A turn is two strings stretched across the lanes it joins, each with a bank of fainter echoes fading into the corner the arrow never enters. Strings are placed only by the run's turn points: each lies on a diagonal of one cell. The next one arms, trembles as the arrow closes in, and bends when struck; the bend runs back through its echoes.
- **Panes.** A tight bundle of strings, wall to wall. Buzz at it and it resonates, harder and harder, until it snaps, and the ends whip about on the rails.
- **Heat.** A contact leaves a hot spot on the string that spreads into its echoes and cools within a second, on the cold grey string as much as the red one. The next red string warms as the arrow closes in, and embers come loose from it. Contacts throw sparks and slower embers. The arrow carries heat from hit to hit, so it and its trail run hotter as gates come faster. Leaning at a rail warms it, and a pane's broken ends glow.
- **Strikes.** A hit plucks the rails and sends its colour running along them, strongest in its own lane. It also sends a ring through the whole picture that bends what it passes, with a little colour fringing while it does. The arrow itself stays sharp.
- **Arrow.** Holding a direction leans it 30° on a spring. It deepens to 45° in the last 180 ms, swings to 65° mid-transfer and is back at 45° by the exit, so its tip lies along both strings at contact. Contacts squash it by up to 30%. Buzzing shakes it ±14° on 32nd notes.
- **Marks.** Leaning lights the leading edge, presses the rail outwards and carves a line off the outer wing. Each wing's line arcs through a turn and becomes a wave while buzzing. Fading outlines follow fast swings. Close to a pane, charge jumps between it and the arrow while you buzz.
- **Crash.** The arrow comes apart, the picture tears, and the lights trip. The wreck stays in view for 0.42 s before the message opens, while it cools, embers drift up, and everything comes to rest.
- **Camera.** It follows the arrow through both reflections, banks slightly (under 1°) into a turn, eases out ahead of a gate and punches in on contact.

A run is split into sections of two phrases, the same span as a rhythm tier. Each section turns the voltage up one level and sends a bar of light up the track. It tops out at the fifth section.

Everything above freezes on pause. Reduced-motion preferences turn off camera motion, vibration, distortion, flicker, embers and debris, and keep a static hold lean.

## Sound

The backing is incomplete on purpose. It plays a pulse, a drone and, as sections open, bass, hats, shaker and ride, all in even subdivisions. The kicks and snares of the groove are never in it: they sound only when you hit a deflector (kick) or break a pane (snare), so clean play is what completes the beat. Kicks and hits push the drone and bass down for a moment, which makes them pump with your playing. A riser leads into each section.

Hits are drums rather than notes: a falling sine body, a noise surface and a little of a small dark room, panned gently by lane. `?hit=thud|tick|snap|knock|tone` in the URL auditions other surfaces; thud is the default. Holding one direction adds an octave and a fifth to the drone's chord, panned toward it and opening up the longer you hold. Buzzing adds a growl chopped on 32nd notes, in time with the track.

## Checks

`npm test` runs deterministic simulation, input, motion, light-contrast, arrangement, audio-timing and WebMCP action-contract tests. `npm run typecheck` checks TypeScript. `npm run build` creates the Sites deployment build. Browser-native WebMCP registration requires a supported browser context; the unit tests do not substitute for that integration check.
