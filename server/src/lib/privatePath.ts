import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WINDOWS_SYSTEM_SID = 'S-1-5-18';
const WINDOWS_BROAD_SIDS = [
  'S-1-1-0',
  'S-1-5-4',
  'S-1-5-11',
  'S-1-5-32-544',
  'S-1-5-32-545',
  'S-1-5-32-546',
] as const;
const SID_PATTERN = /"(S-\d+(?:-\d+)+)"\s*$/mu;

let windowsUserSid: string | null = null;
const securedWindowsPaths = new Set<string>();

function windowsPathKey(targetPath: string): string {
  return path.resolve(targetPath).toLowerCase();
}

function runWindowsSecurityCommand(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
  });
  if (result.error || result.status !== 0 || result.signal) {
    throw new Error('Unable to secure private filesystem path');
  }
  return result.stdout;
}

function getWindowsUserSid(): string {
  if (windowsUserSid) return windowsUserSid;
  const output = runWindowsSecurityCommand('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
  const match = SID_PATTERN.exec(output);
  if (!match?.[1]) throw new Error('Unable to determine service account SID');
  windowsUserSid = match[1];
  return windowsUserSid;
}

function secureWindowsPath(targetPath: string, directory: boolean): void {
  const cacheKey = windowsPathKey(targetPath);
  if (securedWindowsPaths.has(cacheKey)) return;
  const permission = directory ? '(OI)(CI)F' : 'F';
  const userSid = getWindowsUserSid();
  runWindowsSecurityCommand('icacls.exe', [targetPath, '/inheritance:r']);
  runWindowsSecurityCommand('icacls.exe', [targetPath, '/grant:r', `*${userSid}:${permission}`]);
  runWindowsSecurityCommand('icacls.exe', [targetPath, '/grant:r', `*${WINDOWS_SYSTEM_SID}:${permission}`]);
  runWindowsSecurityCommand('icacls.exe', [targetPath, '/remove:g', ...WINDOWS_BROAD_SIDS.map((sid) => `*${sid}`)]);
  runWindowsSecurityCommand('icacls.exe', [targetPath, '/remove:d', ...WINDOWS_BROAD_SIDS.map((sid) => `*${sid}`)]);
  securedWindowsPaths.add(cacheKey);
}

export function forgetPrivatePathSecurity(targetPath: string): void {
  if (process.platform === 'win32') securedWindowsPaths.delete(windowsPathKey(targetPath));
}

export function securePrivateDirectory(directoryPath: string): void {
  if (process.platform === 'win32') {
    secureWindowsPath(directoryPath, true);
    return;
  }
  fs.chmodSync(directoryPath, 0o700);
}

export function securePrivateFile(filePath: string): void {
  if (process.platform === 'win32') {
    secureWindowsPath(filePath, false);
    return;
  }
  fs.chmodSync(filePath, 0o600);
}
