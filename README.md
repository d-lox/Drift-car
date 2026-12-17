# Drift-car

A lightweight browser-based 3D drift game combining **Need for Speed** high-speed drift physics under the hood with **Doctor Driving**'s clean, soft, low-poly mobile arcade look on the surface.

## Concept

- **Heavy Under the Hood (NFS Physics):** Slip angles, lateral tire grip curves, handbrake initiation, throttle-controlled drift sustain, and counter-steering.
- **Light & Clean on the Surface (Doctor Driving Visuals):** Soft, low-poly 3D urban blocks, clear road markings, lightweight lighting, smooth camera angle, and fast browser loading.

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Rendering** | HTML5 / Three.js | Clean low-poly 3D scene and smooth chase camera |
| **Physics** | Vanilla JavaScript | Fixed-timestep drift dynamics, slip angle, and angular momentum |
| **UI & Controls** | HTML5 + CSS3 | Minimal HUD, speedometer, and keyboard/touch controls |

## Project Structure

```text
Drift-car/
├── assets/
│   └── drift-car-logo.png
├── index.html
├── style.css
├── src/
│   ├── main.js
│   ├── physics.js
│   ├── car.js
│   └── world.js
└── README.md
