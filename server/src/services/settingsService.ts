import { getSetting, setSetting } from '../lib/db';
import { config } from '../config';
import type { Settings } from '../types';
import {
  assertKnownKeys,
  isPlainRecord,
  normalizeDownloadFormat,
  normalizeResolution,
  requireDownloadFormat,
  requireCompatibleSelection,
  requireResolution,
  resolvePathWithinRoots,
} from '../lib/validation';
import { AppError } from '../lib/errors';

const KEY = 'app.settings';

const defaultQuality = normalizeResolution(config.defaultQuality) ?? 'best';
const configuredDefaultFormat = normalizeDownloadFormat(config.defaultFormat) ?? 'mp4';
const defaultFormat =
  defaultQuality === 'audio only'
    ? (configuredDefaultFormat === 'm4a' || configuredDefaultFormat === 'mp3' ? configuredDefaultFormat : 'm4a')
    : (configuredDefaultFormat === 'm4a' || configuredDefaultFormat === 'mp3' ? 'mp4' : configuredDefaultFormat);

export const DEFAULT_SETTINGS: Settings = {
  wechatCompatible: false,
  downloadQuality: defaultQuality,
  downloadFormat: defaultFormat,
  maxConcurrent: clampInt(config.maxConcurrent, 1, 10, 3),
  saveDir: config.downloadDir,
  maxSpeedBytesPerSec:
    Number.isSafeInteger(config.maxSpeedBytesPerSec) && config.maxSpeedBytesPerSec >= 0
      ? Math.round(config.maxSpeedBytesPerSec)
      : 0,
  requestTimeoutSec: clampInt(config.requestTimeoutSec, 5, 600, 30),
  autoRetry: clampInt(config.autoRetry, 0, 10, 2),
  theme: 'system',
};

let cache: Settings | null = null;

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

const SETTING_KEYS = [
  'wechatCompatible',
  'downloadQuality',
  'downloadFormat',
  'maxConcurrent',
  'saveDir',
  'maxSpeedBytesPerSec',
  'requestTimeoutSec',
  'autoRetry',
  'theme',
] as const;

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function safeStoredSettings(value: unknown): Settings {
  const next = { ...DEFAULT_SETTINGS };
  if (!isPlainRecord(value)) return next;

  if (typeof value.wechatCompatible === 'boolean') next.wechatCompatible = value.wechatCompatible;
  const quality = normalizeResolution(value.downloadQuality);
  if (quality) next.downloadQuality = quality;
  const format = normalizeDownloadFormat(value.downloadFormat);
  if (format) next.downloadFormat = format;
  if (typeof value.maxConcurrent === 'number' && Number.isInteger(value.maxConcurrent)) {
    next.maxConcurrent = clampInt(value.maxConcurrent, 1, 10, next.maxConcurrent);
  }
  if (typeof value.maxSpeedBytesPerSec === 'number' && Number.isSafeInteger(value.maxSpeedBytesPerSec)) {
    next.maxSpeedBytesPerSec = Math.max(0, value.maxSpeedBytesPerSec);
  }
  if (typeof value.requestTimeoutSec === 'number' && Number.isInteger(value.requestTimeoutSec)) {
    next.requestTimeoutSec = clampInt(value.requestTimeoutSec, 5, 600, next.requestTimeoutSec);
  }
  if (typeof value.autoRetry === 'number' && Number.isInteger(value.autoRetry)) {
    next.autoRetry = clampInt(value.autoRetry, 0, 10, next.autoRetry);
  }
  if (value.theme === 'light' || value.theme === 'dark' || value.theme === 'system') {
    next.theme = value.theme;
  }
  if (typeof value.saveDir === 'string') {
    try {
      next.saveDir = resolvePathWithinRoots(value.saveDir, config.allowedDownloadRoots, config.downloadDir);
    } catch {
      next.saveDir = config.downloadDir;
    }
  }
  try {
    requireCompatibleSelection(next.downloadQuality, next.downloadFormat);
  } catch {
    next.downloadFormat = next.downloadQuality === 'audio only' ? 'm4a' : 'mp4';
  }
  return next;
}

export function getSettings(): Settings {
  if (cache) return { ...cache };
  const raw = getSetting(KEY);
  let stored: unknown = null;
  if (raw) {
    try {
      stored = JSON.parse(raw) as unknown;
    } catch {
      /* ignore corrupted settings */
    }
  }
  cache = safeStoredSettings(stored);
  return { ...cache };
}

export function updateSettings(patch: unknown): Settings {
  if (!isPlainRecord(patch)) throw new AppError('BAD_REQUEST', 400);
  assertKnownKeys(patch, SETTING_KEYS);
  const current = getSettings();
  const next: Settings = { ...current };

  if (hasOwn(patch, 'wechatCompatible')) {
    if (typeof patch.wechatCompatible !== 'boolean') throw new AppError('BAD_REQUEST', 400);
    next.wechatCompatible = patch.wechatCompatible;
  }
  if (hasOwn(patch, 'downloadQuality')) next.downloadQuality = requireResolution(patch.downloadQuality);
  if (hasOwn(patch, 'downloadFormat')) next.downloadFormat = requireDownloadFormat(patch.downloadFormat);
  if (hasOwn(patch, 'maxConcurrent')) {
    if (typeof patch.maxConcurrent !== 'number' || !Number.isInteger(patch.maxConcurrent) || patch.maxConcurrent < 1 || patch.maxConcurrent > 10) {
      throw new AppError('BAD_REQUEST', 400);
    }
    next.maxConcurrent = patch.maxConcurrent;
  }
  if (hasOwn(patch, 'maxSpeedBytesPerSec')) {
    if (typeof patch.maxSpeedBytesPerSec !== 'number' || !Number.isSafeInteger(patch.maxSpeedBytesPerSec) || patch.maxSpeedBytesPerSec < 0) {
      throw new AppError('BAD_REQUEST', 400);
    }
    next.maxSpeedBytesPerSec = patch.maxSpeedBytesPerSec;
  }
  if (hasOwn(patch, 'requestTimeoutSec')) {
    if (typeof patch.requestTimeoutSec !== 'number' || !Number.isInteger(patch.requestTimeoutSec) || patch.requestTimeoutSec < 5 || patch.requestTimeoutSec > 600) {
      throw new AppError('BAD_REQUEST', 400);
    }
    next.requestTimeoutSec = patch.requestTimeoutSec;
  }
  if (hasOwn(patch, 'autoRetry')) {
    if (typeof patch.autoRetry !== 'number' || !Number.isInteger(patch.autoRetry) || patch.autoRetry < 0 || patch.autoRetry > 10) {
      throw new AppError('BAD_REQUEST', 400);
    }
    next.autoRetry = patch.autoRetry;
  }
  if (hasOwn(patch, 'saveDir')) {
    if (typeof patch.saveDir !== 'string') throw new AppError('BAD_REQUEST', 400);
    next.saveDir = resolvePathWithinRoots(patch.saveDir, config.allowedDownloadRoots, config.downloadDir);
  }
  if (hasOwn(patch, 'theme')) {
    if (patch.theme !== 'light' && patch.theme !== 'dark' && patch.theme !== 'system') {
      throw new AppError('BAD_REQUEST', 400);
    }
    next.theme = patch.theme;
  }

  requireCompatibleSelection(next.downloadQuality, next.downloadFormat);

  setSetting(KEY, JSON.stringify(next));
  cache = next;
  return { ...next };
}

export function resetSettings(): Settings {
  const next = { ...DEFAULT_SETTINGS };
  setSetting(KEY, JSON.stringify(next));
  cache = next;
  return { ...cache };
}
