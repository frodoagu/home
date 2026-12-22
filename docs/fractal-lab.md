# Fractal Lab

**Fractal Lab** is one app of the agu.com.ar site, at
`https://agu.com.ar/app/fractal-lab`. It has the Mandelbrot set in 2D with
deep zoom, the Mandelbulb in 3D, flights through raymarched scenes, and the
visuals that follow Trance Lab's music. It all runs in the visitor's browser
(WebGL2 and canvas), so the Pi only serves static files. It was the Mandelbrot
explorer at `/app/mandelbrot`. The visuals used to be a page of the sampler
(`psy.agu.com.ar/visuals.html`).

| Piece | Where |
|---|---|
| App (React, WebGL2 shaders, no 3D library) | [`images/home-site/src/apps/fractal-lab/`](../images/home-site/src/apps/fractal-lab) |
| Registry entry, the tabs' titles and descriptions | `fractal-lab` in [`registry.jsx`](../images/home-site/src/apps/registry.jsx) |
| Old-address redirects | [`charts/agu-spa`](../charts/agu-spa/templates/configmap.yaml) (`/app/mandelbrot…`), [`charts/psy-sampler`](../charts/psy-sampler/templates/configmap.yaml) (`/visuals.html`) |
| The sampler's side of the visuals | [`images/psy-sampler/src/visuals/`](../images/psy-sampler/src/visuals) (`feed.js`, `launch.js`) |

The site's build, tests and deploy are the usual ones ([agu-spa.md](agu-spa.md)).

## Tabs and routes

| Route | Tab | Code |
|---|---|---|
| `/app/fractal-lab` | 2D | `plane/` |
| `/app/fractal-lab/3d` | 3D | `space/` |
| `/app/fractal-lab/visuales` | Visuals | `visuals/` |
| `/app/fractal-lab/ajustes` | Settings (`noindex`, not in the sitemap) | `SettingsTab.jsx` |

A tab is a **mode** of the registry entry (`modes` in `registry.jsx`), routed at
`/app/:slug/:mode`. `AppHost` shows `NotFound` for a mode the app doesn't list,
and looks it up with `Object.hasOwn`, so `/app/fractal-lab/toString` is a 404.
`seo.js` prerenders one page per mode, each with its own title, description and
JSON-LD, plus a body that links back to the app. A mode with `index: false`
gets `noindex` and is left out of the sitemap. `FractalLab.jsx` is the shell:
the header, the tab links (`aria-current`) and the tab itself, re-mounted
on every switch (`key`).

The paths keep their Spanish slugs, like the rest of the site. agu-spa's nginx
answers `/app/mandelbrot` and anything under it with a 301 to the same path
under `/app/fractal-lab`. The sampler's nginx sends `/visuals.html` to
`/app/fractal-lab/visuales`, for a TV or a bookmark still on it.

## Settings

The tabs share one set of settings, kept in two localStorage keys:

- `fractal-lab:ajustes`: the palette of the 2D, the Mandelbulb and the flights
  (one of `PALETTES`; the show picks its own, P), the quality (`high` / `medium` / `low`: the 3D's render
  scale and the flights' raymarch level) and the motion (`system` follows
  `prefers-reduced-motion`, `calm` and `full` override it).
- `fractal-lab:visuales`: the show's strobe level (`showSettings.js`). The
  show writes it itself (slider, S key), and the Settings tab shows it too.

`settings.js` keeps them in a module store read through
`useSyncExternalStore`, so every tab sees a change at once. Its server
snapshot is `DEFAULTS`: the prerendered HTML has the defaults, and a
browser's saved values come in after hydration, without a mismatch.

## 2D: GPU while float32 is enough, CPU after that

The 2D tab draws the same picture with two engines and picks one per frame:

- **GPU** (`planeGl.js`, WebGL2): one fragment shader runs z ← z² + c per pixel
  in float32, with the CPU's smooth colouring copied exactly (`ESCAPE2`,
  `COLOR_CYCLE`, the same cosine palettes). The whole view renders in one draw, so
  dragging and zooming stay fluid.
- **CPU** (`computeRows` in `mandelbrot.js`, doubles): a small preview first,
  then the full resolution strip by strip. A new view cancels the render in
  progress.

`gpuFits(view, width)` decides. A pixel must stay wider than
`GPU_MARGIN` (4) float steps at the view's coordinates:
`span / width > 4 · 2⁻²³ · max(1, |cx| + span, |cy| + span)`. Past that point
float32 draws blocks, so the CPU takes over: around 50k× zoom at the presets, and
earlier far from the origin. A badge on the picture shows the engine (⚡ or
CPU). The 4K export (`exportDims`, 3840 px on the long side) always runs on the
CPU, so it works at any depth. Iterations stop at 1200 on the slider, under
the shader's `MAX_GPU_ITER` (4096).

The math is in `plane/mandelbrot.js`, tested in `mandelbrot.test.js`
(including `gpuFits` at the presets and deeper).

## 3D

`Space.jsx` picks a scene: the Mandelbulb explorer, or a flight through one of the
show's scenes (fractal tunnel, gyroid flesh, fractal reef).

### Mandelbulb explorer

`space/BulbView.jsx` (the camera in `camera.js`, the shader in
`mandelbulb.js`, rendering in `bulbGl.js`):

- **Camera**: an orbit around a target, z up (`yaw`, `pitch`, `dist`, from
  `MIN_DIST` 2e-3, about 1300× closer than the start, to `MAX_DIST` 8; closer in, float32 turns the surface to grain). Drag rotates. The wheel or a pinch zooms
  toward the target. Right drag, shift-drag or two fingers pan. A double click
  marches a ray in JS (`march()` over `bulbDE`, a copy of the shader's
  distance estimate) and makes the surface it hits the new target, so you can
  zoom far into any spot.
- **Power** 2-16 (start 8) and **iterations** 4-24. **Detail** (fine / normal
  / fast) scales the surface's epsilon, which follows the pixel cone: a
  pixel's width at that distance. Close up, the surface stays as sharp as
  the screen.
- **Rendering**: while the camera moves, a preview at 40 % of the
  quality's size (110 march steps, no shadows) renders into a framebuffer and is
  scaled onto the canvas. After the view has been still for 160 ms it sharpens,
  in strips of about 2¹⁷ pixels per frame (320 steps, soft shadows), so the
  page never hangs on a slow GPU. The canvas keeps its drawing buffer between frames
  (`preserveDrawingBuffer`), which is what lets strips build up.
- **Export**: the same strips at 3840 px on the long side (480 steps), read
  back with `readPixels` into a 2D canvas and opened as a JPEG in a new tab
  (`exportTab.js`: the tab opens on the click, before the render, so popup
  blockers allow it). That tab takes the front, and Chrome throttles a page
  left behind to about one animation frame a second, or none. So both
  exports, 2D and 3D, step on message-channel tasks (`runTasks`), which keep
  coming.

### Flights

`space/FlightView.jsx` runs the show's own renderer (`visuals/renderer.js`)
with a single scene, without music, in the app's palette (the shaders take a
custom palette when `uPalette` is -1, through `uPalA`..`uPalD`). The viewer
drives:

- **Speed**: the slider or the wheel. The tunnels (`kifs`, `gyroid`) fly both
  ways down their path, so below 0 you go backwards. The reef only flies
  forward: its flight (`flight.js`) steers through the gaps.
- **Look around**: drag turns the view (`uLook`: yaw, pitch, a steering flag
  and the path distance). With the flag set, the shaders take the camera's
  z from `uLook.w` instead of the beat-driven `uPush` and drop the roll. A
  double click looks ahead again.
- **Another variant**: new random `uVar`, the four numbers each scene builds its variant from.

With no music, the glows the show lights on the beat, the lead and the hats
burn steady (`uMusic` 1, `uLead` and `uPerc` 0.3). Without them, the gyroid
and the reef go nearly black.

## Visuals

The Visuals tab is a show: raymarched 3D fractals, mandalas, a fractal tunnel
and organic textures (some of them living simulations), following the music.
It is WebGL2 only, with no library: the 3D is raymarched in fragment shaders.
The code is under `visuals/`:

```
source ──events──> stage ──frame──> director ──scene, strobe──> renderer
(Trance Lab,       (clock,          (VJ: which scene,          (WebGL2: scene
 mic, idle)         envelopes)       when, palette)             -> post -> canvas)
```

`Visuals.jsx` loads `show.js` and `sources.js` only when the tab opens, so the
rest of the site never downloads them and the prerender never runs them.
Opened by Trance Lab, the show takes the whole window (`mountShow` on
`document.body`), and Esc closes the window. Opened any other way, it plays
inside the page (`inline`, `canClose: false`), at rest until 🎤.

### Sources

`sources.js` hands over the same events wherever the music comes from:

- **Trance Lab** (`openerSource`): the sampler's 🌀 opens this tab in a window
  of its own (see [the protocol](#trance-labs-window) below). Its events come
  straight off the engine: every lane's hits per step, the bar lines, lane
  changes, FX, the build's sweep and the drop, each with the time it leaves
  the speakers. So the show hits on the kick itself, not on an FFT guess, and
  knows a build from a drop. Levels come from an AnalyserNode on the
  sampler's output (before its Volume knob), ~30 times a second.
- **Microphone** (🎤, `listen.js`): band levels from an AnalyserNode.
  Kicks and hats are rises well above the band's recent rises. The tempo
  comes from the gaps between kicks (folded into 110-180 BPM), with bar lines
  every four beats on that grid. Six beats without a kick make a breakdown, and the
  kick coming back makes a drop. This is how a phone or a TV's browser follows music
  playing in the room. Echo cancelling, noise suppression and auto gain are off.
- **Idle**: with nothing playing (sampler stopped, no window, no mic), a clock
  at 140 BPM sends bar lines and no hits, marked `rest`. The show keeps
  drifting, but nothing pulses on the beat, and the shaders' `uMusic` fades the
  beat-locked glows out with it.

### Trance Lab's window

The two sites are different origins, so BroadcastChannel can't connect them;
they use `postMessage` through `window.opener`:

1. The sampler's 🌀 (`launch.js`) runs `window.open(VISUALS_URL, "psy-visuals",
   "popup,…")`. It does not use `noopener`, because the window needs its
   opener. While that window is open, a second click focuses it instead of
   reloading it.
2. Every `HELLO_MS` (1.5 s), the window posts `{type: "hello"}` to
   its opener. A hello carries nothing, so its target is `"*"`.
3. The sampler's feed (`feed.js`, started in its `main.js`) notes the hello's
   `event.source`, but only when `event.origin` is the visuals' origin. It
   posts to that window for 4 s after each hello, and only to that origin. Its first answer
   brings the window up to date: the playing lanes, the bar grid, a build in
   progress, the frenzy and the vinyl brake, plus whether it plays and the BPM. A window opened mid-song catches up that way.
4. Events go out in batches (one `postMessage` per microtask), with their times
   as wall-clock ms (`timeOrigin` + `performance.now()`), because each window's
   `performance.now()` starts at its own zero. `fromWall` puts them back on this
   page's clock. Levels go as `{type: "levels", low, mid, high}`.
5. The window only takes messages whose `source` is its opener and whose
   origin `isSampler()`: `https://psy.agu.com.ar`, a preview
   (`https://pr-<n>-psy.agu.com.ar`), or any `http://localhost:<port>` in a
   dev build. Anyone can open this page, so the check matters. After 4 s without
   a word, the sampler counts as gone and the show goes idle.

Neither site may send `Cross-Origin-Opener-Policy: same-origin`: it would set
`window.opener` to null, and the window would never hear the sampler. To
develop both locally, build the sampler with
`VITE_VISUALS_URL=http://localhost:<site port>/app/fractal-lab/visuales`.

### Stage, director and strobe

The **stage** (`stage.js`) holds early events until their time. It gives each
frame the beat and bar phase, an envelope per layer, the energy (from the
layers playing and the levels), the build's progress and the beats since the
last drop.

The **director** (`director.js`) picks scenes by mood: calm without a kick,
peak for 16 bars after a drop, high otherwise. It changes scene on a bar line:
when the lanes changed and the scene has had 4 bars, or after 16 bars (8 at
the peak). A drop cuts to a peak scene with no crossfade; anything else
crossfades over a beat.

Silence is always the Mandelbulb. When the music stops, the director
crossfades to it (unless 🔒) and changes nothing until the music is back. The
music then starts on it and counts its bars from there. A set's ending works
the same way: when the 🌅 outro's frenzy ends, the director crossfades to the
bulb (unless 🔒) and holds it through the fade and the vinyl brake, so the set
stops on it. A scene picked by hand in silence or in that ending stays.

Every pick is a hash of the lanes and the bar, never `Math.random`, so the
same seed played the same way gives the same show.

The director also drives the **strobe**:

- 8ths through the drop's bar.
- 16ths rising over the build's second half.
- The kicks through the peak.
- A set's frenzy (🌅, 16 bars or more) at full: 16ths, then 32nds over its
  second half. At a strobe of 75 % or more, the colours flip on every other
  16th, and every beat cuts to a new scene and palette (unless 🔒).

The strobe starts at full, behind a one-time photosensitivity warning. The
slider or S takes it down to 0, and `fractal-lab:visuales` keeps the viewer's
level.

### Motion

**Motion** (`motion.js`) is how the beat moves the picture. The envelopes are
for light only. Added to a position (a zoom, a warp, a camera distance), an
envelope snaps out on the hit and slides back over the next frames: a
broken boomerang.

Instead, each kick (and each bass note, a little) throws the picture forward.
It is a velocity that eases in over 60 ms and that friction brakes over
~380 ms, and it goes further the deeper the beat (an accent, a loud low end).
The shaders read three values from it:

- `uPush` is the distance travelled, and it only goes forward. The scenes
  move along it: the fractal tunnel flies on, the liquid's current rushes and
  settles, the mandala grows, the bulb's orbit swings.
- `uSurge` is the speed, eased. It is for what may swell with the beat: a
  tunnel's field of view, the gyroid's throb, the trails' zoom.
- `uHeart` is the one beat a shape may scale with. Each kick gives a lub
  70 ms after it and a softer dub 0.4 of a beat later. Each is a pulse
  (t²·e^-t) that leaves 0 and comes back to it with no speed, so nothing
  snaps. It is summed from the hits' own times, so every frame rate sees the
  same beat. The Mandelbulb beats with it, scaled whole (distances too, so
  the march holds), and its rim and glow flare on it.

Kicks near a drop also shake the camera: a tremor of at most 0.5 % of the
screen that dies out in ~170 ms. Its strength fades over the bars after the
drop, to ~12 % far from one. POST applies the shake and leaves the trails
where they were, so a shake smears the edges into the colour fringes.
Reduced motion (the setting, or `prefers-reduced-motion` under `system`)
turns the tremor off.

### Renderer

The **renderer** (`renderer.js`, shaders in `shaders.js`) draws each scene into
a target, and the previous scene into another while they crossfade. POST mixes
them with its own last frame (trails) and adds the strobe, and FINAL puts the
result on the canvas.

All of the post-processing takes the synthetic edge off:

- **Bloom**: BLOOM keeps the scene's bright parts at a quarter of its size, and
  BLUR runs a 9-tap Gaussian over them twice each way (the second pass twice as
  wide). POST adds the bloom back, less where the frame is already bright, so a hot
  centre glows instead of burning to white.
- **Haze**: three octaves of slow noise drift across the screen as smoke, thin
  at rest and thicker with the energy (`uHaze`), lit by the bloom. The light
  catches in it the way it does in a club's smoke.
- **Lens and grade**: a touch of barrel distortion, colour fringes that grow
  toward the edges (more on the kick and the tremor), a soft S curve, blacks
  lifted a hair, a little less saturation, then the vignette.
- **FXAA and grain**: FINAL smooths the upscaled frame's edges (FXAA in its
  luma-edge form, on the render's own texels). Only then does it add an
  animated grain at screen resolution, stronger in the mids, so the grain
  stays sharp and never feeds back into the trails.

Scenes render below the canvas resolution. One `level` sets both that share
(30-100 %) and the raymarch steps. It follows the frame time (down above
22 ms, up after 1.5 s below 18 ms), so a phone or a TV gets a softer picture
instead of a slideshow. The canvas never goes past 1920×1080 pixels.

### Scenes

- **Mandelbulb**: a whole power from 6 to 10, each step tilting slowly, an
  orbit the beat swings along, a heartbeat on the kick.
- **Fractal tunnel** (`kifs`): a bore through an Apollonian gasket or a
  kaleidoscopic fold, with rings of light per beat. The fold's branches cross
  the bore here and there, never nearer the camera's path than `CLEAR`.
- **Mandala**: a flower, rings of lotus, daisy or cosmos petals opening
  forever out of a seed head of Fibonacci spirals.
- **Liquid** (`flow`): fbm warped by fbm warped by fbm (domain warping), lit
  in relief: marble with veins, an oil slick's thin film or a nebula with
  stars. Each kick sends the current rushing on, and friction brakes it.
  The director shows it only in breakdowns.
- **Julia**: c walks the rim of the Mandelbrot set's main cardioid (or of the
  bulb left of it), so the set always sits on the edge between one shape and
  dust. Each beat walks it further along that rim. It has escape bands, a
  boundary glow from the distance estimate and orbit traps inside. There is no
  deep zoom: highp floats pixelate past ~1e-5. The 2D tab is where the deep zoom is.
- **Gyroid flesh** (`gyroid`): the gyroid minimal surface thickened into a
  wall and flown through, wrinkled by a finer gyroid, throbbing as the beat
  flies through it, with veins of light on the lead.
- **Fractal reef** (`coral`): Knighty's pseudo-Kleinian fractal (box folds and
  sphere inversions), repeated along the flight; polyps glow with the hats.
  The flight (`flight.js`) turns on the beat and steers through the reef's
  gaps:
  - Each kick (each bar in a breakdown) puts a corner just ahead of the camera.
    The flight tries up to 12 hashed ways out of it, 10-30° off the heading
    first and 30-70° after, and takes the first with a unit of open water ahead
    (or else the freest).
  - It measures the reef with `reefAt()`, a JS copy of the shader's distance
    estimate (keep the two in step). It turns off the beat only to dodge, when
    the way ahead closes within 0.3.
  - Nothing is bored out in the distance. As a last resort, the shader cuts away
    only what still comes within a cone from the camera (0.1 wide) to a point
    0.3 ahead. `flight.test.js` checks that this never fires over 30 s of kicks.
  - Picks are hashed from the turn's count, so the same song flies the same
    way. Reduced motion flies straight.
- **Cells** (`cells`): a tissue that grows by mitosis.
  - Each square of a lattice holds a mother cell. Over a 16-beat generation, it
    splits in two on one beat and each half splits again on a later one. The
    nucleus glows and parts while a furrow pinches in from the rim, so some
    cells divide on every beat.
  - The view zooms in ×2 per generation. That lands the four granddaughters on
    the next generation's mothers, so it grows forever with no seam.
  - It has Voronoi membranes from the exact distance to each border, grains,
    and an out-of-focus layer behind. A ripple per kick swells them. The field
    is dark or stained.
  - Like the liquid, the director shows it only in breakdowns.
- **Romanesco** (`phyllo`): buds on two families of Fibonacci log spirals (a
  lattice in log r and angle, so one `floor()` finds a pixel's bud), growing
  out forever. Each bud can be a smaller head of buds.
- **Hyperbolic tiling** (`hyper`): a {p,q} tiling of the Poincaré disc. Mirrors
  and circle inversions fold each point into one triangle, and the tiling
  drifts under a Möbius translation. A ring of tiles lights up per beat.
- **Turing patterns** (`turing`) and **Physarum** (`physarum`) are living
  simulations (next section).

Each scene takes four numbers from the director (`uVar`) for its variant.

**Simulations** (`sims.js`): these two scenes carry a state from frame to
frame. They step it in float textures before they draw, and read it as
`uState`.

- `turing` is Gray-Scott reaction-diffusion on a torus (256 rows, four
  regimes: coral, mitosis, a maze, worms). Each kick drops more B on a spot
  hashed per beat.
- `physarum` is Jeff Jones' slime mould. 131k agents in a float texture smell
  the trail ahead, ahead-left and ahead-right, turn, and move. They land on
  the trail as points (additive blending), and a 3×3 blur spreads and fades
  them. It has four species and three starts.

Steps follow show time (`RATES`, carrying the fraction, capped per frame), so
the pace doesn't depend on the frame rate. The picture itself does, a little,
so a seed gives the same scene choices everywhere, but not the same pixels. A
scene that comes in starts from a fresh state and grows on screen. Both need
`EXT_color_buffer_float`; without it, `renderer.supports()` returns false and
the show leaves them out.

### Keys and touch

| Key | Action |
|---|---|
| ← → or space | change scene |
| 1-9 and 0 | pick a scene |
| L | hold the current scene |
| P | change palette |
| F | flash |
| S | strobe: 100 / 50 / 0 % |
| M | microphone |
| H | hide the HUD; it stays hidden until H again, except while the mouse moves or on a tap |
| Enter | fullscreen |
| Esc | close |

Keys typed in an input are ignored. On touch: swipe sideways to change scene,
tap to flash, double tap for fullscreen. A Screen Wake Lock keeps the display
on while the show plays.

## WebGL notes

- **A new canvas per mount** (`mountCanvas` in `gl.js`). React's StrictMode
  runs every effect twice in dev. Destroying a context calls `loseContext()`,
  and a canvas whose context was lost never gives a new one. So each mount of
  the 2D, 3D and flight views creates its own canvas and removes it on cleanup.
  The pointer handlers sit on a wrapper div, which stays.
- **A loss we caused isn't a loss.** `webglcontextlost` arrives asynchronously,
  after `destroy()`, and on a page that already holds the next canvas. `gl.js`
  ignores the event once destroyed, so the "no WebGL2" notice doesn't cover a
  working render. A real loss falls back: the 2D tab goes to the CPU, and the
  3D shows the notice.
- **Heavy code loads on demand**: the show, its sources, the renderer and the
  reef's flight are dynamic `import()`s in effects. They stay out of the
  site's main bundle and out of the prerender.
- **The shaders have no unit tests**: render them in a browser after a change.
  The pure JS around them is tested: `mandelbrot.test.js` (2D math,
  `gpuFits`), `director`, `stage`, `motion`, `flight`, `listen`, `sims`,
  `sources` (the opener protocol against fake windows, `isSampler`) and
  `show` (keys, settings, adaptive quality, every scene named in every
  language).
