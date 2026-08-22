import * as THREE from 'three';

export interface WaterSurface {
  group: THREE.Group;
  update: (delta: number, elapsed: number) => void;
  /** Sample the water height at a world (x,z) position */
  sampleHeight: (x: number, z: number) => number;
  /** Inject a disturbance (ripple) at world (x,z) with given strength */
  injectRipple: (x: number, z: number, strength: number) => void;
  /** Get the current "wave" time for shader sync */
  getWaveTime: () => number;
}

/**
 * Water surface using a custom shader with:
 * - Procedural sine-wave ripples (multi-frequency)
 * - Interactive ripple injection (via uniform array)
 * - Fresnel reflection
 * - Subsurface scattering approximation
 * - Caustic light pattern on the floor
 */
export function createWaterSurface(basinRadius: number, waterDepth: number): WaterSurface {
  const group = new THREE.Group();

  const waterY = 0.25; // water surface height
  const segments = 96;

  // ── Geometry ─────────────────────────────────────────────────────
  const geo = new THREE.CircleGeometry(basinRadius - 0.1, segments, 0, Math.PI * 2);
  geo.rotateX(-Math.PI / 2);

  // ── Shader material ──────────────────────────────────────────────
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uWaterY: { value: waterY },
    uColorDeep: { value: new THREE.Color(0x0a2848) },
    uColorShallow: { value: new THREE.Color(0x1a6090) },
    uColorSurface: { value: new THREE.Color(0x3090c0) },
    uSkyColor: { value: new THREE.Color(0x1a2a50) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uCamPos: { value: new THREE.Vector3() },
    // Interactive ripples: up to 16, each = (x, z, time, strength)
    uRipples: { value: new Array(16).fill(0).map(() => new THREE.Vector4(0, 0, -100, 0)) },
    uRippleCount: { value: 0 },
  };

  const vertexShader = /* glsl */ `
    uniform float uTime;
    uniform float uWaterY;
    uniform vec4 uRipples[16];
    uniform int uRippleCount;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vHeight;
    varying vec2 vUv;

    // Simple wave function: sum of sines
    float waveHeight(vec2 p, float t) {
      float h = 0.0;
      // Primary waves
      h += 0.03 * sin(p.x * 2.0 + t * 1.2) * cos(p.y * 1.5 + t * 0.8);
      h += 0.02 * sin(p.x * 4.0 - t * 0.9 + 1.0) * cos(p.y * 3.0 + t * 1.1);
      // Secondary detail
      h += 0.01 * sin(p.x * 7.0 + t * 1.8) * cos(p.y * 6.0 - t * 1.4);
      // Micro detail
      h += 0.005 * sin(p.x * 12.0 - t * 2.5) * cos(p.y * 10.0 + t * 2.0);

      // Interactive ripples
      for (int i = 0; i < 16; i++) {
        if (i >= uRippleCount) break;
        vec4 r = uRipples[i];
        float dist = distance(p, r.xy);
        float rippleTime = t - r.z;
        if (rippleTime > 0.0 && rippleTime < 4.0) {
          float rippleDist = rippleTime * 2.5; // wave speed
          float falloff = exp(-abs(dist - rippleDist) * 3.0);
          float decay = exp(-rippleTime * 0.8);
          h += r.w * falloff * decay * sin(dist * 10.0 - rippleTime * 8.0);
        }
      }
      return h;
    }

    void main() {
      vUv = uv;
      vec3 pos = position;
      float h = waveHeight(pos.xz, uTime);
      pos.y += h;
      vHeight = h;
      vWorldPos = (modelMatrix * vec4(pos, 1.0)).xyz;

      // Approximate normal from wave gradient
      float eps = 0.1;
      float hx = waveHeight(pos.xz + vec2(eps, 0.0), uTime);
      float hz = waveHeight(pos.xz + vec2(0.0, eps), uTime);
      vNormal = normalize(vec3(h - hx, eps, h - hz));

      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uWaterY;
    uniform vec3 uColorDeep;
    uniform vec3 uColorShallow;
    uniform vec3 uColorSurface;
    uniform vec3 uSkyColor;
    uniform vec3 uSunDir;
    uniform vec3 uCamPos;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vHeight;
    varying vec2 vUv;

    void main() {
      vec3 viewDir = normalize(uCamPos - vWorldPos);
      vec3 normal = normalize(vNormal);

      // Fresnel
      float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(viewDir, normal), 0.0), 5.0);

      // Base color: blend by depth + height
      float depthFactor = clamp(vHeight * 5.0 + 0.5, 0.0, 1.0);
      vec3 waterColor = mix(uColorDeep, uColorShallow, depthFactor);
      waterColor = mix(waterColor, uColorSurface, fresnel * 0.3);

      // Reflection (approximate sky)
      vec3 reflectDir = reflect(-viewDir, normal);
      float skyRefl = pow(max(reflectDir.y, 0.0), 2.0);
      vec3 skyReflColor = mix(uSkyColor, vec3(0.6, 0.8, 1.0), skyRefl);

      // Sun glitter
      float sunDot = max(dot(reflectDir, uSunDir), 0.0);
      vec3 sunGlitter = vec3(1.0, 0.95, 0.8) * pow(sunDot, 200.0) * 2.0;

      // Subsurface scattering (light passing through water)
      float sss = pow(max(dot(viewDir, -uSunDir), 0.0), 3.0) * 0.3;
      vec3 sssColor = vec3(0.2, 0.7, 0.5) * sss;

      // Caustic pattern (simple procedural)
      float caustic = 0.0;
      vec2 cuv = vWorldPos.xz * 3.0;
      caustic += sin(cuv.x * 2.0 + uTime * 1.5) * cos(cuv.y * 2.5 - uTime * 1.2);
      caustic += sin(cuv.x * 4.0 - uTime * 2.0 + 1.0) * cos(cuv.y * 3.5 + uTime * 1.8);
      caustic = pow(max(caustic * 0.5 + 0.5, 0.0), 3.0) * 0.15;
      vec3 causticColor = vec3(0.4, 0.8, 1.0) * caustic;

      // Specular
      float spec = pow(max(dot(reflect(-uSunDir, normal), viewDir), 0.0), 80.0);
      vec3 specColor = vec3(1.0) * spec * 0.8;

      // Combine
      vec3 color = waterColor * (1.0 - fresnel) + skyReflColor * fresnel;
      color += sunGlitter + sssColor + causticColor + specColor;

      // Edge fade (soft boundary at basin wall)
      float dist = length(vWorldPos.xz);
      float edgeFade = smoothstep(5.0, 4.7, dist);
      color *= edgeFade;

      // Transparency
      float alpha = mix(0.7, 0.92, fresnel);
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
  const rippleTimes: number[] = new Array(16).fill(-100);

  function injectRipple(x: number, z: number, strength: number) {
    const v = uniforms.uRipples.value[rippleIdx] as THREE.Vector4;
    v.set(x, z, performance.now() / 1000, strength);
    rippleIdx = (rippleIdx + 1) % 16;
    uniforms.uRippleCount.value = 16; // shader iterates all 16, skips stale ones
  }

  function sampleHeight(x: number, z: number): number {
    // Approximate: just return the wave time-based estimate
    // For real physics coupling, this reads from the GPGPU texture
    const t = uniforms.uTime.value;
    let h = 0.0;
    h += 0.03 * Math.sin(x * 2.0 + t * 1.2) * Math.cos(z * 1.5 + t * 0.8);
    h += 0.02 * Math.sin(x * 4.0 - t * 0.9 + 1.0) * Math.cos(z * 3.0 + t * 1.1);
    return h;
  }

  function update(delta: number, elapsed: number) {
    uniforms.uTime.value = elapsed;
    uniforms.uCamPos.value.copy((mesh.parent?.parent ? mesh.parent : mesh).getWorldPosition(new THREE.Vector3()));
    // Use camera position from the scene
    // (set by main loop via a reference — for now, approximate)
  }

  return {
    group,
    update,
    sampleHeight,
    injectRipple,
    getWaveTime: () => uniforms.uTime.value,
  };
}
