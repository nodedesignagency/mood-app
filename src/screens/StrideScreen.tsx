import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { HorseStage } from '../components/HorseStage';
import { MoneyReadout } from '../components/MoneyReadout';
import { MosaicSlider } from '../components/MosaicSlider';
import { useTileAtlas } from '../components/TileAtlas';
import { confirmHaptic, detentHaptic, settleHaptic, tickHaptic } from '../lib/haptics';
import { hash } from '../lib/mosaic';
import {
  COLS,
  DEFAULT_AMOUNT,
  GUTTER_COLS,
  MAX_AMOUNT,
  MIN_AMOUNT,
  STRIDE,
  dollars,
  trackAt,
} from '../theme/stride';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);

/** The layout is phone-shaped; anything wider gets it centred. */
const MAX_WIDTH = 430;
const MAX_HEIGHT = 880;

/** amount → what that is in a year → started. */
type Step = 'amount' | 'year' | 'started';

const TITLE: Record<Step, string> = {
  amount: 'How much a month?',
  year: 'In a year, that’s',
  started: 'In a year, that’s',
};
const ACTION: Record<Step, string> = {
  amount: 'Continue',
  year: 'Start saving',
  started: 'All set',
};

export function StrideScreen({ onBack }: { onBack: () => void }) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const still = useReducedMotion();

  const framed = window.width > MAX_WIDTH + 40;
  const width = framed ? 393 : window.width;
  const height = framed ? Math.min(MAX_HEIGHT, window.height - 32) : window.height;

  // One cell size for the whole screen. Not rounded to whole pixels: sixty
  // small roundings add up, and the slider stops lining up with the button.
  const cellW = width / COLS;
  const gutter = GUTTER_COLS * cellW;
  const atlas = useTileAtlas(cellW);

  const [step, setStep] = useState<Step>('amount');
  const [jumps, setJumps] = useState(0);
  const [stageHeight, setStageHeight] = useState(0);

  /**
   * The one source of truth: the handle's position, 0 → 1. The dollars, the
   * tiles, the gait, the wind and the size of the horse are all read from it.
   */
  const position = useSharedValue(still ? trackAt(DEFAULT_AMOUNT) : 0);
  /** 0 → 1 between the monthly and the yearly step. */
  const yearly = useSharedValue(0);
  const surge = useSharedValue(0);

  // Opens by dragging itself from $5 to $300, which shows what the slider does
  // to the horse before anyone has touched it. A thumb cancels it.
  const ready = atlas !== null && stageHeight > 0;
  useEffect(() => {
    if (!ready || still) return;
    position.value = withDelay(
      350,
      withTiming(trackAt(DEFAULT_AMOUNT), { duration: 1500, easing: Easing.inOut(Easing.cubic) }),
    );
    return () => cancelAnimation(position);
  }, [ready, still, position]);

  const next = useCallback(() => {
    if (step === 'amount') {
      settleHaptic();
      setStep('year');
      yearly.value = withTiming(1, { duration: 1100, easing: EASE_IN_OUT });
      surge.value = withSequence(
        withTiming(0.45, { duration: 260, easing: EASE_OUT }),
        withDelay(700, withTiming(0, { duration: 700, easing: EASE_IN_OUT })),
      );
    } else if (step === 'year') {
      confirmHaptic();
      setStep('started');
      setJumps((n) => n + 1);
    }
  }, [step, surge, yearly]);

  const back = useCallback(() => {
    if (step === 'amount') {
      onBack();
      return;
    }
    tickHaptic();
    setStep('amount');
    yearly.value = withTiming(0, { duration: 600, easing: EASE_IN_OUT });
  }, [step, onBack, yearly]);

  const jump = useCallback(() => {
    tickHaptic();
    setJumps((n) => n + 1);
  }, []);

  const range = step === 'amount' ? [dollars(MIN_AMOUNT), dollars(MAX_AMOUNT)] : yearRange();

  return (
    <View style={[styles.root, framed && styles.desk]}>
      <View style={[styles.phone, { width, height }, framed && styles.framed]}>
        <Paper width={width} height={height} />

        <View
          style={[
            styles.content,
            {
              // No status bar or home indicator to clear inside the frame, and
              // a short desktop window needs the room.
              paddingTop: framed ? 22 : Math.max(insets.top, 44) + 8,
              paddingBottom: framed ? 24 : Math.max(insets.bottom, 24) + 14,
            },
          ]}
        >
          <View style={[styles.header, { paddingHorizontal: gutter }]}>
            <Pressable
              onPress={back}
              hitSlop={{ top: 6, bottom: 6, left: 16, right: 16 }}
              style={styles.back}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Svg width={11} height={19} viewBox="0 0 11 19">
                <Path
                  d="M9.5 1.5 L1.5 9.5 L9.5 17.5"
                  stroke={STRIDE.ink}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </Svg>
            </Pressable>
            <Progress done={step === 'amount' ? 0.5 : 1} />
            <View style={styles.back} />
          </View>

          <View
            style={styles.stage}
            onLayout={(ev) => setStageHeight(Math.round(ev.nativeEvent.layout.height))}
          >
            {atlas && stageHeight > 0 && (
              <HorseStage
                width={width}
                height={stageHeight}
                atlas={atlas}
                effort={position}
                surge={surge}
                jumps={jumps}
                still={still}
                onJump={jump}
              />
            )}
          </View>

          <View style={styles.titleSlot}>
            <Animated.Text
              key={TITLE[step]}
              entering={FadeIn.duration(220).delay(90).reduceMotion(ReduceMotion.Never)}
              exiting={FadeOut.duration(110).reduceMotion(ReduceMotion.Never)}
              style={styles.title}
              accessibilityRole="header"
              maxFontSizeMultiplier={1.15}
            >
              {TITLE[step]}
            </Animated.Text>
          </View>
          <MoneyReadout width={width} position={position} yearly={yearly} />

          <View style={styles.slider}>
            {atlas && (
              <MosaicSlider
                width={width}
                atlas={atlas}
                position={position}
                yearly={yearly}
                initial={DEFAULT_AMOUNT}
                enabled={step === 'amount'}
                still={still}
                onGrab={tickHaptic}
                onDetent={detentHaptic}
              />
            )}
          </View>
          <View style={[styles.range, { marginHorizontal: gutter }]}>
            {range.map((label) => (
              <Animated.Text
                key={label}
                entering={FadeIn.duration(200)}
                style={styles.rangeLabel}
                maxFontSizeMultiplier={1.3}
              >
                {label}
              </Animated.Text>
            ))}
          </View>

          <Action
            label={ACTION[step]}
            done={step === 'started'}
            gutter={gutter}
            onPress={next}
          />
        </View>
      </View>
    </View>
  );
}

/** Which months the yearly total covers: next month, and eleven after it. */
function yearRange() {
  const now = new Date();
  return [1, 12].map((ahead) =>
    new Date(now.getFullYear(), now.getMonth() + ahead, 1).toLocaleDateString(undefined, {
      month: 'short',
      year: 'numeric',
    }),
  );
}

const PROGRESS_WIDTH = 112;

function Progress({ done }: { done: number }) {
  return (
    <View
      style={styles.rail}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: done * 100 }}
    >
      <Animated.View
        style={[
          styles.railFill,
          {
            transform: [{ translateX: -PROGRESS_WIDTH * (1 - done) }],
            transitionProperty: 'transform',
            transitionDuration: 450,
            transitionTimingFunction: 'ease-out',
          },
        ]}
      />
    </View>
  );
}

function Action({
  label,
  done,
  gutter,
  onPress,
}: {
  label: string;
  done: boolean;
  gutter: number;
  onPress: () => void;
}) {
  const press = useSharedValue(0);
  const surface = useAnimatedStyle(() => ({ transform: [{ scale: 1 - press.value * 0.03 }] }));

  return (
    <Pressable
      disabled={done}
      onPressIn={() => {
        press.value = withTiming(1, { duration: 110, easing: EASE_OUT });
      }}
      onPressOut={() => {
        press.value = withTiming(0, { duration: 150, easing: EASE_OUT });
      }}
      onPress={onPress}
      style={{ marginHorizontal: gutter }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: done }}
    >
      <Animated.View style={[styles.action, done && styles.actionDone, surface]}>
        <Animated.View key={label} entering={FadeIn.duration(180)} style={styles.actionRow}>
          {done && (
            <Svg width={14} height={11} viewBox="0 0 14 11">
              <Path
                d="M1.2 5.8 L5 9.4 L12.8 1.4"
                stroke={STRIDE.ink}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </Svg>
          )}
          <Text
            style={[styles.actionLabel, done && { color: STRIDE.ink }]}
            maxFontSizeMultiplier={1.4}
          >
            {label}
          </Text>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

/** Faint vertical grain, like paper off a line printer. Never redraws. */
function Paper({ width, height }: { width: number; height: number }) {
  const lines = useMemo(
    () =>
      Array.from({ length: 70 }, (_, i) => ({
        x: hash(i, 1) * width,
        w: 0.5 + hash(i, 2) * 1.6,
        o: 0.005 + hash(i, 4) * 0.012,
      })),
    [width],
  );
  return (
    <Svg width={width} height={height} style={styles.paper}>
      {lines.map((l, i) => (
        <Rect key={i} x={l.x} y={0} width={l.w} height={height} fill="#000" opacity={l.o} />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: STRIDE.paper },
  desk: { backgroundColor: '#EBEBE9', alignItems: 'center', justifyContent: 'center' },
  phone: { backgroundColor: STRIDE.paper, overflow: 'hidden' },
  framed: { borderRadius: 48 },
  paper: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  content: { flex: 1 },
  header: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  back: { width: 32, height: 32, justifyContent: 'center' },
  rail: {
    width: PROGRESS_WIDTH,
    height: 3,
    borderRadius: 1.5,
    overflow: 'hidden',
    backgroundColor: STRIDE.rail,
  },
  railFill: {
    width: PROGRESS_WIDTH,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: STRIDE.ink,
  },
  stage: { flex: 1, minHeight: 200 },
  titleSlot: { height: 42, marginTop: 14, alignItems: 'center', justifyContent: 'center' },
  title: {
    position: 'absolute',
    fontFamily: 'InterTight_300Light',
    fontSize: 33,
    lineHeight: 40,
    letterSpacing: -1,
    color: STRIDE.ink,
  },
  slider: { height: 60, marginTop: 4 },
  range: { flexDirection: 'row', justifyContent: 'space-between', height: 20 },
  rangeLabel: {
    fontFamily: 'InterTight_500Medium',
    fontSize: 13,
    lineHeight: 18,
    color: STRIDE.muted,
    fontVariant: ['tabular-nums'],
  },
  action: {
    marginTop: 26,
    minHeight: 54,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: STRIDE.ink,
  },
  actionDone: { backgroundColor: '#EFEDE8' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actionLabel: {
    fontFamily: 'InterTight_500Medium',
    fontSize: 16,
    letterSpacing: -0.1,
    color: '#FFFFFF',
  },
});
