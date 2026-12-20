# HTTP API

Same-origin /api routes. POST JSON with a matching Origin. Session cookies are HTTP-only. Successful writes return JSON true. Errors use plain text. No browser receives the service key.

| Method | Query | Input or result |
|---|---|---|
| GET | ?session | Owner signed in boolean |
| POST | ?login | email and password |
| POST | ?logout | Clear session cookies |
| GET | ?tracks=0 | Offset, 50 newest rows per page |
| GET | ?audio=ID | Indexed Drive ID, optional single Range header. Disabled by default |
| GET | ?search=TEXT | MusicBrainz recording results after library miss |
| POST | ?request | title, artist, album, source |
| GET | ?requests | Latest 50 requests |
| POST | ?edit | id, title, artist, album, genre, year, art |

Only session and authentication calls are public. Missing configuration returns 503 for protected operations. Unauthenticated requests return 401. Duplicate requests return 400. Catalogue throttling returns 429. Search rate limiting is per server instance. Coordinate a shared limiter before scaling beyond one owner.
