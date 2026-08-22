import * as THREE from 'three';

export interface Pedestal {
  group: THREE.Group;
  topY: number;
  radius: number;
}

export function createPedestal(): Pedestal {
  const group = new THREE.Group();

  const baseRadius = 0.6;
  const topRadius = 0.4;
  const height = 2.5;

  // ── Pedestal body ────────────────────────────────────────────────
  const bodyGeo = new THREE.CylinderGeometry(
    topRadius,
    baseRadius,
    height,
    32
  );
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x2a3555,
    roughness: 0.3,
    metalness: 0.6,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = height / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // ── Top cap (where water flows over) ────────────────────────────
  const capGeo = new THREE.CylinderGeometry(
    topRadius + 0.08,
    topRadius,
    0.15,
    32
  );
  const capMat = new THREE.MeshStandardMaterial({
    color: 0x354570,
    roughness: 0.2,
    metalness: 0.8,
  });
  const cap = new THREE.Mesh(capGeo, capMat);
  cap.position.y = height + 0.075;
  cap.castShadow = true;
  group.add(cap);

  // ── Nozzle (center top, where jet emits) ────────────────────────
  const nozzleGeo = new THREE.CylinderGeometry(0.08, 0.12, 0.2, 16);
  const nozzleMat = new THREE.MeshStandardMaterial({
    color: 0x5588cc,
    roughness: 0.1,
    metalness: 0.9,
    emissive: 0x112244,
    emissiveIntensity: 0.5,
  });
  const nozzle = new THREE.Mesh(nozzleGeo, nozzleMat);
  nozzle.position.y = height + 0.25;
  nozzle.castShadow = true;
  group.add(nozzle);

  // ── Decorative rings ────────────────────────────────────────────
  for (let i = 0; i < 3; i++) {
    const t = i / 2;
    const ringGeo = new THREE.TorusGeometry(
      THREE.MathUtils.lerp(baseRadius, topRadius, t) + 0.05,
      0.03,
      8,
      32
    );
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x4466aa,
      roughness: 0.2,
      metalness: 0.8,
      emissive: 0x112244,
      emissiveIntensity: 0.3,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = height * (0.25 + t * 0.4);
    group.add(ring);
  }

  // ── Base plate ──────────────────────────────────────────────────
  const basePlateGeo = new THREE.CylinderGeometry(baseRadius + 0.3, baseRadius + 0.4, 0.1, 32);
  const basePlateMat = new THREE.MeshStandardMaterial({
    color: 0x1a2540,
    roughness: 0.5,
    metalness: 0.5,
  });
  const basePlate = new THREE.Mesh(basePlateGeo, basePlateMat);
  basePlate.position.y = 0.05;
  basePlate.receiveShadow = true;
  group.add(basePlate);

  const topY = height + 0.15;
  const radius = topRadius;

  return { group, topY, radius };
}
