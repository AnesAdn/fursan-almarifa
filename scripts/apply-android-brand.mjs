import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const res = resolve('android/app/src/main/res');
const iconPaths = [
  '<path android:fillColor="#D9B66D" android:pathData="M54,7 L95,29 L95,62 C95,80 77,95 54,104 C31,95 13,80 13,62 L13,29 Z"/>',
  '<path android:fillColor="#0C2A20" android:pathData="M54,17 L84,33 L84,61 C84,74 70,87 54,94 C38,87 24,74 24,61 L24,33 Z"/>',
  '<path android:fillColor="#F1D99B" android:pathData="M54,25 L58,33 L67,34 L61,40 L63,48 L54,44 L45,48 L47,40 L41,34 L50,33 Z"/>',
  '<path android:fillColor="#F1D99B" android:pathData="M31,50 C38,46 46,48 53,53 L53,74 C46,69 38,67 31,71 Z"/>',
  '<path android:fillColor="#D9B66D" android:pathData="M55,53 C62,48 70,46 77,50 L77,71 C70,67 62,69 55,74 Z"/>',
  '<path android:strokeColor="#D9B66D" android:strokeWidth="2" android:strokeLineCap="round" android:pathData="M54,52 L54,77"/>',
  '<path android:strokeColor="#D9B66D" android:strokeWidth="1.6" android:strokeLineCap="round" android:pathData="M36,56 L47,59 M36,62 L47,65 M61,59 L72,56 M61,65 L72,62"/>'
].join('\n');

function vector(background = false) {
  const bg = background ? '<path android:fillColor="#061A14" android:pathData="M0,0h108v108h-108z"/>' : '';
  return '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n' +
    bg + '\n' + iconPaths + '\n</vector>\n';
}

const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '<background android:drawable="@color/fursan_icon_bg"/>\n' +
  '<foreground android:drawable="@drawable/ic_launcher_foreground"/>\n' +
  '</adaptive-icon>\n';

const files = new Map([
  ['values/fursan_icon_colors.xml', '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="fursan_icon_bg">#061A14</color></resources>\n'],
  ['drawable/ic_launcher_foreground.xml', vector(false)],
  ['mipmap-anydpi/ic_launcher.xml', vector(true)],
  ['mipmap-anydpi/ic_launcher_round.xml', vector(true)],
  ['mipmap-anydpi-v26/ic_launcher.xml', adaptive],
  ['mipmap-anydpi-v26/ic_launcher_round.xml', adaptive]
]);

for (const [relativePath, content] of files) {
  const target = resolve(res, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
console.log('Applied Fursan Al-Marifa green-and-gold Android launcher icons.');
