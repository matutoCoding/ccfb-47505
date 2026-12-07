/**
 * three.js 冰壶竞技场：
 *  - 标准尺寸冰场（标线 / 大本营 / Hack / 挡板 / 标注）
 *  - 多只壶的 Three 网格与同步（位置 + 旋转）
 *  - 粗轨迹线（Line2）/ 虚线对比轨迹 / 碰撞标记
 *  - 刷冰动画（双刷把头往复 + 冰屑粒子）
 *  - 比赛视角（Behind-hack 高位）与俯视视角的平滑切换 + OrbitControls
 *  - 冰面点击放置预置壶（射线检测）
 *  - 单一 rAF 循环，内部维护 FPS 平滑值
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { RINK, HOUSE_R, STONE, TEAM_COLORS } from '../sim/rink';
import type { CameraMode, IceCondition, SweepZone, TeamId } from '../sim/types';
import { makeGraniteTexture, makeIceTexture, makeTextSprite } from './textures';

export interface StoneViewState {
  id: string;
  team: TeamId;
  x: number;
  z: number;
  angle: number;
}

export interface TrailItem {
  id: string;
  color: number;
  points: { x: number; z: number }[];
}

export interface OverlayLine {
  key: string;
  color: number;
  points: { x: number; z: number }[];
  dashed?: boolean;
  opacity?: number;
  lineWidth?: number;
}

export interface Marker {
  x: number;
  z: number;
  color?: number;
  kind?: 'collision' | 'stop';
}

interface CameraPose {
  eye: THREE.Vector3;
  target: THREE.Vector3;
  up: THREE.Vector3;
}

interface TrailLayer {
  line: Line2;
  mat: LineMaterial;
  geo: LineGeometry;
  count: number;
}

const EASE_IN_OUT = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Arena {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  fps = 60;
  onFrame: ((dt: number) => void) | null = null;

  private container: HTMLElement;
  private clock = new THREE.Clock();
  private raf = 0;
  private elapsed = 0;
  private fpsEma = 60;
  private resizeObs: ResizeObserver;
  private width = 1;
  private height = 1;

  private iceMesh!: THREE.Mesh;
  private iceMat!: THREE.MeshPhysicalMaterial;
  private graniteTex: THREE.CanvasTexture;
  private rinkGroup = new THREE.Group();
  private zoneGroup = new THREE.Group();
  private stoneGroup = new THREE.Group();
  private trailGroup = new THREE.Group();
  private overlayGroup = new THREE.Group();
  private markerGroup = new THREE.Group();

  private stoneMeshes = new Map<string, THREE.Group>();
  private trails = new Map<string, TrailLayer>();
  private lineMats = new Set<LineMaterial>();

  private broomA!: THREE.Group;
  private broomB!: THREE.Group;
  private spray!: THREE.Points;
  private sprayPos!: Float32Array;
  private sprayVel!: Float32Array;
  private sprayLife!: Float32Array;
  private sprayEmitAcc = 0;
  private readonly sprayMax = 180;

  sweepFx: { active: boolean; x: number; z: number; heading: number; intensity: number } = {
    active: false, x: 0, z: 0, heading: 0, intensity: 0,
  };

  private ghost!: THREE.Group;
  private placement = false;
  private placeTeam: TeamId = 0;
  private onPick: ((x: number, z: number) => void) | null = null;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private downX = 0;
  private downY = 0;
  private pointerDown = false;

  private camTween: {
    t: number; dur: number;
    fromPos: THREE.Vector3; toPos: THREE.Vector3;
    fromQ: THREE.Quaternion; toQ: THREE.Quaternion;
    fromTarget: THREE.Vector3; toTarget: THREE.Vector3;
    toUp: THREE.Vector3;
  } | null = null;
  private cameraMode: CameraMode = 'broadcast';

  private poses: Record<CameraMode, CameraPose>;

  constructor(container: HTMLElement) {
    this.container = container;
    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(this.width, this.height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a1120);

    this.camera = new THREE.PerspectiveCamera(50, this.width / this.height, 0.1, 400);

    this.poses = {
      // 比赛视角：投壶端后方高位，约 16° 俯角，整条冰道纵深入画，远端大本营位于画面上中部
      broadcast: {
        eye: new THREE.Vector3(0, 10.5, -12.5),
        target: new THREE.Vector3(0, 0.2, 24),
        up: new THREE.Vector3(0, 1, 0),
      },
      // 俯视：正上方战术地图（up 取 +z 使远端大本营在画面上方、+x 在画面左）
      top: {
        eye: new THREE.Vector3(0, 52, RINK.length / 2),
        target: new THREE.Vector3(0, 0, RINK.length / 2),
        up: new THREE.Vector3(0, 0, 1),
      },
    };
    const p0 = this.poses.broadcast;
    this.camera.position.copy(p0.eye);
    this.camera.up.copy(p0.up);
    this.camera.lookAt(p0.target);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(p0.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 130;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.update();

    this.graniteTex = makeGraniteTexture();

    this.buildLights();
    this.buildArenaFloor();
    this.buildRink(DEFAULT_ICE_COND);
    this.buildBoardsAndHacks();
    this.buildLabels();
    this.buildBrooms();
    this.buildSpray();
    this.buildGhost();

    this.scene.add(this.rinkGroup, this.zoneGroup, this.markerGroup, this.overlayGroup, this.trailGroup, this.stoneGroup);

    this.bindPointer();
    this.resizeObs = new ResizeObserver(() => this.handleResize());
    this.resizeObs.observe(container);

    this.loop();
  }

  /* ---------------- 场景构建 ---------------- */

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xeaf2ff, 0x1b2436, 1.05);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(7, 30, -8);
    key.target.position.set(0, 0, 23);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 95;
    key.shadow.camera.left = -15;
    key.shadow.camera.right = 15;
    key.shadow.camera.top = 50;
    key.shadow.camera.bottom = -6;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    this.scene.add(key, key.target);

    const fill = new THREE.DirectionalLight(0x9db8ff, 0.5);
    fill.position.set(-12, 18, 40);
    this.scene.add(fill);
  }

  private buildArenaFloor(): void {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({ color: 0x0c1426, roughness: 0.9, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.08, RINK.length / 2);
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  private addStrip(x: number, z: number, widthX: number, lengthZ: number, color: number, y = 0.006, opacity = 1): THREE.Mesh {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(widthX, lengthZ), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    this.rinkGroup.add(mesh);
    return mesh;
  }

  private addDisc(x: number, z: number, r: number, color: number, y: number): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.CircleGeometry(r, 72),
      new THREE.MeshBasicMaterial({ color }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    this.rinkGroup.add(mesh);
    return mesh;
  }

  private buildRink(ice: IceCondition): void {
    // 冰面
    const tex = makeIceTexture(ice);
    this.iceMat = new THREE.MeshPhysicalMaterial({
      map: tex,
      color: 0xffffff,
      roughness: 0.34,
      metalness: 0.0,
      clearcoat: 0.75,
      clearcoatRoughness: 0.28,
    });
    this.iceMesh = new THREE.Mesh(new THREE.PlaneGeometry(RINK.width, RINK.length), this.iceMat);
    this.iceMesh.rotation.x = -Math.PI / 2;
    this.iceMesh.position.set(0, 0, RINK.length / 2);
    this.iceMesh.receiveShadow = true;
    this.rinkGroup.add(this.iceMesh);

    // 中线 / 边线
    this.addStrip(0, RINK.length / 2, 0.045, RINK.length, 0x334155, 0.004);
    this.addStrip(-RINK.sideLineX, RINK.length / 2, 0.045, RINK.length, 0xe2e8f0, 0.004);
    this.addStrip(RINK.sideLineX, RINK.length / 2, 0.045, RINK.length, 0xe2e8f0, 0.004);

    // Hog 线（粗红）
    this.addStrip(0, RINK.nearHogZ, RINK.width, 0.12, 0xd11f1f, 0.006);
    this.addStrip(0, RINK.hogZ, RINK.width, 0.12, 0xd11f1f, 0.006);
    // Back 线
    this.addStrip(0, RINK.nearBackZ, RINK.width, 0.05, 0x8f1d1d, 0.006);
    this.addStrip(0, RINK.backZ, RINK.width, 0.05, 0x8f1d1d, 0.006);

    // 远端大本营（绘制顺序：大圈在下）
    const tz = RINK.teeZ;
    this.addDisc(0, tz, HOUSE_R.twelve, 0x1d4ed8, 0.008);
    this.addDisc(0, tz, HOUSE_R.eight, 0xf8fafc, 0.009);
    this.addDisc(0, tz, HOUSE_R.four, 0xd7263d, 0.010);
    this.addDisc(0, tz, HOUSE_R.button, 0xffffff, 0.011);
    this.addDisc(0, tz, 0.035, 0x7f1d1d, 0.012);
    // Tee 线压在营圈之上
    this.addStrip(0, tz, RINK.width, 0.045, 0xb91c1c, 0.014);
    // 近端简化营圈（投壶端身后，对称画出）
    const nz = RINK.nearTeeZ;
    this.addDisc(0, nz, HOUSE_R.twelve, 0x1d4ed8, 0.008);
    this.addDisc(0, nz, HOUSE_R.eight, 0xf8fafc, 0.009);
    this.addDisc(0, nz, HOUSE_R.four, 0xd7263d, 0.010);
    this.addDisc(0, nz, HOUSE_R.button, 0xffffff, 0.011);
    this.addStrip(0, nz, RINK.width, 0.045, 0xb91c1c, 0.014);
  }

  private buildBoardsAndHacks(): void {
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55 });
    const kickMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5 });
    const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.rinkGroup.add(m);
      return m;
    };
    for (const sx of [-1, 1]) {
      addBox(0.1, 0.2, RINK.length + 0.25, sx * RINK.boardX, 0.1, RINK.length / 2, boardMat);
      addBox(0.12, 0.07, RINK.length + 0.25, sx * RINK.boardX, 0.035, RINK.length / 2, kickMat);
    }
    addBox(RINK.boardX * 2 + 0.2, 0.2, 0.1, 0, 0.1, RINK.boardZMin, boardMat);
    addBox(RINK.boardX * 2 + 0.2, 0.2, 0.1, 0, 0.1, RINK.boardZMax, boardMat);

    // Hack（双蹬脚块）
    const hackMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7 });
    for (const hz of [RINK.hackZ, RINK.farHackZ]) {
      const hack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.07, 0.18), hackMat);
      hack.position.set(0, 0.035, hz);
      hack.castShadow = true;
      this.rinkGroup.add(hack);
      for (const ox of [-0.07, 0.07]) {
        const peg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.12), hackMat);
        peg.position.set(ox, 0.09, hz - 0.02);
        this.rinkGroup.add(peg);
      }
    }
  }

  private buildLabels(): void {
    const labels: [string, number, number, string][] = [
      ['Hack 掷壶点', 1.55, RINK.hackZ, '#cbd5e1'],
      ['近端 Hog 线', 1.95, RINK.nearHogZ, '#fca5a5'],
      ['远端 Hog 线', 1.95, RINK.hogZ, '#fca5a5'],
      ['Tee 营心', 1.95, RINK.teeZ, '#fde68a'],
      ['底线', 1.95, RINK.backZ, '#fca5a5'],
    ];
    for (const [text, x, z, color] of labels) {
      const sp = makeTextSprite(text, color, 0.8);
      sp.position.set(x, 0.55, z);
      this.rinkGroup.add(sp);
    }
  }

  /* ---------------- 刷冰动效 ---------------- */

  private makeBroom(): THREE.Group {
    const g = new THREE.Group();
    const headMat = new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.6 });
    const brushMat = new THREE.MeshStandardMaterial({ color: 0x164e63, roughness: 0.9 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.3 });
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.05, 0.11), headMat);
    head.position.y = 0.035;
    head.castShadow = true;
    g.add(head);
    const brush = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.025, 0.12), brushMat);
    brush.position.y = 0.012;
    g.add(brush);
    // 手柄从刷头向后上方倾斜（本地 -Z 为壶后方）
    const a = new THREE.Vector3(0, 0.06, 0);
    const b = new THREE.Vector3(0, 1.15, -0.42);
    const handle = this.cylinderBetween(a, b, 0.014, handleMat);
    g.add(handle);
    return g;
  }

  private cylinderBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = true;
    return mesh;
  }

  private buildBrooms(): void {
    this.broomA = this.makeBroom();
    this.broomB = this.makeBroom();
    this.broomA.visible = false;
    this.broomB.visible = false;
    this.scene.add(this.broomA, this.broomB);
  }

  private buildSpray(): void {
    this.sprayPos = new Float32Array(this.sprayMax * 3);
    this.sprayVel = new Float32Array(this.sprayMax * 3);
    this.sprayLife = new Float32Array(this.sprayMax);
    for (let i = 0; i < this.sprayMax; i++) this.sprayPos[i * 3 + 1] = -999;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.sprayPos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xe0f2fe,
      size: 0.045,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.spray = new THREE.Points(geo, mat);
    this.spray.frustumCulled = false;
    this.scene.add(this.spray);
  }

  private buildGhost(): void {
    this.ghost = this.makeStoneGroup('ghost', 0, true);
    this.ghost.visible = false;
    this.scene.add(this.ghost);
  }

  /* ---------------- 壶网格 ---------------- */

  private makeStoneGroup(id: string, team: TeamId, ghost = false): THREE.Group {
    const g = new THREE.Group();
    const granite = new THREE.MeshStandardMaterial({
      map: this.graniteTex,
      color: ghost ? 0x9fb4c8 : 0xffffff,
      roughness: 0.36,
      metalness: 0.08,
      transparent: ghost,
      opacity: ghost ? 0.55 : 1,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x3f444d, roughness: 0.55, transparent: ghost, opacity: ghost ? 0.5 : 1 });
    const teamMat = new THREE.MeshStandardMaterial({
      color: TEAM_COLORS[team], roughness: 0.35, metalness: 0.25,
      transparent: ghost, opacity: ghost ? 0.6 : 1,
    });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(STONE.radius, STONE.radius * 0.97, 0.105, 44), granite);
    body.position.y = 0.058;
    body.castShadow = !ghost;
    body.receiveShadow = true;
    g.add(body);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(STONE.radius * 0.9, STONE.radius * 0.9, 0.022, 44), dark);
    band.position.y = 0.014;
    g.add(band);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(STONE.radius * 0.86, STONE.radius * 0.98, 0.026, 44), granite);
    cap.position.y = 0.12;
    cap.castShadow = !ghost;
    g.add(cap);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(STONE.radius * 0.62, 0.012, 10, 40), teamMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.137;
    g.add(ring);

    for (const ox of [-0.055, 0.055]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.075, 12), teamMat);
      post.position.set(ox, 0.175, 0);
      post.castShadow = !ghost;
      g.add(post);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.14, 14), teamMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.y = 0.215;
    bar.castShadow = !ghost;
    g.add(bar);

    g.userData.id = id;
    return g;
  }

  syncStones(views: StoneViewState[]): void {
    const seen = new Set<string>();
    for (const v of views) {
      seen.add(v.id);
      let g = this.stoneMeshes.get(v.id);
      if (!g) {
        g = this.makeStoneGroup(v.id, v.team);
        this.stoneGroup.add(g);
        this.stoneMeshes.set(v.id, g);
      }
      g.position.set(v.x, 0, v.z);
      g.rotation.y = v.angle;
    }
    for (const [id, g] of [...this.stoneMeshes]) {
      if (!seen.has(id)) {
        this.stoneGroup.remove(g);
        this.disposeObject(g);
        this.stoneMeshes.delete(id);
      }
    }
  }

  clearStones(): void {
    for (const g of this.stoneMeshes.values()) {
      this.stoneGroup.remove(g);
      this.disposeObject(g);
    }
    this.stoneMeshes.clear();
  }

  /* ---------------- 轨迹 ---------------- */

  updateTrails(items: TrailItem[]): void {
    const seen = new Set<string>();
    for (const item of items) {
      seen.add(item.id);
      const flat: number[] = [];
      for (const p of item.points) flat.push(p.x, 0.03, p.z);
      let layer = this.trails.get(item.id);
      if (!layer) {
        const geo = new LineGeometry();
        const mat = new LineMaterial({
          color: item.color,
          linewidth: 3.2,
          transparent: true,
          opacity: 0.95,
        });
        mat.resolution.set(this.width, this.height);
        this.lineMats.add(mat);
        const line = new Line2(geo, mat);
        line.frustumCulled = false;
        this.trailGroup.add(line);
        layer = { line, mat, geo, count: 0 };
        this.trails.set(item.id, layer);
      }
      if (layer.count !== item.points.length && flat.length >= 6) {
        layer.geo.setPositions(flat);
        layer.count = item.points.length;
      }
      layer.mat.color.setHex(item.color);
    }
    for (const [id, layer] of [...this.trails]) {
      if (!seen.has(id)) {
        this.trailGroup.remove(layer.line);
        layer.geo.dispose();
        layer.mat.dispose();
        this.lineMats.delete(layer.mat);
        this.trails.delete(id);
      }
    }
  }

  clearTrails(): void {
    for (const layer of this.trails.values()) {
      this.trailGroup.remove(layer.line);
      layer.geo.dispose();
      layer.mat.dispose();
      this.lineMats.delete(layer.mat);
    }
    this.trails.clear();
  }

  setOverlay(lines: OverlayLine[]): void {
    this.clearOverlay();
    for (const ln of lines) {
      if (ln.points.length < 2) continue;
      const y = 0.028;
      if (ln.dashed) {
        const geo = new THREE.BufferGeometry().setFromPoints(ln.points.map((p) => new THREE.Vector3(p.x, y, p.z)));
        const mat = new THREE.LineDashedMaterial({
          color: ln.color,
          dashSize: 0.55,
          gapSize: 0.32,
          transparent: true,
          opacity: ln.opacity ?? 0.95,
        });
        const line = new THREE.Line(geo, mat);
        line.computeLineDistances();
        line.renderOrder = 5;
        this.overlayGroup.add(line);
      } else {
        const geo = new LineGeometry();
        geo.setPositions(ln.points.flatMap((p) => [p.x, y, p.z]));
        const mat = new LineMaterial({
          color: ln.color,
          linewidth: ln.lineWidth ?? 3.6,
          transparent: true,
          opacity: ln.opacity ?? 0.95,
        });
        mat.resolution.set(this.width, this.height);
        this.lineMats.add(mat);
        const line = new Line2(geo, mat);
        line.frustumCulled = false;
        line.renderOrder = 5;
        this.overlayGroup.add(line);
        (line as unknown as { userData: { mat?: LineMaterial } }).userData.mat = mat;
      }
      // 终点标记环
      const end = ln.points[ln.points.length - 1];
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.15, 0.26, 40),
        new THREE.MeshBasicMaterial({ color: ln.color, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(end.x, 0.032, end.z);
      ring.userData.pulse = true;
      this.overlayGroup.add(ring);
    }
  }

  private clearOverlay(): void {
    this.disposeGroupChildren(this.overlayGroup);
    // 回收 LineMaterial（Line2 上挂载的）
    this.overlayGroup.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else if (m) m.dispose();
    });
    // lineMats 集合在 dispose 时无法直接枚举，重建集合代价小：
    this.lineMats.clear();
  }

  setMarkers(markers: Marker[]): void {
    this.disposeGroupChildren(this.markerGroup);
    for (const mk of markers) {
      const color = mk.color ?? 0xfb923c;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.12, 0.22, 32),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(mk.x, 0.035, mk.z);
      ring.userData.pulse = true;
      this.markerGroup.add(ring);
    }
  }

  clearMarkers(): void {
    this.disposeGroupChildren(this.markerGroup);
  }

  clearAllDynamic(): void {
    this.clearStones();
    this.clearTrails();
    this.clearOverlay();
    this.clearMarkers();
    this.sweepFx.active = false;
    this.broomA.visible = false;
    this.broomB.visible = false;
    for (let i = 0; i < this.sprayMax; i++) {
      this.sprayLife[i] = 0;
      this.sprayPos[i * 3 + 1] = -999;
    }
    (this.spray.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  /* ---------------- 冰况 / 刷冰区 ---------------- */

  setIce(ice: IceCondition): void {
    const old = this.iceMat.map;
    const tex = makeIceTexture(ice);
    this.iceMat.map = tex;
    this.iceMat.needsUpdate = true;
    if (old) old.dispose();
  }

  setZones(zones: SweepZone[]): void {
    this.disposeGroupChildren(this.zoneGroup);
    for (const z of zones) {
      const lo = Math.min(z.zLow, z.zHigh);
      const hi = Math.max(z.zLow, z.zHigh);
      const len = Math.max(0.5, hi - lo);
      const cz = (lo + hi) / 2;
      const i = THREE.MathUtils.clamp(z.intensity, 0, 1);
      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(RINK.width - 0.12, len),
        new THREE.MeshBasicMaterial({
          color: 0x22d3ee,
          transparent: true,
          opacity: 0.06 + 0.2 * i,
          depthWrite: false,
        }),
      );
      fill.rotation.x = -Math.PI / 2;
      fill.position.set(0, 0.017, cz);
      this.zoneGroup.add(fill);

      const edgeMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.55 + 0.4 * i });
      for (const ez of [lo, hi]) {
        const edge = new THREE.Mesh(new THREE.PlaneGeometry(RINK.width - 0.1, 0.07), edgeMat);
        edge.rotation.x = -Math.PI / 2;
        edge.position.set(0, 0.019, ez);
        this.zoneGroup.add(edge);
      }
      // 侧边描线
      const pts = [
        new THREE.Vector3(-RINK.width / 2 + 0.06, 0.02, lo),
        new THREE.Vector3(RINK.width / 2 - 0.06, 0.02, lo),
        new THREE.Vector3(RINK.width / 2 - 0.06, 0.02, hi),
        new THREE.Vector3(-RINK.width / 2 + 0.06, 0.02, hi),
        new THREE.Vector3(-RINK.width / 2 + 0.06, 0.02, lo),
      ];
      const border = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: 0xa5f3fc, transparent: true, opacity: 0.8 }),
      );
      this.zoneGroup.add(border);

      const label = makeTextSprite(`刷冰 ${Math.round(i * 100)}%`, '#a5f3fc', 0.62);
      label.position.set(0, 0.5, cz);
      this.zoneGroup.add(label);
    }
  }

  /* ---------------- 相机切换 ---------------- */

  setCameraMode(mode: CameraMode): void {
    if (mode === this.cameraMode && !this.camTween) return;
    this.cameraMode = mode;
    const pose = this.poses[mode];
    const toQ = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(pose.eye, pose.target, pose.up),
    );
    this.controls.enabled = false;
    this.camTween = {
      t: 0,
      dur: 0.9,
      fromPos: this.camera.position.clone(),
      toPos: pose.eye.clone(),
      fromQ: this.camera.quaternion.clone(),
      toQ,
      fromTarget: this.controls.target.clone(),
      toTarget: pose.target.clone(),
      toUp: pose.up.clone(),
    };
  }

  getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  private updateCamTween(dt: number): void {
    const tw = this.camTween;
    if (!tw) return;
    tw.t += dt;
    const k = EASE_IN_OUT(Math.min(1, tw.t / tw.dur));
    this.camera.position.lerpVectors(tw.fromPos, tw.toPos, k);
    this.camera.quaternion.slerpQuaternions(tw.fromQ, tw.toQ, k);
    this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, k);
    if (k >= 1) {
      this.camera.up.copy(tw.toUp);
      this.controls.target.copy(tw.toTarget);
      this.camTween = null;
      this.controls.enabled = true;
      this.controls.update();
    }
  }

  /* ---------------- 放置点选 ---------------- */

  setPlacement(on: boolean, team: TeamId, cb: (x: number, z: number) => void): void {
    this.placement = on;
    this.placeTeam = team;
    this.onPick = cb;
    this.ghost.visible = on;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
    if (on) {
      // 更换幽灵壶颜色
      this.scene.remove(this.ghost);
      this.disposeObject(this.ghost);
      this.ghost = this.makeStoneGroup('ghost', team, true);
      this.ghost.visible = true;
      this.scene.add(this.ghost);
    }
  }

  private updatePointerNdc(e: PointerEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
  }

  private pickIce(e: PointerEvent): THREE.Vector3 | null {
    this.updatePointerNdc(e);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.iceMesh, false);
    return hits.length ? hits[0].point : null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.pointerDown = true;
    this.downX = e.clientX;
    this.downY = e.clientY;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.placement) return;
    const p = this.pickIce(e);
    if (p && Math.abs(p.x) < RINK.boardX - 0.2 && p.z > 0.4 && p.z < RINK.boardZMax - 0.4) {
      this.ghost.position.set(p.x, 0, p.z);
      this.ghost.visible = true;
    } else {
      this.ghost.visible = false;
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.placement || !this.pointerDown) return;
    this.pointerDown = false;
    const moved = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);
    if (moved > 6) return; // 拖拽视角，不算点选
    const p = this.pickIce(e);
    if (p && this.onPick) {
      const x = THREE.MathUtils.clamp(p.x, -RINK.sideLineX + 0.2, RINK.sideLineX - 0.2);
      const z = THREE.MathUtils.clamp(p.z, RINK.boardZMin + 0.4, RINK.boardZMax - 0.4);
      this.onPick(x, z);
    }
  };

  private bindPointer(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerup', this.onPointerUp);
  }

  /* ---------------- 刷冰动画 / 粒子 ---------------- */

  private updateSweepFx(dt: number): void {
    const fx = this.sweepFx;
    if (!fx.active || fx.intensity <= 0.02) {
      this.broomA.visible = false;
      this.broomB.visible = false;
      this.sprayEmitAcc = 0;
      return;
    }
    this.broomA.visible = true;
    this.broomB.visible = true;
    const h = fx.heading;
    const fwdX = Math.sin(h);
    const fwdZ = Math.cos(h);
    const latX = Math.cos(h);
    const latZ = -Math.sin(h);
    const baseX = fx.x + fwdX * 0.3;
    const baseZ = fx.z + fwdZ * 0.3;
    const osc = Math.sin(this.elapsed * 16) * 0.17 * (0.4 + fx.intensity);
    const osc2 = Math.sin(this.elapsed * 16 + Math.PI) * 0.17 * (0.4 + fx.intensity);
    this.broomA.position.set(baseX + latX * (0.13 + osc), 0, baseZ + latZ * (0.13 + osc));
    this.broomB.position.set(baseX + latX * (-0.13 + osc2), 0, baseZ + latZ * (-0.13 + osc2));
    this.broomA.rotation.y = h;
    this.broomB.rotation.y = h;

    // 冰屑发射
    this.sprayEmitAcc += dt * (70 + 160 * fx.intensity);
    while (this.sprayEmitAcc >= 1) {
      this.sprayEmitAcc -= 1;
      this.spawnSpray(this.broomA.position.x, this.broomA.position.z, fx);
      if (Math.random() < 0.7) this.spawnSpray(this.broomB.position.x, this.broomB.position.z, fx);
    }
  }

  private spawnSpray(x: number, z: number, fx: { heading: number; intensity: number }): void {
    for (let i = 0; i < this.sprayMax; i++) {
      if (this.sprayLife[i] <= 0) {
        this.sprayLife[i] = 0.45 + Math.random() * 0.5;
        this.sprayPos[i * 3] = x + (Math.random() - 0.5) * 0.2;
        this.sprayPos[i * 3 + 1] = 0.03 + Math.random() * 0.05;
        this.sprayPos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.12;
        const back = 0.4 + Math.random() * 0.8;
        this.sprayVel[i * 3] = Math.cos(fx.heading) * (Math.random() - 0.5) * 0.8 - Math.sin(fx.heading) * back * 0.4;
        this.sprayVel[i * 3 + 1] = 0.25 + Math.random() * 0.7;
        this.sprayVel[i * 3 + 2] = -Math.sin(fx.heading) * (Math.random() - 0.5) * 0.8 - Math.cos(fx.heading) * back * 0.4;
        return;
      }
    }
  }

  private updateSpray(dt: number): void {
    let changed = false;
    for (let i = 0; i < this.sprayMax; i++) {
      if (this.sprayLife[i] <= 0) continue;
      this.sprayLife[i] -= dt;
      changed = true;
      if (this.sprayLife[i] <= 0) {
        this.sprayPos[i * 3 + 1] = -999;
        continue;
      }
      this.sprayVel[i * 3 + 1] -= 2.6 * dt;
      this.sprayPos[i * 3] += this.sprayVel[i * 3] * dt;
      this.sprayPos[i * 3 + 1] += this.sprayVel[i * 3 + 1] * dt;
      this.sprayPos[i * 3 + 2] += this.sprayVel[i * 3 + 2] * dt;
      if (this.sprayPos[i * 3 + 1] < 0.01) {
        this.sprayPos[i * 3 + 1] = 0.01;
        this.sprayVel[i * 3 + 1] *= -0.3;
      }
    }
    if (changed) (this.spray.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  /* ---------------- 帧循环 / 尺寸 / 销毁 ---------------- */

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    for (const m of this.lineMats) m.resolution.set(w, h);
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += dt;
    if (dt > 0) this.fpsEma = this.fpsEma * 0.94 + (1 / dt) * 0.06;
    this.fps = Math.round(this.fpsEma);

    this.onFrame?.(dt);

    this.updateCamTween(dt);
    if (!this.camTween) this.controls.update();
    this.updateSweepFx(dt);
    this.updateSpray(dt);

    // 标记脉冲
    const pulse = 1 + Math.sin(this.elapsed * 5) * 0.12;
    for (const group of [this.overlayGroup, this.markerGroup]) {
      group.children.forEach((c) => {
        if (c.userData.pulse) c.scale.setScalar(pulse);
      });
    }

    this.renderer.render(this.scene, this.camera);
  };

  private disposeGroupChildren(group: THREE.Group): void {
    while (group.children.length) {
      const child = group.children[0];
      group.remove(child);
      this.disposeObject(child);
    }
  }

  private disposeObject(obj: THREE.Object3D): void {
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObs.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerup', this.onPointerUp);
    this.controls.dispose();
    this.clearAllDynamic();
    this.renderer.dispose();
    el.remove();
  }
}

const DEFAULT_ICE_COND: IceCondition = { tempC: -4.5, pebbleDensity: 0.55, pebbleSize: 0.45 };
