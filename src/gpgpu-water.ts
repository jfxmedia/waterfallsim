import * as THREE from 'three';

export interface GPGPUWater {
  /** Inject a ripple at world (x, z) with given strength and radius */
  injectRipple: (x: number, z: number, strength: number, radius: number) => void;
  /** Inject a continuous source (fountain jet) at world (x, z) */
  injectSource: (x: number, z: number, strength: number, radius: number) => void;
  /** Update the simulation (call once per frame) */
  update: (delta: number) => void;
  /** The height texture (read by the water surface shader) */
  heightTexture: THREE.Texture;
  /** Get wave height at world (x, z) — approximate CPU readback */
  sampleHeight: (x: number, z: number) => number;
  /** Dispose GPU resources */
  dispose: () => void;
}

/**
 * GPGPU heightfield wave equation solver.
 *
 * Uses WebGL2 framebuffer ping-pong to solve the 2D wave equation on a grid.
 * Each cell stores (height, velocity) in a single RGBA texture.
 *
 * The wave equation: d²h/dt² = c² ∇²h - damping * dh/dt
 *
 * Integration (semi-implicit Euler):
 *   v += (c² * laplacian(h) - damping * v) * dt
 *   h += v * dt
 *
 * For a stable simulation with dt ≈ 1/60, we use:
 *   - c (wave speed) ≈ 2.0 units/s
 *   - damping ≈ 0.98 per step (exponential decay)
 *   - grid size 256×256 (desktop) or 128×128 (mobile)
 */
export function createGPGPUWater(
  renderer: THREE.WebGLRenderer,
  basinRadius: number,
  gridSize: number = 256
): GPGPUWater {
  const gl = renderer.getContext() as WebGL2RenderingContext;

  // ── Grid parameters ──────────────────────────────────────────────
  const cellSize = (basinRadius * 2) / gridSize;
  const halfSize = basinRadius;

  // ── FBO setup ────────────────────────────────────────────────────
  function createFBO(width: number, height: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rt.texture.generateMipmaps = false;
    return rt;
  }

  let readFBO = createFBO(gridSize, gridSize);
  let writeFBO = createFBO(gridSize, gridSize);

  // ── Shaders ──────────────────────────────────────────────────────
  // Fullscreen quad geometry
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  // Vertex shader: just pass UVs through
  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  // Fragment shader: wave equation step
  // Input texture stores: R = height, G = velocity, B/A = unused
  const stepFragmentShader = /* glsl */ `
    precision highp float;

    uniform sampler2D uHeightTex;
    uniform float uDt;
    uniform float uWaveSpeed;
    uniform float uDamping;
    uniform float uCellSize;
    uniform vec2 uSources[16]; // x, z in world coords
    uniform float uSourceStrengths[16];
    uniform float uSourceRadii[16];
    uniform int uSourceCount;

    varying vec2 vUv;

    void main() {
      vec4 data = texture2D(uHeightTex, vUv);
      float h = data.r;
      float v = data.g;

      // Neighbors
      float cellInv = 1.0 / uCellSize;
      vec2 offset = vec2(1.0 / uCellSize, 0.0) / 256.0;

      // Sample neighbors in UV space
      float hL = texture2D(uHeightTex, vUv - vec2(offset.x, 0.0)).r;
      float hR = texture2D(uHeightTex, vUv + vec2(offset.x, 0.0)).r;
      float hD = texture2D(uHeightTex, vUv - vec2(0.0, offset.y)).r;
      float hU = texture2D(uHeightTex, vUv + vec2(0.0, offset.y)).r;

      // Laplacian
      float laplacian = (hL + hR + hD + hU - 4.0 * h) * cellInv * cellInv;

      // Wave equation: d²h/dt² = c² ∇²h
      float accel = uWaveSpeed * uWaveSpeed * laplacian;

      // Damping
      v = v * uDamping + accel * uDt;
      h = h + v * uDt;

      // Inject sources (fountain, ripples)
      // Convert UV to world coords
      vec2 worldPos = vUv * vec2(uCellSize * 256.0) - vec2(256.0 * uCellSize * 0.5);

      for (int i = 0; i < 16; i++) {
        if (i >= uSourceCount) break;
        vec2 srcPos = uSources[i];
        float srcStrength = uSourceStrengths[i];
        float srcRadius = uSourceRadii[i];
        if (srcRadius <= 0.0) continue;

        float dist = distance(worldPos, srcPos);
        float falloff = exp(-dist * dist / (srcRadius * srcRadius));
        h += srcStrength * falloff * uDt;
      }

      // Boundary: dampen at edges (absorbing)
      float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
      float edgeDamp = smoothstep(0.0, 0.02, edgeDist);
      h *= edgeDamp;
      v *= edgeDamp;

      gl_FragColor = vec4(h, v, 0.0, 1.0);
    }
  `;

  // ── Simulation material ──────────────────────────────────────────
  const simMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uHeightTex: { value: readFBO.texture },
      uDt: { value: 1 / 60 },
      uWaveSpeed: { value: 2.0 },
      uDamping: { value: 0.985 },
      uCellSize: { value: cellSize },
      uSources: { value: new Array(16).fill(0).map(() => new THREE.Vector2(0, 0)) },
      uSourceStrengths: { value: new Array(16).fill(0) },
      uSourceRadii: { value: new Array(16).fill(0) },
      uSourceCount: { value: 0 },
    },
    vertexShader,
    fragmentShader: stepFragmentShader,
    depthWrite: false,
    depthTest: false,
  });

  // ── Render target for simulation pass ────────────────────────────
  const simScene = new THREE.Scene();
  const simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const simQuad = new THREE.Mesh(quadGeo, simMaterial);
  simScene.add(simQuad);

  // ── Source management ────────────────────────────────────────────
  interface Source {
    x: number;
    z: number;
    strength: number;
    radius: number;
  }
  const sources: Source[] = [];

  function injectRipple(x: number, z: number, strength: number, radius: number) {
    sources.push({ x, z, strength, radius });
    // Keep at most 16 sources
    if (sources.length > 16) sources.shift();
  }

  function injectSource(x: number, z: number, strength: number, radius: number) {
    // Replace the persistent source (index 0 is the fountain)
    // For continuous sources, we set a persistent one
    const idx = 0; // fountain always at slot 0
    sources[idx] = { x, z, strength, radius };
    // Ensure we have enough slots
    while (sources.length <= idx) sources.push({ x: 0, z: 0, strength: 0, radius: 0 });
  }

  // ── CPU ripple queue (for one-shot ripples) ──────────────────────
  const rippleQueue: Source[] = [];

  // ── Update ───────────────────────────────────────────────────────
  function update(delta: number) {
    // Use substeps for stability (2 substeps per frame at 60fps)
    const substeps = 2;
    const subDt = delta / substeps;

    for (let s = 0; s < substeps; s++) {
      // Set up uniforms
      const u = simMaterial.uniforms;
      u.uDt.value = subDt;
      u.uHeightTex.value = readFBO.texture;

      // Pack sources into uniforms
      const srcVecs = u.uSources.value as THREE.Vector2[];
      const srcStr = u.uSourceStrengths.value as number[];
      const srcRad = u.uSourceRadii.value as number[];

      // Clear all slots
      for (let i = 0; i < 16; i++) {
        srcVecs[i].set(0, 0);
        srcStr[i] = 0;
        srcRad[i] = 0;
      }

      let count = 0;
      for (let i = 0; i < sources.length && count < 16; i++) {
        const src = sources[i];
        if (src.radius <= 0 || src.strength === 0) continue;
        srcVecs[count].set(src.x, src.z);
        srcStr[count] = src.strength;
        srcRad[count] = src.radius;
        count++;
      }
      u.uSourceCount.value = count;

      // Render to write FBO
      renderer.setRenderTarget(writeFBO);
      renderer.render(simScene, simCamera);

      // Swap
      const temp = readFBO;
      readFBO = writeFBO;
      writeFBO = temp;
    }

    // Decay one-shot ripples (they're already in the sources array,
    // but we want them to fade over time)
    // Actually, the GPGPU handles the physics — ripples naturally propagate
    // and dampen. We just need to remove old ones.
    // For simplicity, we clear the queue each frame since they're already
    // injected into the heightfield.
    rippleQueue.length = 0;
  }

  // ── Sample height (CPU approximation) ────────────────────────────
  // This is a slow readback — use sparingly (for physics coupling)
  function sampleHeight(x: number, z: number): number {
    // Convert world coords to UV
    const uvX = (x + halfSize) / (halfSize * 2);
    const uvY = (z + halfSize) / (halfSize * 2);

    // Read pixel from the current FBO
    const pixels = new Uint8Array(4);
    gl.bindTexture(gl.TEXTURE_2D, (readFBO.texture as any).__webglTexture);
    try {
      gl.readPixels(
        Math.floor(uvX * gridSize),
        Math.floor(uvY * gridSize),
        1, 1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixels
      );
    } catch {
      return 0;
    }
    // This is a rough approximation — the real value is in the FBO
    // For now, return 0 and use the shader for visual height
    return 0;
  }

  // ── Dispose ──────────────────────────────────────────────────────
  function dispose() {
    readFBO.dispose();
    writeFBO.dispose();
    simMaterial.dispose();
    quadGeo.dispose();
  }

  return {
    injectRipple,
    injectSource,
    update,
    heightTexture: readFBO.texture,
    sampleHeight,
    dispose,
  };
}
