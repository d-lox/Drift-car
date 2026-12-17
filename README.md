# Drift Car

An endless 3D drift game for Android: **Need for Speed-style drift handling** under the hood with a clean, pastel, low-poly city on top. The road never ends and there is no game over — just crash, spin around, get back on the road and keep drifting.

Everything in the project is original and generated inside this repository: the car, the city, the physics tuning, the sound effects, the logo and the Android icons.

## Download & install the APK

Every push to `main` builds a signed, installable APK automatically on GitHub Actions.

1. Open the repository on GitHub and go to **Actions → Build Android APK**.
2. Open the newest successful run (green tick).
3. Download the artifact named **`DriftCar-v1.0.<build number>`** (it arrives as a `.zip`).
4. Unzip it and open `DriftCar-v1.0.<build number>.apk` on your Android phone.
5. Allow "Install unknown apps" for your browser/file manager when Android asks. That's it.

No Android Studio, no coding and no manual logo uploads are needed.

### Will updates install over the old app?

Yes. Every CI build:

- uses the same app id `com.dlox.driftcar`,
- is signed with the same release keystore (stored only in GitHub Actions secrets),
- gets a strictly higher `versionCode` (`run_number * 1000 + run_attempt`).

So installing a newer APK updates the app in place and keeps your best score and data. The one exception: if you ever installed a differently-signed build (for example a debug APK), uninstall that once, then install the CI artifact — after that every future update installs over the old one.

> Keep the release keystore (`~/.driftcar-signing/` locally, and the `ANDROID_*` secrets on GitHub) safe. Losing it means future builds can no longer update existing installs.

## How to play

**Touch:** `◀ ▶` steer · `GAS` accelerate · `BRAKE` brake / reverse · `DRIFT` handbrake to start a slide.

**Keyboard:** `W A S D` or arrow keys to drive · `Space` handbrake · `R` back on the road · `P` / `Esc` pause · `M` mute · `Enter` start / resume.

**Scoring**

- Slide sideways above ~11° at speed and points start filling the drift bar.
- Every 500 points in the bar is banked into your score immediately, with a multiplier that grows up to ×5 during one long drift.
- When the car straightens up for half a second, the rest of the bar is banked too.
- Hitting a kerb hard only loses the un-banked part of the bar; banked score and your best score are never taken away.
- Crash into the edge and the wall bounces you back with sparks and a shake, but the run always continues. `R` puts you back on the road if you end up facing the wrong way.

## What is in the game

- **Endless procedural city:** 48 m chunks made of straights, gentle bends, sweepers, S-curves and tighter corners, streamed ahead and freed behind. Buildings, shopfronts, windows, awnings, trees, streetlights and distant towers are generated from a seed, so each run has a fresh road.
- **Drift physics (`src/physics.js`):** fixed 120 Hz planar rigid body with Pacejka-style lateral tyre curves, longitudinal load transfer, friction-circle combined slip, speed-sensitive steering, handbrake rear-lock, latched reverse and aero drag.
- **Visual effects:** persistent rear-tyre skid marks, billowing smoke, kerb sparks, light kerb dust, crash flash, chase-camera shake and speed-based FOV.
- **Audio:** engine loop with fake gear changes, tyre screech tied to slip, soft/hard crashes, whoosh, UI click and drift-bank chime — all synthesised in Python and mixed live with the Web Audio API.
- **HUD & overlays:** score, best score, drift bar, multiplier, toast messages, speedometer with gear and RPM, distance, pause menu (resume / new run / sound) and a start screen with the original logo.
- **Mobile friendly:** locked to landscape in the Android manifest, safe-area aware HUD, multi-touch pedals, adaptive pixel ratio if the phone struggles, status bar hidden, and an attractive low-poly scene built to run smoothly in a WebView.

## Tech stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| Rendering | Three.js `0.187` | Low-poly city, car, sky, shadows, particles |
| Physics & gameplay | Vanilla JS (ES modules) | Vehicle dynamics, collisions, drift scoring, camera |
| Build tool | Vite `8.4` | Bundles the web app into `dist/` |
| Android shell | Capacitor `9.2` | Wraps the web bundle as a native Android app (`com.dlox.driftcar`) |
| Assets & checks | Python 3 + NumPy + Pillow | SFX synthesis, physics lab, logo/icons/splash, Android project patching |
| CI | GitHub Actions | Tests, builds, signs, verifies and uploads the release APK |

## Python's role

Python is not decoration here — it does real work in the repo and in CI:

| File | What it does |
| :--- | :--- |
| `tools/physics_model.py` | Reference vehicle dynamics model, step-for-step twin of `src/physics.js` |
| `tools/physics_lab.py` | 15-check manoeuvre lab (acceleration, cornering, drift, recovery, braking, reverse) |
| `tools/generate_sfx.py` | Synthesises all 7 WAV sound effects with NumPy (`public/audio/`) |
| `tools/generate_brand_assets.py` | Draws the original logo, adaptive-icon layers and splash art with Pillow (`assets/`, `public/branding/`) |
| `tools/configure_android.py` | Patches the generated Capacitor project: app id, version, release signing from secrets, landscape lock, and all Android mipmap icons + splash screens |
| `tools/drift.py` | Developer CLI: `assets`, `check`, `sim` |
| `config/physics.json` | Shared tuning table read by both the Python and JavaScript physics |

```bash
python tools/drift.py assets              # regenerate SFX + logo/icon/splash art
python tools/drift.py check               # physics lab + config + asset checks (CI gate)
python tools/drift.py sim                 # simulate every driving manoeuvre
python tools/drift.py sim -s drift -v     # drift test with telemetry samples
```

## JavaScript tests

`npm test` runs 34 headless tests with Node's built-in test runner:

- `tests/physics.test.mjs` — handling scenarios plus parity against the Python model.
- `tests/world.test.mjs` — road dimensions, 2 m sampling, `nearest()` accuracy, streaming/unloading far down an endless road, determinism and pattern variety.
- `tests/gameplay.test.mjs` — drift scoring/banking rules and kerb-collision response.
- `tests/render.test.mjs` — car mesh/VFX construction, skid/smoke/spark pools and wheel/roll animation.

## Project layout

```text
Drift-car/
├── .github/workflows/build-apk.yml   # test → build web → Capacitor → sign → verify → upload APK
├── assets/                           # Python-generated logo, icon layers, splash
├── config/physics.json               # shared car tuning
├── public/audio/                     # Python-synthesised WAV effects
├── public/branding/logo.png          # in-game logo
├── src/
│   ├── main.js                       # game loop, camera, UI flow, adaptive quality
│   ├── physics.js                    # vehicle dynamics (JS twin of physics_model.py)
│   ├── world.js                      # endless procedural city + road queries
│   ├── car.js                        # low-poly coupe model, wheels, body roll
│   ├── vfx.js                        # skid marks, smoke, sparks, shake
│   ├── audio.js                      # Web Audio manager
│   ├── controls.js                   # keyboard + multi-touch input
│   ├── scoring.js                    # drift scoring and banking rules
│   ├── collision.js                  # kerb/wall response
│   ├── hud.js                        # DOM HUD controller
│   ├── meshBuilder.js                # merges coloured triangles into one mesh
│   └── style.css
├── tests/                            # Node test suite
├── tools/                            # Python CLI, physics lab, generators, Android configurator
├── capacitor.config.json
├── index.html
├── package.json
└── vite.config.js
```

## Local development

```bash
npm install            # Node 24+ (Capacitor 9 CLI requires it)
npm run dev            # play in a browser at http://localhost:5173
npm test               # 34 JS tests
npm run build          # production web bundle in dist/

pip install -r tools/requirements.txt
python tools/drift.py assets
python tools/drift.py check
```

The `android/` folder is generated in CI by `npx cap add android`, so it is intentionally git-ignored. No Kotlin or Java source is hand-written in this repo; the native shell is stock Capacitor plus Python-applied resource/configuration patches.
