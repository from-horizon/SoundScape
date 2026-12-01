# Security policy

Security fixes target the newest stable release. Use the latest version before reproducing an issue.

Please report vulnerabilities using the repository's **Security → Report a vulnerability** channel when private reporting is enabled. Do not post secrets, private music paths, cache files or exploit payloads in a public issue. Maintainers must enable private vulnerability reporting in repository settings before public distribution; no unattended mailbox or response SLA is claimed here.

The desktop service listens on loopback. Origin/Host checks, cross-site request rejection, JSON-only state-changing APIs, bounded input, file-root checks and separate decoder processes reduce exposure; they do not constitute a penetration-test guarantee. Other local programs running as the same user are outside this boundary. Keep WebView2 and Windows updated.

Optional QQ lookups send the chosen track/album search terms to QQ Music. Audio stays local. Lyrics and cover metadata are stored in `.soundscapemusic` beside the audio when writable, otherwise in the app's user-data directory. Never commit or upload these user caches. No machine translation endpoint or API credential is used.

