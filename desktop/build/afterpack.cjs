// The Mac app is not signed with a paid Apple certificate, but Apple-silicon
// Macs refuse to start a program with no signature at all. This gives the
// finished app a local ("ad hoc") signature before it goes into the disk image.
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin' || /-temp$/.test(ctx.appOutDir)) return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
