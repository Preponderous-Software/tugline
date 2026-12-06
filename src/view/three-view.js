// 3D view (the default). The simulation is flat; it lies on the y = 0 plane here,
// with world (x, y) drawn at three.js (x, 0, y). The camera looks down at a tilt
// from the +z side, so screen-down matches world +y in both views.
import * as THREE from 'three';
import { heat } from '../fx.js';
import { createRunMeshes } from './run-3d.js'; // run mode: enemies, shots, twin head

const ORANGE = 0xffa040;
const COOL = 0x7fd8ff;

export function createThreeView(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
    if (arenaGroup) scene.remove(arenaGroup);
    arenaGroup = new THREE.Group();
    const grid = new THREE.PolarGridHelper(R, 16, 6, 96, 0x2a2620, 0x1a1814);
    grid.position.y = -1.2;
    arenaGroup.add(grid);
    // A dark work plane so the arena reads against the backdrop.
    const floor = new THREE.Mesh(new THREE.CircleGeometry(R, 96), new THREE.MeshBasicMaterial({ color: 0x0b0c10, transparent: true, opacity: 0.82, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.25;
    arenaGroup.add(floor);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(R, 0.12, 8, 128),
      new THREE.MeshStandardMaterial({ color: 0x3a2a18, emissive: ORANGE, emissiveIntensity: 0.35 }),
    );
    ring.rotation.x = Math.PI / 2;
    arenaGroup.add(ring);
    const bgeo = new THREE.SphereGeometry(0.22, 10, 8);
    const bmat = new THREE.MeshBasicMaterial({ color: ORANGE });
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const b = new THREE.Mesh(bgeo, bmat);
      b.position.set(Math.cos(a) * R, 0.2, Math.sin(a) * R);
      arenaGroup.add(b);
    }
    scene.add(arenaGroup);
  }

  // Ship: a stubby salvage tug with work lights.
  const metal = new THREE.MeshStandardMaterial({ color: 0x4a4f55, metalness: 0.6, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23262a, metalness: 0.5, roughness: 0.6 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0x302010, emissive: ORANGE, emissiveIntensity: 1.2 });
  const ship = new THREE.Group();
  {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 1.3), metal);
    ship.add(hull);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.9), dark);
    cab.position.set(-0.45, 0.45, 0);
    ship.add(cab);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.7), new THREE.MeshStandardMaterial({ color: 0x0b2030, emissive: COOL, emissiveIntensity: 0.6 }));
    glass.position.set(-0.08, 0.5, 0);
    ship.add(glass);
    for (const z of [-0.67, 0.67]) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 0.05), stripe);
      s.position.set(0, 0.05, z);
      ship.add(s);
    }
    const winch = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.7, 16), dark);
    winch.rotation.x = Math.PI / 2;
    winch.position.set(0.6, 0.38, 0);
    ship.add(winch);
    for (const z of [-0.45, 0.45]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 12), dark);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(-1.05, 0, z);
      ship.add(pod);
    }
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

  // Trail of the head.
  const TRAIL = 28;
  const trailPos = new Float32Array(TRAIL * 3);
  const trailCol = new Float32Array(TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending }));
  scene.add(trail);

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
  function debrisMesh(d) {
    let g = salvage.get(d.id);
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
    } else {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.85, r * 0.12, 5), scrapMat);
      g.add(plate);
    }
    scene.add(g);
    salvage.set(d.id, g);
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

  function resize() {
    w = container.clientWidth || window.innerWidth;
    h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Portrait screens pull the camera back so the swing still fits.
    const portrait = h > w;
    camOffset.set(0, portrait ? 40 : 30, portrait ? 22 : 17);
    camera.updateProjectionMatrix();
  }
  resize();

  function render(world, fx, dt) {
    if (world.p.arenaRadius !== arenaR) {
      arenaR = world.p.arenaRadius;
      buildArena(arenaR);
    }
    const s = world.ship;

    // Camera follows the ship loosely, plus shake.
    const k = 1 - Math.exp(-dt * 4);
    focus.x += (s.x * 0.7 - focus.x) * k;
    focus.z += (s.y * 0.7 - focus.z) * k;
    camera.position.set(focus.x + camOffset.x + fx.shake.x, camOffset.y, focus.z + camOffset.z + fx.shake.y);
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
      const a = nodes[i];
      const b = nodes[i + 1];
      for (let j = 0; j < BEADS_PER_SEG && bi < MAX_BEADS; j++) {
        const t = (j + 0.5) / BEADS_PER_SEG;
        tmp.position.set(a.x + (b.x - a.x) * t, 0.3, a.y + (b.y - a.y) * t);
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

    const tr = fx.trail;
    for (let i = 0; i < TRAIL; i++) {
      const p = tr[Math.max(0, tr.length - TRAIL + i)] || { x: hd.x, y: hd.y, speed: 0 };
      trailPos[i * 3] = p.x;
      trailPos[i * 3 + 1] = 0.3;
      trailPos[i * 3 + 2] = p.y;
      const f = (i / TRAIL) * Math.min(1, Math.max(0, (p.speed - 4) / 20));
      trailCol[i * 3] = f;
      trailCol[i * 3 + 1] = f * 0.55;
      trailCol[i * 3 + 2] = f * 0.2;
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;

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
    for (const d of world.debris || []) {
      const g = debrisMesh(d);
      g.visible = !d.gone;
      if (!g.visible) continue;
      g.position.set(d.x, 0.3, d.y);
      g.rotation.set(0.35, -d.a, 0);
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
    const sp = fx.sparks;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = sp[i];
      if (p) {
        const f = p.life / p.max;
        sparkPos[i * 3] = p.x;
        sparkPos[i * 3 + 1] = 0.4;
        sparkPos[i * 3 + 2] = p.y;
        sparkCol[i * 3] = f * (p.hot ? 1 : 0.5);
        sparkCol[i * 3 + 1] = f * (p.hot ? 0.6 : 0.85);
        sparkCol[i * 3 + 2] = f * (p.hot ? 0.2 : 1);
      } else {
        sparkPos[i * 3 + 1] = -999;
      }
    }
    sparkGeo.attributes.position.needsUpdate = true;
    sparkGeo.attributes.color.needsUpdate = true;

    while (ringPool.length < fx.rings.length) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      scene.add(m);
      ringPool.push(m);
    }
    ringPool.forEach((m, i) => {
      const r = fx.rings[i];
      m.visible = !!r;
      if (!r) return;
      const t = 1 - r.life / r.max;
      m.position.set(r.x, 0.35, r.y);
      m.scale.setScalar(0.3 + r.size * t);
      m.material.color.setHex(r.color === 'cool' ? COOL : ORANGE);
      m.material.opacity = 1 - t;
    });

    renderer.render(scene, camera);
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
    renderer.dispose();
    renderer.domElement.remove();
  }

  return { name: '3d', render, resize, screenToWorld, worldToScreen, dispose, canvas: renderer.domElement };
}
