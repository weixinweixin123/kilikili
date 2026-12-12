import { stat } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import loginStartup from '../electron/login-startup.cjs';

if (process.platform !== 'win32') {
  console.log('Desktop shortcut updates are available on Windows.');
  process.exit(0);
}

const root = fileURLToPath(new URL('../', import.meta.url));
if (!process.argv[2]) throw new Error('Specify the packaged kilikili.exe path.');
const executable = path.resolve(root, process.argv[2]);
if (path.basename(executable).toLowerCase() !== 'kilikili.exe' || !(await stat(executable)).isFile()) {
  throw new Error('The packaged kilikili.exe was not found.');
}

const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$shortcutPath = Join-Path $desktop $env:KILIKILI_SHORTCUT_NAME
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$previousTarget = $shortcut.TargetPath
$shortcut.TargetPath = $env:KILIKILI_SHORTCUT_TARGET
$shortcut.WorkingDirectory = Split-Path -LiteralPath $env:KILIKILI_SHORTCUT_TARGET
$shortcut.Arguments = ''
$shortcut.IconLocation = $env:KILIKILI_SHORTCUT_TARGET + ',0'
$shortcut.Description = 'kilikili'
$shortcut.WindowStyle = 1
if ($previousTarget -and $previousTarget -ne $shortcut.TargetPath) {
    $runKey = Get-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue
    $itemName = $env:KILIKILI_LOGIN_ITEM_NAME
    $runEntry = if ($runKey) { $runKey.GetValue($itemName) }
    if ($runEntry -eq ('"' + $previousTarget + '"') -or $runEntry -eq $previousTarget) {
        # Keep the existing StartupApproved value so a Windows-disabled item stays disabled.
        Set-ItemProperty -LiteralPath $runKey.PSPath -Name $itemName -Value ('"' + $shortcut.TargetPath + '"')
    }
}
$shortcut.Save()
$saved = $shell.CreateShortcut($shortcutPath)
if ($saved.TargetPath -ne $env:KILIKILI_SHORTCUT_TARGET) { throw 'Desktop shortcut target verification failed.' }
Write-Output $shortcutPath
`;
const result = spawnSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
], {
  encoding: 'utf8', windowsHide: true,
  env: { ...process.env, KILIKILI_SHORTCUT_TARGET: executable, KILIKILI_SHORTCUT_NAME: 'kilikili（最新版）.lnk',
    KILIKILI_LOGIN_ITEM_NAME: loginStartup.LOGIN_ITEM_NAME },
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(result.stderr.trim() || 'Desktop shortcut update failed.');
console.log(`Updated desktop shortcut: ${result.stdout.trim()}`);
