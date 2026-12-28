import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Picture, Skia, createPicture, type SkPicture } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  Easing,
  runOnJS,
  useFrameCallback,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { COAT, poseHorse, type Pose } from '../lib/horse';
import { TILE_COVER, hash, makeGrid, rasterise, type Grid } from '../lib/mosaic';
import { COLS, STRIDE } from '../theme/stride';
import {
  DOT_LARGE,
  DOT_MID,
  DOT_SMALL,
  TICK,
  flushTiles,
  makeBatch,
  pushTile,
  tileFor,
  tintTile,
  type Batch,
  type TileAtlas,
} from './TileAtlas';

/** Rows of ground dots under the horse. */
const GROUND_ROWS = 4;
/** How far a jump clears the ground, in rows. */
const JUMP_ROWS = 4.6;
const JUMP_MS = 680;
/** Finger radius, in cells, that pushes tiles aside. */
const PUSH_RADIUS = 8;
const DASHES = 20;

type Sim = {
  grid: Grid | null;
  batch: Batch | null;
  pose: Pose;
  /** Stride position, 0 → 1. */
  phase: number;
  /** Smoothed follower of the slider: the horse has weight, the thumb doesn't. */
  effort: number;
  lean: number;
  /** Distance travelled, in points. Moves the wind and the ground. */
  travel: number;
  time: number;
};

type Props = {
  width: number;
  height: number;
  atlas: TileAtlas;
  /** Slider position, 0 → 1. How hard the horse is asked to run. */
  effort: SharedValue<number>;
  /** Extra effort on top, for the push into the next step. */
  surge: SharedValue<number>;
  /** Bump to make the horse jump. */
  jumps: number;
  still: boolean;
  onJump: () => void;
};

export function HorseStage({ width, height, atlas, effort, surge, jumps, still, onJump }: Props) {
  const picture = useSharedValue<SkPicture>(EMPTY);
  const sim = useSharedValue<Sim>({
    grid: null,
    batch: null,
    pose: [],
    phase: 0.3,
    effort: 0,
    lean: 0,
    travel: 0,
    time: 0,
  });
  /** 0 → 1 through a jump; parked at 0 or 1 when grounded. */
  const jump = useSharedValue(0);
  const touchX = useSharedValue(0);
  const touchY = useSharedValue(0);
  /** 1 while a finger parts the tiles; springs past 0 on release. */
  const push = useSharedValue(0);

  const rows = Math.ceil(height / atlas.cellH);

  useEffect(() => {
    if (jumps === 0 || still) return;
    jump.value = 0;
    jump.value = withTiming(1, { duration: JUMP_MS, easing: Easing.linear });
  }, [jumps, jump, still]);

  useFrameCallback((frame) => {
    'worklet';
    const s = sim.value;
    if (!s.grid || s.grid.rows !== rows) s.grid = makeGrid(COLS, rows);
    if (!s.batch) s.batch = makeBatch();
    const grid = s.grid;
    const batch = s.batch;
    const { cellW, cellH } = atlas;
    // Clamp so a dropped frame or a return from background doesn't lurch.
    const dt = Math.min(0.05, (frame.timeSincePreviousFrame ?? 16) / 1000);

    // --- Motion ------------------------------------------------------------
    const target = effort.value + surge.value;
    const before = s.effort;
    s.effort += (target - s.effort) * (1 - Math.exp(-dt * (still ? 30 : 5.5)));
    const push01 = still ? 0 : Math.max(-1, Math.min(1, (target - before) * 2.2));
    s.lean += (push01 - s.lean) * (1 - Math.exp(-dt * 8));
    const e = Math.max(0, s.effort);
    if (!still) {
      s.phase = (s.phase + dt * (0.72 + 1.45 * Math.pow(e, 1.3))) % 1;
      s.travel += dt * (26 + 640 * e * e);
      s.time += dt;
    }

    const air = jump.value > 0 && jump.value < 1 ? Math.sin(jump.value * Math.PI) : 0;
    const count = poseHorse({ phase: s.phase, effort: e, lean: s.lean, tuck: air * 0.85 }, s.pose);

    const top = height - rows * cellH;
    const groundRow = rows - GROUND_ROWS - 1;
    rasterise(grid, s.pose, count, COLS / 2 - 1.5, groundRow - air * JUMP_ROWS);

    // --- Drawing -----------------------------------------------------------
    picture.value = createPicture((canvas) => {
      // Wind, behind the horse. More of it, longer and faster, with effort.
      if (!still) {
        const wind = Skia.Paint();
        wind.setColor(Skia.Color(STRIDE.dash));
        const span = width + 80;
        for (let i = 0; i < DASHES; i++) {
          const strength = Math.max(0, Math.min(1, (0.12 + e * 0.88 - i / DASHES) * 6));
          if (strength <= 0) continue;
          const pace = 0.55 + hash(i, 3) * 0.75;
          const run = hash(i, 7) * span * 5 + s.travel * pace;
          const lap = Math.floor(run / span);
          const x = width + 20 - (run - lap * span);
          // A new row every lap, so the pattern never visibly repeats.
          const row = Math.floor(hash(i + 1, lap % 997) * (rows - 1));
          const len = 3 + e * 4.5;
          wind.setAlphaf(0.8 * strength);
          canvas.drawRect(Skia.XYWHRect(x, top + (row + 0.5) * cellH, len, 1.1), wind);
        }
      }

      // Ground: rows of dots, thinning as they recede and as the horse lifts.
      const shift = Math.floor(s.travel / cellW);
      const mid = COLS / 2 - 1;
      for (let r = 0; r < GROUND_ROWS; r++) {
        const reach = (11.5 + 5 * e) * (1 - r * 0.2) * (1 - air * 0.3);
        for (let c = 0; c < COLS; c++) {
          const out = Math.abs(c + 0.5 - mid) / reach;
          if (out > 1.45) continue;
          const keep = 1.32 - r * 0.1 - out * 0.95;
          if (hash(c + shift, r + 11) > keep * 1.6) continue;
          const id = r === 0 && out < 0.9 ? DOT_LARGE : r < 2 ? DOT_MID : DOT_SMALL;
          pushTile(
            batch,
            atlas,
            air > 0.5 && id === DOT_LARGE ? DOT_MID : id,
            (c + 0.5) * cellW,
            top + (groundRow + 1 + r + 0.5) * cellH,
            1,
          );
        }
      }

      const fx = touchX.value / cellW;
      const fy = (touchY.value - top) / cellH;
      const force = push.value;
      const cool = dt * (1.5 + e * 1.6);
      const flicker = Math.floor(s.time * 7);

      for (let i = 0; i < grid.cover.length; i++) {
        const cover = grid.cover[i];
        if (cover >= TILE_COVER) grid.heat[i] = 1;
        else if (grid.heat[i] > 0) grid.heat[i] -= still ? 1 : cool;
        else if (cover <= 0) continue;

        const c = i % COLS;
        const r = (i - c) / COLS;
        let x = (c + 0.5) * cellW;
        let y = top + (r + 0.5) * cellH;
        let scale = 1;

        // Tiles make way for a finger, and settle back when it lifts.
        if (force !== 0) {
          const dx = c + 0.5 - fx;
          const dy = (r + 0.5 - fy) * 1.47;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < PUSH_RADIUS && d > 0.001) {
            const k = 1 - d / PUSH_RADIUS;
            const shove = (force * k * k * 26) / d;
            x += dx * shove;
            y += dy * shove;
            scale = 1 - 0.45 * k * Math.min(1, Math.max(0, force));
          }
        }

        const n1 = grid.noise[i];
        const n2 = grid.noise2[i];
        if (cover >= TILE_COVER) {
          const coat = grid.material[i] === COAT;
          // A few letters keep changing, like a departures board mid-update.
          const n = n2 > 0.93 ? hash(i, flicker) : n2;
          const id =
            coat && n1 > 0.985 ? tintTile(n2) : tileFor(!coat, grid.light[i], n);
          pushTile(batch, atlas, id, x, y, scale);
        } else if (cover > 0.2 && n1 > 0.55) {
          pushTile(batch, atlas, TICK, x, y, scale);
        } else if (grid.heat[i] > 0.1 && grid.heat[i] < 0.92 && n2 > 0.52) {
          pushTile(batch, atlas, grid.heat[i] > 0.6 ? DOT_LARGE : DOT_MID, x, y, scale);
        }
      }
      flushTiles(canvas, batch, atlas);
    });
  });

  const touch = Gesture.Pan()
    .minDistance(0)
    .onBegin((ev) => {
      touchX.value = ev.x;
      touchY.value = ev.y;
      push.value = withTiming(1, { duration: 140, easing: Easing.bezier(0.23, 1, 0.32, 1) });
    })
    .onUpdate((ev) => {
      touchX.value = ev.x;
      touchY.value = ev.y;
    })
    .onFinalize((ev) => {
      push.value = withSpring(0, { duration: 420, dampingRatio: 0.55 });
      // A tap, not a drag, and not already in the air.
      const still_ = Math.abs(ev.translationX) + Math.abs(ev.translationY) < 8;
      if (still_ && (jump.value === 0 || jump.value === 1)) runOnJS(onJump)();
    });

  return (
    <GestureDetector gesture={touch}>
      <View
        style={{ width, height }}
        accessible
        accessibilityRole="image"
        accessibilityLabel="A horse made of letters. It runs faster as the amount goes up."
      >
        <Canvas style={styles.canvas}>
          <Picture picture={picture} />
        </Canvas>
      </View>
    </GestureDetector>
  );
}

const EMPTY = createPicture(() => {});

const styles = StyleSheet.create({
  canvas: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
});
