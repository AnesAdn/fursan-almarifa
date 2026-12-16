import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] || 'android';
const mirrors = [
  "maven { url 'https://maven.aliyun.com/repository/public/' }",
  "maven { url 'https://maven.aliyun.com/repository/google/' }",
  "maven { url 'https://maven.aliyun.com/repository/gradle-plugin/' }"
];

if (!existsSync(root)) throw new Error('Android Gradle project not found: ' + root);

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

let patchedFiles = 0;
let patchedBlocks = 0;
for (const file of gradleFiles(root)) {
  const original = readFileSync(file, 'utf8');
  if (original.includes('maven.aliyun.com/repository/public/')) continue;
  const updated = original.replace(/^(\\s*)repositories\\s*\\{/gm, (opening, indent) => {
    patchedBlocks += 1;
    return opening + '\\n' + mirrors.map(line => indent + '    ' + line).join('\\n');
  });
  if (updated !== original) {
    writeFileSync(file, updated, 'utf8');
    patchedFiles += 1;
  }
}
if (!patchedFiles || !patchedBlocks) {
  throw new Error('No Gradle repository blocks found. Refusing to build without the Maven mirror configuration.');
}
console.log('Configured Aliyun public, Google and Gradle Plugin mirrors in ' + patchedFiles + ' Gradle files (' + patchedBlocks + ' repository blocks).');
