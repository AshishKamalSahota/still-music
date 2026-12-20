"""Bounded read-only test against one authorized Drive audio file."""
import os
import time
from dotenv import load_dotenv
from google.oauth2.credentials import Credentials
from google.auth.transport.requests import AuthorizedSession
from googleapiclient.discovery import build

load_dotenv(".env.local")
e = os.environ
creds = Credentials(None, refresh_token=e["GOOGLE_REFRESH_TOKEN"],
    token_uri="https://oauth2.googleapis.com/token", client_id=e["GOOGLE_CLIENT_ID"],
    client_secret=e["GOOGLE_CLIENT_SECRET"])
drive = build("drive", "v3", credentials=creds)
rows = drive.files().list(q=f"'{e['DRIVE_FOLDER_ID']}' in parents and trashed=false and mimeType contains 'audio/'",
    fields="files(id,size)",pageSize=20).execute()["files"]
file = next(x for x in rows if int(x.get("size",0)) > 131072)
session = AuthorizedSession(creds)
for offset in [0, int(file["size"])//2, 0]:
    start = time.monotonic()
    with session.get("https://www.googleapis.com/drive/v3/files/"+file["id"]+"?alt=media",
        headers={"Range": f"bytes={offset}-{offset+65535}"},stream=True,timeout=20) as r:
        print(r.status_code, r.headers.get("Content-Range"), "headers ms", round(1000*(time.monotonic()-start)))
        if r.status_code != 206 or r.headers.get("Content-Range") != f"bytes {offset}-{offset+65535}/{file['size']}":
            raise RuntimeError("Unexpected range response. Review quota and permissions.")
        if len(r.content) != 65536:
            raise RuntimeError("Incomplete range")
        print("total ms",round(1000*(time.monotonic()-start)))
