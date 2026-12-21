// 3D view (the default). The simulation is flat; it lies on the y = 0 plane here,
// with world (x, y) drawn at three.js (x, 0, y). The camera looks down at a tilt
// from the +z side, so screen-down matches world +y in both views.
import * as THREE from 'three';
import { heat } from '../fx.js';
import { wreckBlink } from '../sim/debris.js';
import { KILLCAM } from '../killcam.js';
import { versusFrame } from '../sim/versus.js';
import { createRunMeshes } from './run-3d.js'; // run mode: enemies, shots, twin head

const ORANGE = 0xffa040;
const COOL = 0x7fd8ff;

/** A soft white radial falloff, used for every additive glow sprite. Built once. */
function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.2, 'rgba(255,255,255,0.65)');
  r.addColorStop(0.5, 'rgba(255,255,255,0.18)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Spiral arms of an accretion disc, fading toward the rim and dark at the core. Built once. */
function makeSwirlTexture() {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (x - N / 2) / (N / 2);
      const dy = (y - N / 2) / (N / 2);
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      // Three log-spiral arms plus a fine streak pattern.
      const arm = 0.5 + 0.5 * Math.cos(3 * a + 7 * Math.log(r + 0.05));
      const streak = 0.5 + 0.5 * Math.cos(11 * a + 19 * Math.log(r + 0.05));
      const rim = Math.max(0, 1 - r) ** 1.4;
      const hole = Math.min(1, Math.max(0, (r - 0.16) / 0.12));
      const v = (0.25 + 0.75 * arm * arm) * (0.75 + 0.25 * streak) * rim * hole;
      const i = (y * N + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 70 + 90 * hole * (1 - r) * (1 - r);
      img.data[i + 2] = 25;
      img.data[i + 3] = Math.round(255 * Math.min(1, v * 1.2));
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Free the GPU side of everything under `root`: geometries, materials, textures, instance buffers. */
function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    for (const m of [o.material].flat()) {
      m?.map?.dispose();
      m?.dispose();
    }
    if (o.isInstancedMesh) o.dispose();
  });
}

export function createThreeView(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  container.appendChild(renderer.domElement);
  renderer.domElement.className = 'view';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05060a);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1200);
  const camOffset = new THREE.Vector3(0, 30, 17);
  const focus = new THREE.Vector3();
  let back = 1; // versus: how far the camera has backed off to keep both tugs in frame (1 = the usual distance)

  scene.add(new THREE.HemisphereLight(0x8aa0c8, 0x1a1008, 0.55));
  const sun = new THREE.DirectionalLight(0xfff0dd, 1.6);
  sun.position.set(-30, 50, 20);
  scene.add(sun);

  // Backdrop: stars and a planet far below the work plane.
  {
    const n = 1800;
    const pos = new Float32Array(n * 3);
    let s = 7;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const th = r() * Math.PI * 2;
      const ph = Math.acos(2 * r() - 1);
      const R = 500;
      pos[i * 3] = R * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = -Math.abs(R * Math.cos(ph)) * 0.8 - 40;
      pos[i * 3 + 2] = R * Math.sin(ph) * Math.sin(th);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xbfcfff, size: 1.4, sizeAttenuation: false })));

    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(150, 64, 32),
      new THREE.MeshStandardMaterial({ color: 0x163a5c, emissive: 0x04101e, roughness: 0.95 }),
    );
    planet.position.set(-330, -300, -330);
    scene.add(planet);
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(158, 48, 24),
      new THREE.MeshBasicMaterial({ color: 0x4fa8ff, transparent: true, opacity: 0.08, side: THREE.BackSide, blending: THREE.AdditiveBlending }),
    );
    halo.position.copy(planet.position);
    scene.add(halo);
  }

  // Arena: a faint polar grid and a ring of beacons.
  let arenaGroup = null;
  function buildArena(R) {
    if (arenaGroup) {
      scene.remove(arenaGroup);
      disposeTree(arenaGroup);
    }
    arenaGroup = new THREE.Group();
    const grid = new THREE.PolarGridHelper(R, 16, 6, 96, 0x2a2620, 0x1a1814);
    grid.position.y = -1.2;
    arenaGroup.add(grid);
    // A dark work plane so the arena reads against the backdrop.
    const floor = new THREE.Mesh(new THREE.CircleGeometry(R + 8, 96), new THREE.MeshBasicMaterial({ color: 0x0b0c10, transparent: true, opacity: 0.6, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.25;
    arenaGroup.add(floor);
    // The edge is soft (a pull home, not a wall), so it's marked by a sparse ring of
    // dim marker buoys rather than a solid barrier.
    const bgeo = new THREE.SphereGeometry(0.16, 8, 6);
    const bmat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0.55 });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const b = new THREE.Mesh(bgeo, bmat);
      b.position.set(Math.cos(a) * R, 0.2, Math.sin(a) * R);
      arenaGroup.add(b);
    }
    scene.add(arenaGroup);
  }

  // Ship: a salvage tug. Cab and work lights forward, twin thrusters aft, and a winch
  // turret amidships that swings to face the chain, so the chain visibly pays out of it.
  const metal = new THREE.MeshStandardMaterial({ color: 0x4a4f55, metalness: 0.6, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23262a, metalness: 0.5, roughness: 0.6 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0x302010, emissive: ORANGE, emissiveIntensity: 1.2 });
  const paint = new THREE.MeshStandardMaterial({ color: 0x8a5a22, metalness: 0.35, roughness: 0.7 });
  const lamp = new THREE.MeshBasicMaterial({ color: 0xffc070 });
  const ship = new THREE.Group();
  const tug = { plumes: [], beacon: null, beaconMat: null, turret: null, drum: null, fairlead: new THREE.Object3D(), len: 0 };
  {
    // Static parts are baked into one merged mesh per material (a handful of draw calls,
    // not two dozen). part() transforms a geometry into ship space and files it by material.
    const buckets = new Map();
    const m4 = new THREE.Matrix4();
    const e = new THREE.Euler();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const part = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
      m4.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), one);
      const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m4);
      if (!buckets.has(mat)) buckets.set(mat, []);
      buckets.get(mat).push(g);
    };
    const box = (sx, sy, sz, mat, x, y, z, rz = 0) => part(new THREE.BoxGeometry(sx, sy, sz), mat, x, y, z, 0, 0, rz);
    box(2.0, 0.42, 1.35, metal, -0.05, 0, 0); // hull
    box(0.5, 0.36, 1.15, metal, 1.12, -0.02, 0); // bow
    box(0.18, 0.4, 1.4, dark, 1.42, -0.02, 0); // push fender
    for (const z of [-0.73, 0.73]) box(1.9, 0.26, 0.14, dark, -0.05, -0.04, z); // side fenders
    box(0.75, 0.5, 1.0, paint, 0.62, 0.45, 0); // cab
    box(0.7, 0.08, 0.94, metal, 0.6, 0.72, 0); // cab roof
    box(0.06, 0.16, 0.82, new THREE.MeshStandardMaterial({ color: 0x0b2030, emissive: COOL, emissiveIntensity: 0.7 }), 1.0, 0.55, 0, -0.35); // windscreen
    for (const z of [-0.45, 0.45]) box(0.1, 0.1, 0.16, lamp, 1.02, 0.78, z); // work lights
    for (const z of [-0.68, 0.68]) box(1.7, 0.08, 0.05, stripe, -0.05, 0.12, z); // hazard stripes
    box(0.5, 0.08, 1.1, dark, -0.85, 0.24, 0); // aft deck plate
    part(new THREE.CylinderGeometry(0.035, 0.035, 0.35, 6), dark, 0.45, 0.95, 0); // beacon mast
    // Twin thrusters aft: nozzle shells and their lit throats.
    const throat = new THREE.MeshBasicMaterial({ color: COOL });
    for (const z of [-0.42, 0.42]) {
      part(new THREE.CylinderGeometry(0.17, 0.26, 0.42, 12, 1, true), dark, -1.2, 0.02, z, 0, 0, Math.PI / 2);
      part(new THREE.CircleGeometry(0.17, 12), throat, -1.0, 0.02, z, 0, -Math.PI / 2, 0);
    }
    for (const [mat, geos] of buckets) {
      let n = 0;
      for (const g of geos) n += g.attributes.position.count;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      let o = 0;
      for (const g of geos) {
        pos.set(g.attributes.position.array, o);
        nor.set(g.attributes.normal.array, o);
        o += g.attributes.position.array.length;
        g.dispose();
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      ship.add(new THREE.Mesh(merged, mat));
    }
    // Animated parts stay separate: the blinking beacon and the thrust plumes.
    tug.beaconMat = new THREE.MeshBasicMaterial({ color: 0xff5a1a });
    tug.beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), tug.beaconMat);
    tug.beacon.position.set(0.45, 1.15, 0);
    ship.add(tug.beacon);
    const plumeGeo = new THREE.ConeGeometry(0.2, 1, 10, 1, true);
    plumeGeo.translate(0, 0.5, 0);
    const plumeMat = new THREE.MeshBasicMaterial({ color: 0x3a9cff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    for (const z of [-0.42, 0.42]) {
      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.rotation.z = Math.PI / 2; // cone tip points aft (-x)
      plume.position.set(-1.4, 0.02, z);
      ship.add(plume);
      tug.plumes.push(plume);
    }
  }
  // The winch turret is its own object: it follows the ship but turns toward the chain.
  {
    const t = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.18, 16), dark);
    base.position.y = 0.3;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.6, 14), new THREE.MeshStandardMaterial({ color: 0x6a5a40, metalness: 0.7, roughness: 0.35 }));
    drum.rotation.x = Math.PI / 2;
    drum.position.set(0, 0.58, 0);
    for (const z of [-0.34, 0.34]) {
      const cheek = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.06, 14), stripe);
      cheek.rotation.x = Math.PI / 2;
      cheek.position.set(0, 0.58, z);
      t.add(cheek);
    }
    const ribs = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.6), dark); // spins with the drum so reeling reads
    drum.add(ribs);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.1, 0.16), metal);
    arm.position.set(0.32, 0.5, 0);
    const eye = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.035, 6, 12), stripe);
    eye.position.set(0.62, 0.5, 0);
    eye.rotation.y = Math.PI / 2;
    tug.fairlead.position.set(0.64, 0.5, 0);
    t.add(base, drum, arm, eye, tug.fairlead);
    tug.turret = t;
    tug.drum = drum;
    scene.add(t);
  }
  const engineGlow = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8), new THREE.MeshBasicMaterial({ color: COOL, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending }));
  engineGlow.position.set(-1.35, 0, 0);
  ship.add(engineGlow);
  const workLight = new THREE.PointLight(ORANGE, 12, 14, 1.6);
  workLight.position.set(0, 2.2, 0);
  ship.add(workLight);
  const hpRing = new THREE.Mesh(new THREE.RingGeometry(1.35, 1.5, 48, 1, 0, Math.PI * 2), new THREE.MeshBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  hpRing.userData.k = 1;
  hpRing.rotation.x = -Math.PI / 2;
  scene.add(ship, hpRing);

  // Chain beads (instanced) and the head.
  const BEADS_PER_SEG = 3;
  const MAX_BEADS = 20 * BEADS_PER_SEG;
  const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.19, 8, 6), new THREE.MeshStandardMaterial({ color: 0xb8bec6, metalness: 0.6, roughness: 0.35, emissive: 0x2a2a2a }), MAX_BEADS);
  beads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(beads);
  const headMat = new THREE.MeshStandardMaterial({ color: 0x7a7068, metalness: 0.6, roughness: 0.4, emissive: ORANGE, emissiveIntensity: 0, flatShading: true });
  const headMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), headMat);
  const headRing = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.12, 6, 20), dark);
  const coolRim = new THREE.MeshBasicMaterial({ color: COOL });
  const coolRimDim = new THREE.MeshBasicMaterial({ color: COOL, transparent: true, opacity: 0.5 });
  headMesh.add(headRing);
  scene.add(headMesh);

  // Trail of the head: a flat glowing ribbon on the work plane. Three vertices across
  // (dark edge, hot centre, dark edge) so additive blending gives a soft-edged streak;
  // its width and brightness follow the head's speed. Buffers are reused every frame.
  const TRAIL = 28;
  const trailPos = new Float32Array(TRAIL * 3 * 3);
  const trailCol = new Float32Array(TRAIL * 3 * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3).setUsage(THREE.DynamicDrawUsage));
  {
    const idx = [];
    for (let i = 0; i < TRAIL - 1; i++) {
      const a0 = i * 3;
      const b0 = (i + 1) * 3;
      idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1, a0 + 1, b0 + 1, a0 + 2, a0 + 2, b0 + 1, b0 + 2);
    }
    trailGeo.setIndex(idx);
  }
  const trail = new THREE.Mesh(trailGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  trail.frustumCulled = false;
  scene.add(trail);

  // Glow sprites: one on the head (hotter with speed), a pool of hit blooms.
  const glowTex = makeGlowTexture();
  const headGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: ORANGE, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(headGlow);
  const BLOOMS = 16;
  const bloomPool = [];
  for (let i = 0; i < BLOOMS; i++) {
    const b = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffe0b0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }));
    b.visible = false;
    b.renderOrder = 10;
    scene.add(b);
    bloomPool.push(b);
  }

  // Debris from broken hulks: one instanced mesh of jagged plates.
  const MAX_CHUNKS = 64;
  const chunkMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.5, roughness: 0.5, flatShading: true, emissive: 0xff5a10, emissiveIntensity: 0.25 }), MAX_CHUNKS);
  chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  chunkMesh.setColorAt(0, new THREE.Color());
  chunkMesh.count = 0;
  chunkMesh.frustumCulled = false;
  scene.add(chunkMesh);
  const chunkCol = new THREE.Color();

  // Gravity wells: a dark derelict core, a swirling accretion disc, and dashed rings
  // marking where the pull gets strong, so players can read it and bank swings off it.
  const wellViews = [];
  const swirlTex = makeSwirlTexture();
  const wellRingGeo = (() => {
    const pts = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    return g;
  })();
  const WELL_MOTES = 90;
  function wellView(well, i) {
    let v = wellViews[i];
    if (v) return v;
    const root = new THREE.Group();
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(well.radius * 0.55, 1), new THREE.MeshStandardMaterial({ color: 0x050505, metalness: 0.9, roughness: 0.3, emissive: 0x2a0800, flatShading: true }));
    core.position.y = 0.2;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(well.radius * 0.72, 0.05, 6, 48), new THREE.MeshBasicMaterial({ color: 0xff6a20, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.2;
    const discMat = (o) => new THREE.MeshBasicMaterial({ map: swirlTex, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), discMat(0.55));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -0.3;
    const disc2 = new THREE.Mesh(disc.geometry, discMat(0.3));
    disc2.rotation.x = -Math.PI / 2;
    disc2.position.y = -0.25;
    const rings = [];
    for (let k = 0; k < 3; k++) {
      const mat = new THREE.LineDashedMaterial({ color: 0xff8a3a, dashSize: 0.5, gapSize: 0.45, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
      const line = new THREE.Line(wellRingGeo, mat);
      line.computeLineDistances();
      line.position.y = -0.2;
      rings.push(line);
      root.add(line);
    }
    // Infalling motes on spiral paths (positions rewritten in place each frame).
    const motePos = new Float32Array(WELL_MOTES * 3);
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3).setUsage(THREE.DynamicDrawUsage));
    const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ color: 0xffa860, size: 0.16, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }));
    motes.frustumCulled = false;
    root.add(core, rim, disc, disc2, motes);
    root.position.set(well.x, 0, well.y);
    scene.add(root);
    v = { root, core, rim, disc, disc2, rings, motes, motePos, t: 0 };
    wellViews[i] = v;
    return v;
  }
  function renderWells(world, dt) {
    const wells = world.wells || [];
    const G = world.p.wellStrength || 0;
    const k = Math.min(1, G / 120); // 0 = off, 1 = strong
    for (let i = 0; i < wellViews.length; i++) wellViews[i].root.visible = i < wells.length;
    for (let i = 0; i < wells.length; i++) {
      const well = wells[i];
      const v = wellView(well, i);
      v.root.position.set(well.x, 0, well.y);
      v.t += dt * (0.3 + 1.2 * k);
      const gm = G * well.strength;
      // Rings where the pull is 6, 2.5 and 1.2 m/s²: solve gm / (d² + r²) = a.
      const reach = (a) => Math.sqrt(Math.max(0, gm / a - well.radius * well.radius));
      const outer = Math.max(well.radius * 1.5, reach(1.2));
      const size = outer * 2.2;
      v.disc.scale.set(size, size, 1);
      v.disc.rotation.z = -v.t * 0.9;
      v.disc2.scale.set(size * 0.7, size * 0.7, 1);
      v.disc2.rotation.z = -v.t * 1.7 + 1;
      v.disc.visible = v.disc2.visible = k > 0;
      v.disc.material.opacity = 0.15 + 0.3 * k;
      v.disc2.material.opacity = 0.1 + 0.2 * k;
      const levels = [6, 2.5, 1.2];
      for (let r = 0; r < 3; r++) {
        const line = v.rings[r];
        const rr = Math.max(well.radius, reach(levels[r]));
        line.visible = k > 0 && rr > well.radius * 1.05;
        line.scale.setScalar(rr);
        line.rotation.y = v.t * (0.6 - r * 0.15);
        line.material.dashSize = 0.6 / rr;
        line.material.gapSize = 0.5 / rr;
        line.material.opacity = (0.45 - r * 0.1) * (0.4 + 0.6 * k);
      }
      v.rim.material.opacity = 0.35 + 0.6 * k * (0.8 + 0.2 * Math.sin(v.t * 5));
      v.core.rotation.y += dt * 0.2;
      // Motes spiral inward and respawn at the rim.
      const mp = v.motePos;
      v.motes.visible = k > 0;
      for (let m = 0; m < WELL_MOTES; m++) {
        const seed = (Math.sin(m * 12.9898) * 43758.5453) % 1;
        const ph = (((seed + v.t * 0.25) % 1) + 1) % 1; // 0 at the rim, 1 at the core
        const r = well.radius * 0.7 + (outer - well.radius * 0.7) * (1 - ph) * (1 - ph * 0.3);
        const a = m * 2.399 + ph * 7 + v.t * 0.5;
        mp[m * 3] = Math.cos(a) * r;
        mp[m * 3 + 1] = -0.15;
        mp[m * 3 + 2] = Math.sin(a) * r;
      }
      v.motes.geometry.attributes.position.needsUpdate = true;
    }
  }

  // Practice hulks: upright fuel tanks with hazard bands.
  const hulks = new Map();
  const tankGeo = new THREE.CylinderGeometry(1, 1, 1.6, 24);
  const bandGeo = new THREE.CylinderGeometry(1.02, 1.02, 0.3, 24);
  const capGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.25, 12);
  function hulk(d) {
    let g = hulks.get(d.id);
    if (!g) {
      g = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.3, roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0 });
      const body = new THREE.Mesh(tankGeo, mat);
      body.scale.set(d.r, 1, d.r);
      const band = new THREE.Mesh(bandGeo, dark);
      band.scale.set(d.r, 1, d.r);
      const cap = new THREE.Mesh(capGeo, dark);
      cap.position.y = 0.9;
      g.add(body, band, cap);
      g.userData.mat = mat;
      scene.add(g);
      hulks.set(d.id, g);
    }
    return g;
  }

  // Sparring posts.
  const posts = new Map();
  function post(sp) {
    let g = posts.get(sp.id);
    if (!g) {
      g = { root: new THREE.Group(), arm: null, head: null };
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(sp.r, sp.r * 1.2, 2.2, 16), dark);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.25, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3b3b }));
      lamp.position.y = 1.25;
      g.root.add(pole, lamp);
      g.root.position.set(sp.cx, 0, sp.cy);
      g.arm = new THREE.Mesh(new THREE.BoxGeometry(1, 0.12, 0.12), metal);
      g.head = new THREE.Mesh(new THREE.DodecahedronGeometry(sp.head.r, 0), new THREE.MeshStandardMaterial({ color: 0x5a1a1a, emissive: 0xff2a2a, emissiveIntensity: 0.5, flatShading: true }));
      scene.add(g.root, g.arm, g.head);
      posts.set(sp.id, g);
    }
    return g;
  }

  // Debris (GRAB HOOK): fuel tanks, dead satellites, scrap plates. Built on first sight.
  const salvage = new Map();
  const tankMat = new THREE.MeshStandardMaterial({ color: 0xb8462e, metalness: 0.4, roughness: 0.5 });
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xe8d8b0, metalness: 0.2, roughness: 0.6 });
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x1d3a5c, metalness: 0.7, roughness: 0.3, emissive: 0x0a2440, emissiveIntensity: 0.6 });
  const foilMat = new THREE.MeshStandardMaterial({ color: 0xc9b98a, metalness: 0.8, roughness: 0.35 });
  const scrapMat = new THREE.MeshStandardMaterial({ color: 0x8f949a, metalness: 0.7, roughness: 0.5, flatShading: true });
  const wreckHeadMat = new THREE.MeshStandardMaterial({ color: 0x4a2a24, metalness: 0.6, roughness: 0.45, flatShading: true });
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x5c6168, metalness: 0.75, roughness: 0.4 });
  // Wreckage ids restart with each world, so the key also carries the kind and size.
  const debrisKey = (d) => d.id + ':' + d.kind + ':' + d.r;
  function debrisMesh(d) {
    const key = debrisKey(d);
    let g = salvage.get(key);
    if (g) return g;
    g = new THREE.Group();
    const r = d.r;
    if (d.kind === 'tank') {
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.6, r * 0.8, 6, 14), tankMat);
      body.rotation.z = Math.PI / 2;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.63, r * 0.63, r * 0.3, 14), creamMat);
      band.rotation.z = Math.PI / 2;
      g.add(body, band);
    } else if (d.kind === 'sat') {
      g.add(new THREE.Mesh(new THREE.BoxGeometry(r * 0.75, r * 0.6, r * 0.9), foilMat));
      for (const s of [-1, 1]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(r * 0.6, r * 0.05, r * 0.55), panelMat);
        panel.position.x = s * r * 0.72;
        g.add(panel);
      }
      const dish = new THREE.Mesh(new THREE.ConeGeometry(r * 0.25, r * 0.2, 10, 1, true), foilMat);
      dish.position.y = r * 0.4;
      g.add(dish);
    } else if (d.kind === 'head') {
      g.add(new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), wreckHeadMat));
    } else if (d.kind === 'barrel') {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.32, r * 0.4, r * 2, 12), barrelMat);
      tube.rotation.z = Math.PI / 2;
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.48, r * 0.48, r * 0.3, 12), scrapMat);
      ring.rotation.z = Math.PI / 2;
      ring.position.x = -r * 0.7;
      g.add(tube, ring);
    } else {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.85, r * 0.12, 5), scrapMat);
      g.add(plate);
    }
    scene.add(g);
    salvage.set(key, g);
    return g;
  }
  const reachRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 40), new THREE.MeshBasicMaterial({ color: COOL, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
  reachRing.rotation.x = -Math.PI / 2;
  scene.add(reachRing);
  const runMeshes = createRunMeshes(scene); // run mode only

  // Sparks and rings.
  const MAX_SPARKS = 500;
  const sparkPos = new Float32Array(MAX_SPARKS * 3);
  const sparkCol = new Float32Array(MAX_SPARKS * 3);
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));
  const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ size: 0.28, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  const ringGeo = new THREE.RingGeometry(0.85, 1, 48);
  const ringPool = [];

  const tmp = new THREE.Object3D();
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ndc = new THREE.Vector2();
  const hit = new THREE.Vector3();
  let arenaR = 0;
  let w = 1;
  let h = 1;
  let yaw = 0;

  let dpr = 0;
  function resize() {
    dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(Math.min(dpr, 2)); // on every resize: zoom and monitor moves change it
    w = container.clientWidth || window.innerWidth;
    h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Portrait screens: widen the lens, look more straight down (vertical space is cheap
    // there) and back off until about 22 m of arena fits across, so a full swing on a
    // long chain stays on screen.
    const portrait = h > w;
    if (portrait) {
      camera.fov = 60;
      const halfW = 11;
      const tanH = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
      const dist = Math.max(30, halfW / tanH);
      const elev = (72 * Math.PI) / 180;
      camOffset.set(0, dist * Math.sin(elev), dist * Math.cos(elev));
    } else {
      camera.fov = 42;
      camOffset.set(0, 30, 17);
    }
    camera.updateProjectionMatrix();
  }
  resize();

  function render(world, fx, dt, cine = null) {
    if ((window.devicePixelRatio || 1) !== dpr) resize(); // a move between screens may fire no resize event
    if (world.p.arenaRadius !== arenaR) {
      arenaR = world.p.arenaRadius;
      buildArena(arenaR);
    }
    const s = world.ship;

    // Camera follows the ship loosely, plus shake.
    const k = 1 - Math.exp(-dt * 4);
    if (world.versus) {
      // Versus: look at the middle of both tugs and back off as they separate.
      const fr = versusFrame(world);
      focus.x += (fr.x - focus.x) * k;
      focus.z += (fr.y - focus.z) * k;
      back += (fr.zoom - back) * k;
    } else {
      // Kill cam (src/killcam.js): lean toward the wreck and move in a little.
      const lean = cine?.k || 0;
      const pull = lean * KILLCAM.lean;
      const tx = s.x * 0.7 + (cine ? (cine.x - s.x * 0.7) * pull : 0);
      const tz = s.y * 0.7 + (cine ? (cine.y - s.y * 0.7) * pull : 0);
      const kk = lean > 0 ? 1 - Math.exp(-dt * 10) : k;
      focus.x += (tx - focus.x) * kk;
      focus.z += (tz - focus.z) * kk;
      back = 1 / (1 + KILLCAM.zoom * lean);
    }
    camera.position.set(focus.x + camOffset.x * back + fx.shake.x, camOffset.y * back, focus.z + camOffset.z * back + fx.shake.y);
    camera.lookAt(focus.x + fx.shake.x * 0.5, 0, focus.z + fx.shake.y * 0.5);

    // Ship faces its thrust, leaning into turns.
    const th = s.thrust || { x: 0, y: 0 };
    const tm = Math.hypot(th.x, th.y);
    if (tm > 1) {
      const target = Math.atan2(-th.y, th.x);
      let d = target - yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      yaw += d * Math.min(1, dt * 8);
    }
    ship.position.set(s.x, 0, s.y);
    ship.rotation.set(0, yaw, 0);
    engineGlow.scale.setScalar(0.5 + (tm / world.p.thrustMax) * 1.3);
    updateTug(world, tm / world.p.thrustMax, dt);
    const sf = fx.flash.get('ship');
    metal.emissive.setHex(sf ? 0xff3030 : 0x000000);
    metal.emissiveIntensity = sf ? 2 : 0;
    const hpk = s.hp / world.p.shipHp;
    hpRing.visible = hpk < 0.999;
    hpRing.position.set(s.x, 0.05, s.y);
    if (hpRing.visible && Math.abs(hpRing.userData.k - hpk) > 0.01) {
      hpRing.userData.k = hpk;
      hpRing.geometry.dispose();
      hpRing.geometry = new THREE.RingGeometry(1.35, 1.5, 48, 1, Math.PI / 2, Math.PI * 2 * hpk);
    }

    // Chain.
    let bi = 0;
    const nodes = world.nodes;
    const grab = world.grab || {};
    const segs = grab.free ? nodes.length - 2 : nodes.length - 1; // GRAB HOOK: a free head is off the chain
    for (let i = 0; i < segs && bi < MAX_BEADS; i++) {
      // The first segment starts at the winch's fairlead, not the ship's centre.
      const a = i === 0 ? fairleadAt : nodes[i];
      const b = nodes[i + 1];
      for (let j = 0; j < BEADS_PER_SEG && bi < MAX_BEADS; j++) {
        const t = (j + 0.5) / BEADS_PER_SEG;
        tmp.position.set(a.x + (b.x - a.x) * t, i === 0 ? fairleadAt.h + (0.3 - fairleadAt.h) * t : 0.3, a.y + (b.y - a.y) * t);
        tmp.updateMatrix();
        beads.setMatrixAt(bi++, tmp.matrix);
      }
    }
    beads.count = bi;
    beads.instanceMatrix.needsUpdate = true;

    // Head glows hotter the faster it moves.
    const hd = world.head;
    const ht = heat(fx, world);
    headMesh.position.set(hd.x, 0.3, hd.y);
    headMesh.scale.setScalar(grab.held ? world.p.headRadius * 0.55 : hd.r); // GRAB HOOK: a claw on held salvage
    headRing.material = grab.free ? (grab.recalling ? coolRim : coolRimDim) : dark;
    if (grab.held) headMesh.position.y = 0.3 + grab.held.r * 0.7;
    headMesh.rotation.y += dt * (2 + ht * 18);
    headMesh.rotation.x += dt * 1.3;
    headMat.emissiveIntensity = 0.12 + ht * 2.2;
    updateHeadGlow(hd, ht);

    updateTrail(fx.trail, hd);

    // Hulks: squash on hit, darken with damage, hide when broken.
    // A run world has no hulks or posts: hide any left over from the sandbox world.
    for (const g of hulks.values()) g.visible = false;
    for (const g of posts.values()) g.root.visible = g.arm.visible = g.head.visible = false;
    for (const d of world.dummies) {
      const g = hulk(d);
      g.visible = !d.dead;
      if (!g.visible) continue;
      g.position.set(d.x, 0, d.y);
      const hpk2 = Math.max(0, d.hp / world.p.dummyHp);
      const m = g.userData.mat;
      m.color.setRGB(0.25 + 0.55 * hpk2, 0.18 + 0.45 * hpk2, 0.06 + 0.1 * hpk2);
      const fl = fx.flash.get(d.id) || 0;
      m.emissiveIntensity = fl * 10;
      const sq = 1 + fl * 2;
      g.scale.set(sq, 1 / sq, sq);
    }

    // GRAB HOOK: debris, and a ring on whatever the head could grab right now.
    // As with hulks, first hide what an earlier world left behind.
    for (const g of salvage.values()) g.visible = false;
    const seen = new Set();
    for (const d of world.debris || []) {
      const g = debrisMesh(d);
      seen.add(debrisKey(d));
      g.visible = !d.gone && !wreckBlink(d, world.p.wreckFade);
      if (!g.visible) continue;
      g.position.set(d.x, 0.3, d.y);
      g.rotation.set(0.35, -d.a, 0);
    }
    // Wreckage that's gone for good: free its meshes (the shared materials stay).
    for (const [key, g] of salvage) {
      if (key[0] !== 'w' || seen.has(key)) continue;
      scene.remove(g);
      g.traverse((o) => o.geometry?.dispose());
      salvage.delete(key);
    }
    reachRing.visible = !!grab.target;
    if (grab.target) {
      reachRing.position.set(grab.target.x, 0.05, grab.target.y);
      reachRing.scale.setScalar(grab.target.r + 0.35);
    }

    for (const sp of world.spinners) {
      const g = post(sp);
      g.root.visible = g.arm.visible = g.head.visible = true;
      const hx = sp.head.x;
      const hy = sp.head.y;
      g.head.position.set(hx, 0.3, hy);
      g.head.rotation.y += dt * 4;
      const mx = (sp.cx + hx) / 2;
      const my = (sp.cy + hy) / 2;
      g.arm.position.set(mx, 0.3, my);
      g.arm.scale.x = Math.hypot(hx - sp.cx, hy - sp.cy);
      g.arm.rotation.y = Math.atan2(-(hy - sp.cy), hx - sp.cx);
    }

    runMeshes.update(world, fx, dt); // run mode only; no-op in the sandbox

    // Sparks.
    // Only live sparks are drawn; with none, nothing is drawn or uploaded.
    const sp = fx.sparks;
    const live = Math.min(sp.length, MAX_SPARKS);
    for (let i = 0; i < live; i++) {
      const p = sp[i];
      const f = p.life / p.max;
      sparkPos[i * 3] = p.x;
      sparkPos[i * 3 + 1] = 0.4;
      sparkPos[i * 3 + 2] = p.y;
      sparkCol[i * 3] = f * (p.hot ? 1 : 0.5);
      sparkCol[i * 3 + 1] = f * (p.hot ? 0.6 : 0.85);
      sparkCol[i * 3 + 2] = f * (p.hot ? 0.2 : 1);
    }
    sparkGeo.setDrawRange(0, live);
    sparks.visible = live > 0;
    if (live > 0) {
      sparkGeo.attributes.position.needsUpdate = true;
      sparkGeo.attributes.color.needsUpdate = true;
    }

    while (ringPool.length < fx.rings.length) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      scene.add(m);
      ringPool.push(m);
    }
    for (let i = 0; i < ringPool.length; i++) {
      const m = ringPool[i];
      const r = fx.rings[i];
      m.visible = !!r;
      if (!r) continue;
      const t = 1 - r.life / r.max;
      m.position.set(r.x, 0.35, r.y);
      m.scale.setScalar(0.3 + r.size * t);
      m.material.color.setHex(r.color === 'cool' ? COOL : ORANGE);
      m.material.opacity = 1 - t;
    }

    renderWells(world, dt);
    updateChunks(fx.chunks);
    updateBlooms(fx.blooms);

    renderer.render(scene, camera);
  }

  // --- Per-frame helpers for the tug, head glow, trail ribbon, debris and blooms ---

  const fairleadAt = { x: 0, y: 0, h: 0.5 };
  const tv = new THREE.Vector3();
  let beaconT = 0;
  function updateTug(world, thrust, dt) {
    const s = world.ship;
    // Turret yaw toward the first link (world angle), drum spins as the chain reels.
    const n1 = world.nodes[1] || world.head;
    const t = tug.turret;
    t.position.set(s.x, 0, s.y);
    t.rotation.y = Math.atan2(-(n1.y - s.y), n1.x - s.x);
    tug.drum.rotation.y += (world.len - tug.len) * 4;
    tug.len = world.len;
    t.updateMatrixWorld(true);
    tug.fairlead.getWorldPosition(tv);
    fairleadAt.x = tv.x;
    fairleadAt.y = tv.z;
    fairleadAt.h = tv.y;
    // Plumes stretch and brighten with thrust; a small idle flicker keeps them alive.
    beaconT += dt;
    const flick = 0.9 + 0.1 * Math.sin(beaconT * 53);
    for (const p of tug.plumes) {
      p.scale.set(0.8 + thrust * 0.3, (0.12 + thrust * 1.1) * flick, 0.8 + thrust * 0.3);
    }
    tug.plumes[0].material.opacity = 0.2 + 0.45 * thrust;
    engineGlow.scale.setScalar(0.35 + thrust * 0.6);
    // Beacon: a short double blink each second.
    const ph = beaconT % 1.1;
    const on = ph < 0.08 || (ph > 0.18 && ph < 0.26);
    tug.beacon.visible = on;
  }

  function updateHeadGlow(hd, ht) {
    // Hotter means bigger, brighter and whiter: orange embers to a white-yellow core.
    headMat.emissive.setRGB(1, 0.38 + 0.45 * ht * ht, 0.08 + 0.3 * ht * ht);
    headGlow.position.set(hd.x, 0.35, hd.y);
    headGlow.scale.setScalar(hd.r * (1.2 + 4.5 * ht));
    headGlow.material.opacity = Math.min(1, 0.08 + ht * 1.1);
    headGlow.material.color.setRGB(1, 0.55 + 0.35 * ht, 0.25 + 0.3 * ht);
  }

  function updateTrail(tr, hd) {
    const n = tr.length;
    for (let i = 0; i < TRAIL; i++) {
      const p = tr[Math.max(0, n - TRAIL + i)] || hd;
      const q = tr[Math.max(0, n - TRAIL + i - 1)] || p;
      const r = tr[Math.max(0, Math.min(n - 1, n - TRAIL + i + 1))] || p;
      // Side direction: perpendicular to the local path direction.
      let dx = r.x - q.x;
      let dy = r.y - q.y;
      const dl = Math.hypot(dx, dy) || 1;
      dx /= dl;
      dy /= dl;
      const age = i / (TRAIL - 1); // 0 = oldest, 1 = newest
      const spd = ((p.speed || 0) * 2 + (q.speed || 0) + (r.speed || 0)) / 4; // smoothed: frame jitter makes kinks
      const sp = Math.min(1, Math.max(0, (spd - 4) / 20));
      const f = age * sp;
      const half = hd.r * (0.15 + 0.95 * f);
      const o = i * 9;
      trailPos[o] = p.x - dy * half;
      trailPos[o + 1] = 0.3;
      trailPos[o + 2] = p.y + dx * half;
      trailPos[o + 3] = p.x;
      trailPos[o + 4] = 0.32;
      trailPos[o + 5] = p.y;
      trailPos[o + 6] = p.x + dy * half;
      trailPos[o + 7] = 0.3;
      trailPos[o + 8] = p.y - dx * half;
      // Edges stay black (invisible when added); the centre runs orange to white-hot.
      const c = f * (0.35 + 0.75 * f);
      trailCol[o] = trailCol[o + 1] = trailCol[o + 2] = 0;
      trailCol[o + 3] = Math.min(1, c);
      trailCol[o + 4] = Math.min(1, c * (0.32 + 0.3 * sp * sp));
      trailCol[o + 5] = Math.min(1, c * (0.06 + 0.2 * sp * sp));
      trailCol[o + 6] = trailCol[o + 7] = trailCol[o + 8] = 0;
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;
  }

  const ctmp = new THREE.Object3D();
  function updateChunks(chunks) {
    const n = Math.min(chunks.length, MAX_CHUNKS);
    for (let i = 0; i < n; i++) {
      const c = chunks[i];
      const f = c.life / c.max;
      const sc = c.size * Math.min(1, f * 2.5); // shrink away over the last 40% of life
      ctmp.position.set(c.x, c.z, c.y);
      ctmp.rotation.set(c.rx, c.ry, c.rx * 0.5);
      ctmp.scale.set(sc * 1.3, sc * 0.35, sc);
      ctmp.updateMatrix();
      chunkMesh.setMatrixAt(i, ctmp.matrix);
      // Hot orange when fresh, cooling to tank paint or bare metal.
      const hot = Math.max(0, f - 0.6) / 0.4;
      if (c.tint < 0.6) chunkCol.setRGB(0.75, 0.6, 0.18);
      else chunkCol.setRGB(0.45, 0.47, 0.5);
      chunkCol.lerp(HOT, hot);
      chunkMesh.setColorAt(i, chunkCol);
    }
    chunkMesh.count = n;
    chunkMesh.instanceMatrix.needsUpdate = true;
    if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;
  }
  const HOT = new THREE.Color(3, 1.3, 0.3);

  function updateBlooms(blooms) {
    for (let i = 0; i < BLOOMS; i++) {
      const s = bloomPool[i];
      const b = blooms[i];
      s.visible = !!b;
      if (!b) continue;
      const f = b.life / b.max;
      s.position.set(b.x, 0.6, b.y);
      s.scale.setScalar(b.size * (1.3 - 0.3 * f));
      s.material.opacity = Math.min(1, f * (0.6 + 0.6 * Math.min(1, b.k)));
    }
  }

  function screenToWorld(sx, sy) {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((sx - rect.left) / rect.width) * 2 - 1, -((sy - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    return { x: hit.x, y: hit.z };
  }

  const proj = new THREE.Vector3();
  function worldToScreen(x, y) {
    proj.set(x, 0.5, y).project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return { sx: rect.left + ((proj.x + 1) / 2) * rect.width, sy: rect.top + ((1 - proj.y) / 2) * rect.height };
  }

  function dispose() {
    disposeTree(scene);
    // Swapped on and off the head ring, so they may not be in the scene right now.
    coolRim.dispose();
    coolRimDim.dispose();
    dark.dispose();
    renderer.dispose();
    renderer.forceContextLoss(); // every 2D/3D switch makes a new context, and browsers cap them
    renderer.domElement.remove();
  }

  return { name: '3d', render, resize, screenToWorld, worldToScreen, dispose, canvas: renderer.domElement };
}
