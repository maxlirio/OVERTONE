// OVERTONE desktop shell. Serves the app from a private local web server (ES
// modules and the audio worklet need http), and gives the page real files on
// disk through a small bridge: sounds and songs live in ~/Documents/OVERTONE.
//
// Test hooks (environment variables), so the app can be driven with no window:
//   OVERTONE_DATA=dir     use this folder instead of ~/Documents/OVERTONE
//   OVERTONE_HIDDEN=1     render off screen, muted
//   OVERTONE_RUN=file.js  run this script in the page once it has loaded
//   OVERTONE_SHOT=out.png save a picture of the window, then quit
//   OVERTONE_SIZE=WxH     window size
//   OVERTONE_SAVE=path    answer every save dialog with this path

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, session, systemPreferences } = require('electron');
const zlib = require('zlib');
const crypto = require('crypto');
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const HIDDEN = !!process.env.OVERTONE_HIDDEN;
// Off-screen test runs get Chromium's pretend microphone (a beeping tone), never the real one.
if (HIDDEN) app.commandLine.appendSwitch('use-fake-device-for-media-stream');
// packaged: the copy inside the bundle. In development: the live project folder.
const BUNDLED = app.isPackaged ? path.join(__dirname, 'app') : path.join(__dirname, '..');
// What is actually served: the bundled copy, or a newer one fetched by the updater.
let ROOT = BUNDLED;
// This program around the page (this file and the bridge). The page can be
// updated without it; when a new page needs a newer shell, the site says so.
const SHELL = 1;
// Where updates and the sound pack come from (the project's GitHub Pages site).
const SITE = (process.env.OVERTONE_SITE || require('./package.json').updates || '').replace(/\/+$/, '');
const UPDATES = !!SITE && !process.env.OVERTONE_NO_UPDATE && (app.isPackaged || !!process.env.OVERTONE_UPDATE) && (!process.env.OVERTONE_HIDDEN || !!process.env.OVERTONE_UPDATE);
const KINDS = { sounds: '.sound.json', songs: '.song.json', settings: '.json', samples: '.sample.json' };

app.setName('OVERTONE');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (HIDDEN) app.disableHardwareAcceleration();

let dataDir = null;
let win = null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let rel = decodeURIComponent(req.url.split('?')[0]);
      if (rel === '/') rel = '/index.html';
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(ROOT + path.sep)) {
        res.writeHead(403).end();
        return;
      }
      fs.readFile(file, (err, buf) => {
        if (err) {
          res.writeHead(404).end('not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(buf);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

// ---- files ---------------------------------------------------------------------

function safeName(name) {
  const s = String(name).replace(/[\/\\:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s && s !== '.' && s !== '..' ? s : 'Untitled';
}

function fileFor(kind, name) {
  if (!KINDS[kind]) throw new Error('unknown kind ' + kind);
  return path.join(dataDir, kind, safeName(name) + KINDS[kind]);
}

async function ensureDirs() {
  for (const k of Object.keys(KINDS)) await fsp.mkdir(path.join(dataDir, k), { recursive: true });
}

// ---- updates -------------------------------------------------------------------
// The page (index.html, js, css) is published on the site with a list of its
// files. A newer one is fetched into this computer's app-data folder, checked
// file by file against the list, and used from the next start. The program
// itself is only replaced by a new installer.

let build = 0; // the build of the page being served
let updateState = { state: 'idle' };
const contentDir = () => path.join(app.getPath('userData'), 'content');
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

function pickContent() {
  const bundled = (readJson(path.join(BUNDLED, 'build.json')) || {}).build || 0;
  build = bundled;
  if (!UPDATES) return;
  const cur = readJson(path.join(contentDir(), 'current.json'));
  if (cur && cur.build > bundled && fs.existsSync(path.join(contentDir(), String(cur.build), 'index.html'))) {
    ROOT = path.join(contentDir(), String(cur.build));
    build = cur.build;
  }
  // older fetched copies are no longer needed
  try {
    for (const d of fs.readdirSync(contentDir())) if (/^\d+(\.tmp)?$/.test(d) && parseInt(d, 10) !== build) fs.rmSync(path.join(contentDir(), d), { recursive: true, force: true });
  } catch {}
}

async function getBytes(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

// Returns { state: 'current' | 'ready' | 'shell' | 'failed', ... }
async function checkUpdate() {
  if (!SITE) return (updateState = { state: 'failed', why: 'no update address is set' });
  if (updateState.state === 'checking') return updateState;
  updateState = { state: 'checking' };
  try {
    const man = JSON.parse((await getBytes(`${SITE}/app/manifest.json?t=${Date.now()}`)).toString('utf8'));
    if (!man || !(man.build > 0) || !Array.isArray(man.files)) throw new Error('the list of files could not be read');
    if (man.minShell > SHELL) return (updateState = { state: 'shell', version: man.version, page: SITE + '/' });
    const cur = readJson(path.join(contentDir(), 'current.json'));
    if (cur && cur.build >= man.build && cur.build > build) return (updateState = { state: 'ready', version: man.version, build: cur.build });
    if (man.build <= build) return (updateState = { state: 'current', version: man.version });
    const tmp = path.join(contentDir(), man.build + '.tmp'), dest = path.join(contentDir(), String(man.build));
    await fsp.rm(tmp, { recursive: true, force: true });
    for (const f of man.files) {
      const rel = String(f.path);
      if (!/^[\w .\-\/]+$/.test(rel) || rel.includes('..') || rel.startsWith('/')) throw new Error('bad file name in the list: ' + rel);
      const buf = await getBytes(`${SITE}/app/${rel.split('/').map(encodeURIComponent).join('/')}?b=${man.build}`);
      if (crypto.createHash('sha256').update(buf).digest('hex') !== f.sha256) throw new Error('a downloaded file did not match the list: ' + rel);
      const file = path.join(tmp, ...rel.split('/'));
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, buf);
    }
    await fsp.writeFile(path.join(tmp, 'build.json'), JSON.stringify({ build: man.build, version: man.version }));
    await fsp.rm(dest, { recursive: true, force: true });
    await fsp.rename(tmp, dest);
    await fsp.writeFile(path.join(contentDir(), 'current.json'), JSON.stringify({ build: man.build, version: man.version }));
    return (updateState = { state: 'ready', version: man.version, build: man.build });
  } catch (e) {
    return (updateState = { state: 'failed', why: String((e && e.message) || e) });
  }
}

async function restartIntoUpdate() {
  send('save');
  await new Promise((r) => setTimeout(r, 900));
  app.relaunch();
  app.quit();
}

// asked: the person chose "Check for Updates", so say what was found either way
async function updateFlow(asked) {
  const r = await checkUpdate();
  if (!win || win.isDestroyed()) return;
  if (r.state === 'ready') {
    const c = await dialog.showMessageBox(win, { type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1, message: 'A new version of OVERTONE is ready', detail: 'It has been downloaded. Restart to use it now, or it will be used the next time you open OVERTONE. Your songs and sounds are not touched.' });
    if (c.response === 0) restartIntoUpdate();
  } else if (r.state === 'shell') {
    const c = await dialog.showMessageBox(win, { type: 'info', buttons: ['Open the download page', 'Later'], defaultId: 0, cancelId: 1, message: 'A new version of OVERTONE needs a new installer', detail: 'This update changes the program itself, so it cannot be fetched from inside the app. Download the new installer and install it over this one. Your songs and sounds are kept.' });
    if (c.response === 0) shell.openExternal(r.page);
  } else if (asked) {
    dialog.showMessageBox(win, r.state === 'current' ? { type: 'info', message: 'OVERTONE is up to date', detail: `Version ${app.getVersion()}, build ${build}.` } : { type: 'warning', message: 'Could not check for updates', detail: r.why || 'Try again later.' });
  }
}

// ---- the orchestra sounds ------------------------------------------------------
// Half a gigabyte of recordings, so they are not inside the installer: the app
// fetches them once, as one compressed archive, and unpacks it into the data folder.

let packBusy = false;
const packApi = {
  async packInfo() {
    if (!SITE) return null;
    try {
      return JSON.parse((await getBytes(`${SITE}/pack.json?t=${Date.now()}`)).toString('utf8'));
    } catch {
      return null;
    }
  },
  async packGet() {
    if (packBusy) return { ok: false, why: 'already downloading' };
    packBusy = true;
    const say = (o) => win && !win.isDestroyed() && win.webContents.send('overtone:progress', o);
    try {
      const info = await packApi.packInfo();
      if (!info || !info.url) throw new Error('the sound pack could not be found');
      const r = await fetch(info.url);
      if (!r.ok || !r.body) throw new Error(`the download answered ${r.status}`);
      const total = +r.headers.get('content-length') || info.bytes || 0;
      let got = 0, files = 0, last = 0;
      const hash = crypto.createHash('sha256');
      const gunzip = zlib.createGunzip();
      // a tar archive: a 512-byte header, then the file padded to 512 bytes, again and again
      let buf = Buffer.alloc(0), cur = null;
      const writes = [];
      const onData = (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        for (;;) {
          if (cur) {
            const take = Math.min(cur.left, buf.length);
            if (take) {
              if (cur.out) cur.out.write(buf.subarray(0, take));
              cur.left -= take;
              buf = buf.subarray(take);
            }
            if (cur.left > 0) return;
            if (buf.length < cur.pad) return;
            buf = buf.subarray(cur.pad);
            if (cur.out) {
              const { out, tmp, file } = cur;
              writes.push(new Promise((res, rej) => out.end(() => fsp.rename(tmp, file).then(res, rej))));
              files++;
            }
            cur = null;
          }
          if (buf.length < 512) return;
          const hd = buf.subarray(0, 512);
          buf = buf.subarray(512);
          const str = (a, b) => hd.subarray(a, b).toString('utf8').replace(/\0.*$/s, '');
          const name = (str(345, 500) ? str(345, 500) + '/' : '') + str(0, 100);
          if (!name) continue; // the empty blocks at the end
          const size = parseInt(str(124, 136).trim() || '0', 8) || 0, type = str(156, 157) || '0';
          cur = { left: size, pad: (512 - (size % 512)) % 512, out: null };
          const m = type === '0' && name.match(/^(sounds|samples|songs)\/([^\/]+)$/);
          if (m && m[2].endsWith(KINDS[m[1]]) && !m[2].startsWith('.')) {
            const file = path.join(dataDir, m[1], m[2]);
            // a song that is already there is the person's own: leave it
            if (!(m[1] === 'songs' && fs.existsSync(file))) {
              cur.tmp = file + '.part';
              cur.file = file;
              cur.out = fs.createWriteStream(cur.tmp);
            }
          }
        }
      };
      gunzip.on('data', onData);
      const done = new Promise((res, rej) => {
        gunzip.on('end', res);
        gunzip.on('error', rej);
      });
      const reader = r.body.getReader();
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        got += value.length;
        hash.update(value);
        if (!gunzip.write(Buffer.from(value))) await new Promise((res) => gunzip.once('drain', res));
        if (Date.now() - last > 200) {
          last = Date.now();
          say({ got, total, files });
        }
      }
      gunzip.end();
      await done;
      await Promise.all(writes);
      if (info.sha256 && hash.digest('hex') !== info.sha256) throw new Error('the download was damaged on the way; try again');
      say({ got, total: got, files, done: true });
      return { ok: true, files };
    } catch (e) {
      return { ok: false, why: String((e && e.message) || e) };
    } finally {
      packBusy = false;
    }
  },
};

const api = {
  ...packApi,
  async info() {
    return { dir: dataDir, version: app.getVersion(), build, platform: process.platform };
  },
  async checkUpdates() {
    updateFlow(true);
    return true;
  },
  async list(kind) {
    const dir = path.join(dataDir, kind);
    const ext = KINDS[kind];
    const out = [];
    for (const f of await fsp.readdir(dir)) {
      if (!f.endsWith(ext) || f.startsWith('.')) continue;
      const st = await fsp.stat(path.join(dir, f));
      out.push({ name: f.slice(0, -ext.length), mtime: st.mtimeMs });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
  async read(kind, name) {
    try {
      return await fsp.readFile(fileFor(kind, name), 'utf8');
    } catch {
      return null;
    }
  },
  // Write to a temporary file and swap it in, keeping the previous version as
  // .bak, so a crash mid-save can never leave a half-written song.
  async write(kind, name, text) {
    const file = fileFor(kind, name);
    const tmp = file + '.tmp';
    await fsp.writeFile(tmp, text, 'utf8');
    try {
      await fsp.copyFile(file, file + '.bak');
    } catch {}
    await fsp.rename(tmp, file);
    return safeName(name);
  },
  // Asks macOS for the microphone (shows the system question the first time).
  async mic() {
    if (HIDDEN || process.platform !== 'darwin') return true;
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
    return systemPreferences.askForMediaAccess('microphone');
  },
  async micSettings() {
    if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
    else if (process.platform === 'win32') await shell.openExternal('ms-settings:privacy-microphone');
    return true;
  },
  async remove(kind, name) {
    const file = fileFor(kind, name);
    try {
      await shell.trashItem(file); // recoverable from the Trash
    } catch {
      await fsp.rm(file, { force: true });
    }
    await fsp.rm(file + '.bak', { force: true });
    return true;
  },
  async rename(kind, from, to) {
    const a = fileFor(kind, from), b = fileFor(kind, to);
    if (a === b) return safeName(to);
    if (fs.existsSync(b)) return null;
    await fsp.rename(a, b);
    try {
      await fsp.rename(a + '.bak', b + '.bak');
    } catch {}
    return safeName(to);
  },
  async exists(kind, name) {
    return fs.existsSync(fileFor(kind, name));
  },
  async export(defaultName, bytes) {
    let file = process.env.OVERTONE_SAVE;
    if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, safeName(defaultName));
    if (!file) {
      const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), safeName(defaultName.replace(/\.[^.]+$/, '')) + path.extname(defaultName)) });
      if (r.canceled || !r.filePath) return null;
      file = r.filePath;
    }
    await fsp.writeFile(file, Buffer.from(bytes));
    if (!HIDDEN) shell.showItemInFolder(file);
    return file;
  },
  async reveal(kind, name) {
    const file = name ? fileFor(kind, name) : null;
    if (file && fs.existsSync(file)) shell.showItemInFolder(file);
    else shell.openPath(kind ? path.join(dataDir, kind) : dataDir);
    return true;
  },
};

// ---- window --------------------------------------------------------------------

function send(action) {
  if (win && !win.isDestroyed()) win.webContents.send('overtone:action', action);
}

function buildMenu() {
  const act = (label, action, accelerator) => ({ label, accelerator, click: () => send(action) });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      {
        label: 'File',
        submenu: [
          act('New Song', 'song.new'),
          act('Open Song…', 'song.open'),
          act('Duplicate Song', 'song.duplicate'),
          { type: 'separator' },
          act('Record a New Sound…', 'sound.record'),
          act('New Sound from an Audio File…', 'sound.import'),
          act('Delete Sound…', 'sound.delete'),
          { type: 'separator' },
          act('Export Audio (WAV)…', 'export.wav'),
          act('Export MIDI…', 'export.midi'),
          { type: 'separator' },
          act('Get the Orchestra Sounds…', 'pack.get'),
          { type: 'separator' },
          { label: process.platform === 'darwin' ? 'Show Files in Finder' : 'Show Files', click: () => api.reveal() },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          act('Undo', 'undo', 'CmdOrCtrl+Z'),
          act('Redo', 'redo', 'CmdOrCtrl+Y'),
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          act('Select All', 'selectAll', 'CmdOrCtrl+A'),
        ],
      },
      {
        label: 'View',
        submenu: [act('Song', 'view.song'), act('Sounds', 'view.sound'), act('Manual', 'view.manual'), { type: 'separator' }, { role: 'togglefullscreen', accelerator: 'CmdOrCtrl+Shift+F' }, { role: 'toggleDevTools' }],
      },
      { role: 'windowMenu' },
      { label: 'Help', submenu: [act('Sound Design Manual', 'help.manual'), act('Keyboard Shortcuts', 'help.keys'), { type: 'separator' }, { label: 'Check for Updates…', click: () => updateFlow(true) }, { label: 'OVERTONE Website', enabled: !!SITE, click: () => shell.openExternal(SITE + '/') }] },
    ])
  );
}

async function hooks() {
  const wc = win.webContents;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await wc.executeJavaScript('window.__ready');
    if (process.env.OVERTONE_RUN) {
      const out = await wc.executeJavaScript(`(async () => { ${fs.readFileSync(process.env.OVERTONE_RUN, 'utf8')} })()`);
      if (out !== undefined) console.log('RESULT ' + JSON.stringify(out));
    }
    if (process.env.OVERTONE_UPDATE) console.log('UPDATE ' + JSON.stringify(await checkUpdate()) + ' serving build ' + build);
    if (process.env.OVERTONE_PACK) console.log('PACK ' + JSON.stringify(await packApi.packGet()));
    if (process.env.OVERTONE_SHOT) {
      await wait(400);
      const img = await wc.capturePage();
      fs.writeFileSync(process.env.OVERTONE_SHOT, img.toPNG());
    }
  } catch (e) {
    console.log('HOOK ERROR ' + ((e && e.stack) || e));
    process.exitCode = 1;
  }
  if (process.env.OVERTONE_SHOT || process.env.OVERTONE_RUN) app.quit();
}

app.whenReady().then(async () => {
  dataDir = process.env.OVERTONE_DATA || path.join(app.getPath('documents'), 'OVERTONE');
  pickContent();
  await ensureDirs();
  for (const [name, fn] of Object.entries(api)) ipcMain.handle('overtone:' + name, (_e, ...args) => fn(...args));

  // MIDI keyboards
  const ok = (p) => p === 'midi' || p === 'midiSysex' || p === 'media' || p === 'clipboard-sanitized-write';
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ok(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ok(perm));

  const port = await serve();
  const [w, h] = (process.env.OVERTONE_SIZE || '1440x900').split('x').map(Number);
  win = new BrowserWindow({
    width: w,
    height: h,
    minWidth: 980,
    minHeight: 620,
    show: !HIDDEN,
    backgroundColor: '#16181d',
    title: 'OVERTONE',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, offscreen: HIDDEN, backgroundThrottling: false },
  });
  if (HIDDEN) win.webContents.setAudioMuted(true);
  win.webContents.on('console-message', (_e, level, msg, line, src) => {
    if (HIDDEN || level >= 2) console.log(`[page${level >= 2 ? ' ERROR' : ''}] ${msg}${level >= 2 ? ` (${path.basename(src || '')}:${line})` : ''}`);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  buildMenu();
  await win.loadURL(`http://127.0.0.1:${port}/index.html`);
  if (process.env.OVERTONE_RUN || process.env.OVERTONE_SHOT) hooks();
  // look for a newer version a little after starting, without holding anything up
  if (UPDATES && !process.env.OVERTONE_RUN) setTimeout(() => updateFlow(false), 4000);
});

app.on('window-all-closed', () => app.quit());
