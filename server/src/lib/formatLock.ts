import type { FormatOption } from '../types';
import { AppError } from './errors';
import { selectVideoFormat } from './quality';

const SOURCE_FORMAT_ID_PATTERN = /^[A-Za-z0-9._-]{1,256}$/u;

export function requireSourceFormatId(value: unknown): string {
  if (typeof value !== 'string' || !SOURCE_FORMAT_ID_PATTERN.test(value)) {
    throw new AppError('BAD_REQUEST', 400);
  }
  return value;
}

/**
 * Re-evaluate the server-owned metadata and reject a stale or tampered preview
 * lock instead of silently selecting another rendition at the same quality.
 */
export function resolveLockedVideoFormat(
  formats: readonly FormatOption[],
  resolution: string,
  format: string,
  requestedFormatId: string | null,
  wechatCompatible = false,
): FormatOption | undefined {
  if (requestedFormatId === null) {
    return selectVideoFormat(formats, resolution, format, wechatCompatible);
  }

  const locked = formats.find((candidate) => candidate.formatId === requestedFormatId);
  if (!locked || selectVideoFormat([locked], resolution, format) !== locked) {
    throw new AppError('FORMAT_UNAVAILABLE', 400);
  }
  return locked;
}
