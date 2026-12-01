# Contributing

Use Node.js 22.12+ and run `npm ci`, `npm run check:music`, `npm run check:features`, `npm run check:release-safety`, then `npm run build`. On Windows, desktop packaging additionally requires the tools described in [BUILD-RELEASE.md](BUILD-RELEASE.md).

Use generated silent audio and original fixture text for tests. Never add private music, lyrics, commercial artwork, user indexes, credentials or caches. Respect [NOTICE.md](NOTICE.md), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and component licenses.

Describe the user-visible problem, change and validation in pull requests. Do not modify previously published release artifacts. Do not rewrite shared Git history as part of routine cleanup. The full source ZIP includes runtime binaries/media for local reproduction; GitHub repository preparation and large-file handling are described in [docs/phase8/23-github-readiness.md](docs/phase8/23-github-readiness.md).
