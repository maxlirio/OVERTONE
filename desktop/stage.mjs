// Gathers the page (index.html, css, js, fonts) for packaging or publishing,
// and stamps it with a build number so the app can tell which copy is newer.
//
//   node desktop/stage.mjs                 the copy that goes inside the app (desktop/app)
//   node desktop/stage.mjs --site <dir>    the website: download page, the page for
//                                          the updater under app/, and the list of its files

import { cpSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const pkg = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
// the time of the build, to the minute, as one number: later builds are larger
const d = new Date();
const two = (n) => String(n).padStart(2, '0');
const build = +(process.env.OVERTONE_BUILD || `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}`);
// the oldest program (desktop/main.js SHELL) this page still works with
const minShell = pkg.minShell || 1;

function stage(dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const item of ['index.html', 'css', 'js', 'fonts']) cpSync(join(root, item), join(dest, item), { recursive: true });
  writeFileSync(join(dest, 'build.json'), JSON.stringify({ build, version: pkg.version }));
}
function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (!f.startsWith('.')) out.push(p);
  }
  return out;
}

const i = process.argv.indexOf('--site');
if (i < 0) {
  stage(join(here, 'app'));
  console.log(`staged build ${build} (version ${pkg.version}) in desktop/app`);
} else {
  const site = process.argv[i + 1];
  rmSync(site, { recursive: true, force: true });
  cpSync(join(root, 'site'), site, { recursive: true });
  const app = join(site, 'app');
  stage(app);
  const files = walk(app)
    .filter((p) => !p.endsWith('build.json'))
    .map((p) => ({ path: relative(app, p).split(sep).join('/'), sha256: createHash('sha256').update(readFileSync(p)).digest('hex'), size: statSync(p).size }));
  writeFileSync(join(app, 'manifest.json'), JSON.stringify({ build, version: pkg.version, minShell, files }));
  writeFileSync(join(site, 'version.json'), JSON.stringify({ build, version: pkg.version }));
  if (!existsSync(join(site, '.nojekyll'))) writeFileSync(join(site, '.nojekyll'), '');
  console.log(`site built in ${site}: build ${build}, version ${pkg.version}, ${files.length} files`);
}
