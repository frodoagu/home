# psy-sampler

**Trance Lab** (formerly Psy Layers DAW): a free online DAW for psytrance and techno in the browser, at `https://psy.agu.com.ar`. Each button loops a
layer (kick, bass, percussion, lead, pad, glitch; 9-15 sounds per layer) over a
grid of 32 sixteenths (2 bars), plus a layer of classics (famous melodies,
whole, several loops long) played by hand; FX are one-shots outside the loop. **Everything
is editable**: every button has a ▾ that opens its editor (steps, notes, synth,
knobs, filter and distortion), any sound can be duplicated and renamed, and a
signed-in user can upload samples to their profile and play any sound through
one. A DJ filter sweeps the whole mix. An autopilot builds a track
on its own in the chosen style (house, tech house, techno, progressive
psytrance, psytrance, psytech, hi-tech, goa, dark psy) from a shareable seed that also decides how each
sound sounds; its sections can be forced and queued, or planned by a language
model (✨ AI: Chrome's built-in one or an LM Studio endpoint, both on the
listener's machine, or the listener's own OpenAI, Anthropic or Google Gemini
account, linked with an API key). A second one, the snapshot autopilot, plays the user's
saved snapshots in order instead. What plays exports to WAV, as a loop or as a
live recording, and 🌀 turns the screen into a show of fractals, mandalas
and organic textures that follows the music ([Visuals](#visuals)).
The UI is in Spanish, English, Portuguese and French. All audio is synthesized in the
browser with Web Audio (the pod only serves ~200 kB of static files), except the
users' own samples, which psy-sync keeps.

| Piece | Where |
|---|---|
| Code (Vite + vanilla JS, no runtime dependencies) | [`images/psy-sampler/`](../images/psy-sampler) |
| Cloud save (Bun + SQLite) | [`images/psy-sync/`](../images/psy-sync) |
| Chart (nginx) | [`charts/psy-sampler/`](../charts/psy-sampler) |
| Argo CD Application | [`apps/psy-sampler.yaml`](../apps/psy-sampler.yaml) |
| Image auto-update | [`psy-sampler-imageupdater.yaml`](../charts/argocd-image-updater/templates/psy-sampler-imageupdater.yaml) |
| CI | [`psy-sampler-test.yml`](../.github/workflows/psy-sampler-test.yml) (lint + tests + build), [`psy-sampler-image.yml`](../.github/workflows/psy-sampler-image.yml) (arm64 image → GHCR), [`psy-sync-test.yml`](../.github/workflows/psy-sync-test.yml) and [`psy-sync-image.yml`](../.github/workflows/psy-sync-image.yml) (the same for the API) |

## Audio engine

```mermaid
flowchart LR
  subgraph lanes["one lane per playing variant: input → insert → GainNode"]
    K[kick] & BK[background kick] & B[bass] & P[percussion ×n] & L[lead ×n] & PD[pad ×n] & G[glitch ×n] & CL[classic ×n]
  end
  FX[one insert + GainNode per playing FX]
  lanes --> M[master 0.7] --> DJ[DJ filter] --> SW[drop sweep] --> MA[mastering] --> O[out] --> V[volume] --> D[destination]
  FX --> M
  lanes -. send .-> DL[delay 3/16] -.-> DJ
  lanes -. send .-> RV[reverb] -.-> DJ
  FX -. send .-> DL & RV
```

### Scheduler (lookahead)

| Parameter | Value | What for |
|---|---|---|
| `TICK_MS` | 25 ms | tick period (page `setInterval` + worker clock) |
| `LOOKAHEAD` | 120 ms | how far ahead of `ctx.currentTime` it schedules |
| `LOOKAHEAD_HIDDEN` | 1.5 s | the same while the tab is hidden |
| `SAFETY` | 15 ms | nothing is scheduled closer than this (see Gotchas) |
| `FADE` | 30 ms | linear fade of a lane on a variant change (on the next step) or on Stop (right away) |
| `START_DELAY` | 60 ms | where step 0 lands on start |

Every tick reads `stepDuration(bpm) = 60 / BPM / 4`, so the slider applies live.
The next step's time is always the previous one + the duration in force when it
was scheduled, so a BPM change only stretches the steps from the cursor on:
what's already scheduled doesn't move and the grid doesn't drift. Measured in
Chromium (145 → 175 BPM): ~413 ms kick intervals, **one** in-between transition
beat (e.g. 378 ms = two sixteenths already scheduled at 145 + two at 175), then
~343 ms.

**Background tabs.** A hidden tab throttles the page's timers (one tick a second
or less), which would let the 120 ms queue run dry and leave holes. Two things
keep it fed: the same tick is also driven by a dedicated worker
([`clock.worker.js`](../images/psy-sampler/src/audio/clock.worker.js)), whose
timers aren't throttled, and while `document.hidden` the lookahead grows to
`LOOKAHEAD_HIDDEN`, longer than a throttled tick. The cost is that a BPM change
made right after coming back to the tab takes up to that long to be heard; lane
changes are unaffected (they fade on the next safe step, as always).

The pure logic (`collectSteps`, `nextBeatTime`) lives in
[`timing.js`](../images/psy-sampler/src/audio/timing.js), without Web Audio, and
is tested on its own.

### Changes on the bar line

`engine.onBar(fn)` registers a callback the scheduler calls right before queuing
the first step of each bar (steps 0 and 16), with its time. If it returns a map
of lanes, those lanes come in **exactly on that step**: no backfill, the old
lane fades out right there. An empty map fades everything out on the bar and
lets the timer wind down on its own. Everything that has to land on the grid
goes through it:

- **On the beat** (switch, on by default): while the loop runs, a click changes
  nothing yet; the new selection is queued (a pulsing dashed outline on what
  comes in, a pulsing fill on what goes out) and applies on the next bar.
  Clicking again before the bar cancels the queue. With the loop stopped, or
  the switch off, a click applies right away. **Double-clicking** a tile skips
  the wait: the second click (the event's `detail` 2) applies what the first
  one asked for right away and empties the queue; with nothing waiting it does
  nothing, so it never goes on-off-on.
- **⏺ Arm** (in the top bar, only while stopped) builds the start: armed, a
  click queues like "On the beat" does (a second click takes it back out, a
  double click counts once) and nothing sounds; **▶ Play** starts everything
  queued together from step 0, a queued snapshot included. Stop arms with
  what was playing queued (dotted) and hides itself, so ▶ Play sits in its
  slot and brings that mix back; the autopilot, armed, takes the queued mix
  and starts. FX still fire at once. The keyboard's play/pause and stop keys
  press the same buttons (`mediaKeys.js`, see *Gotchas*), and so does a
  connected [DDJ-FLX4](#ddj-flx4).
- **Autopilot** (see below), at every loop start.
- **Snapshot autopilot** (see Snapshots), on the loop start where a snapshot
  has played its bars.
- The editors' **🔀 Improvise**, at every loop start.
- The editors' **🎲 New part**, at the next loop start.
- The editors' **×2 hits**, **Reset** and **Reset hits / notes**, at the next
  bar line (see below).
- The kicks' **⏫ Build-up**: takes over the next bar and hands it back on the
  one after (see below).
- **Snapshots** (see below): a click plays the saved moment from the next bar,
  always, even with "On the beat" off.
- **💥 Drop** (in the autopilot row, next to 🌅; only while the loop runs): armed, the
  next bar line starts a drop, the same one the autopilot plays into its peaks
  (see *Drops* below), with a riser fired on its first bar and an impact on
  the drop. A second click before that bar line disarms it. Under the
  autopilot it doesn't run on its own: it queues a Peak first and makes the
  section end after the next loop (`dropNext`), so that loop is the pilot's
  drop; ✕ on the queued Peak takes it back. Under the snapshot autopilot it
  is the drop by hand, over whatever snapshot plays.
- **BPM change**: the BPM slider is the target. With the loop running,
  dragging only previews it in the readout ("145 → 150"); letting go (an
  arrow key, or the mouse wheel 400 ms after its last notch: a BPM per 100 px
  of `deltaY`, so a trackpad adds up) starts the ramp "over [1-32 bars]",
  one linear stretch on each bar line (`rampAt` in `tempo.js`), landing
  exactly on the target on the last one. While it runs the slider stays on
  the target and the readout says where the BPM is; a hand on the slider
  (`held`) is never moved under it. The in-between BPM goes to the engine
  with decimals, and rounded to the readout and to storage. The scheduler
  reads the BPM every tick, so each stretch comes in at most one step after
  the line. With the loop stopped there are no bars: the slider changes it
  right away. ■ Stop ramp (shown only while one runs), Stop, Tap, or the
  slider back on the BPM it plays at cut it short; a new target takes over
  from wherever the BPM is.
- **One row**: the top bar fits one row from about 1366 px wide (a 1080p
  screen at 125 % zoom is 1536): Visuals and Help show only their icons,
  💥 Drop sits in the autopilot row, and under 1800 px the language goes to
  its select and the cloud pill to its ☁ (its words stay in the tooltip).
- **Tap** (left of the BPM): tap along to another track, or psy-sampler on another
  device, and the loop locks onto it, tempo and phase (one browser runs one
  sampler: see [One tab at a time](#one-tab-at-a-time)).
  - The **first tap** of a count is the 1: `engine.restart()` takes the loop
    back to step 0 of loop 0 right there, like a fresh ▶ (the bar hook sees
    bar 0 again). The tap is already in the past when the handler runs, so the
    1 plays as soon as it safely can (`SAFETY`) and the steps after it fall on
    the grid that starts at the tap; every lane fades and reopens there, so
    the steps the old grid had queued inside the lookahead don't flam on top.
  - From the **second tap** on, `tapBeat` (`tempo.js`) fits one least-squares
    line through every tap of the count (the last 32 of them): the BPM is its
    slope, rounded to the slider, and `at` is where the 1 falls on it at that
    BPM. The app sets the BPM and `engine.align(at)` moves the cursor onto that
    grid (`alignCursor` in `timing.js`): the closest step, never back past the
    cursor. Notes already queued keep their time, so the seam is at most half a
    step off; a big tempo jump leaves a short hole there instead of doubling
    the steps the old grid already played. Each tap re-aligns, so the phase
    never drifts while you keep tapping.
  - **Precision** (Monte Carlo, taps scattered σ = 15 ms around 145 BPM): the
    fit lands on the exact whole BPM 46 % of the time after 8 taps, 92 % after
    16, ~100 % after 24; first-to-last (the old way, capped at 8 taps) topped
    out at 37 %. The 1 lands ~8 ms off on average after 8 taps, ~5 ms after 16. Whole
    BPM is the point: two psy-samplers, and most produced tracks, run at
    a whole BPM, so once it is right nothing drifts. A source at a fractional
    tempo (a pitched-up deck) drifts by the rounding until the next tap.
  - **Clocks**: taps are timed by the input event's `timeStamp`, not by when
    the handler runs (a busy main thread would jitter them), and mapped to
    the audio clock through `AudioContext.getOutputTimestamp()`, which pairs
    `performance.now()` with the sample leaving the speakers (output latency
    included); without it, `currentTime - outputLatency`. What stays out of
    reach: your own tapping bias (most people tap 10-40 ms ahead of the beat)
    and any latency the browser doesn't report (Bluetooth), both of which
    show up as a constant offset.
  - Half or double time works: a tempo far outside 60-180 moves by octaves
    and the 1 stays on the first tap. A 2 s pause starts a new count; a tap
    under 120 ms after the last is a bounce and is dropped. It counts on
    `pointerdown` and on the Space/Enter `keydown`, never on the click they
    cause. With the loop stopped, taps only set the BPM.

`triggerFx(id, at)` takes a time, so the autopilot fires FX on the same bar
line.

### Why lanes instead of cancelling notes

The old variant's notes that are already scheduled (up to 120 ms ahead) and the
long tails (pad, lead) aren't touched one by one: on a variant change the
**whole lane** fades out over 30 ms and a new one opens. The old notes play
inside the fade and die on their own.

- The new lane **backfills** the steps already inside the lookahead window
  (respecting `SAFETY`), so the new variant comes in on the next step instead of
  leaving a gap of up to 120 ms.
- The old lane's fade starts **on that same step**, not on the click: the change
  is a grid-quantized crossfade, with no silent gap between variants. `Stop`
  does cut right away (immediate fade).
- Long notes (pad, melodic lead, drone) entering mid-phrase start with what's
  left of them (`eventsAt(…, entering)`) instead of waiting up to 2 bars in
  silence. That holds for any note longer than one step, including the ones you
  write in the editor.

Selection → lanes is a pure reconcile
([`selection.js`](../images/psy-sampler/src/selection.js)): `desiredLanes()`
computes the desired state and `engine.setLanes()` closes/opens the difference.
**Kick and bass are exclusive** (one lane per layer: a second variant replaces
the first; two kicks or two basses only muddy things); **percussion, lead and
pad stack** (one lane per variant, `laneKey()`). **Ctrl+click** (⌘) stacks on
an exclusive layer anyway: the extra kick or bass gets a lane keyed by its own
id, like a stacking layer's, and a plain click there leaves just that one
again (`pressVariant`). So "is it playing" is `isOn()` (any lane), never
`active[laneKey()]`. Layers always combine: a
click toggles its variant and leaves the other layers playing. The background kick is a
derived lane: it only plays when another layer is on and no kick variant is
picked (stacked ones included).

### Delay and reverb

Post-lane sends (they follow the lane's fades) to two shared buses, with a
global switch in the transport (the return glides over 30 ms):

| | delay | reverb |
|---|---|---|
| percussion | — | 0.12 |
| lead | 0.3 | 0.25 |
| pad | — | 0.4 |
| glitch | 0.25 | 0.15 |
| classic | 0.3 | 0.25 |
| FX | 0.2 | 0.35 |

Kick and bass stay dry: a tail under them only muddies the low end. The delay is
**3/16** (a dotted eighth, the classic psy echo), feedback 0.38 through a
2.5 kHz LP (each repeat darker), and it follows the BPM with a 50 ms glide (a
jump in `delayTime` clicks). The reverb is a `ConvolverNode` with a synthetic
impulse: 2.4 s of stereo noise with a cubic decay.

### Filter, distortion and the DJ filter

Every sound carries an **insert** (`data.insert`,
[`insert.js`](../images/psy-sampler/src/audio/insert.js)) between its notes and
its lane gain: a filter, then a distortion. The editor shows it as "Filter and
distortion":

| | Options | Knobs |
|---|---|---|
| Filter | off, lowpass, highpass, bandpass, vowel | cutoff (log slider, 40 Hz-16 kHz), resonance, LFO depth (±2 octaves on `detune`), LFO every 1/8 … 4 bars, LFO shape, envelope (±4 octaves) and its decay |
| Distortion | off, saturation (tanh), hard clip, wavefold, bitcrush | drive |
| Modulation | phaser, tremolo, comb, frequency shifter | phaser and tremolo: mix / depth, each with its rate (phaser 1/8 … 4 bars, tremolo 1/16 … 1/2); comb: mix, pitch (40-340 Hz), feedback, chaos depth and its rate; shifter: mix and shift (0.1 Hz-1 kHz, log) |
| Tone | always there | High-pass and Low-pass (log sliders, 20 Hz-20 kHz), open at either end |

- **Live**: knob moves glide (20 ms) on the playing lane. Switching a *type*
  needs other nodes, so the engine builds a fresh chain and crossfades it in
  over 30 ms (`swapInsert`), like a variant change.
- **The LFO** is an `OscillatorNode` locked to the BPM (`1 / (rate × step)`,
  re-glided on every BPM change) and starts on the lane's entry step, so the
  wobble starts on the grid. It is stopped when the lane fades.
- **Off is an identity**: a lowpass at Nyquist and a `WaveShaperNode` without a
  curve (both pass-through by spec), so a sound with nothing on sounds as before.
- **Level**: drive pushes harder into the curve and turns the output down
  (`driveGains`): first back to the clean peak (measured in Chrome on the acid
  lead, saturation, clip and wavefold stay within ±2 dB of the bypass from 0 to
  100 %; wavefold needed its own correction: it read 2.6 dB hot at 0 % and
  6.6 dB quiet at 100 %), then **under it** (`DRIVE_TRIM`): matching the peak
  is not matching the ear, since the new harmonics land where hearing is most
  sensitive, so a driven sound now plays 1-5 phon quieter than clean. Bitcrush
  goes from 8 bits (0 %) to 2 (100 %) at full scale and only takes that trim.
  See [Loudness](#loudness).
- **Vowel** (Strudel's `vowel`): three bandpasses in parallel at A, E, I, O
  or U's formants, Q 4 + resonance, the LFO moving all three. Each vowel's
  levels carry its own makeup: measured in Chrome on the melodic lead, all five
  sit within ±0.5 dB of the dry sound.
- **LFO shape**: sine, triangle, saw, square (an `OscillatorNode`), or
  random (sample & hold) and smooth random, which loop a table at the LFO's
  rate: 8 values a cycle, 16 cycles before it repeats, from a fixed seed, so
  a WAV export wobbles the same way every time. **Chaos** loops the Lorenz
  attractor's x the same way ([`chaos.js`](../images/psy-sampler/src/audio/chaos.js):
  σ 10, ρ 28, β 8/3, RK4 from a fixed start, drawn once per page): one turn
  around a lobe (~0.75 time units) per cycle, 64 cycles before it repeats. It
  dwells on one side, then jumps to the other at irregular moments, so it never
  wobbles the same way twice in a bar. A new shape builds a fresh chain.
- **Envelope** (`lpenv` / `lpdecay`): every note (and FX shot, and preview)
  calls the chain's `trigger(t)`, which pushes the filter's `detune` to
  ±4 octaves × the envelope in 2 ms and lets it fall back over the decay, on
  top of the LFO. It is mono-synth style, one filter per lane: the acid
  squelch on any sound.
- **Phaser**: 4 allpasses at 900 Hz in series, swept ±2 octaves by a sine,
  mixed with the dry signal and scaled by 1/√(1 + mix), which keeps it within
  half a dB. **Tremolo**: a gain swinging between 1 and 1 − depth (so it does
  lower the average level, ~3.7 dB at full depth). Both exist only while on,
  so switching either on or off builds a fresh chain.
- **Comb**: y[n] = x[n] + g·y[n − D], a `DelayNode` of 1 / pitch looped
  through the feedback g (≤ 0.95). A delay inside a loop can't be shorter than
  one render quantum (128 frames, 2.7 ms at 48 kHz), hence the 340 Hz top: the
  resonance is low and metallic. The browser interpolates the delay linearly
  (Catmull-Rom would need an AudioWorklet). The wet path is scaled by (1 − g) ×
  2.8, so a partial right on a resonance comes out at most +9 dB whatever the
  feedback. Note that the default pitch, 110 Hz, is A2, so an A-minor sound's
  harmonics do land on it. A chaos LFO (the Lorenz table above, its own rate)
  swings the delay by up to half itself: a resonance that keeps bending.
- **Frequency shifter**: Olli Niemitalo's Hilbert pair, two cascades of 4
  allpass sections (a² − z⁻²) / (1 − a²·z⁻²) as `IIRFilterNode`s, the I path a
  sample later, keeps the two paths 90° ±1.5° apart from 20 Hz to 20 kHz.
  I·cos + Q·sin, each product a `GainNode` at 0 whose gain an oscillator drives,
  moves every partial up by the shift, so harmonics stop being harmonic.
  Measured in Chrome, a 1 kHz sine comes out at 1 kHz + shift at 0 dB, with
  the mirror image at -49 dB. Mixed half wet, a few Hz beat against the dry
  sound as an endless phaser, and tens to hundreds of Hz turn a chord into
  bells.
- The comb's and the shifter's dry and wet cross at equal power (cos / sin of
  the mix): what they add is mostly at other frequencies than the dry signal,
  so the powers add. Both exist only while their mix is up.
- FX shots and the editor's previews get an insert too, and WAV exports render it.

- **Tone**: a highpass and a lowpass of the sound's own (`insert.hp` /
  `insert.lp`, Hz), after the distortion and before the modulation, apart from
  the creative filter above, so the autopilot can ride them without touching
  a filter you set. Unlike the rest of the insert they are always in the
  chain: open (hp at 20 Hz, lp at 20 kHz) they run at 0 Hz and at Nyquist,
  where the spec makes them identities, so a ride never swaps the chain (a
  crossfade every loop would smear it). Q 0 dB, which Web Audio reads as a
  linear Q of 1: a ~1.25 dB bump at the cutoff, no whistle. A knob glides
  (20 ms); the autopilot's ride is an exponential line over the loop
  (`update(insert, now, ramp)`), which can't touch 0 Hz, so it runs from and
  to 20 Hz and the identity is set at its end.

`lead.bits` ships with a resonant lowpass wobbling over 2 bars, `lead.chaos`
with one wandering on the chaos LFO, `pad.glass` through the shifter and
`glitch.comb` through the comb, to show them off. Every other factory sound
starts with the insert off.

The **DJ filter** (transport) is one bipolar knob on the master bus, before the
mastering and after the effect returns: left closes a lowpass from Nyquist to
150 Hz, right opens a highpass from 0 to 6 kHz, both on a log scale with Q 1.2;
the centre is an identity (lowpass at Nyquist, highpass at 0) and has a small
detent; a double click recentres it. It is a performance control: never saved,
but carried across a remount and applied to WAV exports.

The **Volume** knob (transport, next to it) is the last gain before the
speakers, after the mastering: 0-100 %, squared into the gain so its travel follows
loudness (`engine.setVolume`). It is the listener's monitor level, kept per
browser in `psy-sampler:volume` (never in the workspace, a link or the cloud),
and it reaches neither a ⏺ take, a WAV export nor the visuals' levels, which
all read the output before it.

After it sits the **drop sweep**, a highpass of its own that only a drop
moves (`engine.sweep(at, end)` / `sweepOff(at)`), so it never fights your hand
on the DJ knob. At 0 Hz it is an identity. A drop runs it exponentially from
30 Hz to 900 Hz over its two bars, the low end draining out of the whole mix,
returns included. On the drop it glides back to 30 Hz over the last 15 ms
(a jump in a biquad's coefficients under a full mix can click) and opens to
0 Hz on the bar line. A drop that lands early (a BPM change) cuts the rise
where it is, as `pin()` does for a volume line. Q 0 dB: the bump passes the
kick's fundamental early in the rise, and more would feed the limiter. Stop
(or the loop running out) opens it as the lanes fade. Renders never have it;
a recording does.

A playing loop sound's **tile fill is its volume**: the fill covers `level /
1.5` of the tile (a tick marks 100 %), and dragging across it (or ← → on the
focused tile) sets the level in the editor's 5 % steps, live (`amountSlider`
in `ui/dom.js`, gated on the tile being on). The click still switches it off,
and a drag does not click. While it slides the subtitle shows the volume.
Only the level changes: an improvised part keeps its variation. Because the
pointer is the slider's, a playing tile cannot be dragged to reorder (a silent
one can, and Alt + arrows always work). FX and snapshot tiles keep a plain
fill.

A silent loop sound shows the same volume as a **thin bar** along the bottom
of its tile (`.level-bar`, a `role="slider"` sibling of the tile's button, not
inside it), so it can be set before the sound enters: a drag, a click on it or
← → on the focused bar. Its hit area is a strip, not the whole tile, so the
silent tile still drags to reorder. Once the sound plays the bar hides and the
fill takes over. Both read the same `--level` (see *Gotchas*: the bar's
`::before` has to inherit it by hand).

**🎧 solo** sits between 🔀 and ▾ on every loop sound: while it is held
(pointer captured, or Space / Enter down) only that sound is heard.
`engine.setSolo(id)` glides every other lane and FX shot to 0 (10 ms) and back
on release, and opens new ones silent meanwhile; nothing stops or reschedules,
so the rest drops back in on the grid, and delay and reverb tails already sent
ring out. The solo factor is applied only to live gains (`liveLane` /
`liveShot`), never to `render()`, so a WAV export taken mid-solo is the full
mix; a recording (which taps the output) does capture it. It does nothing on a
sound that is not playing, which would only leave silence, and one finger
cannot steal another's solo. A remount drops it.

**⊘ ban** is a small button in the top corner of every tile the pilot can play (FX too, not the classics), shown on
hover (always, faintly, on touch): it keeps that sound away from the autopilot
when it repeats too much. The banned ids live in the workspace (`banned`) and
`unbanned()` takes them out of the lists every pilot pick reads (`advance`,
`startPilot`, the bare-bar guard) and that the ✨ AI is offered and checked
against, so a layer whose whole style pool is banned sits out. The pilot
still draws its FX and then drops a banned one, so FX bans never shift the
seed; loop bans do (the pools are shorter), which is why they travel in
🔗 Share's `&s=`. Banned while the pilot plays it, the sound leaves on the next
bar line. By hand it still plays: it is the autopilot's ban, not a mute.

Each **layer volume** (the slider under a layer's name, 0-150 %) is a fader over
every sound in that layer, on top of each sound's own volume. It is not a node:
`engine.setLayerVolume` multiplies it into the level of the lanes and FX shots
of that layer, so the sends (after the lane gain) follow it, and changing it
glides the lanes that are playing (20 ms), the way a sound's volume does.
Auditions and WAV exports use it too. It lives in the workspace (`volumes`),
so it is saved and travels in presets, but snapshots and share links leave it
out.

## Editable data

What each variant plays is **data**, not code
([`patterns.js`](../images/psy-sampler/src/audio/patterns.js), `DEFAULTS`):

| Type | Data | Editor |
|---|---|---|
| `drum` (kick, percussion) | `steps`: 32 × off / hit / accent, `mods`: 32 × mod or null, + the voice's params | one row of 32 steps + knobs |
| `notes` (bass, lead, pad, toms) | `notes: [{step, midi, len, accent, ...mod}]`, `synth`, `params.bright`, `scale`, `transpose`, `len` | piano roll + synth + brightness + scale + octave + new-note length |
| `fx` | `params` (length in bars, range, decay…) | knobs + ▶ Fire |

All of them also have **Volume** (`level`, 0-150 % of their layer's level,
also set from the tile: see below),
**Reset**, the insert above (`insert`) and a **Source** (`sample`: `null` for
their own voice, or one of the user's samples, see *Samples*). `eventsAt(id, step, entering, data)` turns the data into events on
each step; `engine.setData(id, data)` replaces it and the scheduler reads it on
the next scheduled step (≤ 120 ms), without reopening the lane. A volume change
glides over 20 ms in the lanes playing that variant. Knobs (`params.js`) store
the voice's units (Hz, s, bars) and only format them for display.

Drums and notes also have **Reset hits** / **Reset notes**: only `steps` or
`notes` go back to factory, and the voice, knobs, insert, scale and volume stay.
A queued 🎲 New part is cancelled. If nothing else differed from factory, the
edit is forgotten (no ✎), the same as a full **Reset**. Both resets, like ×2
hits, land on the grid: while the loop runs they're queued (the button pulses)
and come in at the next bar line, another click before then cancels, and with
the loop stopped they apply right away. ■ Stop drops whatever was queued.

- **Click** on a step or cell: empty → hit/note → accent → empty. New notes are
  as long as "New note" says (shortened so they don't overlap the next one in
  the row or run past the end of the loop). **Dragging** with the mouse along a
  row paints a long note; on touch, dragging scrolls the piano roll and a tap
  adds a note.
- **Ctrl+click** (⌘ on a Mac) puts the clicked cell's new state on the same
  16th of every beat in its bar; **Ctrl+Shift+click**, of both bars
  (`cycleStepEcho` / `cycleNoteEcho`). In the piano roll it echoes the note's
  start, and a cell already inside a longer note is left alone.
- **Editing something that isn't playing switches it on**: what you edit is
  what you hear. Adding a note previews it right away (`engine.audition`), but
  only with the loop stopped: over the loop an off-grid note only cuts into
  what is playing.
- **🔀 Improvise** is a toggle and a slider on the same button. Click: while it's
  on, the part changes at every loop start (`varyNotes` / `varySteps` in
  `editing.js`: move a note to a nearby row, flip an accent, an echo a few steps
  later, or drop one; on drums only off-beat hits, the pulse never moves).
  Dragging across the button (or ← →) picks **how much** it changes, and the
  colour fill shows it: 0 % changes nothing, 50 % (the default) makes 1-2
  changes per loop, 100 % makes 6-7 and moves notes up to 3 rows
  (`changesFor`). A drag doesn't switch it on or off. The amount is saved per
  sound (`ws.improv`); the on/off state isn't. Every variation starts from
  **what you wrote**, not from the previous variation, so it breathes around
  the part without drifting away; variations only go to the engine, never to
  storage, and switching it off brings your part back. Each loop tile has its
  own 🔀 (above the ▾) that shows the state, switches it on or off without
  opening the editor, and fills up with the amount. It's a slider too: dragging
  it up or down (or the arrow keys) sets the amount without opening the editor,
  relative to where the drag starts (`TILE_SLIDE_PX` covers the whole range,
  since the button is tiny), and while it slides it shows the number in place
  of 🔀. Both buttons share `amountSlider` (`ui/dom.js`). **Reset** switches Improvise
  off and puts the amount back to 50 %.
- **×2 hits** (drums) adds a hit halfway between each hit and the next (wrapping
  around the loop): quarters → eighths → sixteenths. A one-step gap has no
  middle and stays as it is. It's an edit: it gets saved. While the loop runs
  it waits for the next bar line, like the resets above, and then doubles what
  is playing at that moment (an improvised variation included).
- **⏫ Build-up** (kicks only) sets up a roll for the next bar that keeps
  doubling the density: half a bar of quarters, a quarter of eighths and four
  accented sixteenths (`BUILD_UP` in `editing.js`). The toggle arms it (it
  switches the kick on if it wasn't playing, like any edit), it comes in on the
  bar line and on the next one it goes back by itself; pressing it again
  cancels it. It's a layer on top of what plays (`feed()` in `app.js`): your
  edits and Improvise's variations carry on underneath, and it never goes to
  storage.
- **🎲 New part** writes a new part in the chosen scale. While the loop runs it's
  queued (the button pulses) and comes in at the next loop start; another click
  before then cancels it; with the loop stopped it comes in right away. It
  follows the genre's habits per layer
  ([`editing.js`](../images/psy-sampler/src/editing.js)): a bass between the
  kicks, mostly on the root (a gallop or an offbeat, rolling 16ths one time in
  four); a lead with an 8-step motif in A A' A B form; a pad
  with one triad per bar; sparse toms with a fill at the end.
- Scales in A: minor, **Phrygian** (B♭, the typical psy tension), harmonic minor
  and chromatic. Notes outside the chosen scale stay visible (in italics) and
  play as written: the scale only picks the rows, it never corrects a note.
- **Tonic** (top bar, next to the BPM): the mix's key, like Ableton's scale
  root. Parts stay written in A; the engine moves every note event (one with a
  `freq`: synths, sampled notes, echoes) by `keyShift(ws.key)`, the shortest
  way from A (-6..+5 semitones, so E♭ goes down a tritone and D up a fourth),
  in `scheduleLane`, `render` and `audition`. Hits carry no `freq`, so kicks
  and percussion keep their tuning. Nothing stored changes, so seeds, the ✨
  AI's scale degrees and out-of-scale notes are the same in every key; the
  piano roll names its rows by what sounds. A change takes on the next note:
  held notes ring out in the old key.
- **One editor open at a time**: opening one folds whichever was open, in any
  layer. It floats over the page like a context menu, as wide as its layer and
  just under its tile (`placeEditor`), so the rows below don't move; a press
  anywhere outside it or Esc closes it. In the column layout it is wider than
  its layer when the 32 steps need it (`min-width`), shifted left when it would
  leave the screen. While it is open a veil dims the page (`--veil`, darker in
  dark mode) and the tile being edited sits above it with an outline; the veil
  lets clicks through, so the other sounds still play live. The grids have a bar header (1, 2) and a beat header (1-4), beats 2 and
  4 shaded, and a rule between the two bars.
- **Foldable sections.** *Waveform*, *Filter and distortion*, *Modulation*,
  *Groove and space* and *Pattern* are `<details>` (`fold` in `editor.js`), folded by
  default; the header, the source, the voice's sliders, the Click row, the grid
  and its actions never fold. Which ones are open is app state shared by every
  editor (open Pattern on the kick and it is open on the bass too), carried
  across a remount and kept per browser in its own `localStorage` key
  (`psy-sampler:folds`, not the workspace: it never reaches the cloud or a
  share link). A section that still changes the sound shows an **on** pill in
  its summary, folded or not, so folding never hides a filter that is on
  (`foldActive` in [`folds.js`](../images/psy-sampler/src/folds.js)). It means
  off the NEUTRAL value, not off the factory's: `lead.bits` ships with a
  lowpass, so it is flagged, while the knobs of a filter that is off are not.
  The autopilot's tone ride flags the insert while it closes the filter.

### Mods: chance, condition, ratchet

Borrowed from [Strudel](https://strudel.cc)'s `sometimes` / `every` / `ply`
(and Elektron's trig conditions): any hit or note can carry a **mod**, `{ p,
cond, ply }`, each key stored only when it is not the default (`cleanMod` in
`patterns.js`). Drums keep them in `mods`, parallel to `steps`; a note carries
them as its own fields.

| Key | Values | What it does |
|---|---|---|
| `p` | 0.9 / 0.75 / 0.5 / 0.25 / 0.1 (Strudel's almostAlways, often, sometimes, rarely, almostNever) | the chance it plays on each loop |
| `cond` | `a:b` with b = 2, 4, 8; `!a:b` | plays only on loop a of every b (`!`: on every other loop). Loops are 2 bars, counted from ▶ (the first is 1) |
| `ply` | 2, 3, 4 | a ratchet: the hit repeats n times inside its step; a note splits into n inside its length |

- **The chance is not `Math.random`.** `passes()` draws from a hash of the
  sound's id, the loop and the step, so a restart replays the same loops, a
  share link and a WAV export sound the same, and a chord (same step) drops as
  one. A copy (`~n`) draws its own.
- **The loop counter** lives in the scheduler's cursor (`collectSteps` in
  `timing.js`), so it survives a throttled tab skipping steps. A WAV render keeps
  its second pass, so it renders that pass as the first loop after ▶ and the
  warm-up before it as the last of every b.
- Ratchets are events with an `offset` in steps, added to the step's time by
  the engine. A lane joining mid-note plays the rest as one note.
- **In the editor**, a **Click:** row over the grid picks what a click does:
  **✏️ Write** (the default, the plain hit / note cycle) or 🎲 Chance, 🔁
  Condition, ⚡ Ratchet with a value. A mod click on a hit or note sets that
  key, the same value again takes it off, an empty cell gets a new hit or note
  carrying it, and Ctrl (+ Shift) echoes it like a plain click. **Apply to
  all** puts it on every hit or note (or takes it off all of them when they
  all have it), **Remove modifiers** takes every mod off the sound, and **↺
  Reset** (shown once the row moves off its default) goes back to Write and
  the factory values. The row is app state shared by every editor, carried
  across a remount, never saved. A cell with a mod is striped when it may not
  play and tagged with its condition, else its ratchet, else its chance (the
  tag is out of the flow, so it never sizes the cell); the title lists them
  all.
- A mod lives on a hit: writing a hit away drops it (`pruneMods`), and so does
  `sanitize` for a mod on an empty step. *Reset hits* resets them with the
  steps, the build-up bar plays without them, and the tiles' flashes skip what
  a mod leaves out.

### Pattern: speed, iter, echo and part edits

The editor's **Pattern** box, after Strudel's pattern functions:

| Control | Data | What it does |
|---|---|---|
| Speed | `speed`: 0.5 / 1 / 2 | `slow(2)` / `fast(2)`: ×2 plays the part twice per loop (odd steps land half a step in), ×½ stretches it over two loops |
| Iter | `iter`: 1 / 2 / 4 / 8 | `iter(n)`: each loop starts 1/n further into the part, back to the start every n loops |
| Echo | `echo`: null or `{ steps, semis }` | `off(t, add(semis))`: every hit or note again `steps` 16ths later, unaccented, without a ratchet; notes transposed (`semis` is always 0 on drums) |
| ◀ 1/16, 1/16 ▶ | | `early` / `late`: rewrites the part a 16th earlier or later, wrapping; right away, like a grid click |
| ⇆ Reverse | | a retrograde around step 0 (step s → −s), so beats stay beats and offbeats stay offbeats; notes keep their length and get trimmed so a row never overlaps (`tidy`) |
| Euclidean (drums) | | `euclid(k, n)` / `euclidRot`: Bjorklund's k hits over n steps (the same strings as Strudel: 3/8 is the tresillo), repeated across the loop; an n that doesn't divide 32 runs against the bar and restarts on the loop. It replaces the hits and their mods |

Speed, iter and echo only change how `eventsAt` reads the part
(`positionAt` / `readsAt`), so the written part is untouched and they are
saved with the sound. A part read out of place never plays past the loop end,
and at each loop start it joins whatever its new position is in the middle of
(the same "entering" rule a lane uses), so a ×½ pad holds across both loops.
⇆ and Euclidean rewrite what plays now, an improvised variation included,
and wait for the bar line like ×2 (`reshape` in `app.js`); like any edit they
switch a silent sound on. The euclid's k / n / rot are app state like the
Click row. *Reset hits / notes* puts speed, iter and echo back too, and the
kick's build-up bar plays in place, without them.

### Parts longer than a loop

A notes part can run 1, 2, 3, 4, 6 or 8 loops (`loops`, *Length* in the
editor: 2 to 16 bars); its notes live on steps up to `loops × 32` and may cross
a loop line. `positionAt` reads it from the bar its lane came in on (the
engine's `lane.from`, absolute steps from ▶, floored to a bar), so a melody
always starts from its beginning, wherever the loop is; a 2-bar part still
counts from ▶, so nothing that existed before plays differently. Speed and
iter apply over the whole part (×½ plays it over twice its loops). The piano
roll shows one loop at a time, with a tab per pair of bars; its cells carry
the part step, so clicks, drags, the brushes and ◀ ▶ ⇆ see the whole part
(`size` in `editing.js`). A shorter *Length* drops the notes that no longer
fit. 🎲 New part writes a 2-bar part, and *Reset notes* puts the factory length
back. A loop WAV export (⤓) spans the longest part playing. Data saved before
this (no `loops`) loads as a 2-bar part.

### MIDI import

**⬆ MIDI** in a notes editor (leads, pads, basses, any piano roll) replaces
the part with the notes of a Standard MIDI File. From Ableton, drag the clip
onto the desktop or right-click it and pick **Export MIDI Clip**; any DAW's
`.mid` works the same way. Ableton's `.alc`/`.als` aren't read for notes: the
samples importer reads those only for the samples they use.

[`src/import/midi.js`](../images/psy-sampler/src/import/midi.js) reads it in
the page, with no dependency:

- **Time in beats** (ticks / PPQ). Tempo, programs, controllers and sysex are
  dropped, so the file's tempo never moves a note; bars are taken as 4/4.
  SMPTE-timed files are refused.
- **The busiest track.** A clip export has one; from a whole song this takes
  the track with the most notes.
- **On the 16th grid**: `step = round(beat × 4)`, `len ≥ 1`. A note further
  than a quarter of a 16th from the grid (triplets, swing) is counted and the
  editor says how many moved.
- **Whole empty bars before the first note go**, keeping where that note falls
  in its bar. The part takes the shortest *Length* that holds the notes (up to
  16 bars); what runs past that is cut and counted.
- **Accent** = a velocity at least 16 over the clip's mean, so a clip at one
  velocity has none. Pitches outside MIDI 12-108 move by octaves; on one pitch
  a note ends where the next one starts; chords stay.

The import sets *Octave* to 0, so the part plays at the pitch it was written
in, and leaves the scale alone: notes outside it show as rows marked out of
scale. It goes through `onChange` like any edit, so it saves, travels in 🔗 and
counts as a part the user owns (the autopilot doesn't rewrite it).

### Waveform: cut and fades

The editor's **Waveform** box works like the one-shot box of Ableton's
Simpler, on every sound, synthesized or a sample. It draws one event: a hit,
the part's first note (its pitch and length) or the FX shot, rendered dry and
offline (`engine.sketch`, mono at 22.05 kHz: no insert, no shape, at the
current BPM); with a decoded sample, the whole file, reversed if it plays
reversed. Over it are the gain line and four markers to drag: the **start** and
**end** along the bottom (a voice only has its end, its cut) and the **fade in**
and **fade out** squares along the top. The faint wave is what the voice plays;
the solid one is what the shape leaves. A click away from the markers plays the
sound. The sliders under it set the same values from the keyboard. The math
lives in [`waveform.js`](../images/psy-sampler/src/waveform.js) and the canvas
in `ui/waveform.js`.

The values are the variant's `shape: { length, fadeIn, fadeOut }`
([`shape.js`](../images/psy-sampler/src/audio/shape.js)), as **shares**, not
seconds: `length` keeps that share of each event (of however long the voice
rings), and the fades ramp the first and last shares of what is kept, so one
shape fits a short hit and a long pad note alike. The fades share what is kept:
pushing one past the other pulls the other back. A sample keeps cutting with
its own `start` and `length` (the end marker moves those) and takes only the
fades from the shape, so a voice's cut left behind does nothing while a sample
plays.

The engine runs every event through `shaped()`: a flat shape (the default)
adds no node, anything else adds one gain per event that starts at 0 under a
fade-in and ends at 0 at the cut, with at least a 5 ms ramp (`CUT_RAMP`) so a
cut never clicks. The voices don't report when they fall silent (only the FX and
the sample voice return it), but each one stops its own sources then, so
`ringing()` reads the latest `stop()` the voice schedules through a proxy of the
context. There is one proxy per context, so the voices' per-context caches
(noise, waves) still hit.

### Groove and space: swing, nudge, duck, pan

The editor's **Groove and space** box (FX get only its pan half):

| Control | Data | What it does |
|---|---|---|
| Swing | `swing`: 0-0.5 of a step | every odd 16th lands that much later (`eventsAt` adds it to the events' `offset`); shown MPC style, 50 % straight to 75 %, 66 % ≈ a triplet feel |
| Nudge | `nudge`: ±30 ms | every hit of the sound earlier or later; the engine adds it to the time and never schedules closer than `SAFETY` |
| Duck | `duck`: 0-1 | sidechain to the kick (Strudel's `duckorbit`); not on kicks |
| Pan | `insert.pan`: −1..1 | a `StereoPannerNode` at the end of the insert, only while panned (see below) |
| Autopan | `insert.width`, `insert.panRate` | a tempo-synced sine on the pan, like the filter LFO; switching it on or off builds a fresh chain (`kindOf`) |

**Pan is not free at the centre.** A `StereoPannerNode` spreads a mono input
equal-power, so at pan 0 it leaves each side at ×0.707 (−3 dB): every
synthesized sound would lose 3 dB just by having one. So an unpanned sound
(pan 0, no autopan) has no panner and its chain stays an identity, and a
panned one gets √2 after the panner: unity at the centre again and constant
power across a sweep. Moving the pan off 0, or back, swaps the chain with
the usual 30 ms crossfade. A stereo sample, panned, comes out 3 dB hotter.

**The sidechain is audio, not scheduled envelopes**, so it follows any kick
pattern (ratchets, the background kick, a build-up) and renders into WAV
exports the same way. Every kick lane's gain also feeds a sidechain input →
a `WaveShaper` that rectifies and clips (`min(1, 8·|x|)`, so the kick's whole
body reads as full) → a 2-pole 8 Hz lowpass with Q 0.5 (no overshoot) → the
envelope. Each lane has a **ducker** gain between its insert and its lane gain;
with `duck` > 0 the envelope goes through a `-duck` gain into the ducker's
`gain` param, so the lane plays at `1 − duck × envelope`. A kick never ducks
(kick → sidechain → kick would be a cycle with no delay, which Web Audio mutes).
Measured in Chrome on an offline render, a pad at duck 0.9 under the punchy
kick at 145 BPM drops to 0.27-0.43 of its level (run to run) 40-80 ms after each kick and is
back by ~150 ms, well before the next beat (414 ms).

### Custom sounds: duplicate and rename

**Duplicate** (in the editor) creates a copy right next to the original, opens
it and leaves the name selected to type a new one. A copy has id `<base>~n`
(`kick.punchy~2`): `baseOf()` / `defOf()` in `patterns.js` resolve type, voice,
range and FX through the base, so the engine, the editor and `sanitize` can't
tell copies from originals. The copy starts with the original's current data and
is independent from then on. The **Name** can be edited live on any sound
(factory ones too); empty goes back to the default name. Only copies can be
deleted (**Delete sound**).

### Ordering

Each layer has a ⠿ handle: dragging it moves the whole layer (or ↑ ↓ with the
handle focused). Tiles drag within their layer: with a mouse after moving 6 px,
on touch after a long press (350 ms), so a swipe still scrolls and a tap is still
a click; with the keyboard, Alt + arrows. Dropping never fires the sound's click.
Generic, in `ui/sortable.js`.

### Snapshots

**📸 Snapshot** (in the top bar, next to Stop) saves what plays as a moment of
the track, in the **Snapshots** panel. That panel is one more layer: it reorders
with its handle and starts at the end. A snapshot (`snapshots.js`) saves:

- **what plays**: the engine's lanes. The background kick becomes the kick it
  is, so it sounds the same even if "Background kick" is switched off later.
- **how it sounded**: the data of each of those sounds, as it sounded in that
  loop (with Improvise's variation, without the build-up). If you edit the bass
  afterwards, the snapshot brings back the bass from then.
- **the moment of the track** (intro, groove, build-up, peak, breakdown). With
  the autopilot running it's the section it's in. Otherwise `guessSection()`
  guesses it from the mix: no kick and a lead or pad → breakdown; kick + pad →
  peak; kick + lead → build-up; with bass → groove; otherwise intro. The default
  name is that section ("Peak", "Peak 2"…).

Taking one opens its editor with the name selected. **Clicking** the snapshot
queues it (dashed outline) and it comes in on the next bar: the selection
becomes its own and its data goes back into its sounds (that's an edit of those
sounds: it gets saved, and if it matches the factory data they show no ✎).
Another click before the bar cancels; a double click comes in right away; with
the loop stopped it comes in right away. With the **autopilot** running, it also
takes it to the snapshot's section and carries on from there.

**🎞️ Snapshot autopilot** (in the autopilot row, next to 🤖) plays the
snapshots one after another, in the panel's order, and starts over after the
last one: drag the tiles to arrange the track. Nothing in it is random, so the
same list plays the same way every time.

- **How long**: each snapshot plays the bars the **Changes** slider says (2-32)
  and the next one comes in on a **loop start**, so a change never cuts a 2-bar
  loop in half. A snapshot that came in mid-loop (a click lands on any bar line)
  plays one bar more. The slider applies to the snapshot already playing.
- **What it plays**: exactly the snapshot, through the same `load()` as a click
  (its selection and its data). It fires no FX, writes no melodies, dresses no
  sound and doesn't ride the faders: that is the 🤖 autopilot's job. Like it,
  it keeps the background kick out, so a Breakdown snapshot stays kickless.
- **Where it starts**: the queued snapshot (by hand or armed), else the one
  playing (it carries on from it, counting from the next bar line), else the
  first. From silence it starts at once.
- **By hand**: clicking a snapshot plays it from the next bar and the tour carries
  on from it. A click on a sound changes the mix until the next snapshot (on the
  line where both fall, the hand wins and the snapshot waits a loop).
  **⏭ Next** moves on on the next loop start. The row shows the snapshot playing,
  its bars left and the one coming next, which pulses (and its tile, dotted) in
  the last loop.
- It needs two snapshots. 🤖 and the section buttons switch to the other
  autopilot; Stop switches it off. Removing the snapshot playing goes on to the
  one after it; removing the last one switches it off.

The logic is pure (`startTour`, `countBar`, `tourDue`, `tourLeft`,
`nextSnapshot` in `snapshots.js`); the UI drives it from the bar hook.

The **editor** (▾) works on a **draft**: name (Enter saves), moment, remove a
sound (✕), add one (takes how it sounds now; on kick or bass it replaces the one
there was) or **📸 Capture what plays** to replace them all. Nothing changes
until **Save**, and **Discard changes** goes back to what's saved. The draft
survives closing the panel and a language change (the tile shows "•"), but not
a page reload. **▶ Try** plays the draft from the next bar without saving it.
Deleting a sound copy removes it from the snapshots, and a snapshot left with no
sounds disappears.

**🔗 Share** (in the editor) copies a link to that snapshot alone:
`#snap=…`, a snapshots file holding just it (the same `toSnapshotFile()` as
⬇ Export, so the names of the copies it plays travel too), deflated and
base64url like the sounds of a seed link (`snapFragment()` in `share.js`).
It takes what the editor shows, unsaved changes and an emptied name (back to
its moment) included, like ▶ Try; with no sounds it is off. One with a kick
and a lead measured ~750 characters. Opening it is an **⬆ Import** of that file
(`importSnapshots()`): the snapshot goes after yours, a copy it plays comes
along, and one you already have (same moment, sounds and data, whatever its
name) adds nothing. It does not touch what plays nor your sounds, clears the
fragment and says to click it: audio needs that click. BPM, layer volumes and
samples stay out, as in the file.

**⬇ Export** (in the panel) downloads the snapshots alone as
`psy-layers-snapshots.json` (`kind: "snapshots"`, plus the names of the copies
they play). **⬆ Import** takes that file, or a whole preset, and **adds** its
snapshots after the ones there (`importSnapshots()` in `workspace.js`): they are
renumbered, a repeated name gets " 2", and a snapshot that already exists with
the same moment, sounds and data is skipped, so importing the same file twice
adds nothing. A copy a snapshot plays comes along when the workspace lacks it;
if the workspace uses that id for a copy with another name, it arrives as a
fresh copy (`~n`). Past `SNAP_MAX` the rest stay out, and so do their copies. A
user sample travels as its id only: in another account the sound plays its own
voice.

### What gets saved

Everything lives in one object, the **workspace** (`workspace.js`), in
`localStorage` (`psy-sampler:v2`, per browser): BPM, the switches, the order of
layers and tiles, the copies, the names, the edited data, the snapshots, the
length of the BPM change, the seed, the autopilot's style and changes, each
sound's Improvise amount, the sounds banned from the autopilot, and the language. The ✨ AI's settings live apart, in
`psy-sampler:ai` (API keys included, so they never leave the browser). The only thing not saved is what's
playing (a page load starts silent: no audio without a click). `normalize()` is
the only way in, for storage and for an imported preset: it checks every field
and whatever doesn't add up goes back to the factory value, so old, hand-edited
or foreign data never breaks the loop. Without storage (private mode) it works
the same, without remembering.

**Reset sounds** (with a confirmation) does what each editor's **Reset** does,
for every sound at once: edits, melodies, improvise amounts and the autopilot's
parts go back to factory, copies keep their place with their base's factory data,
and every sound is deselected: the loop and the autopilot stop. Snapshots carry their own data, so they are untouched;
so are the layout and the settings. Ticking **Factory** next to it turns it into
**Reset everything**, which puts everything back to factory except the language.

### One tab at a time

Two tabs in one browser would play over each other and save over each other's
workspace, so one browser runs one sampler (`tabs.js`). The tab in use holds a
Web Lock (`psy-sampler:tab`). A new tab finds it held, asks the holder over a
`BroadcastChannel` whether it is playing, and shows "Another tab is playing"
(or "is open") instead of mounting the app: **Use this tab** steals the lock,
and only then does the app mount, reading the workspace fresh. The tab that
lost the lock learns it from the `AbortError` on its request: it stops, uploads
what's pending and reloads into the same question, so either tab can take it
back. Edits are already in `localStorage` by then (every change saves at once),
so nothing is lost. Another browser, device or private window is another
sampler, which is the way to Tap two together. Without Web Locks the guard is
off and tabs behave as before.

Closing or reloading the tab while it plays asks first (`closeGuard.js`, a
`beforeunload` that the browser words as "Leave site?"), so a stray Ctrl+W
doesn't cut the music; stopped, it closes without a word. The reloads the page
makes itself (a new version, another tab or device took over) skip the question.

### Export

- **⬇ Mix audio**: a 2-bar WAV of what plays. **⬇ WAV** in each editor: that
  sound alone (for FX, the one-shot with its tail). `engine.render()` builds the
  same output chain in an `OfflineAudioContext` at 48 kHz; a loop is rendered
  **twice, keeping the second pass**, so the tails from the end are already
  wrapped into the start and the file loops seamlessly in any DAW. An FX renders
  its longest length at the slowest BPM plus a tail (21 s:
  `FX_RENDER_SECONDS`) and is trimmed at silence (-80 dBFS). 24-bit stereo (`audio/wav.js`).
- **● Record** (top bar): records what reaches the speakers, live, and downloads
  `psy-layers-<date>-<time>.wav` on stop. Pressed, it waits for sound and the
  take starts on the first sample above -80 dBFS; the silence after the last
  sound is trimmed. `engine.tap()` connects an AudioWorklet
  (`audio/tap.worklet.js`, loaded as its own file via `?url&no-inline`) after
  the output (`out`), so the DJ filter, FX, auditions and the mastering are all in
  it (the Volume knob is not), at the context's own sample rate. `audio/take.js` encodes 24-bit PCM as
  blocks arrive and folds it into a Blob every 16 MB, so memory holds about the
  file's size, not the floats. **Capped at 15 min** (`MAX_SECONDS` in
  `audio/recorder.js`, ~260 MB at 48 kHz: a whole track, and still safe in a
  phone's tab); at the cap it stops and downloads on its own. The recorder
  lives as long as the engine, so a language switch or an import doesn't cut
  the take.
- **● Stems** (top bar, next to ● Record): records every layer to its own
  WAV, for Ableton or any DAW, and downloads
  `psy-layers-<date>-<time>-<bpm>bpm.zip` on stop: a folder of
  `NN-<layer>.wav` (the layer's name in the page's language, numbered in
  `STEMS` order, so a DAW lists them as the page does) plus
  `09-delay-reverb.wav`, the shared effect returns. Layers that never sounded
  are left out.
  - **What a stem is.** Every lane and FX shot goes through its layer's stem,
    a gain at the master level (0.7), and the stems sum into the DJ filter
    (`engine.js` `buildChain`). So a stem carries the layer's inserts,
    sidechain ducking, faders, autopilot rides and solo, and the stems add up
    exactly to what enters the DJ filter. What comes after is NOT in them: the
    DJ filter, the build's sweep, the mastering and the vinyl brake (● Record
    keeps those). That is a DAW's stem export: the master bus is redone there.
  - **Alignment.** `engine.tapStems()` taps all nine stems with ONE
    `psy-tap` worklet of nine stereo inputs, so they come in on the same
    render quantum, and every block carries the context frame it starts on
    (`currentFrame`). The take starts on the next bar line the scheduler
    queues (`listen()`'s `bar` event, announced ahead of the audio; while
    stopped, the bar ▶ starts on) and every file ends on the same frame, a
    50 ms pad after the last sound in any of them. Dropped on bar 1 with the
    project at the tempo in the name, they sit on the grid. If Ableton's
    Auto-Warp guesses another tempo, turn Warp off on the clips: unwarped,
    they play as recorded. A tempo change during the take (a ramp, tap) is in
    the audio but not in the name.
  - **Memory.** `audio/stems.js` encodes 24-bit stereo per stem, folded into
    Blobs like a take, but only from the block where that layer first sounds:
    the silence before is counted and written as zeros out of one shared
    second at the end. **Capped at 10 min** (`STEMS_MAX_SECONDS`, ~1.5 GB
    with all nine playing at 48 kHz); a device running the context faster
    gets less (`stemsMaxSeconds`: ~6 min at 192 kHz), so the zip stays under
    4 GB. The take only starts on a bar announced after the tap is connected:
    the first tap in a context waits for the worklet module, and a bar queued
    meanwhile would lose its start. On stop, `src/zip.js` packs the files stored (no
    deflate: WAV barely shrinks, and the zip is then a Blob of the stems' own
    Blobs); it reads each file once for its CRC-32 (~200 MB/s), which is the
    "Packing the .zip…" wait. No ZIP64: the cap keeps it under 4 GB.
- **Export / Import preset**: the workspace (snapshots included) + what plays,
  as JSON (`app: "psy-sampler"`). Importing replaces it entirely and plays its
  mix. Shared links carry only the sounds, not the snapshots. The snapshots
  alone travel through the panel's own Export / Import, and one at a time
  through its editor's 🔗 Share (see Snapshots).

## DDJ-FLX4

🎛 in the top bar connects a Pioneer DDJ-FLX4 as a control surface
([`src/flx4.js`](../images/psy-sampler/src/flx4.js), Web MIDI). The button only
shows where the browser has Web MIDI (Chrome, Edge). Close rekordbox first: it
can hold the MIDI port. The sound stays on the computer, so the FLX4's MASTER
and headphone knobs do nothing here and its microphone never reaches the page.

| Control | Drives |
|---|---|
| PLAY (either deck) | ▶ / Stop, the same buttons as the screen |
| CUE (either deck) | Stop |
| BEAT SYNC (either deck) | Tap |
| Channel faders | Layer volume of kick (left) and bass (right), top = 100 % |
| Left EQ HI / MID / LOW | Layer volume of perc, lead, pad, centre = 100 % |
| Right EQ HI / MID / LOW | Layer volume of glitch, classic, fx, centre = 100 % |
| Left CFX | DJ filter |
| Right CFX | Volume |
| Left tempo slider | BPM, 60-180, down is faster |
| Jogs (ring and top) | Speed while they turn |

Layer controls drive the on-screen layer faders (`ws.volumes`, 0-150 %). Faders
and knobs send 14 bits, a coarse CC and then its fine one 0x20 above; the value
lands on the fine one. Jogs send the turn as an offset from 64.

- **Pick-up.** A physical control has a position the page can't read, so it
  moves nothing until it reaches the value it drives or passes over it. Anything
  else moving that value (the mouse, a loaded workspace, a ramp) lets it go until
  it reaches the value again.
- **Taking a layer from the autopilot.** A layer control off its neutral (fader
  at the top, knob at the centre) holds that layer: `mixIn` leaves its sounds'
  levels alone while the autopilot rides the others. It still picks that layer's
  sounds. Back at neutral the layer is the autopilot's again, and unplugging the
  FLX4 hands every layer back. The hold only skips applying the mix, so it
  draws nothing from the PRNG and seeds replay the same.
- **Saving.** `persist()` serializes the whole workspace and a fader sends tens
  of messages per gesture, so a layer control saves once, 400 ms after it stops.
- **Tempo.** The slider takes the same path as the wheel on the BPM slider: the
  readout previews it and the ramp starts 400 ms after it stops.
- **Jogs.** A turn sets the speed through `engine.setBpm()`, 1 % per tick of the
  jog's offset up to ±4 %, and the speed returns 150 ms after the last message.
  `ws.bpm` and the readout stay, so a bend is never saved.
- **Starting the audio.** A MIDI message is no user gesture, so it can't start an
  AudioContext by itself: clicking 🎛 calls `ensureContext()`, and that click is
  what lets PLAY start the sound.

## Cloud save

Anyone with a Google account can save their workspace on the server and use it
on another device. The state is **always visible** in the top bar
(`ui/account.js`), next to the language (under 1800 px wide just the ☁,
colored, with the words in its tooltip):

| Pill | When |
|---|---|
| ☁ Cloud… | still asking the API |
| ☁ Cloud unavailable (grey) | the API doesn't answer; retried every 30 s, everything stays in the browser |
| ☁ This browser only (grey) + Google button | signed out |
| ☁ Unsaved changes… / Saving… (amber) | signed in, uploading |
| ☁ Saved ✓ hh:mm (green) | signed in, the cloud matches this browser |
| ☁ Offline / Could not save / changes from another device (red) | signed in, something failed |

Signed in, the avatar opens a menu with the email, **Sign out** and **Delete my
data**. If Google's script doesn't load (blocker, no network) it reads
"Sign-in unavailable" instead of leaving a gap. On a phone the bar takes two rows
and isn't sticky.

The Google button is an iframe with a light document inside: if the iframe's
`color-scheme` doesn't match that document's, the browser paints it an opaque
white background. That's why `.gsi-slot` forces `color-scheme: light`, and in
dark mode the button (`filled_black`) shows without the white box.

```mermaid
sequenceDiagram
  participant P as page
  participant G as Google (GIS)
  participant A as psy-sync /api
  P->>A: GET /api/health, /api/session
  P->>G: "Sign in with Google" button
  G-->>P: ID token (JWT)
  P->>A: POST /api/session {credential}
  A->>A: verifies RS256 against Google's keys, aud, iss, exp, email_verified
  A-->>P: psy_session cookie (HttpOnly, Secure, SameSite=Lax, Path=/api, 30 days)
  P->>A: GET /api/state → reconcile → pull / push / ask
  P->>A: PUT /api/state {state, base} (2.5 s after the last change)
```

**Why not oauth2-proxy**: the cluster's `google-auth` is an allowlist that opens
the dashboards (Traefik, Grafana, Pi-hole, Shelly, logs); opening it to any
email isn't an option, and a second oauth2-proxy means another deployment,
another cookie, and redirects a `fetch` doesn't follow. Instead the page uses
*Sign in with Google* (the same OAuth client as agu.com.ar), and the API verifies
the token itself and issues its own session cookie.

**API** ([`images/psy-sync`](../images/psy-sync), Bun with no dependencies:
`bun:sqlite` + WebCrypto):

| Route | |
|---|---|
| `GET /api/health` | `{ ok, clientId }`: the page decides whether to show the cloud row |
| `POST /api/session` | `{ credential }` → cookie |
| `GET /api/session` | `{ email }` (`null` when signed out: not an error on every visit); records the `X-Psy-Visitor` header |
| `DELETE /api/session` | sign out |
| `GET /api/state` | `{ state, updatedAt }` or 404 |
| `PUT /api/state` | `{ state, base, force?, device? }` → `{ updatedAt }`, or **409** with the stored copy when `base` is stale, or **409** `{ taken: true }` when another device holds the account |
| `PUT /api/device` | `{ device, playing, take? }`: claim the account for this device, and every beat after → `{ ok }`, or **409** `{ playing }` while another device holds it (`take` takes it anyway) |
| `DELETE /api/device` | `{ device }`: let go of it (the tab is closing) |
| `DELETE /api/account` | deletes the user and their workspace |
| `POST /api/stats` | `{ visitor, played?, recordings?, … }`: usage since the last report, added to the browser's day (see *Usage* below) |

- The server **doesn't interpret** the workspace: it stores an opaque JSON
  object (capped at 256 KB) and the page runs it through `normalize()` when
  fetching it, like a preset.
- Samples have their own routes (see *Samples* below).
- Writes: on top of `SameSite=Lax`, the `Origin` header must be
  `https://psy.agu.com.ar`.
- The session is a stateless HMAC (`sub.expiry.signature`); the key is generated
  on first boot on the volume, next to the database: **no Secret to create**.
  Deleting the account deletes the user's row, and a cookie for a user that no
  longer exists opens nothing; nor does one issued before the row was created,
  so signing up again doesn't bring a deleted account's cookies back (issued =
  expiry − 30 days: changing `SESSION_MS` signs out anyone who signed up within
  the difference). Signing out only clears this browser's cookie: there is no
  server-side list to revoke it from.
- Every API response carries `nosniff` and `Content-Security-Policy:
  default-src 'none'; frame-ancestors 'none'; sandbox`: none is a page, so one
  opened as a document runs nothing and can't be framed.
- Caps: `sync.maxUsers` (5000 accounts; existing ones keep signing in) and a
  Traefik `rateLimit` per real IP (`Cf-Connecting-IP`, like Home Assistant) on
  the `/api/` route.

**Sync** ([`cloud.js`](../images/psy-sampler/src/cloud.js)): each browser
remembers, per account, the `updatedAt` and a content hash of the last sync
(`psy-sampler:cloud`). On load:

| Cloud | Here | What it does |
|---|---|---|
| empty | | uploads what's here |
| same content | | nothing |
| where I left it | no changes / changes | nothing / uploads |
| newer | no changes (or factory) | downloads it |
| newer | changes | **asks** (OK = the cloud's, Cancel = overwrite it with this one) |

Each local save uploads 2.5 s after the last change, with `base` = the version it
was built on; a 409 (another device saved in between) asks the same question.
Hiding the tab uploads anything pending with `keepalive`. Offline, it stays local
and uploads with the next change.

### One device per account

Two devices on one account kept saving over each other, and every stale one
woke up to the "changed on another device" question. So an account plays on
one device at a time, the way a browser runs one tab (*One tab at a time*):

- **The lease** lives in psy-sync's memory, per account: `{ device, playing,
  seenAt }`. The device id is the browser's visitor id, so the tabs of one
  browser are one device (the tab lock already keeps them to one). The holder
  beats `PUT /api/device` every 10 s with whether it plays; one that hasn't
  beaten for 70 s (past a hidden tab's once-a-minute timers) has left. Nothing
  touches SQLite, so the beats cost the SD card nothing; a restart frees every
  account and the next beat takes it back.
- **Signing in, or loading signed in**, claims it before anything syncs
  (`cloud.init()` / `signIn()` wait for it). Free, or already this device's: on
  with no question. Another device on it: "Your account is playing on another
  device" (or "has it open"), the same modal as for a tab (`ui/elsewhere.js`),
  and **Use it here** takes it (`take: true`). Playback stops while it asks.
- **The device that lost it** hears so on its next beat, or when an upload
  comes back `409 { taken: true }` (psy-sync refuses saves from a device that
  doesn't hold the account). It stops, and reloads into the same question, so
  it can take it back. What it never uploaded is **forfeited**: it marks its
  last local save as synced, so taking it back pulls the other device's copy
  instead of asking which one to keep.
- Coming back to the tab beats at once, so a laptop that slept learns right
  away. Closing the tab lets go (`DELETE /api/device`, `keepalive`), so the
  next device takes it without asking; a page kept for back/forward keeps it.
- An older psy-sync without the routes (404), or one that doesn't answer, counts
  as held: the cloud save works as before.

### Samples

A signed-in user uploads audio in the **🎵 Samples** panel (at the bottom,
under the layers, collapsed): loose files, a folder (**📁**, or dropped on the panel) or archives.
They are kept **on the Pi**, in the user's profile: BLOBs in the same SQLite
file, so deleting the account takes them along.

| Route | |
|---|---|
| `GET /api/samples` | `{ samples: [{ id, name, type, bytes, createdAt }], used, limits }` |
| `POST /api/samples?name=…` | the raw file → **201** `{ id, … }`; **413** too big, **415** not audio, **507** no room (`error`: `quota`, `count` or `full`) |
| `GET /api/samples/:id` | the file, to its owner only (anyone else gets 404); `immutable`, `nosniff`, `attachment` |
| `DELETE /api/samples/:id` | 204 |

#### What it imports

[`src/import/`](../images/psy-sampler/src/import) turns a selection into a flat
list of candidates (`gather.js`), each read only when it is auditioned or
uploaded. A lone audio file goes straight up; anything more (or a project file)
opens a picker: ▶ to audition, a checkbox per sample, preselected up to the slots
the account has left.

| Source | Read by |
|---|---|
| MP3, FLAC, AAC/M4A, Ogg Vorbis/Opus, WebM | the browser's `decodeAudioData` (open-source Chromium has no AAC; Chrome does) |
| WAV: 8/16/24/32-bit, 32/64-bit float, A-law/μ-law, `WAVE_FORMAT_EXTENSIBLE`, BWF, **RF64/BW64** | the browser, else `pcm.js` |
| **AIFF/AIFC** (`NONE`, `twos`, `sowt`, `in24`, `in32`, `fl32`, `fl64`, `alaw`, `ulaw`), **CAF** (`lpcm`, `alaw`, `ulaw`), Sun **.au/.snd** | `pcm.js`: Chromium and Firefox decode none of these |
| **SoundFont .sf2** (16/24-bit, linked L/R pairs joined) and **.sf3** (MuseScore: one Ogg Vorbis stream per sample) | `soundfont.js`: one candidate per sample, sliced out of `smpl` on demand |
| **.zip** (ZIP64 too), and zips under other names: Bitwig `.multisample`, Renoise `.xrni`/`.xrns`, Decent Sampler `.dslibrary` | `zip.js`: reads the central directory, inflates each entry on demand (`DecompressionStream`), opens a zip inside a zip |
| **Ableton Live** `.als` `.alc` `.adg` `.adv` | `projects.js`: gunzips the XML; marks the files the set uses, and a Simpler/Sampler zone with its own start/end becomes a **slice** |
| **SFZ**, **Decent Sampler** `.dspreset`, **REAPER** `.rpp` | `projects.js`: the `sample=` / `path="…"` / `FILE` references |

`pcm.js` was checked bit-exact against ffmpeg's float decode for every codec
above; `soundfont.js` against a GM bank (488 samples) and MuseScore's SF3.

Every extension lives in one table,
[`formats.js`](../images/psy-sampler/src/import/formats.js) (audio, archives,
instruments, projects, closed): `gather.js` sorts files by it, the file dialog's
`accept` comes from it, and the panel's **ⓘ Formatos admitidos** (collapsed,
shown signed in or out, with the per-sample limits) lists it, so what the page
says it reads is what it reads. A new format is one line there.

- **Project files only point at samples.** A page can't follow a path on disk,
  so the samples must come in the same selection: pick or drop the **project
  folder** (or a zip of it). A reference matches by file name, preferring the
  file whose folders agree with it; what isn't there is listed as missing. In
  Live, **File › Collect All and Save** copies every sample into the project
  folder first. Sets under `Backup/` are skipped (stale references).
- The Ableton XML is not a published format. `projects.js` reads what Live 9-12
  write: `<SampleRef><FileRef>` with `RelativePath`/`Path` values (Live 11+) or
  `RelativePathElement`s + `Name` (earlier), and `SampleStart`/`SampleEnd`, in
  frames of the file, in a `<MultiSamplePart>`. Audio clips import whole: their
  markers are in beats once warped.
- **Not supported**, and named in the message so the user exports to WAV: REX
  (`.rx2`), Kontakt (`.nki`, `.ncw`…), Reason ReFills, FL Studio `.flp`, Logic
  `.logicx`/EXS, Cubase, Pro Tools, Bitwig projects, Maschine, Ableton `.alp`
  packs. Nor ADPCM WAV, ALAC, WMA, APE/WavPack/DSD, 7z/RAR, encrypted zips.
- Clutter in folders and archives (`.asd`, `__MACOSX/`, `._*`, artwork, docs,
  MIDI) is skipped quietly; the list stops at 500 candidates.
  A `.mid` goes into a piano roll instead ([MIDI import](#midi-import)).

#### Recording one

**🎙 Grabar** records a sample from the microphone
([`mic.js`](../images/psy-sampler/src/audio/mic.js)). It opens the mic with echo
cancelling, noise suppression and auto gain **off**, since they are built for a
voice call and reshape anything else. The engine's `tap()` worklet, the same one
the ⏺ recording uses, feeds a **mono** take
([`take.js`](../images/psy-sampler/src/audio/take.js)) on the playing
AudioContext. A mic is never digitally silent, so the take starts on the first
sample over **-46 dBFS** (`THRESHOLD`), keeps the 20 ms before it so the attack
survives, and cuts what trails off under that level. The button shows the time
and a dB meter. The take stops by itself at `MAX_SECONDS`, the longest a sample
may last. It is not uploaded until the user listens to it (▶), names it and
presses ⬆ Subir; then it goes through the same checks as a file. 15 s of 24-bit
mono at 48 kHz is about 2.1 MB, under the 3 MiB per-file limit, so it is stored
as recorded. The mic is not routed to the speakers, which rules out feedback,
but it does hear whatever the speakers play.

Takes can have **effects**: a preset (Coro, Robot, Dalek, Radio, Megáfono,
Monstruo, Ardilla, Alien, Susurro, Bajo el agua, Catedral, Espacio, Lo-fi,
Fantasma) under 🎙 Grabar, and every setting under 🎛 Ajustar efectos. They are
rendered into the file, so the sample sounds the same in every sound that plays
it. **🎧 Probar en vivo** plays the microphone through them before anything is
recorded. The chain
([`fxChain.js`](../images/psy-sampler/src/audio/fxChain.js)) is plain math over
samples, in this order:

| Stage | How |
|---|---|
| Pitch | two read heads sliding through a 50 ms delay, sin² crossfaded: keeps the length |
| Robot | STFT, every frame's phase set to zero, one frame per period of the robot's note |
| Whisper | STFT with random (seeded) phases over ~5 ms frames, too short to resolve the harmonics |
| Ring mod | times a sine |
| Filter | an RBJ biquad (lowpass, highpass, bandpass) |
| Drive | the insert's own curves (`driveCurve`/`driveGains`) |
| Chorus | three modulated delays a side: makes it stereo |
| Echo | a feedback delay |
| Reverb | Freeverb (8 combs, 4 allpasses, the right side 23 samples longer): makes it stereo |
| Reverse | last, so a reverb or echo tail swells into the take |

The result keeps the take's peak, lasts `MAX_SECONDS` at most (a tail cut there
fades out) and drops the silence at its end. Stereo goes up as 16-bit (15 s at
48 kHz is 2.9 MB, under the 3 MiB limit); mono stays 24-bit. A full chain on
15 s takes about a second, so it runs in a worker (`takeFx.worker.js`) and the
scheduler never stalls; ▶ and ⬆ share the last render. A preset or a released
control plays the take, unless 🎧 is on. The effects stay the panel's, so the
next take starts with the same ones.

**Live and rendered are the same code.** Every stage keeps its state between
blocks, so [`takeFx.js`](../images/psy-sampler/src/audio/takeFx.js) renders a
whole take as one block, and the `psy-take-fx` AudioWorklet
([`takeFx.worklet.js`](../images/psy-sampler/src/audio/takeFx.worklet.js)) runs
the mic through the chain 128 frames at a time. A test checks the two match
sample for sample. A stage only runs while it is on, and forgets its state when
it goes off. Pitch, robot and whisper read ahead: pitch by 25 ms, robot by its
frame (2048 samples at 48 kHz, ~43 ms, sized for the lowest note so the note can
move live) and whisper by ~5 ms. Live, that is a delay. A render pads the take
and drops the same number of samples. Reverse can't be heard live. The worklet
is imported with `?worker&url`, which bundles it together with what it imports,
since a worklet module can't load the page's chunks. It stays free of browser
APIs that a worklet's scope lacks. `engine.monitor(source, fx)` connects it
after the mastering, into the listener's volume: ⏺ doesn't record it, and the
output is clipped to full scale. The preview opens its own mic stream, so
🎙 records the dry mic under it. Over speakers, the mic hears the preview (echo
cancelling is off, it feeds back), so the button asks for headphones.

#### What goes up

- **Checked twice.** The page decodes every candidate before sending it (the
  browser's decoder, then `pcm.js` for what it refuses): what runs longer than
  15 s (`MAX_SECONDS` in [`samples.js`](../images/psy-sampler/src/samples.js)),
  or a source over 64 MiB, never leaves the page.
- **Stored as it came** only when every browser decodes it and it fits the
  per-file limit: plain WAV (8/16/24-bit PCM or 32-bit float, not extensible),
  FLAC, MP3, AAC/M4A (not ALAC). **Everything else goes up as WAV**: AIFF and
  CAF (Safari only), Ogg/WebM (not in every Safari), RF64, G.711, 64-bit float,
  SoundFont samples, Ableton slices. At 48 kHz (the decoding context's rate),
  24-bit when it fits the per-file limit, 16-bit otherwise: 15 s of stereo only
  fits the 3 MiB default in 16. So a sample plays wherever its owner signs in. A
  float file over full scale comes in scaled down to it, not clipped.
- Samples stored before this (an AIFF uploaded from Safari) still play in
  Chrome: `load()` falls back to `pcm.js` as well.
- The server trusts none of it: the bytes must start like WAV, AIFF, OGG, FLAC,
  MP4, WebM, MP3 or AAC (`sniffAudio`), and the stored `content-type` is the
  sniffed one. Its list didn't change: the page never sends it anything else.
- **Limits** (`sync.samples`): 3 MiB per file, 24 samples and 100 MiB per account,
  and **1 GiB for everyone together**: that shared cap, not the number of
  accounts, is what keeps uploads off the SD card's free space (local-path
  doesn't enforce the PVC size). Alert `PsySyncSamplesNearCap` at 80 %.
- **Ids** are 16 random bytes in base64url. The workspace refers to a sample by
  id (`sample: { id, name, pitch, start, length, reverse }`), so shared links
  and presets travel without the audio.
- **Playing one.** In any editor, **Source** picks the sound's own voice or a
  sample; with a sample, the voice's knobs become Pitch (±24 semitones) and
  Reverse, and Start and Length (fractions of the file) move to the
  [Waveform](#waveform-cut-and-fades) box, where they are drawn on the file. A hit or an FX plays the
  sample out; a note transposes it from **A3** (where it plays as recorded) and
  lasts as long as the note. Every playback gets 2-6 ms fades, so a slice cut
  mid-waveform doesn't click.
- **+ Sound in…** (in the panel) makes a new sound in a layer from a template
  (`SAMPLE_TEMPLATES` in `catalog.js`): the kick's quarters, the clap's 2 and 4,
  the bass's offbeat (transposed +2 octaves, back around A3), the melodic lead
  (−1 octave)…, named after the sample, with its editor open.
- **Fallback.** Samples are decoded on demand (the ones the sounds and snapshots
  use, plus previews), off the live context in an `OfflineAudioContext`. Until a
  sample is decoded, and whenever it can't be (signed out, another account, a
  shared link, a deleted file), the sound plays **its own voice**: a sample
  event keeps it as `fallback`. Deleting a sample switches the sounds using it
  back to their voice.
- The decoded audio lives in memory for the session; nothing is cached in the
  browser's storage.

**Infra** (in the `psy-sampler` chart, `sync.*` in `values.yaml`): a separate
Deployment (if the API is down, or its image isn't public yet, the static site
keeps working and the page hides the cloud row), `strategy: Recreate` (SQLite on
an RWO volume), a 2 Gi PVC on `local-path` with `helm.sh/resource-policy: keep`
and `Prune=false`, a non-root container with a read-only root filesystem and no
capabilities.

The `/api/` rate limit is 120 requests/min per IP with a burst of 60: a page load
fetches every sample its sounds use on top of the usual calls.

Metrics, dashboard and alerts (accounts, anonymous browsers, usage, disk per
account, samples, visitor countries):
[monitoring.md#psy-sampler-cloud-save](monitoring.md#psy-sampler-cloud-save).

**Usage.** `src/stats.js` reports, keyed by the same visitor id as the session
check: whole seconds the loop ran (`engine.playedSeconds()`, by the audio
clock; FX shots and previews alone do not count) and a count of WAV takes (plus
their seconds), WAV renders, preset and snapshot exports, share links and
autopilot starts (a new seed under a running autopilot is not a start). It sends
every 5 minutes and when the tab is hidden, with `keepalive`; a report that
fails to leave goes out with the next one. Nothing else about the session leaves
the page. psy-sync sums each report into one `usage` row per browser per UTC day,
so the table grows by ~100 bytes per active browser per day; rows older than 400
days are pruned. Anyone can POST, so each report is clamped (1 h of play, 50 of
each count), a day is capped (24 h, 1000), the browser must already be known
from a session check, and new rows stop at 5000 browsers a day.

### One-time setup

1. Google Cloud → APIs & Services → Credentials → the agu.com.ar OAuth client →
   **Authorized JavaScript origins**: add `https://psy.agu.com.ar` (and
   `http://localhost:5173` for development). Without it the Google button
   doesn't load ("origin is not allowed for the given client ID").
2. Merge; wait for `psy-sync-image.yml`; GitHub → Packages → `psy-sync` →
   **Public** (same as `psy-sampler`). Until then the API pod sits in
   `ImagePullBackOff` and only the cloud row is missing.

### Data and backups

The database (`psy-sync.db`) and the session key live on the PVC, on the Pi's
SD card. **There's no automatic backup**: losing the card loses the accounts and
what's saved in the cloud (each browser keeps its local copy, which uploads
again on the next visit). To copy it by hand:
`kubectl -n psy-sampler exec deploy/psy-sampler-sync -- cat /data/psy-sync.db > psy-sync.db`
(with WAL, prefer `sqlite3 .backup` if a consistent copy under load is needed).

### Development

```bash
cd images/psy-sync && bun test
DATA_DIR=/tmp/psd GOOGLE_CLIENT_ID=<client> ALLOWED_ORIGINS=http://localhost:5173 bun src/server.js
cd images/psy-sampler && npm run dev   # Vite proxies /api to :8787
```

## Autopilot and seeds

**🤖 Autopilot** (`autopilot.js`) walks through the sections of a track and
decides at every loop start what plays:

| Section | Bars | Kick | Bass | Perc | Lead | Pad | Glitch | On entry |
|---|---|---|---|---|---|---|---|---|
| Intro | 8 | 1 | – | 1 | – | 1 | – | |
| Groove | 8 or 16 | 1 | 1 | 1-2 | 0-1 | 0-1 | 1 | sometimes a siren; 25 % new bass |
| Build-up | 8 | 1 | 1 | 2 | 1 | 0-1 | 1 | 50 % new lead |
| Peak | 24 or 32 | 1 | 1 | 2-3 | 1 | 1 | 1 | crash or impact |
| Breakdown | 8 or 16 | – | – | 0-1 | 1 | 1 | 0-1 | downlifter; 60 % new lead |

Every style has a glitch pool ("anything goes" picks from all of them), so the
autopilot always plays one glitch from the groove to the peak. A style without a
pool for a layer would leave it out entirely and **draw nothing from the PRNG**
for it (`leftOut`), which is how a future layer can be added without shifting
the seeds of the styles that skip it. Adding the glitch layer to every style did
shift every seed: a seed shared before it plays a different track now.
So does a new sound in a style's pool, and every new sound shifts "anything
goes": the PM, wavetable, granular and Euclidean sounds, and Chaos, Glass and
Comb, joined the psytrance, psytech, hi-tech, Goa, darkpsy and progressive
pools, and the psy styles' builds may now end on the chaos riser (`buildFx`, a
style's own list of build FX), so those styles' older seeds play different
tracks.

The classics layer is `manual` in the catalog: the autopilot and the ✨ AI
never see it (not even "anything goes"), so it draws nothing and shifted no
seed. A classic you start by hand rides through every section change and swap
untouched (`arrange` carries it over) until you stop it; only the pilot's mix
moves its volume.

After the Peak it goes to the Breakdown or the Groove; from the Breakdown to the
Build-up. A Build-up lands on a Peak 9 times in 10; the tenth is a **tease**
into a Breakdown (`odds`, see *Drops*). Each section's length is drawn from
its options (always whole 8-bar phrases); none is longer than 32 bars. The
last loop of a Build-up, and of anything else going into a Peak, fires a 2-bar
riser, riser + impact or reverse cymbal that lands right on the next section,
whether it comes from a Build-up or from a queued section, and is a drop.

- **Never just kick, bass and percussion.** Every section plays at least one
  lead or pad (if the form draws zero of both, one is added, preferably from the
  layer that was already playing): without one it sounds like the start or end
  of a track. If that state happens anyway (because you removed the lead by
  hand), it lasts **one bar**: on the next bar line the autopilot adds a lead or
  pad from the style (`isBare` / `fillMelodic`).
- **Changes**: inside a section one sound is swapped for another of the same
  layer (never the kick) every N bars, counted from the start of the section. N
  is picked with the **Changes** slider (2, 4, 8, 16 or 32 bars; 8 by default).
  A playing variant survives a section change with 75 %.
- **Sections by hand**: the Intro / Groove / Build-up / Peak / Breakdown buttons,
  with the autopilot running, **queue** that section: it comes in when the
  playing one ends, in order, instead of the one that was due. The autopilot row
  shows the current section, the bars it has left and the queue
  (`→ Peak ✕ → Breakdown ✕`); ✕ removes a section that isn't playing yet, and on
  the last loop the incoming one pulses, with no ✕: that loop already announced
  it and fired its riser (with no queue, the autopilot's own pick shows in
  grey). **⏭ Next** ends the section on the next loop. With the
  autopilot off, a section button switches it on starting in that section (from
  silence it builds it from scratch; over a mix, it reshapes it to that form on
  the next loop).
- **Style**: each style (`STYLES`) restricts every layer to the sounds that suit
  it (copies follow their base sound), sets a BPM range and the scale of new
  melodies, and swaps some entry FX. Picking one takes the BPM to the nearest
  end of the style's range (`bpmFor`; a BPM already inside it stays), so
  switching styles back and forth doesn't always land on the same tempo.
  With the loop stopped or the autopilot off it applies at once (with the
  "BPM change" ramp if the loop is running).
  - **While the autopilot plays** the new style doesn't cut in on the next loop:
    it comes in on the **next drop out of a breakdown** (`styleOnDrop`). The
    sections missing up to that drop are queued ahead of the rest: breakdown →
    build → peak, or just build → peak from inside a breakdown. They go after
    the section the last loop already announced, so a drop on its way still
    lands. The old style plays them; the peak after the break arranges with the
    new style's pool, lets go of the breakdown's theme (an old-style lead) and
    tags its chip `→ <style>`. The BPM rides the break: when the breakdown
    starts (or right away, if the style is picked inside one), a ramp runs
    across what's left of it plus the build, so the new tempo is there by the
    drop. Picking another style retargets the handoff; picking the playing
    style again calls it off (the queued sections stay, ✕ drops them). Stopping,
    switching to the snapshot autopilot or re-engaging applies it at once.
  - **With ✨ AI**, the queue change re-plans as any other does, and each section
    is asked in the style it will play (`styleAt`), at that style's BPM. A plan
    made in another style than its section's goes (the entry's `style`), so a
    plan for the landing peak made in the old style is asked again.

| Style | BPM | Melody scale | Sounds |
|---|---|---|---|
| House | 120-126 | each sound's own | house 909 kick, organ bass, deep house bass, shuffled hats, bongos, piano, organ stab, bell, Am9 → Dm9; crackle, bwip; noise sweep or reverse cymbal into the groove |
| Tech house | 124-128 | each sound's own | tech house kick, tech house bass, organ bass, deep house bass, reese, shuffled hats, rim, bongos, organ stab, talking, rubber, Am7 stab, Am9 → Dm9; bleeps, stutter, bitcrush; stutter roll into the groove |
| Techno | 125-135 | each sound's own | 909 and rumble kicks, reese, 16th hats, rim, Am7 stab, drones and fifths; FM metal, bitcrush, stutter |
| Progressive psytrance | 132-140 | each sound's own | progressive kick, long offbeat, bell, 3/16 arpeggio, soaring, grid, Am → F → G, sus4; crackle, FM metal, bwip |
| Psytrance | 140-148 | each sound's own | punchy and full-on, rolling, gallop or offbeat bass, acid, arpeggios, stabs, soaring, grid, talking, minor and Phrygian pads; zips, stutter, bwip, FM metal |
| Psytech | 138-146 | Phrygian | dry kick, FM rolling, rolling or gallop, rim, Phrygian acid, zapper, bits, talking, rubber, dark pad; zips, bleeps, stutter, ring mod, lasers; stutter roll |
| Hi-tech | 170-195 | Phrygian | tok, jumping rolling, 16th hats, zapper, Phrygian acid, bits, chirp, rubber; every glitch but crackle and ring; stutter roll, tape stop into the breakdown |
| Goa | 140-150 | harmonic minor | long body, rolling or gallop, toms, acid, melodic, sirens; zips, ring mod, bwip, bleeps, lasers |
| Dark psy | 148-165 | Phrygian | dark tok, Phrygian rolling, rim, toms, zapper, chirp, talking, rubber, dark pad; crackle, ring mod, metal, bitcrush, tape stop; tape stop into the breakdown |
| Anything goes | — | each sound's own | all of them (leaves the BPM alone) |

**Volumes** (`mixOf`): on every loop the autopilot also sets the volume of each
sound it plays, so the fills move with the track:

| Section | Kick | Perc | Lead | Pad | Glitch |
|---|---|---|---|---|---|
| Intro | 85 % | 80 % | | 110 % | |
| Groove | | | | | |
| Build-up | | 90 → 115 % | 80 → 115 % | 100 → 80 % | 80 → 110 % |
| Peak | | | 110 % | 95 % | |
| Breakdown | | 75 % | 90 → 110 % | 130 % | 80 % |

Blank is 100 %; `a → b` goes from the section's start to its end, so a build
swells into the peak. On top of that, n sounds stacked in one layer play at
n^-0.3 each (2 → 81 %, 3 → 72 %) and a pad under a lead at 85 %. Levels are
rounded to the volume slider's 5 % steps.

The moves are never set hard: on every loop start `mixOf` gives the level each
sound should reach as that loop **ends**, and the engine draws a straight line
to it over the loop (`engine.setData(id, data, ramp)`, `linearRampToValueAtTime`).
Loop after loop the lines join, so a section is one continuous curve, and a
section change is a 2-bar crossfade of levels; the tile's fill slides along
(`@property --level` with a `--glide` transition). A sound that enters starts at
its level. Anything that touches a lane mid-line (your fill, a layer fader, a
solo, the lane leaving) cuts the line where it is (`pin`) instead of jumping
back to where it started, so nothing clicks. It draws
nothing from the PRNG, so it shifts no seed. It rides **every** sound it plays,
including the ones you edited: they stay yours (the rest of your edit is
untouched), only their volume follows the mix. The layer faders are never
touched. Turning the autopilot off leaves the volumes where they were.

It uses copies too. While it runs the background kick doesn't play (the
Breakdown has no kick). Clicking during the autopilot is fine: it carries on from
what you picked.

### Drops, the theme, fills, filters, pump and improvise

What makes a peak land: tension the listener can see coming, then the
release. Everything here is arrangement, decided on the bar line; nothing in
it is stored, and none of it draws from the track's PRNG except the tease
(below).

**Drops.** A loop is a drop (`dropping(pilot)`) when it is the last of a
Build-up, or the last before a Peak (only `advance()` marks it, so ⏭ moves on
without one). The UI plays it as a few bars that end with the section
(`stepDrop` in `app.js`): the kick **rolls** (its own pattern replaced bar by
bar), then kick and bass sit out the **gap**, and the drop sweep rises across
all of it. On the 1 after, everything is back on the downbeat, the sweep
snaps open and the next section's FX fire.

Not every drop is the same: its shape comes from `DROPS` in `dress.js`, drawn
by weight from the seed and the section's number in the set
(`dropOf(seed, section, n, most)`, the `coin`, never the PRNG), so a seed
replays its drops and each one can differ:

| Shape | Bars | Roll → gap (`dropPlan`) | Weight |
|---|---|---|---|
| cut | 1 | gap | 2 |
| classic | 2 | Build-up bar → gap | 4 |
| breath | 4 | 8ths → Build-up bar → gap, gap | 2 |
| long | 4 | quarters → 8ths → Build-up bar → gap | 2 |
| whole build | 8 | quarters ×2 → 8ths ×3 → Build-up bar → gap, gap | 1 |

The Build-up bar is the ⏫ one (quarters → 8ths → accented 16ths); the
quarters and 8ths are `withPulse` in `editing.js`. A drop starts where it
ends with its section (`dropStart(bars)`: loops to go, and which bar of that
loop). Only `advance()`'s last loop knows the next section, so a shape longer
than one loop is only drawn where the section always drops: a Build-up or an
opening (`dropsAlways`), at most its own length (`most`). Anywhere else
(a Groove queued into a Peak) `most` is 2: a cut or the classic. 💥 always
plays the classic: by hand with a riser and an impact, and under the pilot
`state.drop` holds `{ phase: "asked" }` until the section's last loop, so
the seed's shape never stands in for it (✕ on its Peak takes that back too).
⏭ in the middle of a drop lands it on that bar line.

The gap is silenced as data, not by muting the lane: the scheduler just finds
nothing to play there. The tails of the roll ring out naturally, the kick
stops feeding the sidechain (so whatever ducks opens up), and the bass's long
notes don't get cut. Whole bars, not the classic one beat, because the bar
hook only runs on bar lines; a shorter gap would need a hook on every beat
in the scheduler.

**Bass cuts.** Some phrase ends of a Groove or a Peak take the bass alone out
for their last bar or two, so it punches back in on the phrase's 1
(`cutKinds` in `app.js`). `bassCutOf(seed, section, loop)` in `dress.js`
decides on its own coin: 30 % of a Groove's phrases and 40 % of a Peak's
(`BASS_CUT`), one bar twice as often as two. It lands on top of whatever
fill or double roll the phrase plays (the kick breaking in the same bar is
the hardest punch), never on a drop's loop and never in other sections.

**The tease.** `SECTIONS.build.odds` is `[0.9, 0.1]` over `["peak",
"breakdown"]`: one Build-up in ten plays every cue of a drop and lands in a
Breakdown, with its downlifter. `nextOf` draws once, exactly as `pick()` did
on the old one-entry list, so the odds only change seeds whose draw lands on
the tease.

**The theme.** The lead a Breakdown plays is the track's theme (`pilot.theme`):
in the Build-up after it and in the Peak after that, `arrange()` always keeps
it, `vary()` never swaps it out and the Build-up's 50 % rewrite skips it. It
does all of that after the same draws, so only what gets rewritten changes
(and with it, the draws that rewrite consumes). The drop delivers the melody
the breakdown taught instead of a new one. The first Build-up comes from a
Groove and has no theme.

**Fills.** The last loop of every 8-bar phrase (`phraseEnd`: every 4th loop of
a section; sections are 4, 8, 12 or 16 loops, so phrases line up) gets a fill on
its second bar, unless it is a drop. `fillOf(seed, section, loop)` in
`dress.js` picks nothing, a **break** (the kick drops its last two beats), a
**roll** (every drum percussion plays 8ths then accented 16ths over them) or
both, at odds of 2 : 1 : 2 : 1 (`FILL_WEIGHTS`): the kick breaks on a third
of the phrases, so a section runs on between them. Like a sound's dress it hashes the seed and not the track's PRNG, so a
section's fills come back with it.

**Double rolls.** Some phrase ends play the outro's frenzy roll instead of a
fill: every drum playing (kick included) rolls up the phrase's last two
loops, the ⏫ Build-up bar four times over (`doubleKinds` in `app.js`).
`doubleRollOf(seed, section, loop, last)` in `dress.js` decides it on its own
coin, so the other phrases keep the fill they had: 35 % of a Peak's phrases
and 30 % of any section's last phrase, the way into the next one
(`DOUBLE_ROLL`). Both loops ask it about the phrase-end loop (`rollEnd` in
`autopilot.js`), so they agree. A phrase that ends in a drop never gets one
(the drop has its own roll): the loop before it can't read `next` yet, so
`rollEnd` foresees it from the queue, the form, the plan and a closing (a
build's pick is the only one drawn, and a build always drops). Neither does
the outro (its frenzy rolls its last two loops anyway).

A drop's roll and gap, the bass cuts, the fills and the double rolls are **bar overlays**: `feed()` lays them on
a sound's data for one bar (`state.bar`, `silenced` / `withPulse` / `withBuildUp` / `withBreak` / `withRoll`
in `editing.js`, read in place like the build-up) and the next bar line takes
them off. They never reach storage, snapshots or exports, and the tiles flash
what the engine actually got.

**Filters** (`toneOf`, `TONE` in `autopilot.js`): the pilot rides every perc,
lead, pad and glitch sound's tone filters, like the faders and with the same
timing: the target is where the section wants them as the loop ends, reached
in one exponential line over the loop, so a section is a curve in octaves.
Kick and bass are never touched: they are the groove. The Hz values in the
middle of a section are rounded to whole Hz.

A ride shows while it is heard. Every loop sound's tile has a thin **band**
along its bottom edge: the stretch between the hp and the lp on a log scale
from 20 Hz to 20 kHz, hidden while both are open (`.tone-band`, `paintTone` in
`app.js`). `setTone` records each ride in flight (`rides`: from, to, start,
length), and on every frame the draw loop (`paintRides`) moves the band, and
the hp/lp knobs of an open editor (`showToneAt`), along the same exponential
line the audio takes.

| Section | Perc | Lead | Pad | Glitch |
|---|---|---|---|---|
| Intro | LP 3 → 9 kHz | | LP 900 Hz → 3 kHz | |
| Groove | | LP 5 kHz | HP 180 Hz | |
| Build-up | | LP 1.5 kHz → open | HP 180 → 600 Hz | |
| Peak | | | HP 220 Hz | |
| Breakdown | LP 2.5 kHz | LP 1.2 → 6 kHz | | LP 3 kHz |

Blank is open. The section change is the first loop's line, so a Build-up
first dips the lead (from the Groove's 5 kHz down toward 2.9 kHz) and then
opens it over the other three loops, the classic filter-opening build. Like
the volumes, it rides your sounds too and leaves the rest of your edit
alone. A sound it touches for the first time joins `ws.auto`, and turning the
autopilot off leaves the filters where they were.

**Pump** (`PUMP`): in the Peak, pads and leads duck under the kick at 0.6 and
0.35 at least (`engine.setPump`, the deeper of that and the sound's own
`duck`), set on the Peak's first bar line and released on the next section's.
Renders use it too, like any duck.

**Improvise** (`IMPROVISE`): on every section's first loop the pilot decides
which of the sounds it plays improvise (🔀), from `coin(seed,
"improv/<section>/<id>")` against a chance per layer. None in the intro, and
none on a kick ever. The Build-up improvises the most (perc 60 %, lead 50 %,
glitch 70 %), the Peak a little less, and the Breakdown only its glitch, so
the theme plays as written. Mid-section it decides only for what comes in, so
a 🔀 you switch by hand holds until the section changes. A sound it switched
on stops improvising when it leaves (`state.autoVary`). The amount stays
yours (`ws.improv`).

**Seed**: every decision comes from a PRNG (`seeded(hashSeed(seed))`), so **the
same seed and the same style make the same track in any browser**. The seed also
decides how the track sounds:

- **Melodies**: each lead that comes in gets a new melody from the PRNG
  (`newPart` in `editing.js`), in the style's scale. A chord or long-note lead
  (stabs, melodic, bell, techno stab) keeps its rhythm and the shape of its
  chords and moves them to other scale degrees; a single-note lead (acid,
  arpeggios, zapper) gets a new motif.
- **Sounds** (`dress.js`): every sound the autopilot brings in (including the FX
  it fires) moves its knobs up to ±20 % of the range around the factory value
  (Hz, decay, click, brightness…), and a melodic part can switch to another
  synth of its group (a bass to another bass, a lead to another lead). This
  comes from `seed/id`, not from the track's PRNG, so a sound is always the same
  within a track even as it comes and goes. FX length isn't touched: it marks
  the transitions. The tile shows 🎲 on what the autopilot wrote or dressed.

For the replay to hold:

- Switching the autopilot on in silence starts from the Intro. With something
  playing it doesn't start over: it takes the mix as is, guesses which section
  it's in (`guessSection`, the same one that names snapshots) and carries on
  from there with the seed; the background kick becomes a real kick so it
  doesn't drop out. That track depends on the seed *and* the starting mix: to
  share a reproducible one, start from silence.
- The parts the autopilot wrote or dressed (`ws.auto`) go back to factory when
  it's switched on from silence (over a playing mix they stay, so what plays
  doesn't change). Editing one by hand makes it yours and the autopilot leaves
  it alone, except its volume.
- Pools are read sorted by id, never in tile order.
- A new part is computed (and consumes the PRNG) from the factory part, even
  when it isn't applied because you edited it: your edits change how it sounds,
  not the sequence.
- The lead or pad that the "one bare bar" guard adds comes from `Math.random`:
  it only happens if you touched the mix, and it doesn't shift the sequence.
- Drops, fills, filters, the pump and the pilot's 🔀 draw nothing from the
  PRNG (rules, or `coin()` from the seed). Two things did change the tracks
  seeds make, both on purpose: the tease, and the theme from the first
  Breakdown on. A seed shared before them plays the same track up to its
  first tease or its first Breakdown → Build-up.

**🔗 Share** copies a `#seed=…&style=…&bpm=…` link (plus `&key=` when the tonic
isn't A; a link without one plays in A) and, if you have edited,
duplicated or banned sounds, `&s=…`: those sounds (and the bans) as a JSON preset, `deflate-raw` and
base64url (`share.js`), because the track is only the same with the same sounds.
What the autopilot wrote or dressed doesn't travel: the seed regenerates it.
A track the ✨ AI planned also carries `&ai=…`: the plans the pilot took (see
[✨ AI](#-ai-a-model-plans-the-sections)).
Opening the link loads seed, style and BPM (the sounds too, with a confirmation
if you already had your own), clears the fragment and says to press the
autopilot: audio needs that click. 🎲 draws a new seed (6 characters without
0/o/1/l/i). Under a playing autopilot a new seed (🎲 or typed) is saved at once
but the pilot takes it on the next loop line (`state.reseed`, 🎲 pulses), where
it re-engages in place of that loop's step, so the sounds are never redressed
mid-bar.

A link is anyone's input. The sounds go through `normalize()` like any preset
(a snapshot link through `importSnapshots()`, which ends in it too), and both
inflate to at most `SOUNDS_MAX` (1 MiB): deflate expands up to ~1000×,
so a URL at Chrome's 2 MB limit would otherwise unpack to gigabytes and kill
the tab. Lookups of a name from outside (style, section, scale, language) use
`Object.hasOwn`, never `in`: `"constructor" in STYLES` is true.

### 🌅 Closing the set

**🌅 Cierre** (in the pilot row) ends the set within **5 minutes**
(`CLOSE_SECONDS`), the way a DJ ends a night: a last peak, then an **Outro**
that drops into 16 bars of frenzy or more, fades out bit by bit over 8 to 16
bars and slowly comes to a stop like a vinyl over its last 4 or 8. With the autopilot off
it takes the mix that plays first (as 🤖 over a mix).

- **The route** (`closeSet` in `autopilot.js`): the section playing plays out,
  the one its last loop announced stays, then `CLOSE_ROUTE` up to a last peak
  (from a peak: breakdown → build → peak; from a groove or an intro: build →
  peak; from a build: peak), then the outro. The form of the track and a new
  style on its way go; a style picked while closing comes in on the next loop.
  The queue shows the route and a 🌅 Outro chip; the section's bars left read
  `· 🌅 m:ss`, the time the set has left. The phase buttons are off: nothing
  plays after the outro.
- **The budget**: `CLOSE_SECONDS` in loops at the slowest tempo the set is
  heading to (`pilot.closing.left`, one less per loop). The outro is sure to
  get `OUTRO_MIN` loops (40 bars: 16 of frenzy, 16 of fade and 8 of brake at
  their longest): a route section
  that would not leave it that room is cut to whole phrases or skipped, the
  section playing too, and the outro takes what is left (`fitLength`,
  `closingPick`). Clicks on the tiles hold the pilot's step for
  their bar line, as ever, so each stretches the set by a loop; a slower BPM
  picked by hand mid-closing stretches it too.
- **The outro** (`SECTIONS.outro`: 40, 48 or 56 bars, the one section past
  the pilot's 32; out of `SECTION_IDS`: no pick, plan, phase button or
  snapshot leads there, so seeds replay as before) swaps nothing. The section
  before it **drops into it** like into a peak (riser, kick roll, the gap bar,
  then a crash or an impact on its 1); 💥 is off from the moment it is
  announced.
- **Its parts** (`OUTRO_PARTS`, drawn as it starts into `pilot.ending`): the
  frenzy, 16 bars at least; a fade of 8, 12 or 16 bars; a brake of 4 or 8. A
  squeezed outro shortens the fade first, then the brake (`endingOf`).
- **The frenzy** (`frenzy()`: every loop before the fade): everything at `FRENZY_MIX` (glitch at 135 %), every filter
  wide open, a kick if there was none and fresh percussion and glitches up to
  two each (`unleash`), the peak's pump, improvising like a build
  (`IMPROVISE.outro`), an FX on every phrase (stutter, siren, riser or
  impact) and the usual phrase-end fills; its last 4 bars roll every drum
  bar after bar (`frenzyKinds`, the `build` overlay). The engine tells the
  visuals (`engine.frenzy` → a `frenzy` event).
- **The fade** (`MIX.outro` / `TONE.outro` over its loops alone, `wayOf`; a
  spec is `[from, to, start, end]`): a downlifter starts it, the glitch and
  the bass leave first, the rest sinks slowly as every lowpass closes, kick
  and bass too, but still sounds. The levels hold there through the brake.
- **The vinyl brake** (`braking()`, `engine.brake` from its first loop to the
  end) takes the whole mix: a delay line between the mastering and the output
  stretches as t²/2T, so its slope (one minus the speed) climbs from 0 to 1
  and pitch and tempo fall to nothing over its 4 or 8 bars, with the level
  following over its last 30 %. At most `BRAKE_MAX` (24 s, 8 bars down to
  80 BPM): longer, it starts late so it still stops at the end. Its end is
  fixed in audio time, so the tempo holds still under it: a ramp on its way
  goes, and the BPM slider, the ramp and tap are off (a new style's ramp too). `unbrake()` (🤖 off, a new
  seed, the next ▶) lets go of it. The visuals slow to a stop with it (a
  `brake` event: `show.js` scales its clock by `1 - brake`).
- **The end**: past the outro's last loop `advance` says `end` and the page
  stops (`endSet`, off the engine's tick): nothing stays queued for ▶, the
  status line says *Fin del set*. The levels and filters the outro rode go back
  to where they were as it took them (`outroFrom` / `restoreOutro`), there or
  on ⏹, 🤖 off or a new seed mid-outro, so nothing is left muted or muffled.
- **🌅 again** calls it off (`uncloseSet`) while the outro isn't announced: its
  sections leave the queue and, with ✨, the form is laid out again.
- **With ✨ AI** the model lays the closing out in place of the form
  (`planClosing`: `closingPrompt` / `closingSchema` / `normalizeClosing` in
  `planner.js`): up to `CLOSE_MAX` (4) sections before the outro, told how many
  bars fit at their shortest (`routeRoom`) and how many minutes are left; what
  fits replaces the pilot's route (`closeWith`), and its `why` is the chips'
  tooltip. An answer for a section gone by is too late. Then each section is
  planned as a queued one, with a line saying the set is closing in place of
  the set's arc (`closingLine`), and the outro last (`planSchema` with
  `next: "outro"`, `normalizeOutro`), told what the pilot does with it. The low
  level skips the closing ask, like the form, and plans the pilot's route.

## ✨ AI: a model plans the sections

**✨ AI** (next to 🤖) hands one decision of the autopilot to a language model:
**the sections ahead of the one playing**, kept **3 deep** (`AHEAD`), and from
silence **the opening** the track starts with (see [The opening](#the-opening)) — for each,
which one, how many bars, which sounds each layer plays, how those sounds are
dressed and what their melodic parts play, following the listener's **Vibe**
(free text). Before those, it picks **the form of the track**: one of three
fixed orders (`FORMS`), by the length of the set, and each section's bars; the
next track's as one runs out. The FX and the swaps inside
a section still come from the seed, and the section forms still hold (a
breakdown has no kick, every section plays a lead or a pad).

| | Chrome (Gemini Nano) | LM Studio | A linked account (OpenAI, Anthropic, Google Gemini) |
|---|---|---|---|
| What | Chrome's built-in model, the Prompt API (`LanguageModel`) | any OpenAI-compatible chat endpoint; LM Studio's by default (`http://localhost:1234/v1`) | the provider's API with the listener's own API key |
| Offered | only where the browser exposes `LanguageModel` and `availability()` isn't `"unavailable"` | always (when the page has models: `main.js` passes `createAi()`) | always; it asks for a key until one is pasted |
| Runs | on the listener's machine; Chrome downloads it once for every site, and starting that download needs a click (✨) | wherever LM Studio runs; the page fetches it directly | at the provider; the page fetches it directly (all three allow browser CORS) |
| Schema | `responseConstraint` (the JSON Schema) | `response_format: {type: "json_schema", …}` | OpenAI `response_format` (strict); Anthropic a forced tool (`tool_choice`) whose `input_schema` is the schema; Gemini `responseJsonSchema` |
| Server cost | none | none: the Pi never sees the request | none for the Pi; the provider bills the listener's account |

### The form of the track

- A track takes one of three forms (`planner.js` `FORMS`), each opening on a
  groove and closing on a breakdown, so they chain (a breakdown leads into the
  next groove); every peak comes out of a build:

  | Form | Sections |
  | --- | --- |
  | `short` | groove, build, peak, breakdown |
  | `mid` | groove, build, peak, build, peak, breakdown |
  | `long` | groove, build, peak, build, peak, build, breakdown |

- The model picks which (`planForm` in `app.js`; from silence right after the
  opening, before any `planAhead`). `formPrompt()` lists the three, says which
  one a set of each length usually plays (`FORM_OF_SET`: 1 h `short`, 2 h
  `mid`, 3 h `long`, open-ended any) with the set line, and asks for each
  section's bars too. The answer follows `formSchema()` (`why`, `form`: an enum,
  `bars`: one per section) and `normalizeForm(raw, minutes)` is its gate: a
  bad or missing `form` is the set's own, a bar count the section can't last
  is its shortest (its longest in a set of 2 h or more). A failed ask lays the
  set's own form too, and so does Baja, which asks for none (`asksForm`): the
  order is always one of the three.
- The pilot keeps it as `pilot.form`, a list of `{ section, loops }`
  (`autopilot.js` `withForm`), and walks it **after the hand queue**
  (`sequence()` = queue + the form's sections): in `advance()` it stands
  between the queue and the plan, each section it enters drops off the front,
  and lasts its plan's bars, else the form's loops (`loopsAt`), else a draw. A
  section queued by hand (or 💥's peak) plays first and the form resumes after
  it; ⏭ and a snapshot jump keep it. When fewer than `AHEAD` sections are left
  in it, the next track's form is asked for and appended.
- Each section of the form is planned like a queued one: the schema allows
  only that section and only the form's bars for it, and the prompt says so
  ("Your form of the track has groove, 16 bars next") and what follows it
  ("After it, the track goes on with: …"); the answer's bars are set to the
  form's whatever it says. A plan for another section than the one asked for
  is no answer. ✕ drops a section of the form (`unform`), and the plans ahead
  re-plan from there (`keptAhead` against the whole `sequence()`). A section
  the model planned past the queue and the form has a ✕ too: it goes with the
  plans after it (they followed from it) and the model plans that slot again
  (`dropAhead`).
- **Aplicar** keeps the form (its order is the set's): only the plans past the
  next section go and are asked for again with the new vibe.
- A share link doesn't carry the form: the plans it carries name each section,
  so a replay walks the same ones.

### How a plan gets in

- The page asks for one section at a time (`planAhead` in `app.js`), the first
  one ahead with no plan, and each answer asks for the one after it until
  `AHEAD` (3) are planned (`run.ahead`: `{ plan, why, queued }`, in order). At
  the start of every section (`enterSection`) the plan made for it leaves the
  list, the next one's goes to the pilot and the model is asked to refill the
  third; if the pilot went somewhere else, every plan ahead goes. Each ask past
  the first lists the sections already planned ("Already planned to follow
  it": section, bars, the ids each names, the layers it leaves out) and asks
  for the one after the last. The prompt (`planner.js` `planPrompt`) carries the
  last 8 sections and what the 3 before the current one
  opened with (`run.sounds`), what plays, where the pilot usually goes from
  here (read off `SECTIONS[…].next` and its `odds`), the vibe when it is fresh, and every id the
  style allows per layer with its English name and a few words of character
  (`CHARACTER`: "dark, tense, ominous"; the i18n names say how a sound is made,
  which doesn't map a vibe like "darker" to anything). A test keeps
  `CHARACTER` in step with `DEFAULTS`, so a new voice needs its words, and its
  `ROLE` too (the sentence Muy alta adds, see *Complexity*).
- The system prompt is built per ask from the settings (`systemOf`): a
  **brief** of the track (`briefOf`) — the style's genre in a sentence
  (`GENRE`: what it is and its signature sounds, so the model arranges house
  as house and not as psytrance), the BPM it plays at and the style's range,
  the key, and the listener's vibe as their wish for the whole track — then
  the level's rules (`SYSTEM`: the section forms, read off `SECTIONS`). A plan
  asked in the old style while a new one waits for its drop gets the old
  style's brief. A test keeps `GENRE` in step with `STYLES`, so a new style
  needs its sentence.
- With a vibe, one ask comes **before any other**: the **tune**
  (`tunePrompt`, its own short `TUNE_SYSTEM`). It hands the model the style's
  `GENRE` sentence and the vibe as typed, in whatever language, and gets back
  (`tuneSchema`) the vibe in English and the genre **rewritten to it**, in the
  same "You arrange …" shape. From then on the brief carries both in place of
  the originals (`briefOf`'s `genre`), and so do the prompts that quote the vibe:
  every ask speaks one language, and the genre itself already leans where the
  listener asked. `app.js` keeps one tune per style and vibe (`tunes`), so it
  is asked once per vibe applied, again for the style a drop brings in, and
  not again for the same words re-applied. `normalizeTune()` is its gate (one
  line, no quotes or "You arrange"; a genre under 12 characters is none): what
  it can't use falls back to the listener's words and the style's own `GENRE`.
  A tune that fails is retried like any ask, and the plans wait for it. The UI
  still shows the vibe as typed; the note under the field shows the tuned genre.
- The theme line appears only where the pilot holds it (`THEME_PATH`: the
  build after a breakdown, the peak after a build), and says so plainly: the
  pilot keeps that lead whatever the plan picks for the layer. Past planned
  sections, `themeAfter()` follows the hold through them (a planned
  breakdown's theme is the lead it names).
- The answer must follow `planSchema()`. It opens with **`why`**, one short
  sentence, so a small model gets a few tokens to reason before it commits to
  a section; the ✨ chip shows it as its tooltip, and `normalizePlan()` drops
  it (links never carry it). Then the section, the bars and every
  layer's ids are **enums**, so a model that decodes against the schema can't
  name a sound that isn't there. Engines differ in how much of a schema they
  enforce, so **`normalizePlan()` is the gate**, as `normalize()` is for
  presets: a section a plan may pick (never `intro`), bars the section can
  last (else the pilot draws them), and per layer only ids in the style's pool,
  at most as many as the section plays. Fewer than the section usually plays
  is the plan's call, **down to none**: an empty list leaves the layer out,
  which is how a vibe like "minimal" gets a peak with no pad (the pilot still
  plays a lead or a pad). A layer whose ids are all foreign is dropped and the
  pilot draws it. Outside names are looked up with `Object.hasOwn`.
- The vibe weighs: the brief states it, the rules put the listener's wishes
  before the usual counts and continuity (with examples of what to leave out),
  and the prompt ends on it, right before asking for the plan. A vibe no plan has
  followed yet is **just asked** ("follow boldly, so the change is heard");
  after that it is **standing** ("keep to it while the sections rise and
  fall"), so a kept vibe doesn't push every section into a new contrast.
- The pilot takes a plan only **before the section's last loop**
  (`withPlan`): that loop announces what comes next and fires the riser into a
  peak, so a later answer would change a decision already made. An answer that
  comes later is thrown away (the request for it is aborted when the last
  loop starts) and the pilot picks as usual; the plans further ahead don't
  care, and an ask still on its way when its section becomes the next one goes
  to the pilot when it lands. Every ask goes through `ask()` in `app.js`: one
  at a time (`planning`), **cut off after 2 minutes** (`ASK_TIMEOUT_MS`) by
  racing the model against its abort signal, so a model that never answers
  (or ignores the abort) cannot hold the asks up until a reload. A model that
  fails or is cut off says so once in the status line, the pilot carries on
  alone, and the ✨ AI asks again 15 s later (`RETRY_MS`).
- In `advance()` a plan stands in for the `pick` of the next section — the
  queue still goes first — and for `arrange()`'s draws on the layers it names.
  **With no plan every draw is the one it always was**: a seed shared before
  the AI existed plays the same track.
- A section queued by hand is the one the model is asked to arrange in its
  slot (the schema allows only that section). When the queue changes
  (`requeue`), the plans ahead stay as long as the queued sections are theirs
  (`keptAhead`); from the first that isn't, they go and the model plans again.
  A plan asked for a queued section goes once that section is taken off the
  queue.
- **From silence the ✨ AI plans before ▶.** Turning ✨ on with the loop
  stopped and no autopilot on arms the autopilot (🤖 lit, ▶ Arrancar, ■ to let go of it): the
  intro is drawn but not played, the model plans the **opening** over it, then
  the first `AHEAD` sections from what the intro will play (`state.pending`). The status line
  counts the asks and says when they are in; ▶ plays. 🤖 from silence with ✨
  on does the same and then plays by itself once the asks stop
  (`cueWhenPlanned`: all planned, a failure, or nothing it can ask); ▶ or 🤖
  again plays sooner with the plans it has. 🤖 resumes the AudioContext inside
  its click, so the later start needs no gesture. A mix ⏹ left armed for ▶
  waits the same way (`armForAi`), with the pilot joining it instead of
  drawing an intro, so ✨ or 🤖 after a stop plans as on a fresh page. A share
  link's replay and a mix already playing never wait.
- **Length** (Libre / ~1 h / ~2 h / ~3 h, `prefs.set` in minutes) is how long
  the set should last. Every ask (opening, form, each section) gets a line
  placing it in the night (`setLine` in `planner.js`): the warm-up up to 25 %,
  the rise up to 60 %, the heart of the set up to 90 %, then the closing (also
  past the end). The clock is `state.setSeconds`: the bars played under the
  autopilot since ▶, at the BPM each was played at; ⏹ resets it, a new seed or
  style doesn't. Changing it asks nothing again: the next asks take it.
- **Aplicar** (or Enter in the field) applies the **Vibe** (`revibe`): the
  plans made with the old words go, with any ask on its way for them, and the
  model plans again with the new ones, even when the words are the same.
  Playing, the **next section's plan stays** as a buffer: the model gets that
  whole section to answer, so no section plays unplanned while it thinks, and
  the vibe starts with the one after it (armed, nothing plays yet, so the
  track starts over from the seed and the opening is asked for again too). Typing alone (leaving the field) only keeps the words for the
  asks to come. The status line says what happened: asking again (and which
  section stays), applied (from the section it picked), too late for this
  one, or just saved (autopilot off).
- **The timeline** (`.timeline`, between the tools and the layers, as wide as
  the column) shows the section playing and its bars left, then the
  sections queued by hand, the form's (✨) and the planned ones past them (its
  tooltip, the model's `why`), each as wide as the bars it lasts (`flex-grow`
  = bars; the playing one, the bars it has left). What it can't know yet (a
  section queued by hand with no plan, the outro) is a guess at its shortest,
  dashed and marked `~`. Those that don't fit the column are cut off. While an
  ask is on its way, ✨ pulses and so does the timeline: the section the model
  is arranging, or a **✨ thinking…** chip where its pick will show.
- **A click** on a section of the queue or the form makes it the next one, as
  soon as it can, the way ⏭ does (`jump` in `app.js`, `autopilot.js`
  `jumpTo`): the sections before it go and this loop is the section's last;
  when this loop already announced the next one, it comes right after that
  one. The plans for the sections it skips go, its own goes to the pilot.
  Not while 🌅 closes the set.
- **− and +**, or **dragging the right edge**, on a section of the form or one
  with a plan change its bars in whole phrases (`BARS_BY_HAND`: 8 to 64,
  `resize` in `app.js`); a drag snaps to the nearest at the width a bar had
  as it began, and lands on release. A planned
  one just stretches (its plan's bars, and the pilot's copy of the next one's);
  one not planned yet keeps them in the form, so its plan is asked for at that
  length. `normalizePlan` accepts those lengths too, so a share link replays
  them. Not while 🌅 closes the set.
- Requests run off the main thread's critical path: the Prompt API answers
  from Chrome's own process, LM Studio and the providers over `fetch`. Only the prompt is built
  synchronously, and it is a few KB of text.

### The opening

The intro is the first impression of the track (and of a show), so with ✨ on
it isn't left to the seed: from silence, armed, the **first ask is the
opening** (`planOpening` in `app.js`, `openingPrompt` / `openingSchema` /
`normalizeOpening` in `planner.js`), before any section ahead. It is a plan
for the section the track starts with (the intro, or the one a phase button
started). It is built the way festival sets open (Universo Paralello main
floor openers are beatless "intro edits": Astrix on Bregović's *Ederlezi*,
Alok on *Pantheon*, Vegas's *O Universo Pulsa*) and the way a psytrance
track's own intro is arranged (atmosphere, then percussion, then a filtered
kick opening up, the bass held for the first big moment): **spacey and
hypnotic, never a jolt, and long**, ending in a drop where the bass explodes.

- **More room and time than the pilot's intro.** `OPENING` widens the
  intro's shape to kick 0-1, bass 0-1, perc 0-2, **lead 0-1**, pad 0-2, glitch
  0-1, and `OPENING_BARS` lets it last **16, 24 or 32 bars**.
  `SECTIONS.intro` itself is untouched, so seeds replay.
- **Its own build-up** (`pilot.opening`, `autopilot.js` `OPENING_MIX` /
  `OPENING_TONE`, read by `mixOf` / `toneOf` in place of the intro's): the
  atmosphere from the start; the **kick muted and lowpassed** until 40 % of
  the way, then fading in and opening; the **bass** the same from halfway,
  quiet and shut at 120 Hz, rising to 0.8 and 1.5 kHz. A spec `[from, to,
  start]` holds `from` until `start`. The `changeBars` swaps never take that
  bass (it is held like a theme, after the same draws): the one that creeps in
  is the one the opening chose, not whatever a swap halfway drew. The last loop is a **drop**
  (`dropping`): riser (one more PRNG draw, only for openings, so a replay
  draws the same), kick roll, the sweep and the gap bar, then an impact
  (`DROP_HIT`) as the next section lands with kick and bass **snapped wide
  open** (`OPENING_OPEN`: `toneIn` opens the ones the opening filtered, at
  once, when it ends) at full level. That is the explosion.
- **Maybe a soft swell on the 1**: `fx`, one of `OPENING_FX` (sweep, siren,
  reverse cymbal) or none, fired on the first bar line ▶ plays
  (`state.openFx`). No impact or crash out of silence.
- **Laid over the seed's draw** (`openWith`): each layer the opening names is
  set to its sounds, the rest stay as drawn, and it draws nothing from the PRNG,
  so a link replays it. A lead or a pad always plays. Dress and parts land as
  in any plan; a lead it brings in without a part gets the pilot's `rewrite`.
- **Only while armed.** An answer that lands after ▶ is dropped (▶ aborts the
  ask and moves on to the sections ahead), so the order of PRNG draws never
  depends on timing. A failed ask says so and plans nothing more: armed by 🤖,
  the pilot then plays alone.
- The status line counts it as the first of `AHEAD + 1` asks; the section
  badge's tooltip shows its `why`. The prompt for the sections ahead then sees
  it as what plays now, and a vibe it followed is **standing** for them.

### Dress and parts

A plan may also say how the sounds it names sound (`dress`) and what their
melodic parts play (`parts`). Both land on the loop the section starts
(`app.js`, next to the seed's `dressIn` and the pilot's `rewrite`), only on
sounds that play then, never on an owned sound, and a part never on the held
theme.

- **Dress: four macros, -2 to 2** (0 leaves the sound as the seed dressed it),
  plus a synth. Small models are poor at Hz and ms across dozens of sliders, so
  the model gets axes and `dress.js` `restyle()` turns them into each voice's
  own sliders: **tone** moves the brightness ones (`tone`, a kick's `f0` and
  `click`, a synth's `bright`) and **length** the `decay`/`sweep` ones, 15 % of
  the slider's range per unit (in octaves where the range has no 0); **drive**
  and **motion** set the insert's distortion and its phaser/filter LFO (motion
  never on a kick or a bass: it muddies the low end). The AI drives gently,
  from its own amounts (`AI_DRIVE`, per distortion and drive unit: soft 25-50 %,
  hard 20-40 %, fold 10-30 %, crush 20-50 %), never from the factory's 40 %,
  and the kick and the bass get 60 % of them; +1 on a clean sound is a soft
  clip, +2 a hard one where the layer takes it. A melodic sound may switch
  to a synth of its own group. Everything is computed from the **seed's dress
  and the factory insert**, never from the live values, so a plan gives the
  same sound whatever came before it, which is what lets a link replay it; only
  the insert keys the AI owns change, so the autopilot's tone rides stay. The
  run remembers each sound's last dress (`run.dress`): a sound that leaves and
  comes back is dressed the same, and the prompt recalls it ("How you dressed
  them").
- **Parts: scale degrees** ("1" the root, "8" the octave, up to "15"; "-" a
  rest), which `editing.js` `writePart()` develops with the genre's habits, as
  `improvise()` does: a **lead** writes 16 (an 8-step motif and its answer,
  played motif, motif with its last note a degree lower, motif, answer); a lead
  made of chords or long notes (`lead.stabs`, `lead.melodic`) keeps the
  factory's rhythm and shapes and walks them onto the degrees; a **pad** writes
  one degree per bar and holds a triad on it; a **bass** writes one beat's 4
  sixteenths, repeated under every beat. Degrees always land in the style's
  scale, so a part can't go off key. The pilot's `rewrite` still draws from the
  track's PRNG first, so a part changes nothing else a seed plays.
- **At Alta, the whole sound** (`dress.js` `TWEAKS`): each dress entry also
  names `filter` (off, lowpass, highpass, bandpass, or a vowel `vowel a`…`u`),
  `cutoff` and `res` (-2 to 2), `sweep` (the filter LFO's cycle: beat, half
  bar, bar, 2 or 4 bars; or off) and its `shape`, `env` (a per-note filter
  envelope, -2 closes to 2 opens), `distortion` (soft, hard, fold, crush; the
  `drive` macro sets how much), `trem` and `autopan`, and `echo` (each note
  answered a 1/8, a dotted 1/8 or a 1/4 later; melodic sounds only). `""` or 0
  leaves the factory's. They are named choices for the same reason the macros
  are, and `restyle()` maps them onto values (`RES_AT`, `SWEEP_DEPTH`,
  `ENV_PER`, …). The low end takes few: the kick only a soft `distortion`, the bass a
  lowpass with `cutoff`, `res`, `env` and a soft or hard `distortion` (no
  sweep, swing, echo, fold or crush: they muddy it), and a pad no fold
  (`DRIVES`), all checked by `fits()`. A dress with any tweak rebuilds
  every key the tweaks reach from the factory insert (and the factory echo), so
  a new dress replaces the last one whole; a dress with none (Media) touches
  only the macros' keys, exactly as before.
- `normalizePlan()` keeps dress and parts only for sounds the plan names, with
  whole units in range, a synth of the sound's group, the tweaks `fits()`
  allows and parts repeated to their full length; a plan without them
  normalizes exactly as before, so old links replay unchanged. It keeps the
  tweaks whatever level is set, so a link made at Alta replays at Alta.

### Complexity

**Complexity** (`planner.js` `LEVELS`) sets how much each ask carries, so a
small model can keep ahead of the music:

| | Baja (`low`) | Media (`mid`, default) | Alta (`high`) | Muy alta (`max`) |
| --- | --- | --- | --- | --- |
| Instructions (after the brief) | `LOW_SYSTEM`: the forms and the rules in a few lines | `SYSTEM` | `SYSTEM` + the tweaks (`systemOf`) | Alta's + `ROLE_LINE` |
| Asks | the opening and the sections (the set's own form) | + the form of each track | same as Media | same as Media |
| Answer | `why` (80 chars), section, bars, layers | + `dress` (macros, synth) and `parts` | + the tweaks in every dress entry | same as Alta |
| Prompt | the sounds by character only; no recall, no dress, no synths | as it was | as Media, plus how it dressed them with tweaks | as Alta, plus each sound's role and the listener's own description; sounds described even with no vibe |
| Size (psytrance, a section) | ~820 tokens | ~2400 | ~2900 | ~3550 |

Baja is for Chrome's Gemini Nano on a laptop: with Media the asks were taking
longer than the sections, so some came in unplanned. It asks for no form
(`asksForm`), which is one ask less before the first section: it walks the
set's own (`FORM_OF_SET`). Chrome keeps
one base session, for the latest instructions: a new style, BPM, vibe or
level makes a new one and drops the old (`ai.js`), and the engines take the
instructions as `system` in `plan()`'s options. A new level
asks again right away (`startAi`). LM Studio and Anthropic get more output room
than before (2000 / 2048 tokens), since an Alta plan dresses every sound in full.

The **vibe** decides how the sounds are told (`describe` in the prompts): with
words in it, the prompt gives each sound its name, how it is made and its
character (Baja: the character only), so the model can match them to the
vibe; empty, there is no message for the model, and it gets the ids alone,
and the synths and swells by id. That saves about 2,600 characters a section
at Media and Alta. Muy alta always describes them: the listener picked it to
tell the model more. A note under the field says which it is as it is typed.

**Muy alta** is the only level that adds what a sound is *for*. Each
description gets the sound's **role** (`planner.js` `ROLE`: a sentence on its
energy, the sections it fits and what it sits well with, beside `CHARACTER`'s
few words on how it sounds) and, where the listener wrote one, **their own
description** of it: the *Para la IA* field under the name in a loop sound's
editor (not FX or the classics, which the model never picks). It is meant for
a sound the factory words no longer fit, such as one edited out of shape or
playing the user's sample. The description lives in the workspace
(`descriptions`, `{ variant: text }`, one line, `DESCRIPTION_MAX` = 200 chars,
`cleanDescription`). It travels with 🔗's `&s=`, presets and the snapshot files
(only copies' descriptions, like their names), and it is quoted with
`JSON.stringify` in the prompt (`the listener says: "…"`): it is a link's
untrusted text like the names. `ROLE_LINE` tells the model those words outrank
the sound's name. The other levels send exactly what they did before.

### Touches: the model's idle time

Once every plan ahead is in (`AHEAD` planned, or nothing it may plan yet),
the model would sit idle until the next section starts. **Touches** use that
time: one ask at a time for a filter or a distortion on **one melodic sound
playing now** (`planner.js` `TOUCH_LAYERS`: the lead, or a classic's
melody; never one the listener owns), for 1, 2 or 4 loops, the way a live
act rides a knob.

- **Asked only when idle.** `planAhead()` falls through to `planTouch()` on
  every exit where it has nothing to ask. A touch never blocks a plan:
  `planAhead` asks over one on its way (`ask()` aborts it), and a section
  start cancels it. Not armed, not stopped, not during a replay, not in a
  section's last loop (its answer would land on the next section, whose
  own dress takes over), and never while a touch with loops to go is on:
  the next one is asked in the last loop of the one on, so they chain.
  **AI settings → Toques** turns them off (`prefs.touches`, on by default).
- **The ask** (`touchPrompt` / `touchSchema` / `normalizeTouch`) goes with the
  plans' own instructions (`systemFor()`), so Chrome keeps its one base
  session. It names the section and loop, what plays, the sounds it may touch
  and how the plans dressed them, the last touches (`run.touches`, so it
  varies) and the vibe. The answer: `why`, `id` (`""` = nothing for those
  loops: a rest, so not every loop is touched), `loops`, the filter keys of
  the tweaks (`dress.js` `TOUCH_KEYS`: filter, cutoff, res, sweep, shape,
  env, distortion) and a `drive` of 0-2. `normalizeTouch()` is the gate: an id
  of the list, only the keys `fits()` allows.
- **It lands on the grid.** The answer waits in `state.touchNext` and lands
  on the next loop's first beat (`stepTouch`, from the bar hook), for this
  section only and only on a sound still playing. It is an **overlay in
  `feed()`**, like a drop's gap: `dress.js` `touched()` rebuilds the insert
  from the sound's dress with the touch on top, and nothing reaches the
  workspace or storage. It comes off after its loops, at the section start,
  when the sound leaves or when the pilot lets go, on a bar line too.
  `engine.setData(id, data, ramp, at)` takes that bar line's audio time, so
  the insert changes there and not when the bar hook runs (up to the
  lookahead, 120 ms, earlier; more in a hidden tab). A type change crossfades
  the new chain in from it.
- The tile shows ✨ while touched (`.is-touched`), with the model's `why` as
  its tooltip. The ✨ button and the timeline don't pulse for a touch: it is
  no plan on its way (`thinking()`).
- **Not replayed.** When a touch lands depends on when the model had time,
  so a seed can't bring it back, and 🔗 doesn't carry touches.

### Seeds, share links and replay

A model's answers can't come back from a seed, so the run records the plans it
took, one per section (`state.run.plans`, holes where a section had none), and
🔗 Share adds them as `&ai=…` (JSON, deflate-raw, base64url, like `&s=`, at most
`PLAN_MAX` = 256 sections), and the opening as `&open=…` (same packing; a
replay lays it over the intro from silence, `normalizeOpening()` as the gate). Opening such a link keeps them as the **replay**:
from silence, each section takes its recorded plan at its start instead of
asking a model — in any browser, with a model or without. That is exact because
a plan only matters at two moments (the last loop and the section change):
when it arrived before them changes nothing. While the replay has an entry for
the section playing, the model isn't asked; past its end the AI (if on) plans
again. A new seed, joining a playing mix or a preset/reset ends the replay. A
link with no `&ai=` opened with ✨ on plays on as the model's track, and the
status line says so.

Each plan read from a link is still untrusted input: `readPlans()` keeps a list
of objects (anything else becomes a hole) and `normalizePlan()` checks each one
when its section comes.

### Settings and setup

While ✨ is on its settings show under the autopilot row as **AI settings**, a
`<details>` that folds away; folded, its summary still says the engine (and
model), the complexity when it isn't Media, and the vibe. The settings (on,
engine, endpoint, model, vibe, complexity, and whether that panel is
unfolded) live per browser in
`localStorage` (`psy-sampler:ai`, `ai.js` `loadPrefs` / `cleanPrefs`), not in
the workspace: what a browser can run is that browser's, so it never travels
with a preset or the cloud save.

**LM Studio**: Developer → start the server with **CORS** on, load a chat model,
and pick *LM Studio* under ✨. The endpoint is cleaned to an http(s) base URL
(`/v1` added when there's no path). **Model** is a dropdown of what the
server lists at `/v1/models` (embeddings left out; LM Studio lists every
downloaded model when it loads them on demand), read again whenever the AI
starts, the endpoint or model changes, or on ↻. *Automatic* takes the first
one. A saved model the server no longer lists stays selected, marked, and the
status line says to download it or pick another. Two gates sit in front of it:

- **CSP**: the page can only `fetch` origins in `connect-src`. The chart adds
  `ai.connectSrc` (loopback by default: `http://localhost:*`,
  `http://127.0.0.1:*`). Another host must be served over **https** (plain http
  from an https page is mixed content, blocked whatever the CSP) and be listed
  there.
- **Chrome's Local Network Access** (Chrome 142+): the first request from
  psy.agu.com.ar to localhost asks the listener's permission.

**A linked account** (OpenAI, Anthropic, Google Gemini): pick it under
**Engine** and a card shows up under it with the provider's mark
(`src/ui/brands.js`, Simple Icons paths, CC0) and two steps: a button to the
provider's key page, then a password field to paste the key in. Pasting links
it at once (so do Enter and **Vincular**); a line under the steps says where
the key lives and where it goes. "Linking" is just that: Anthropic forbids
its subscription sign-in outside its own apps, Sign in with ChatGPT needs a
registered OAuth client, and Gemini's needs a GCP project, so the key is the
account. It is checked right away by listing the key's models (`start()`),
and the card's badge says what the provider answered for THAT key (`checks`,
per engine and key, not saved): checking, linked (with its last four), a
rejected key (a 400 — Gemini's answer to a bad key —, 401 or 403; the steps
come back to paste another) or no answer. The same key is not checked twice
unless it was refused or got no answer. **Unlink** deletes it from the
browser.

- The key lives only in `psy-sampler:ai` (`cleanKey`: printable ASCII, no
  spaces, 8-300 chars), one per provider, and goes only to that provider's API
  origin, in a header (`Authorization: Bearer`, `x-api-key`,
  `x-goog-api-key`), never in a URL. It is never in the workspace, a preset, a
  share link or the cloud save, and psy-sync never sees it. The CSP's
  `connect-src` is what keeps it from going anywhere else.
- Anthropic needs `anthropic-dangerous-direct-browser-access: true` to answer
  a browser: "dangerous" because a key in a page is the listener's to lose;
  here it is their own key in their own browser, which is the case it exists for.
- **Model**: the models the key lists, newest first (OpenAI: chat models only,
  by `created`; Anthropic: as listed; Gemini: those with `generateContent`,
  no TTS/image/embedding variants). *Automatic* (`autoModel`) takes the newest
  fast one: `mini`, `haiku` or `flash`, a stable one before a preview. Each
  provider remembers its own model (`models`); LM Studio keeps `model`.
- OpenAI reasoning models (`o*`, `gpt-5*`) get `reasoning_effort: "low"` and
  no temperature; none of the providers gets a temperature (their defaults
  vary the answers enough).
- The chart lists the three API origins in `ai.connectSrc`.

**Chrome's model**: offered where `LanguageModel.availability()` says it can
run (the hardware bar is Chrome's: a desktop with enough GPU memory or RAM and
free disk; see Chrome's Prompt API docs). Whether the web version of the API
still needs an origin trial depends on the Chrome release; if it does,
register psy.agu.com.ar at https://developer.chrome.com/origintrials and put
the token in the chart's `ai.originTrials` (one `Origin-Trial` header each; they
expire). Without the API the page simply doesn't offer that engine.

Tests (`ai.test.js`, `planner.test.js`, the plan cases in `autopilot.test.js`,
the ✨ block in `app.test.js`) run against a fake `LanguageModel` and a fake
`fetch`; nothing in CI talks to a real model.

## Languages

`i18n/{es,en,pt}.js` hold every string (layers, variants, synths, knobs, scales,
note names: La/A/Lá) and `i18n.test.js` requires all three to have exactly the
same shape. The default is the saved language; otherwise the browser's;
otherwise Spanish. Changing the language rebuilds the app without stopping what
plays (not the autopilot, not the queue, not the open editor). The picker
(`ui/langSwitch.js`) is the same ES/EN/PT/FR pill as agu.com.ar's, with a select
on phones.

The **📖 Help** button in the top bar opens a page (`ui/help.js`, a
modal `<dialog>`, full screen on a phone, upright or on its side) built from each dictionary's `help`:
the hidden tricks first (double click, clicking a queued sound, Arm, dragging
across 🔀, Alt + arrows…), then a reference per area. Each section
(`{icon, title, items}`) folds on its own and they all start closed, so the
page opens as an index. The search box filters every section at once,
ignoring case and accents, and marks the hits; Esc empties it before it can
close the page. Ctrl, Shift, Alt, Enter, Esc, ⌘ and ← → render as keycaps
wherever they appear. The text is plain, so a new gesture or control needs a
line there too, in all three languages.

The **first visit** gets a welcome instead (`ui/intro.js`, the dictionary's
`intro`): what the sampler is, a big notice that it needs headphones (phone
and laptop speakers drop the kick and bass), four lines on what it's like, and
a link that opens the Help page. A phone on its side gets it full screen in two
columns, with the headphones notice in view. It shows once per browser: its own `localStorage` key
(`psy-sampler:intro`, not the workspace, which is written on the first load
anyway) is set the moment it opens, so a reload never brings it back. Without
storage it never shows, rather than on every visit. On a short screen it
scrolls with its buttons pinned to the bottom.

The page ends with a small **credits** footer: a link to the source in this
repo and "made with ❤️ on 🌍 with Claude by Fr0D3" (`credits` in each dictionary).

## Screen

Portrait: one column. Landscape from 1000 px: layers in two columns (three from
1800 px), each with its title above its tiles. A phone on its side (height ≤
500 px): two columns and no subtitle. There's never horizontal page scroll: the
32-step grids scroll inside their box.

**Flashes** follow the audio clock: on each audible step the
frame loop asks `eventsAt` (with the data the engine is playing, variations and
build-ups included) which playing sounds hit, and flashes their tiles, brighter
on an accent; the layer itself never flashes. FX tiles flash when they fire, the
BPM flashes on every beat (harder on the bar line), and ● Record blinks while
it records. A flash replays by alternating two identical animations (`hit-a` /
`hit-b`), so no reflow is forced; `prefers-reduced-motion` turns them all off.

## Visuals

🌀 in the top bar turns the screen into a show: raymarched 3D fractals,
mandalas, a fractal tunnel and organic textures (some of them living
simulations), following the music. It is
WebGL2 only (no library: the 3D is raymarched in fragment shaders), under
`src/visuals/`:

```
source ──events──> stage ──frame──> director ──scene, strobe──> renderer
(engine, window,   (clock,          (VJ: which scene,          (WebGL2: scene
 mic, idle)         envelopes)       when, palette)             -> post -> canvas)
```

- **Sources** (`sources.js`) hand over the same events wherever the music
  comes from. In this tab they come straight off the engine: `engine.listen()`
  reports every lane's hits per step, the bar lines, lane changes, FX, the
  build's sweep and the drop, with their audio time, and `perfTimeOf()` turns
  that into the `performance.now()` moment they leave the speakers. So the show
  hits on the kick itself, not on an FFT guess, and knows a build from a drop.
  `engine.levels()` adds an AnalyserNode off the output (before the Volume knob) for the levels.
- **Another window** (⧉, `visuals.html`): the sampler's `createFeed()`
  (`feed.js`, started in `main.js`) posts the engine's events over a
  BroadcastChannel, times as wall-clock ms (each window's `performance.now()`
  has its own zero). The window says hello every 1.5 s; the feed only posts
  while one did lately, and answers each hello with the lanes, the bar grid
  and a build in progress, so a window opened mid-song catches up. Drag it to
  the TV or projector and double-click it for fullscreen. It never claims the
  tab lock (`tabs.js`): it is not a sampler.
- **Microphone** (🎤, `listen.js`): band levels off an AnalyserNode, kicks and
  hats from rises well above the band's recent rises, the tempo from the gaps
  between kicks (folded into 110-180 BPM), bar lines every four beats on that
  grid, a breakdown after six beats without a kick and a drop when it comes
  back. For `visuals.html` opened alone on a phone or a TV's browser.
- **Idle**: with nothing playing (sampler stopped, no window, no mic) a clock
  at 140 BPM sends bar lines and no hits, marked `rest`: the show keeps
  drifting, but nothing pulses on the beat. The shaders' `uMusic` fades the
  beat-locked glows out with it.

The **stage** (`stage.js`) holds early events until their time and gives each
frame the beat and bar phase, an envelope per layer, the energy (from the
layers playing and the levels), the build's progress and the beats since the
last drop. The **director** (`director.js`) picks scenes by mood: calm without
a kick, peak for 16 bars after a drop, high otherwise. It changes on a bar
line: when the lanes changed and the scene has had 4 bars, or after 16 bars (8
at the peak). A drop cuts, with no crossfade, to a peak scene; anything else
crossfades over a beat. Silence is always the Mandelbulb: when the music stops
the director crossfades to it (unless 🔒) and changes nothing until the music
is back, which starts on it and counts its bars from there. So is a set's
ending: when the 🌅 outro's frenzy ends, the director crossfades to the bulb
(unless 🔒) and holds it through the fade and the vinyl brake, so the set stops
on it. A scene picked by hand in silence or in that ending stays. Every pick is a hash of the lanes and the bar, never
`Math.random`, so the same seed played the same way gives the same show. It
also drives the **strobe**: 8ths through the drop's bar, 16ths rising over the
build's second half, the kicks through the peak, and a set's frenzy (🌅, 16
bars or more) at full: 16ths, then 32nds over its second half, with the colours flipping on
every other 16th (at a strobe of 75 % or more) and a cut to a new scene and
palette on every beat (unless 🔒). The strobe starts at full
(`psy-sampler:visuals` in localStorage keeps the viewer's level), behind a
one-time photosensitivity warning; the slider or S takes it down to 0.

**Motion** (`motion.js`) is how the beat moves the picture. The envelopes are
for light only: added to a position (a zoom, a warp, a camera distance) one
snaps out on the hit and slides back over the next frames, a broken
boomerang. Instead each kick, and each bass note a little, throws the
picture forward: a velocity that eases in over 60 ms and that friction
brakes over ~380 ms, further the deeper the beat (an accent, a loud low end).
`uPush`, the distance it has travelled, only goes forward, and the scenes
move along it: the fractal tunnel flies on, the liquid's current rushes and settles,
the mandala grows, the bulb's orbit swings. `uSurge`, the speed, eased, is
for what may swell with it (a tunnel's field of view, the gyroid's throb, the
trails' zoom). `uHeart` is the one beat a shape may scale with: each kick
gives a lub 70 ms after it and a softer dub 0.4 of a beat later, each a pulse
(t²·e^-t) that leaves and returns to 0 with no speed, so nothing snaps; it is
summed from the hits' own times, so every frame rate sees the same beat. The
Mandelbulb beats with it, scaled whole (distances too, so the march holds),
and its rim and glow flare on it. Kicks near a drop also shake the camera, a
tremor of at most 0.5 % of the screen that dies out in ~170 ms and fades over
the bars after the drop (to ~12 % far from one). POST applies it and leaves the trails where
they were, so a shake smears the edges into the colour fringes.
`prefers-reduced-motion` turns the tremor off.

The **renderer** (`renderer.js`, shaders in `shaders.js`) draws each scene into
a target and the previous one into another while they crossfade. POST mixes
them with its own last frame (trails) and adds the strobe, and FINAL puts it
on the canvas.

What takes the synthetic edge off is all post-processing:

- **Bloom**: BLOOM keeps the scene's bright parts at a quarter of its size and
  BLUR runs a 9-tap Gaussian over them twice each way (the second time twice as
  wide); POST adds it back, less where the frame is already bright, so a hot
  centre glows instead of burning to white.
- **Haze**: three octaves of slow noise drift across the screen as smoke, thin
  at rest and thicker with the energy (`uHaze`), lit by the bloom: the light
  catches in it the way it does in a club's smoke.
- **Lens and grade**: a touch of barrel distortion, colour fringes growing
  towards the edges (more on the kick and the tremor), a soft S curve, blacks lifted a hair
  and a little less saturation, then the vignette.
- **FXAA and grain**: FINAL smooths the upscaled frame's edges (FXAA in its
  luma-edge form, on the render's own texels) and only then adds an animated
  grain at screen resolution, stronger in the mids, so the grain stays sharp
  and never feeds back into the trails. Scenes render below the canvas resolution: one `level` sets both that
share (30-100 %) and the raymarch steps, and it follows the frame time (down
above 22 ms, up after 1.5 s below 18 ms), so a phone or a TV gets a softer
picture instead of a slideshow. The canvas never goes past 1920×1080 pixels.

Scenes: **Mandelbulb** (a whole power from 6 to 10, each step tilting slowly, an orbit the beat swings along, a heartbeat on the kick),
**fractal tunnel** (a bore through an Apollonian gasket or a kaleidoscopic
fold, rings of light per beat; the fold's branches cross the bore here and
there, never nearer the camera's path than `CLEAR`) and **mandala** (a flower: rings of lotus,
daisy or cosmos petals opening forever out of a seed head of Fibonacci
spirals). The organic and 2D-fractal ones:

- **Liquid** (`flow`): fbm warped by fbm warped by fbm (domain warping), lit
  in relief: marble with veins, an oil slick's thin film or a nebula with
  stars. Each kick sends the current rushing on, and friction brakes it.
  It is a calm scene only: the director shows it in breakdowns.
- **Julia**: c walks the rim of the Mandelbrot set's main cardioid (or of the
  bulb left of it), so the set always sits on the edge between one shape and
  dust; each beat walks it on along that rim. Escape bands, a boundary glow from the
  distance estimate and orbit traps inside. No deep zoom: highp floats
  pixelate past ~1e-5.
- **Gyroid flesh** (`gyroid`): the gyroid minimal surface thickened into a
  wall and flown through, wrinkled by a finer gyroid, throbbing as the beat
  flies through it, veins of light with the lead.
- **Fractal reef** (`coral`): Knighty's pseudo-Kleinian fractal (box folds and
  sphere inversions) repeated along the flight; polyps glow with the hats.
  The flight (`flight.js`) turns on the beat and steers through the reef's
  gaps: each kick (each bar in a breakdown) puts a corner just ahead of the
  camera and tries up to 12 hashed ways out of it, 10-30° off the heading
  first and 30-70° after, taking the first with a unit of open water ahead
  (else the freest). It measures the reef with `reefAt()`, a JS copy of the
  shader's distance estimate (keep the two in step), and turns off the beat
  only to dodge, when the way ahead closes within 0.3. Nothing is bored in
  the distance: the shader cuts away only what still comes within a cone
  from the camera (0.1 wide) to a point 0.3 ahead, a last resort that
  `flight.test.js` checks never fires over 30 s of kicks. Picks are hashed
  from the turn's count, so the same song flies the same way.
  `prefers-reduced-motion` flies straight.
- **Cells** (`cells`): a tissue that grows by mitosis. Each square of a lattice
  holds a mother cell that, over a 16-beat generation, splits in two on one
  beat and each half again on a later one: the nucleus glows and parts while
  a furrow pinches in from the rim, so every beat some cells divide. The view
  zooms in ×2 per generation, which lands the four granddaughters on the next
  generation's mothers: it grows forever, with no seam. Voronoi membranes from
  the exact distance to each border, grains and an out-of-focus layer behind;
  a ripple per kick swells them. Dark field or stained. A calm scene only, like
  the liquid: the director shows it in breakdowns.
- **Romanesco** (`phyllo`): buds on two families of Fibonacci log spirals (a
  lattice in log r and angle, so one `floor()` finds a pixel's bud), growing
  out forever, each bud optionally a smaller head of buds.
- **Hyperbolic tiling** (`hyper`): a {p,q} tiling of the Poincaré disc, each
  point folded into one triangle by mirrors and circle inversions, drifting
  under a Möbius translation; a ring of tiles lights up per beat.
- **Turing patterns** (`turing`) and **Physarum** (`physarum`) are living
  simulations, below.

Each takes four numbers from the director (`uVar`) for its variant.

**Simulations** (`sims.js`): the two scenes that carry a state from frame to
frame step it in float textures before they draw, and read it as `uState`.
`turing` is Gray-Scott reaction-diffusion on a torus (256 rows, four regimes:
coral, mitosis, a maze, worms); the kick drops more B on a spot hashed per
beat. `physarum` is Jeff Jones' slime mould: 131k agents in a float texture
smell a trail ahead, ahead-left and ahead-right, turn and move, then land on
the trail as points (additive blending) that a 3×3 blur spreads and fades;
four species and three starts. Steps follow show time (`RATES`, carrying the
fraction, capped per frame), so the pace doesn't depend on the frame rate;
the picture itself does, a little, so a seed gives the same scene choices
everywhere but not the same pixels. A scene that comes in starts from a fresh
state and grows on screen. They need `EXT_color_buffer_float`: without it
`renderer.supports()` says no and the show leaves them out.

Keys: ← → / space change scene, 1-9 and 0 pick one, L holds it, P palette, F flash,
S strobe (100/50/0 %), M microphone, H hides the HUD (it stays hidden, mouse or tap aside,
until H again), Enter fullscreen, Esc
closes. Touch: swipe sideways to change scene, tap to flash, double tap for
fullscreen. A Screen Wake Lock keeps the display on while it plays.

Nothing new for nginx beyond its page: `visuals.html` gets the same CSP and
headers as `index.html` (one regex location). The microphone needs no CSP
entry and there is no `Permissions-Policy` header to allow it in.

## Layers

| Layer | Variant | What it is |
|---|---|---|
| Kick (exclusive) | Short punchy | sine 170→50 Hz in 70 ms, decay 200 ms + HP 3 kHz noise click |
| | Long body | 120→42 Hz in 160 ms, decay 340 ms, no click |
| | Hi-tech tok | 230→58 Hz in 35 ms, decay 120 ms |
| | Fat full-on | 150→46 Hz in 100 ms, decay 260 ms, click at 60 % |
| | Techno 909 | 200→52 Hz in 50 ms, decay 320 ms, click at 80 % |
| | Rumble | 110→38 Hz in 200 ms, decay 600 ms (the tail runs into the next beat) |
| | Progressive | 140→48 Hz in 90 ms, decay 240 ms, click at 40 % |
| | Dry psytech | 190→55 Hz in 45 ms, decay 160 ms |
| | Dark tok | 250→62 Hz in 25 ms, decay 90 ms |
| | House 909 | 160→47 Hz in 60 ms, decay 300 ms, click at 70 % |
| | Tech house | 175→50 Hz in 50 ms, decay 220 ms, click at 50 % |
| Bass (exclusive, A1 = 55 Hz) | Offbeat | step % 4 == 2 |
| | Rolling | step % 4 != 0 (3 notes between kicks) |
| | Rolling octave | the same, with the step % 4 == 2 note an octave up |
| | Gallop | steps % 4 ∈ {2, 3}: K-BB |
| | FM rolling | rolling on the FM bass, accent on the step after the kick |
| | Long offbeat | sub, eighths on the offbeat and a G at the end |
| | Techno reese | reese on steps 2 and 7 of every half bar |
| | Jumping rolling | FM, A1-A2-E2 between kicks |
| | Phrygian rolling | rolling with B♭ on the last 3 steps of every bar |
| | Organ bass | organ bass, one note per offbeat, the octave answering a 16th later once a bar (on A, then on C), G, then E at the end |
| | Tech house | saw pluck, short notes around the offbeat (accented), E and G at the end of the bars |
| | Deep house | sub, long notes off the beat (3 steps on 3, 2 on 10) with gaps, C then E and G at the end of the bars, ducking 0.35 under the kick |
| | Wavetable rolling | wavetable, rolling with the accent after the kick, E2 at the end of bar 1 and G2 at the end of bar 2 |
| Percussion (stack) | Open hi-hat | offbeat, HP 7 kHz, 140 ms |
| | Closed hi-hat | odd sixteenths, HP 9 kHz, 35 ms |
| | Shaker | every step, accent on the eighths |
| | Clap | beats 2 and 4, BP 1.8 kHz, double burst 12 ms apart |
| | Snare | beats 2 and 4 accented + a roll on steps 29-31 |
| | Ride | 808 metal (6 inharmonic squares, BP 9 kHz), accent on the offbeat |
| | Tribal toms | `tom` synth on the piano roll, with a fill at the end |
| | 16th hats | closed on every step, HP 10 kHz, accent on the offbeat |
| | Rim | `rim` voice (1.7 kHz triangle + noise tick), syncopated |
| | Shuffled hats | closed on every 16th but the beat, accent on the offbeat, swing 58 % |
| | Bongos | `tom` synth at "Brightness" 0.6 (~170 ms), A3 / C4 / E4 in a Latin figure |
| | Euclidean 5/16 | `rim` at 2.4 kHz / 30 ms on E(5,16) turned 2 steps (`..x..x..x..x..x.`), the first hit accented |
| | Euclidean 7/16 | `shaker` on E(7,16), turned 2 steps in the second bar; hits on the offbeat accented |
| | Keys | `keys` voice: a metal sheet's inharmonic clang + 3-5 random keys (sine pairs + tick) ~12 ms apart; accented on the offbeat of beats 2 and 4, plus steps 3 and 9 |
| Lead (stack) | Acid | 303: a 16-step line in A minor with rests and accents; base cutoff drifting 300 Hz ↔ 1.5 kHz every 16 s (audio clock, not the loop) |
| | Arpeggio | square, A-C-E-A in sixteenths |
| | 3/16 arpeggio | pluck, a 3-note cycle against the grid of 4 |
| | Melodic | saw with delayed vibrato, one note every 8 steps (A-C-G-E) |
| | Stabs | supersaw, syncopated A-C-E |
| | Zapper | zapper in eighths, A3 / E4 |
| | Bell | FM bell, dotted figure |
| | Phrygian acid | 303 with B♭ (Phrygian scale) |
| | Techno stab | analog, Am7 on steps 3, 11, 19 and 27 |
| | Bits | bit lead, a Phrygian 16th figure, with a resonant LP wobbling over 2 bars (insert) |
| | Chirp | chirp, pairs of 16ths on the offbeats, A4 / C5 / E5 |
| | Soaring | glide lead, a 2-bar line climbing to E5 and landing on D5 |
| | Grid | pluck, every accented note answered by its own unaccented echo 3 steps later (the dotted-8th delay, written in) |
| | Talking | talking lead, A3 pairs on the offbeats with B♭3 and C4 (Phrygian) |
| | Rubber | rubber, steps 3 and 6 of every half bar, A3 / C4 / G3 |
| | House piano | piano, Am7 then Dm7 on x..x..x...x.x... (steps 0, 3, 6, 10, 12 of each bar) |
| | Organ stab | organ, open Am7 (A3-E4-G4-C5) on steps 2, 6, 10 and 13 of each bar |
| | Squelch | squelch on E(11,16) turned to rest on beats 1 and 4, an 11-note A3 line jumping to A4, C4, E4 and G3; offbeats accented |
| | Insect | insect on E(9,16) turned 1 step, A3 with B♭3, F3 and E4 (Phrygian) |
| | Morph | morph, a 6-step phrase (A3 for 3, E4 for 2, C4) against the 16-step bar: the part is 3 loops long, LCM(6, 32) = 96 steps, so the phrase lands back on the 1 only when the part restarts |
| | Chaos | pluck, every 16th but the beat (A3 E4 C4 A4 E4 G4), through a lowpass (1.4 kHz, Q 6) that the chaos LFO swings ±1.2 octaves, one lobe every 4 bars |
| Pad (stack) | A minor | A3-C4-E4, retriggered every 16 steps with an overlapping release |
| | Am → B♭ | i → ♭II, the Phrygian move |
| | Drone | A2 + E3, resonant LP with a 0.12 Hz LFO, 2 bars |
| | Wind | BP noise tuned to 4× the note, slow LFO |
| | Sus4 → minor | A-D-E resolving to A minor |
| | Dark | A2 + B♭2 + E3 drone (Phrygian) |
| | Am → F → G | i-VI-VII, the progressive lift |
| | Supersaw | A minor with A4 on top, 2 bars |
| | Fifths | A2-E3-A3, no third |
| | Deep | Am9 → Dm9 without their roots (G-B-C-E → F-A-C-E) |
| | Grains | grains, A3-C4-E4 held 2 bars: a sung "a" stretched into a cloud |
| | Glass | saw pad, A3-E4-A4 held 2 bars through the frequency shifter at 165 Hz, half wet: inharmonic bells |
| Glitch (stack) | Stutter | 4 band-passed noise bursts squeezed into one step, on steps 7, 14 and 15 |
| | Bleeps | a square on a random semitone up to 2 octaves above 1.2 kHz, every hit different |
| | Zips | a sine diving 4 octaves onto 180 Hz in 30 ms, the 16th before every kick |
| | Bitcrush | a falling sine through a 3-bit quantizer (`WaveShaperNode`) |
| | FM metal | FM ping at ratio 2.76, index ringing down |
| | Ring mod | 900 Hz square × 1.37 kHz sine |
| | Crackle | 4 random dust clicks inside every step |
| | Bwip | a square rising 3 octaves in 80 ms, before each offbeat |
| | Tape stop | a saw slowing to 4 % of its pitch, the filter closing with it, at the end of the loop |
| | Lasers | a saw diving from 4 kHz to 60 Hz in 150 ms on every off-beat 8th, the last of the bar accented |
| | Comb | FM metal on steps 3, 10, 14 (accented) and 19, 27, 30 through the comb at 110 Hz, feedback 0.9, its delay bent by the chaos LFO every 2 bars |
| Classics (one at a time, by hand) | Sandstorm | supersaw, Darude's lead: the runs (5, 7, 7, 7 sixteenths, each ending long) on A-D-C-G, then A×5, A×7, D D twice. 4 bars |
| | Axel F | saw lead, Harold Faltermeyer's hook (and Crazy Frog's), both phrases. 4 bars |
| | Popcorn | pluck, Gershon Kingsley's staccato riff twice and its answer, twice, then all of it on the dominant. 16 bars |
| | Tetris | bit lead, Korobeiniki parts A and B, in eighths at speed ×½. 16 bars |
| | Mountain King | pluck, Grieg's theme in sixteenths, the top note sliding down E → D♯ → D. 2 bars |
| | Für Elise | FM bell, Beethoven's A, A' into the bridge, A' and the bridge again, in its own 3/8 at speed ×½: 32 bars of 3/8 |
| | Toccata | analog, Bach's mordent and run in three octaves, then the diminished chord rolled up over the pedal onto A major. 8 bars |
| | Funkytown | funky, Lipps Inc.'s riff on A, again, on E, and on A with the pickup back into it. 8 bars |
| | Misirlou | lead, up and down A Phrygian dominant (Dick Dale's; Pump It). 6 bars |
| FX | Riser | BP noise 300 Hz → "To" (9 kHz) over "Length" (2 bars) |
| | Riser + impact | the impact lands right at the end of the riser |
| | Downlifter | BP noise "From" (8 kHz) → 150 Hz + sine 400→40 Hz |
| | Noise sweep | narrow BP rising to "Peak" and back down |
| | Impact | sine "Tone" (90 Hz) → ×0.31 + LP noise, decay 1.5 s |
| | Crash | HP noise 6 kHz, 2 s |
| | Goa siren | saw 300 → 1200 Hz with vibrato |
| | Reverse cymbal | HP noise ("HP cutoff", 5 kHz) swelling over "Length" (2 bars) and cutting on the bar line |
| | Stutter roll | noise bursts accelerating from eighths to 64ths over "Length", the band rising to "To" |
| | Tape stop | saw + sub falling from "From" (600 Hz) to 3 % over "Decay" (0.8 s), LP closing |
| | Chaos riser | the Lorenz attractor at audio rate (x left, y right, 400 lobes a second), read ×0.5 → ×4 through a wide band rising 400 Hz → "To" (8 kHz) over "Length" (2 bars), swelling like the riser |

The classics ([`classics.js`](../images/psy-sampler/src/audio/classics.js)) are
moved to A like every other sound, so they sit on top of any mix, and run whole:
each part is as many loops long as its melody (`loops`, see *Parts longer than a
loop*). The ones written in eighths play at speed ×½. Their piano roll is
chromatic and spans the melody, from the A below it to the A above. The notes
come from published transcriptions (Ultimate Guitar tabs, with their rhythm
where the tab gives it) checked against the recordings' structure, not from
memory: Funkytown's rhythm is Slowhand's 128 BPM transcription, its synth
Syntorial's patch recipe. Like a kick, a click replaces the classic playing;
Ctrl+click (⌘) stacks another. The layer level is 0.4, above the lead's 0.3:
a classic plays alone in its layer and carries the tune.

FX length follows the BPM at the moment they fire. While the loop runs they come
in on the next beat; with the loop stopped, right away.

### Synths

Any melodic variant can play with any of these
([`voices.js`](../images/psy-sampler/src/audio/voices.js) `INSTRUMENTS`). All of
them take notes of any length, accent (+30 %) and "Brightness" (multiplies the
cutoff, capped at 18 kHz):

| Group | Synth | Patch |
|---|---|---|
| Basses | Saw pluck | saw + an LP that closes within the first step |
| | Sub | sine + a triangle an octave up |
| | FM bass | 2 operators at ratio 1, index 5 → 0.3 over 120 ms (Operator style) |
| | Reese | 2 saws ±12 cents + sub, LP 700 Hz |
| | Organ bass | sines on harmonics 1, 2 and 3 (0.7, 0.3, 0.12), peaking where the saw bass does and falling to 40 % across the note, LP 1.5 kHz (the M1 organ bass) |
| | Wavetable | phase-distortion tables (below), each note scanning from table 2 × "Brightness" (+1 on an accent) down to the round table 0 within 0.8 of a step, LP 3 kHz |
| Leads | Acid 303 | saw + LP Q 14 with an envelope on the drifting cutoff |
| | Supersaw | 5 saws at ±9/±18 cents (Wavetable style) |
| | Analog | 2 squares ±6 cents, enveloped LP (Analog style) |
| | Funky | 2 squares two octaves apart + a sub square an octave down at 5 %, LP 9 kHz, full sustain, 20 ms release (Funkytown's lead) |
| | Organ | drawbar sines on harmonics 1, 2, 4 and 6 + the 3rd dying in 80 ms as the key's percussion, LP 6 kHz (M1 style) |
| | Piano | 5 harmonics stretched 2 cents each, the k-th dying k times faster than the fundamental, ringing twice the note |
| | Pluck | saw + square, LP 6 kHz → 300 Hz (Drift style) |
| | Square | percussive square |
| | Saw lead | sustained saw with delayed vibrato |
| | FM bell | ratio 3.5, index falling over the note (Operator style) |
| | Zapper | every note falls 2 octaves in 40 ms |
| | Bit lead | square through a 3-bit quantizer: chiptune grit |
| | Chirp | FM at ratio 2: pitch and index drop in the first 25-60 ms, a squelchy "tchiu" |
| | Glide lead | 3 saws at ±12 cents scooping up 3 semitones in 70 ms, delayed vibrato |
| | Talking | saw through 2 band-passes (Q 5) gliding from the formants of "o" (450/800 Hz) to "a" (800/1200 Hz) in 80 ms |
| | Rubber | saw bending up an octave in 50 ms while an LP (Q 8) opens 400 Hz → 2.5 kHz: a "yoi" |
| | Squelch | 2-operator phase modulation at ratio 2: carrier and modulator fall from an octave up onto the note (τ 12 ms), the index from 7 × "Brightness" to 0.8 (τ 35 ms) |
| | Insect | the same at ratio 7:4, so the sidebands miss the harmonics: index 9 → 1.5 (τ 25 ms), pitch from 1.5× (τ 8 ms), gate 0.7 |
| | Morph | the wavetable the other way: from the round table to table 3 × "Brightness" over 0.9 of the note, LP 7 kHz |
| Pads | Saw pad / Drone / Wind | see the layers table |
| | Grains | asynchronous granular synthesis over a 2 s sung "a" (below) |
| Percussion | Tom | sine falling to 0.6× over 250 ms |

#### Phase modulation, phase distortion and grains

From a research report on psy sound design (two-operator PM, wavetables with
phase distortion, granular synthesis, Euclidean rhythms), built with native
Web Audio nodes:

- **PM** (Squelch, Insect). Web Audio modulates frequency, so an index I is a
  deviation of I × the modulator's Hz (a sine's PM is that FM, a quarter cycle
  apart), capped at 12 kHz so the carrier never folds over Nyquist. Each note
  starts its modulator on one of 8 phases (a `PeriodicWave` per phase, picked
  from the note's time), so a run of 16ths never locks its sidebands to the same
  transient.
- **Phase distortion** (Wavetable, Morph). Four tables of sin(θ + α·sin 2θ), α =
  0.3, 0.8, 1.4, 2.2: the wave skews and the overtones grow table to table. Their
  first 48 harmonics become `PeriodicWave`s, which the browser band-limits per
  octave (the mipmaps). A scan crossfades neighbouring tables, table i weighing
  1 − |p − i| as the position p moves.
- **Grains**. The source is rendered once per page (~13 ms, Chebyshev
  recurrence for the harmonics) at 48 kHz and copied into each context: 2 s of
  a sung "a" at A3, harmonics up to 5 kHz weighted by the vowel's formants
  (800 / 1150 / 2900 Hz), each swelling at its own slow rate, with a 5.2 Hz
  vibrato. Grains run on a
  32nd-note clock (halved to 64ths while the 32nd is over 65 ms), each 2.5 gaps
  long within 20-100 ms. Every grain has a Hann window (8 linear segments), so
  each one starts and ends at gain 0. The read position walks through the buffer with the note, with a
  Gaussian scatter of 50 ms, each grain detuned up to ±8 cents and panned up to
  ±0.7. The read rate is the pitch. The scatter is seeded from the note
  (mulberry32), so a replay sounds the same. The note's attack and release scale
  the grains' peaks.
- **Euclidean rhythms**. `euclid(k, n, rotate)` in `patterns.js` is Björklund's
  algorithm (Toussaint): E(5,13) = `x..x.x..x.x..`. It writes Euclidean 5/16 and
  7/16 and the onsets of Squelch and Insect.

### Mix

Measured in Chrome (`OfflineAudioContext`, 2 passes at 145 BPM, lane → master):
the 16 synths playing the same line sit between **-19 and -28 dBFS RMS**; Wind,
FM bell, Zapper and Pluck were raised 4-10 dB so switching synths doesn't sound
like it went silent. Measured the same way (lane only, no layer level), Bit lead
and Chirp read -9.6 and -7.0 dBFS RMS, inside the range of the other synths on
that line (-5.3 to -13.7). Glide lead, Talking and Rubber, on an A-C-E-A 16th
line where the other leads span -6.8 to -14.4, read -9.9, -11.9 and -12.3.
Each on its own part (lane only, 2 passes), Squelch, Insect and Morph read
-9.8, -12.6 and -9.2 against Acid, Zapper, Chirp, Talking and Square at -9.2 to
-16.5. Wavetable rolling reads -9.9 against the rolling basses' -7.8 to -12.4,
Grains -15.2 against the pads' -11.1 to -15.5, and Euclidean 5/16 and 7/16
-32.1 and -34.6 against Rim, Shaker and Closed hi-hat at -29.2 to -32.8.
With their inserts on (lane only, 2 passes), Chaos reads -10.7 against Acid,
3/16 arpeggio and Arpeggio at -10.6 to -14.4, Glass -12.2 against the pads'
-11.1 to -12.2, and Comb -27.1 against FM metal, Ring mod and Lasers at -24.3 to
-28. The chaos riser reads -26.6 against the riser's -26.7.

At their layer level (glitch 0.3, percussion 0.85), the glitch sounds sit at
-33.5 to -42.5 dBFS RMS (peaks -9.5 to -13.5) against the percussion's -27 to
-33: they are sparse by design. Stutter, Crackle, Bwip, Bleeps, Bitcrush and
Tape stop were raised 5-10 dB to get there, and the stutter roll FX 8 dB.

At the real output (`engine.render()` in Chrome, 145 BPM, delay and reverb on,
so every node down to the mastering's ceiling), against the chain before the
[mastering](#mastering) (one compressor, -10 dB 4:1, then a -1.5 dB limiter
and a 0.8 trim):

| | peak dBFS | LUFS (BS.1770) | before |
|---|---|---|---|
| kick alone (Punchy) | -1.9 | -16.3 | -19.3 |
| bass alone (Rolling) | -4.5 | -16.4 | -18.1 |
| lead alone (Acid) | -5.4 | -20.6 | -22.4 |
| pad alone (Supersaw) | -13.2 | -24.2 | -26.4 |
| hi-hat alone (16ths) | -1.8 | -21.9 | -24.0 |
| 6 loops (kick, bass, hat, clap, acid, chord) | -1.4 | -12.1 | -14.3 |
| 11 loops | -1.2 | -9.6 | -12.1 |
| **18 loops stacked** | -1.1 | -10.3 | -12.9 |

FX alone peak lower: Riser + impact -1.9, Impact -3.4, Crash -3.0. Nothing
can pass -1 dBFS: the ceiling holds every sample under it.

The drop sweep and the tone filters were not measured this way: only their
automation is tested (against the fake context). Each has a ~1.25 dB bump at
its cutoff, so a sweep crossing the kick's fundamental can lift it by about
that much for a beat, which the limiter takes.

These figures are the voices' own levels. The balance a sound starts at sits
on top of them, set by ear: see [Loudness](#loudness).

### Mastering

Everything (lanes, FX, auditions and the effect returns) goes through
`audio/master.js` after the drop sweep, live and in WAV exports alike:

```mermaid
flowchart LR
  IN[sweep] --> SUB[subsonic HP 16 Hz] --> MS[mono < 120 Hz] --> X{crossovers 150 Hz / 5 kHz}
  X --> LO[low comp] & MI[mid comp] & HI[high comp] --> DR[drive +4.5 dB] --> LIM[limiter -2 dB] --> CE[ceiling -1 dBFS] --> OUT[brake → out]
```

- **Cleanup.** A 24 dB/octave highpass at 16 Hz takes out DC (a stack of
  distorted sounds sat at -32 dBFS of it, headroom the limiter was spending)
  and the rumble under the kick: -0.2 dB at 40 Hz. Then mid/side: the side
  loses everything under 120 Hz (Linkwitz-Riley highpass) and the mid goes
  through the matching allpass, so above 120 Hz the stereo image is untouched
  (a left-only 1 kHz sine leaves the right channel at -114 dB) and below it
  a panned sound or a reverb tail plays in the middle.
- **Three bands**, split by Linkwitz-Riley crossovers (two Butterworth biquads
  a side, with the lows run through the upper crossover's allpass), which sum
  back flat: measured with every compressor idle, +4.50 dB ±0.01 from 100 Hz
  to 16 kHz. Each band has the same compressor (-24 dB, 2:1, knee 12), its own
  threshold set by the gain around it (`trim`: lows -5, mids -2, highs -9 dB)
  and its own timing (lows 10 ms attack, so the kick's click passes). It only
  leans on stacks: a sound alone moves by under 1 dB against the others (the
  [Loudness](#loudness) balance holds), and a kick no longer pumps the hats as
  the single broadband compressor did, so a dense mix reads ~2 dB brighter
  than before.
- **Limiter and ceiling.** `drive` (+4.5 dB) is the whole chain's gain below
  the thresholds; a fast limiter (-2 dB, 20:1, 1 ms / 60 ms) holds the peaks
  and a waveshaper after it rounds off whatever overshoots (identity up to
  -1.8 dB, a tanh bend to -1 dBFS, and nothing past it). Not oversampled: the
  4x downsampling filter rang up to 0.5 dB over the curve.
- **Makeup gain.** Web Audio compressors add a fixed makeup gain from their
  threshold, knee and ratio; the gain after each one takes it back
  (`BAND_MAKEUP_DB` 5.31, measured in Chrome; the limiter's comes from the
  spec's formula), so moving a threshold doesn't move the level.
- **Settling.** A new compressor starts as if out of a full-scale signal and
  needs ~150 ms to settle (an impulse at 50 ms came out 2-4 dB low). Live it
  passes unnoticed; an FX render plays 0.2 s late and drops the wait
  (`RENDER_SETTLE`), a loop render keeps its second pass anyway.

### Loudness

Every sound's starting volume is set **by ear**, not by its peak or its RMS
(`audio/loudness.js`): the leads and pads used to bury the kick, some of them
reading twice as loud, and a synth swap could jump 10 dB.

**How it is measured.** Every factory sound was rendered in Chrome
(`OfflineAudioContext`, 48 kHz, 145 BPM, voice → insert → lane gain at its layer
level, 3 passes of its part with the first one dropped so tails wrap) and run
through a loudness model built from these standards and studies:

1. **Equal loudness.** The ear does not hear every frequency alike: Fletcher
   and Munson's curves (1933), re-measured by Robinson and Dadson (1956) and
   standardised as **ISO 226:2003** (Suzuki and Takeshima, 2004), show it is
   most sensitive around 3-4 kHz and far deafer in the lows, and that the
   difference shrinks as the level rises. Each third-octave band (20 Hz to
   12.5 kHz, the ISO 226 frequencies; above 14 kHz rolled off 18 dB/octave) of
   each 171 ms window (Hann, hop 85 ms) gets its own loudness level in phon
   from ISO 226's formula **at that band's own SPL** (0 dBFS taken as 95 dB
   SPL: loud listening), so a quiet bass is weighed as the deaf lows it is and
   a loud one gains on the mids, as it does in the ear.
2. **Summing the bands.** Phons become sones (Stevens' scale, 1936: twice as
   loud every 10 phon above 40) and the bands are summed by **Stevens' Mark VI**
   (1961; ISO 532:1975 method A): the loudest band plus 0.3 of the rest, the
   third-octave masking factor. A broad sound (a supersaw) therefore reads
   louder than a pure tone of the same power, as it sounds.
3. **Over time.** A loop counts by its **N5**, the loudness it exceeds 5 % of
   the time, the percentile ISO 532-1:2017 (Zwicker's method; Zwicker and
   Fastl, *Psychoacoustics*) uses for sounds that change: a kick's pulses weigh
   by how they hit, a pad's drone by how it holds, and both compare. One-shot
   FX use the gated mean instead (BS.1770-style gating, -10 relative), since
   most of their render is silence.

ITU-R BS.1770 (LUFS, K-weighting) was measured alongside and disagreed where it
matters: its K-weighting is a fixed high shelf, blind to the 3 kHz peak and
to level, so it read a driven sub bass 1.4 LU *quieter* while the ear model,
and the ear, heard it 14 phon louder. Skovenborg and Nielsen (AES 117th
Convention, 2004) found simple models like these track listeners about as well
as heavier ones (Moore, Glasberg and Baer, 1997; ISO 532-2) on music; the
numbers here are for balancing sounds against each other, not absolute.
Calibration: a 1 kHz sine at -15 dBFS RMS reads 80 phon, a 50 Hz one at the
same level 44, as ISO 226 says.

**What it sets.** Two tables of dB, in `loudness.js`, applied to the lane
gain between the layer's level and the sound's own volume (which the autopilot
rides, so it could not hold them), in lanes, FX shots, auditions and WAV
exports alike:

- `SYNTH_DB` matches the instruments of a group to each other, fitted on every
  part of that group played by every synth of it: a swap (the seed's dress, the
  ✨ AI's, the editor's select) now moves the level by under 1 phon, where the
  basses spanned 19 phon (Organ bass to Reese) and the leads 9 (Piano to
  Squelch). The lows grow ~1.3 phon per dB, so the bass group took two passes.
- `DB` sets each factory sound against the kicks, the reference, which keep
  0 dB: the bass 1 phon under them, classics 2, leads 3, pads 6. Percussion and
  glitches are only pulled down where they pass 4 and 5 under (snare, clap,
  keys, zips, metal, ring: a short hit already reads quieter here than it
  sounds, so nothing quiet was raised), and FX only where a one-shot passes
  80 phon (tape stop). No boost takes a sound past -1 dBFS (it held the
  organ-bass House and the sub basses a few phon short).
- Over both, by ear: the percussion layer level went from 0.6 to 0.85
  (+3 dB) and the glitch one from 0.45 to 0.3 (-3.5 dB), since the measured
  balance still left the percussion buried and the glitches on top of it. The
  table below predates that move: add about 3 phon to perc and take 3.5 off
  glitch.

A user's sample replaces the voice that was measured, so it skips both.

N5 in phon, factory sounds at their layer level, before and after:

| layer | before: median (range) | after |
|---|---|---|
| kick | 86.5 (82.8-88.6) | unchanged: the reference |
| bass | 84.0 (70.7-86.5) | 85.6 (80.7-85.7) |
| lead | 88.2 (81.3-97.3) | 83.6 (83.5-83.7) |
| pad | 86.7 (85.2-96.7) | 80.6 (80.5-80.8) |
| classic | 90.3 (87.0-100.5) | 84.6 (84.5-84.7) |
| perc | 75.6 (64.8-85.6) | 75.8 (64.5-82.7) |
| glitch | 81.1 (66.1-85.5) | 81.1 (66.8-81.7) |
| fx (gated mean) | 76.5 (71.0-86.6) | 76.6 (71.1-79.9) |

The loudest before: Am7 stabs on the analog (`lead.techno`) 97.3, the
supersaw pad 96.7, the Toccata 100.5 (peaking +7 dBFS into the master) and
Squelch 93.2, against kicks at 86.5. 10 phon is twice as loud.

**Distortion.** `driveGains` matched a driven sound's peak to its clean one,
but the harmonics it adds fall in the ear's most sensitive band, so the ear
heard it louder anyway: on ten factory sounds, soft and hard clipping added up
to +6 phon at 100 %, wavefold +9, and a sub bass (`bass.prog`) +14 at soft
100 % and +20 folded, while BS.1770 read it 1.4 LU quieter. `DRIVE_TRIM`
(dB under the clean sound: `at + per × amount`, at least 1) was fitted so the
median of those ten plays a little under its clean self, as a saturated sound
should:

| N5 change vs clean, median of 10 sounds | 20 % | 40 % | 60 % | 75 % | 100 % |
|---|---|---|---|---|---|
| soft | -1.4 | -1.9 | -2.1 | -2.1 | -3.7 |
| hard | -1.1 | -1.9 | -1.8 | -2.4 | -3.7 |
| fold | -1.6 | -1.4 | -2.1 | -1.8 | -3.6 |
| crush | -1.6 | -2.2 | -2.1 | -2.5 | -1.8 |

The spread around that median is the source's, not the curve's: an
already-bright saw loses up to 9 phon (it gains few new harmonics), a hi-hat or
a sine sub still gains 4-10 at the top amounts. That is why the ✨ AI keeps to
low amounts and never folds or crushes the low end (see
[Dress and parts](#dress-and-parts)).

**A new sound** needs a measurement before it gets a row: render it and its
layer's neighbours the same way, and set its `DB` so its N5 lands on its
layer's target. No CI does this; the harness lived in a scratch directory
(`playwright-core` driving Chrome, the model above in the page).

**Sources.** H. Fletcher and W. A. Munson, "Loudness, its definition,
measurement and calculation", *JASA* 5 (1933) 82-108. D. W. Robinson and R. S.
Dadson, "A re-determination of the equal-loudness relations for pure tones",
*Br. J. Appl. Phys.* 7 (1956) 166-181. ISO 226:2003, *Normal equal-loudness-level
contours*; Y. Suzuki and H. Takeshima, "Equal-loudness-level contours for pure
tones", *JASA* 116 (2004) 918-933. S. S. Stevens, "A scale for the measurement
of a psychological magnitude: loudness", *Psychological Review* 43 (1936)
405-416. S. S. Stevens, "Procedure for calculating loudness: Mark VI", *JASA*
33 (1961) 1577-1585; ISO 532:1975 method A. ISO 532-1:2017 (Zwicker's method);
E. Zwicker and H. Fastl, *Psychoacoustics: Facts and Models*. B. C. J. Moore,
B. R. Glasberg and T. Baer, "A model for the prediction of thresholds,
loudness, and partial loudness", *J. Audio Eng. Soc.* 45 (1997) 224-240;
ISO 532-2:2017. ITU-R BS.1770, *Algorithms to measure audio programme loudness
and true-peak audio level*. E. Skovenborg and S. H. Nielsen, "Evaluation of
different loudness models with music and speech material", AES 117th
Convention (2004).

## Deploy

Same pipeline as `agu-spa`: a push to `main` touching `images/psy-sampler/` →
`psy-sampler-image.yml` publishes `ghcr.io/frodoagu/psy-sampler:latest` (+
`sha-<commit>`) → Image Updater pins `latest@sha256:…` into
`charts/psy-sampler/values.yaml` → Argo CD syncs.

### Search engines

The page has one address per language: `/es/`, `/en/`, `/pt/` and `/fr/`, plus
`/`, the `x-default`, which keeps picking the language in the browser (stored
choice, then `navigator.languages`). On a language's page its language wins
over the stored one, and switching language moves the address
(`history.replaceState`, keeping the `#` of a share link), so a reload or a
link lands in the same language.

- **Heads.** `src/seo.js` writes each page's title, description, canonical,
  `hreflang` alternates, Open Graph tags and a `WebApplication` JSON-LD
  (`alternateName: "Psy Layers DAW"`, the old name) between the `<!--seo-->`
  markers of `index.html`. The `seo-pages` plugin in `vite.config.js` fills `/`
  (described in English, the language Googlebot renders in) in dev and build,
  and emits `<lang>/index.html` and `sitemap.xml` at build. The text is each
  dictionary's `seo` (title, description, keywords).
- **Visible text.** Google weighs what's on the page over any meta tag, so the
  foot of the page has a "what it is" block and a short FAQ (`ui/about.js`,
  each dictionary's `about`). Keywords live there in plain sentences: the
  styles it really has, "online DAW", "make psytrance/techno online". Don't add
  a style or a feature the sampler doesn't have, and don't chase "live
  looping": it means mic record + overdub, which this isn't, and a visit that
  bounces ranks the page down.
- **nginx** has no SPA fallback: share links live in the `#`, so any other path
  is a real 404 serving `404.html`. `/en` redirects to `/en/`
  (`absolute_redirect off`, so the Location stays relative behind Traefik).
  Every `.html` gets the CSP and the other page headers. A new dictionary
  needs its code in that redirect's regex.
- **Markdown for agents.** The plugin also emits a Markdown twin of each page
  (`index.md`, `<lang>/index.md`: `markdown()` in `src/seo.js`, the lede plus
  the `about` block and FAQ). A request whose `Accept` names `text/markdown`
  gets it as `text/markdown; charset=utf-8`, with `Vary: Accept`: nginx's
  `index index$page_ext index.html`, where a `map` on `$http_accept` sets the
  extension. Cloudflare's own Markdown for Agents needs a Pro plan; this is the
  origin doing it, as on agu.com.ar (docs/agu-spa.md).
- `public/` ships `robots.txt`, which also declares the
  [Content Signals](https://contentsignals.org) policy (`search=yes,
  ai-input=yes, ai-train=no`); `visuals.html` and `404.html` are `noindex`.
  The `agu.com.ar` Domain property in Search Console covers this host; submit
  `https://psy.agu.com.ar/sitemap.xml` there. Previews sit behind google-auth,
  so a crawler only ever sees the sign-in redirect.

### New-version notice

A page left open learns about a deploy by itself. Each `vite build` gets an id
(its timestamp; `dev` under `npm run dev`), baked into the bundle as
`import.meta.env.BUILD_ID` and written to `dist/version.json` by a small plugin
in `vite.config.js`. `src/update.js` fetches `/version.json` (`cache:
"no-store"`, and nginx serves it with `no-store` too, so Cloudflare never holds
it) every minute and whenever the tab becomes visible; when the id differs it
shows `ui/updateNotice.js`: a card in the corner, a `<dialog open>` rather than
`showModal()`, so the loop keeps playing and the page stays usable. **Reload**
flushes the cloud save and reloads (what is playing stops, everything saved
stays); **Later** hides it until the next new build. Docker's layer cache
reuses the build, and so the id, when the sources haven't changed.

### First deploy: the GHCR package must be public

`imagePullSecrets: []`: the image only holds what anyone downloads from
`psy.agu.com.ar`, so there's nothing to protect. GHCR creates the package
**private** on the first push; until it's changed the pod sits in
`ImagePullBackOff`:

1. Merge; wait for the `psy-sampler-image.yml` run.
2. GitHub → Packages → `psy-sampler` → Package settings → Change visibility →
   **Public**.
3. The kubelet retries on its own (backoff ≤ 5 min), or
   `kubectl -n psy-sampler rollout restart deploy/psy-sampler`.

To keep it private: seal a `ghcr-creds` docker-registry Secret into the
`psy-sampler` namespace (see [secrets.md](secrets.md)) and list it in
`imagePullSecrets`.

### DNS

- `psy.agu.com.ar` is in `cloudflare-ddns` (A record, proxied).
- It's in Pi-hole's `localRecords`, so from the LAN it resolves to the Pi and
  cloud saves and sample uploads skip the Cloudflare hairpin. Those records render
  into the Pi-hole Deployment's env (`strategy: Recreate`): adding or removing a
  host restarts Pi-hole and cuts LAN DNS + DHCP for the rollout.
- Blackbox probe (`blackboxTargets.public`) for uptime + TLS expiry.
- A card in the public grid of `agu.com.ar` (an entry with `href` in `apps` of
  [`registry.jsx`](../images/home-site/src/apps/registry.jsx)).

### PR previews

Every PR that touches `images/psy-sampler/`, `images/psy-sync/` or
`charts/psy-sampler/` gets its own copy at `https://pr-<n>-psy.agu.com.ar`,
behind the same Google sign-in as the other private apps, and loses it when it
is closed or merged.

1. [`psy-sampler-preview.yml`](../.github/workflows/psy-sampler-preview.yml)
   builds the PR's head commit into `ghcr.io/frodoagu/psy-sampler:pr-<n>-<sha8>`
   (never `latest`), then labels the PR `psy-preview` and comments the URL.
   The workflow's `paths` filter matches the PR's whole diff, so any other
   PR never runs it, and once in, every push rebuilds. Don't add the label by
   hand to any other PR: nothing would build its image.
2. The `psy-sampler-previews` ApplicationSet
   ([`charts/psy-sampler-previews`](../charts/psy-sampler-previews)) polls
   GitHub every 3 min with the pull-request generator, filtered on that label,
   and renders one Application `psy-sampler-pr-<n>`: `charts/psy-sampler` from
   the PR's branch, its `values.yaml` plus `previewValues` (google-auth on,
   cloud save off) and the image tag above. Closing the PR deletes the app and,
   through its finalizer, everything it deployed.

**Forks never get one.** Anyone outside the repo has to fork to open a PR, and
that is the line: the workflow skips any PR whose head repo isn't
`frodoagu/home` (a fork's token couldn't push to GHCR anyway). The generator
can't tell forks apart (it filters on labels, branch and title only), so the
label is the gate, and the Application tracks the PR's **branch name**, not its
head sha. Argo CD resolves that name in this repo, so a fork's code is never
rendered even if its PR got labelled. A sha would let it through, since GitHub
serves fork commits through `refs/pull/*`.

What a preview can do is boxed in on the cluster side too:

- The `psy-sampler-previews` AppProject allows this repo only, the
  `psy-sampler-previews` namespace only, no cluster-scoped resources, and only
  the kinds the chart renders with cloud save off (Deployment, Service,
  ConfigMap, IngressRoute, Middleware). A branch that adds another kind gets
  its preview's sync refused until the kind is listed there.
- The namespace enforces Pod Security `baseline` (no privileged, hostNetwork
  or hostPath pods). It belongs to the previews app, so all previews share it
  and the last PR closing leaves it empty, not orphaned.

Hosts, DNS and TLS. `pr-<n>-psy` is a single label under `agu.com.ar`, so one
proxied `*.agu.com.ar` record in `cloudflare-ddns` and Cloudflare's Universal
SSL cover every preview. At the origin, all previews share one Let's Encrypt
`*.agu.com.ar` certificate (`ingress.tlsDomains`), so a new preview doesn't
wait for a DNS-01 issuance. The Middlewares are named after the release
(`psy-sampler-pr-<n>-google-auth`), so previews don't clash in their shared
namespace. Pi-hole has no local record for them, so from the LAN they go
through Cloudflare.

Cloud save is off in previews: Google's Authorized JavaScript origins take no
wildcard, so its sign-in can't load on a preview host. With no `/api/` route,
`/api/health` is nginx's 404 page, the reply isn't JSON, and the page hides the
cloud UI as when psy-sync is down.

Timing: the label only goes on after the first image is pushed, so a new
preview never waits on a missing image. On later pushes the ApplicationSet may
see the new sha before CI has pushed it. The new pod then sits in
`ImagePullBackOff` for a few minutes while the old one keeps serving.

Optional: GitHub allows the generator 60 anonymous API calls/h per IP, and it
makes one per poll. For more headroom, put a token in a Secret in `argocd`
labelled `argocd.argoproj.io/secret-type: scm-creds` and name it in
`github.tokenSecret`. Old `pr-*` tags pile up in the GHCR package; delete them
by hand when they bother you.

## Development and tests

```bash
cd images/psy-sampler
npm install
npm run dev      # http://localhost:5173
npm run lint
npm test         # Vitest
npm run build
```

- Pure logic in `.js` with its `*.test.js` next to it: `insert` (curves, drive
  gains, LFO, DJ cutoffs), `samples` (the store: upload checks, decode once,
  error codes), `timing`, `patterns`,
  `music`, `selection`, `editing` (click cycles, dragging, improvisation, amount,
  variations and new melodies with a seeded PRNG), `workspace` (normalize,
  presets, snapshot files), `autopilot` (sections, forms, never without lead/pad, changes every
  N bars, section queue, styles, per-seed determinism), `dress` (per-seed
  sounds), `snapshots` (capture, parts, the snapshot autopilot's order and
  timing), `tempo` (BPM ramp), `share`, `wav`,
  `take` (silence gate, cap, tail trim), `recorder`, `i18n`, `planner` (the
  ✨ AI's prompt, schema and `normalizePlan`), `ai` (Chrome's model, LM
  Studio and the three linked accounts against fakes, the settings), and the
  visuals' `stage`, `director`, `motion` (only forward, eased, braking,
  the tremor), `listen`, `feed` and `show` (keys, settings,
  adaptive quality). The shaders have no unit tests: render them in a browser.
- `voices.test.js` / `engine.test.js` run against a fake `AudioContext`
  ([`src/test/fakeAudio.js`](../images/psy-sampler/src/test/fakeAudio.js)) that
  records nodes and automation. It includes an anti-click invariant: every
  audible source must start and end at gain 0 and not stop before its envelope
  reaches 0. It runs for every variant, every synth with notes from 1 to 32
  steps, and every drum (glitch included) and FX voice with its knobs at minimum
  and maximum, plus the sample voice (start, length, pitch, note length,
  reverse). The fake also has `WaveShaperNode`, `detune` on filters and buffers
  with a `duration`. `engine.test.js` covers the per-lane insert (glide vs
  crossfade, LFO following the BPM), sample fallback, FX samples and the DJ
  filter.
- `ui/samples.test.js` (jsdom, a fake psy-sync) covers the samples panel signed
  out and in, upload, "+ Sound in…", switching an editor's source and deleting a
  sample; `app.test.js` the insert controls, the log cutoff slider and the DJ
  knob.
- `app.test.js` (jsdom) covers combining and stacking layers, the bar queue,
  double click, Stop, background kick, FX, the editors (click, playhead, knobs,
  Reset, Improvise with its amount and the tile's 🔀, queued New part, ×2,
  build-up, persistence, broken storage), duplicate / rename / delete,
  reordering, autopilot (same seed = same track and same sounds, never more than
  one bar without lead/pad, styles, queued sections and Next, the changes
  slider), snapshots (capture, bar queue, draft / save / discard, try, autopilot
  section, export / import, a snapshot's link, the snapshot autopilot), bar-by-bar BPM change,
  languages, export / import, WAV, recording (through a fake worklet), Reset
  everything and shared links, and the ✨ AI with fake models (engines offered,
  the endpoint, linking and unlinking an account, a plan taken, a late answer dropped, a queued section, a failing
  model, and a shared AI track replayed note for note in a browser with none).
- The devDependencies (Vite 8, Vitest 5, jsdom 29) are newer than `home-site`'s:
  those drag critical advisories into the test toolchain.

## Gotchas

- **Nothing is scheduled in the past.** A note whose `start` has already passed
  when the audio thread sees it starts mid-envelope (gain ≠ 0): a click. That's
  why `SAFETY` applies to backfill and catch-up.
- **Background tab.** Chrome throttles timers to ≥ 1 s per tick; the scheduler
  skips the missed steps keeping the grid's phase (it doesn't fire the backlog at
  once), but the loop stutters. It's a limitation of `setInterval` on the main
  thread; moving it to a Worker would fix it.
- **`AudioContext` only on the first click** (autoplay policy). `ensureContext()`
  is called synchronously inside the handler and calls `resume()` if it's
  `suspended`.
- **Automatic makeup gain.** A `DynamicsCompressor` raises its output by a
  fixed gain from its threshold, knee and ratio, so the mastering takes it back
  after every compressor (`BAND_MAKEUP_DB`, measured in Chrome). Change a band
  compressor's threshold, knee or ratio and that figure must be measured again;
  a band's `trim` or the limiter's threshold are safe. Measure at the real output
  (see [Mastering](#mastering)) before touching any of it.
- **A new voice** needs: the function in `voices.js` (in `INSTRUMENTS` if it's
  melodic, with an entry in `SYNTHS` in `params.js`; if it's a drum, its spec in
  `PARAMS`, and in `GLITCH` if it's one), and to pass the anti-click invariant.
  The tests fail if a synth in the list has no voice or the other way round.
  Measure its level in Chrome against its neighbours (see *Mix*): the fake
  context only checks envelopes.
- **A new layer** shifts every seed unless every style that should not use it
  leaves it out of its pools (`leftOut` in `autopilot.js` skips it without
  touching the PRNG). Stored workspaces get it appended at the end of the
  layer order (`normalize()`), after the snapshots.
- **Decoding detaches its input.** `decodeAudioData` takes the `ArrayBuffer`
  over, so an upload decodes a copy and sends the original.
- **A sample event without its buffer must still sound**: the engine resolves
  `voice: "sample"` through `sampleBuffer(id)` on every note and falls back to
  `ev.fallback`. Never schedule a sample source without its fades: a slice
  starting mid-waveform clicks like any other note.
- **Content-Security-Policy.** nginx sends one with the page
  (`charts/psy-sampler/templates/configmap.yaml`): the page's own files plus
  Google Sign-In (`accounts.google.com/gsi/…`: script, stylesheet, button
  iframe). A new third-party origin (a font, an analytics script, a CDN) is
  blocked until it's added there. Inline styles stay allowed because the
  editors set `style` attributes. The headers sit in the pages' own location
  (`index`, `visuals` and `404.html`): nginx drops server-level `add_header`s in any location that sets its
  own. `media-src` allows `blob:` for the media keys' silent track (next).
- **Media keys need a media element.** Browsers route the keyboard's
  play/pause and stop keys (and the OS media overlay) to a page only while it
  holds a media session, and Web Audio alone never opens one. `mediaKeys.js`
  plays a silent looping `<audio>` (a WAV built in memory, a blob: URL) while
  the engine runs and pauses it on Stop, so the session stays with the tab and
  ▶ comes back to it. The track lasts 6 s: Chrome leaves media under 5 s out of
  the session. Before the first ▶ there is no session, so the keys do nothing
  until something has played once. Without the Media Session API the keys fall
  back to `keydown` (`MediaPlayPause`, `MediaStop`).
- **`--level` does not inherit.** It is registered with `@property`
  (`inherits: false`) so the playing tile's fill can glide with the
  autopilot. Anything that reads it on a child or a pseudo-element has to say
  `--level: inherit` itself: the silent tile's thin bar draws in its
  `::before`, and without that line it always showed the initial value
  (100 %) whatever the sound's volume. jsdom computes no styles, so only a
  real browser catches it.
- **jsdom's `Blob` has no `stream()`.** A test that packs or opens a link with
  sounds or a snapshot swaps in Node's (`node:buffer`) and real timers: zlib
  settles off the fake ones. And open a link by mounting with the fragment
  set, not with a `hashchange`: every earlier test's app is still listening,
  and the first one clears the fragment.
- **`listen [::]:80`** in the nginx config (like `agu-spa`) fails on a host
  without IPv6 (e.g. a test Docker); on the Pi it works.
