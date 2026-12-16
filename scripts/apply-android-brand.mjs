import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const res = resolve('android/app/src/main/res');
const knightPaths = [
  '<path android:fillColor="#D8B66D" android:pathData="M54,5 L96,23 L93,61 C91,81 74,97 54,105 C34,97 17,81 15,61 L12,23 Z"/>',
  '<path android:fillColor="#09271D" android:pathData="M54,14 L87,29 L85,60 C83,75 70,89 54,97 C38,89 25,75 23,60 L21,29 Z"/>',
  '<path android:fillColor="#E6C779" android:pathData="M49,33 C57,18 70,13 82,18 C77,31 68,37 57,41 L55,49 Z"/>',
  '<path android:fillColor="#F0DFAF" android:pathData="M34,61 C33,44 42,35 55,35 L70,40 C82,45 87,57 83,72 L76,84 L68,91 L45,91 L38,80 Z"/>',
  '<path android:fillColor="#173529" android:pathData="M38,63 L81,63 L75,77 L44,77 Z"/>',
  '<path android:fillColor="#D8B66D" android:pathData="M43,83 L76,83 L68,98 L54,104 L40,98 Z"/>',
  '<path android:strokeColor="#F4D995" android:strokeWidth="2.4" android:strokeLineCap="round" android:pathData="M45,67 L73,67"/>',
  '<path android:fillColor="#FFF0C1" android:pathData="M54,27 L58,31 L54,35 L50,31 Z"/>'
].join('\n');

function vector(includeBackground = false) {
  const background = includeBackground ? '<path android:fillColor="#061A13" android:pathData="M0,0h108v108h-108z"/>' : '';
  return '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n' +
    background + '\n' + knightPaths + '\n</vector>\n';
}
const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '<background android:drawable="@color/fursan_icon_bg"/>\n' +
  '<foreground android:drawable="@drawable/ic_launcher_foreground"/>\n</adaptive-icon>\n';
const files = new Map([
  ['values/fursan_icon_colors.xml', '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="fursan_icon_bg">#061A13</color></resources>\n'],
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
console.log('Applied Fursan Al-Marifa knight-shield launcher icons (adaptive and legacy).');
