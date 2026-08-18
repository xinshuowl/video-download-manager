import fs from 'node:fs';
import path from 'node:path';
import { AppError } from './errors';
import { normalizeQuality } from './quality';

const DOWNLOAD_FORMATS = new Set(['mp4', 'webm', 'mkv', 'mov', 'flv', 'm4a', 'mp3']);
const AUDIO_FORMATS = new Set(['m4a', 'mp3']);

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function assertKnownKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedKeys = new Set(allowed);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    throw new AppError('BAD_REQUEST', 400);
  }
}

export function normalizeResolution(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return normalizeQuality(value);
}

export function requireResolution(value: unknown): string {
  const normalized = normalizeResolution(value);
  if (!normalized) throw new AppError('BAD_REQUEST', 400);
  return normalized;
}

export function normalizeDownloadFormat(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return DOWNLOAD_FORMATS.has(normalized) ? normalized : null;
}

export function requireDownloadFormat(value: unknown): string {
  const normalized = normalizeDownloadFormat(value);
  if (!normalized) throw new AppError('BAD_REQUEST', 400);
  return normalized;
}

export function requireCompatibleSelection(resolution: string, format: string): void {
  const audioResolution = resolution === 'audio only';
  const audioFormat = AUDIO_FORMATS.has(format);
  if (audioResolution !== audioFormat) throw new AppError('BAD_REQUEST', 400);
}

function canonicalizeAvailablePath(input: string): string {
  let current = path.resolve(input);
  const missingSegments: string[] = [];

  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missingSegments.unshift(path.basename(current));
    current = parent;
  }

  const existingBase = fs.existsSync(current) ? fs.realpathSync.native(current) : current;
  return path.resolve(existingBase, ...missingSegments);
}

function isWithin(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

/**
 * Windows may expose the same directory through an 8.3 short name and its
 * long name (for example, RUNNER~1 versus runneradmin).  A lexical comparison
 * cannot relate those spellings, but the filesystem canonical path can.  Keep
 * the fallback limited to the same volume so an arbitrary UNC path is never
 * resolved merely because a local root was configured.
 */
function sameWindowsVolume(candidate: string, root: string): boolean {
  if (process.platform !== 'win32') return false;
  const candidateRoot = path.parse(path.resolve(candidate)).root.toLowerCase();
  const configuredRoot = path.parse(path.resolve(root)).root.toLowerCase();
  return candidateRoot !== '' && candidateRoot === configuredRoot;
}

function findLexicalOrCanonicalRoots(candidate: string, roots: readonly string[]): string[] {
  const lexicalRoots = roots.filter((root) => isWithin(candidate, path.resolve(root)));
  if (lexicalRoots.length > 0 || process.platform !== 'win32') return lexicalRoots;

  // A short/long spelling mismatch is the only case where we need to touch the
  // filesystem before the initial lexical check.  Restrict it to the same
  // drive/volume and retain the canonical symlink boundary check below.
  const sameVolumeRoots = roots.filter((root) => sameWindowsVolume(candidate, root));
  if (sameVolumeRoots.length === 0) return [];

  let canonicalCandidate: string;
  try {
    canonicalCandidate = canonicalizeAvailablePath(candidate);
  } catch {
    return [];
  }
  return sameVolumeRoots.filter((root) => {
    try {
      return isWithin(canonicalCandidate, canonicalizeAvailablePath(root));
    } catch {
      return false;
    }
  });
}

export function resolvePathWithinRoots(input: string, roots: readonly string[], baseDir: string): string {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 1024 || trimmed.includes('\0')) {
    throw new AppError('BAD_REQUEST', 400);
  }

  let candidate: string;
  try {
    candidate = path.resolve(path.isAbsolute(trimmed) ? trimmed : path.join(baseDir, trimmed));
  } catch {
    throw new AppError('BAD_REQUEST', 400);
  }

  // Reject lexically-outside paths before touching the filesystem (notably UNC paths on Windows).
  // The helper also handles an equivalent Windows 8.3 short/long path pair.
  const lexicalRoots = findLexicalOrCanonicalRoots(candidate, roots);
  if (lexicalRoots.length === 0) throw new AppError('PATH_NOT_ALLOWED', 400);

  try {
    const canonicalCandidate = canonicalizeAvailablePath(candidate);
    const allowed = lexicalRoots.some((root) => {
      const canonicalRoot = canonicalizeAvailablePath(root);
      return isWithin(canonicalCandidate, canonicalRoot);
    });
    if (!allowed) throw new AppError('PATH_NOT_ALLOWED', 400);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('PATH_NOT_ALLOWED', 400);
  }
  return candidate;
}

export function requireTaskFile(
  filePath: string,
  saveDir: string,
  roots: readonly string[],
  baseDir: string,
): string {
  const safeSaveDir = resolvePathWithinRoots(saveDir, roots, baseDir);
  const safeFilePath = resolvePathWithinRoots(filePath, roots, baseDir);
  const canonicalDir = canonicalizeAvailablePath(safeSaveDir);
  const canonicalFile = canonicalizeAvailablePath(safeFilePath);
  if (!isWithin(canonicalFile, canonicalDir)) throw new AppError('PATH_NOT_ALLOWED', 400);

  try {
    const stat = fs.lstatSync(safeFilePath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new AppError('BAD_REQUEST', 400);
    return fs.realpathSync.native(safeFilePath);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('BAD_REQUEST', 404);
  }
}
