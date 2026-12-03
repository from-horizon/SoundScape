# Security policy

Security fixes target the newest stable release. Use the latest version before reproducing an issue.

Please report vulnerabilities using the repository's **Security → Report a vulnerability** channel when private reporting is enabled. Do not post secrets, private music paths, cache files or exploit payloads in a public issue. Maintainers must enable private vulnerability reporting in repository settings before public distribution; no unattended mailbox or response SLA is claimed here.

The desktop service listens on loopback. Origin/Host checks, cross-site request rejection, JSON-only state-changing APIs, bounded input, file-root checks and separate decoder processes reduce exposure; they do not constitute a penetration-test guarantee. Other local programs running as the same user are outside this boundary. Keep WebView2 and Windows updated.

SOUNDSCAPE runs purely locally without online lyric/cover scrapers or external API credentials. Audio files remain read-only during normal scanning and playback; metadata tags are written only after explicit user confirmation. Local library indexes, playlists, favorites, and listening history are stored under `%LOCALAPPDATA%\SoundScape\music-data-v3`. Never commit or upload private user data directories.

