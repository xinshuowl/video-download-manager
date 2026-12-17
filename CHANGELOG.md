# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-12-17

### Fixed

- Preserve cached settings when persistence or reset fails.
- Release SQLite database handles on shutdown with Node.js 22.13.
- Clean paused-task partial files when cancellation finishes, while retaining
  completed files when only their task records are deleted.

### Changed

- Read bounded structured yt-dlp progress with asynchronous file polling,
  audio/video aggregation, processing phases, and low-frequency artifact fallback.
- Paginate active and failed tasks, reduce idle polling, suspend hidden-page
  refreshes, and recover failed lazy-loaded pages through an error boundary.
- Use indexed time ranges for statistics, deterministic task pagination, and
  shared task row normalization across task, history, and dashboard responses.
- Share domain contracts and quality functions between frontend and backend;
  split platform authentication settings into components and dedicated hooks.
- Add domain-focused offline regressions and browser resilience coverage.
- Update dependencies to address publicly reported vulnerabilities.
- Include Node.js in public Windows builds; use separately installed yt-dlp and FFmpeg.

### Added

- Standalone Rust Windows x64 desktop EXE with a native window, embedded application/runtime payload, per-user WebView2 storage, authenticated loopback service, and graceful child-process shutdown.
- Authenticated history-file downloads for the desktop WebView without putting API credentials in URLs.

- Opt-in WeChat-compatible MP4 downloads, with a saved default, per-task
  overrides and selective H.264/AAC conversion based on FFprobe results.
- Windows x64 portable ZIP packaging with a native launcher, isolated user
  data, graceful shutdown, pinned and SHA-256-verified Node.js/yt-dlp assets,
  locally supplied or detected FFmpeg binaries, package checksums, and an
  extracted-archive smoke test. FFmpeg is not version-pinned, so the workflow
  does not claim bit-for-bit reproducible builds.

## [1.0.0] - 2026-08-18

### Added

- Multi-platform parsing and download management for YouTube, Bilibili, Vimeo,
  X, TikTok, Douyin, and Instagram.
- Bilibili and Douyin QR login, Instagram browser login, Cookie file/text
  configuration, resumable queues, history, statistics, and download controls.
- Windows startup diagnostics, Docker deployment, amd64/arm64 release images,
  SBOM/provenance generation, and automated API/browser/recovery test suites.

### Changed

- Unified interactive and queued metadata extraction behind one cancellable
  global concurrency limit.
- Normalized shared URLs and exposed source-backed quality choices, including
  Bilibili high-frame-rate formats and Douyin web quality variants.

### Security

- Added strict origin, path, environment, platform, and authentication checks;
  failure-rate limiting; non-root containers; Chromium seccomp confinement; and
  redaction rules for Cookie and proxy configuration.

[Unreleased]: https://github.com/xinshuowl/video-download-manager/compare/windows-v1.1.0...main
[1.1.0]: https://github.com/xinshuowl/video-download-manager/releases/tag/windows-v1.1.0
[1.0.0]: https://github.com/xinshuowl/video-download-manager/releases/tag/windows-v1.0.0
