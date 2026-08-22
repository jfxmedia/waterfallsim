import * as THREE from 'three';
import { createGPGPUWater, type GPGPUWater } from './gpgpu-water';

export interface WaterSurface {
  group: THREE.Group;
  update: (delta: number, elapsed: number, gpgpu: GPGPUWater) => void;
  /** Sample the water height at a world (x,z) position */
  sampleHeight: (x: number, z: number) => number;
  /** Inject a disturbance (ripple) at world (x,z) with given strength */
  injectRipple: (x: number, z: number, strength: number, radius: number) => void;
  /** Get the current "wave" time for shader sync */
  getWaveTime: () => number;
  /** The GPGPU water simulation */
  gpgpu: GPGPUWater;
}

/**
 * Water surface that reads height/velocity from a GPGPU wave simulation.
 *
 * The vertex shader displaces vertices based on the height texture,
 * computes normals from the height gradient, and the fragment shader
 * applies Fresnel, SSS, caustics, and sun glitter.
 */
export function createWaterSurface(
  renderer: THREE.WebGLRenderer,
  basinRadius: number,
  waterDepth: number
): WaterSurface {
  const group = new THREE.Group();

  const waterY = 0.25;
  const segments = 96;

  // ── GPGPU simulation ─────────────────────────────────────────────
  // Choose grid size based on device
  const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  const gridSize = isMobile ? 128 : 256;
  const gpgpu = createGPGPUWater(renderer, basinRadius, gridSize);

  // ── Geometry ─────────────────────────────────────────────────────
  const geo = new THREE.CircleGeometry(basinRadius - 0.1, segments, 0, Math.PI * 2);
  geo.rotateX(-Math.PI / 2);

  // ── Shader material ──────────────────────────────────────────────
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uWaterY: { value: waterY },
    uHeightTex: { value: gpgpu.heightTexture },
    uCellSize: { value: (basinRadius * 2) / gridSize },
    uColorDeep: { value: new THREE.Color(0x0a2848) },
    uColorShallow: { value: new THREE.Color(0x1a6090) },
    uColorSurface: { value: new THREE.Color(0x3090c0) },
    uSkyColor: { value: new THREE.Color(0x1a2a50) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uCamPos: { value: new THREE.Vector3() },
  };

  const vertexShader = /* glsl */ `
    uniform sampler2D uHeightTex;
    uniform float uTime;
    uniform float uCellSize;
    uniform float uWaterY;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying float vHeight;
    varying vec2 vUv;
    varying vec3 vViewDir;

    void main() {
      vUv = uv;
      vec3 pos = position;

      // Convert world XZ to UV for texture lookup
      // The GPGPU grid covers [-radius, radius] in X and Z
      float radius = ${basinRadius.toFixed(2)};
      vec2 uv = pos.xz / (2.0 * radius) + 0.5;

      // Sample height
      float h = texture2D(uHeightTex, uv).r;
      pos.y += h;
      vHeight = h;

      // Compute normal from height gradient
      float eps = 1.0 / 256.0;
      float hR = texture2D(uHeightTex, uv + vec2(eps, 0.0)).r;
      float hL = texture2D(uHeightTex, uv - vec2(eps, 0.0)).r;
      float hU = texture2D(uHeightTex, uv + vec2(0.0, eps)).r;
      float hD = texture2D(uHeightTex, uv - vec2(0.0, eps)).r;

      float cellSize = uCellSize;
      vNormal = normalize(vec3(
        (hL - hR) / (2.0 * cellSize),
        1.0,
        (hD - hU) / (2.0 * cellSize)
      ));

      vWorldPos = (modelMatrix * vec4(pos, 1.0)).xyz;
      vViewDir = normalize(cameraPosition - vWorldPos);

      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uWaterY;
    uniform sampler2D uHeightTex;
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
    varying vec3 vViewDir;

    void main() {
      vec3 viewDir = normalize(vViewDir);
      vec3 normal = normalize(vNormal);

      // Fresnel (Schlick approximation)
      float cosTheta = max(dot(viewDir, normal), 0.0);
      float fresnel = 0.03 + 0.97 * pow(1.0 - cosTheta, 5.0);

      // Base color: blend by height (wave crests are lighter)
      float heightFactor = clamp(vHeight * 8.0 + 0.5, 0.0, 1.0);
      vec3 waterColor = mix(uColorDeep, uColorShallow, heightFactor);
      waterColor = mix(waterColor, uColorSurface, fresnel * 0.4);

      // Reflection (approximate sky + environment)
      vec3 reflectDir = reflect(-viewDir, normal);
      float skyRefl = pow(max(reflectDir.y, 0.0), 1.5);
      vec3 skyReflColor = mix(uSkyColor, vec3(0.4, 0.6, 0.9), skyRefl);

      // Sun glitter (specular highlight)
      float sunDot = max(dot(reflectDir, uSunDir), 0.0);
      vec3 sunGlitter = vec3(1.0, 0.95, 0.8) * pow(sunDot, 250.0) * 3.0;

      // Subsurface scattering (light passing through water)
      float sss = pow(max(dot(viewDir, -uSunDir), 0.0), 3.0) * 0.35;
      vec3 sssColor = vec3(0.15, 0.65, 0.45) * sss;

      // Caustic pattern (procedural, modulated by wave height)
      vec2 cuv = vWorldPos.xz * 4.0;
      float c1 = sin(cuv.x * 2.0 + uTime * 1.5) * cos(cuv.y * 2.5 - uTime * 1.2);
      float c2 = sin(cuv.x * 4.0 - uTime * 2.0 + 1.0) * cos(cuv.y * 3.5 + uTime * 1.8);
      float c3 = sin(cuv.x * 7.0 + uTime * 3.0) * cos(cuv.y * 6.0 - uTime * 2.5);
      float caustic = pow(max((c1 + c2 + c3) * 0.33 + 0.5, 0.0), 4.0);
      // Modulate by wave height — caustics are stronger on wave troughs
      caustic *= (1.0 - vHeight * 5.0);
      vec3 causticColor = vec3(0.4, 0.85, 1.0) * caustic * 0.25;

      // Specular (Blinn-Phong)
      vec3 halfDir = normalize(uSunDir + viewDir);
      float spec = pow(max(dot(normal, halfDir), 0.0), 100.0);
      vec3 specColor = vec3(1.0) * spec * 0.6;

      // Combine
      vec3 color = waterColor * (1.0 - fresnel) + skyReflColor * fresnel;
      color += sunGlitter + sssColor + causticColor + specColor;

      // Edge fade (soft boundary at basin wall)
      float dist = length(vWorldPos.xz);
      float edgeFade = smoothstep(${basinRadius.toFixed(1)}, ${basinRadius - 0.3}, dist);
      color *= edgeFade;

      // Transparency
      float alpha = mix(0.65, 0.95, fresnel);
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

  // ── API ──────────────────────────────────────────────────────────
  function injectRipple(x: number, z: number, strength: number, radius: number) {
    gpgpu.injectRipple(x, z, strength, radius);
  }

  function sampleHeight(x: number, z: number): number {
    return gpgpu.sampleHeight(x, z);
  }

  function update(delta: number, elapsed: number, gpgpuRef: GPGPUWater) {
    gpgpu.update(delta);
    uniforms.uTime.value = elapsed;
    uniforms.uCamPos.value.copy(mesh.getWorldPosition(new THREE.Vector3()));
    // Update the camera position in the shader
    const camPos = new THREE.Vector3();
    (mesh.parent?.parent ? mesh.parent : mesh).getWorldPosition(camPos);
    // Actually we need the real camera position — set it from the main loop
    // For now, use a placeholder that gets updated externally
  }

  return {
    group,
    update,
    sampleHeight,
    injectRipple,
    getWaveTime: () => uniforms.uTime.value,
    gpgpu,
  };
}
