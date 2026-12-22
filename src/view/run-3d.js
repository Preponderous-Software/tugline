// 3D meshes for run mode: enemies, their chains, turret shots and the player's twin head.
// Created by three-view.js; update() does nothing in the sandbox (no world.enemies).
import * as THREE from 'three';

const COLORS = { skiff: 0xe0503a, rival: 0xb8402e, turret: 0x3fb6a8, mine: 0xffd23f, boss: 0xd02a2a };

export function createRunMeshes(scene) {
  const dark = new THREE.MeshStandardMaterial({ color: 0x23262a, metalness: 0.5, roughness: 0.6 });
  const chainMat = new THREE.MeshStandardMaterial({ color: 0xa05a50, metalness: 0.5, roughness: 0.4, emissive: 0x200808 });
  const MAX_BEADS = 400;
  const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 6, 5), chainMat, MAX_BEADS);
  beads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  beads.count = 0;
  beads.frustumCulled = false;
  scene.add(beads);

  const MAX_SHOTS = 40;
  // White, so the per-instance colour is the colour you see (a batted slug is orange, as in 2D).
  const shotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const shotMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.42, 10, 8), shotMat, MAX_SHOTS);
  shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shotMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHOTS * 3), 3);
  shotMesh.count = 0;
  shotMesh.frustumCulled = false;
  scene.add(shotMesh);

  const ringGeo = new THREE.RingGeometry(1, 1.12, 40);
  // Keyed by the enemy object, not its id: ids restart at e1 in every new run world.
  const meshes = new Map(); // enemy -> { type, root, body, mat, hp, stun, glow, head, seen }
  // A dead enemy's meshes wait here for the next one of its type, so GPU buffers stop
  // growing wave after wave.
  const spare = new Map(); // type -> [mesh set]
  let frame = 0;
  const tmp = new THREE.Object3D();
  const col = new THREE.Color();

  function hull(e) {
    const T = e.type;
    const mat = new THREE.MeshStandardMaterial({ color: COLORS[T], metalness: 0.4, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0, flatShading: true });
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    if (T === 'skiff') {
      const dart = new THREE.Mesh(new THREE.ConeGeometry(0.7, 2, 4), mat);
      dart.rotation.z = -Math.PI / 2; // nose along +x
      dart.scale.set(e.r, 1, e.r);
      body.add(dart);
    } else if (T === 'rival' || T === 'boss') {
      const k = e.r;
      const hullMesh = new THREE.Mesh(new THREE.BoxGeometry(1.9 * k, 0.6 * k, 1.3 * k), mat);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.7 * k, 0.5 * k, 0.9 * k), dark);
      cab.position.set(-0.45 * k, 0.5 * k, 0);
      body.add(hullMesh, cab);
      if (T === 'boss') {
        for (const z of [-0.7, 0.7]) {
          const spike = new THREE.Mesh(new THREE.ConeGeometry(0.25 * k, 0.9 * k, 6), dark);
          spike.rotation.z = -Math.PI / 2;
          spike.position.set(1.1 * k, 0, z * k);
          body.add(spike);
        }
      }
    } else if (T === 'turret') {
      const buoy = new THREE.Mesh(new THREE.CylinderGeometry(e.r, e.r * 1.1, 1.0, 16), mat);
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.5, 10), dark);
      barrel.rotation.z = -Math.PI / 2;
      barrel.position.set(0.9, 0.3, 0);
      body.add(buoy, barrel);
    } else if (T === 'mine') {
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(e.r, 0), new THREE.MeshStandardMaterial({ color: 0x3a3428, roughness: 0.7 }));
      body.add(core);
      for (let i = 0; i < 6; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.5, 5), mat);
        const a = (i / 6) * Math.PI * 2;
        spike.position.set(Math.cos(a) * e.r, 0, Math.sin(a) * e.r);
        spike.rotation.set(0, -a, -Math.PI / 2);
        body.add(spike);
      }
    }
    // The lamps the 2D view draws: a turret's pink charge light, a mine's blinking red core.
    let lamp = null;
    if (T === 'turret' || T === 'mine') {
      lamp = new THREE.Mesh(new THREE.SphereGeometry(e.r * 0.36, 12, 8), new THREE.MeshBasicMaterial({ color: T === 'mine' ? 0xff3c28 : 0xff50c8, transparent: true }));
      lamp.position.y = T === 'mine' ? e.r : 0.55;
      body.add(lamp);
    }
    // Contextual health ring and stun ring, flat on the floor.
    const hp = new THREE.Mesh(new THREE.RingGeometry(e.r + 0.25, e.r + 0.42, 40, 1, Math.PI / 2, Math.PI * 2), new THREE.MeshBasicMaterial({ color: 0xff9a40, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    hp.rotation.x = -Math.PI / 2;
    hp.position.y = 0.05;
    hp.userData.k = 1;
    root.add(hp);
    const stun = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.7, side: THREE.DoubleSide }));
    stun.rotation.x = -Math.PI / 2;
    stun.scale.setScalar(e.r + 0.7);
    root.add(stun);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(e.r * 1.5, 16, 10), new THREE.MeshBasicMaterial({ color: 0xff5030, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
    root.add(glow);
    let head = null;
    if (e.flail) {
      head = new THREE.Mesh(new THREE.DodecahedronGeometry(e.flail.head.r, 0), new THREE.MeshStandardMaterial({ color: 0x5a1a1a, emissive: 0xff2a2a, emissiveIntensity: 0.5, flatShading: true }));
      scene.add(head);
    }
    scene.add(root);
    return { type: T, root, body, mat, hp, stun, glow, head, lamp, seen: 0 };
  }

  function acquire(e) {
    const m = spare.get(e.type)?.pop();
    if (!m) return hull(e);
    m.root.visible = true;
    if (m.head) m.head.visible = true;
    m.body.rotation.set(0, 0, 0);
    return m;
  }

  function release(m) {
    m.root.visible = false;
    if (m.head) m.head.visible = false;
    if (!spare.has(m.type)) spare.set(m.type, []);
    spare.get(m.type).push(m);
  }

  /** Two beads per chain segment, written from index `bi`; returns the next free index. */
  function addBeads(nodes, bi, mesh = beads, max = MAX_BEADS) {
    for (let i = 0; i < nodes.length - 1 && bi < max; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      for (let j = 0; j < 2 && bi < max; j++) {
        const t = (j + 0.5) / 2;
        tmp.position.set(a.x + (b.x - a.x) * t, 0.3, a.y + (b.y - a.y) * t);
        tmp.scale.setScalar(1);
        tmp.rotation.set(0, 0, 0);
        tmp.updateMatrix();
        mesh.setMatrixAt(bi++, tmp.matrix);
      }
    }
    return bi;
  }

  let twinHead = null;

  // Versus: player 2's tug in blue (hull, cab, head, health and stun rings), built on first use.
  let vs = null;
  function buildVersus(world) {
    const p2 = world.versus.p2;
    const k = p2.r;
    const mat = new THREE.MeshStandardMaterial({ color: 0x2f8fd0, metalness: 0.4, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0, flatShading: true });
    const root = new THREE.Group();
    const body = new THREE.Group();
    body.add(new THREE.Mesh(new THREE.BoxGeometry(1.9 * k, 0.6 * k, 1.3 * k), mat));
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.7 * k, 0.5 * k, 0.9 * k), dark);
    cab.position.set(-0.45 * k, 0.5 * k, 0);
    body.add(cab);
    root.add(body);
    const hp = new THREE.Mesh(new THREE.RingGeometry(1.35, 1.5, 48, 1, Math.PI / 2, Math.PI * 2), new THREE.MeshBasicMaterial({ color: 0x3fc2ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    hp.rotation.x = -Math.PI / 2;
    hp.position.y = 0.05;
    hp.userData.k = 1;
    root.add(hp);
    const stun = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.7, side: THREE.DoubleSide }));
    stun.rotation.x = -Math.PI / 2;
    stun.scale.setScalar(k + 0.7);
    root.add(stun);
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x14507a, emissive: 0x3fc2ff, emissiveIntensity: 0.5, flatShading: true }));
    // Its own blue chain beads, so the two chains read apart.
    const beads2 = new THREE.InstancedMesh(new THREE.SphereGeometry(0.19, 8, 6), new THREE.MeshStandardMaterial({ color: 0x7fc4ec, metalness: 0.6, roughness: 0.35, emissive: 0x0a2a40 }), 40);
    beads2.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    beads2.frustumCulled = false;
    beads2.count = 0;
    scene.add(root, head, beads2);
    return { root, body, mat, hp, stun, head, beads: beads2, yaw: 0 };
  }

  function updateVersus(world, fx, dt, bi) {
    const v = world.versus;
    if (!v) {
      if (vs) vs.root.visible = vs.head.visible = vs.beads.visible = false;
      return bi;
    }
    if (!vs) vs = buildVersus(world);
    vs.root.visible = vs.head.visible = vs.beads.visible = true;
    const p2 = v.p2;
    vs.root.position.set(p2.x, 0, p2.y);
    const th = p2.thrust || { x: 0, y: 0 };
    if (Math.hypot(th.x, th.y) > 1) {
      let d = Math.atan2(-th.y, th.x) - vs.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      vs.yaw += d * Math.min(1, dt * 8);
    }
    vs.body.rotation.y = vs.yaw;
    vs.mat.emissive.setHex(0xffffff);
    vs.mat.emissiveIntensity = (fx.flash.get('p2') || 0) * 8;
    const hpk = Math.max(0, p2.hp / world.p.shipHp);
    vs.hp.visible = hpk < 0.999;
    if (vs.hp.visible && Math.abs(vs.hp.userData.k - hpk) > 0.01) {
      vs.hp.userData.k = hpk;
      vs.hp.geometry.dispose();
      vs.hp.geometry = new THREE.RingGeometry(1.35, 1.5, 48, 1, Math.PI / 2, Math.PI * 2 * hpk);
    }
    vs.stun.visible = p2.stun > 0;
    const hd = v.flail.head;
    vs.head.position.set(hd.x, 0.3, hd.y);
    vs.head.scale.setScalar(hd.r);
    vs.head.rotation.y += dt * 4;
    vs.head.material.emissive.setHex(p2.stun > 0 ? 0x7fd8ff : 0x3fc2ff);
    vs.beads.count = addBeads(v.flail.nodes, 0, vs.beads, 40);
    vs.beads.instanceMatrix.needsUpdate = true;
    return bi;
  }

  // The ghost: your best run today as pale, see-through meshes (tug, head, chain beads) with a faint
  // outline on the tug and head so they are easy to pick out, built on first use.
  let gh = null;
  function buildGhost() {
    const mat = new THREE.MeshBasicMaterial({ color: 0xbfe0ff, transparent: true, opacity: 0.34, depthWrite: false });
    const rimMat = new THREE.LineBasicMaterial({ color: 0xdcefff, transparent: true, opacity: 0.7, depthWrite: false });
    const rim = (mesh) => mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), rimMat));
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.6, 1.3), mat));
    const cab = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.9), mat);
    cab.position.set(-0.45, 0.5, 0);
    root.add(cab);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), mat);
    const beads3 = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6), mat, 40);
    beads3.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    beads3.frustumCulled = false;
    beads3.count = 0;
    for (const m of [...root.children, head]) rim(m);
    scene.add(root, head, beads3);
    return { root, head, beads: beads3 };
  }

  function updateGhost(world, dt) {
    const g = world.ghost;
    if (!g || world.ghostHidden) {
      if (gh) gh.root.visible = gh.head.visible = gh.beads.visible = false;
      return;
    }
    if (!gh) gh = buildGhost();
    gh.root.visible = gh.head.visible = gh.beads.visible = true;
    const gw = g.world;
    const s = gw.ship;
    gh.root.position.set(s.x, 0, s.y);
    const th = s.thrust || { x: 0, y: 0 };
    if (Math.hypot(th.x, th.y) > 1) gh.root.rotation.y = Math.atan2(-th.y, th.x);
    gh.head.position.set(gw.head.x, 0.3, gw.head.y);
    gh.head.scale.setScalar(gw.head.r);
    gh.head.rotation.y += dt * 2;
    gh.beads.count = addBeads(gw.nodes, 0, gh.beads, 40);
    gh.beads.instanceMatrix.needsUpdate = true;
  }

  function update(world, fx, dt) {
    updateGhost(world, dt);
    const enemies = world.enemies || [];
    frame++;
    let bi = 0;
    const s = world.ship;
    for (const e of enemies) {
      if (e.dead) continue;
      let m = meshes.get(e);
      if (!m) {
        m = acquire(e);
        meshes.set(e, m);
      }
      m.seen = frame;
      m.root.position.set(e.x, 0, e.y);
      const ang = e.type === 'skiff' && e.state === 'charge' ? Math.atan2(e.cy, e.cx) : Math.atan2(s.y - e.y, s.x - e.x);
      m.body.rotation.y = e.type === 'mine' ? m.body.rotation.y + dt * (e.batted > 0 ? 8 : 1) : -ang;
      const fl = fx.flash.get(e.id) || 0;
      m.mat.emissiveIntensity = fl * 8;
      const hpk = Math.max(0, e.hp / e.maxHp);
      m.hp.visible = hpk < 0.999;
      if (m.hp.visible && Math.abs(m.hp.userData.k - hpk) > 0.02) {
        m.hp.userData.k = hpk;
        m.hp.geometry.dispose();
        m.hp.geometry = new THREE.RingGeometry(e.r + 0.25, e.r + 0.42, 40, 1, Math.PI / 2, Math.PI * 2 * hpk);
      }
      m.stun.visible = e.stun > 0 && e.type !== 'mine';
      // Grabbable (stunned, not already held): the ring turns white and pulses.
      const grabbable = m.stun.visible && e.grabbable && !e.held;
      m.stun.material.color.setHex(grabbable ? 0xffffff : 0x7fd8ff);
      m.stun.scale.setScalar(e.r + 0.7 + (grabbable ? 0.25 * (1 + Math.sin(world.t * 18)) / 2 : 0));
      // Telegraphs: skiff lining up a charge, turret about to fire, armed mine.
      let tele = 0;
      if (e.type === 'skiff' && (e.state === 'aim' || e.state === 'charge')) tele = 1;
      if (e.type === 'turret') tele = Math.max(0, 1 - e.fire / 0.8);
      if (e.type === 'mine') tele = (Math.sin(world.t * (e.batted > 0 ? 30 : 8)) + 1) / 2;
      m.glow.visible = tele > 0.05;
      m.glow.material.opacity = 0.35 * tele;
      if (m.lamp) m.lamp.material.opacity = 0.3 + 0.7 * tele;
      if (e.flail) {
        bi = addBeads(e.flail.nodes, bi);
        const hd = e.flail.head;
        m.head.position.set(hd.x, 0.3, hd.y);
        m.head.rotation.y += dt * 4;
        m.head.material.emissive.setHex(e.stun > 0 ? 0x7fd8ff : 0xff2a2a);
      }
    }
    for (const [e, m] of meshes) {
      if (m.seen === frame) continue;
      release(m);
      meshes.delete(e);
    }

    // The player's twin head (upgrade).
    const twins = world.extraFlails || [];
    for (const fl of twins) bi = addBeads(fl.nodes, bi);
    if (twins.length && !twinHead) {
      twinHead = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x7a7068, metalness: 0.6, roughness: 0.4, emissive: 0xffa040, emissiveIntensity: 0.3, flatShading: true }));
      scene.add(twinHead);
    }
    if (twinHead) {
      twinHead.visible = twins.length > 0;
      if (twins.length) {
        const hd = twins[0].head;
        twinHead.position.set(hd.x, 0.3, hd.y);
        twinHead.scale.setScalar(hd.r);
        twinHead.rotation.y += dt * 3;
      }
    }
    bi = updateVersus(world, fx, dt, bi);
    beads.count = bi;
    beads.instanceMatrix.needsUpdate = true;

    const shots = world.shots || [];
    let si = 0;
    for (const sh of shots) {
      if (si >= MAX_SHOTS) break;
      tmp.position.set(sh.x, 0.4, sh.y);
      tmp.scale.setScalar(sh.r / 0.35);
      tmp.updateMatrix();
      shotMesh.setMatrixAt(si, tmp.matrix);
      shotMesh.setColorAt(si, col.setHex(sh.batted ? 0xffa040 : 0xff50c8));
      si++;
    }
    shotMesh.count = si;
    shotMesh.instanceMatrix.needsUpdate = true;
    if (shotMesh.instanceColor) shotMesh.instanceColor.needsUpdate = true;
  }

  return { update };
}
