/**
 * The horse, as a skeleton rather than a drawing.
 *
 * One pose is a list of tapered capsules: a barrel, a neck, a head, a tail and
 * four legs. Every joint angle is a function of two continuous numbers:
 *
 *   phase    where we are in the stride, 0 → 1, looping
 *   effort   how hard it is running, 0 (a foal, walking) → 1 (a horse, flat out)
 *
 * so there are no frames to store and nothing to cut between. Dragging the
 * amount moves `effort`, and the gait, the stride length, the carriage of the
 * neck and the size of the animal all follow from it.
 *
 * Units are mosaic cells: x is one cell width, y uses the same unit (cells are
 * taller than wide, which the rasteriser accounts for). The horse faces right,
 * y grows downward, and y = 0 is the ground.
 *
 * This file has no React Native imports, so a pose can be checked in Node.
 */

/** What a capsule is made of. Decides which run of the palette it uses. */
export const COAT = 0;
/** Points: legs, tail, muzzle, ear. */
export const DARK = 1;

/**
 * Pose layout, eight numbers per capsule:
 *   ax ay ar   start point and radius
 *   bx by br   end point and radius
 *   material   COAT | DARK
 *   light      brightness offset, so far legs sit behind near ones
 */
export type Pose = number[];

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/**
 * Joint angles through one stride of one leg, eight evenly spaced keys.
 *
 * Degrees from straight down, positive swinging toward the head. Key 0 is the
 * hoof landing; the leg is on the ground until roughly key 2.5 in a gallop and
 * key 5 in a walk, and in the air for the rest.
 */
type LegKeys = readonly (readonly number[])[];

const FORE_WALK: LegKeys = [
  [20, 13, 4, -7, -16, -20, 6, 24],
  [20, 12, 3, -8, -18, -48, -50, 4],
  [28, 14, 4, -8, -30, -84, -70, 10],
];
const FORE_RUN: LegKeys = [
  [34, 8, -22, -34, -8, 34, 58, 52],
  [34, 8, -24, -74, -112, -78, -4, 42],
  [48, 18, -52, -112, -150, -108, -18, 52],
];
const HIND_WALK: LegKeys = [
  [34, 30, 24, 18, 12, 10, 24, 36],
  [-18, -24, -31, -38, -45, -54, -52, -28],
  [14, 8, 2, -6, -16, -36, -26, 6],
  [24, 14, 8, 0, -20, -56, -46, 10],
];
const HIND_RUN: LegKeys = [
  [46, 24, 0, -16, 4, 34, 56, 58],
  [-6, -24, -46, -64, -84, -76, -46, -16],
  [26, 4, -26, -56, -66, -40, 2, 34],
  [38, 10, -44, -84, -104, -72, -8, 48],
];

/**
 * When each hoof lands, as a fraction of the stride.
 *
 * Walk is four even beats, trot is diagonal pairs, gallop bunches all four
 * into the first half and leaves the rest airborne. Order: far hind, near
 * hind, far fore, near fore.
 */
const LAND_WALK = [0, 0.5, 0.25, 0.75];
const LAND_TROT = [0, 0.5, 0.5, 1];
const LAND_RUN = [0, 0.13, 0.4, 0.55];

function clamp01(x: number) {
  'worklet';
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function mix(a: number, b: number, t: number) {
  'worklet';
  return a + (b - a) * t;
}

function smooth(lo: number, hi: number, x: number) {
  'worklet';
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}

/** Looping Catmull-Rom through eight keys. */
function key8(keys: readonly number[], phase: number) {
  'worklet';
  const f = (phase - Math.floor(phase)) * 8;
  const i = Math.floor(f) & 7;
  const t = f - Math.floor(f);
  const a = keys[(i + 7) & 7];
  const b = keys[i];
  const c = keys[(i + 1) & 7];
  const d = keys[(i + 2) & 7];
  return (
    b +
    0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  );
}

export type HorseInput = {
  phase: number;
  /** 0 → 1. Slightly past 1 is fine and reads as a sprint. */
  effort: number;
  /** Signed push from accelerating: positive leans in, negative sits back. */
  lean: number;
  /** 0 → 1 → 0 through a jump, for tucking the legs. */
  tuck: number;
};

/**
 * Write one pose into `out` and return the capsule count.
 *
 * `out` is reused between frames; this runs on the UI thread at up to 120Hz
 * and should not allocate.
 */
export function poseHorse(input: HorseInput, out: Pose): number {
  'worklet';
  const { phase, effort, lean, tuck } = input;
  const e = clamp01(effort);

  // Walk → trot → gallop, overlapping so there is never a visible switch.
  const run = smooth(0.24, 0.66, e);
  const trot = smooth(0.08, 0.28, e);

  // A foal is not a small horse: long legs, short body, big head.
  // Growth is front-loaded but never finishes early, so the top of the range
  // still has something to give.
  const grow = 1 - Math.pow(1 - e, 1.4);
  const size = mix(0.64, 1.1, grow);
  const legLen = size * mix(1.18, 1, grow);
  const bodyLen = size * mix(0.84, 1, grow);
  const girth = size * mix(0.84, 1.08, grow);
  const neckLen = size * mix(0.9, 1, grow);
  const headLen = size * mix(1.12, 1, grow);
  const limb = mix(0.86, 1, grow);

  // `put` and `step` are plain closures on purpose. Marking them 'worklet'
  // would hand each a copy of `n`, `x` and `y`, and their writes would be lost.
  let n = 0;
  const put = (
    ax: number,
    ay: number,
    ar: number,
    bx: number,
    by: number,
    br: number,
    material: number,
    light: number,
  ) => {
    const o = n * 8;
    out[o] = ax;
    out[o + 1] = ay;
    out[o + 2] = ar;
    out[o + 3] = bx;
    out[o + 4] = by;
    out[o + 5] = br;
    out[o + 6] = material;
    out[o + 7] = light;
    n++;
  };

  // --- Trunk -------------------------------------------------------------
  // The body rocks: forehand up as the hind legs drive, down as the front
  // legs catch. At a walk that is barely there.
  const rock = Math.cos(TAU * (phase - 0.08));
  const pitch =
    (-rock * mix(0.8, 5.5, run) + lean * 4 - Math.sin(tuck * Math.PI) * 10) * RAD;
  const bob =
    run * 1.05 * Math.cos(TAU * (phase - 0.86)) +
    (1 - run) * 0.28 * Math.cos(TAU * 2 * (phase - 0.12));

  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const stand = 13.2 * legLen;
  const cy = -stand - bob * size;

  const half = 7.9 * bodyLen;
  const hipX = -half * cp;
  const hipY = cy - half * sp;
  const shX = half * cp;
  const shY = cy + half * sp;

  // --- Legs, far side first ----------------------------------------------
  // Each is posed from its own landing time, so the four never march in step.
  for (let pass = 0; pass < 2; pass++) {
    const near = pass === 1;

    if (near) {
      // Tail, trunk, neck and head sit between the far and near legs.
      const wag = Math.sin(TAU * (phase - 0.2));
      // Hanging at a walk, streaming out behind at a gallop.
      const base = mix(24, 86, run) + wag * mix(4, 7, run) + lean * 14;
      let tx = hipX - 2.5 * girth;
      let ty = hipY - 1.5 * girth;
      let ang = base + mix(14, 6, run);
      const seg = 2.9 * size;
      for (let i = 0; i < 3; i++) {
        const nx = tx - Math.sin(ang * RAD) * seg;
        const ny = ty + Math.cos(ang * RAD) * seg;
        put(tx, ty, (1 - i * 0.12) * size, nx, ny, (0.95 - i * 0.16) * size, DARK, 0.2 - i * 0.12);
        tx = nx;
        ty = ny;
        ang -= mix(10, 13, run) + wag * mix(3, 8, run);
      }

      const midX = (hipX + shX) / 2;
      const midY = (hipY + shY) / 2 + 0.25 * girth;
      put(hipX, hipY, 3.2 * girth, midX, midY, 3.0 * girth, COAT, 0.02);
      put(midX, midY, 3.0 * girth, shX, shY + 0.1 * girth, 3.35 * girth, COAT, 0.02);

      // Neck: carried high at a walk, thrown forward at a gallop, and nodding
      // against the rock of the body.
      const nod = Math.cos(TAU * (phase - 0.62));
      const neckAng =
        (mix(50, 33, run) - nod * mix(2.5, 6, run) - lean * 9 + Math.sin(tuck * Math.PI) * 10) *
        RAD;
      const nbX = shX + 0.6 * girth;
      const nbY = shY - 1.1 * girth;
      const nl = 8.2 * neckLen;
      const pollX = nbX + Math.cos(neckAng) * nl;
      const pollY = nbY - Math.sin(neckAng) * nl;
      put(nbX, nbY, 2.7 * girth, pollX, pollY, 1.45 * headLen, COAT, 0.08);

      const headAng = (mix(48, 34, run) + nod * mix(2, 4, run)) * RAD;
      const hl = 5.2 * headLen;
      const muX = pollX + Math.cos(headAng) * hl;
      const muY = pollY + Math.sin(headAng) * hl;
      // Ear, then face, then a dark muzzle over the end of it.
      put(
        pollX - 0.2 * headLen,
        pollY - 1.1 * headLen,
        0.5 * headLen,
        pollX - mix(0.1, 0.8, run) * headLen,
        pollY - 2.5 * headLen,
        0.42 * headLen,
        DARK,
        0.1,
      );
      put(pollX, pollY, 1.4 * headLen, muX, muY, 0.95 * headLen, COAT, 0.1);
      put(muX, muY, 0.9 * headLen, muX + 0.35 * headLen, muY + 0.3 * headLen, 0.8 * headLen, DARK, 0.28);
    }

    for (let k = 0; k < 2; k++) {
      const hind = k === 0;
      const leg = (hind ? 0 : 2) + (near ? 1 : 0);
      const land = mix(mix(LAND_WALK[leg], LAND_TROT[leg], trot), LAND_RUN[leg], run);
      const p = phase - land;
      const shade = near ? 0.06 : -0.06;
      // Far legs are set in slightly, which reads as depth at this size.
      const inset = near ? 0 : 0.7 * size;

      let x: number;
      let y: number;
      const step = (
        walk: readonly number[],
        gallop: readonly number[],
        folded: number,
        len: number,
        r0: number,
        r1: number,
        material: number,
        light: number,
      ) => {
        let a = mix(key8(walk, p), key8(gallop, p), run);
        a = mix(a, folded, tuck);
        a = (a - (pitch / RAD) * 0.5) * RAD;
        const nx = x + Math.sin(a) * len * legLen;
        const ny = y + Math.cos(a) * len * legLen;
        put(x, y, r0 * limb, nx, ny, r1 * limb, material, light);
        x = nx;
        y = ny;
      };

      if (hind) {
        x = hipX + 0.1 * size + inset;
        y = hipY - 0.2 * size;
        step(HIND_WALK[0], HIND_RUN[0], 30, 4.4, 2.6, 1.75, COAT, shade);
        step(HIND_WALK[1], HIND_RUN[1], -80, 4.7, 1.55, 0.85, near ? COAT : DARK, shade - 0.12);
        step(HIND_WALK[2], HIND_RUN[2], -40, 4.4, 0.75, 0.62, DARK, shade);
        step(HIND_WALK[3], HIND_RUN[3], -70, 1.4, 0.64, 0.72, DARK, shade - 0.12);
      } else {
        x = shX - 0.5 * size + inset;
        y = shY + 1.5 * size;
        step(FORE_WALK[0], FORE_RUN[0], 62, 5.0, 1.75, 0.92, near ? COAT : DARK, shade - 0.06);
        step(FORE_WALK[1], FORE_RUN[1], -60, 4.6, 0.8, 0.62, DARK, shade);
        step(FORE_WALK[2], FORE_RUN[2], -90, 1.4, 0.64, 0.72, DARK, shade - 0.12);
      }
    }
  }

  // --- Ground contact ----------------------------------------------------
  // Angles alone would let a hoof sink through the floor at some point in the
  // stride. Lifting the whole animal by the worst offender keeps the stance
  // hoof planted without solving any inverse kinematics.
  let lowest = -1e9;
  for (let i = 0; i < n; i++) {
    const o = i * 8;
    const by = out[o + 4] + out[o + 5];
    if (by > lowest) lowest = by;
  }
  if (lowest > 0) {
    for (let i = 0; i < n; i++) {
      out[i * 8 + 1] -= lowest;
      out[i * 8 + 4] -= lowest;
    }
  }

  return n;
}
