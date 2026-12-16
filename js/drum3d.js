import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// ---------------------------------------------------------------------------
// Tómbola 3D: tambor de vidrio con anillos metálicos, pelotas con física simple
// y animación de salida / presentación de la pelota ganadora.
// ---------------------------------------------------------------------------

const R = 1.5;              // radio interior del tambor
const BR = 0.19;            // radio de cada pelota
const MAX_BALLS = 42;       // pelotas visibles como máximo
const PRESENT = new THREE.Vector3(0, 1.0, 4.0);
const PRESENT_SCALE = 2.35;
const IDLE_SPEED = 0.5;
const SPIN_SPEED = 5.8;

const PALETTE = ['#1d44d1', '#e5232f', '#f59e0b', '#059669', '#7c3aed', '#ea580c', '#0891b2', '#db2777', '#4f46e5', '#65a30d'];
export function ballColor(n) {
  return PALETTE[Math.floor(Math.max(0, n - 1) / 10) % PALETTE.length];
}

const ease = {
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  out: (k) => 1 - Math.pow(1 - k, 3),
  in: (k) => k * k * k,
  outBack: (k) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); },
};

const texCache = new Map();
export const NUM_COLOR = '#e5232f';
function ballTexture(n, kind = 'rifa') {
  const key = `${kind}:${n}`;
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = kind === 'num' ? NUM_COLOR : ballColor(n);
  g.fillRect(0, 0, 1024, 512);
  // franjas decorativas cerca de los polos
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.fillRect(0, 74, 1024, 12);
  g.fillRect(0, 426, 1024, 12);
  const label = String(n);
  const ambiguous = /^[01689]+$/.test(label) && /[69]/.test(label);
  for (const cx of [256, 768]) {
    g.beginPath();
    g.arc(cx, 256, 132, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.lineWidth = 8;
    g.strokeStyle = 'rgba(0,0,0,.10)';
    g.stroke();
    g.fillStyle = '#0b1a4f';
    const size = label.length >= 3 ? 150 : label.length === 2 ? 196 : 210;
    g.font = `400 ${size}px "Bebas Neue", Impact, "Arial Black", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, cx, 266);
    if (ambiguous) g.fillRect(cx - 42, 340, 84, 10);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

function radialAlpha() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, '#fff');
  gr.addColorStop(0.5, '#999');
  gr.addColorStop(1, '#000');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

export class Drum {
  constructor(el) {
    this.el = el;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'default' }));
    // resolución: como máximo 1.25x (en pantallas retina 2x es 2.5 veces menos trabajo)
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.25);
    r.setPixelRatio(this.pixelRatio);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    el.appendChild(r.domElement);

    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    this.target = new THREE.Vector3(0, -0.3, 0);

    this.scene.add(new THREE.HemisphereLight(0xc7d8ff, 0x0b1a5c, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.3);
    key.position.set(4, 8, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffd36b, 1.4);
    rim.position.set(-6, 3, -5);
    this.scene.add(rim);

    this.stand = new THREE.Group();
    this.stand.rotation.y = -0.5;
    this.scene.add(this.stand);
    this.cage = new THREE.Group();
    this.stand.add(this.cage);
    this.buildDrum();
    this.buildStand();
    this.buildFloor();

    this.ballGroup = new THREE.Group();
    this.scene.add(this.ballGroup);
    this.ballGeo = new THREE.SphereGeometry(BR, 28, 18);
    this.balls = [];
    this.presented = null;
    this.kind = 'rifa';

    this.stand.updateMatrixWorld();
    this.axis = new THREE.Vector3(1, 0, 0).applyQuaternion(this.stand.quaternion);
    this.front = new THREE.Vector3(0, 0, 1).applyQuaternion(this.stand.quaternion);
    this.omega = IDLE_SPEED;
    this.targetOmega = IDLE_SPEED;
    this.spinning = false;
    this.tweens = [];
    this.time = 0;
    this._t = { w: new THREE.Vector3(), n: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), q: new THREE.Quaternion() };

    this.lastFrame = 0;
    this.paused = false;
    this.perf = { sum: 0, n: 0 };
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    r.setAnimationLoop(() => this.tick());
  }

  // ---------------------------------------------------------------- escena
  buildDrum() {
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe8edf7, metalness: 1, roughness: 0.18 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc533, metalness: 1, roughness: 0.26 });
    this.gold = gold;
    this.chrome = chrome;
    const RR = R + 0.04;
    for (let k = 0; k < 6; k++) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(RR, 0.022, 6, 72), chrome);
      t.rotation.x = (k * Math.PI) / 6;
      this.cage.add(t);
    }
    for (const f of [-0.78, -0.42, 0, 0.42, 0.78]) {
      const x = f * RR;
      const rr = Math.sqrt(RR * RR - x * x);
      const t = new THREE.Mesh(new THREE.TorusGeometry(rr, f === 0 ? 0.05 : 0.022, 8, 72), f === 0 ? gold : chrome);
      t.rotation.y = Math.PI / 2;
      t.position.x = x;
      this.cage.add(t);
    }
    const glass = new THREE.MeshStandardMaterial({
      color: 0xbfd6ff, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.1,
      depthWrite: false, envMapIntensity: 1.8,
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(R + 0.035, 40, 28), glass);
    sphere.renderOrder = 2;
    this.cage.add(sphere);

    for (const s of [-1, 1]) {
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.14, 32), gold);
      hub.rotation.z = Math.PI / 2;
      hub.position.x = s * (R + 0.07);
      this.cage.add(hub);
    }
    // manivela
    const crank = new THREE.Group();
    crank.position.x = R + 0.62;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.6, 0.08), gold);
    arm.position.y = 0.28;
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.3, 24),
      new THREE.MeshStandardMaterial({ color: 0xe5232f, roughness: 0.3 })
    );
    handle.rotation.z = Math.PI / 2;
    handle.position.set(0.15, 0.56, 0);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 24), gold);
    cap.rotation.z = Math.PI / 2;
    crank.add(arm, handle, cap);
    this.cage.add(crank);

    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2 * (R + 0.62), 24), chrome);
    axle.rotation.z = Math.PI / 2;
    this.stand.add(axle);
  }

  buildStand() {
    const blue = new THREE.MeshStandardMaterial({ color: 0x1b3fc4, metalness: 0.35, roughness: 0.3 });
    const navy = new THREE.MeshStandardMaterial({ color: 0x0a1a5c, metalness: 0.3, roughness: 0.4 });
    const H = R + 0.85;
    const px = R + 0.38;
    const add = (mesh) => { this.stand.add(mesh); return mesh; };
    for (const s of [-1, 1]) {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.16, H + 0.1, 0.34), blue)).position.set(s * px, -H / 2, 0);
      const cap = add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.24, 24), this.gold));
      cap.rotation.z = Math.PI / 2;
      cap.position.set(s * px, 0, 0);
    }
    add(new THREE.Mesh(new THREE.BoxGeometry(2 * R + 1.4, 0.24, 1.5), blue)).position.y = -H - 0.12;
    add(new THREE.Mesh(new THREE.BoxGeometry(2 * R + 1.5, 0.06, 1.6), this.gold)).position.y = -H - 0.27;
    add(new THREE.Mesh(new THREE.BoxGeometry(2 * R + 1.8, 0.14, 1.85), navy)).position.y = -H - 0.37;
    // bandeja de salida
    const tray = add(new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.42), this.gold));
    tray.position.set(0, -H + 0.05, 0.56);
    this.floorY = -H - 0.44;
  }

  buildFloor() {
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(7, 64),
      new THREE.MeshStandardMaterial({ color: 0x0c1f73, roughness: 0.45, metalness: 0.2, transparent: true, alphaMap: radialAlpha() })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = this.floorY;
    this.scene.add(floor);
    // sombra de contacto falsa: una textura, no cuesta nada por cuadro
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(6.2, 2.8),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, alphaMap: radialAlpha(), depthWrite: false })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.rotation.z = 0.5;
    shadow.position.y = this.floorY + 0.01;
    this.scene.add(shadow);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.95, 3.0, 96),
      new THREE.MeshBasicMaterial({ color: 0xffc81e, transparent: true, opacity: 0.45 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = this.floorY + 0.005;
    this.scene.add(ring);
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    const fit = Math.max(1, 1.2 / this.camera.aspect);
    this.camera.position.set(0, 1.3, 8.3 * fit);
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- pelotas
  addBall(n, top = false) {
    const mat = new THREE.MeshStandardMaterial({ map: ballTexture(n, this.kind), roughness: 0.2, metalness: 0 });
    const m = new THREE.Mesh(this.ballGeo, mat);
    const lim = R - BR - 0.06;
    const p = new THREE.Vector3();
    do p.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1); while (p.lengthSq() > 1);
    p.multiplyScalar(lim);
    if (top) { p.y = Math.abs(p.y) * 0.5 + 0.3; if (p.length() > lim) p.setLength(lim); }
    m.position.copy(p);
    m.quaternion.random();
    m.userData = { n, v: new THREE.Vector3() };
    this.ballGroup.add(m);
    this.balls.push(m);
    return m;
  }

  removeBall(m) {
    const i = this.balls.indexOf(m);
    if (i >= 0) this.balls.splice(i, 1);
    this.ballGroup.remove(m);
    m.material.dispose();
  }

  /** Reinicia completamente las pelotas para un nuevo sorteo. */
  reset(pool, kind = this.kind) {
    this.kind = kind;
    [...this.balls].forEach((b) => this.removeBall(b));
    this.clearPresented();
    this.syncPool(pool);
  }

  /** Ajusta las pelotas visibles a los números que siguen en la tómbola. */
  syncPool(pool) {
    const set = new Set(pool);
    [...this.balls].forEach((b) => { if (!set.has(b.userData.n)) this.removeBall(b); });
    const desired = Math.min(pool.length, MAX_BALLS);
    const shown = new Set(this.balls.map((b) => b.userData.n));
    const cand = pool.filter((n) => !shown.has(n));
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    const initial = this.balls.length === 0;
    while (this.balls.length < desired && cand.length) this.addBall(cand.pop(), !initial);
    while (this.balls.length > desired) this.removeBall(this.balls[this.balls.length - 1]);
  }

  clearPresented() {
    if (!this.presented) return;
    this.ballGroup.remove(this.presented);
    this.presented.material.dispose();
    this.presented = null;
  }

  // ---------------------------------------------------------------- animación
  tween(dur, fn) {
    return new Promise((res) => this.tweens.push({ t: 0, dur, fn, res }));
  }
  wait(sec) { return this.tween(sec, () => {}); }

  /** Gira la tómbola, saca la pelota `n` y la presenta frente a la cámara. */
  async draw(n, { quick = false } = {}) {
    if (this.presented) await this.dismiss('fade');
    if (!quick) {
      this.spinning = true;
      this.targetOmega = SPIN_SPEED;
      await this.wait(2.4);
      this.spinning = false;
      this.targetOmega = IDLE_SPEED;
    }
    let ball = this.balls.find((b) => b.userData.n === n);
    if (!ball) {
      ball = this.balls.reduce((a, b) => (!a || b.position.y < a.position.y ? b : a), null);
      if (ball) {
        ball.material.map = ballTexture(n, this.kind);
        ball.material.needsUpdate = true;
        ball.userData.n = n;
      } else {
        ball = this.addBall(n);
        ball.position.set(0, -R + BR, 0);
      }
    }
    const i = this.balls.indexOf(ball);
    if (i >= 0) this.balls.splice(i, 1);

    const start = ball.position.clone();
    const startQ = ball.quaternion.clone();
    const a = new THREE.Vector3(0, -R + 0.3, 0).addScaledVector(this.front, 0.5);
    const b = new THREE.Vector3(0, -0.95, 0).addScaledVector(this.front, R + 0.55);
    const c = b.clone().lerp(PRESENT, 0.5).add(new THREE.Vector3(0, 0.35, 0));
    const curve = new THREE.CatmullRomCurve3([start, a, b, c, PRESENT.clone()], false, 'centripetal');
    const Y = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    await this.tween(quick ? 0.01 : 1.7, (k) => {
      const e = ease.inOut(k);
      ball.position.copy(curve.getPoint(e));
      const s = k < 0.45 ? 1 : 1 + (PRESENT_SCALE - 1) * ease.outBack((k - 0.45) / 0.55);
      ball.scale.setScalar(s);
      q.setFromAxisAngle(Y, (1 - e) * Math.PI * 4);
      ball.quaternion.copy(startQ).slerp(q, e);
    });
    ball.quaternion.identity();
    ball.userData.floating = true;
    this.presented = ball;
  }

  /** Retira la pelota presentada: 'winner' | 'agua' | 'fade'. */
  async dismiss(kind = 'fade') {
    const m = this.presented;
    if (!m) return;
    this.presented = null;
    m.userData.floating = false;
    const p0 = m.position.clone();
    const s0 = m.scale.x;
    if (kind === 'agua') {
      await this.tween(1.0, (k) => {
        const e = k * k;
        m.position.set(p0.x, p0.y - e * 5.5, p0.z - k * 0.8);
        m.rotation.x += 0.12;
        m.scale.setScalar(s0 * (1 - 0.35 * k));
      });
    } else if (kind === 'winner') {
      await this.tween(0.85, (k) => {
        const e = ease.in(k);
        m.position.set(p0.x + e * 4.5, p0.y + e * 2.6, p0.z - e * 3);
        m.scale.setScalar(s0 * (1 - e * 0.7));
        m.rotation.y += 0.18;
      });
    } else {
      m.material.transparent = true;
      await this.tween(0.45, (k) => {
        m.scale.setScalar(s0 * (1 - ease.out(k)));
        m.material.opacity = 1 - k;
      });
    }
    this.ballGroup.remove(m);
    m.material.dispose();
  }

  /** Si el equipo no alcanza los cuadros esperados, baja la resolución del 3D. */
  adapt(real, active) {
    if (real > 0.25) return; // pestaña en segundo plano: no cuenta
    const target = active ? 1 / 60 : 1 / 30;
    this.perf.sum += real / target;
    this.perf.n++;
    if (this.perf.n < 40) return;
    const ratio = this.perf.sum / this.perf.n;
    this.perf.sum = 0;
    this.perf.n = 0;
    if (ratio > 1.45 && this.pixelRatio > 0.6) {
      this.pixelRatio = Math.max(0.6, +(this.pixelRatio - 0.2).toFixed(2));
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
    }
  }

  // ---------------------------------------------------------------- física
  physics(dt) {
    const { w, n, a } = this._t;
    const rMax = R - BR;
    w.copy(this.axis).multiplyScalar(this.omega);
    const balls = this.balls;
    for (const b of balls) {
      const v = b.userData.v, p = b.position;
      v.y -= 9.8 * dt;
      if (this.spinning && Math.random() < dt * 2.4) {
        v.x += (Math.random() - 0.5) * 3;
        v.y += 1.5 + Math.random() * 3.5;
        v.z += (Math.random() - 0.5) * 3;
      }
      p.addScaledVector(v, dt);
      const d = p.length();
      if (d > rMax) {
        n.copy(p).divideScalar(d);
        p.copy(n).multiplyScalar(rMax);
        const vn = v.dot(n);
        if (vn > 0) v.addScaledVector(n, -1.4 * vn);
        // arrastre de la pared en rotación
        a.crossVectors(w, p);
        a.sub(v);
        a.addScaledVector(n, -a.dot(n));
        v.addScaledVector(a, Math.min(1, 3.2 * dt));
      }
      v.multiplyScalar(1 - 0.12 * dt);
    }
    const min = 2 * BR, min2 = min * min;
    for (let i = 0; i < balls.length; i++) {
      const pi = balls[i].position, vi = balls[i].userData.v;
      for (let j = i + 1; j < balls.length; j++) {
        const pj = balls[j].position;
        const dx = pj.x - pi.x, dy = pj.y - pi.y, dz = pj.z - pi.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= min2 || d2 < 1e-10) continue;
        const dist = Math.sqrt(d2);
        const nx = dx / dist, ny = dy / dist, nz = dz / dist;
        const ov = (min - dist) / 2;
        pi.x -= nx * ov; pi.y -= ny * ov; pi.z -= nz * ov;
        pj.x += nx * ov; pj.y += ny * ov; pj.z += nz * ov;
        const vj = balls[j].userData.v;
        const rel = (vj.x - vi.x) * nx + (vj.y - vi.y) * ny + (vj.z - vi.z) * nz;
        if (rel < 0) {
          const imp = (-(1.5) * rel) / 2;
          vi.x -= nx * imp; vi.y -= ny * imp; vi.z -= nz * imp;
          vj.x += nx * imp; vj.y += ny * imp; vj.z += nz * imp;
        }
      }
    }
  }

  tick() {
    const now = performance.now();
    // En reposo dibuja a 30 cuadros por segundo; girando o animando, a la velocidad de la pantalla.
    const active = this.spinning || this.tweens.length > 0 || Math.abs(this.omega - this.targetOmega) > 0.05;
    if (this.paused && !active) { this.lastFrame = now; return; } // tapado por una ventana: no dibuja
    if (!active && now - this.lastFrame < 1000 / 30 - 3) return;
    const real = this.lastFrame ? Math.min((now - this.lastFrame) / 1000, 1) : 1 / 60;
    this.lastFrame = now;
    this.adapt(real, active);
    const dt = Math.min(real, 1 / 30);              // paso de física estable
    this.time += dt;
    this.omega += (this.targetOmega - this.omega) * Math.min(1, dt * 2.2);
    this.cage.rotation.x += this.omega * dt;
    const steps = active ? 3 : 2;
    for (let s = 0; s < steps; s++) this.physics(dt / steps);
    // rotación visual de las pelotas según su velocidad
    const { b: ax, q } = this._t;
    for (const ball of this.balls) {
      const v = ball.userData.v;
      ax.set(v.z, 0, -v.x);
      const len = ax.length();
      if (len > 1e-4) {
        q.setFromAxisAngle(ax.divideScalar(len), (len * dt) / BR);
        ball.quaternion.premultiply(q);
      }
    }
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i];
      tw.t += real;
      const k = Math.min(1, tw.t / tw.dur);
      tw.fn(k);
      if (k >= 1) { this.tweens.splice(i, 1); tw.res(); }
    }
    const m = this.presented;
    if (m && m.userData.floating) {
      m.position.y = PRESENT.y + Math.sin(this.time * 2) * 0.05;
      m.rotation.set(Math.sin(this.time * 1.3) * 0.07, Math.sin(this.time * 0.9) * 0.22, 0);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
