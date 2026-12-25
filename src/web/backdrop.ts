// The moving ground behind a few landing sections: a worn grid of cells, with packets hopping across it the way they
// cross the mixnet. Each keeps to its row until a mix column, then leaves on another one. Most are cover traffic, drawn
// in the rail colour; a few carry a flow's colour. Nothing is drawn under text, so packets pass behind the content.

import { fine } from './parts';

const CELL = 40; // CSS pixels: five 8px modules
const PX = 2; // CSS pixels per canvas pixel, the width of every rule on the page
const TICK = 90; // ms per hop, so it moves in steps like the rest of the page
const TRAIL = 9; // cells a packet leaves lit behind it
const FADE = 7; // ticks a cell stays lit after the pointer leaves it
const COLOURS = ['--cyan', '--yellow', '--pink', '--green'];

type Packet = { row: number; col: number; colour: string; cells: number[] };

/** The same number in [0, 1) for a cell every time, so the grid is worn in the same places after a resize. */
const noise = (i: number) => {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

export function mountBackdrop(canvas: HTMLCanvasElement): () => void {
  const section = canvas.parentElement!;
  const ctx = canvas.getContext('2d')!;
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  const [line, cover] = [token('--mark'), token('--rail')];
  const colours = COLOURS.map(token);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const grid = document.createElement('canvas');
  const wear = [...section.id].reduce((n, c) => n + c.charCodeAt(0), 0) * 997; // each section is worn in its own places

  let cols = 0;
  let rows = 0;
  let free: boolean[] = []; // cells with no content over them
  let packets: Packet[] = [];
  let ticks = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const touched = new Map<number, number>(); // cell under the pointer lately: ticks of light left

  const cell = (c: CanvasRenderingContext2D, i: number, colour: string, filled = false) => {
    const s = CELL / PX;
    const [x, y] = [(i % cols) * s, Math.floor(i / cols) * s];
    c.fillStyle = colour;
    if (filled) return c.fillRect(x + 2, y + 2, s - 4, s - 4);
    c.fillRect(x + 1, y + 1, s - 2, 1);
    c.fillRect(x + 1, y + s - 2, s - 2, 1);
    c.fillRect(x + 1, y + 1, 1, s - 2);
    c.fillRect(x + s - 2, y + 1, 1, s - 2);
  };

  const layout = () => {
    const box = canvas.getBoundingClientRect();
    cols = Math.ceil(box.width / CELL);
    rows = Math.ceil(box.height / CELL);
    for (const c of [canvas, grid]) {
      c.width = Math.round(box.width / PX);
      c.height = Math.round(box.height / PX);
    }
    // A cell belongs to the content when any text line, table or card touches it.
    free = new Array(cols * rows).fill(true);
    for (const el of section.querySelectorAll('h2, h3, p, a.btn, table, pre, .parts li')) {
      const r = el.getBoundingClientRect();
      for (let y = Math.max(0, Math.floor((r.top - box.top - 8) / CELL)); y < rows && y * CELL < r.bottom - box.top + 8; y++)
        for (let x = Math.max(0, Math.floor((r.left - box.left - 8) / CELL)); x < cols && x * CELL < r.right - box.left + 8; x++) free[y * cols + x] = false;
    }
    const g = grid.getContext('2d')!;
    for (let i = 0; i < free.length; i++) if (free[i] && noise(i + wear) > 0.28) cell(g, i, line);
    packets = [];
    touched.clear();
    draw();
  };

  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(grid, 0, 0);
    for (const p of packets)
      p.cells.forEach((i, n) => {
        if (!free[i]) return;
        const head = n === p.cells.length - 1;
        ctx.globalAlpha = head ? 1 : ((n + 1) / p.cells.length) * 0.5;
        cell(ctx, i, p.colour, head);
      });
    for (const [i, left] of touched) {
      ctx.globalAlpha = left / FADE;
      cell(ctx, i, colours[0]);
    }
    ctx.globalAlpha = 1;
  };

  const tick = () => {
    ticks++;
    if (ticks % 6 === 1 && packets.length < Math.min(9, rows)) {
      const colour = Math.random() < 0.35 ? colours[Math.floor(Math.random() * colours.length)] : cover;
      packets.push({ row: Math.floor(Math.random() * rows), col: -1, colour, cells: [] });
    }
    const mix = [0.25, 0.5, 0.75].map((x) => Math.floor(cols * x));
    for (const p of packets) {
      p.col++;
      if (mix.includes(p.col)) {
        // A mix node: down or up the column to the row it leaves on.
        const to = Math.min(rows - 1, Math.max(0, p.row + Math.floor(Math.random() * 7) - 3));
        for (; p.row !== to; p.row += Math.sign(to - p.row)) p.cells.push(p.row * cols + p.col);
      }
      if (p.col < cols) p.cells.push(p.row * cols + p.col);
      else p.cells.shift(); // gone off the edge; its trail follows
      while (p.cells.length > TRAIL) p.cells.shift();
    }
    packets = packets.filter((p) => p.cells.length);
    for (const [i, left] of touched) if (i !== under) left > 1 ? touched.set(i, left - 1) : touched.delete(i);
    draw();
  };

  let under = -1;
  const move = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    const i = Math.floor((e.clientY - r.top) / CELL) * cols + Math.floor((e.clientX - r.left) / CELL);
    under = free[i] ? i : -1;
    if (under >= 0) touched.set(under, FADE);
  };
  const leave = () => (under = -1);

  // Only while the section is on screen and the tab is in front.
  let seen = false;
  const run = () => {
    clearInterval(timer);
    timer = seen && !still && !document.hidden ? setInterval(tick, TICK) : undefined;
  };
  const io = new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    run();
  });
  const ro = new ResizeObserver(layout);
  io.observe(section);
  ro.observe(section);
  document.addEventListener('visibilitychange', run);
  if (fine()) {
    section.addEventListener('pointermove', move);
    section.addEventListener('pointerleave', leave);
  }
  return () => {
    clearInterval(timer);
    io.disconnect();
    ro.disconnect();
    document.removeEventListener('visibilitychange', run);
    section.removeEventListener('pointermove', move);
    section.removeEventListener('pointerleave', leave);
  };
}
