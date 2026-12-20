# STILL

Private single-owner music player. Use Node 24 and Python 3.12. Run `npm ci`, then `npm run dev` and open http://localhost:3000. No keys required for local playback.

Choose Add music, then play a row. Click the player title to expand it. The pencil edits tags, + adds to a named playlist, and the list icon appends to the queue. Queue arrows change order. Autoplay controls advancing at track end. Repeat one loops even with autoplay off. Browser storage can be evicted, so keep your originals. Changing origin or port creates a separate library.

## Milestones and verification

1. Database and boundaries. Run `npm test` for embedded PostgreSQL migration, duplicate rejection and simulated range forwarding. See ARCHITECTURE.md and DATABASE_SCHEMA.md.
2. Player. Run `npm run build`, then `npm start -- -H 127.0.0.1 -p 3140`. Run `node smoke.mjs` in another terminal with Chrome installed. This checks generated WAV playback, pause, restored queue and position, and mobile full-screen navigation. Restart the server after rebuilding.
3. Cloud and worker. See DEPLOYMENT.md and API_DOCUMENTATION.md. Run `python -m unittest discover -s worker` in the configured virtual environment for WAV parsing and invalid data.
4. Release pending. Verify live OAuth, Supabase, scanning, requests, artwork, quota and proxy behavior. Test Android installation, lock-screen controls, browser-specific codecs, shuffle, repeat, multi-track editing and long sessions before relying on them. The service worker has no offline cache.

## Current limits

Direct children of one folder only. Audio import reads whole files into memory. Cloud rows load in batches into browser memory. Requests show the newest 50. Playlist, queue and history remain device-local even after sign-out. No push notifications. Catalogue requests require sign-in. Artwork links may be missing or inaccurate. No licensed third-party download provider is configured. Only the optional authorized inbox can supply missing audio automatically. No public deployment has been made.

The generated landscape and icons are bundled. Regenerate with art.py using Pillow if desired.

#test
