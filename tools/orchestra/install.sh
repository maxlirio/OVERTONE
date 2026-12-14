#!/bin/bash
# Puts the built orchestra into ~/Documents/OVERTONE: the Orch sounds, their
# recordings and the demo song. Orch sounds and their recordings that are
# already there are replaced by the new build (they are made by this project,
# not by hand); nothing else in the folder is touched. Songs that use an Orch
# sound carry their own copy of it, so those copies are brought up to date too
# (the song as it was is kept beside it as .before-orchestra).
set -euo pipefail
cd "$(dirname "$0")/../.."
DATA="${1:-$HOME/Documents/OVERTONE}"
mkdir -p "$DATA/sounds" "$DATA/samples" "$DATA/songs"
find "$DATA/samples" -name 'orch-*.sample.json' -delete
cp packs/orchestra/samples/*.sample.json "$DATA/samples/"
cp packs/orchestra/sounds/*.sound.json "$DATA/sounds/"
cp "packs/orchestra/Orchestra demo.song.json" "$DATA/songs/"
node tools/orchestra/refresh-songs.mjs packs/orchestra "$DATA/songs"
echo "Orchestra installed in $DATA: $(ls "$DATA/sounds" | grep -c '^Orch ') sounds, $(ls "$DATA/samples" | grep -c '^orch-') recordings"
