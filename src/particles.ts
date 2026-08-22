import * as THREE from 'three';

export interface ParticleSystem {
  /** Update the particle simulation (call once per frame) */
  update: (delta: number, elapsed: number, camera: THREE.Camera) => void;
  /** The Points mesh for rendering */
  points: THREE.Points;
  /** Foam plane mesh */
  foamMesh: THREE.Mesh;
  /** Inject a burst of particles at a world position */
  injectBurst: (x: number, y: number, z: number, count: number, spread: number, upward: number) => void;
  /** Continuous emission rate (particles per second) */
  setEmissionRate: (rate: number) => void;
  /** Dispose GPU resources */
  dispose: () => void;
}

/**
 * GPGPU particle system for spray droplets, foam, and bubbles.
 *
 * Uses WebGL2 FBO ping-pong for particle state:
 *   Position texture: R=x, G=y, B=z, A=life
 *   Velocity texture: R=vx, G=vy, B=vz, A=type (0=spray, 1=foam, 2=bubble)
 *
 * Particle physics:
 *   - Gravity: -9.8 m/s²
 *   - Drag: proportional to velocity
 *   - Basin wall collision: reflect velocity, dampen
 *   - Water surface collision: kill spray, convert to foam
 *   - Foam: settles on surface, decays over time
 *   - Bubbles: rise slowly, pop at surface
 */
export function createParticleSystem(
  renderer: THREE.WebGLRenderer,
  basinRadius: number,
  waterY: number,
  particleCount: number = 50000
): ParticleSystem {
  const texWidth = Math.ceil(Math.sqrt(particleCount));
  const texHeight = Math.ceil(particleCount / texWidth);

  // ── DataTextures for initial state ─────────────────────────────────
  const posData = new Float32Array(texWidth * texHeight * 4);
  const velData = new Float32Array(texWidth * texHeight * 4);
  for (let i = 0; i < particleCount; i++) {
    posData[i * 4] = 0;
    posData[i * 4 + 1] = -100;
    posData[i * 4 + 2] = 0;
    posData[i * 4 + 3] = 0;
    velData[i * 4] = 0;
    velData[i * 4 + 1] = 0;
    velData[i * 4 + 2] = 0;
    velData[i * 4 + 3] = 0;
  }

  function makeDataTexture(data: Float32Array): THREE.DataTexture {
    const tex = new THREE.DataTexture(data, texWidth, texHeight, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  function makeFBO(): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(texWidth, texHeight, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });
  }

  // Initialize FBOs by rendering the DataTextures into them
  let posRead = makeFBO();
  let posWrite = makeFBO();
  let velRead = makeFBO();
  let velWrite = makeFBO();

  // Upload initial data
  const initMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: null } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
    fragmentShader: `uniform sampler2D uTex; varying vec2 vUv; void main(){ gl_FragColor=texture2D(uTex,vUv); }`,
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const initScene = new THREE.Scene();
  const initCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const initQuad = new THREE.Mesh(quadGeo, initMat);
  initScene.add(initQuad);

  // Upload pos data
  const posInitTex = makeDataTexture(posData);
  initMat.uniforms.uTex.value = posInitTex;
  renderer.setRenderTarget(posRead);
  renderer.render(initScene, initCam);
  posInitTex.dispose();

  const velInitTex = makeDataTexture(velData);
  initMat.uniforms.uTex.value = velInitTex;
  renderer.setRenderTarget(velRead);
  renderer.render(initScene, initCam);
  velInitTex.dispose();
  initMat.dispose();

  renderer.setRenderTarget(null);

  // ── Shaders ──────────────────────────────────────────────────────
  const simVertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  // Physics update shader
  const updateFragmentShader = /* glsl */ `
    precision highp float;

    uniform sampler2D uPosTex;
    uniform sampler2D uVelTex;
    uniform float uDt;
    uniform float uGravity;
    uniform float uDrag;
    uniform float uWaterY;
    uniform float uBasinRadius;

    varying vec2 vUv;

    void main() {
      vec4 pos = texture2D(uPosTex, vUv);
      vec4 vel = texture2D(uVelTex, vUv);

      if (pos.a <= 0.0) {
        gl_FragColor = vec4(0.0, -100.0, 0.0, 0.0);
        return;
      }

      float type = vel.a;

      // Gravity
      if (type < 0.5) {
        vel.y += uGravity * uDt;
      } else if (type > 1.5) {
        vel.y -= uGravity * 0.1 * uDt;
      }

      // Drag
      vel.xyz *= (1.0 - uDrag * uDt);

      // Update position
      pos.xyz += vel.xyz * uDt;

      // Life decay
      pos.a -= uDt * (type > 1.5 ? 0.3 : 0.5);

      // Basin wall collision
      float dist = length(pos.xz);
      if (dist > uBasinRadius - 0.1) {
        vec2 dir = normalize(pos.xz);
        pos.xz = dir * (uBasinRadius - 0.1);
        vec3 n = vec3(dir, 0.0);
        vel.xyz -= 1.5 * dot(vel.xyz, n) * n;
        vel.xyz *= 0.5;
      }

      // Water surface collision: spray → foam
      if (pos.y <= uWaterY && type < 0.5) {
        pos.y = uWaterY + 0.01;
        vel.xyz *= 0.1;
        vel.a = 1.0;
        pos.a = 0.5;
      }

      // Foam settles
      if (type > 0.5 && type < 1.5) {
        if (pos.y < uWaterY + 0.02) {
          pos.y = uWaterY + 0.02;
          vel.y = 0.0;
        }
      }

      // Bubbles pop at surface
      if (type > 1.5 && pos.y >= uWaterY + 0.05) {
        pos.a = 0.0;
      }

      // Kill if below basin floor
      if (pos.y < -1.0) {
        pos.a = 0.0;
      }

      gl_FragColor = pos;
    }
  `;

  // Velocity update (runs after position update, reads updated pos)
  const velUpdateFragmentShader = /* glsl */ `
    precision highp float;

    uniform sampler2D uPosTex;
    uniform sampler2D uVelTex;
    uniform float uWaterY;

    varying vec2 vUv;

    void main() {
      vec4 pos = texture2D(uPosTex, vUv);
      vec4 vel = texture2D(uVelTex, vUv);

      if (pos.a <= 0.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
        return;
      }

      // Spray hitting water → foam (set type)
      if (vel.a < 0.5 && pos.y <= uWaterY + 0.02) {
        vel.a = 1.0;
      }

      // Foam: zero out velocity once settled
      if (vel.a > 0.5 && vel.a < 1.5 && pos.y <= uWaterY + 0.03) {
        vel.xyz *= 0.5;
      }

      gl_FragColor = vel;
    }
  `;

  // ── Emission shader ──────────────────────────────────────────────
  const emitFragmentShader = /* glsl */ `
    precision highp float;

    uniform sampler2D uPosTex;
    uniform sampler2D uVelTex;
    uniform float uTime;
    uniform vec4 uEmitPos;
    uniform float uEmitRadius;
    uniform float uEmitUpward;
    uniform float uEmitSpread;
    uniform int uEmitCount;

    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec4 pos = texture2D(uPosTex, vUv);
      vec4 vel = texture2D(uVelTex, vUv);

      if (pos.a > 0.0) {
        gl_FragColor = pos;
        return;
      }

      int idx = int(vUv.y * ${texHeight}.0) * ${texWidth} + int(vUv.x * ${texWidth}.0);
      float hash = rand(vec2(float(idx), uTime * 100.0));

      float emitProb = float(uEmitCount) / ${particleCount}.0;
      if (hash < emitProb) {
        float angle = hash * 6.2832;
        float r = rand(vec2(hash, float(idx))) * uEmitRadius;
        pos.x = uEmitPos.x + cos(angle) * r;
        pos.y = uEmitPos.y;
        pos.z = uEmitPos.z + sin(angle) * r;
        pos.a = 1.0;

        vel.x = (rand(vec2(float(idx), 1.0)) - 0.5) * uEmitSpread;
        vel.y = uEmitUpward + rand(vec2(float(idx), 2.0)) * uEmitSpread * 0.5;
        vel.z = (rand(vec2(float(idx), 3.0)) - 0.5) * uEmitSpread;
        vel.a = uEmitPos.w;
      }

      gl_FragColor = pos;
    }
  `;

  // ── Sim materials ───────────────────────────────────────────────
  const updateMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uPosTex: { value: posRead.texture },
      uVelTex: { value: velRead.texture },
      uDt: { value: 1 / 60 },
      uGravity: { value: -9.8 },
      uDrag: { value: 0.5 },
      uWaterY: { value: waterY },
      uBasinRadius: { value: basinRadius },
    },
    vertexShader: simVertexShader,
    fragmentShader: updateFragmentShader,
    depthWrite: false,
    depthTest: false,
  });

  const velUpdateMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uPosTex: { value: posRead.texture },
      uVelTex: { value: velRead.texture },
      uWaterY: { value: waterY },
    },
    vertexShader: simVertexShader,
    fragmentShader: velUpdateFragmentShader,
    depthWrite: false,
    depthTest: false,
  });

  const emitMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uPosTex: { value: posRead.texture },
      uVelTex: { value: velRead.texture },
      uTime: { value: 0 },
      uEmitPos: { value: new THREE.Vector4(0, 0, 0, 0) },
      uEmitRadius: { value: 0.3 },
      uEmitUpward: { value: 3.0 },
      uEmitSpread: { value: 1.0 },
      uEmitCount: { value: 100 },
    },
    vertexShader: simVertexShader,
    fragmentShader: emitFragmentShader,
    depthWrite: false,
    depthTest: false,
  });

  const simScene = new THREE.Scene();
  const simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const simQuad = new THREE.Mesh(quadGeo, updateMaterial);
  simScene.add(simQuad);

  // ── Points rendering ────────────────────────────────────────────
  const renderGeo = new THREE.BufferGeometry();
  // Minimum vertex attribute so Three.js doesn't complain
  renderGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
  renderGeo.setDrawRange(0, 0); // we'll use gl_VertexID

  const pointMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uPosTex: { value: posRead.texture },
      uVelTex: { value: velRead.texture },
      uTexSize: { value: new THREE.Vector2(texWidth, texHeight) },
      uParticleCount: { value: particleCount },
      uCamPos: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      uniform sampler2D uPosTex;
      uniform sampler2D uVelTex;
      uniform vec2 uTexSize;
      uniform int uParticleCount;
      uniform vec3 uCamPos;

      varying float vLife;
      varying float vType;

      void main() {
        int idx = int(gl_VertexID);
        if (idx >= uParticleCount) {
          gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
          gl_PointSize = 0.0;
          return;
        }

        vec2 uv = vec2(
          (float(idx) + 0.5) / uTexSize.x,
          (floor(float(idx) / uTexSize.x) + 0.5) / uTexSize.y
        );

        vec4 pos = texture2D(uPosTex, uv);
        vec4 vel = texture2D(uVelTex, uv);

        if (pos.a <= 0.0) {
          gl_Position = vec4(0.0, 0.0, -10.0, 1.0);
          gl_PointSize = 0.0;
          return;
        }

        vLife = pos.a;
        vType = vel.a;

        vec3 viewDir = uCamPos - pos.xyz;
        float dist = length(viewDir);
        float size = mix(2.0, 8.0, pos.a) / dist * 10.0;
        if (vel.a > 1.5) size *= 0.5;
        if (vel.a > 0.5 && vel.a < 1.5) size *= 0.3;
        gl_PointSize = max(size, 1.0);

        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos.xyz, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vLife;
      varying float vType;

      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;

        float alpha = smoothstep(0.5, 0.1, d) * vLife;

        if (vType < 0.5) {
          vec3 color = vec3(0.6, 0.85, 1.0);
          color += vec3(0.3, 0.3, 0.3) * smoothstep(0.3, 0.0, d);
          gl_FragColor = vec4(color, alpha * 0.8);
        } else if (vType < 1.5) {
          vec3 color = vec3(0.9, 0.95, 1.0);
          gl_FragColor = vec4(color, alpha * 0.6);
        } else {
          vec3 color = vec3(0.7, 0.9, 1.0);
          float fresnel = smoothstep(0.3, 0.5, d);
          gl_FragColor = vec4(color, alpha * fresnel * 0.5);
        }
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(renderGeo, pointMaterial);
  points.frustumCulled = false;

  // ── Foam accumulation plane ──────────────────────────────────────
  const foamGeo = new THREE.CircleGeometry(basinRadius - 0.1, 64);
  foamGeo.rotateX(-Math.PI / 2);

  const foamMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uPosTex: { value: posRead.texture },
      uTexSize: { value: new THREE.Vector2(texWidth, texHeight) },
      uParticleCount: { value: particleCount },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPosTex;
      uniform vec2 uTexSize;
      uniform int uParticleCount;
      varying vec3 vWorldPos;

      void main() {
        float foamDensity = 0.0;
        for (int i = 0; i < 10; i++) {
          int idx = int(float(i) * ${particleCount} / 10.0);
          vec2 uv = vec2(
            (float(idx) + 0.5) / uTexSize.x,
            (floor(float(idx) / uTexSize.x) + 0.5) / uTexSize.y
          );
          vec4 p = texture2D(uPosTex, uv);
          if (p.a > 0.5 && p.a < 1.5) {
            float dist = distance(vWorldPos.xz, p.xz);
            foamDensity += exp(-dist * dist * 2.0) * p.a;
          }
        }

        foamDensity = min(foamDensity * 0.3, 1.0);
        if (foamDensity < 0.01) discard;

        vec3 color = vec3(0.9, 0.95, 1.0);
        gl_FragColor = vec4(color, foamDensity * 0.4);
      }
    `,
    transparent: true,
    depthWrite: false,
  });

  const foamMesh = new THREE.Mesh(foamGeo, foamMaterial);
  foamMesh.position.y = waterY + 0.02;

  // ── Emission state ───────────────────────────────────────────────
  let emitCount = 50;

  function setEmissionRate(rate: number) {
    emitCount = Math.round(rate / 60);
  }

  function injectBurst(_x: number, _y: number, _z: number, count: number, _spread: number, _upward: number) {
    emitCount += count;
  }

  // ── Update ───────────────────────────────────────────────────────
  function update(delta: number, elapsed: number, camera: THREE.Camera) {
    // Emission pass
    const emitU = emitMaterial.uniforms;
    emitU.uTime.value = elapsed;
    emitU.uPosTex.value = posRead.texture;
    emitU.uVelTex.value = velRead.texture;
    emitU.uEmitPos.value.set(0, waterY + 0.5, 0, 0);
    emitU.uEmitRadius.value = 0.15;
    emitU.uEmitUpward.value = 4.0;
    emitU.uEmitSpread.value = 1.5;
    emitU.uEmitCount.value = emitCount;

    simQuad.material = emitMaterial;
    renderer.setRenderTarget(posWrite);
    renderer.render(simScene, simCamera);

    // Swap position
    let temp = posRead;
    posRead = posWrite;
    posWrite = temp;

    // Physics pass (reads new pos, old vel)
    const updateU = updateMaterial.uniforms;
    updateU.uDt.value = delta;
    updateU.uPosTex.value = posRead.texture;
    updateU.uVelTex.value = velRead.texture;

    simQuad.material = updateMaterial;
    renderer.setRenderTarget(posWrite);
    renderer.render(simScene, simCamera);

    // Swap position again
    temp = posRead;
    posRead = posWrite;
    posWrite = temp;

    // Velocity pass
    const velU = velUpdateMaterial.uniforms;
    velU.uPosTex.value = posRead.texture;
    velU.uVelTex.value = velRead.texture;

    simQuad.material = velUpdateMaterial;
    renderer.setRenderTarget(velWrite);
    renderer.render(simScene, simCamera);

    // Swap velocity
    let tempV = velRead;
    velRead = velWrite;
    velWrite = tempV;

    // Update render materials
    (points.material as THREE.ShaderMaterial).uniforms.uPosTex.value = posRead.texture;
    (points.material as THREE.ShaderMaterial).uniforms.uVelTex.value = velRead.texture;
    (points.material as THREE.ShaderMaterial).uniforms.uCamPos.value.copy(camera);
    (foamMesh.material as THREE.ShaderMaterial).uniforms.uPosTex.value = posRead.texture;

    renderer.setRenderTarget(null);
  }

  function dispose() {
    posRead.dispose();
    posWrite.dispose();
    velRead.dispose();
    velWrite.dispose();
    updateMaterial.dispose();
    velUpdateMaterial.dispose();
    emitMaterial.dispose();
    pointMaterial.dispose();
    foamMaterial.dispose();
    quadGeo.dispose();
    renderGeo.dispose();
    foamGeo.dispose();
  }

  return {
    update,
    points,
    foamMesh,
    injectBurst,
    setEmissionRate,
    dispose,
  };
}
