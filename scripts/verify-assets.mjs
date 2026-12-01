import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

const manifestPath = new URL('../src/lib/stimuli.json', import.meta.url);
const assetDirectory = new URL('../public/stimuli/', import.meta.url);
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const original = process.argv[2] ? await readOriginal(process.argv[2]) : null;

assert.equal(manifest.tasks.length, 11, 'The manifest must contain all 11 tasks.');
assert.deepEqual((await readdir(assetDirectory)).sort(),
  manifest.tasks.map(({ id }) => `${id}.jpg`));

if (original) {
  assert.equal(manifest.version, original.version);
  assert.equal(original.tasks.length, manifest.tasks.length);
  assert.equal(original.labels.length, manifest.tasks.length);
  assert.equal(Object.keys(original.images).length, manifest.tasks.length);
}

for (const [index, task] of manifest.tasks.entries()) {
  assert.equal(task.id, String(index + 1).padStart(2, '0'));
  const bytes = await readFile(new URL(`${task.id}.jpg`, assetDirectory));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), task.sha256,
    `The bytes for question ${task.id} do not match the manifest.`);
  assert.deepEqual(jpegDimensions(bytes), [task.width, task.height]);

  if (original) {
    const [title, imageId, , prompt] = original.tasks[index];
    const imageUrl = original.images[imageId];
    assert.ok(imageUrl.startsWith('data:image/jpeg;base64,'));
    assert.equal(task.title, title);
    assert.equal(task.label, original.labels[index]);
    assert.equal(task.prompt, prompt);
    assert.ok(bytes.equals(Buffer.from(imageUrl.split(',')[1], 'base64')),
      `Question ${task.id} differs from the original HTML.`);
  }
}

console.log(original
  ? '11 JPEG dosyası, başlık, alan etiketi ve yönerge özgün HTML ile eşleşiyor.'
  : '11 JPEG dosyasının SHA-256 özetleri ve boyutları doğrulandı.');

async function readOriginal(path) {
  const html = await readFile(path, 'utf8');
  function readLiteral(expression) {
    const match = html.match(expression);
    assert.ok(match, `Missing original HTML data matching ${expression}.`);
    return JSON.parse(match[1]);
  }
  return {
    version: readLiteral(/^const stimulusSet=(.+);/m),
    images: readLiteral(/^const taskImages=({[^\r\n]+});/m),
    labels: readLiteral(/^const taskLabels=(\[[^\r\n]+\]);/m),
    tasks: readLiteral(/^const tasks=(\[[\s\S]+?\r?\n\]);/m),
  };
}

function jpegDimensions(bytes) {
  assert.equal(bytes.readUInt16BE(0), 0xffd8, 'Missing JPEG start marker.');
  const frameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3]);
  for (let offset = 2; offset + 9 < bytes.length;) {
    assert.equal(bytes[offset], 0xff, 'Invalid JPEG segment.');
    if (frameMarkers.has(bytes[offset + 1])) {
      return [bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)];
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  assert.fail('Missing JPEG frame dimensions.');
}
