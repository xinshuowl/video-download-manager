# Third-Party Notices

Video Download Manager is distributed under the MIT License. It relies on
third-party software that remains under its own license.

## JavaScript runtime dependencies

The production dependency graph recorded in `pnpm-lock.yaml` currently uses
MIT, ISC, BSD-2-Clause, BSD-3-Clause, and Apache-2.0 licenses. Notable direct
dependencies include:

- Express and CORS: MIT
- React and React DOM: MIT
- React Router: MIT
- Lucide React and qrcode.react: ISC
- dotenv: BSD-2-Clause
- Playwright Core: Apache-2.0

The authoritative package versions, copyright notices, and license texts are
included in each installed package and its published package metadata.

## Runtime tools

- Node.js: MIT and bundled third-party notices
- yt-dlp: The Unlicense for source; upstream PyInstaller executables bundle third-party code and are GPL-3.0-or-later. Public Windows releases do not bundle yt-dlp or FFmpeg.
- FFmpeg: LGPL-2.1-or-later or GPL-2.0-or-later depending on build options;
  run `ffmpeg -L` for the exact terms of the installed build
- Chromium: BSD-3-Clause with separately licensed bundled components
- Debian packages in the container image: their respective package licenses

`chromium-seccomp.json` is copied from the Playwright 1.61.1 project and is
distributed under Playwright's Apache-2.0 license. It extends Docker's syscall
policy for Chromium user namespaces without disabling the browser sandbox.

Container users can inspect `/usr/share/doc`, installed package metadata, and
the generated image SBOM for the exact versions and license files in a build.
The image also contains `/app/THIRD_PARTY_LICENSES.txt`, generated from the
installed production dependency graph with package versions and license text.
