// The 3D lane: each request is a sprite that leaves the viewer, passes the entry gateway, three mix layers and the exit,
// reaches the destination at the horizon and comes back as a reply. Drawn at a third of the CSS resolution and scaled
// up with `image-rendering: pixelated`, so every sprite and line is a hard pixel.

import type { FlowId } from '../core/flows';

// Colour tokens from styles.css, so the lane and the legends share one palette.
export const FLOW_TOKEN: Partial<Record<FlowId, string>> = {
  'bsc-read': '--cyan',
  'bsc-mainnet-read': '--cyan',
  'bsc-mainnet-send': '--pink',
  'opbnb-read': '--yellow',
  'bsc-send': '--pink',
  'opbnb-send': '--pink',
  price: '--green',
  echo: '--text',
  geo: '--text',
};

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const LANE_ORDER: FlowId[] = ['bsc-read', 'bsc-mainnet-read', 'bsc-send', 'bsc-mainnet-send', 'opbnb-read', 'opbnb-send', 'price', 'echo', 'geo'];

// Depths grow geometrically, so the gates sit at even steps on screen instead of bunching at the horizon.
const GATES = [
  { z: 2.4, label: 'entry gateway', w: 2 },
  { z: 3.5, label: 'mix layer 1', w: 1 },
  { z: 5.1, label: 'mix layer 2', w: 1 },
  { z: 7.4, label: 'mix layer 3', w: 1 },
  { z: 10.8, label: 'exit gateway', w: 2 },
];
const Z_NEAR = 1.4;
const Z_HOST = 46;
const PX = 3; // CSS pixels per lane pixel
const LIT_MS = 150; // a gate flashes briefly, so the lit gate is the one just crossed

type Sprite = {
  id: number;
  flow: FlowId;
  color: string;
  x: number;
  born: number;
  outMs: number;
  backMs: number;
  doneAt: number | null; // when the reply started back; null while waiting
  ok: boolean;
  lastZ: number;
};

/** Where the vanishing point sits, as fractions of the canvas, for a given CSS width. */
export type LaneOptions = { layout: (cssWidth: number) => { vanish: number; horizon: number } };

export class Lane {
  private ctx: CanvasRenderingContext2D;
  private pal = { ground: token('--ground'), rail: token('--rail'), mark: token('--mark'), error: token('--danger') };
  private scaleX = PX;
  private scaleY = PX;
  private w = 0;
  private h = 0;
  private f = 0;
  private cam = 0;
  private hy = 0;
  private cx = 0;
  private hy0 = 0;
  private cx0 = 0;
  private lean = { x: 0, y: 0 };
  private leaned = { x: 0, y: 0 };
  private sprites: Sprite[] = [];
  private lit = GATES.map(() => ({ color: '', at: -1e9 }));
  private raf = 0;
  private visible = true;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private labels: HTMLElement[] = [];
  private dest: HTMLElement;
  private exit: HTMLElement;
  private ro: ResizeObserver;
  private io: IntersectionObserver;

  constructor(
    private canvas: HTMLCanvasElement,
    overlay: HTMLElement,
    private opts: LaneOptions,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    for (const g of GATES) {
      const el = document.createElement('span');
      el.className = 'lane-label';
      el.textContent = g.label;
      overlay.append(el);
      this.labels.push(el);
    }
    this.dest = document.createElement('span');
    this.dest.className = 'lane-label lane-dest';
    this.exit = document.createElement('span');
    this.exit.className = 'lane-label lane-exit';
    overlay.append(this.dest, this.exit);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    void document.fonts.ready.then(() => this.placeLabels()); // label widths change once the mono face loads
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.loop();
    });
    this.io.observe(canvas);
    this.resize();
    this.loop();
  }

  /** A request left. It flies to the exit and waits there until end() brings the reply back. */
  start(id: number, flow: FlowId) {
    this.add({ id, flow, outMs: 900, backMs: 700, doneAt: null });
  }

  end(id: number, ok: boolean) {
    const s = this.sprites.find((x) => x.id === id);
    if (!s) return;
    s.ok = ok;
    // The reply cannot come back before the request has reached the destination.
    s.doneAt = Math.max(performance.now(), s.born + s.outMs);
  }

  /** A finished request from a recorded run: out and back in its real duration. */
  play(flow: FlowId, ms: number) {
    const now = performance.now();
    this.add({ id: -Math.random(), flow, outMs: ms * 0.55, backMs: ms * 0.45, doneAt: now + ms * 0.55 });
  }

  setDestination(text: string) {
    this.dest.textContent = text;
  }

  setExit(text: string) {
    this.exit.textContent = text;
    this.placeLabels();
  }

  /** Lean the view toward the pointer, in -1..1 on each axis. A few pixels at most; ignored with reduced motion. */
  setLean(x: number, y: number) {
    if (this.reduced) return;
    this.lean = { x, y };
    this.loop();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    this.labels.forEach((l) => l.remove());
    this.dest.remove();
    this.exit.remove();
  }

  private add(s: Omit<Sprite, 'color' | 'x' | 'born' | 'ok' | 'lastZ'>) {
    const i = Math.max(0, LANE_ORDER.indexOf(s.flow));
    const x = (i - (LANE_ORDER.length - 1) / 2) * 0.15;
    this.sprites.push({ ...s, color: token(FLOW_TOKEN[s.flow] ?? '--text'), x, born: performance.now(), ok: true, lastZ: Z_NEAR });
    if (this.sprites.length > 40) this.sprites.shift();
    this.loop();
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(60, Math.floor(r.width / PX));
    this.h = Math.max(40, Math.floor(r.height / PX));
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.scaleX = r.width / this.w;
    this.scaleY = r.height / this.h;
    const { vanish, horizon } = this.opts.layout(r.width);
    this.hy0 = this.hy = Math.round(this.h * horizon);
    this.cx0 = this.cx = Math.round(this.w * vanish);
    // The camera sits a little below the gate tops, so gates always rise above the horizon; the focal length is the
    // one that puts the nearest floor point on the bottom edge.
    this.cam = 1;
    this.f = ((this.h - this.hy) * Z_NEAR) / this.cam;
    this.placeLabels();
    this.draw(performance.now());
  }

  private placeLabels() {
    // Every label on the floor under its gate, so they read near to far in route order.
    GATES.forEach((g, i) => {
      const [x, y] = this.project(0, 0, g.z);
      this.place(this.labels[i], x, y, 'below');
    });
    const [dx, dy] = this.project(0, 0.2, Z_HOST);
    this.place(this.dest, dx, dy, 'above');
    const [ex, ey] = this.project(1.1, 0, GATES[4].z);
    this.place(this.exit, ex, ey, 'right');
    // On a narrow lane the exit address would run off the right edge; keep it inside, over the gate post if need be.
    const max = (this.exit.parentElement?.clientWidth ?? 0) - this.exit.offsetWidth - 4;
    this.exit.style.left = `${Math.round(Math.min(ex * this.scaleX + 8, max))}px`;
  }

  private place(el: HTMLElement, x: number, y: number, side: 'above' | 'below' | 'right') {
    el.style.left = `${Math.round(x * this.scaleX)}px`;
    el.style.top = `${Math.round(y * this.scaleY)}px`;
    el.dataset.side = side;
  }

  private project(x: number, height: number, z: number): [number, number] {
    return [this.cx + (x * this.f) / z, this.hy + ((this.cam - height) * this.f) / z];
  }

  private line(x1: number, y1: number, x2: number, y2: number, color: string, width = 1) {
    // Bresenham, so lines stay one hard pixel wide at any angle.
    const c = this.ctx;
    c.fillStyle = color;
    let x = Math.round(x1);
    let y = Math.round(y1);
    const tx = Math.round(x2);
    const ty = Math.round(y2);
    const dx = Math.abs(tx - x);
    const dy = -Math.abs(ty - y);
    const sx = x < tx ? 1 : -1;
    const sy = y < ty ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 4000; n++) {
      c.fillRect(x, y, width, width);
      if (x === tx && y === ty) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y += sy;
      }
    }
  }

  private loop = () => {
    cancelAnimationFrame(this.raf);
    if (!this.visible || document.hidden) return;
    const now = performance.now();
    this.draw(now);
    const leaning = Math.abs(this.lean.x - this.leaned.x) + Math.abs(this.lean.y - this.leaned.y) > 0.002;
    const busy = leaning || this.sprites.length > 0 || this.lit.some((l) => now - l.at < LIT_MS);
    // The floor keeps scrolling while there is motion to show; with reduced motion it only redraws for sprites.
    if (!this.reduced || busy) this.raf = requestAnimationFrame(this.loop);
  };

  private zOf(s: Sprite, now: number): { z: number; back: boolean } | null {
    // Interpolate 1/z, which is what the screen position follows, so a sprite moves at an even pace on screen.
    const at = (p: number) => 1 / (1 / Z_NEAR + p * (1 / Z_HOST - 1 / Z_NEAR));
    const parked = GATES[4].z; // with reduced motion a request shows at the exit instead of travelling
    if (s.doneAt === null || now < s.doneAt) {
      const p = Math.min(1, (now - s.born) / s.outMs);
      return { z: this.reduced ? parked : at(1 - (1 - p) ** 2), back: false };
    }
    const p = (now - s.doneAt) / s.backMs;
    if (p >= 1) return null;
    return { z: this.reduced ? parked : at(1 - p * p), back: true };
  }

  private draw(now: number) {
    // Ease toward the pointer; the vanishing point moves at most 2% of the width and 1.5% of the height.
    this.leaned.x += (this.lean.x - this.leaned.x) * 0.08;
    this.leaned.y += (this.lean.y - this.leaned.y) * 0.08;
    const cx = Math.round(this.cx0 + this.leaned.x * this.w * 0.02);
    const hy = Math.round(this.hy0 + this.leaned.y * this.h * 0.015);
    if (cx !== this.cx || hy !== this.hy) {
      this.cx = cx;
      this.hy = hy;
      this.placeLabels();
    }
    const c = this.ctx;
    const { w, h } = this;
    const { ground, rail, mark } = this.pal;
    c.fillStyle = ground;
    c.fillRect(0, 0, w, h);

    // Floor markers scroll toward the viewer: the machine is running even before anything is sent.
    const speed = this.reduced ? 0 : now / 900;
    for (let k = 0; k < 18; k++) {
      const z = Z_NEAR + ((k * 2.6 - (speed % 2.6) + 2.6 * 18) % (2.6 * 18));
      if (z < Z_NEAR) continue;
      const [x1, y1] = this.project(-1.4, 0, z);
      const [x2] = this.project(1.4, 0, z);
      this.line(x1, y1, x2, y1, mark);
    }
    const [hx, hyy] = this.project(0, 0, Z_HOST);
    c.fillStyle = rail;
    c.fillRect(Math.round(hx) - 2, Math.round(hyy) - 4, 5, 4); // the destination, where the lane ends
    for (const x of [-1.4, 1.4]) {
      const [a, b] = this.project(x, 0, Z_NEAR);
      const [p, q] = this.project(x, 0, Z_HOST * 4);
      this.line(a, b, p, q, rail);
    }

    // Gates, far to near, each lit in the colour of the last sprite that crossed it.
    for (let i = GATES.length - 1; i >= 0; i--) {
      const g = GATES[i];
      const age = now - this.lit[i].at;
      const color = age < LIT_MS ? this.lit[i].color : rail;
      const [l, bottom] = this.project(-1, 0, g.z);
      const [r, top] = this.project(1, 1.3, g.z);
      this.line(l, bottom, l, top, color, g.w);
      this.line(r, bottom, r, top, color, g.w);
      this.line(l, top, r, top, color, g.w);
    }

    // Sprites, far ones first so near ones cover them.
    const live: Array<{ s: Sprite; z: number; back: boolean }> = [];
    this.sprites = this.sprites.filter((s) => {
      const pos = this.zOf(s, now);
      if (!pos) return false;
      live.push({ s, ...pos });
      return true;
    });
    live.sort((a, b) => b.z - a.z);
    for (const { s, z, back } of live) {
      // Light every gate crossed since the last frame, so a fast sprite never skips one.
      const lo = Math.min(s.lastZ, z) - 0.3;
      const hi = Math.max(s.lastZ, z) + 0.3;
      GATES.forEach((g, i) => {
        if (this.reduced || (g.z >= lo && g.z <= hi)) this.lit[i] = { color: s.color, at: now };
      });
      s.lastZ = z;
      const [x, y] = this.project(s.x, 0.35, z);
      const size = Math.min(7, Math.max(2, Math.round((0.1 * this.f) / z)));
      const sx = Math.round(x - size / 2);
      const sy = Math.round(y - size);
      if (back) {
        c.fillStyle = s.ok ? s.color : this.pal.error;
        c.fillRect(sx, sy, size, 1);
        c.fillRect(sx, sy + size - 1, size, 1);
        c.fillRect(sx, sy, 1, size);
        c.fillRect(sx + size - 1, sy, 1, size);
      } else {
        c.fillStyle = s.color;
        c.fillRect(sx, sy, size, size);
      }
    }

    // Scanlines: every other pixel row a little darker.
    c.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 1; y < h; y += 2) c.fillRect(0, y, w, 1);
  }
}
