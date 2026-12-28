import { CELL_ASPECT } from '../theme/stride';
import { COAT, type Pose } from './horse';

/**
 * Turns a pose into a grid of tiles.
 *
 * Each capsule only visits the cells inside its own bounding box, so a frame
 * costs a couple of thousand distance checks rather than the grid times the
 * skeleton. Nothing here allocates once the grid exists.
 */

export type Grid = {
  cols: number;
  rows: number;
  /** How much of the cell the body covers, 0 → 1. */
  cover: number[];
  /** Brightness, 0 → 1. */
  light: number[];
  material: number[];
  /** Cools after the body leaves a cell; drives the dotted trail. */
  heat: number[];
  /** Two fixed random numbers per cell. */
  noise: number[];
  noise2: number[];
};

/** Cheap repeatable noise in 0 → 1. */
export function hash(a: number, b: number): number {
  'worklet';
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function makeGrid(cols: number, rows: number): Grid {
  'worklet';
  const grid: Grid = {
    cols,
    rows,
    cover: [],
    light: [],
    material: [],
    heat: [],
    noise: [],
    noise2: [],
  };
  for (let i = 0; i < cols * rows; i++) {
    grid.cover.push(0);
    grid.light.push(0);
    grid.material.push(0);
    grid.heat.push(0);
    grid.noise.push(hash(i % cols, Math.floor(i / cols)));
    grid.noise2.push(hash(Math.floor(i / cols) + 9, (i % cols) + 31));
  }
  return grid;
}

/** A cell becomes a tile at this much cover. */
export const TILE_COVER = 0.36;

/**
 * @param ox column of the pose's x = 0
 * @param oy row of the pose's ground line
 */
export function rasterise(grid: Grid, pose: Pose, count: number, ox: number, oy: number) {
  'worklet';
  const { cols, rows, cover, light, material } = grid;
  for (let i = 0; i < cover.length; i++) cover[i] = 0;

  for (let k = 0; k < count; k++) {
    const o = k * 8;
    const ax = pose[o];
    const ay = pose[o + 1];
    const ar = pose[o + 2];
    const dx = pose[o + 3] - ax;
    const dy = pose[o + 4] - ay;
    const dr = pose[o + 5] - ar;
    const mat = pose[o + 6];
    const lift = pose[o + 7];
    const len2 = dx * dx + dy * dy;

    const reach = Math.max(ar, ar + dr) + 0.6;
    const c0 = Math.max(0, Math.floor(ox + Math.min(ax, ax + dx) - reach));
    const c1 = Math.min(cols - 1, Math.ceil(ox + Math.max(ax, ax + dx) + reach));
    const r0 = Math.max(0, Math.floor(oy + (Math.min(ay, ay + dy) - reach) / CELL_ASPECT));
    const r1 = Math.min(rows - 1, Math.ceil(oy + (Math.max(ay, ay + dy) + reach) / CELL_ASPECT));

    for (let r = r0; r <= r1; r++) {
      const y = (r + 0.5 - oy) * CELL_ASPECT;
      for (let c = c0; c <= c1; c++) {
        const x = c + 0.5 - ox;
        let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x - ax - dx * t;
        const ey = y - ay - dy * t;
        const rad = ar + dr * t;
        const here = 0.5 - (Math.sqrt(ex * ex + ey * ey) - rad) / 1.1;
        if (here <= 0.08) continue;

        const i = r * cols + c;
        // Later capsules are nearer the viewer, so they win once they really
        // cover the cell; before that, whoever covers more of it does.
        if (here > 0.5 || here > cover[i]) {
          // Lit from above: the top of each limb is bright, the belly is not.
          const down = ey / rad;
          const base = mat === COAT ? 0.56 : 0.36;
          const patch = Math.sin(x * 0.83 + 1.3) * Math.sin(y * 0.71 + 0.4) * 0.1;
          light[i] =
            base - down * (mat === COAT ? 0.34 : 0.24) + lift + patch + (grid.noise[i] - 0.5) * 0.44;
          material[i] = mat;
        }
        if (here > cover[i]) cover[i] = here > 1 ? 1 : here;
      }
    }
  }
}
