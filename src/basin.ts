import * as THREE from 'three';

export interface Basin {
  group: THREE.Group;
  radius: number;
  depth: number;
  wallHeight: number;
}

export function createBasin(): Basin {
  const group = new THREE.Group();

  const radius = 5;
  const wallHeight = 1.2;
  const depth = 0.3; // water depth below rim
  const wallThickness = 0.35;

  // ── Basin floor ──────────────────────────────────────────────────
  const floorGeo = new THREE.CircleGeometry(radius, 64);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x1a2035,
    roughness: 0.6,
    metalness: 0.3,
    side: THREE.DoubleSide,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  floor.receiveShadow = true;
  group.add(floor);

  // ── Basin wall (torus-like) ──────────────────────────────────────
  const wallGeo = new THREE.CylinderGeometry(
    radius,
    radius + 0.1,
    wallHeight,
    64,
    1,
    true
  );
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x253050,
    roughness: 0.4,
    metalness: 0.5,
    side: THREE.DoubleSide,
  });
  const wall = new THREE.Mesh(wallGeo, wallMat);
  wall.position.y = wallHeight / 2;
  wall.receiveShadow = true;
  wall.castShadow = true;
  group.add(wall);

  // ── Rim (top edge) ───────────────────────────────────────────────
  const rimGeo = new THREE.TorusGeometry(radius, wallThickness / 2, 16, 64);
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x304060,
    roughness: 0.3,
    metalness: 0.7,
  });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = wallHeight;
  rim.castShadow = true;
  rim.receiveShadow = true;
  group.add(rim);

  // ── Outer base ring ──────────────────────────────────────────────
  const baseGeo = new THREE.CylinderGeometry(radius + 0.5, radius + 0.8, 0.2, 64);
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x151a2a,
    roughness: 0.7,
    metalness: 0.4,
  });
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = -0.1;
  base.receiveShadow = true;
  group.add(base);

  // ── Caustic floor pattern (subtle) ───────────────────────────────
  const causticGeo = new THREE.CircleGeometry(radius - 0.2, 64);
  const causticMat = new THREE.MeshStandardMaterial({
    color: 0x0a3050,
    roughness: 0.9,
    metalness: 0.1,
    transparent: true,
    opacity: 0.3,
  });
  const caustic = new THREE.Mesh(causticGeo, causticMat);
  caustic.rotation.x = -Math.PI / 2;
  caustic.position.y = 0.005;
  group.add(caustic);

  return { group, radius, depth, wallHeight };
}
