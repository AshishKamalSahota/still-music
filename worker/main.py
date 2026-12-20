import base64
import io
import json
import logging
import os
from pathlib import Path
import re
import sys
import time

from dotenv import load_dotenv
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload
import mutagen
import psycopg
import requests

load_dotenv(".env.local")
env = os.environ
formats = {".mp3", ".wav", ".m4a", ".aac", ".flac"}
log = logging.getLogger("still")


def _tag_value(value):
    if value is None:
        return ""
    if isinstance(value, (list, tuple)):
        return _tag_value(value[0]) if value else ""
    text = getattr(value, "text", None)
    if text:
        return _tag_value(text[0])
    return str(value)


def metadata(stream, name):
    raw = mutagen.File(stream)
    stream.seek(0)
    tags = mutagen.File(stream, easy=True)
    if raw is None:
        raise ValueError("Unsupported audio")
    raw_tags = getattr(raw, "tags", None) or {}
    id3_fallbacks = {
        "title": ("TIT2",),
        "artist": ("TPE1", "TPE2"),
        "album": ("TALB",),
        "genre": ("TCON",),
        "date": ("TDRC", "TYER"),
    }

    def read(key, fallback=""):
        easy_val = _tag_value((tags or {}).get(key))
        if easy_val:
            return easy_val
        for frame in id3_fallbacks.get(key, ()):
            frame_val = _tag_value(raw_tags.get(frame))
            if frame_val:
                return frame_val
        return fallback

    pictures = getattr(raw, "pictures", None) or []
    art = pictures[0].data if pictures and getattr(pictures[0], "data", None) else None
    for key, value in raw_tags.items():
        if str(key).startswith("APIC") and hasattr(value, "data"):
            art = value.data
        if key == "covr" and value:
            art = bytes(value[0])
    image = None
    if art and len(art) < 250000:
        mime = "png" if art.startswith(b"\x89PNG") else "jpeg"
        image = f"data:image/{mime};base64," + base64.b64encode(art).decode()
    length = float(getattr(getattr(raw, "info", None), "length", 0) or 0)
    return (
        read("title", Path(name).stem),
        read("artist", "Unknown artist"),
        read("album"),
        read("genre"),
        read("date"),
        image,
        length,
    )


def artwork(title, artist, album, genre, year, art, duration):
    if not art and artist != "Unknown artist" and env.get("CONTACT_EMAIL"):
        try:
            time.sleep(1.2)
            clean = lambda s: re.sub(r'[^\w ]', ' ', s)
            query = f'recording:"{clean(title)}" AND artist:"{clean(artist)}"'
            response = requests.get("https://musicbrainz.org/ws/2/recording/",
                headers={"User-Agent": "STILL/1.0 (" + env["CONTACT_EMAIL"] + ")"},
                params={"query": query, "fmt": "json", "limit": 1}, timeout=12)
            response.raise_for_status()
            for row in response.json()["recordings"]:
                if row["score"] >= 95 and row.get("releases"):
                    release = row["releases"][0]
                    album = album or release["title"]
                    year = year or row.get("first-release-date", "")
                    art = "https://coverartarchive.org/release/" + release["id"] + "/front-250"
        except Exception as error:
            log.warning("Artwork lookup failed %s", type(error).__name__)
    return title, artist, album, genre, year, art, duration


def scan(db, files, folder):
    token = None
    seen = set()
    while True:
        page = files.list(q=f"'{folder}' in parents and trashed=false",
            fields="nextPageToken,files(id,name,md5Checksum)", pageToken=token,
            pageSize=500).execute(num_retries=4)
        for item in page["files"]:
            key, name = item["id"], item["name"]
            if Path(name).suffix.lower() not in formats or not item.get("md5Checksum"):
                continue
            seen.add(key)
            digest = item["md5Checksum"]
            if db.execute("select 1 from tracks where digest=%s", (digest,)).fetchone():
                continue
            try:
                data = files.get_media(fileId=key).execute(num_retries=4)
                fields = artwork(*metadata(io.BytesIO(data), name))
                if db.execute("select 1 from tracks where lower(title)=lower(%s) and lower(artist)=lower(%s)", fields[:2]).fetchone():
                    log.info("Possible metadata duplicate %s", key)
                with db.transaction():
                    db.execute("delete from tracks where id=%s", (key,))
                    db.execute("""insert into tracks(id,digest,title,artist,album,genre,year,art,duration)
                        values(%s,%s,%s,%s,%s,%s,%s,%s,%s)""", (key, digest, *fields))
                log.info("Indexed %s", key)
            except Exception as error:
                log.warning("Retry next scan %s %s", key, type(error).__name__)
        token = page.get("nextPageToken")
        if not token:
            break
    db.execute("delete from tracks where not(id=any(%s::text[]))", (list(seen),))


def process(db, files, folder):
    db.execute("""update requests r set status='Available' where status!='Available'
        and exists(select 1 from tracks t where lower(t.artist)=lower(r.artist)
        and lower(t.title)=lower(r.title))""")
    for key, title, artist in db.execute("select id,title,artist from requests where status not in ('Available','Uploaded')").fetchall():
        status = "Needs authorized file"
        if env.get("AUTHORIZED_INBOX"):
            for path in Path(env["AUTHORIZED_INBOX"]).iterdir():
                if path.is_symlink() or path.suffix.lower() not in formats or path.stem != str(key):
                    continue
                with path.open("rb") as f:
                    tags = metadata(f, path.name)
                if tuple(x.casefold() for x in tags[:2]) != (title.casefold(), artist.casefold()):
                    status = "Check file tags"
                    continue
                existing = files.list(q=f"'{folder}' in parents and trashed=false and appProperties has {{ key='request' and value='{key}' }}").execute(num_retries=3)
                if not existing["files"]:
                    files.create(body={"name": path.name, "parents": [folder],
                        "appProperties": {"request": str(key)}},
                        media_body=MediaFileUpload(str(path), resumable=True)).execute(num_retries=3)
                status = "Uploaded"
                break
        db.execute("update requests set status=%s where id=%s and status<>%s", (status,key,status))
        log.info("Request %s %s", key, status)


def upsert_payload(db, payload):
    key = payload["id"]
    digest = payload["digest"]
    fields = (
        payload.get("title") or key,
        payload.get("artist") or "Unknown artist",
        payload.get("album") or "",
        payload.get("genre") or "",
        payload.get("year") or "",
        payload.get("art") or None,
        float(payload.get("duration") or 0),
    )
    if not fields[5] and fields[1] != "Unknown artist" and env.get("CONTACT_EMAIL"):
        fields = artwork(*fields)
    with db.transaction():
        db.execute("delete from tracks where id=%s or digest=%s", (key, digest))
        db.execute(
            """insert into tracks(id,digest,title,artist,album,genre,year,art,duration)
               values(%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (key, digest, *fields),
        )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if "--upsert-stdin" in sys.argv:
        payload = json.load(sys.stdin)
        with psycopg.connect(env["DATABASE_URL"], autocommit=True) as db:
            upsert_payload(db, payload)
        sys.exit(0)
    folder = env["DRIVE_FOLDER_ID"]
    if not re.fullmatch(r"[\w-]+", folder):
        raise ValueError("Invalid folder ID")
    credentials = Credentials(None, refresh_token=env["GOOGLE_REFRESH_TOKEN"],
        token_uri="https://oauth2.googleapis.com/token", client_id=env["GOOGLE_CLIENT_ID"],
        client_secret=env["GOOGLE_CLIENT_SECRET"])
    if "--once" in sys.argv:
        files = build("drive", "v3", credentials=credentials).files()
        with psycopg.connect(env["DATABASE_URL"], autocommit=True) as db:
            scan(db, files, folder)
            process(db, files, folder)
        Path(".still-scan").unlink(missing_ok=True)
        log.info("Single scan complete")
        sys.exit(0)
    delay = 15
    while True:
        try:
            files = build("drive", "v3", credentials=credentials).files()
            with psycopg.connect(env["DATABASE_URL"], autocommit=True) as db:
                scan(db, files, folder)
                process(db, files, folder)
            log.info("Cycle complete")
            delay = 15
            for _ in range(150):
                time.sleep(2)
                if Path(".still-scan").exists():
                    Path(".still-scan").unlink(missing_ok=True)
                    break
        except Exception as error:
            log.error("Cycle failed %s, retry in %ds", type(error).__name__, delay)
            time.sleep(delay)
            delay = min(600, delay*2)
