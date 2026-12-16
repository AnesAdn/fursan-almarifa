import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const mirrors = [
  "maven { url 'https://maven.aliyun.com/repository/public/' }",
  "maven { url 'https://maven.aliyun.com/repository/google/' }",
  "maven { url 'https://maven.aliyun.com/repository/gradle-plugin/' }"
];

export function patchGradleRepositories(original) {
  if (original.includes('maven.aliyun.com/repository/public/')) return { content: original, blocks: 0 };
  let blocks = 0;
  const content = original.replace(/^(\s*)repositories\s*\{/gm, (opening, indent) => {
    blocks += 1;
    return opening + '\n' + mirrors.map(line => indent + '    ' + line).join('\n');
  });
  return { content, blocks };
}

function gradleFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (['.gradle', 'build', 'node_modules'].includes(entry.name)) continue;
      files.push(...gradleFiles(join(directory, entry.name)));
    } else if (entry.isFile() && entry.name.endsWith('.gradle')) {
      files.push(join(directory, entry.name));
    }
  }
  return files;
}

function configureMirrors() {
  const roots = process.argv.slice(2);
  if (!roots.length) roots.push('android', 'node_modules/@capacitor');
  const uniqueRoots = [...new Set(roots)];
  for (const directory of uniqueRoots) {
    if (!existsSync(directory)) throw new Error('Gradle source directory not found: ' + directory);
  }

  let patchedFiles = 0;
  let patchedBlocks = 0;
  let scannedFiles = 0;
  for (const root of uniqueRoots) {
    for (const file of gradleFiles(root)) {
      scannedFiles += 1;
      const original = readFileSync(file, 'utf8');
      const result = patchGradleRepositories(original);
      if (result.blocks > 0) {
        writeFileSync(file, result.content, 'utf8');
        patchedFiles += 1;
        patchedBlocks += result.blocks;
      }
    }
  }
  if (!scannedFiles || !patchedFiles || !patchedBlocks) {
    throw new Error('No Gradle repository blocks found across Android project and native Capacitor modules. Refusing to build without Maven mirror configuration.');
  }
  console.log('Configured Aliyun public, Google and Gradle Plugin mirrors in ' + patchedFiles + ' Gradle files (' + patchedBlocks + ' repository blocks), scanning ' + scannedFiles + ' files across: ' + uniqueRoots.join(', ') + '.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  configureMirrors();
}
