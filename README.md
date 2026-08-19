# SIGNAL LOST
### A WebGL Horror Maze Game

> *You are a maintenance technician trapped in Sub-Level 7 of the Creston Research Facility. The lights are gone. Something has been following you through these corridors for the last hour. Find the emergency exit before it finds you.*

---

## Play Now

**[▶ Play Signal Lost](https://boydangerouz.github.io/signal-lost/)**

---

## How to Play

| Action | Control |
|--------|---------|
| Move | `W A S D` or Arrow Keys |
| Look around | Mouse (click canvas to lock) |
| Punch the monster | Left Click or `F` |
| Mobile | Swipe to look |

### Objective
Navigate the procedurally generated maze and reach the **green emergency exit door** before the Mutant catches you.

### Survival Tips
- Watch the **radar** — bottom-right corner, red dot = monster nearby
- Listen for the **proximity beep** — speeds up as it gets closer
- The **danger indicator** at the top flashes when the monster is close
- If the monster is within reach, **punch it** — stuns it for 4 seconds, use that time to run
- The maze is different every single run

---

## Game Features

- **Procedurally generated maze** — recursive backtracker DFS, unique layout every run
- **Animated 3D monster** — real skeletal animation from a `.glb` file via a custom glTF loader
- **BFS pathfinding AI** — the monster navigates any maze configuration to find you
- **First-person perspective** — full mouse-look with pointer lock API
- **Proximity radar** — orthographic top-down minimap with fog of war
- **Audio alerts** — Web Audio API proximity beep, pitch and speed increase as danger rises
- **Torch flicker** — light stutters as the monster closes in
- **Punch mechanic** — stun the monster for an escape window

---

## OpenGL / WebGL Concepts Demonstrated

Built for a Computer Graphics module at **Cape Peninsula University of Technology (CPUT)**.

| Concept | Where it appears |
|---------|-----------------|
| **Perspective projection** | `mat4.perspective()` in `camera.js` |
| **Matrix transforms** (rotate, scale, translate) | Every object in the scene — walls, floor, ceiling, exit door, monster |
| **Textures** | Procedurally generated stone, concrete, ceiling, exit door — all UV-mapped |
| **Indexed geometry** (`gl.drawElements`) | All mesh rendering — grid planes, boxes, monster mesh |
| **Event listening** | WASD keyboard, mouse pointer lock API, touch events |
| **Vertex + fragment shaders** | Custom GLSL — spotlight flashlight, exponential fog, torch flicker |
| **Skeletal animation** | Bone matrix palette, weighted vertex blending (`JOINTS_0`, `WEIGHTS_0`) |
| **Multiple shader programs** | Main maze shader + skinning shader + particle shader |
| **Particle system** | Point sprite dust using `gl.POINTS` and `gl_PointCoord` |
| **Orthographic projection** | Minimap top-down view — same math as `mat4.ortho` |
| **Procedural textures** | All textures generated at runtime via Canvas 2D |

---

## Architecture

```
signal-lost/
├── index.html              — Entry point, HUD, screen overlays
├── monster.glb             — Mutant character (Mixamo → Blender → glTF)
└── js/
    ├── shaders.js          — GLSL vertex + fragment shaders (maze geometry)
    ├── camera.js           — First-person camera, perspective matrix, input
    ├── renderer.js         — WebGL setup, buffer creation, procedural textures
    ├── maze.js             — Recursive backtracker maze gen + BFS pathfinding
    ├── minimap.js          — 2D canvas orthographic radar + proximity beep
    ├── particles.js        — Point sprite dust particle system
    ├── gltf-loader.js      — Binary glTF parser, skeleton, keyframe interpolation
    ├── skinning-shaders.js — GPU skeletal animation shader + SkinningRenderer
    ├── animated-monster.js — Monster AI: state machine, BFS nav, attack pursuit
    └── main.js             — Game loop, collision resolution, state management
```

---

## Running Locally

```bash
# Python 3
python -m http.server 8080

# Node.js
npx serve .
```

Open `http://localhost:8080` in Chrome. You cannot double-click `index.html` directly — `monster.glb` loads via `fetch()` which requires an HTTP server.

---

## Built With

- Raw WebGL — no Three.js or game engine
- [gl-matrix](https://glmatrix.net/) for matrix math
- [Mixamo](https://mixamo.com) — Mutant character and animations
- [Blender](https://blender.org) — glTF export pipeline
- Web Audio API — procedural audio, no audio files needed

---

## Academic Context

**Module:** Computer Graphics  
**Institution:** Cape Peninsula University of Technology (CPUT)  
**Programme:** BEng Tech Computer Engineering  
**Student:** Wahina Hlulani Njoku
