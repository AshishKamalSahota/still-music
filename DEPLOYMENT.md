# Private deployment

Use a trusted machine outside synced folders for credentials. This workspace is inside OneDrive. Keep secrets in host secret stores and never commit them. Run these steps from the repository root.

## Supabase

1. Create a dedicated project. Execute migrations/001.sql in SQL Editor. Disable public signup. Create one confirmed password user in Authentication and copy its UUID into OWNER_ID.
2. For new projects run migrations/002.sql after replacing OWNER_UUID with the verified user UUID. Set the still_worker login password privately and use that role for DATABASE_URL. Copy .env.example to .env.local on the trusted machine. Fill SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY from project API settings. Set DATABASE_URL to the Postgres session pooler connection string with URL-encoded password and SSL enabled. Only the worker needs DATABASE_URL.
3. Set CONTACT_EMAIL to a monitored contact for MusicBrainz. Search terms and artist/title lookups go to MusicBrainz. Artwork loads from Cover Art Archive or a manually entered URL.

## Google

1. Review [Drive terms](https://developers.google.com/workspace/drive/api/terms) and [scope eligibility](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). Use a dedicated account containing only authorized music. The readonly scope covers the account, even though STILL filters to one folder. Confirm any required Google review before use.
2. Enable Drive API in a Google Cloud project. Configure OAuth consent and add your account as a test user if in testing. Create a Desktop OAuth client. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Set DRIVE_FOLDER_ID to the final folder ID from its Drive URL. Keep it private.
3. For automated uploads, set AUTHORIZED_INBOX to a private absolute directory on the worker before authorization. Share the destination folder explicitly with the app through an approved Google file selection flow if required for drive.file access. STILL does not include a Picker. If folder write access fails, leave the inbox empty and place files in Drive manually.
4. Run `python -m venv .venv`, activate with `.venv\Scripts\Activate.ps1` on Windows or `source .venv/bin/activate` on Linux. Run `python -m pip install -r worker/requirements.txt`, then `python worker/authorize.py`. Approve in your browser. The script writes GOOGLE_REFRESH_TOKEN locally. Repeat after revocation or expiry. Reauthorize after changing scopes.
5. With a test audio file over 128 KiB run `python worker/probe.py`. Confirm three HTTP 206 results, exact byte ranges and usable latency. Compare API request counts and errors in Google Cloud metrics before and after. Follow [Google partial download guidance](https://developers.google.com/workspace/drive/api/guides/manage-downloads). Do not exhaust quota for testing.
6. Only after policy and direct tests pass, enable DRIVE_PLAYBACK=true in private staging. Test seeking and long tracks through the authenticated route. Check first-byte latency, 206 headers, request counts per play, function timeouts, egress and 403/429 responses. Keep production disabled if unsuitable. Replace app/storage.ts and worker storage operations before migrating to another backend.

## Hosts

Import the private repo into Vercel with the Next.js preset and Node 24. Set server variables from the template except DATABASE_URL and AUTHORIZED_INBOX. Use HTTPS and disable public previews. Sign in under Settings. On Android use Chrome's Install app menu when offered.

Run one persistent Python 3.12 service on a private VM with restart on failure, working directory set to the repository and command `python worker/main.py` using the virtual environment. Supply database, Google, folder, contact and optional inbox variables only. Capture stdout and stderr privately. Check for Cycle complete every five minutes plus processing time.

In Search request a missing MusicBrainz result. Check Song Requests for its number. To authorize a file, put a matching tagged file such as 12.mp3 for request 12 in the inbox. Use only files you have rights to store. The worker checks title and artist, uploads and indexes on the next scan. Review status in Song Requests and reload after Available. No audio is obtained from catalogue or artwork services.

