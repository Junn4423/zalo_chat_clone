import {createHash} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repositoryRoot = path.resolve(desktopRoot, '..');
const mobileSource = path.join(repositoryRoot, 'MobileChat', 'src');
const desktopMirror = path.join(desktopRoot, 'src', 'mobile');
const adapterPath = path.join(desktopRoot, 'scripts', 'mobile-adapters.json');
const adapters = JSON.parse((await readFile(adapterPath, 'utf8')).replace(/^\uFEFF/, ''));

async function listFiles(root, prefix = '') {
  const files = [];
  for (const entry of await readdir(path.join(root, prefix), {withFileTypes: true})) {
    const relative = path.posix.join(prefix.split(path.sep).join('/'), entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(root, relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

async function hash(filePath) {
  return createHash('sha256').update(await readFile(filePath)).digest('hex');
}

const mobileFiles = (await listFiles(mobileSource)).sort();
const desktopFiles = new Set(await listFiles(desktopMirror));
const errors = [];
let exact = 0;
let adapted = 0;

for (const relative of mobileFiles) {
  const mobilePath = path.join(mobileSource, ...relative.split('/'));
  const desktopPath = path.join(desktopMirror, ...relative.split('/'));
  if (!desktopFiles.has(relative)) {
    errors.push(`Missing Desktop mirror: ${relative}`);
    continue;
  }

  const adapter = adapters[relative];
  const [mobileHash, desktopHash] = await Promise.all([hash(mobilePath), hash(desktopPath)]);
  if (adapter) {
    adapted += 1;
    if (mobileHash !== adapter.mobileSha256) errors.push(`Mobile source changed; re-review adapter: ${relative}`);
    if (desktopHash !== adapter.desktopSha256) errors.push(`Desktop adapter changed; re-review manifest: ${relative}`);
  } else if (mobileHash !== desktopHash) {
    errors.push(`Unreviewed source drift: ${relative}`);
  } else {
    exact += 1;
  }
}

for (const relative of Object.keys(adapters)) {
  if (!mobileFiles.includes(relative)) errors.push(`Adapter no longer exists in MobileChat: ${relative}`);
}

if (errors.length) {
  console.error(errors.map(error => `- ${error}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log(`MobileChat parity verified: ${mobileFiles.length} files, ${exact} exact mirrors, ${adapted} reviewed Desktop adapters.`);
}
