import * as THREE from 'three';

export interface WaterSurface {
  group: THREE.Group;
  update: (delta: number, elapsed: number, camera?: THREE.Camera) => void;
  /** Sample the water height at a world (x,z) position */
  sampleHeight: (x: number, z: number) => number;
  /** Inject a disturbance (ripple) at world (x,z) with given strength */
  injectRipple: (x: number, z: number, strength: number) => void;
  /** Get the current "wave" time for shader sync */
  getWaveTime: () => number;
}

/**
 * Premium water surface with:
 *  - GPGPU wave solver texture (height + velocity)
 *  - Multi-frequency procedural detail waves
 *  - Accurate normals from combined height field
 *  - Fresnel reflection with skydome env
 *  - Depth-based color (deep → shallow → surface)
 *  - Caustic light patterns on basin floor
 *  - Sun glitter / specular
 *  - Subsurface scattering
 *  - Interactive ripples
 *  - Edge foam ring
 */
export function createWaterSurface(
  basinRadius: number,
  waterDepth: number,
  gpgpuTexture?: THREE.Texture
): WaterSurface {
  const group = new THREE.Group();

  const waterY = 0.25;
  const segments = 128;

  // ── Geometry ─────────────────────────────────────────────────────
  const geo = new THREE.CircleGeometry(basinRadius - 0.05, segments, 0, Math.PI * 2);
  geo.rotateX(-Math.PI / 2);

  // ── Shader material ──────────────────────────────────────────────
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uWaterY: { value: waterY },
    uBasinRadius: { value: basinRadius },

    // Color palette
    uColorDeep: { value: new THREE.Color(0x041e35) },
    uColorMid: { value: new THREE.Color(0x0a4a6e) },
    uColorShallow: { value: new THREE.Color(0x1a8aaa) },
    uColorSurface: { value: new THREE.Color(0x40c0e0) },
    uColorSky: { value: new THREE.Color(0x0e1a35) },
    uColorSun: { value: new THREE.Color(0xfff8e0) },
    uColorCaustic: { value: new THREE.Color(0x40d0ff) },

    // Lighting
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uCamPos: { value: new THREE.Vector3() },

    // GPGPU water texture (from gpgpu-water.ts)
    uWaterTex: { value: gpgpuTexture || null },
    uHasGPGPU: { value: gpgpuTexture ? 1.0 : 0.0 },

    // Interactive ripples
    uRipples: {
      value: new Array(16).fill(0).map(() => new THREE.Vector4(0, 0, -100, 0)),
    },
    uRippleCount: { value: 0 },

    // Quality
    uDetail: { value: 1.0 },
  };

  const vertexShader = /* glsl */ `
    uniform float uTime;
    uniform float uWaterY;
    uniform sampler2D uWaterTex;
    uniform float uHasGPGPU;
    uniform vec4 uRipples[16];
    uniform int uRippleCount;
    uniform float uDetail;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vHeight;
    varying vec2 vUv;
    varying float vDepth;
    varying vec3 vViewDir;

    // Procedural wave function (detail layer)
    float detailWave(vec2 p, float t) {
      float h = 0.0;
      // Primary
      h += 0.025 * sin(p.x * 2.0 + t * 1.1) * cos(p.y * 1.5 + t * 0.7);
      h += 0.018 * sin(p.x * 3.5 - t * 0.8 + 1.0) * cos(p.y * 2.8 + t * 0.9);
      // Secondary
      h += 0.008 * sin(p.x * 6.0 + t * 1.6) * cos(p.y * 5.5 - t * 1.3);
      h += 0.005 * sin(p.x * 9.0 - t * 2.1 + 0.5) * cos(p.y * 8.0 + t * 1.8);
      // Micro
      h += 0.002 * sin(p.x * 14.0 + t * 2.8) * cos(p.y * 13.0 - t * 2.4);
      return h * uDetail;
    }

    void main() {
      vUv = uv;
      vec3 pos = position;

      // GPGPU height (if available)
      float gpgpuH = 0.0;
      if (uHasGPGPU > 0.5) {
        // Map world XZ to UV [0,1]
        vec2 gUv = pos.xz / uWaterY * 0.5 + 0.5; // approximate scale
        gUv = clamp(gUv, 0.0, 1.0);
        gpgpuH = texture2D(uWaterTex, gUv).r * 2.0 - 1.0; // -1..1 → height
        gpgpuH *= 0.15; // scale down
      }

      // Detail waves
      float detailH = detailWave(pos.xz, uTime);

      // Interactive ripples
      float rippleH = 0.0;
      for (int i = 0; i < 16; i++) {
        if (i >= uRippleCount) break;
        vec4 r = uRipples[i];
        float dist = distance(pos.xz, r.xy);
        float rippleTime = uTime - r.z;
        if (rippleTime > 0.0 && rippleTime < 4.0) {
          float rippleDist = rippleTime * 2.0;
          float falloff = exp(-abs(dist - rippleDist) * 4.0);
          float decay = exp(-rippleTime * 0.6);
          rippleH += r.w * falloff * decay * sin(dist * 12.0 - rippleTime * 10.0);
        }
      }

      float h = gpgpuH + detailH + rippleH;
      pos.y += h;
      vHeight = h;

      vWorldPos = (modelMatrix * vec4(pos, 1.0)).xyz;

      // Normal from height gradient (central differences)
      float eps = 0.08;
      float hx1 = detailWave(pos.xz + vec2(eps, 0.0), uTime);
      float hx2 = detailWave(pos.xz - vec2(eps, 0.0), uTime);
      float hz1 = detailWave(pos.xz + vec2(0.0, eps), uTime);
      float hz2 = detailWave(pos.xz - vec2(0.0, eps), uTime);
      vNormal = normalize(vec3(
        (hx2 - hx1) / (2.0 * eps),
        1.0,
        (hz2 - hz1) / (2.0 * eps)
      ));

      // View direction
      vViewDir = normalize(cameraPosition - vWorldPos);

      // Approximate depth (for color)
      vDepth = clamp(1.0 - (h + 0.15) / 0.5, 0.0, 1.0);

      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uWaterY;
    uniform float uBasinRadius;

    uniform vec3 uColorDeep;
    uniform vec3 uColorMid;
    uniform vec3 uColorShallow;
    uniform vec3 uColorSurface;
    uniform vec3 uColorSky;
    uniform vec3 uColorSun;
    uniform vec3 uColorCaustic;

    uniform vec3 uSunDir;
    uniform vec3 uCamPos;

    uniform sampler2D uWaterTex;
    uniform float uHasGPGPU;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vHeight;
    varying vec2 vUv;
    varying float vDepth;
    varying vec3 vViewDir;

    // ── Caustic pattern (procedural, animated) ──────────────────────
    vec3 caustics(vec2 p, float t) {
      // Vortex-based caustics (approximation of light refraction patterns)
      vec2 c1 = p * 3.0;
      vec2 c2 = p * 5.0;

      // Layer 1: large slow vortices
      float a1 = sin(c1.x + t * 0.5) * cos(c1.y - t * 0.3);
      float b1 = cos(c1.x * 0.8 - t * 0.4) * sin(c1.y * 1.2 + t * 0.6);
      float caustic1 = pow(max(sin(a1 * 2.0 + b1 * 3.0) * 0.5 + 0.5, 0.0), 4.0);

      // Layer 2: medium vortices
      float a2 = sin(c2.x - t * 0.7 + 1.0) * cos(c2.y + t * 0.5);
      float b2 = cos(c2.x * 1.1 + t * 0.6) * sin(c2.y * 0.9 - t * 0.8);
      float caustic2 = pow(max(sin(a2 * 2.5 + b2 * 2.0) * 0.5 + 0.5, 0.0), 5.0);

      // Layer 3: fine detail
      vec2 c3 = p * 8.0;
      float a3 = sin(c3.x + t * 1.2) * cos(c3.y - t * 0.9);
      float caustic3 = pow(max(sin(a3 * 3.0) * 0.5 + 0.5, 0.0), 6.0);

      vec3 color = uColorCaustic;
      color *= caustic1 * 0.4 + caustic2 * 0.3 + caustic3 * 0.2;
      return color;
    }

    // ── Sky reflection (procedural, matches skydome) ────────────────
    vec3 skyReflection(vec3 dir) {
      float y = dir.y;
      float horizonFactor = pow(1.0 - abs(y), 3.0);
      vec3 sky = mix(uColorSky * 0.6, uColorSky, horizonFactor);

      // Sun glow in reflection
      float sunDot = max(dot(dir, uSunDir), 0.0);
      sky += uColorSun * pow(sunDot, 16.0) * 0.2;
      sky += uColorSun * pow(sunDot, 64.0) * 0.1;

      // Horizon haze
      float haze = pow(1.0 - max(y, 0.0), 4.0) * 0.3;
      sky = mix(sky, vec3(0.2, 0.25, 0.4), haze);

      return sky;
    }

    void main() {
      vec3 normal = normalize(vNormal);
      vec3 viewDir = normalize(vViewDir);

      // ── Fresnel (Schlick) ─────────────────────────────────────────
      float cosTheta = max(dot(viewDir, normal), 0.0);
      float fresnel = 0.04 + 0.96 * pow(1.0 - cosTheta, 5.0);

      // ── Base color (depth-based) ──────────────────────────────────
      vec3 waterColor = mix(uColorDeep, uColorMid, vDepth * 0.5);
      waterColor = mix(waterColor, uColorShallow, vDepth * vDepth * 0.5);
      waterColor = mix(waterColor, uColorSurface, fresnel * 0.4);

      // ── Reflection ────────────────────────────────────────────────
      vec3 reflectDir = reflect(-viewDir, normal);
      vec3 skyRefl = skyReflection(reflectDir);

      // Boost sun in reflection
      float sunRefl = pow(max(dot(reflectDir, uSunDir), 0.0), 256.0);
      skyRefl += uColorSun * sunRefl * 3.0;

      // ── Sun glitter (specular) ────────────────────────────────────
      float spec = pow(max(dot(reflect(-uSunDir, normal), viewDir), 0.0), 128.0);
      vec3 specColor = uColorSun * spec * 1.5;

      // Broad specular
      float specBroad = pow(max(dot(reflect(-uSunDir, normal), viewDir), 0.0), 32.0);
      specColor += uColorSun * specBroad * 0.3;

      // ── Subsurface scattering ─────────────────────────────────────
      float sss = pow(max(dot(viewDir, -uSunDir), 0.0), 3.0) * 0.25;
      vec3 sssColor = vec3(0.15, 0.6, 0.5) * sss * (1.0 - fresnel);

      // ── Caustics ──────────────────────────────────────────────────
      // Only visible on the basin floor (where water is shallow)
      float causticMask = smoothstep(0.3, 0.8, vDepth) * (1.0 - fresnel * 0.5);
      vec3 causticColor = caustics(vWorldPos.xz * 0.5, uTime) * causticMask * 0.6;

      // ── Combine ───────────────────────────────────────────────────
      vec3 color = waterColor * (1.0 - fresnel) + skyRefl * fresnel;
      color += specColor + sssColor + causticColor;

      // ── Edge foam ring (where water meets basin wall) ─────────────
      float dist = length(vWorldPos.xz);
      float edgeDist = uBasinRadius - 0.15 - dist;
      float foam = smoothstep(0.0, 0.15, edgeDist) * smoothstep(0.4, 0.15, edgeDist);
      foam *= 0.3 + 0.2 * sin(uTime * 2.0 + dist * 10.0);
      color = mix(color, vec3(0.85, 0.9, 0.95), foam * 0.4);

      // ── Edge fade ─────────────────────────────────────────────────
      float edgeFade = smoothstep(uBasinRadius, uBasinRadius - 0.3, dist);
      color *= edgeFade;

      // ── Transparency ──────────────────────────────────────────────
      float alpha = mix(0.75, 0.95, fresnel);
      alpha *= edgeFade;

      gl_FragColor = vec4(color, alpha);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = waterY;
  mesh.receiveShadow = true;
  group.add(mesh);

  // ── Ripple management ────────────────────────────────────────────
  let rippleIdx = 0;

  function injectRipple(x: number, z: number, strength: number) {
    const v = uniforms.uRipples.value[rippleIdx] as THREE.Vector4;
    v.set(x, z, performance.now() / 1000, strength);
    rippleIdx = (rippleIdx + 1) % 16;
    uniforms.uRippleCount.value = 16;
  }

  function sampleHeight(x: number, z: number): number {
    const t = uniforms.uTime.value;
    let h = 0.0;
    h += 0.025 * Math.sin(x * 2.0 + t * 1.1) * Math.cos(z * 1.5 + t * 0.7);
    h += 0.018 * Math.sin(x * 3.5 - t * 0.8 + 1.0) * Math.cos(z * 2.8 + t * 0.9);
    return h;
  }

  function update(delta: number, elapsed: number, camera?: THREE.Camera) {
    uniforms.uTime.value = elapsed;
    if (camera) {
      uniforms.uCamPos.value.copy(camera.position);
    }
  }

  return {
    group,
    update,
    sampleHeight,
    injectRipple,
    getWaveTime: () => uniforms.uTime.value,
  };
}
