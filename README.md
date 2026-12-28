# Mood

A daily mood check-in, built with Expo + React Native.

This repo contains the **mood selector** screen in two design directions, plus
**Stride**, a separate interactive study described [below](#stride). The app
currently opens on Stride; its back button leads to the mood screens, where the
`V1 / V2 / STRIDE` pill at the top switches between all three (a temporary
review affordance — delete it once a direction is picked). To open on something
else, change `DEFAULT_VERSION` in `App.tsx`.

- **v1 — dark** (`MoodCheckInScreen`): near-black, mood-tinted background,
  serif hero, colour-chip stops.
- **v2 — light** (`MoodCheckInLightScreen`): paper background washed with a
  pale tint of the mood, chunky sans, a floating white track, and **emotion
  faces instead of colour chips** at each stop.

Both share one gesture, one curve and one mascot — only paint differs, via a
`MoodPalette` and an `ArcSkin`.

## The interaction

Five moods sit on a curved track at the bottom of the screen. You don't tap
them — you press anywhere on the track and slide your thumb. The knob travels
to your thumb, then follows it one-to-one; everything above (mascot, hero word,
background, CTA) re-tints continuously as you move. Let go and the knob
magnetises onto the nearest mood with a spring and a haptic thud.

The selector's position is a single continuous value, `progress`, running 0 → 4.
It lives on the UI thread as a Reanimated shared value, so the background,
bloom, mascot and knob all animate without a React render. Only the hero text
crosses back to JS, and only when the nearest mood actually changes.

## Why the track is a quadratic Bézier

The curve is symmetric: it starts and ends at the same height and bends in the
middle. Direction and amount both come from an `ArcShape`: `ARCH_SHAPE` for v2 (middle
above the ends, like a floating tab bar) or `VALLEY_SHAPE` for v1's smile.

`depth` is worth being conservative with. Measured against reference tab bars,
the rise from endpoints to midpoint is only 3–5% of the span; much past that
and it stops reading as a subtly curved bar and starts reading as a banana.
v2 runs 13pt over a 274pt span — about 4.7%. Because the control point sits exactly halfway between the endpoints
horizontally, the x term collapses to a straight line — `x(t) = x0 + (x1-x0)·t`
— while y stays curved. So finger-x maps to track position with one divide: no
arc-length table, no Newton iteration per frame. Dots spaced evenly in `t` are
also spaced evenly in x, which is what the eye expects.

The track blob is that same path stroked at `TRACK_HEIGHT` with round caps.
One path, no separate outline geometry. See `src/lib/arc.ts`.

## Layout

```
src/
  lib/arc.ts               curve maths, shared by the gesture and the drawing
  lib/haptics.ts           fire-and-forget haptic helpers
  theme/moods.ts           the five moods + their colour keyframes
  theme/tokens.ts          type ramp, spacing, neutrals
  components/MoodArc.tsx   the curved track, dots, knob and pan gesture
  components/Mascot.tsx    placeholder mascot; every feature morphs with mood
  components/MoodBackdrop.tsx  mood-reactive background and radial bloom
  screens/MoodCheckInScreen.tsx

  lib/horse.ts             Stride: the horse's skeleton and gaits
  lib/mosaic.ts            Stride: pose → grid of tiles
  theme/stride.ts          Stride: grid, colours, the money scale
  components/TileAtlas.ts  Stride: every lettered tile, drawn once
  components/HorseStage.tsx, MosaicSlider.tsx, MoneyReadout.tsx
  screens/StrideScreen.tsx
```

## The mascot is a placeholder

`Mascot.tsx` is assembled from primitives rather than an illustration, so the
face morphs *between* moods instead of cutting between five drawings. When the
real illustrated mascot lands it can keep the same two props (`progress`,
`pressed`) and reuse the interpolation curves already tuned here.

## Stride

"How much a month?" You drag an amount and a horse made of letters answers:
at $5 it is a foal at a walk, at $300 a horse at a gallop, at $500 flat out.

As in the mood selector there is one continuous value, `position`, 0 → 1. The
dollars, the tiles in the track, the gait, the wind and the size of the horse
are all read from it.

- **The horse is a skeleton, not frames.** `poseHorse` turns a stride phase and
  an effort into about 25 tapered capsules, and `rasterise` turns those into
  tiles. Walk, trot and gallop are the same legs with different landing times,
  so there is no cut between them. Neither file imports React Native, so both
  can be checked in Node.
- **One grid.** 60 columns across the phone, with the same cell in the horse
  and the slider. The gutter is three cells, which is why everything lines up.
- **The scale is quadratic.** Small amounts get more of the track; $300 sits at
  77% of it. See `amountAt`.
- **Nothing renders in React while you drag.** Both canvases and the number are
  Skia pictures recorded on the UI thread, one `drawAtlas` call per canvas.

Also: press the horse and its tiles part around your finger, tap it and it
jumps. Continue counts the amount up to a year. With Reduce Motion on, the horse
holds a pose and only changes when the amount does.

One trap, since it fails silently: helpers *inside* a worklet that write to its
variables must not be marked `'worklet'` themselves. They would get a copy, and
the horse disappears.

## Running it

```bash
npm install
npx expo start          # then scan the QR with Expo Go
```

`npm run web` renders, but has no haptics and mouse-drag feel differs from
thumb-drag. Judge the springs on a phone. (Use the script rather than
`npx expo start --web`: it first copies in the WebAssembly file Skia needs.)
