import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const read = path => readFileSync(resolve(process.cwd(), path), 'utf8');
const html = read('www/index.html');
const js = read('www/app.js');
const css = read('www/styles.css');
const manifest = JSON.parse(read('www/manifest.webmanifest'));
const capacitor = JSON.parse(read('capacitor.config.json'));
const rules = JSON.parse(read('firebase-rules.json'));
const workflow = read('.github/workflows/build-android.yml');

assert.match(html, /<html lang="ar" dir="rtl">/);
assert.match(html, /id="screen-home"/);
assert.match(html, /id="screen-quiz"/);
assert.match(html, /id="screen-rooms"/);
assert.match(html, /id="screen-profile"/);
assert.match(css, /prefers-reduced-motion/);
assert.match(css, /speed-card/);
assert.doesNotMatch(css, /@import\s+url\(['"]https:\/\/fonts\.googleapis\.com/);
assert.equal(manifest.lang, 'ar');
assert.equal(manifest.display, 'standalone');
assert.equal(capacitor.appId, 'com.fursan.almarifa');
assert.match(workflow, /assembleDebug/);
assert.match(js, /SPEED_QUESTION_TIME = 10/);
assert.match(js, /fursan-almarifa-progress-v1/);
assert.match(js, /LEGACY_STORE_KEY = 'fursan-almarifa-progress-v2'/);
assert.equal(JSON.parse(read('package.json')).version, '1.0.0');
assert.match(html, /data-action="speed"/);
assert.match(workflow, /upload-artifact@v4/);

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
assert.equal(new Set(ids).size, ids.length, 'HTML IDs must be unique');
const staticallyQueried = [...js.matchAll(/\$\(['"]#([A-Za-z0-9_-]+)['"]\)/g)].map(match => match[1]);
const dynamicIds = new Set(['modal-name', 'fb-api-key', 'fb-project-id', 'fb-app-id', 'fb-db-url']);
for (const id of staticallyQueried) {
  assert.ok(ids.includes(id) || dynamicIds.has(id), `app.js references missing element #${id}`);
}
assert.ok(rules.rules.rooms.$room['.read'].includes('auth != null'), 'Room reads must require authentication');
assert.ok(rules.rules.rooms.$room['.write'].includes('auth != null'), 'Room writes must require authentication');
assert.ok(rules.rules.rooms.$room.answers.$uid.$questionIndex['.write'].includes('!data.exists()'), 'Answers should be write-once per player and question');
console.log('OK: Arabic app shell, unique DOM IDs, manifest, Capacitor config, Android workflow and authenticated room rules.');
