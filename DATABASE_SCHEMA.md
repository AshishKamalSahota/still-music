# Database

Apply migrations/001.sql once in a new Supabase project. Both tables use row-level security with owner-only authenticated access and a restricted still_worker role after migration 002. See DEPLOYMENT.md. Dedicate this database to one owner.

- tracks uses the Drive file ID as its primary key. The unique Drive MD5 checksum suppresses identical content. It is a deduplication hint only. Matching artist and title pairs are logged for review. A changed file triggers re-indexing and replaces corrections. Missing IDs are pruned after a complete folder listing.
- requests uses an identity key, unique MusicBrainz source and unique normalized artist/title. Status moves from Pending to Needs authorized file, Check file tags or Uploaded, then Available after a matching index entry. An uploaded file that fails indexing needs operator review.

IndexedDB holds the device files and track records. Local storage holds the current ID, seconds, history, playlists, volume and mode preferences. Clearing site data removes these.

