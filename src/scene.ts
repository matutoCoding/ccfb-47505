import * as THREE from 'three';
import { SHEET } from './physics';

const MAX_STONES = 16;

/** 冰场 3D 场景:冰面纹理(大本营/线条)、壶、轨迹线、俯视/比赛双视角 */
export class RinkScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private topCam: THREE.OrthographicCamera;
  private gameCam: THREE.PerspectiveCamera;
  private cameraMode: 'top' | 'game' = 'game';
  private stones: THREE.Group[] = [];
  private trajGroup = new THREE.Group();
  private container: HTMLElement;
  private raycaster = new THREE.Raycaster();
  private icePlane: THREE.Mesh;
  private clickHandler: ((x: number, y: number) => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c1722);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dir = new THREE.DirectionalLight(0xffffff, 1.1);
    dir.position.set(6, 14, 4);
    this.scene.add(dir);

    // 冰面
    const iceTex = new THREE.CanvasTexture(makeIceCanvas());
    iceTex.anisotropy = 4;
    iceTex.colorSpace = THREE.SRGBColorSpace;
    this.icePlane = new THREE.Mesh(
      new THREE.PlaneGeometry(SHEET.width, SHEET.length),
      new THREE.MeshLambertMaterial({ map: iceTex }),
    );
    this.icePlane.rotation.x = -Math.PI / 2;
    this.icePlane.position.set(0, 0, SHEET.length / 2);
    this.scene.add(this.icePlane);

    // 场地外框
    const border = new THREE.Mesh(
      new THREE.BoxGeometry(SHEET.width + 0.6, 0.12, SHEET.length + 0.6),
      new THREE.MeshLambertMaterial({ color: 0x274b66 }),
    );
    border.position.set(0, -0.07, SHEET.length / 2);
    this.scene.add(border);

    // 壶(预建,复用)
    for (let i = 0; i < MAX_STONES; i++) {
      const g = makeStone(i === 0 ? 0xd23c3c : 0xf2c018);
      g.visible = false;
      this.stones.push(g);
      this.scene.add(g);
    }

    this.scene.add(this.trajGroup);

    // 相机
    this.topCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 120);
    this.topCam.position.set(0, 45, SHEET.length / 2);
    this.topCam.up.set(0, 0, -1);
    this.topCam.lookAt(0, 0, SHEET.length / 2);
    this.gameCam = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
    this.gameCam.position.set(0, 2.4, -4.6);
    this.gameCam.lookAt(0, 0, 22);

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      this.clickHandler?.(e.clientX, e.clientY);
    });
  }

  resize(): void {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    const aspect = w / h;
    // 俯视:容纳整条冰道
    const halfH = Math.max(SHEET.length / 2 + 1.2, (SHEET.width / 2 + 0.8) / aspect);
    const halfW = halfH * aspect;
    this.topCam.left = -halfW;
    this.topCam.right = halfW;
    this.topCam.top = halfH;
    this.topCam.bottom = -halfH;
    this.topCam.updateProjectionMatrix();
    this.gameCam.aspect = aspect;
    this.gameCam.updateProjectionMatrix();
  }

  setCamera(mode: 'top' | 'game'): void {
    this.cameraMode = mode;
  }

  /** 更新壶的位置与自转角度 */
  updateStones(list: { x: number; z: number; angle?: number }[]): void {
    for (let i = 0; i < this.stones.length; i++) {
      const g = this.stones[i];
      if (i < list.length) {
        g.visible = true;
        g.position.set(list[i].x, 0, list[i].z);
        g.rotation.y = list[i].angle ?? 0;
      } else {
        g.visible = false;
      }
    }
  }

  hideAllStones(): void {
    for (const g of this.stones) g.visible = false;
  }

  addTrajectory(points: [number, number, number][], color: number): void {
    if (points.length < 2) return;
    const verts = new Float32Array(points.length * 3);
    for (let i = 0; i < points.length; i++) {
      verts[i * 3] = points[i][1];
      verts[i * 3 + 1] = 0.02;
      verts[i * 3 + 2] = points[i][2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    const line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }),
    );
    this.trajGroup.add(line);
    // 终点标记
    const last = points[points.length - 1];
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.09, 20),
      new THREE.MeshBasicMaterial({ color }),
    );
    dot.rotation.x = -Math.PI / 2;
    dot.position.set(last[1], 0.021, last[2]);
    this.trajGroup.add(dot);
  }

  clearTrajectories(): void {
    for (const c of [...this.trajGroup.children]) {
      this.trajGroup.remove(c);
      const m = c as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    }
  }

  /** 点击冰面 → 世界坐标(用于摆放障碍壶) */
  pickIce(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera());
    const hits = this.raycaster.intersectObject(this.icePlane);
    if (hits.length === 0) return null;
    const p = hits[0].point;
    return { x: p.x, z: p.z };
  }

  /** 设置冰面点击回调(重复调用会替换而非叠加) */
  onClick(handler: (x: number, y: number) => void): void {
    this.clickHandler = handler;
  }

  private camera(): THREE.Camera {
    return this.cameraMode === 'top' ? this.topCam : this.gameCam;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera());
  }
}

function makeStone(color: number): THREE.Group {
  const g = new THREE.Group();
  const R = SHEET.stoneRadius;
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(R, R * 0.92, 0.11, 28),
    new THREE.MeshLambertMaterial({ color: 0x9aa4ab }),
  );
  body.position.y = 0.055;
  g.add(body);
  const cap = new THREE.Mesh(
    new THREE.CylinderGeometry(R * 0.62, R * 0.7, 0.035, 28),
    new THREE.MeshLambertMaterial({ color }),
  );
  cap.position.y = 0.125;
  g.add(cap);
  // 手柄(便于看出自转)
  const handle = new THREE.Mesh(
    new THREE.BoxGeometry(R * 1.1, 0.02, 0.035),
    new THREE.MeshLambertMaterial({ color: 0x222222 }),
  );
  handle.position.y = 0.155;
  g.add(handle);
  return g;
}

/** 绘制冰面纹理:大本营、起踏线、中线等 */
function makeIceCanvas(): HTMLCanvasElement {
  const scale = 60; // px / m
  const W = Math.round(SHEET.width * scale);
  const H = Math.round(SHEET.length * scale);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const X = (x: number) => (x + SHEET.width / 2) * scale;
  const Y = (z: number) => z * scale;

  // 冰面底
  ctx.fillStyle = '#d7ecf7';
  ctx.fillRect(0, 0, W, H);
  // 细噪点模拟点冰
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  for (let i = 0; i < 2600; i++) {
    ctx.fillRect(Math.random() * W, Math.random() * H, 1.4, 1.4);
  }

  // 大本营(蓝/白/红/白)
  const rings: [number, string][] = [
    [1.83, '#2f6fb2'],
    [1.22, '#eef6fb'],
    [0.61, '#c23b3b'],
    [0.15, '#eef6fb'],
  ];
  for (const [r, c] of rings) {
    ctx.beginPath();
    ctx.arc(X(0), Y(SHEET.teeZ), r * scale, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  }

  const line = (z: number, color: string, wPx: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, Y(z) - wPx / 2, W, wPx);
  };
  line(SHEET.hogZ, '#c23b3b', 5);       // 近端前卫线
  line(SHEET.teeZ, '#7a9ab0', 3);       // 圆心线
  line(SHEET.teeZ + 1.83, '#7a9ab0', 3); // 后卫线
  line(SHEET.length - 0.5, '#333', 4);  // 挡板
  // 中线
  ctx.fillStyle = 'rgba(60,90,110,0.6)';
  ctx.fillRect(X(0) - 1.5, 0, 3, H);

  return cv;
}
