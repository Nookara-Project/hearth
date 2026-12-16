// Builds release/Hearth-Installer.exe: the custom installer window (Setup.cs + ui.xaml,
// compiled with the C# compiler that ships with Windows). By default it's a small web installer that
// downloads the newest setup from cdn.nookara.cc; `node installer/build.mjs full` appends the normal
// electron-builder setup after it instead (an offline installer). Run `npm run dist` first.
// `node installer/build.mjs stub` only builds the window without a payload, as build/uninstaller/
// Hearth Uninstall.exe: npm run dist ships it in resources\ and points Windows' uninstall entry at it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const rel = (...p) => path.join(root, ...p);
const { version } = JSON.parse(fs.readFileSync(rel('package.json'), 'utf8'));
const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const csc = path.join(fw, 'csc.exe');
const stubOnly = process.argv[2] === 'stub';
const full = process.argv[2] === 'full';
const setup = rel('release', `Hearth-Setup-${version}.exe`);
if (full && !fs.existsSync(setup)) throw new Error(`missing ${setup}: run npm run dist first`);

const obj = rel(stubOnly ? 'build' : 'release', stubOnly ? 'uninstaller-obj' : 'installer-obj');
fs.mkdirSync(obj, { recursive: true });
const v4 = version.split('.').concat(['0', '0', '0']).slice(0, 4).join('.');
fs.writeFileSync(path.join(obj, 'AssemblyInfo.cs'), `using System.Reflection;
[assembly: AssemblyTitle("Hearth Setup")]
[assembly: AssemblyProduct("Hearth")]
[assembly: AssemblyCompany("Ikelene")]
[assembly: AssemblyCopyright("Ikelene")]
[assembly: AssemblyVersion("${v4}")]
[assembly: AssemblyFileVersion("${v4}")]
[assembly: AssemblyInformationalVersion("${version}")]
`);
fs.writeFileSync(path.join(obj, 'app.manifest'), `<?xml version="1.0" encoding="utf-8"?>
<assembly manifestVersion="1.0" xmlns="urn:schemas-microsoft-com:asm.v1">
  <assemblyIdentity version="${v4}" name="Hearth.Setup"/>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v2"><security><requestedPrivileges xmlns="urn:schemas-microsoft-com:asm.v3">
    <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
  </requestedPrivileges></security></trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application>
    <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
  </application></compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings>
    <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
  </windowsSettings></application>
</assembly>
`);

const stub = path.join(obj, 'stub.exe');
const wpf = (n) => '/r:' + path.join(fw, 'WPF', n);
execFileSync(csc, [
  '/nologo', '/target:winexe', '/optimize+', '/platform:anycpu',
  '/out:' + stub,
  '/win32icon:' + path.join(here, 'icon.ico'),
  '/win32manifest:' + path.join(obj, 'app.manifest'),
  wpf('PresentationFramework.dll'), wpf('PresentationCore.dll'), wpf('WindowsBase.dll'),
  '/r:' + path.join(fw, 'System.Xaml.dll'), '/r:System.Windows.Forms.dll',
  '/resource:' + path.join(here, 'ui.xaml') + ',ui.xaml',
  '/resource:' + path.join(here, 'bg.png') + ',bg.png',
  '/resource:' + path.join(here, 'logo.png') + ',logo.png',
  path.join(here, 'Setup.cs'), path.join(obj, 'AssemblyInfo.cs'),
], { stdio: 'inherit' });

if (stubOnly) {
  fs.mkdirSync(rel('build', 'uninstaller'), { recursive: true });
  fs.copyFileSync(stub, rel('build', 'uninstaller', 'Hearth Uninstall.exe'));
  console.log('built build/uninstaller/Hearth Uninstall.exe');
  process.exit(0);
}

// how big the installed app is, so the progress bar knows where 100% is
const sizeOf = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? sizeOf(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
const unpacked = sizeOf(rel('release', 'win-unpacked'));

const out = rel('release', 'Hearth-Installer.exe');
const meta = Buffer.from(`${version}|${unpacked}`, 'utf8');
const tail = Buffer.alloc(20);
tail.writeInt32LE(meta.length, 0);
tail.writeBigInt64LE(BigInt(full ? fs.statSync(setup).size : 0), 4); // 0 = web installer: no setup inside
tail.write('IKEPAYLD', 12, 'ascii');
const fd = fs.openSync(out, 'w');
fs.writeSync(fd, fs.readFileSync(stub));
if (full) {
  const inFd = fs.openSync(setup, 'r');
  const buf = Buffer.alloc(8 << 20);
  for (let n; (n = fs.readSync(inFd, buf, 0, buf.length, null)) > 0;) fs.writeSync(fd, buf, 0, n);
  fs.closeSync(inFd);
}
fs.writeSync(fd, meta);
fs.writeSync(fd, tail);
fs.closeSync(fd);
console.log(`built ${path.relative(root, out)} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB, app ${(unpacked / 1048576).toFixed(0)} MB)`);
