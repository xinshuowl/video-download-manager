import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const windowsOnly = { skip: process.platform !== 'win32' };

function runLauncher(script) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vdm launcher 中文 & test!-'));
  try {
    const launcher = path.join(root, '启动.bat');
    fs.copyFileSync(new URL('../../启动.bat', import.meta.url), launcher);
    if (script !== null) fs.writeFileSync(path.join(root, 'start.ps1'), script, 'utf8');
    const result = spawnSync(process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', [
      '/d', '/s', '/c', `""${launcher}" -SkipBuild -CheckOnly"`,
    ], {
      cwd: os.tmpdir(), encoding: 'utf8', timeout: 20000,
      windowsHide: true, windowsVerbatimArguments: true,
    });
    assert.ifError(result.error);
    const outputFile = path.join(root, 'arguments.json');
    const args = fs.existsSync(outputFile) ? JSON.parse(fs.readFileSync(outputFile, 'utf8')) : null;
    // Windows runners may give Node an 8.3 TEMP path that PowerShell expands.
    // Resolve both names while the fixture still exists, before finally removes it.
    return {
      ...result,
      root: fs.realpathSync.native(root),
      arguments: args && { ...args, Directory: fs.realpathSync.native(args.Directory) },
    };
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('vdm launcher '));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('double-click launcher resolves its directory and forwards startup switches', windowsOnly, () => {
  const result = runLauncher(`param([switch]$SkipBuild, [switch]$CheckOnly)
$payload = @{ SkipBuild = [bool]$SkipBuild; CheckOnly = [bool]$CheckOnly; Directory = (Get-Location).Path }
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'arguments.json'), ($payload | ConvertTo-Json))
exit 0
`);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.arguments.SkipBuild, true);
  assert.equal(result.arguments.CheckOnly, true);
  assert.equal(result.arguments.Directory, result.root);
});

test('launcher preserves startup failure exit codes without hanging scripted calls', windowsOnly, () => {
  const result = runLauncher('param([switch]$SkipBuild, [switch]$CheckOnly)\nexit 7\n');
  assert.equal(result.status, 7, result.stdout + result.stderr);
  assert.match(result.stdout, /Startup failed\. Exit code: 7/u);
});

test('launcher reports a missing startup script and exits unsuccessfully', windowsOnly, () => {
  const result = runLauncher(null);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /Missing start\.ps1/u);
});
