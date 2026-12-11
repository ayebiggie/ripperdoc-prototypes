import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { JOBS, getSurgeryStep } from '../jobs.js';
import { sound } from '../audio.js';

const DEFAULT_CAM_POS = new THREE.Vector3(0.15, 4.45, 4.95);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.15, 0.2, 0.45);

const BOLT_COORDS = [
  [-0.92, -0.52],
  [0.92, -0.52],
  [-0.92, 0.52],
  [0.92, 0.52]
];

const PAD_COORDS = [
  [-0.25, -0.34],
  [0.25, -0.34],
  [0.0, 0.36]
];

const SCRAP_POS = new THREE.Vector3(1.95, 0.26, 1.82);
const NEW_PART_HOME = new THREE.Vector3(-1.57, 0.26, 1.85);
const SOCKET_POS = new THREE.Vector3(0.15, 0.26, -0.2);

export class Proto3D {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.cb = callbacks;

    this.state = null;
    this.tool = 'driver';
    this.shadingMode = 'pbr'; // 'pbr' | 'cel'
    this.active = false;
    this.rafId = 0;
    this.lastTs = 0;

    this.hatchAnim = 0;
    this.boltAnim = [0, 0, 0, 0];
    this.dragKind = null; // 'old' | 'new' | null
    this.pointerDown = false;
    this.pointerNDC = new THREE.Vector2(99, 99);
    this.hoverType = null;
    this.weldFeedbackCooldown = 0;
    this.smokeTimer = 0;
    this.shake = 0;

    this.raycaster = new THREE.Raycaster();
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.68);
    this.workPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.32);

    this.shadedEntries = []; // { mesh, pbrMat, celMat, outline }
    this.particles = [];

    this._initRenderer();
    this._initScene();
    this._bindEvents();
    this.resize();
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#070b14');
    this.scene.fog = new THREE.FogExp2('#070b14', 0.048);

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 60);
    this.camera.position.copy(DEFAULT_CAM_POS);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.copy(DEFAULT_CAM_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 8.5;
    this.controls.minPolarAngle = 0.18;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.12;
    this.controls.mouseButtons = {
      LEFT: null,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE
    };

    // Cel gradient map (3 crisp steps)
    const gradData = new Uint8Array([70, 70, 70, 255, 165, 165, 165, 255, 255, 255, 255, 255]);
    this.toonGradient = new THREE.DataTexture(gradData, 3, 1);
    this.toonGradient.minFilter = THREE.NearestFilter;
    this.toonGradient.magFilter = THREE.NearestFilter;
    this.toonGradient.needsUpdate = true;

    this._buildLights();
    this._buildTableAndProps();
    this._buildForearmRig();
    this._buildToolCursor();
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight('#94a3b8', '#0f172a', 0.85);
    this.scene.add(hemi);

    const key = new THREE.SpotLight('#f8fafc', 42, 18, Math.PI / 4, 0.45, 1.4);
    key.position.set(0.2, 6.2, 1.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const cyanRim = new THREE.PointLight('#22d3ee', 14, 12);
    cyanRim.position.set(-3.4, 2.2, -1.8);
    this.scene.add(cyanRim);

    const magentaFill = new THREE.PointLight('#f43f5e', 11, 12);
    magentaFill.position.set(3.8, 2.0, 2.2);
    this.scene.add(magentaFill);

    this.weldLight = new THREE.PointLight('#fbbf24', 0, 4.5);
    this.weldLight.position.set(0, 1.0, 0);
    this.scene.add(this.weldLight);
  }

  _registerShadedMesh(geo, pbrOpts, celOpts, addOutline = true) {
    const pbrMat = new THREE.MeshStandardMaterial(pbrOpts);
    const celMat = new THREE.MeshToonMaterial({
      color: celOpts?.color ?? pbrOpts.color,
      emissive: celOpts?.emissive ?? pbrOpts.emissive ?? 0x000000,
      emissiveIntensity: celOpts?.emissiveIntensity ?? pbrOpts.emissiveIntensity ?? 1,
      gradientMap: this.toonGradient
    });

    const mesh = new THREE.Mesh(geo, this.shadingMode === 'cel' ? celMat : pbrMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    let outline = null;
    if (addOutline) {
      const edges = new THREE.EdgesGeometry(geo, 28);
      const lineMat = new THREE.LineBasicMaterial({ color: '#050811' });
      outline = new THREE.LineSegments(edges, lineMat);
      outline.visible = this.shadingMode === 'cel';
      outline.raycast = () => {};
      mesh.add(outline);
    }

    this.shadedEntries.push({ mesh, pbrMat, celMat, outline });
    return mesh;
  }

  _makeMatTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = 'rgba(34, 211, 238, 0.18)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }

    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 492, 492);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _makePcbTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#071318';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 4;
    for (let i = 24; i < 240; i += 36) {
      ctx.beginPath();
      ctx.moveTo(16, i);
      ctx.lineTo(140, i);
      ctx.lineTo(175, i + 18);
      ctx.lineTo(240, i + 18);
      ctx.stroke();
    }
    ctx.fillStyle = '#22d3ee';
    for (let i = 30; i < 230; i += 48) {
      ctx.fillRect(i, 24, 10, 10);
      ctx.fillRect(i + 14, 210, 10, 10);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildTableAndProps() {
    // Workbench Table
    const table = new THREE.Mesh(
      new THREE.BoxGeometry(16, 0.4, 12),
      new THREE.MeshStandardMaterial({ color: '#0b1120', roughness: 0.75, metalness: 0.25 })
    );
    table.position.set(0, -0.2, 0);
    table.receiveShadow = true;
    this.scene.add(table);

    // Surgical Anti-Static Mat
    const mat = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.04, 2.7),
      new THREE.MeshStandardMaterial({
        map: this._makeMatTexture(),
        roughness: 0.55,
        metalness: 0.15
      })
    );
    mat.position.set(0, 0.02, -0.15);
    mat.receiveShadow = true;
    this.scene.add(mat);

    // Scrap Bin (Right)
    this.scrapGroup = new THREE.Group();
    this.scrapGroup.position.copy(SCRAP_POS);
    const binOuter = this._registerShadedMesh(
      new THREE.BoxGeometry(1.15, 0.46, 1.35),
      { color: '#334155', metalness: 0.55, roughness: 0.45 },
      { color: '#334155' }
    );
    binOuter.position.y = -0.02;
    this.scrapGroup.add(binOuter);

    const binHole = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.12, 1.12),
      new THREE.MeshStandardMaterial({ color: '#020617', roughness: 0.9 })
    );
    binHole.position.y = 0.2;
    this.scrapGroup.add(binHole);

    this.binRim = new THREE.Mesh(
      new THREE.BoxGeometry(1.2, 0.06, 1.4),
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#f59e0b',
        emissiveIntensity: 0.25
      })
    );
    this.binRim.position.y = 0.22;
    this.scrapGroup.add(this.binRim);
    this.scene.add(this.scrapGroup);

    // Parts Tray (Front-Left, paired next to Scrap Bin on Front-Right)
    const trayGroup = new THREE.Group();
    trayGroup.position.set(-0.45, 0.08, 1.85);
    const trayBase = this._registerShadedMesh(
      new THREE.BoxGeometry(3.5, 0.12, 1.05),
      { color: '#475569', metalness: 0.72, roughness: 0.35 },
      { color: '#475569' }
    );
    trayGroup.add(trayBase);

    for (let i = -1; i <= 1; i++) {
      const pocket = new THREE.Mesh(
        new THREE.BoxGeometry(1.0, 0.03, 0.84),
        new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.8 })
      );
      pocket.position.set(i * 1.12, 0.06, 0);
      trayGroup.add(pocket);
    }

    // Decorative Cyber-Eye in center slot (tilted up cleanly toward camera)
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(-0.45, 0.24, 1.85);
    eyeGroup.rotation.x = -0.78;
    const eyeShell = this._registerShadedMesh(
      new THREE.SphereGeometry(0.18, 20, 16),
      { color: '#cbd5e1', metalness: 0.85, roughness: 0.2 },
      { color: '#cbd5e1' },
      false
    );
    const eyeHousing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.05, 16),
      new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.4, metalness: 0.6 })
    );
    eyeHousing.rotation.x = Math.PI / 2;
    eyeHousing.position.z = 0.155;
    const eyeLens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.06, 16),
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#ef4444',
        emissiveIntensity: 1.5
      })
    );
    eyeLens.rotation.x = Math.PI / 2;
    eyeLens.position.z = 0.165;
    eyeGroup.add(eyeShell, eyeHousing, eyeLens);
    this.scene.add(eyeGroup);

    // Decorative Neural Chip in right slot
    const chip = this._registerShadedMesh(
      new THREE.BoxGeometry(0.38, 0.07, 0.38),
      { color: '#1e293b', metalness: 0.6, roughness: 0.3 },
      { color: '#1e293b' }
    );
    chip.position.set(0.67, 0.17, 1.85);
    const chipCore = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.08, 0.16),
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#22d3ee',
        emissiveIntensity: 1.2
      })
    );
    chipCore.position.copy(chip.position);
    this.scene.add(trayGroup, chip, chipCore);
  }

  _buildForearmRig() {
    this.armGroup = new THREE.Group();
    this.armGroup.position.set(0, 0.26, -0.2);
    this.scene.add(this.armGroup);

    // Clamps
    for (const cx of [-1.45, 1.45]) {
      const clamp = this._registerShadedMesh(
        new THREE.BoxGeometry(0.24, 0.42, 1.65),
        { color: '#334155', metalness: 0.5, roughness: 0.5 },
        { color: '#334155' }
      );
      clamp.position.set(cx, -0.04, 0);
      this.armGroup.add(clamp);
    }

    // Outer Forearm Chassis (4 perimeter walls around recessed bay)
    const shellSpec = [
      { pos: [0, -0.14, 0], size: [3.2, 0.14, 1.42] }, // floor
      { pos: [-1.25, 0.08, 0], size: [0.7, 0.32, 1.42] }, // left wrist cuff
      { pos: [1.3, 0.08, 0], size: [0.6, 0.32, 1.36] }, // right hand knuckle block
      { pos: [0.05, 0.08, -0.63], size: [1.9, 0.32, 0.16] }, // top wall
      { pos: [0.05, 0.08, 0.63], size: [1.9, 0.32, 0.16] } // bottom wall
    ];
    for (const part of shellSpec) {
      const m = this._registerShadedMesh(
        new THREE.BoxGeometry(...part.size),
        { color: '#94a3b8', metalness: 0.82, roughness: 0.28 },
        { color: '#94a3b8' }
      );
      m.position.set(...part.pos);
      this.armGroup.add(m);
    }

    // Mechanical fingers on right
    for (let i = -1.5; i <= 1.5; i += 1) {
      const finger = this._registerShadedMesh(
        new THREE.BoxGeometry(0.45 - Math.abs(i) * 0.05, 0.14, 0.18),
        { color: '#64748b', metalness: 0.78, roughness: 0.32 },
        { color: '#64748b' }
      );
      finger.position.set(1.82, 0.02, i * 0.28);
      this.armGroup.add(finger);
    }

    // PCB Floor inside Bay
    const pcb = new THREE.Mesh(
      new THREE.PlaneGeometry(1.88, 1.08),
      new THREE.MeshStandardMaterial({
        map: this._makePcbTexture(),
        roughness: 0.45,
        metalness: 0.2
      })
    );
    pcb.rotation.x = -Math.PI / 2;
    pcb.position.set(0.05, -0.065, 0);
    pcb.receiveShadow = true;
    this.armGroup.add(pcb);

    // Spinning Mini Gears
    this.gears = [];
    for (const [gx, gz] of [[0.72, -0.38], [0.72, 0.38]]) {
      const gear = this._registerShadedMesh(
        new THREE.CylinderGeometry(0.14, 0.14, 0.06, 8),
        { color: '#cbd5e1', metalness: 0.88, roughness: 0.22 },
        { color: '#cbd5e1' }
      );
      gear.position.set(gx, -0.02, gz);
      this.armGroup.add(gear);
      this.gears.push(gear);
    }

    // Target Socket Glow Ring
    this.socketRing = new THREE.Mesh(
      new THREE.RingGeometry(0.32, 0.4, 24),
      new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.55
      })
    );
    this.socketRing.rotation.x = -Math.PI / 2;
    this.socketRing.position.set(0.15, -0.055, 0);
    this.armGroup.add(this.socketRing);

    // Hinged Hatch Pivot Group (hinged along back edge z = -0.62)
    this.hatchPivot = new THREE.Group();
    this.hatchPivot.position.set(0.05, 0.25, -0.62);
    this.armGroup.add(this.hatchPivot);

    this.hatchMesh = this._registerShadedMesh(
      new THREE.BoxGeometry(2.04, 0.07, 1.24),
      { color: '#cbd5e1', metalness: 0.82, roughness: 0.25 },
      { color: '#cbd5e1' }
    );
    this.hatchMesh.position.set(0, 0, 0.62);
    this.hatchMesh.userData = { kind: 'hatch' };
    this.hatchPivot.add(this.hatchMesh);

    this.hatchStripe = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.08, 0.2),
      new THREE.MeshStandardMaterial({
        color: '#22d3ee',
        emissive: '#22d3ee',
        emissiveIntensity: 0.7
      })
    );
    this.hatchStripe.position.set(0, 0.01, 0.62);
    this.hatchPivot.add(this.hatchStripe);

    // 4 Hex Bolts (with generous invisible hit cylinders for easy clicking)
    this.boltMeshes = [];
    for (let i = 0; i < 4; i++) {
      const bolt = this._registerShadedMesh(
        new THREE.CylinderGeometry(0.095, 0.095, 0.11, 6),
        { color: '#e2e8f0', metalness: 0.9, roughness: 0.2 },
        { color: '#e2e8f0' }
      );
      bolt.position.set(BOLT_COORDS[i][0] + 0.05, 0.3, BOLT_COORDS[i][1]);
      bolt.userData = { kind: 'bolt', index: i };

      const hitCyl = new THREE.Mesh(
        new THREE.CylinderGeometry(0.2, 0.2, 0.22, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitCyl.userData = { kind: 'bolt', index: i };
      bolt.add(hitCyl);

      this.armGroup.add(bolt);
      this.boltMeshes.push(bolt);
    }

    // 3 Wires Group (rebuilt on setState)
    this.wiresGroup = new THREE.Group();
    this.armGroup.add(this.wiresGroup);

    // Old Fried Servo Mesh
    this.oldServo = this._buildServoGroup('old');
    this.oldServo.position.copy(SOCKET_POS);
    this.scene.add(this.oldServo);

    // New Chrome Servo Mesh
    this.newServo = this._buildServoGroup('new');
    this.newServo.position.copy(NEW_PART_HOME);
    this.scene.add(this.newServo);

    // 3 Solder Pads & Progress Rings
    this.padMeshes = [];
    this.padRings = [];
    for (let i = 0; i < 3; i++) {
      const pad = this._registerShadedMesh(
        new THREE.CylinderGeometry(0.095, 0.095, 0.06, 16),
        { color: '#d97706', metalness: 0.85, roughness: 0.3 },
        { color: '#d97706' }
      );
      pad.position.set(PAD_COORDS[i][0] + 0.15, 0.16, PAD_COORDS[i][1]);
      pad.userData = { kind: 'pad', index: i };
      const padHitMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.16, 0.12, 12),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      padHitMesh.userData = { kind: 'pad', index: i };
      pad.add(padHitMesh);

      this.armGroup.add(pad);
      this.padMeshes.push(pad);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.11, 0.155, 24),
        new THREE.MeshBasicMaterial({
          color: '#fbbf24',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0
        })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pad.position.x, 0.2, pad.position.z);
      this.armGroup.add(ring);
      this.padRings.push(ring);
    }
  }

  _buildServoGroup(kind) {
    const g = new THREE.Group();
    const isOld = kind === 'old';
    const body = this._registerShadedMesh(
      new THREE.BoxGeometry(0.68, 0.24, 0.56),
      isOld
        ? { color: '#44403c', metalness: 0.4, roughness: 0.78 }
        : { color: '#e2e8f0', metalness: 0.9, roughness: 0.18 },
      { color: isOld ? '#57534e' : '#e2e8f0' }
    );
    g.add(body);

    const coreMat = new THREE.MeshStandardMaterial({
      color: isOld ? '#f97316' : '#22d3ee',
      emissive: isOld ? '#ea580c' : '#22d3ee',
      emissiveIntensity: isOld ? 0.6 : 1.4
    });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.26, 16), coreMat);
    g.add(core);

    if (!isOld) {
      this.newCoreMat = coreMat;
      this.newBodyMesh = body;
    }

    // Invisible slightly larger grab collider
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.42, 0.72),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.userData = { kind: isOld ? 'oldServo' : 'newServo' };
    g.add(hit);
    return g;
  }

  _rebuildWires() {
    while (this.wiresGroup.children.length > 0) {
      const child = this.wiresGroup.children[0];
      this.wiresGroup.remove(child);
      child.geometry?.dispose();
    }
    this.wireMeshes = [];

    if (!this.state) return;
    for (let i = 0; i < this.state.wires.length; i++) {
      const w = this.state.wires[i];
      const z = (i - 1) * 0.34;
      const color = w.type === 'burnt' ? '#ef4444' : '#22d3ee';

      const holder = new THREE.Group();
      if (!w.cut) {
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.85, 0.02, z),
          new THREE.Vector3(-0.55, 0.14, z + (i - 1) * 0.06),
          new THREE.Vector3(-0.22, 0.04, z)
        ]);
        const geo = new THREE.TubeGeometry(curve, 14, 0.045, 8, false);
        const mat = new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: w.type === 'burnt' ? 0.55 : 0.75,
          roughness: 0.35
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.userData = { kind: 'wire', index: i };
        holder.add(mesh);

        // Generous invisible hit cylinder for smooth clicking
        const hitGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.78, 8);
        hitGeo.rotateZ(Math.PI / 2);
        const hit = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.set(-0.54, 0.08, z);
        hit.userData = { kind: 'wire', index: i };
        holder.add(hit);
      } else {
        // Two recoiled cut halves
        for (const [x0, x1, dz] of [
          [-0.85, -0.68, 0.08],
          [-0.22, -0.38, -0.08]
        ]) {
          const c = new THREE.CatmullRomCurve3([
            new THREE.Vector3(x0, 0.02, z),
            new THREE.Vector3(x1, 0.1, z + dz)
          ]);
          const m = new THREE.Mesh(
            new THREE.TubeGeometry(c, 6, 0.038, 6, false),
            new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.6 })
          );
          holder.add(m);
        }
      }
      this.wiresGroup.add(holder);
      this.wireMeshes.push(holder);
    }
  }

  _buildToolCursor() {
    // Pivot around the exact tip (0,0,0) so the tip sits directly under the mouse ray
    this.toolCursor = new THREE.Group();
    const body = new THREE.Group();
    body.rotation.z = -0.35;

    this.toolHeadMat = new THREE.MeshStandardMaterial({
      color: '#22d3ee',
      emissive: '#22d3ee',
      emissiveIntensity: 0.9
    });
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.16, 10), this.toolHeadMat);
    tip.rotation.x = Math.PI;
    tip.position.y = 0.08;

    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.048, 0.42, 10),
      new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.85, roughness: 0.25 })
    );
    shaft.position.y = 0.36;

    body.add(tip, shaft);
    this.toolCursor.add(body);
    this.toolCursor.visible = false;
    this.scene.add(this.toolCursor);
  }

  _bindEvents() {
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);
    this._onContextMenu = (e) => e.preventDefault();
    this._onPointerLeave = () => {
      this.pointerDown = false;
      this.toolCursor.visible = false;
    };
    this._loop = this._tick.bind(this);

    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
  }

  destroy() {
    this.pause();
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.controls.dispose();
    this.renderer.dispose();
  }

  setState(state) {
    this.state = state;
    this.hatchAnim = state.hatchState === 'open' ? 1 : 0;
    this.boltAnim = state.bolts.map((b) => (b ? 0 : 1));
    this.dragKind = null;
    this.particles = [];
    this.shake = 0;

    const def = JOBS[state.jobId];
    if (this.newCoreMat) {
      this.newCoreMat.color.set(def.accent);
      this.newCoreMat.emissive.set(def.accent);
    }
    if (this.hatchStripe) {
      this.hatchStripe.material.color.set(def.accent);
      this.hatchStripe.material.emissive.set(def.accent);
    }

    this._syncMeshesToState();
    this._rebuildWires();
  }

  setTool(toolId) {
    this.tool = toolId;
    if (toolId !== 'grab') {
      this.dragKind = null;
      this._syncMeshesToState();
    }
    const colors = {
      driver: '#22d3ee',
      cutter: '#f43f5e',
      grab: '#e2e8f0',
      welder: '#f97316',
      coolant: '#67e8f9'
    };
    if (this.toolHeadMat) {
      const c = colors[toolId] || '#22d3ee';
      this.toolHeadMat.color.set(c);
      this.toolHeadMat.emissive.set(c);
    }
  }

  setShadingMode(mode) {
    this.shadingMode = mode === 'cel' ? 'cel' : 'pbr';
    for (const entry of this.shadedEntries) {
      entry.mesh.material = this.shadingMode === 'cel' ? entry.celMat : entry.pbrMat;
      if (entry.outline) {
        entry.outline.visible = this.shadingMode === 'cel';
      }
    }
  }

  resetCamera() {
    this.camera.position.copy(DEFAULT_CAM_POS);
    this.controls.target.copy(DEFAULT_CAM_TARGET);
    this.controls.update();
  }

  resume() {
    if (this.active) return;
    this.active = true;
    this.resize();
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this._loop);
  }

  pause() {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _updateNDC(e) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  _raycastTargets() {
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const targets = [];
    if (this.state?.hatchState === 'closed') {
      targets.push(...this.boltMeshes);
    } else if (this.state?.hatchState === 'open') {
      targets.push(...this.wiresGroup.children);
      targets.push(this.hatchMesh);
      if (this.state.oldServoState === 'installed') targets.push(this.oldServo);
      if (this.state.newServoState === 'installed') targets.push(...this.padMeshes);
    }
    if (this.state?.newServoState === 'tray') {
      targets.push(this.newServo);
    }
    return this.raycaster.intersectObjects(targets, true);
  }

  _extractHitData(hits) {
    for (const h of hits) {
      let obj = h.object;
      while (obj) {
        if (obj.userData && obj.userData.kind) {
          return { hit: h, data: obj.userData };
        }
        obj = obj.parent;
      }
    }
    return null;
  }

  _handlePointerMove(e) {
    this._updateNDC(e);
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    // Position floating 3D tool cursor tip directly on the raycasted surface or target
    const targetHits = this._raycastTargets();
    const found = this._extractHitData(targetHits);
    this.hoverType = found ? found.data : null;

    // Reset bolt hover tints, highlight hovered bolt
    for (let i = 0; i < this.boltMeshes.length; i++) {
      const b = this.boltMeshes[i];
      const isHover = this.tool === 'driver' && found?.data.kind === 'bolt' && found.data.index === i;
      b.scale.setScalar(isHover ? 1.18 : 1);
    }

    if (targetHits.length > 0) {
      this.toolCursor.visible = true;
      this.toolCursor.position.copy(targetHits[0].point);
      this.toolCursor.position.y += 0.03;
    } else {
      const surfaceHits = this.raycaster.intersectObjects([this.armGroup, this.scrapGroup], true);
      if (surfaceHits.length > 0) {
        this.toolCursor.visible = true;
        this.toolCursor.position.copy(surfaceHits[0].point);
        this.toolCursor.position.y += 0.03;
      } else {
        const hitPt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.workPlane, hitPt)) {
          this.toolCursor.visible = true;
          this.toolCursor.position.set(hitPt.x, hitPt.y + 0.03, hitPt.z);
        }
      }
    }

    if (this.dragKind) {
      const dragPt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.dragPlane, dragPt)) {
        const target = this.dragKind === 'old' ? this.oldServo : this.newServo;
        target.position.set(dragPt.x, 0.72, dragPt.z);
      }
    }
  }

  _handlePointerDown(e) {
    if (e.button !== 0 || !this.state || this.state.completed) return;
    this.pointerDown = true;
    this._updateNDC(e);
    const s = this.state;
    const def = JOBS[s.jobId];
    const hits = this._raycastTargets();
    const found = this._extractHitData(hits);
    if (!found) return;

    const hitData = found.data;
    const hitPoint = found.hit.point;

    // 1. Hex Driver
    if (this.tool === 'driver') {
      if (hitData.kind === 'bolt' && s.bolts[hitData.index]) {
        s.bolts[hitData.index] = false;
        sound.playBolt();
        this._spawnParticles(hitPoint, 12, '#38bdf8', 2.2);
        if (s.bolts.every((b) => !b)) {
          s.hatchState = 'open';
          sound.playHatch();
          this.shake = 0.08;
          this.cb.onDialogue(def.lines.onHatchOpen, 'calm');
        }
        this.cb.onStateChanged();
        return;
      }
      if (hitData.kind === 'hatch' && s.hatchState === 'open' && getSurgeryStep(s) === 4 && s.temp <= 38) {
        this._lockHatchAndFinish();
        return;
      }
    }

    if (
      (this.tool === 'grab' || this.tool === 'coolant') &&
      hitData.kind === 'hatch' &&
      s.hatchState === 'open' &&
      getSurgeryStep(s) === 4 &&
      s.temp <= 38
    ) {
      this._lockHatchAndFinish();
      return;
    }

    // 2. Wire Cutters
    if (this.tool === 'cutter' && hitData.kind === 'wire' && s.hatchState === 'open') {
      const w = s.wires[hitData.index];
      if (!w || w.cut) return;
      w.cut = true;
      if (w.type === 'burnt') {
        sound.playSnip();
        this._spawnParticles(hitPoint, 14, '#fbbf24', 2.5);
        if (s.wires.filter((x) => x.type === 'burnt').every((x) => x.cut)) {
          this.cb.onDialogue(def.lines.onGoodSnip, 'happy');
        }
      } else {
        sound.playShock();
        s.sync = Math.max(0, s.sync - 15);
        this.shake = 0.16;
        this._spawnParticles(hitPoint, 22, '#22d3ee', 3.4);
        this.cb.onDialogue(def.lines.onBadSnip, 'shocked');
      }
      this._rebuildWires();
      this.cb.onStateChanged();
      return;
    }

    // 3. Extractor / Grab
    if (this.tool === 'grab') {
      const burntDone = s.wires.filter((x) => x.type === 'burnt').every((x) => x.cut);
      if (hitData.kind === 'oldServo' && s.hatchState === 'open' && burntDone && s.oldServoState === 'installed') {
        sound.playPickup();
        s.oldServoState = 'removed';
        this.dragKind = 'old';
        this.oldServo.position.y = 0.72;
        this.cb.onStateChanged();
        return;
      }
      if (hitData.kind === 'newServo' && s.oldServoState === 'scrapped' && s.newServoState === 'tray') {
        sound.playPickup();
        this.dragKind = 'new';
        this.newServo.position.y = 0.72;
      }
    }
  }

  _handlePointerUp() {
    this.pointerDown = false;
    if (!this.dragKind || !this.state) return;

    const s = this.state;
    const def = JOBS[s.jobId];
    const kind = this.dragKind;
    this.dragKind = null;

    if (kind === 'old') {
      const dx = this.oldServo.position.x - SCRAP_POS.x;
      const dz = this.oldServo.position.z - SCRAP_POS.z;
      if (Math.hypot(dx, dz) < 0.95) {
        s.oldServoState = 'scrapped';
        sound.playSnap();
        this._spawnParticles(SCRAP_POS, 16, '#f59e0b', 2.4);
        this.cb.onDialogue(def.lines.onOldRemoved, 'happy');
      } else {
        s.oldServoState = 'installed';
      }
      this._syncMeshesToState();
      this.cb.onStateChanged();
      return;
    }

    if (kind === 'new') {
      const dx = this.newServo.position.x - SOCKET_POS.x;
      const dz = this.newServo.position.z - SOCKET_POS.z;
      if (s.hatchState === 'open' && Math.hypot(dx, dz) < 0.85) {
        s.newServoState = 'installed';
        sound.playSnap();
        this.shake = 0.09;
        this._spawnParticles(SOCKET_POS, 18, def.accent, 2.6);
        this.cb.onDialogue(def.lines.onNewInstalled, 'calm');
      }
      this._syncMeshesToState();
      this.cb.onStateChanged();
    }
  }

  _lockHatchAndFinish() {
    const s = this.state;
    const def = JOBS[s.jobId];
    s.hatchState = 'locked';
    s.completed = true;
    s.mood = 'happy';
    sound.playHatch();
    this.shake = 0.1;
    this._spawnParticles(SOCKET_POS, 28, '#10b981', 3.0);
    this.cb.onDialogue(def.lines.onComplete, 'happy');
    this.cb.onComplete();
  }

  _syncMeshesToState() {
    if (!this.state) return;
    const s = this.state;

    if (s.oldServoState === 'installed') {
      this.oldServo.visible = true;
      this.oldServo.position.copy(SOCKET_POS);
      this.oldServo.rotation.set(0, 0, 0);
    } else if (s.oldServoState === 'scrapped') {
      this.oldServo.visible = true;
      this.oldServo.position.set(SCRAP_POS.x, 0.32, SCRAP_POS.z);
      this.oldServo.rotation.set(0.2, 0.4, -0.25);
    }

    if (s.newServoState === 'tray') {
      this.newServo.visible = true;
      this.newServo.position.copy(NEW_PART_HOME);
    } else {
      this.newServo.visible = true;
      this.newServo.position.copy(SOCKET_POS);
    }

    const showPads = s.newServoState === 'installed';
    for (let i = 0; i < 3; i++) {
      this.padMeshes[i].visible = showPads;
      this.padRings[i].visible = showPads;
    }
  }

  _spawnParticles(origin, count, color, speed = 2.0) {
    const mat = new THREE.MeshBasicMaterial({ color });
    const geo = new THREE.BoxGeometry(0.045, 0.045, 0.045);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(origin);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: (Math.random() - 0.5) * speed * 1.4,
        vy: 0.6 + Math.random() * speed,
        vz: (Math.random() - 0.5) * speed * 1.4,
        life: 0.32 + Math.random() * 0.3,
        gravity: 5.5
      });
    }
  }

  _spawnMist(origin) {
    const mat = new THREE.MeshBasicMaterial({ color: '#67e8f9', transparent: true, opacity: 0.65 });
    const geo = new THREE.SphereGeometry(0.09, 8, 6);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(
        origin.x + (Math.random() - 0.5) * 0.25,
        origin.y + 0.08,
        origin.z + (Math.random() - 0.5) * 0.25
      );
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 0.7,
        vy: 0.4 + Math.random() * 0.5,
        vz: (Math.random() - 0.5) * 0.7,
        life: 0.45,
        gravity: -0.4
      });
    }
  }

  _tick(ts) {
    if (!this.active) return;
    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    this._update(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    this.rafId = requestAnimationFrame(this._loop);
  }

  _update(dt) {
    if (!this.state) return;
    const s = this.state;
    const def = JOBS[s.jobId];

    this.weldFeedbackCooldown = Math.max(0, this.weldFeedbackCooldown - dt);
    this.weldLight.intensity = Math.max(0, this.weldLight.intensity - dt * 28);

    // Subtle camera shake decay
    if (this.shake > 0.002) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake *= 0.85;
    }

    // Spin gears
    for (const g of this.gears) {
      g.rotation.y += dt * 1.8;
    }

    // Animate 3D hatch hinge & bolts
    const targetHatch = s.hatchState === 'open' ? 1 : 0;
    this.hatchAnim += (targetHatch - this.hatchAnim) * Math.min(1, dt * 10);
    this.hatchPivot.rotation.x = -1.62 * this.hatchAnim;

    for (let i = 0; i < 4; i++) {
      const target = s.bolts[i] ? 0 : 1;
      this.boltAnim[i] += (target - this.boltAnim[i]) * Math.min(1, dt * 12);
      const b = this.boltMeshes[i];
      b.position.y = 0.3 + this.boltAnim[i] * 0.55;
      b.rotation.y = this.boltAnim[i] * 6;
      b.visible = this.boltAnim[i] < 0.94;
    }

    // Highlight socket & scrap bin rim
    const awaitingNew = s.oldServoState === 'scrapped' && s.newServoState === 'tray';
    this.socketRing.material.color.set(def.accent);
    this.socketRing.material.opacity = awaitingNew || this.dragKind === 'new' ? 0.85 : 0.18;
    this.binRim.material.emissiveIntensity = this.dragKind === 'old' ? 1.5 : 0.2;

    if (!s.completed) {
      s.elapsed += dt;
      this.cb.onTick(dt);
    }

    // Smoke on fried servo
    if (s.hatchState === 'open' && s.oldServoState === 'installed') {
      this.smokeTimer += dt;
      if (this.smokeTimer >= 0.2) {
        this.smokeTimer = 0;
        this._spawnParticles(new THREE.Vector3(SOCKET_POS.x, 0.35, SOCKET_POS.z), 1, '#64748b', 0.45);
      }
    }

    // Thermal emissive glow on installed new core
    if (this.newCoreMat && s.newServoState === 'installed') {
      if (s.temp > 42) {
        const heat = Math.min(1, (s.temp - 38) / 70);
        this.newCoreMat.emissive.set('#ef4444').lerp(new THREE.Color(def.accent), 1 - heat);
        this.newCoreMat.emissiveIntensity = 1.2 + heat * 1.8;
      } else {
        this.newCoreMat.emissive.set(def.accent);
        this.newCoreMat.emissiveIntensity = 1.4;
      }
    }

    // Continuous Micro-Welder
    if (!s.completed && this.pointerDown && this.tool === 'welder' && s.newServoState === 'installed') {
      const hits = this._raycastTargets();
      const foundPad = this._extractHitData(hits);
      if (foundPad && foundPad.data.kind === 'pad') {
        const padHit = foundPad.hit;
        const idx = foundPad.data.index;
        const wasDone = s.solderProgress[idx] >= 1;
        s.solderProgress[idx] += def.weldSpeed * dt;
        s.temp = Math.min(120, s.temp + def.heatPerSec * dt);
        sound.playWeldTick();

        this.weldLight.position.copy(padHit.point).add(new THREE.Vector3(0, 0.25, 0));
        this.weldLight.intensity = 6 + Math.random() * 5;
        if (Math.random() < 0.75) {
          this._spawnParticles(padHit.point, 2, '#fbbf24', 2.4);
        }

        if (!wasDone && s.solderProgress[idx] >= 1) {
          sound.playWeldComplete();
          this._spawnParticles(padHit.point, 12, '#10b981', 2.2);
          if (s.solderProgress.every((p) => p >= 1)) {
            s.needsCooling = true;
            s.temp = Math.max(s.temp, 86);
            this.cb.onDialogue(def.lines.onWeldDone, 'calm');
          }
        }

        if (s.solderProgress[idx] > 1.25 && !s.solderScorched[idx]) {
          s.solderScorched[idx] = true;
          s.sync = Math.max(0, s.sync - 6);
          sound.playShock();
          this.shake = 0.14;
          this.cb.onDialogue(def.lines.onOverheat, 'shocked');
        } else if (s.temp > 105 && this.weldFeedbackCooldown <= 0) {
          this.weldFeedbackCooldown = 1.1;
          s.sync = Math.max(0, s.sync - 3);
          this.cb.onDialogue(def.lines.onOverheat, 'shocked');
        }

        this.cb.onStateChanged();
      }
    }

    // Update Solder Pad Rings
    if (s.newServoState === 'installed') {
      for (let i = 0; i < 3; i++) {
        const prog = s.solderProgress[i];
        const ring = this.padRings[i];
        ring.material.opacity = prog > 0 ? 0.9 : 0.2;
        ring.material.color.set(prog > 1.05 ? '#ef4444' : prog >= 1 ? '#10b981' : '#fbbf24');
        ring.scale.setScalar(0.85 + Math.min(1, prog) * 0.35);
      }
    }

    // Continuous Cryo Coolant
    if (!s.completed && this.pointerDown && this.tool === 'coolant' && s.hatchState === 'open') {
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const pt = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.workPlane, pt)) {
        if (Math.hypot(pt.x - SOCKET_POS.x, pt.z - SOCKET_POS.z) < 1.1) {
          sound.playCoolant();
          this._spawnMist(pt);
          if (s.temp > 30) {
            const prevTemp = s.temp;
            s.temp = Math.max(30, s.temp - 38 * dt);
            if (prevTemp > 38 && s.temp <= 38 && s.solderProgress.every((p) => p >= 1)) {
              this.cb.onDialogue(def.lines.onCooled, 'happy');
            }
            this.cb.onStateChanged();
          }
        }
      }
    }

    // Update 3D particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(Math.max(0.15, p.life * 2.2));
    }
  }
}
