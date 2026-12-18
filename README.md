# Apex GP

A cosy, premium **Formula One-style 3D racing game for Android**. Choose from 10 original teams with 20 original drivers, race 40 real-world circuits from around the globe in changing weather on a full 20-car Grand Prix grid, and tune everything from audio and graphics to a full battle-royale-style touch control layout. There is no forced game over — cruise endlessly, chase medals in Time Attack, or line up on the grid for a three-lap Grand Prix.

Everything in the project is original and generated inside this repository: the F1 cars, drivers, teams, liveries, logo, icons, splash art, sound effects and music. Circuit shapes are built from open-source geographic data (see [Credits](#credits)).

## Download & install the APK

Every push to `main` builds a signed, installable APK automatically on GitHub Actions.

1. Open the repository on GitHub and go to **Actions → Build Android APK**.
2. Open the newest successful run (green tick).
3. Download the artifact named **`ApexGP-v2.1.<build number>`** (it arrives as a `.zip`).
4. Unzip it and install `ApexGP-v2.1.<build number>.apk` on your Android phone.
5. Allow "Install unknown apps" for your browser/file manager when Android asks. That's it.

No Android Studio, no coding and no manual logo uploads are needed.

### Will updates install over the old app?

Yes. Every CI build:

- keeps the same app id `com.dlox.driftcar` (so it upgrades the old Drift Car install in place — note the launcher label changes to **Apex GP**),
- is signed with the same release keystore (stored only in GitHub Actions secrets),
- gets a strictly higher `versionCode` (`run_number * 1000 + run_attempt`).

Installing a newer APK updates the app in place and keeps your saved car, circuit, settings, layouts and best laps. The one exception: if you ever installed a differently-signed build (for example a debug APK), uninstall that once, then install the CI artifact — after that every future update installs over the old one.

> Keep the release keystore (`~/.driftcar-signing/` locally, and the `ANDROID_*` secrets on GitHub) safe. Losing it means future builds can no longer update existing installs.

## How to play

**Touch (default 3-finger layout):**

- `◀ ▶` steer on the left (you can slide your thumb between the arrows) — or switch to the **F1 wheel** steering style in Settings → Controls and drag the detailed Formula 1 steering wheel left and right (it shows gear, speed and shift LEDs, and can be moved or resized in the layout editor)
- `GAS` and `BRAKE` on the right — brake also reverses once stopped
- `ERS` boost and `DRS` buttons can be shown and placed wherever you like in the layout editor
- During a race, three small buttons sit along the top-left: recover car, camera and the **settings button** (it pauses the race and opens restart, recover, control layout, settings and exit). The Home / Garage / Circuits / Settings navigation bar appears only in the menus. Mute is on the Home screen and in Settings → Audio (and the `M` key).

**Keyboard:** `W A S D` or arrow keys drive · `Space` ERS boost · `E` / `Shift` DRS (when automatic DRS is off) · `R` recover car · `C` camera · `P` / `Esc` pause · `M` mute · `Enter` start / resume.

**Modes**

- **Grand Prix** — a full 20-car grid (you plus 19 AI rivals across all 10 two-car teams). You start P20; clean driving, DRS and ERS boost move you up the order. A live standings tower shows gaps, and your team-mate's pace follows your own form — drive well and your partner car runs stronger too.
- **Weather & tyres** — choose Clear, Cloudy, Fog, Light rain, Heavy rain, Storm or Auto (venue-based, with wet-prone tracks like Spa, Silverstone and Suzuka more likely to rain) on the Home screen or in Settings → Gameplay. Pick Soft, Medium, Hard, Intermediate, Wet or Auto tyres: compounds differ in dry/wet grip, pace and wear, and rain brings less grip, longer braking, wet-track drag, AI slowdown, rain streaks, spray, a darker sky, reflective tarmac and rain audio. Rivals fit the best tyre for the conditions, while you can gamble on any compound.
- **Time Attack** — three flying laps alone against Gold / Silver / Bronze lap targets (targets are derived from a Python circuit estimator, with Gold set just inside a strong reference lap).
- **Cruise** — endless laps with no rivals and no pressure. Just enjoy the drive.

**Driving aids & tips**

- The car has an 8-speed automatic gearbox, ERS deployment, DRS zones (automatic by default, or button-triggered in Settings → Gameplay), traction control, ABS and a reverse latch.
- **Driving assists (Settings → Assists):** steering assist (0–100% blend toward the racing line), auto braking for corners and stability control (eases throttle/steering when the car slides, spins up or locks up). Defaults are beginner-friendly; choose the **Pro (off)** preset or turn each item off for pure manual driving. A quick Balanced preset sits in between.
- Ran wide or facing the wrong way? Tap **Recover car** (`R`) and you are placed back on the centreline facing the right direction — no game over, ever.
- The minimap is a rotating GTA-style radar showing nearby cars and an arrow cue for the upcoming corner: a left/right icon, severity word (`Slight`, `Medium`, `Sharp`, `Hairpin`) and distance (`RIGHT AHEAD`, `TURN RIGHT`, `NOW`).

## What is in the game

- **10 original F1 teams & 20 drivers** (`config/cars.json`): two cars per team with reciprocal team-mate links, original driver names, codes, numbers and five performance bars (power, grip, aero, brake, agility). No real brand, team or driver names. Cars are sculpted procedural 3D models with smooth-shaded bodywork, clearcoat paint, detailed wings, halo, suspension, tyres, helmets, DRS flap, brake lights and spinning/steering wheels.
- **40 real-world circuits** (`src/data/circuits.json`): the 24-round 2026 calendar plus 16 classics, from Albert Park and Shanghai to Monaco, Monza, Suzuka, Spa, Silverstone and Singapore. Each has an accurate GeoJSON-derived layout resampled to ~2–3 m spacing, elevation profile, kerbs, barriers, runoff, DRS zones, corner metadata, lap targets, theme (day/sunset/night/dusk, city/coastal/desert/forest/alpine) and a location-specific environment — Shanghai's modern city outskirts and deciduous greenery, Bahrain's desert, Monaco's harbour, Singapore's neon night skyline, Silverstone's English countryside, Spa's Ardennes pines, Suzuka's forest, Monza's parkland and distinct Las Vegas, Abu Dhabi and Jeddah identities. Grandstands are deliberately empty (no spectators) but have seats, roofs and flags, alongside pit buildings and garages, pit walls, barriers, debris fencing, bridges, marshal posts, brake boards, tyre stacks, start gantry and light towers.
- **Advanced physics** (`src/physics.js`, tuned in `config/physics.json` with a Python twin in `tools/physics_model.py`): 120 Hz fixed-step planar rigid body, Pacejka-style lateral tyre model, load transfer, combined-slip friction circle, aero drag and front/rear downforce, 8-speed automatic gearbox with torque curve and shift cuts, ERS boost, DRS, traction control / ABS coupling assists, kerb/grass/gravel surface grip, and a reverse latch. Reference figures: 0–100 km/h in ~2.2 s, ~319 km/h top speed (~348 km/h with ERS boost).
- **Procedural circuit worlds** (`src/trackWorld.js`, `src/landmarks.js`): every circuit is built in Three.js from its own sampled spline — road, edge lines, kerbs, runoff, barriers, debris fencing, empty grandstands, pit complex with garages, start gantry with working five-pod start lights, venue hero landmarks, themed sky/sun/stars, weather lighting and fog, ground palettes, scenery and a toggleable racing-line ribbon. Wet weather darkens and slicks the tarmac and lowers visibility. Chunked geometry is culled beyond the fog.
- **Weather & tyre model** (`src/weather.js`): pure logic for six weather conditions and five tyre compounds, seeded Auto weather selection biased by venue, grip, wear and pace trade-offs, plus AI pace scaling. Rain adds camera-space rain streaks, wet spray, screen wetness, puddle sheen and a filtered rain noise bed in the audio mixer.
- **Visual effects** (`src/vfx.js`): pooled tyre smoke, surface dust, sparks, boost plume, persistent skid marks, camera shake, speed streaks, impact flash, rain streaks and wet spray.
- **Audio** (`src/audio.js`, generated by `tools/generate_sfx.py`): 19 original one-shots (UI, countdown, shifts, lap/best/final, finish, crashes, scrape, boost, DRS, wrong way, medal, recover) and 3 seamless stereo music loops (warm paddock lounge, upbeat drive, moody night synthwave), mixed with a live-synthesised engine / wind / tyre / kerb bed driven by telemetry and a rain bed that scales with the session weather.
- **Menus & UI** (`index.html`, `src/ui.js`, `src/style.css`): carbon-fibre dark panels with racing red/teal accents and the Titillium Web typeface; screens for Home (compact mode picker so the 3D showroom car stays clearly visible, car card, circuit card, weather and tyre quick chips, best stats), Garage (showroom turntable with 3D car you can drag to rotate), Circuits (searchable/filterable card grid with drawn layout previews and best laps), Settings, Control Layout editor, Pause and Results. All icons are original inline SVG. The Home / Garage / Circuits / Settings navigation bar and Home mute button appear only in menus; in a race a settings button opens the pause panel with every menu, restart, layout and settings option.
- **Settings for everything**: Audio (master, music, SFX, engine/tyres, mute), Graphics (quality auto/low/medium/high, particle density, speed streaks, camera shake, FPS counter), Gameplay (camera: chase / far / hood / cockpit, automatic DRS, racing line guide, weather and tyre compound with Auto options), Assists (steering assist slider, auto braking, stability control, Beginner / Balanced / Pro presets), HUD (speedometer, lap times, standings tower, corner cue), Controls (arrow buttons vs detailed F1 steering wheel) and the layout editor.
- **Control Layout editor**: 2-, 3- and 4-finger presets plus drag-to-move, slider resize, show/hide per button, opacity and minimap/steering-wheel position and size, with saved layouts. Works with any number of simultaneous fingers; steering buttons support thumb sliding and the F1 wheel is dragged left / right.
- **Mobile friendly & heat-conscious**: landscape lock, true sticky immersive fullscreen (status and navigation bars hidden via legacy + modern `WindowInsetsController` APIs, re-applied on resume/focus/UI reveal, display cutout area used), safe-area aware HUD. Rendering is capped at 60 fps in races and ~30 fps in menus, paused/results/backgrounded states stop drawing entirely, antialiasing and CSS backdrop blur are off, pixel budgets are conservative, particle density scales with quality, and a dynamic resolution governor (2.5 s windows, down to 50% scale) lowers GPU load if the phone runs hot or drops frames. WebGL failure fallback screen, safe race-start error recovery and automatic pause when the app goes to the background are kept.

## Tech stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| Rendering | Three.js `0.187` | F1 cars, circuit worlds, sky, lighting, particles, showroom |
| Physics & gameplay | Vanilla JS (ES modules) | Vehicle dynamics, collisions, AI rivals, timing, race modes, camera |
| Build tool | Vite `8.4` | Bundles the web app into `dist/` |
| Android shell | Capacitor `9.2` | Wraps the web bundle as a native Android app (`com.dlox.driftcar`) |
| Assets & data | Python 3 + NumPy + Pillow | SFX/music synthesis, physics lab, circuit builder, brand art, Android project patching |
| CI | GitHub Actions | Tests, builds, signs, verifies and uploads the release APK |

## Python's role

Python is not decoration here — it does real work in the repo and in CI:

| File | What it does |
| :--- | :--- |
| `tools/physics_model.py` | Reference vehicle dynamics model, step-for-step twin of `src/physics.js` |
| `tools/physics_lab.py` | Manoeuvre lab (acceleration, ERS, braking, cornering, steering, DRS, surfaces, car comparison) |
| `tools/build_circuits.py` | Converts the GeoJSON circuit sources in `data/circuits-src/` into `src/data/circuits.json` (resampling, elevation, corners, DRS zones, lap targets, themes) |
| `tools/generate_sfx.py` | Synthesises all 19 WAV one-shots and 3 seamless stereo music loops with NumPy (`public/audio/`) and verifies format/seams |
| `tools/generate_brand_assets.py` | Draws the original F1-car logo, adaptive-icon layers, splash art and in-game branding with Pillow/NumPy (`assets/`, `public/branding/`) |
| `tools/configure_android.py` | Patches the generated Capacitor project: app id, app name, version, release signing from secrets, landscape lock, fullscreen themes + generated `MainActivity.java` with sticky immersive mode (`FLAG_FULLSCREEN`, `SYSTEM_UI_FLAG_IMMERSIVE_STICKY`, `WindowInsetsController`, cutout `always`/`shortEdges`), and all Android mipmap icons + splash screens |
| `tools/drift.py` | Developer CLI: `assets`, `check`, `sim` |
| `config/physics.json` | Shared tuning table read by both the Python and JavaScript physics |
| `config/cars.json` | The 10 original teams / 20 drivers, team-mate links and their performance modifiers |

```bash
python tools/drift.py assets              # regenerate SFX/music + logo/icon/splash art and verify them
python tools/drift.py check               # physics lab + config + asset checks (CI gate)
python tools/build_circuits.py            # rebuild src/data/circuits.json from data/circuits-src/
python tools/drift.py sim                 # simulate every driving manoeuvre
python tools/drift.py sim -s corner -v    # cornering test with telemetry samples
```

## JavaScript tests

`npm test` runs 38 headless tests with Node's built-in test runner:

- `tests/physics.test.mjs` (10) — handling scenarios plus parity against the Python model.
- `tests/gameplay.test.mjs` (21) — 20-car/10-team config and 19 rivals, weather/tyre logic and trade-offs, circuits (40 layouts, round-trips, surface model, upcoming-turn cues), timing and medals, collisions, race sessions and AI simulations (20-car GP, Time Attack, Cruise, Monaco bounds), wet-weather pace and team-mate form coupling, driving assists, control layout presets/normalisation including the F1 wheel item, settings persistence, minimap drawing, and static checks of `index.html` ids/SVG icons, menu-only nav, wheel markup, thermal/render-skip guards, empty grandstands, weather UI, fullscreen Android config and audio assets.
- `tests/render.test.mjs` (6) — all 20 F1 car models, low-detail mode, procedural TrackWorld build/racing line/dispose on Monza and Monaco, theme metadata for all 40 circuits, rain weather visuals/VFX streaks and spray, and VFX particle/skid/shake behaviour.
- `tests/lint.test.mjs` (1) — ESLint static guard over all `src/*.js` (`no-undef`, duplicate keys/members, syntax) so a missing import like the v2.0.4 `getTrack` bug fails CI before an APK is built.

## Project layout

```text
Drift-car/
├── .github/workflows/build-apk.yml   # test → build web → Capacitor → sign → verify → upload APK
├── assets/                           # Python-generated logo, icon layers, splash
├── config/
│   ├── physics.json                  # shared car tuning
│   └── cars.json                     # original teams, drivers, colours, performance modifiers
├── data/circuits-src/                # open-source circuit GeoJSONs + licence (input for build_circuits.py)
├── public/
│   ├── audio/                        # Python-synthesised WAV one-shots and music loops
│   ├── branding/logo.png             # in-game logo
│   └── fonts/                        # Titillium Web (SIL OFL)
├── src/
│   ├── main.js                       # game loop, showroom, race lifecycle, camera, adaptive quality
│   ├── physics.js                    # vehicle dynamics (JS twin of physics_model.py)
│   ├── car.js                        # procedural F1 car model, wheels, DRS/wing animation
│   ├── cars.js                       # car lookup and stat bars
│   ├── track.js                      # circuit lookup, Track sampling, locate(), surfaces, upcomingTurn()
│   ├── data/circuits.json            # 40 processed circuits
│   ├── trackWorld.js                 # procedural circuit world builder + venue/weather themes + start gantry lights
│   ├── landmarks.js                  # per-venue hero landmarks and scenery
│   ├── weather.js                    # weather conditions, tyre compounds, grip/pace/wear logic
│   ├── race.js                       # RaceSession, AI rivals, standings, laps, results, events
│   ├── timing.js                     # lap timer, formatting, medal targets
│   ├── collision.js                  # car-to-car and wall collision resolution
│   ├── minimap.js                    # rotating radar, circuit previews, turn icons, corner indicator
│   ├── vfx.js                        # smoke, dust, sparks, boost, skid marks, shake, streaks, rain/spray
│   ├── audio.js                      # Web Audio synth engine + sample mixer
│   ├── controls.js                   # multi-touch + keyboard input
│   ├── layout.js                     # control layout presets and normalisation
│   ├── settings.js                   # settings/profile persistence and quality resolution
│   ├── storage.js                    # safe localStorage wrapper
│   ├── ui.js                         # menus, settings, layout editor, HUD, pause, results
│   ├── meshBuilder.js                # merges coloured triangles into one mesh
│   └── style.css
├── tests/                            # Node test suite
├── tools/                            # Python CLI, physics lab, circuit builder, generators, Android configurator
├── capacitor.config.json
├── index.html
├── package.json
└── vite.config.js
```

## Local development

```bash
npm install            # Node 24+ (Capacitor 9 CLI requires it)
npm run dev            # play in a browser at http://localhost:5173
npm run lint           # ESLint no-undef / static safety guard
npm test               # 38 JS tests
npm run build          # production web bundle in dist/

pip install -r tools/requirements.txt
python tools/drift.py assets
python tools/drift.py check
```

The `android/` folder is generated in CI by `npx cap add android`, so it is intentionally git-ignored. No Kotlin or Java source is hand-written in this repo; the native shell is stock Capacitor plus Python-applied resource/configuration patches.

## Credits

- Circuit geometry is derived from the open-source [`bacinger/f1-circuits`](https://github.com/bacinger/f1-circuits) dataset (MIT licence; see `data/circuits-src/LICENSE.md`). Only factual layout geometry is used; all names of cars, teams and drivers, all branding and all audio/visual assets are original and generated in this repository. A few circuit names are sanitised to neutral venue names.
- UI font: [Titillium Web](https://fonts.google.com/specimen/Titillium+Web) by Accademia di Belle Arti di Urbino, SIL Open Font License 1.1 (`public/fonts/`).
