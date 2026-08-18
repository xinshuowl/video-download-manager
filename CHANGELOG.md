# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

Comparison links will be added after the canonical GitHub repository URL is
established.
