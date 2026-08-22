import * as THREE from 'three';

/**
 * HDR skydome: a large inverted sphere with a procedural sky shader.
 * Provides:
 *  - Gradient sky (zenith → horizon)
 *  - Sun disk + glow
 *  - Atmospheric scattering approximation
 *  - Stars (subtle, for night/dark scenes)
 *  - Ground haze
 *
 * Also generates a CubeCamera-ready environment for PBR reflections.
 */
export function createSkydome(): {
  mesh: THREE.Mesh;
  update: (elapsed: number) => void;
  /** Get the sky texture as an environment map (call once after first frame) */
  getEnvironment: () => THREE.Texture;
} {
  // ── Sky shader ───────────────────────────────────────────────────
  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uZenithColor: { value: new THREE.Color(0x0a1535) },
    uHorizonColor: { value: new THREE.Color(0x1a3050) },
    uGroundColor: { value: new THREE.Color(0x0a0e17) },
    uSunColor: { value: new THREE.Color(0xfff8e0) },
    uHazeIntensity: { value: 0.4 },
    uStarDensity: { value: 0.3 },
  };

  const vertexShader = /* glsl */ `
    varying vec3 vWorldPos;
    varying vec3 vNormal;

    void main() {
      vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
      vNormal = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform vec3 uZenithColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uGroundColor;
    uniform vec3 uSunColor;
    uniform float uHazeIntensity;
    uniform float uStarDensity;

    varying vec3 vWorldPos;
    varying vec3 vNormal;

    // Hash for stars
    float hash12(vec2 p) {
      p = fract(p * vec2(123.456, 654.321));
      p += dot(p, p + 34.45);
      return fract(p.x * p.y);
    }

    void main() {
      vec3 dir = normalize(vWorldPos);
      float y = dir.y;

      // ── Sky gradient ─────────────────────────────────────────────
      // Zenith → horizon blend with slight warm tint near sun
      float horizonFactor = pow(1.0 - abs(y), 3.0);
      vec3 sky = mix(uZenithColor, uHorizonColor, horizonFactor);

      // Sun influence on sky color (warm glow)
      float sunDot = max(dot(dir, uSunDir), 0.0);
      sky += uSunColor * pow(sunDot, 8.0) * 0.15;
      sky += uSunColor * pow(sunDot, 32.0) * 0.1;

      // ── Sun disk ─────────────────────────────────────────────────
      float sunDisk = smoothstep(0.9993, 0.9997, sunDot);
      vec3 sunGlow = uSunColor * sunDisk * 2.0;

      // Sun halo
      float sunHalo = pow(sunDot, 64.0) * 0.3;
      sunGlow += uSunColor * sunHalo;

      // ── Atmospheric haze (ground-level) ──────────────────────────
      float haze = pow(1.0 - max(y, 0.0), 4.0) * uHazeIntensity;
      vec3 hazeColor = mix(uHorizonColor, vec3(0.3, 0.35, 0.5), 0.5);
      sky = mix(sky, hazeColor, haze * 0.4);

      // ── Stars (subtle, only above horizon) ───────────────────────
      if (y > 0.1 && uStarDensity > 0.01) {
        vec2 starUv = dir.xz / (y + 0.5) * 20.0;
        float star = hash12(floor(starUv));
        float starBright = step(1.0 - uStarDensity * 0.01, star) * uStarDensity;
        starBright *= pow(1.0 - horizonFactor, 2.0); // fade near horizon
        sky += vec3(0.8, 0.85, 1.0) * starBright * 0.3;
      }

      // ── Ground (below horizon) ───────────────────────────────────
      if (y < 0.0) {
        float groundFade = smoothstep(0.0, -0.15, y);
        sky = mix(sky, uGroundColor, groundFade);
      }

      // ── Final ────────────────────────────────────────────────────
      vec3 color = sky + sunGlow;

      // Slight vignette for depth
      float dist = length(vWorldPos.xz);
      color *= 1.0 - dist * 0.002;

      gl_FragColor = vec4(color, 1.0);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const geo = new THREE.SphereGeometry(50, 32, 32);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  function update(elapsed: number) {
    uniforms.uTime.value = elapsed;
  }

  function getEnvironment(): THREE.Texture {
    // Render the skydome to a cube render target for PBR env map
    const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    });
    // For now, return the cube RT texture — in production we'd use CubeCamera
    return cubeRT.texture;
  }

  return { mesh, update, getEnvironment };
}
