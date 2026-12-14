// Songs keep their own copy of every sound they use. After the orchestra is
// rebuilt, this replaces the copies of Orch sounds inside songs with the new
// build, keeping each track's own volume, pan and notes.
//
//   node tools/orchestra/refresh-songs.mjs <pack folder> <songs folder>

import { readdirSync, readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const [PACK, SONGS] = process.argv.slice(2);
const fresh = new Map();
for (const f of readdirSync(join(PACK, 'sounds'))) if (f.endsWith('.sound.json')) fresh.set(f.replace('.sound.json', ''), JSON.parse(readFileSync(join(PACK, 'sounds', f), 'utf8')));
for (const f of readdirSync(SONGS)) {
  if (!f.endsWith('.song.json') || f === 'Orchestra demo.song.json') continue;
  const file = join(SONGS, f);
  let song;
  try {
    song = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    continue;
  }
  let n = 0;
  for (const t of song.tracks || []) {
    const p = fresh.get(t.soundName);
    if (!p || !t.sound || !t.sound.sample) continue;
    t.sound = { ...p, name: t.sound.name };
    n++;
  }
  if (!n) continue;
  if (!existsSync(file + '.before-orchestra')) copyFileSync(file, file + '.before-orchestra');
  writeFileSync(file, JSON.stringify(song));
  console.log(`${f}: ${n} track${n > 1 ? 's' : ''} brought up to date`);
}
