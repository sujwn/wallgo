// Cuts the fonts down to the characters the game shows. Run "npm run fonts" after
// adding text; a unit test fails if a character is missing. Sunghyun Sans has no
// Korean letters, so those come from Pretendard, which it is based on.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import subsetFont from 'subset-font';
import { LANGUAGE_NAMES, LANGUAGES } from '../client/src/i18n/index.ts';

const PRETENDARD = 'https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/static/woff2';
const root = join(import.meta.dirname, '..');
const cache = join(root, 'node_modules/.cache/pretendard');
const out = join(root, 'client/public/fonts');

async function pretendard(name) {
  const file = join(cache, `Pretendard-${name}.woff2`);
  try {
    return await readFile(file);
  } catch {
    const response = await fetch(`${PRETENDARD}/Pretendard-${name}.woff2`);
    if (!response.ok) throw new Error(`Pretendard ${name}: HTTP ${response.status}`);
    const data = Buffer.from(await response.arrayBuffer());
    await mkdir(cache, { recursive: true });
    await writeFile(file, data);
    return data;
  }
}
const sunghyun = (name) => readFile(join(root, `assets/fonts/SunghyunSans-${name}.otf`));

const latin = String.fromCodePoint(...Array.from({ length: 0x7e - 0x20 + 1 }, (_, i) => 0x20 + i));
const messages = Object.values(LANGUAGES).flatMap((m) => Object.values(m)).join('') + Object.values(LANGUAGE_NAMES).join('');
const characters = [...new Set(latin + '‘’“”–…×' + messages)].sort();
const isKorean = (character) => /\p{Script=Hangul}/u.test(character);

await mkdir(out, { recursive: true });
await Promise.all(
  [['Medium', 500], ['Bold', 700]].flatMap(([name, weight]) => [
    ['sunghyun', sunghyun, characters.filter((c) => !isKorean(c))],
    ['pretendard-korean', pretendard, characters.filter(isKorean)],
  ].map(async ([file, load, part]) => {
    const subset = await subsetFont(await load(name), part.join(''), { targetFormat: 'woff2' });
    await writeFile(join(out, `${file}-${weight}.woff2`), subset);
    console.log(`${file} ${weight}: ${part.length} characters, ${(subset.length / 1024).toFixed(1)} KB`);
  })),
);
await writeFile(join(root, 'client/src/i18n/font-characters.txt'), characters.join(''));
