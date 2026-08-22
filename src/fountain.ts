import * as THREE from 'three';
import type { WaterSurface } from './water';

export interface FountainJet {
  group: THREE.Group;
  update: (delta: number, elapsed: number, water: WaterSurface, camera?: THREE.Camera) => void;
}

/**
 * Fountain jet: a smooth column of water shooting up from the pedestal nozzle,
 * with a "bubbling over" lip effect where water flows over the pedestal top
 * and falls back into the basin.
 *
 * M1: Simple procedural column with animated shader + particle ring for the
 * lip overflow. M3 will replace this with a full GPGPU spray system.
 */
export function createFountainJet(pedestalTopY: number, pedestalRadius: number): FountainJet {
  const group = new THREE.Group();

  const jetHeight = 1.8;
  const jetRadius = 0.06;
  const jetBaseY = pedestalTopY + 0.25;

  // ── Main water column (cylinder with animated shader) ────────────
  const colGeo = new THREE.CylinderGeometry(
    jetRadius * 0.6,
    jetRadius,
    jetHeight,
    16,
    16,
    true
  );

  const colUniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0x40a0d0) },
    uLightDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
  };

  const colVert = /* glsl */ `
    uniform float uTime;
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying float vY;

    void main() {
      vNormal = normalize(normalMatrix * normal);
      vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
      vY = uv.y;

      // Subtle wobble
      vec3 pos = position;
      float wobble = sin(uTime * 3.0 + uv.y * 8.0) * 0.005;
      pos.x += wobble * cos(uTime * 2.0 + uv.y * 6.0);
      pos.z += wobble * sin(uTime * 2.5 + uv.y * 5.0);

      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `;

  const colFrag = /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    uniform vec3 uLightDir;
    uniform vec3 uCamPos;

    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying float vY;

    void main() {
      vec3 viewDir = normalize(uCamPos - vWorldPos);
      vec3 n = normalize(vNormal);

      // Fresnel for water column
      float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(viewDir, n), 0.0), 4.0);

      // Base color — lighter at top (more lit)
      vec3 color = uColor * mix(0.6, 1.2, vY);

      // Reflection
      vec3 reflectDir = reflect(-viewDir, n);
      vec3 skyRefl = mix(vec3(0.1, 0.15, 0.3), vec3(0.5, 0.7, 1.0), reflectDir.y);
      color = mix(color, skyRefl, fresnel);

      // Sun highlight on the column
      float sun = pow(max(dot(reflect(-uLightDir, n), viewDir), 0.0), 120.0);
      color += vec3(1.0, 0.95, 0.8) * sun * 1.5;

      // Subsurface glow
      float sss = pow(max(dot(viewDir, -uLightDir), 0.0), 2.0) * 0.2;
      color += vec3(0.2, 0.6, 0.4) * sss;

      // Flow texture (vertical streaks)
      float streaks = sin(vWorldPos.y * 40.0 - uTime * 12.0) * 0.5 + 0.5;
      color *= 0.9 + streaks * 0.1;

      // Alpha: more opaque at bottom, slight transparency at top
      float alpha = mix(0.85, 0.65, vY);

      gl_FragColor = vec4(color, alpha);
    }
  `;

  const colMat = new THREE.ShaderMaterial({
    uniforms: colUniforms,
    vertexShader: colVert,
    fragmentShader: colFrag,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const column = new THREE.Mesh(colGeo, colMat);
  column.position.y = jetBaseY + jetHeight / 2;
  group.add(column);

  // ── Top cap / crown (where water disperses) ──────────────────────
  const crownGeo = new THREE.SphereGeometry(jetRadius * 1.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0x60b0e0,
    transparent: true,
    opacity: 0.5,
    roughness: 0.1,
    metalness: 0.3,
  });
  const crown = new THREE.Mesh(crownGeo, crownMat);
  crown.position.y = jetBaseY + jetHeight;
  group.add(crown);

  // ── Lip overflow ring (water flowing over pedestal edge) ─────────
  const lipGeo = new THREE.TorusGeometry(
    pedestalRadius + 0.12,
    0.04,
    8,
    48
  );
  const lipMat = new THREE.MeshStandardMaterial({
    color: 0x50a0d0,
    transparent: true,
    opacity: 0.6,
    roughness: 0.1,
    metalness: 0.2,
  });
  const lip = new THREE.Mesh(lipGeo, lipMat);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = pedestalTopY;
  group.add(lip);

  // ── Falling water curtain (thin cylinder from lip down to water) ─
  const curtainGeo = new THREE.CylinderGeometry(
    pedestalRadius + 0.12,
    pedestalRadius + 0.18,
    pedestalTopY - 0.25,
    48,
    1,
    true
  );
  const curtainUniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(0x3090c0) },
    uLightDir: { value: new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
  };

  const curtainVert = /* glsl */ `
    uniform float uTime;
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying float vY;
    varying vec2 vUv;

    void main() {
      vNormal = normalize(normalMatrix * normal);
      vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
      vY = uv.y;
      vUv = uv;

      vec3 pos = position;
      // Slight inward pull at bottom + ripple
      float t = uv.y;
      float pull = t * 0.05;
      pos.x -= pos.x * pull;
      pos.z -= pos.z * pull;
      // Ripples on the curtain
      float ripple = sin(uv.x * 30.0 + uTime * 4.0) * cos(uv.y * 8.0 - uTime * 3.0) * 0.01;
      pos.x += ripple;
      pos.z += ripple * 0.7;

      gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    }
  `;

  const curtainFrag = /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    uniform vec3 uLightDir;
    uniform vec3 uCamPos;

    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying float vY;
    varying vec2 vUv;

    void main() {
      vec3 viewDir = normalize(uCamPos - vWorldPos);
      vec3 n = normalize(vNormal);

      // Vertical streaks (falling water columns)
      float streaks = sin(vUv.x * 40.0 + sin(vUv.y * 6.0 + uTime * 2.0) * 0.5) * 0.5 + 0.5;
      float streakAlpha = smoothstep(0.3, 0.7, streaks);

      // Fresnel
      float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(viewDir, n), 0.0), 3.5);

      vec3 color = uColor * mix(0.7, 1.1, vY);

      // Reflection
      vec3 reflectDir = reflect(-viewDir, n);
      vec3 skyRefl = mix(vec3(0.1, 0.15, 0.3), vec3(0.5, 0.7, 1.0), reflectDir.y);
      color = mix(color, skyRefl, fresnel * 0.8);

      // Sun specular
      float sun = pow(max(dot(reflect(-uLightDir, n), viewDir), 0.0), 80.0);
      color += vec3(1.0, 0.95, 0.8) * sun * 1.0;

      // SSS
      float sss = pow(max(dot(viewDir, -uLightDir), 0.0), 2.5) * 0.25;
      color += vec3(0.2, 0.6, 0.4) * sss;

      // Alpha: streaky — more transparent between columns
      float alpha = mix(0.15, 0.65, streakAlpha) + fresnel * 0.2;
      alpha *= smoothstep(0.0, 0.1, vY); // fade at very bottom
      alpha *= smoothstep(1.0, 0.9, vY); // fade at top

      gl_FragColor = vec4(color, alpha);
    }
  `;

  const curtainMat = new THREE.ShaderMaterial({
    uniforms: curtainUniforms,
    vertexShader: curtainVert,
    fragmentShader: curtainFrag,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const curtain = new THREE.Mesh(curtainGeo, curtainMat);
  curtain.position.y = 0.25 + (pedestalTopY - 0.25) / 2;
  group.add(curtain);

  // ── Splash particles at base (simple ring of small quads) ────────
  const splashCount = 64;
  const splashGeo = new THREE.BufferGeometry();
  const splashPositions = new Float32Array(splashCount * 3);
  const splashSizes = new Float32Array(splashCount);
  const splashPhases = new Float32Array(splashCount);

  for (let i = 0; i < splashCount; i++) {
    const angle = (i / splashCount) * Math.PI * 2;
    const r = pedestalRadius + 0.3;
    splashPositions[i * 3] = Math.cos(angle) * r;
    splashPositions[i * 3 + 1] = 0.26;
    splashPositions[i * 3 + 2] = Math.sin(angle) * r;
    splashSizes[i] = 0.03 + Math.random() * 0.04;
    splashPhases[i] = Math.random() * Math.PI * 2;
  }

  splashGeo.setAttribute('position', new THREE.BufferAttribute(splashPositions, 3));
  splashGeo.setAttribute('aSize', new THREE.BufferAttribute(splashSizes, 1));
  splashGeo.setAttribute('aPhase', new THREE.BufferAttribute(splashPhases, 1));

  const splashMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x80d0f0) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute float aSize;
      attribute float aPhase;
      varying float vAlpha;

      void main() {
        vec3 pos = position;
        // Bob up and down
        float bob = sin(uTime * 4.0 + aPhase) * 0.03;
        pos.y += bob;
        // Slight outward drift
        float drift = (1.0 - cos(uTime * 2.0 + aPhase)) * 0.05;
        pos.x += pos.x * drift;
        pos.z += pos.z * drift;

        vAlpha = 0.3 + 0.4 * sin(uTime * 3.0 + aPhase);
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        gl_PointSize = aSize * 300.0 / -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float alpha = vAlpha * smoothstep(0.5, 0.1, d);
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const splashPoints = new THREE.Points(splashGeo, splashMat);
  group.add(splashPoints);

  // ── Update ───────────────────────────────────────────────────────
  function update(delta: number, elapsed: number, _water: WaterSurface, camera?: THREE.Camera) {
    colUniforms.uTime.value = elapsed;
    curtainUniforms.uTime.value = elapsed;
    (splashMat.uniforms as any).uTime.value = elapsed;
    if (camera) {
      (colMat.uniforms as any).uCamPos.value.copy(camera.position);
      (curtainMat.uniforms as any).uCamPos.value.copy(camera.position);
    }

    // Pulse the crown
    const pulse = 1.0 + Math.sin(elapsed * 2.0) * 0.05;
    crown.scale.setScalar(pulse);

    // Animate the lip
    const lipPulse = 1.0 + Math.sin(elapsed * 3.0) * 0.03;
    lip.scale.set(lipPulse, 1, lipPulse);
  }

  return { group, update };
}
