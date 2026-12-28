import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Picture, Skia, createPicture, useTypeface } from '@shopify/react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';

import { STRIDE, STRIDE_FONTS, amountAt, dollars } from '../theme/stride';

const SIZE = 58;
const TRACKING = -0.045 * SIZE;
export const READOUT_HEIGHT = 62;

/**
 * The amount, drawn on the UI thread.
 *
 * It changes on almost every frame of a drag. As React text that would be a
 * render per frame; here it is a string and a few glyphs.
 */
export function MoneyReadout({
  width,
  position,
  yearly,
}: {
  width: number;
  position: SharedValue<number>;
  /** 0 shows a month, 1 shows twelve; in between it counts. */
  yearly: SharedValue<number>;
}) {
  const typeface = useTypeface(STRIDE_FONTS.InterTight_300Light);

  const type = useMemo(() => {
    if (!typeface) return null;
    const font = Skia.Font(typeface, SIZE);
    font.setSubpixel(true);
    const widths: Record<string, number> = {};
    for (const ch of '$0123456789,') {
      widths[ch] = font.getGlyphWidths(font.getGlyphIDs(ch))[0];
    }
    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    paint.setColor(Skia.Color(STRIDE.ink));
    return { font, widths, paint };
  }, [typeface]);

  const picture = useDerivedValue(() =>
    createPicture((canvas) => {
      if (!type) return;
      const text = dollars(amountAt(position.value) * (1 + 11 * yearly.value));
      let total = -TRACKING;
      for (let i = 0; i < text.length; i++) total += type.widths[text[i]] + TRACKING;
      let x = (width - total) / 2;
      for (let i = 0; i < text.length; i++) {
        canvas.drawText(text[i], x, SIZE * 0.9, type.paint, type.font);
        x += type.widths[text[i]] + TRACKING;
      }
    }),
  );

  // Spoken by the slider's own value, so it would only be repeated here.
  return (
    <View
      style={{ width, height: READOUT_HEIGHT }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Canvas style={styles.canvas}>
        <Picture picture={picture} />
      </Canvas>
    </View>
  );
}

const styles = StyleSheet.create({
  canvas: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
});
