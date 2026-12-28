import { useMemo } from 'react';
import { PixelRatio } from 'react-native';
import {
  PaintStyle,
  Skia,
  useTypeface,
  type SkCanvas,
  type SkImage,
  type SkPaint,
  type SkRect,
  type SkRSXform,
} from '@shopify/react-native-skia';
import { SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk/700Bold';

import { CELL_ASPECT, COAT_RAMP, DARK_RAMP, GLYPHS, STRIDE, TINTS } from '../theme/stride';

/**
 * Every tile the screen can show, drawn once into one image.
 *
 * The horse and the slider then go down as a single `drawAtlas` call each,
 * which is what makes several hundred lettered tiles affordable per frame.
 */

const FACES = [...COAT_RAMP, ...DARK_RAMP, ...TINTS];
const PER_ROW = GLYPHS.length;

export const COAT_ROW = 0;
export const DARK_ROW = COAT_RAMP.length;
export const TINT_ROW = DARK_ROW + DARK_RAMP.length;
const MARK_ROW = FACES.length;

/** Loose marks, after the lettered tiles. */
export const DOT_SMALL = MARK_ROW * PER_ROW;
export const DOT_MID = DOT_SMALL + 1;
export const DOT_LARGE = DOT_SMALL + 2;
export const TICK = DOT_SMALL + 3;

export type TileAtlas = {
  image: SkImage;
  /** Source rectangle for each sprite id. */
  sprites: SkRect[];
  /** Cell size on screen, in points. */
  cellW: number;
  cellH: number;
  /** Atlas pixels per point. */
  res: number;
};

export function useTileAtlas(cellW: number): TileAtlas | null {
  const typeface = useTypeface(SpaceGrotesk_700Bold);

  return useMemo(() => {
    if (!typeface || cellW <= 0) return null;
    const res = Math.min(3, Math.max(2, PixelRatio.get()));
    const cellH = cellW * CELL_ASPECT;
    const w = Math.round(cellW * res);
    const h = Math.round(cellH * res);

    // Clear space between sprites, or linear sampling drags a hairline of the
    // neighbour in along the edge.
    const stepX = w + 2;
    const stepY = h + 2;

    // A raster surface: its snapshot can be drawn from any thread.
    const surface = Skia.Surface.Make(stepX * PER_ROW, stepY * (FACES.length + 1));
    if (!surface) return null;
    const canvas = surface.getCanvas();
    const font = Skia.Font(typeface, h * 0.84);
    const fill = Skia.Paint();
    fill.setAntiAlias(true);
    const edge = Skia.Paint();
    edge.setAntiAlias(true);
    edge.setStyle(PaintStyle.Stroke);
    edge.setStrokeWidth(res * 0.5);

    const sprites: SkRect[] = [];
    const cell = (id: number) => {
      const x = (id % PER_ROW) * stepX;
      const y = Math.floor(id / PER_ROW) * stepY;
      sprites[id] = Skia.XYWHRect(x, y, w, h);
      return { x, y };
    };

    const gap = res * 0.28;
    const letters = GLYPHS.map((g) => ({
      g,
      // Not measureText: Skia's web build does not implement it.
      wide: font.getGlyphWidths(font.getGlyphIDs(g))[0],
    }));
    // Half of Space Grotesk's cap height, to centre letters on the tile.
    const drop = h * 0.84 * 0.35;

    FACES.forEach((face, row) => {
      letters.forEach(({ g, wide }, col) => {
        const { x, y } = cell(row * PER_ROW + col);
        const body = Skia.XYWHRect(x + gap, y + gap, w - gap * 2, h - gap * 2);
        fill.setColor(Skia.Color(face));
        fill.setAlphaf(1);
        canvas.drawRect(body, fill);
        // A darker rim and a pale letter: the stamped-metal look of the tiles.
        edge.setColor(Skia.Color('#14110E'));
        edge.setAlphaf(0.2);
        canvas.drawRect(
          Skia.XYWHRect(body.x + res * 0.25, body.y + res * 0.25, body.width - res * 0.5, body.height - res * 0.5),
          edge,
        );
        fill.setColor(Skia.Color('#FFFDF8'));
        fill.setAlphaf(0.62);
        canvas.save();
        canvas.clipRect(body, 1, true);
        canvas.drawText(g, x + (w - wide) / 2, y + h / 2 + drop, fill, font);
        canvas.restore();
      });
    });

    [0.42, 0.62, 0.85].forEach((r, k) => {
      const { x, y } = cell(DOT_SMALL + k);
      fill.setColor(Skia.Color(STRIDE.dot));
      fill.setAlphaf(1);
      canvas.drawCircle(x + w / 2, y + h / 2, r * res, fill);
    });
    const tick = cell(TICK);
    fill.setColor(Skia.Color(STRIDE.dash));
    fill.setAlphaf(0.9);
    canvas.drawRect(
      Skia.XYWHRect(tick.x + w / 2 - res * 0.4, tick.y + h * 0.3, res * 0.8, h * 0.3),
      fill,
    );

    surface.flush();
    const image = surface.makeImageSnapshot();
    return { image, sprites, cellW, cellH, res: w / cellW };
  }, [typeface, cellW]);
}

/** A frame's worth of tiles, reused from one frame to the next. */
export type Batch = {
  srcs: SkRect[];
  dsts: SkRSXform[];
  pool: SkRSXform[];
  paint: SkPaint;
  n: number;
};

export function makeBatch(): Batch {
  'worklet';
  return { srcs: [], dsts: [], pool: [], paint: Skia.Paint(), n: 0 };
}

/** Queue a sprite centred on (cx, cy). */
export function pushTile(
  batch: Batch,
  atlas: TileAtlas,
  id: number,
  cx: number,
  cy: number,
  scale: number,
) {
  'worklet';
  const k = scale / atlas.res;
  const x = cx - (atlas.cellW * scale) / 2;
  const y = cy - (atlas.cellH * scale) / 2;
  const n = batch.n;
  let form = batch.pool[n];
  if (form) {
    form.set(k, 0, x, y);
  } else {
    form = Skia.RSXform(k, 0, x, y);
    batch.pool.push(form);
  }
  batch.srcs[n] = atlas.sprites[id];
  batch.dsts[n] = form;
  batch.n = n + 1;
}

export function flushTiles(canvas: SkCanvas, batch: Batch, atlas: TileAtlas) {
  'worklet';
  batch.srcs.length = batch.n;
  batch.dsts.length = batch.n;
  if (batch.n > 0) canvas.drawAtlas(atlas.image, batch.srcs, batch.dsts, batch.paint);
  batch.n = 0;
}

/** Lettered tile for a brightness, on the coat or the dark ramp. */
export function tileFor(dark: boolean, light: number, noise: number): number {
  'worklet';
  const l = light < 0 ? 0 : light > 0.999 ? 0.999 : light;
  const steps = dark ? DARK_RAMP.length : COAT_RAMP.length;
  const row = (dark ? DARK_ROW : COAT_ROW) + Math.floor(l * steps);
  // The letter follows the brightness too, loosely.
  const g = Math.floor(l * (PER_ROW - 3) + noise * 4.2);
  return row * PER_ROW + (g % PER_ROW);
}

export function tintTile(noise: number): number {
  'worklet';
  const row = TINT_ROW + Math.floor(noise * TINTS.length);
  return row * PER_ROW + (Math.floor(noise * 97) % PER_ROW);
}
