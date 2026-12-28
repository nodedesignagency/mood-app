import { useCallback, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { Canvas, Picture, Skia, createPicture, type SkPicture } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedReaction,
  useFrameCallback,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { hash } from '../lib/mosaic';
import {
  COLS,
  DETENT_AMOUNT,
  GUTTER_COLS,
  MAX_AMOUNT,
  MIN_AMOUNT,
  STRIDE,
  amountAt,
  dollars,
  trackAt,
} from '../theme/stride';
import {
  DOT_LARGE,
  flushTiles,
  makeBatch,
  pushTile,
  tileFor,
  type Batch,
  type TileAtlas,
} from './TileAtlas';

const ROWS = 3;
const TRACK_COLS = COLS - GUTTER_COLS * 2;
const HANDLE_W = 6.5;
const HANDLE_H = 42;
/** Tall enough for a thumb; the drawn track is only 29pt. */
export const SLIDER_HEIGHT = 60;

type Sim = {
  batch: Batch | null;
  /** How far each tile has flipped from dot to letter, 0 → 1. */
  flip: number[];
  lastX: number;
  /** Smoothed handle speed, for the tilt. */
  speed: number;
  time: number;
};

type Props = {
  width: number;
  atlas: TileAtlas;
  /** Position along the track, 0 → 1. */
  position: SharedValue<number>;
  /** 0 → 1 as the track fills to the end for the yearly step. */
  yearly: SharedValue<number>;
  /** Dollars announced to assistive tech before the first drag. */
  initial: number;
  enabled: boolean;
  still: boolean;
  onGrab: () => void;
  onDetent: () => void;
};

export function MosaicSlider({
  width,
  atlas,
  position,
  yearly,
  initial,
  enabled,
  still,
  onGrab,
  onDetent,
}: Props) {
  const picture = useSharedValue<SkPicture>(EMPTY);
  const sim = useSharedValue<Sim>({ batch: null, flip: [], lastX: -1, speed: 0, time: 0 });

  const held = useSharedValue(0);
  const finger = useSharedValue(0);
  /** Gap between thumb and handle at touch-down, closing quickly to zero. */
  const gap = useSharedValue(0);
  /** Pull past either end, in track units before resistance. */
  const over = useSharedValue(0);
  const dragging = useSharedValue(false);

  const left = GUTTER_COLS * atlas.cellW;
  const span = TRACK_COLS * atlas.cellW;

  // Only for assistive tech; the readout itself never waits on React.
  const [spoken, setSpoken] = useState(initial);
  const settle = useCallback((amount: number) => setSpoken(amount), []);

  // The handle travels to the thumb, then stays under it.
  useAnimatedReaction(
    () => (dragging.value ? finger.value + gap.value : null),
    (raw) => {
      if (raw === null) return;
      const u = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      position.value = u;
      over.value = raw - u;
    },
  );

  useAnimatedReaction(
    () => Math.floor(amountAt(position.value) / DETENT_AMOUNT),
    (now, before) => {
      if (before !== null && now !== before && dragging.value) runOnJS(onDetent)();
    },
  );

  const pan = Gesture.Pan()
    .enabled(enabled)
    // Press-and-move, as on the mood arc: nothing to disambiguate against.
    .minDistance(0)
    .onBegin((ev) => {
      cancelAnimation(position);
      const u = (ev.x - left) / span;
      finger.value = u;
      gap.value = position.value - u;
      gap.value = withTiming(0, { duration: 150, easing: Easing.bezier(0.23, 1, 0.32, 1) });
      dragging.value = true;
      held.value = withSpring(1, { duration: 220, dampingRatio: 0.7 });
      runOnJS(onGrab)();
    })
    .onUpdate((ev) => {
      finger.value = (ev.x - left) / span;
    })
    .onFinalize(() => {
      dragging.value = false;
      held.value = withSpring(0, { duration: 320, dampingRatio: 0.7 });
      over.value = withSpring(0, { duration: 360, dampingRatio: 0.8 });
      runOnJS(settle)(amountAt(position.value));
    });

  useFrameCallback((frame) => {
    'worklet';
    const s = sim.value;
    if (!s.batch) s.batch = makeBatch();
    const batch = s.batch;
    const dt = Math.min(0.05, (frame.timeSincePreviousFrame ?? 16) / 1000);
    s.time += dt;

    const { cellW, cellH } = atlas;
    const u = position.value + (1 - position.value) * yearly.value;
    // Rubber band: the further past the end, the less it gives.
    const pull = over.value * span;
    const stretch = (Math.sign(pull) * 14 * Math.abs(pull)) / (Math.abs(pull) + 60);
    const x = left + u * span + stretch;

    if (s.lastX < 0) s.lastX = x;
    const v = (x - s.lastX) / Math.max(dt, 0.001);
    s.lastX = x;
    s.speed += (v - s.speed) * (1 - Math.exp(-dt * 14));

    picture.value = createPicture((canvas) => {
      const y0 = (SLIDER_HEIGHT - ROWS * cellH) / 2;
      const flicker = Math.floor(s.time * 5);
      for (let c = 0; c < TRACK_COLS; c++) {
        const cx = left + (c + 0.5) * cellW;
        for (let r = 0; r < ROWS; r++) {
          const i = r * TRACK_COLS + c;
          const goal = cx < x ? 1 : 0;
          const was = s.flip[i] ?? goal;
          // Each tile turns at its own pace, so the edge crumbles.
          const rate = still ? 60 : 9 + hash(c, r + 5) * 16;
          const now = was + (goal - was) * (1 - Math.exp(-dt * rate));
          s.flip[i] = now;

          const cy = y0 + (r + 0.5) * cellH;
          if (now < 0.3) {
            pushTile(batch, atlas, DOT_LARGE, cx, cy, 1);
            continue;
          }
          const n = hash(c + 3, r + 17);
          const wave = Math.sin(c * 0.31 + r * 0.9) * 0.1 + Math.sin(c * 0.11 + 2) * 0.1;
          const light = 0.62 + wave + (hash(r + 2, c) - 0.5) * 0.5;
          const glyph = n > 0.94 && !still ? hash(i, flicker) : n;
          pushTile(batch, atlas, tileFor(false, light, glyph), cx, cy, Math.min(1, now * 1.04));
        }
      }
      flushTiles(canvas, batch, atlas);

      // The handle: leans into the direction of travel, grows under a thumb,
      // and leaves once the track has filled.
      const alpha = 1 - Math.max(0, Math.min(1, (yearly.value - 0.75) * 4));
      if (alpha > 0) {
        const ink = Skia.Paint();
        ink.setAntiAlias(true);
        ink.setColor(Skia.Color(STRIDE.ink));
        ink.setAlphaf(alpha);
        const tilt = still ? 0 : Math.max(-9, Math.min(9, s.speed * 0.011));
        const h = HANDLE_H * (1 + held.value * 0.14);
        const w = HANDLE_W * (1 + held.value * 0.08);
        canvas.save();
        canvas.rotate(tilt, x, SLIDER_HEIGHT / 2);
        canvas.drawRRect(
          Skia.RRectXY(Skia.XYWHRect(x - w / 2, (SLIDER_HEIGHT - h) / 2, w, h), w / 2, w / 2),
          ink,
        );
        canvas.restore();
      }
    });
  });

  const nudge = (ev: AccessibilityActionEvent) => {
    const by = ev.nativeEvent.actionName === 'increment' ? DETENT_AMOUNT : -DETENT_AMOUNT;
    const next = Math.max(MIN_AMOUNT, Math.min(MAX_AMOUNT, spoken + by));
    position.value = withTiming(trackAt(next), { duration: 200 });
    setSpoken(next);
    onGrab();
  };

  return (
    <GestureDetector gesture={pan}>
      <View
        style={{ width, height: SLIDER_HEIGHT }}
        accessible={enabled}
        accessibilityRole="adjustable"
        accessibilityLabel="Amount a month"
        accessibilityValue={{ min: MIN_AMOUNT, max: MAX_AMOUNT, now: spoken, text: dollars(spoken) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={nudge}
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
