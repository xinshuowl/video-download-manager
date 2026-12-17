/**
 * 统一错误类型与错误码。所有业务错误都携带面向用户的中文提示，
 * 下载失败时前端直接展示 message，而不是原始的 "Download Error"。
 */

export type ErrorCode =
  | 'INVALID_URL'
  | 'UNSUPPORTED_PLATFORM'
  | 'VIDEO_NOT_FOUND'
  | 'POST_HAS_NO_VIDEO'
  | 'VIDEO_UNAVAILABLE'
  | 'INSTAGRAM_MEDIA_UNAVAILABLE'
  | 'DOUYIN_COOKIE_REQUIRED'
  | 'AUTH_REQUIRED'
  | 'VIDEO_PASSWORD_REQUIRED'
  | 'EMBED_URL_REQUIRED'
  | 'UPSTREAM_BLOCKED'
  | 'BROWSER_COOKIE_LOCKED'
  | 'BROWSER_COOKIE_DECRYPT_FAILED'
  | 'BROWSER_PROFILE_NOT_FOUND'
  | 'BROWSER_EXECUTABLE_NOT_FOUND'
  | 'BROWSER_PROXY_NOT_SUPPORTED'
  | 'BROWSER_NOT_SUPPORTED'
  | 'INVALID_COOKIE_FILE'
  | 'INVALID_DOUYIN_COOKIE_FILE'
  | 'INVALID_COOKIE_TEXT'
  | 'INVALID_INSTAGRAM_COOKIE_FILE'
  | 'INVALID_INSTAGRAM_COOKIE_TEXT'
  | 'INVALID_BROWSER_SPEC'
  | 'BILIBILI_LOGIN_FAILED'
  | 'DOUYIN_LOGIN_FAILED'
  | 'DOUYIN_LOGIN_CDP_TIMEOUT'
  | 'DOUYIN_LOGIN_BROWSER_EXITED'
  | 'DOUYIN_LOGIN_SANDBOX_UNAVAILABLE'
  | 'DOUYIN_LOGIN_CLEANUP_FAILED'
  | 'INSTAGRAM_LOGIN_FAILED'
  | 'INSTAGRAM_LOGIN_CDP_TIMEOUT'
  | 'INSTAGRAM_LOGIN_BROWSER_EXITED'
  | 'INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE'
  | 'INSTAGRAM_LOGIN_CLEANUP_FAILED'
  | 'GEO_RESTRICTED'
  | 'RATE_LIMITED'
  | 'PARSE_BUSY'
  | 'FORMAT_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'DOWNLOAD_FAILED'
  | 'DOWNLOAD_TIMEOUT'
  | 'DISK_FULL'
  | 'WRITE_FAILED'
  | 'DUPLICATE_TASK'
  | 'TASK_NOT_FOUND'
  | 'INVALID_STATE'
  | 'CONFIG_LOCKED'
  | 'EXTRACTOR_NOT_FOUND'
  | 'FFMPEG_NOT_FOUND'
  | 'FFPROBE_NOT_FOUND'
  | 'WECHAT_CONVERSION_FAILED'
  | 'BAD_REQUEST'
  | 'PATH_NOT_ALLOWED'
  | 'INTERNAL_ERROR';

const MESSAGES: Record<ErrorCode, string> = {
  INVALID_URL: 'URL 无效：请检查链接格式是否正确',
  UNSUPPORTED_PLATFORM: '当前平台不支持：仅支持 YouTube、Bilibili、Vimeo、X、TikTok、抖音、Instagram',
  VIDEO_NOT_FOUND: '视频不存在或已被删除',
  POST_HAS_NO_VIDEO: 'Instagram 帖子不包含可下载的视频',
  VIDEO_UNAVAILABLE: '视频资源不可访问：可能受地区、权限或平台限制',
  INSTAGRAM_MEDIA_UNAVAILABLE: 'Instagram 未返回可下载媒体：请更新 Cookie 后重试；也可能是当前网络出口受限或平台临时异常',
  DOUYIN_COOKIE_REQUIRED: '抖音需要新的网页 Cookie 才能解析：请在 .env 配置 DOUYIN_COOKIES_FROM_BROWSER 或 DOUYIN_COOKIES_FILE 后重启应用',
  AUTH_REQUIRED: '视频需要登录或授权：请在设置中为该平台配置有效 Cookie；已配置时请更新登录状态',
  VIDEO_PASSWORD_REQUIRED: '视频受密码保护：当前应用暂不支持输入视频密码',
  EMBED_URL_REQUIRED: 'Vimeo 视频仅允许从指定网页播放：当前直接链接无法解析，请改用发布者提供的公开链接',
  UPSTREAM_BLOCKED: '平台或当前网络出口拒绝了请求：请检查并更换代理/VPN 节点，或切换到可访问该平台的网络',
  BROWSER_COOKIE_LOCKED: '无法读取浏览器 Cookie：请优先改用设置页的 Cookie 文本或 Cookie 文件；如需继续使用浏览器模式，请完全退出 Chrome/Edge（包括后台进程）后重试',
  BROWSER_COOKIE_DECRYPT_FAILED: '新版 Chrome 可能阻止第三方解密 Cookie：请改用设置页的 Cookie 文本或 Cookie 文件',
  BROWSER_PROFILE_NOT_FOUND: '未找到浏览器 Cookie 数据库：请优先改用设置页的 Cookie 文本或 Cookie 文件；如需继续使用浏览器模式，请检查浏览器名称和 Profile（如 chrome:Default）',
  BROWSER_EXECUTABLE_NOT_FOUND: '未找到可用的 Chrome 或 Edge：请先安装浏览器后重试',
  BROWSER_PROXY_NOT_SUPPORTED: '当前代理协议无法用于登录浏览器：请将 YTDLP_PROXY 改为 http、https、socks4、socks5 或 socks5h',
  BROWSER_NOT_SUPPORTED: 'yt-dlp 不支持该浏览器规格：请改用设置页的 Cookie 文本或 Cookie 文件，或使用 chrome、edge、firefox 等受支持浏览器',
  INVALID_COOKIE_FILE: 'Cookie 文件无效：请上传不超过 5 MiB、包含 Bilibili 记录的 Netscape 格式 Cookie 文件',
  INVALID_DOUYIN_COOKIE_FILE: '抖音 Cookie 文件无效：请上传包含 sessionid、sid_tt 或同类登录凭据的 Netscape Cookie 文件',
  INVALID_COOKIE_TEXT: 'Cookie 文本无效：请粘贴不超过 16 KiB、包含非空 SESSDATA 的单行 Bilibili Cookie 请求头',
  INVALID_INSTAGRAM_COOKIE_FILE: 'Instagram Cookie 文件无效：请上传不超过 5 MiB、包含非空 sessionid 的 Netscape 格式 Cookie 文件',
  INVALID_INSTAGRAM_COOKIE_TEXT: 'Instagram Cookie 文本无效：请粘贴不超过 16 KiB、包含非空 sessionid 的单行 Cookie 请求头',
  INVALID_BROWSER_SPEC: '浏览器规格无效：请输入 edge 或 chrome:Profile 1 等 yt-dlp 浏览器规格',
  BILIBILI_LOGIN_FAILED: 'Bilibili 登录确认失败：平台返回的登录凭据无法识别，请重新生成二维码；若仍失败请更新应用',
  DOUYIN_LOGIN_FAILED: '抖音登录窗口启动或通信失败：请关闭残留的登录窗口后重试',
  DOUYIN_LOGIN_CDP_TIMEOUT: '抖音登录窗口启动超时：请关闭残留的登录窗口后重试',
  DOUYIN_LOGIN_BROWSER_EXITED: '抖音登录窗口在启动时意外退出：请关闭残留的 Chrome/Edge 进程后重试',
  DOUYIN_LOGIN_SANDBOX_UNAVAILABLE: '当前受限环境无法启用安全浏览器沙箱，请在普通桌面 PowerShell 中启动应用后重试',
  DOUYIN_LOGIN_CLEANUP_FAILED: '抖音登录窗口清理失败：请关闭残留的 Chrome/Edge 登录进程后重试',
  INSTAGRAM_LOGIN_FAILED: 'Instagram 登录窗口启动或通信失败：请关闭残留的登录窗口后重试',
  INSTAGRAM_LOGIN_CDP_TIMEOUT: 'Instagram 登录窗口启动超时：请关闭残留的登录窗口后重试',
  INSTAGRAM_LOGIN_BROWSER_EXITED: 'Instagram 登录窗口在启动时意外退出：请关闭残留的 Chrome/Edge 进程后重试',
  INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE: '当前受限环境无法启用安全浏览器沙箱，请在普通桌面 PowerShell 中启动应用后重试',
  INSTAGRAM_LOGIN_CLEANUP_FAILED: 'Instagram 登录窗口清理失败：请关闭残留的 Chrome/Edge 登录进程后重试',
  GEO_RESTRICTED: '视频受地区限制：当前网络所在地区无法访问',
  RATE_LIMITED: '平台请求过于频繁：请稍后重试',
  PARSE_BUSY: '正在解析的视频过多：请稍后重试',
  FORMAT_UNAVAILABLE: '所选画质或格式不可用：请重新解析后选择其他格式',
  NETWORK_ERROR: '网络连接中断：请检查网络后重试',
  DOWNLOAD_FAILED: '下载失败：视频资源无法获取',
  DOWNLOAD_TIMEOUT: '下载超时：请求超过设定时限',
  DISK_FULL: '磁盘空间不足：请清理磁盘后重试',
  WRITE_FAILED: '文件写入失败：请检查保存目录权限',
  DUPLICATE_TASK: '重复下载：该视频已在任务列表中',
  TASK_NOT_FOUND: '任务不存在',
  INVALID_STATE: '任务状态不允许该操作',
  CONFIG_LOCKED: '登录配置由环境变量管理，网页端不可修改',
  EXTRACTOR_NOT_FOUND: '下载引擎不可用：未检测到 yt-dlp，请安装或切换为模拟模式',
  FFMPEG_NOT_FOUND: '音视频处理引擎不可用：未检测到 ffmpeg',
  FFPROBE_NOT_FOUND: '微信兼容模式需要 FFprobe，请将它与 FFmpeg 安装在同一目录后重试',
  WECHAT_CONVERSION_FAILED: '微信格式检查或转换失败，已保留下载的源文件。请检查视频和 FFmpeg 的 H.264 编码支持后重试',
  BAD_REQUEST: '请求参数错误',
  PATH_NOT_ALLOWED: '保存目录必须位于配置允许的下载根目录内',
  INTERNAL_ERROR: '服务器内部错误',
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details: unknown;

  constructor(code: ErrorCode, httpStatus = 400, details?: unknown) {
    super(MESSAGES[code]);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = details;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/** 将未知错误映射为面向用户的中文错误码。 */
export function mapErrorToCode(err: unknown): { code: ErrorCode; message: string } {
  if (isAppError(err)) return { code: err.code, message: err.message };
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (/enospc|errno 28|no space left|disk (?:full|quota)|insufficient (?:disk )?space/i.test(lower)) {
    return { code: 'DISK_FULL', message: MESSAGES.DISK_FULL };
  }
  if (/ffmpeg.*(?:not (?:found|installed)|no such file|enoent)|ffprobe (?:is )?not found|unable to locate ffmpeg/i.test(lower)) {
    return { code: 'FFMPEG_NOT_FOUND', message: MESSAGES.FFMPEG_NOT_FOUND };
  }
  if (/requested format (?:is )?not available|no video formats found|format selection failed/i.test(lower)) {
    return { code: 'FORMAT_UNAVAILABLE', message: MESSAGES.FORMAT_UNAVAILABLE };
  }
  if (/(?:could not|cannot|can't|failed to|unable to)\s+copy\s+(?:(?:chrome|chromium|edge|browser)\s+)?cookies?\s+database|cookies?\s+database.*(?:locked|in use|being used)|(?:locked|in use|being used).*cookies?\s+database/i.test(lower)) {
    return { code: 'BROWSER_COOKIE_LOCKED', message: MESSAGES.BROWSER_COOKIE_LOCKED };
  }
  if (/failed to decrypt with dpapi|(?:cannot|could not|failed to) decrypt (?:v\d+\s+)?cookies?|cookies?.*could not be decrypted|(?:aes-cbc|aes-gcm).*decrypt|cookie.*(?:mac check failed|utf-8 decoding failed)/i.test(lower)) {
    return { code: 'BROWSER_COOKIE_DECRYPT_FAILED', message: MESSAGES.BROWSER_COOKIE_DECRYPT_FAILED };
  }
  if (/(?:could not|cannot|can't|failed to|unable to) find .*cookies?\s+database|(?:custom\s+)?safari\s+cookies?\s+database\s+not found|cookies?\s+database.*(?:not found|does not exist)|browser\s+profile.*(?:not found|does not exist)/i.test(lower)) {
    return { code: 'BROWSER_PROFILE_NOT_FOUND', message: MESSAGES.BROWSER_PROFILE_NOT_FOUND };
  }
  if (/unsupported browser(?: specified for cookies)?|unknown browser|unsupported keyring|does not support profiles/i.test(lower)) {
    return { code: 'BROWSER_NOT_SUPPORTED', message: MESSAGES.BROWSER_NOT_SUPPORTED };
  }
  if (/too many requests|http error 429|rate[- ]limit|temporarily blocked|request rate too high/i.test(lower)) {
    return { code: 'RATE_LIMITED', message: MESSAGES.RATE_LIMITED };
  }
  if (/\[douyin\][\s\S]*fresh cookies(?:\s*\(not necessarily logged in\))? are needed/i.test(lower)) {
    return { code: 'DOUYIN_COOKIE_REQUIRED', message: MESSAGES.DOUYIN_COOKIE_REQUIRED };
  }
  if (/\[instagram\][^\r\n]*there is no video in this post/i.test(lower)) {
    return { code: 'POST_HAS_NO_VIDEO', message: MESSAGES.POST_HAS_NO_VIDEO };
  }
  if (/\[instagram\][\s\S]*sent an empty media response/i.test(lower)) {
    return { code: 'INSTAGRAM_MEDIA_UNAVAILABLE', message: MESSAGES.INSTAGRAM_MEDIA_UNAVAILABLE };
  }
  if (/\[instagram\][^\r\n]*restricted video/i.test(lower)) {
    return { code: 'AUTH_REQUIRED', message: MESSAGES.AUTH_REQUIRED };
  }
  if (/has been removed|removed by|does not exist|video not found|no video|deleted by|http error 404|\b404 not found\b/i.test(lower)) {
    return { code: 'VIDEO_NOT_FOUND', message: MESSAGES.VIDEO_NOT_FOUND };
  }
  if (/not available in your country|geo(?:graphical)?[- ]restrict|blocked in your country|region[- ]locked/i.test(lower)) {
    return { code: 'GEO_RESTRICTED', message: MESSAGES.GEO_RESTRICTED };
  }
  if (/protected by a password|password[- ]protected|wrong (?:video )?password|use the --video-password option/i.test(lower)) {
    return { code: 'VIDEO_PASSWORD_REQUIRED', message: MESSAGES.VIDEO_PASSWORD_REQUIRED };
  }
  if (/cannot download embed-only video without embedding url|only playable on vimeo\.com.*--referer|privacy settings.*cannot be played here/i.test(lower)) {
    return { code: 'EMBED_URL_REQUIRED', message: MESSAGES.EMBED_URL_REQUIRED };
  }
  if (
    /failed to fetch \w+ oauth token[^\r\n]*http error 401|tls fingerprint|data center ip|\bdc ip\b|vpn\/proxy.*ip may be blocked|got http error 40[39] when using impersonate target|your ip address is blocked from accessing this post|did not get any data blocks|the downloaded file is empty/i.test(lower) ||
    /\[tiktok\][\s\S]*(?:video not available, status code -1|unable to extract universal data for rehydration|unexpected response from webpage request|unable to (?:extract|solve)[^\r\n]*challenge)/i.test(lower) ||
    /\[douyin\][\s\S]*(?:http error (?:403|412)|verification challenge)/i.test(lower)
  ) {
    return { code: 'UPSTREAM_BLOCKED', message: MESSAGES.UPSTREAM_BLOCKED };
  }
  if (/sign in|log ?in|logged[- ]?in|registered users?|authentication required|private video|members[- ]only|join this channel|confirm your age|cookies? required|not a bot|cookie authentication|cookie database|decrypt.*cookies?|copy.*cookies?|http error 401|unauthorized/i.test(lower)) {
    return { code: 'AUTH_REQUIRED', message: MESSAGES.AUTH_REQUIRED };
  }
  if (/video (?:is )?(?:unavailable|not available)|this content isn't available|this content is not available|http error 403|forbidden/i.test(lower)) {
    return { code: 'VIDEO_UNAVAILABLE', message: MESSAGES.VIDEO_UNAVAILABLE };
  }
  if (/timeout|timed out|etimedout/i.test(lower)) {
    return { code: 'DOWNLOAD_TIMEOUT', message: MESSAGES.DOWNLOAD_TIMEOUT };
  }
  if (/enotfound|econnreset|econnrefused|network is unreachable|socket|unable to download webpage|getaddrinfo|temporary failure in name resolution|http error 5\d\d|ssl|certificate/i.test(lower)) {
    return { code: 'NETWORK_ERROR', message: MESSAGES.NETWORK_ERROR };
  }
  if (/eperm|eacces|permission denied|read-only file system|enoent.*(?:open|rename)|file write/i.test(lower)) {
    return { code: 'WRITE_FAILED', message: MESSAGES.WRITE_FAILED };
  }
  if (/unsupported url|not a valid url/i.test(lower)) return { code: 'INVALID_URL', message: MESSAGES.INVALID_URL };
  return { code: 'DOWNLOAD_FAILED', message: MESSAGES.DOWNLOAD_FAILED };
}

export function httpStatusForErrorCode(code: ErrorCode): number {
  switch (code) {
    case 'INVALID_URL':
    case 'UNSUPPORTED_PLATFORM':
    case 'FORMAT_UNAVAILABLE':
    case 'PATH_NOT_ALLOWED':
    case 'INVALID_COOKIE_FILE':
    case 'INVALID_DOUYIN_COOKIE_FILE':
    case 'INVALID_COOKIE_TEXT':
    case 'INVALID_INSTAGRAM_COOKIE_FILE':
    case 'INVALID_INSTAGRAM_COOKIE_TEXT':
    case 'INVALID_BROWSER_SPEC':
    case 'BROWSER_COOKIE_DECRYPT_FAILED':
    case 'BROWSER_PROFILE_NOT_FOUND':
    case 'BROWSER_NOT_SUPPORTED':
      return 400;
    case 'AUTH_REQUIRED':
    case 'DOUYIN_COOKIE_REQUIRED':
    case 'VIDEO_PASSWORD_REQUIRED':
      return 401;
    case 'CONFIG_LOCKED':
    case 'BROWSER_COOKIE_LOCKED':
    case 'BROWSER_PROXY_NOT_SUPPORTED':
      return 409;
    case 'VIDEO_UNAVAILABLE':
    case 'EMBED_URL_REQUIRED':
    case 'GEO_RESTRICTED':
      return 403;
    case 'VIDEO_NOT_FOUND':
      return 404;
    case 'POST_HAS_NO_VIDEO':
      return 422;
    case 'DOWNLOAD_TIMEOUT':
    case 'INSTAGRAM_LOGIN_CDP_TIMEOUT':
    case 'DOUYIN_LOGIN_CDP_TIMEOUT':
      return 504;
    case 'DISK_FULL':
      return 507;
    case 'RATE_LIMITED':
    case 'PARSE_BUSY':
      return 429;
    case 'NETWORK_ERROR':
    case 'BROWSER_EXECUTABLE_NOT_FOUND':
    case 'INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE':
    case 'BILIBILI_LOGIN_FAILED':
    case 'DOUYIN_LOGIN_FAILED':
    case 'DOUYIN_LOGIN_SANDBOX_UNAVAILABLE':
    case 'DOUYIN_LOGIN_BROWSER_EXITED':
    case 'INSTAGRAM_LOGIN_FAILED':
    case 'INSTAGRAM_LOGIN_BROWSER_EXITED':
    case 'UPSTREAM_BLOCKED':
    case 'INSTAGRAM_MEDIA_UNAVAILABLE':
    case 'DOWNLOAD_FAILED':
      return code === 'BROWSER_EXECUTABLE_NOT_FOUND' ||
        code === 'INSTAGRAM_LOGIN_SANDBOX_UNAVAILABLE' ||
        code === 'DOUYIN_LOGIN_SANDBOX_UNAVAILABLE'
        ? 503
        : 502;
    case 'EXTRACTOR_NOT_FOUND':
    case 'FFMPEG_NOT_FOUND':
    case 'FFPROBE_NOT_FOUND':
    case 'WECHAT_CONVERSION_FAILED':
    case 'INSTAGRAM_LOGIN_CLEANUP_FAILED':
    case 'DOUYIN_LOGIN_CLEANUP_FAILED':
      return 500;
    default:
      return 500;
  }
}
