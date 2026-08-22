# Waterfall Sim — 3D High-Tech Water Fountain Simulator

> **Project root:** `/home/jfxmedia/gx10/projects/waterfallsim`
> **Created:** 2026-08-21
> **Status:** Active — Research Phase Complete

---

## 1. Goal

Build a photorealistic, high-tech 3D water fountain simulator that runs in the browser on:
- **Laptop** (desktop Chrome / Edge / Firefox with WebGPU)
- **Samsung Galaxy S26 Ultra** (Chrome for Android, Snapdragon 8 Elite Gen 5)

### Scene composition
- A **large circular/elliptical basin** filled with water
- A central **pedestal** with water jetting out of the top
- Water **smoothly bubbling over the pedestal rim**, falling in an arc into the basin
- **Foam, bubbles, spray particles, and splash effects** where the jet impacts the water
- **Interactive objects** (ducky, rocks, etc.) that float, bob, and are pushed around by the currents and the falling water
- **High-tech visual style** — clean UI, subtle glow, futuristic aesthetic

### Fidelity targets
- Physically-based water optics: Fresnel reflection, refraction, caustics, subsurface scattering
- GPGPU-driven wave simulation with interactive ripples and displacement
- Particle-based spray/foam/bubbles (10K–50K particles on desktop, 5K–15K on mobile)
- Rigid-body physics for thrown/interactive objects with buoyancy and drag
- 60fps on desktop, 45–60fps on S26 Ultra (adaptive quality)

---

## 2. Technology Research Findings

### 2.1 Rendering engine: **Three.js (r170+, WebGPU renderer)**

Three.js is the dominant choice for browser 3D water simulation in 2025–2026. Key factors:

| Factor | Three.js | Babylon.js |
|--------|----------|------------|
| WebGPU support | ✅ `WebGPURenderer` + TSL (Three Shading Language) | ✅ Full WebGPU |
| GPGPU compute | ✅ TSL node system + compute | ✅ Compute |
| Community / examples | Largest — dozens of water demos | Smaller water ecosystem |
| Physics integration | Rapier / Cannon-es (community) | Built-in Havok plugin |
| Bundle size | ~150KB core | ~600KB+ with physics |
| Learning curve | Moderate — you build more | Easier — batteries included |

**Decision: Three.js with WebGPU + TSL.** The ecosystem of GPGPU water examples, particle systems, and physics integrations is unmatched. TSL allows writing shaders once that target both WebGL2 (fallback) and WebGPU (primary).

### 2.2 Water simulation approaches (researched)

#### A. GPGPU heightfield waves (primary for basin)
- Three.js ships a **GPGPU Water** example (`webgl_gpgpu_water`) — heightfield solver on GPU textures
- **jeantimex/threejs-water** — port of Evan Wallace's WebGL Water to Three.js. Raytraced reflections/refractions, caustics, interactive objects, customizable pool shapes. WebGL + WebGPU versions.
- **Three.js Water Free** (MIT) — FFT-based ocean rendering with JONSWAP spectrum, multi-cascade waves, procedural sky, buoyancy physics, underwater effects. WebGPU/TSL.
- **Three.js Water Pro** — commercial-grade FFT ocean for Three.js WebGPU (paid, but the free version is a reference)

**Approach:** Use a GPGPU heightfield for the basin water surface. The fountain jet injects velocity/dispersion into the heightfield at the pedestal location. Objects displace the heightfield where they enter the water.

#### B. SPH / particle fluid (for spray, foam, splashes)
- **jeantimex/fluid** — WebGPU SPH + PIC/FLIP fluid simulation (ported from Sebastian Lague's Unity fluid sim). Excellent reference for GPU SPH in the browser.
- **Three.js Blocks SPH** — WebGPU SPH block with spatial grid acceleration, Poly6/Spiky/Viscosity kernels, 2D & 3D modes, pointer-based interaction.
- **AICL-Lab/particle-fluid-sim** — WebGPU compute shader particle fluid. 10K particles, gravity, repulsion, boundary bounce.
- **noostale/threejs-sph-simulator** — Three.js SPH with `GPUComputationRenderer`
- **shinjeongmin/GPGPU-FluidSimulation-three.js** — Three.js SPH with GPGPU

**Approach:** Two-layer system:
1. **Heightfield** (basin water) — GPGPU texture-based wave solver
2. **Particle system** (spray/foam/bubbles) — GPGPU particle sim with:
   - Emission at the pedestal rim (outward spray)
   - Emission where jet impacts water (splash)
   - Gravity + buoyancy + surface tension
   - Collision with basin walls and objects
   - Foam rendering: depth-based opacity + whitecap accumulation
   - Bubble rendering: small instanced spheres with Fresnel + refraction

#### C. Raytraced / physically-based water surface
- **jeantimex/threejs-water** is the gold standard for raytraced water in the browser
- Fresnel-based reflection/refraction blending
- Differential area method for dynamic caustics
- Subsurface scattering for underwater light
- Environment map reflections with sun glitter

### 2.3 Physics engine: **Rapier (WASM)**

| Engine | Performance | Web support | Buoyancy | Notes |
|--------|------------|-------------|----------|-------|
| **Rapier** | ⭐⭐⭐⭐⭐ (Rust WASM + SIMD) | ✅ Excellent | ❌ (custom needed) | Best perf, deterministic, full 3D |
| Cannon-es | ⭐⭐⭐ | ✅ Good | ❌ (custom) | Simpler JS, lighter scenes |
| Ammo.js | ⭐⭐⭐ | ✅ OK | ❌ | Heavy, complex API |
| Havok (Babylon) | ⭐⭐⭐⭐⭐ | ✅ Good | ❌ | Babylon-specific |

**Decision: Rapier for rigid body physics** (objects in the basin, collisions, gravity, angular momentum). **Custom buoyancy/drag** on top: sample the heightfield at the object's position, compute submerged volume, apply upward buoyant force proportional to displacement + lateral drag from the current.

Rapier key features:
- WASM with SIMD (3–4× faster than Cannon-es for large scenes)
- Full CCD, all joint types, heightfield
- Deterministic across platforms
- `await RAPIER.init()` for async WASM loading
- Three.js integration via `@dimforge/rapier3d-compat`

### 2.4 Mobile / S26 Ultra considerations

**Samsung Galaxy S26 Ultra specs:**
- **SoC:** Snapdragon 8 Elite Gen 5 (custom tuned for Galaxy)
- **GPU:** Adreno (Qualcomm) — strong Vulkan support
- **RAM:** 12–16 GB
- **Display:** 6.9″ QHD+
- **WebGPU:** ✅ Supported in Chrome for Android (since Chrome 121+, 2024). S26 Ultra with Snapdragon 8 Elite Gen 5 is fully supported.
- **Thermal:** Known to throttle under sustained GPU load — must implement adaptive quality

**Mobile performance strategy:**
- **WebGPU primary, WebGL2 fallback** (for devices without WebGPU)
- Adaptive quality tiers:
  - **High** (desktop): 50K particles, full raytraced water, 4× MSAA
  - **Medium** (modern mobile): 20K particles, simplified raytracing, 2× MSAA
  - **Low** (mobile fallback / WebGL2): 8K particles, basic fresnel, no MSAA
- Auto-detect: check `navigator.gpu` + GPU renderer string + thermal throttling heuristics
- Particle budget: limit to what the device can sustain at 45fps+
- Frame budget: 16.6ms (60fps) desktop, 22ms (45fps) mobile
- Avoid: raytracing on mobile, >30K particles on mobile, heavy post-processing

### 2.5 Key open-source projects to study/reference

| Project | License | Why |
|---------|---------|-----|
| **jeantimex/threejs-water** | MIT | Raytraced water, caustics, pool shapes, object interaction |
| **jeantimex/fluid** | MIT | WebGPU SPH + PIC/FLIP, GPU particle fluid |
| **Three.js GPGPU Water example** | MIT | Baseline heightfield wave solver |
| **Three.js Water Free** | MIT | FFT ocean, JONSWAP spectrum, buoyancy |
| **AICL-Lab/particle-fluid-sim** | MIT | WebGPU compute particle fluid, clean architecture |
| **Three.js Blocks SPH** | MIT | SPH with spatial grid, kernels, 2D/3D |
| **Rapier (rapier.rs)** | Apache-2.0 | Best-in-class WASM physics |
| **Evan Wallace's WebGL Water** | Custom (study only) | Original demo — raytracing techniques |

### 2.6 Architecture overview

```
┌─────────────────────────────────────────────────────────────┐
│                     WATERFALL SIM                            │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  ┌──────────────────┐    ┌───────────────────────────────┐ │
│  │  THREE.JS SCENE  │    │     RAPIER PHYSICS (WASM)     │ │
│  │  - Camera/Orbit  │    │  - Rigid bodies (objects)     │ │
│  │  - Renderer      │◄──►│  - Collisions, gravity        │ │
│  │  - Post-process  │    │  - Custom buoyancy/drag       │ │
│  └──────────────────┘    └───────────────────────────────┘ │
│           │                                                  │
│           ▼                                                  │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              GPGPU WATER PIPELINE (WebGPU/TSL)        │  │
│  │  ┌─────────────┐  ┌──────────────┐  ┌────────────┐  │  │
│  │  │ Heightfield │  │  SPH Particles│  │  Raytraced │  │  │
│  │  │  Wave Solver │  │  (Spray/Foam)│  │   Water    │  │  │
│  │  │  (Basin)     │  │              │  │  (Surface)  │  │  │
│  │  └─────────────┘  └──────────────┘  └────────────┘  │  │
│  │       ▲               ▲                    ▲         │  │
│  │       │               │                    │         │  │
│  │  ┌────┴───────────────┴────────────────────┴──────┐  │  │
│  │  │         SIMULATION COORDINATOR                 │  │  │
│  │  │  - Jet injection at pedestal                  │  │  │
│  │  │  - Object displacement coupling               │  │  │
│  │  │  - Splash/foam emission triggers              │  │  │
│  │  │  - Adaptive quality scaling                   │  │  │
│  │  └───────────────────────────────────────────────┘  │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │              INTERACTION LAYER                        │  │
│  │  - Throw objects (drag + release)                     │  │
│  │  - Ripple water (touch/click)                        │  │  │
│  │  - UI controls (quality, jet strength, etc.)         │  │  │
│  │  - Ducky + other objects                             │  │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

### 2.7 Build tooling

- **Vite** — fast dev server + production build
- **TypeScript** — type safety for the physics/water coupling
- **ES Modules** — modern browser standard
- **No framework requirement** — vanilla Three.js or React Three Fiber (optional, for UI state management)

---

## 3. Milestones

### M1 — Foundation (Scaffold)
- Vite + TypeScript + Three.js project
- Scene: basin geometry, pedestal, camera orbit
- Basic water surface (flat, reflective)
- Rapier physics initialized
- Build system + dev workflow

### M2 — Water Core
- GPGPU heightfield wave solver (basin)
- Fountain jet: inject velocity into heightfield at pedestal
- Water falling off pedestal rim (vertex displacement + particle emission)
- Raytraced surface: Fresnel, refraction, caustics
- Ripple interaction (touch/click)

### M3 — Particles & Effects
- GPGPU particle system: spray, foam, bubbles
- Emission at pedestal rim + splash points
- Particle physics: gravity, buoyancy, surface tension, collision
- Foam accumulation + decay
- Splash detection + burst emission

### M4 — Objects & Physics
- Rigid body objects in the basin (ducky, rocks, etc.)
- Custom buoyancy: sample heightfield → submerged volume → force
- Current/drag coupling: objects pushed by water flow
- Throw interaction: grab, drag, release with velocity
- Object-to-water coupling: displacement, wake, ripples

### M5 — Visual Polish
- Post-processing: bloom, tone mapping, subtle glow
- High-tech UI: quality selector, jet controls, FPS counter
- Adaptive quality: auto-detect device, scale particle count + effects
- Mobile optimization pass
- Environment: skybox, lighting, subtle fog

### M6 — Performance & QA
- Benchmark on desktop Chrome (WebGPU + WebGL2)
- Benchmark on S26 Ultra (Chrome Android)
- Thermal throttle monitoring + auto quality step-down
- Cross-browser testing (Chrome, Firefox, Safari)
- Bug fixes, edge cases

---

## 4. Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| WebGPU not available on some mobile browsers | No compute shaders | WebGL2 fallback with `GPUComputationRenderer` |
| S26 Ultra thermal throttling | FPS drops under sustained load | Adaptive quality + thermal heuristics |
| SPH particle count vs mobile perf | Janky on phone | Scale particle budget 10K→5K on mobile |
| Raytraced water too heavy for mobile | Low FPS | Simplify to Fresnel-only on mobile tier |
| Rapier WASM loading async | Initial jank | Pre-load + loading screen |
| Heightfield + SPH coupling complexity | Bugs at interface | Coordinator pattern, clear data flow |
| Object buoyancy sampling accuracy | Objects float wrong | Multi-sample + volume approximation |

---

## 5. Active History Log

> **Format:** `YYYY-MM-DD | Milestone/Phase | What happened | Status`

- **2026-08-21 | Research | Initial technology research complete. Three.js + WebGPU + TSL selected. Rapier for physics. GPGPU heightfield + SPH particle architecture designed. Kanban board created.** | ✅ Done
- **2026-08-21 | Project | Project folder created at `/home/jfxmedia/gx10/projects/waterfallsim`. PROJECT.md written with full research findings, architecture, and milestones.** | ✅ Done
- **2026-08-21 | Kanban | Board `waterfallsim` created. 6 milestone tasks created and linked: M1 (t_7c56660a) → M2 (t_c348ad82) → M3 (t_e83fd8d9) → M4 (t_8b439c2f) → M5 (t_dff4a2ee) → M6 (t_05ab5cca). M1 is ready, M2–M6 are todo (blocked on parent).** | ✅ Done

- **2026-08-21 | M2 | GPGPU heightfield wave solver (WebGL2 FBO ping-pong, 256x256). Water reads from GPGPU texture. Vertex displacement + normals from gradient. Fresnel/SSS/caustics/sun glitter. Fountain source injection. Touch/click ripples. Mobile: 128x128. Branch: m2-water-core.** | ✅ Done

<!-- New entries go above this line, most recent last -->
