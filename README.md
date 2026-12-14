# OVERTONE

Build sounds out of sine waves and real recordings, then write songs with them on a staff, a piano roll or a drum grid. A desktop app for Mac, Windows and Linux.

**Download:** https://maxlirio.github.io/OVERTONE/

## How it is put together

- `index.html`, `css/`, `js/`: the whole app, as plain ES modules with no build step. `js/dsp/` is the synthesis and runs the same in the browser, the audio thread and Node.
- `desktop/`: the Electron program around it. It serves the page from a private local server and gives it real files in `Documents/OVERTONE`.
- `tools/`: tests (`npm test`, and `tools/app-test.sh` which drives the real app off screen) and the scripts that build the orchestra sounds.
- `site/`: the download page.

## Releasing

There are two kinds of release.

**An update** (almost every change). Push to `main`. The *Publish update* workflow runs the tests and publishes the page to GitHub Pages; every installed copy fetches it the next time it starts and offers to restart into it. Nobody downloads anything by hand.

**New installers** (only when `desktop/main.js`, `desktop/preload.cjs` or the Electron version changes). Raise `version` in `desktop/package.json`, then push a tag:

    git tag v0.3.0 && git push origin v0.3.0

The *Build installers* workflow builds the Mac .dmg, Windows .exe (installer and portable) and Linux AppImage and .deb, and attaches them to a release. If the new page cannot run on the old program, also raise `SHELL` in `desktop/main.js` and `minShell` in `desktop/package.json`: older copies are then told to get the new installer instead of fetching a page they cannot run.

**The orchestra sounds** are half a gigabyte of recordings, so they are not in git or in the installers. They are one archive attached to the `sounds-1` release, described by `site/pack.json`, and the app fetches them on request.

## Running from source

    cd desktop && npm install && npm start

## Credits

Orchestra recordings: VSCO 2 Community Edition by Versilian Studios (public domain, CC0). Music font: Bravura (SIL Open Font License, see `fonts/Bravura-OFL.txt`).
