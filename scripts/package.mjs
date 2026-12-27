// Makes a double-click app for this computer's system in release/. It carries its own copy of Node.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')), { platform, arch } = process;
if (!existsSync('dist/server.mjs')) throw new Error('Run npm run build first.');
const system = { darwin: 'macos', win32: 'windows', linux: 'linux' }[platform], name = `Techfluencers-${version}-${system}-${arch}`, out = `release/${name}`;
rmSync(out, { recursive: true, force: true });
const put = (root) => { mkdirSync(root, { recursive: true }); cpSync('dist', `${root}/app`, { recursive: true }); cpSync('scripts/launcher.mjs', `${root}/app/launcher.mjs`); const bin = `${root}/node${platform === 'win32' ? '.exe' : ''}`; cpSync(process.execPath, bin, { dereference: true }); chmodSync(bin, 0o755); };

if (platform === 'darwin') {
  const app = `${out}/Techfluencers.app/Contents`;
  put(`${app}/Resources`);
  mkdirSync(`${app}/MacOS`, { recursive: true });
  writeFileSync(`${app}/Info.plist`, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Techfluencers</string>
<key>CFBundleIdentifier</key><string>dev.techfluencers.app</string>
<key>CFBundleExecutable</key><string>Techfluencers</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>LSUIElement</key><true/>
</dict></plist>
`);
  writeFileSync(`${app}/MacOS/Techfluencers`, `#!/bin/sh
R="$(cd "$(dirname "$0")/../Resources" && pwd)"
"$R/node" "$R/app/launcher.mjs" || osascript -e 'display alert "Techfluencers could not start" message "Details are in ~/.techfluencers/app.log"'
`, { mode: 0o755 });
  // A local signature only. Removing the warning on other Macs needs an Apple Developer certificate.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', `${out}/Techfluencers.app`], { stdio: 'inherit' });
  execFileSync('ditto', ['-c', '-k', '--keepParent', `${out}/Techfluencers.app`, `${out}.zip`]);
} else if (platform === 'win32') {
  put(out);
  writeFileSync(`${out}/Techfluencers.cmd`, '@echo off\r\n"%~dp0node.exe" "%~dp0app\\launcher.mjs"\r\nif errorlevel 1 pause\r\n');
  execFileSync('tar', ['-a', '-cf', `${name}.zip`, name], { cwd: 'release' });
} else {
  put(out);
  writeFileSync(`${out}/techfluencers`, '#!/bin/sh\nR="$(cd "$(dirname "$0")" && pwd)"\nexec "$R/node" "$R/app/launcher.mjs"\n', { mode: 0o755 });
  execFileSync('tar', ['-czf', `${name}.tar.gz`, name], { cwd: 'release' });
}
console.log(`Made ${out}`);
