# Contributing

Use Node.js 22.12+ and run `npm ci`, `npm run check:features`, `npm run check:version`, `npm run check:release-safety`, then `npm run build`. On Windows, desktop packaging additionally requires the runtime inputs described in [EXTERNAL-RUNTIME-INPUTS.json](EXTERNAL-RUNTIME-INPUTS.json) and [README.md](README.md).

Use generated silent audio and original fixture text for tests. Never add private music, lyrics, commercial artwork, user indexes, credentials or caches. Respect [NOTICE.md](NOTICE.md), [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and component licenses.

Describe the user-visible problem, change and validation in pull requests. Do not modify previously published release artifacts or commit large runtime binaries (`vendor/`, `sdk/`, `node_modules/`).
