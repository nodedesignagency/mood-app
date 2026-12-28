import { registerRootComponent } from 'expo';
import { LoadSkiaWeb } from '@shopify/react-native-skia/lib/module/web';

// On web Skia is a WebAssembly module, and it has to be in place before any
// file that touches `Skia` is evaluated. Hence the late import of the app.
LoadSkiaWeb({ locateFile: (file) => file }).then(async () => {
  const { default: App } = await import('./App');
  registerRootComponent(App);
});
