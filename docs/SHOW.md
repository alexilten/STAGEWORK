# Show mode

An audio-reactive preview of the design, ported from the OM Studio visualizer (`alexilten/OM`, `src/show/`). Press **Show** in the toolbar: the house goes dark, the LED surfaces play a look, and every lighting fixture in the design pulses, moves and takes its colour from the screens, all on one clock. Nothing here changes the project or reaches an export.

## Using it

- **Show presets**: twelve one-click shows, each a look, a soundscape, a tempo, a three-colour palette, a modulation matrix and a 44-bar cue arc.

  | Show | Look | Soundscape | BPM |
  |---|---|---|---|
  | Monolith | Monoliths in the fog | Leviathan | 60 |
  | Event Horizon | Event horizon | Time dilation | 72 |
  | Tesseract | Folded time lattice | Time dilation | 90 |
  | Machine Heart | Machine glitch | Machine heart | 120 |
  | Starman | Chrome stardust | Glam stomp | 132 |
  | Sand Sea | Sand sea | Sandstorm | 84 |
  | Logogram | Ink logogram | Deep signal | 60 |
  | Walk-in | Aurora | Wind and glass bells | 80 |
  | Keynote Glow | Nebula | Deep drone | 70 |
  | Club Pulse | Geometric tunnel | Four on the floor | 124 |
  | Cathedral | Cathedral light | Choir pad | 60 |
  | Calibration | 10° grid | Pink-noise sweep | 60 |

- **Screens**: *Generated look* plays one look across every upright LED wall as a single canvas; floor and ceiling LED play it by their own cabinet grid. *Screen media* keeps the image or video from **Add media** where its mapping puts it and pumps its level with the beat and the bass.
- **Audio**: a soundscape, or **Use your own track** (MP3, WAV, AAC, OGG). The track is decoded in the browser and its tempo and downbeat are detected; **½**, **×2** and **Tap** correct it.
- **Lighting**: *Follow screens* (each fixture takes the colour of the screen column in front of it), *Palette* (the preset palette, stepping each bar) or *Off*; sliders for intensity, beat pulse, haze, movement and the work light left in the house.
- **Transport** (bottom bar): play / pause (**Space**), back to the top, the cue in force, beat lamps, click a cue to jump to it, volume, **Exit show**.
- **Phone**: the ··· menu has a Show row with the preset picker and play.

## How it works

| Part | File | What it does |
|---|---|---|
| Clock and audio | `src/show/audio.ts` | One `AudioContext` is the master clock. Soundscapes are synthesised on the beat grid with a lookahead; a limiter sits on the master. An analyser gives bass (20–150 Hz), mid, high and RMS each frame. |
| Timing | `src/show/timing.ts` | Beat phase, tap tempo, onset-autocorrelation BPM detection, flash-safe subdivision. |
| Cues | `src/show/cues.ts` | The 44-bar arc; numbers fade, looks crossfade, the lighting mode switches halfway. |
| Modulation | `src/show/modulation.ts` | Routes from beat, bar, bands, screen brightness and warmth to screen brightness and speed, light intensity, strobe, sweep, haze and audience blinders. One matrix per preset. |
| Canvas | `src/show/shaders.ts`, `src/viewport/ShowRig.tsx` | The looks were written for a dome. Here they render into an offscreen half-float target as a frontal window of that sphere (70° tall, horizon a fifth of the way up, as wide as the walls' aspect), so the focal event lands on the centre screen. The LED face shader samples it by world X/Z. |
| Zones | `ShowRig.tsx` | About 10 times a second the canvas is averaged into 16 columns and read back; fixtures take the column at their X. |
| Rig | `src/show/rig.ts`, `ShowRig.tsx` | Every fixture on layer `40_LIGHTING::40_01_FIXTURES` gets a lens position and resting aim: overhead heads straight down, booms across the stage, anything in front of the stage refocused onto the presenter zone. Movers swing in mirrored fans. Each beam is an additive cone with its throw cut at the deck or floor, plus a lens glow and a floor pool. |

## Safety and honesty

- Flashes are capped at three a second (WCAG 2.3.1) with a sliding-window guard, saturated red is softened before it pulses, and **Reduced motion** (on when the OS asks for it) turns beat flashes off and slows the looks.
- Audio never starts without a click, and there is a limiter on the output.
- It is a preview: screens are display colour, beams are artistic and the field angles are typical mid-zoom values by fixture type, not photometrics.
