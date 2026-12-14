import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const packageInfo = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
const gradlePath = resolve('android/app/build.gradle');
const versionCode = Number(packageInfo.androidVersionCode);
const versionName = String(packageInfo.version || '');

if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
  throw new Error('package.json must contain a positive androidVersionCode.');
}
if (!/^\\d+\\.\\d+\\.\\d+$/.test(versionName)) {
  throw new Error('package.json version must use MAJOR.MINOR.PATCH.');
}

let gradle = readFileSync(gradlePath, 'utf8');
const codePattern = /(\\bversionCode\\s+)\\d+/;
const namePattern = /(\\bversionName\\s+)(["'])[^"']*\\2/;
if (!codePattern.test(gradle) || !namePattern.test(gradle)) {
  throw new Error('Could not locate versionCode and versionName in android/app/build.gradle.');
}
gradle = gradle.replace(codePattern, (_match, prefix) => prefix + versionCode);
gradle = gradle.replace(namePattern, (_match, prefix) => prefix + '"' + versionName + '"');
writeFileSync(gradlePath, gradle);
console.log('Android version configured: ' + versionName + ' (' + versionCode + ')');
