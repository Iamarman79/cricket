# Crease

Recovery, training and match coach for athletes. Built first for a senior women's domestic cricketer (wicket-keeper batter), and usable by any athlete.

- `web/`: the app (installable PWA). Static files plus one Vercel function, `api/coach.js`, which sends coach questions to Claude through Vercel AI Gateway. Athlete data stays on the phone (localStorage and IndexedDB), with backup and restore.
- `android/`: the Android app. It's a Trusted Web Activity that opens the web app full screen in Chrome's engine, so voice typing, read-aloud and offline mode all work.
- `.github/workflows/android.yml`: builds a signed `Crease.apk` on every push to `android/` and attaches it to a GitHub release.

## Settings
- Vercel env: `CREASE_CODE` (app code the coach asks for) and `CREASE_MODEL` (default `anthropic/claude-sonnet-5.5`).
- GitHub secrets: `KEYSTORE_BASE64` and `KEYSTORE_PASSWORD` (the APK signing key). GitHub variable: `SITE_HOST` (the app's domain).
- `web/.well-known/assetlinks.json` must contain the signing key's SHA-256, so Android opens the app without a browser bar.
