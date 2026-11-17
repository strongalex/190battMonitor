// Puts a "Gompei Power" shortcut on the Windows desktop and in the Start
// menu. It opens the app straight from this folder, with no terminal.
// Run it with: npm run shortcut
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const appDir = path.resolve(__dirname, '..');
const exe = path.join(appDir, 'node_modules', 'electron', 'dist', 'electron.exe');
const icon = path.join(appDir, 'assets', 'icon.ico');

if (process.platform !== 'win32') {
  console.log('Shortcuts are only made on Windows. Start the app with: npm run app');
  process.exit(0);
}
if (!fs.existsSync(exe)) {
  console.error('Electron is missing. Run "npm install" in the desktop folder first.');
  process.exit(1);
}

// Paths go in through environment variables so spaces and quotes in folder
// names cannot break the script. GetFolderPath finds the real desktop even
// when OneDrive has moved it.
const script = `
$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject WScript.Shell
$made = @()
foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  # the shortcut from before the app was renamed, if there is one
  $old = Join-Path $folder 'Pit Batteries.lnk'
  if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old }
  $link = $shell.CreateShortcut((Join-Path $folder 'Gompei Power.lnk'))
  $link.TargetPath = $env:PIT_EXE
  $link.Arguments = '"' + $env:PIT_APP + '"'
  $link.WorkingDirectory = $env:PIT_APP
  $link.IconLocation = $env:PIT_ICON + ',0'
  $link.Description = 'Gompei Power, the Team 190 pit battery monitor'
  $link.Save()
  $made += $link.FullName
}
$made
`;

try {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    env: { ...process.env, PIT_EXE: exe, PIT_APP: appDir, PIT_ICON: icon },
    encoding: 'utf8',
  });
  console.log('\nMade these shortcuts:');
  out.trim().split(/\r?\n/).forEach((line) => console.log('  ' + line));
  console.log('\nDouble-click "Gompei Power" on the desktop to open the app.');
  console.log('After pulling new code, run "npm install" and then "npm run build" once so the shortcut opens the new version.\n');
} catch (err) {
  console.error('Could not make the shortcut.\n' + (err.stderr || err.message));
  process.exit(1);
}
