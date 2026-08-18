import { config } from '../config';
import type { YtdlpAuthConfig } from '../downloader/ytdlpAuth';
import type { Platform } from '../types';
import { getBilibiliWebYtdlpAuthConfig } from './bilibiliAuthService';
import { getInstagramWebYtdlpAuthConfig } from './instagramAuthService';
import { getDouyinWebYtdlpAuthConfig } from './douyinAuthService';

const EMPTY_AUTH: YtdlpAuthConfig = {
  ytdlpCookiesFile: '',
  ytdlpCookiesFromBrowser: '',
};

/** Resolve authentication for every yt-dlp invocation without caching web-managed settings. */
export function getYtdlpAuthConfig(platform: Platform): YtdlpAuthConfig {
  if (platform === 'douyin' && (config.douyinCookiesFile || config.douyinCookiesFromBrowser)) {
    return {
      ytdlpCookiesFile: config.douyinCookiesFile,
      ytdlpCookiesFromBrowser: config.douyinCookiesFromBrowser,
    };
  }

  if (config.ytdlpCookiesFile || config.ytdlpCookiesFromBrowser) {
    return {
      ytdlpCookiesFile: config.ytdlpCookiesFile,
      ytdlpCookiesFromBrowser: config.ytdlpCookiesFromBrowser,
    };
  }

  if (platform === 'bilibili') return getBilibiliWebYtdlpAuthConfig();
  if (platform === 'instagram') return getInstagramWebYtdlpAuthConfig();
  if (platform === 'douyin') return getDouyinWebYtdlpAuthConfig();
  return EMPTY_AUTH;
}

/** Resolve a platform-specific proxy while preserving an explicit Douyin direct connection. */
export function getYtdlpProxy(platform: Platform): string {
  if (platform === 'douyin' && config.douyinProxyOverride !== null) {
    return config.douyinProxyOverride;
  }
  return config.ytdlpProxy;
}
