#!/bin/bash
# Drives the real app off screen (no window, muted) against a throw-away data
# folder: every shortcut, MIDI input, recording, playback, export, then quits,
# relaunches and checks that everything came back from disk.
set -u
cd "$(dirname "$0")/../desktop"
DATA=$(mktemp -d /tmp/overtone-test.XXXXXX)
OUT="$DATA/out"; mkdir -p "$OUT"
run() { # phase
  printf 'window.__phase = %s;\n' "$1" > "$DATA/run.js"
  cat ../tools/app-test.js >> "$DATA/run.js"
  OVERTONE_HIDDEN=1 OVERTONE_DATA="$DATA" OVERTONE_SAVE="$OUT" OVERTONE_RUN="$DATA/run.js" ./node_modules/.bin/electron . 2>&1 &
  local pid=$!
  ( sleep 120; kill $pid 2>/dev/null ) & local w=$!
  wait $pid 2>/dev/null; kill $w 2>/dev/null
}
LOG1=$(run 1); LOG2=$(run 2)
printf '%s\n%s\n' "$LOG1" "$LOG2" | grep -E "HOOK ERROR|\[page ERROR\]" | grep -v "Security Warning"
printf '%s\n%s\n' "$LOG1" "$LOG2" | grep '^RESULT ' | sed 's/^RESULT //' > "$DATA/results.jsonl"
node - "$DATA" <<'JS'
const fs = require('fs'), path = require('path');
const dir = process.argv[2];
const lines = fs.readFileSync(path.join(dir, 'results.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
let pass = 0, fail = 0;
if (lines.length !== 2) { console.log(` FAIL  expected two runs of the app, got ${lines.length}`); fail++; }
for (const run of lines) {
  for (const r of run.results) { r.ok ? pass++ : fail++; console.log(`${r.ok ? '  ok  ' : ' FAIL '} ${r.name}${r.detail ? '  — ' + r.detail : ''}`); }
  for (const e of run.errors) { fail++; console.log(' FAIL  page error: ' + e); }
}
// files the app wrote
const ok = (name, cond, detail = '') => { cond ? pass++ : fail++; console.log(`${cond ? '  ok  ' : ' FAIL '} ${name}${cond ? '' : '  — ' + detail}`); };
const out = path.join(dir, 'out');
const wav = fs.readdirSync(out).find((f) => f.endsWith('.wav')), mid = fs.readdirSync(out).find((f) => f.endsWith('.mid'));
if (wav) {
  const b = fs.readFileSync(path.join(out, wav));
  let peak = 0; for (let i = 44; i + 1 < b.length; i += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(i)));
  ok('exported WAV is real audio', b.toString('latin1', 0, 4) === 'RIFF' && b.length > 100000 && peak > 1000 && peak < 32767, `${b.length} bytes, peak ${peak}`);
} else ok('exported WAV exists', false);
ok('exported MIDI file is a MIDI file', mid && fs.readFileSync(path.join(out, mid)).toString('latin1', 0, 4) === 'MThd');
const song = path.join(dir, 'songs', 'Test song.song.json');
ok('the song is a file on disk', fs.existsSync(song) && JSON.parse(fs.readFileSync(song, 'utf8')).tracks.length === 2);
ok('a backup of the previous save sits beside it', fs.readdirSync(path.join(dir, 'songs')).some((f) => f.endsWith('.bak')));
ok('sounds are files on disk', fs.readdirSync(path.join(dir, 'sounds')).filter((f) => f.endsWith('.sound.json')).length >= 12);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
JS
STATUS=$?
rm -rf "$DATA"
exit $STATUS
