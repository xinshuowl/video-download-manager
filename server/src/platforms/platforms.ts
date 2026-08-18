import { Platform } from '../types';
import { AppError } from '../lib/errors';

/**
 * 平台识别与 URL 校验。
 * 只做域名匹配与格式校验，不涉及任何绕过限制的逻辑。
 */

interface PlatformRule {
  platform: Platform;
  hostPatterns: RegExp[];
  pathPattern?: RegExp;
  urlPattern?: (url: URL) => boolean;
}

const DOUYIN_VIDEO_ID_PATTERN = /^\d{10,24}$/u;
const DOUYIN_VIDEO_PATH_PATTERN = /^\/video\/(\d{10,24})\/?$/u;
const DOUYIN_LEGACY_VIDEO_PATH_PATTERN = /^\/share\/video\/(\d{10,24})\/?$/u;
const DOUYIN_SHORT_PATH_PATTERN = /^\/[A-Za-z0-9_-]{4,32}\/?$/u;

function matchesDouyinUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const modalIds = url.searchParams.getAll('modal_id');
  if (modalIds.length > 1) return false;
  const modalId = modalIds[0];

  if (host === 'douyin.com' || host === 'www.douyin.com') {
    const pathId = DOUYIN_VIDEO_PATH_PATTERN.exec(url.pathname)?.[1];
    if (pathId) return modalId === undefined || modalId === pathId;
    return modalId !== undefined && DOUYIN_VIDEO_ID_PATTERN.test(modalId);
  }
  if (host === 'v.douyin.com') {
    return modalId === undefined && DOUYIN_SHORT_PATH_PATTERN.test(url.pathname);
  }
  if (host === 'iesdouyin.com' || host === 'www.iesdouyin.com') {
    return modalId === undefined && DOUYIN_LEGACY_VIDEO_PATH_PATTERN.test(url.pathname);
  }
  return false;
}

const RULES: PlatformRule[] = [
  {
    platform: 'youtube',
    hostPatterns: [
      /(^|\.)youtube\.com$/i,
      /(^|\.)youtu\.be$/i,
      /(^|\.)youtube-nocookie\.com$/i,
      /(^|\.)music\.youtube\.com$/i,
    ],
  },
  {
    platform: 'bilibili',
    hostPatterns: [/(^|\.)bilibili\.com$/i, /(^|\.)b23\.tv$/i, /(^|\.)bili2233\.cn$/i],
  },
  {
    platform: 'vimeo',
    hostPatterns: [/(^|\.)vimeo\.com$/i],
  },
  {
    platform: 'x',
    hostPatterns: [/(^|\.)twitter\.com$/i, /(^|\.)x\.com$/i],
  },
  {
    platform: 'tiktok',
    hostPatterns: [/(^|\.)tiktok\.com$/i],
  },
  {
    platform: 'douyin',
    hostPatterns: [
      /^(?:www\.)?douyin\.com$/i,
      /^v\.douyin\.com$/i,
      /^(?:www\.)?iesdouyin\.com$/i,
    ],
    urlPattern: matchesDouyinUrl,
  },
  {
    platform: 'instagram',
    hostPatterns: [/(^|\.)instagram\.com$/i, /(^|\.)instagr\.am$/i],
  },
];

const URL_CANDIDATE_PATTERN =
  /https?:\/\/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+|(?<![@A-Za-z0-9_:/\\])(?:www\.)?(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?::\d{1,5})?(?:[/?#][A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?/gi;
const TRAILING_URL_PUNCTUATION = /[)\]}>.,;!?'"`]+$/;

const TRACKING_PARAMS: Partial<Record<Platform, ReadonlySet<string>>> = {
  bilibili: new Set(['share_source', 'vd_source', 'spm_id_from', 'from_spmid']),
  vimeo: new Set(['share', 'fl', 'fe']),
};

/** 校验 URL 是否合法（协议 + 可解析）。 */
export function isValidUrl(input: string): boolean {
  if (typeof input !== 'string' || input.trim().length === 0) return false;
  try {
    const url = new URL(input.trim());
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
}

/** 识别 URL 所属平台。 */
export function detectPlatform(input: string): Platform {
  if (!isValidUrl(input)) return 'unknown';
  try {
    const url = new URL(input.trim());
    const host = url.hostname.toLowerCase();
    for (const rule of RULES) {
      if (rule.hostPatterns.some((p) => p.test(host))) {
        if (
          (!rule.pathPattern || rule.pathPattern.test(url.pathname)) &&
          (!rule.urlPattern || rule.urlPattern(url))
        ) {
          return rule.platform;
        }
      }
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/** 平台是否在白名单内。 */
export function isAllowedPlatform(platform: Platform, allowed: string[]): boolean {
  if (platform === 'unknown') return false;
  return allowed.includes(platform);
}

/** 规范化输入：去空白、补全协议。 */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function cleanCandidate(input: string): string {
  return input.replace(TRAILING_URL_PUNCTUATION, '');
}

function removeTrackingParams(input: string, platform: Platform): string {
  const url = new URL(input);
  const platformParams = TRACKING_PARAMS[platform];
  for (const key of [...url.searchParams.keys()]) {
    const normalizedKey = key.toLowerCase();
    if (normalizedKey.startsWith('utm_') || platformParams?.has(normalizedKey)) {
      url.searchParams.delete(key);
    }
  }
  return url.toString();
}

function normalizePlatformUrl(input: string, platform: Platform): string {
  if (platform !== 'douyin') return removeTrackingParams(input, platform);

  const url = new URL(input);
  const host = url.hostname.toLowerCase();
  const directVideoId = DOUYIN_VIDEO_PATH_PATTERN.exec(url.pathname)?.[1];
  const legacyVideoId = DOUYIN_LEGACY_VIDEO_PATH_PATTERN.exec(url.pathname)?.[1];
  const modalId = url.searchParams.getAll('modal_id')[0];
  const videoId = directVideoId ?? legacyVideoId ?? modalId;

  if (videoId) return `https://www.douyin.com/video/${videoId}`;

  // A short code is the only Douyin URL that still needs an upstream redirect.
  url.protocol = 'https:';
  url.username = '';
  url.password = '';
  url.port = '';
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** Extract the first enabled video URL from copied share text. */
export function extractSupportedUrl(input: string, allowed: readonly string[]): string | null {
  let firstValid: string | null = null;
  for (const match of input.matchAll(URL_CANDIDATE_PATTERN)) {
    const matchEnd = (match.index ?? 0) + match[0].length;
    if (input[matchEnd] === '\\') continue;
    const rawCandidate = cleanCandidate(match[0]);
    if (/^https?:\/\//i.test(rawCandidate)) {
      const remainder = rawCandidate.slice(rawCandidate.indexOf('://') + 3);
      if (/https?:\/\//i.test(remainder)) continue;
    }
    const candidate = normalizeUrl(rawCandidate);
    if (!isValidUrl(candidate)) continue;
    firstValid ??= candidate;
    const platform = detectPlatform(candidate);
    if (platform !== 'unknown' && allowed.includes(platform)) {
      return normalizePlatformUrl(candidate, platform);
    }
  }
  return firstValid;
}

/**
 * 校验并规范化 URL：
 * 1. 补全协议；2. 校验格式；3. 识别平台；4. 校验白名单。
 * 失败时抛出携带中文提示的 AppError。
 */
export function validateAndNormalize(input: string, allowed: string[]): string {
  const trimmed = input.trim();
  if (!trimmed) throw new AppError('INVALID_URL', 400);
  const candidate = extractSupportedUrl(trimmed, allowed);
  if (!candidate) throw new AppError('INVALID_URL', 400);
  if (!isValidUrl(candidate)) throw new AppError('INVALID_URL', 400);
  const platform = detectPlatform(candidate);
  if (platform === 'unknown') throw new AppError('UNSUPPORTED_PLATFORM', 400);
  if (!allowed.includes(platform)) throw new AppError('UNSUPPORTED_PLATFORM', 400);
  return candidate;
}
