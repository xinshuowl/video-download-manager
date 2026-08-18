import { AppError, type ErrorCode } from './errors';

const MAX_COOKIE_TEXT_BYTES = 16 * 1024;
const MAX_COOKIE_ITEMS = 256;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const COOKIE_VALUE_PATTERN = /^[\u0020-\u003a\u003c-\u007e]*$/u;

interface CookieTextPolicy {
  domain: string;
  requiredCookie: string;
  errorCode: Extract<ErrorCode, 'INVALID_COOKIE_TEXT' | 'INVALID_INSTAGRAM_COOKIE_TEXT'>;
}

/** Convert one HTTP Cookie request header into a private yt-dlp Netscape cookie file. */
function cookieTextToNetscape(value: unknown, policy: CookieTextPolicy): Buffer {
  const invalidCookieText = (): never => {
    throw new AppError(policy.errorCode, 400);
  };
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    Buffer.byteLength(value, 'utf8') > MAX_COOKIE_TEXT_BYTES ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    invalidCookieText();
  }

  let text = (value as string).trim();
  if (/^cookie:/iu.test(text)) text = text.slice(text.indexOf(':') + 1).trim();
  if (!text) invalidCookieText();

  const rawItems = text.split(';');
  if (rawItems.length > MAX_COOKIE_ITEMS) invalidCookieText();

  const cookies = new Map<string, string>();
  for (const rawItem of rawItems) {
    const item = rawItem.trim();
    const separator = item.indexOf('=');
    if (!item || separator <= 0) invalidCookieText();

    const name = item.slice(0, separator);
    const cookieValue = item.slice(separator + 1);
    if (!COOKIE_NAME_PATTERN.test(name) || !COOKIE_VALUE_PATTERN.test(cookieValue)) {
      invalidCookieText();
    }

    // Browsers may emit the same name for different paths/domains. The first is
    // normally the most specific and is the value an HTTP server sees first.
    if (!cookies.has(name)) cookies.set(name, cookieValue);
  }

  if (!cookies.get(policy.requiredCookie)) invalidCookieText();

  const lines = ['# Netscape HTTP Cookie File'];
  for (const [name, cookieValue] of cookies) {
    lines.push(`${policy.domain}\tTRUE\t/\tTRUE\t0\t${name}\t${cookieValue}`);
  }
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

export function bilibiliCookieTextToNetscape(value: unknown): Buffer {
  return cookieTextToNetscape(value, {
    domain: '.bilibili.com',
    requiredCookie: 'SESSDATA',
    errorCode: 'INVALID_COOKIE_TEXT',
  });
}

export function instagramCookieTextToNetscape(value: unknown): Buffer {
  return cookieTextToNetscape(value, {
    domain: '.instagram.com',
    requiredCookie: 'sessionid',
    errorCode: 'INVALID_INSTAGRAM_COOKIE_TEXT',
  });
}
