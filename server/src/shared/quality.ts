import type { FormatOption, VideoMeta } from './types';

export type ParsedQuality =
  | { kind: 'best' }
  | { kind: 'audio' }
  | { kind: 'video'; height: number; fps: number | null };

const VIDEO_QUALITY_PATTERN = /^(\d{2,5})p(?:(\d{1,3})(?:fps)?)?$/i;

export function parseQuality(value: string): ParsedQuality | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'best') return { kind: 'best' };
  if (normalized === 'audio only') return { kind: 'audio' };

  const match = VIDEO_QUALITY_PATTERN.exec(normalized);
  if (!match) return null;
  const height = Number.parseInt(match[1], 10);
  const fps = match[2] ? Number.parseInt(match[2], 10) : null;
  if (height < 16 || height > 8640 || (fps !== null && (fps < 1 || fps > 240))) return null;
  return { kind: 'video', height, fps };
}

export function normalizeQuality(value: string): string | null {
  const quality = parseQuality(value);
  if (!quality) return null;
  if (quality.kind === 'best') return 'best';
  if (quality.kind === 'audio') return 'audio only';
  return `${quality.height}p${quality.fps ?? ''}`;
}

export function matchesFps(actual: number | null, requested: number): boolean {
  return actual !== null && Math.abs(actual - requested) <= 1;
}

export function formatQualityValue(height: number, fps: number | null): string {
  const roundedFps = fps === null ? null : Math.round(fps);
  return `${height}p${roundedFps !== null && roundedFps >= 50 ? roundedFps : ''}`;
}

export function formatQualityLabel(value: string): string {
  const quality = parseQuality(value);
  if (!quality) return value;
  if (quality.kind === 'best') return '最佳画质';
  if (quality.kind === 'audio') return '仅音频';
  const nativeLabel: Record<number, string> = {
    2160: '超清 4K',
    1440: '超清 2K',
    1080: '高清 1080P',
    720: '高清 720P',
    540: '标清 540P',
  };
  const label = nativeLabel[quality.height] ?? `${quality.height}p`;
  return `${label}${quality.fps === null ? '' : ` ${quality.fps}fps`}`;
}

type ParsedVideoQuality = Extract<ParsedQuality, { kind: 'video' }>;

function authoritativeVideoQuality(
  format: Partial<Pick<FormatOption, 'resolution'>>,
): ParsedVideoQuality | null {
  if (typeof format.resolution !== 'string') return null;
  const quality = parseQuality(format.resolution);
  return quality?.kind === 'video' ? quality : null;
}

/**
 * Video quality is conventionally named after the shorter frame edge: the
 * height for landscape video and the width for portrait video. Fall back to
 * height when an extractor does not report width.
 */
export function qualityDimension(
  format: Pick<FormatOption, 'width' | 'height'> & Partial<Pick<FormatOption, 'resolution'>>,
): number | null {
  const hintedQuality = authoritativeVideoQuality(format);
  if (hintedQuality) return hintedQuality.height;
  const height = format.height;
  if (height === null || !Number.isFinite(height) || height <= 0) return null;
  const width = format.width;
  if (width === null || !Number.isFinite(width) || width <= 0) return height;
  return Math.min(width, height);
}

type RateAndSize = Pick<FormatOption, 'tbr' | 'filesize' | 'filesizeApprox'>;

function positiveFinite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Compare renditions of the same video without treating an unknown bitrate as zero quality. */
export function compareVideoRateAndSize(a: RateAndSize, b: RateAndSize): number {
  const aTbr = positiveFinite(a.tbr);
  const bTbr = positiveFinite(b.tbr);
  const aSize = positiveFinite(a.filesize) ?? positiveFinite(a.filesizeApprox);
  const bSize = positiveFinite(b.filesize) ?? positiveFinite(b.filesizeApprox);

  if (aTbr !== null && bTbr !== null && aTbr !== bTbr) return bTbr - aTbr;
  if (aSize !== null && bSize !== null && aSize !== bSize) return bSize - aSize;
  return (bTbr ?? 0) - (aTbr ?? 0) || (bSize ?? 0) - (aSize ?? 0);
}

function compatibilityScore(format: FormatOption): number {
  const avc = /^(?:avc[13]?|h\.?264)/i.test(format.vcodec ?? '');
  const aac = /^(?:mp4a\.40\.2\b|aac)/i.test(format.acodec ?? '');
  return (avc ? 2 : 0) + (aac ? 1 : 0);
}

export function compareVideoFormats(a: FormatOption, b: FormatOption, wechatCompatible = false): number {
  return (
    (qualityDimension(b) ?? 0) - (qualityDimension(a) ?? 0) ||
    (b.fps ?? 0) - (a.fps ?? 0) ||
    (wechatCompatible ? compatibilityScore(b) - compatibilityScore(a) : 0) ||
    compareVideoRateAndSize(a, b)
  );
}

export function buildAvailableResolutions(formats: readonly FormatOption[]): string[] {
  const videoFormats = formats.filter(
    (format) =>
      qualityDimension(format) !== null &&
      Boolean(format.vcodec) &&
      format.vcodec !== 'none',
  );
  const dimensions = Array.from(
    new Set(videoFormats.map((format) => qualityDimension(format) as number)),
  ).sort((a, b) => b - a);
  const result = ['best'];

  for (const dimension of dimensions) {
    const highFrameRates = Array.from(
      new Set(
        videoFormats
          .map((format) => authoritativeVideoQuality(format))
          .filter(
            (quality): quality is ParsedVideoQuality & { fps: number } =>
              quality?.height === dimension && quality.fps !== null && quality.fps >= 50,
          )
          .map((quality) => quality.fps),
      ),
    ).sort((a, b) => b - a);
    for (const fps of highFrameRates) result.push(`${dimension}p${fps}`);
    result.push(`${dimension}p`);
  }

  if (formats.some((format) => format.height === null && format.acodec && format.acodec !== 'none')) {
    result.push('audio only');
  }
  return result;
}

export function selectVideoFormat(
  formats: readonly FormatOption[],
  resolution: string,
  ext?: string,
  wechatCompatible = false,
): FormatOption | undefined {
  const quality = parseQuality(resolution);
  if (!quality || quality.kind === 'audio') return undefined;
  return formats
    .filter(
      (format) =>
        qualityDimension(format) !== null &&
        Boolean(format.vcodec) &&
        format.vcodec !== 'none' &&
        // In compatibility mode MP4 is the output container, not a source restriction.
        (wechatCompatible || !ext || format.ext === ext),
    )
    .filter((format) => {
      if (quality.kind === 'best') return true;
      const authoritativeQuality = authoritativeVideoQuality(format);
      return (
        qualityDimension(format) === quality.height &&
        (quality.fps === null ||
          (authoritativeQuality?.fps !== null &&
            authoritativeQuality?.fps !== undefined &&
            matchesFps(authoritativeQuality.fps, quality.fps)))
      );
    })
    .sort((a, b) => compareVideoFormats(a, b, wechatCompatible))[0];
}

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mkv', 'mov', 'flv']);

const AUDIO_EXTENSIONS = new Set(['m4a', 'mp3', 'opus', 'aac']);

function uniqueSupportedExtensions(values: readonly string[], supported: ReadonlySet<string>): string[] {
  return Array.from(
    new Set(
      values
        .map((value) => value.trim().toLowerCase())
        .filter((value) => supported.has(value)),
    ),
  );
}

export function availableFormatsForResolution(
  formats: readonly FormatOption[],
  declaredFormats: readonly string[],
  resolution: string,
): string[] {
  const isAudio = resolution === 'audio only';
  const supported = isAudio ? AUDIO_EXTENSIONS : VIDEO_EXTENSIONS;
  const declared = uniqueSupportedExtensions(declaredFormats, supported);
  const actual = uniqueSupportedExtensions(
    formats
      .filter((format) => {
        if (isAudio) {
          return format.height === null && Boolean(format.acodec) && format.acodec !== 'none';
        }
        return selectVideoFormat(formats, resolution, format.ext) !== undefined;
      })
      .map((format) => format.ext),
    supported,
  );
  const actualSet = new Set(actual);
  const exact = [...declared.filter((value) => actualSet.has(value)), ...actual.filter((value) => !declared.includes(value))];

  if (exact.length > 0) return exact;
  if (declared.length > 0) return declared;
  return [isAudio ? 'm4a' : 'mp4'];
}

export function sourceFormatIdForSelection(
  meta: Pick<VideoMeta, 'platform' | 'simulated' | 'source' | 'formats'>,
  resolution: string,
  ext: string,
  wechatCompatible = false,
): string | undefined {
  if (meta.platform !== 'douyin' || meta.simulated || meta.source !== 'ytdlp') return undefined;
  const formatId = selectVideoFormat(meta.formats, resolution, ext, wechatCompatible)?.formatId;
  return formatId?.startsWith('douyin-web-') ? formatId : undefined;
}
