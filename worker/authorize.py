"""Run once on a trusted desktop. Keep the resulting .env.local private."""
from pathlib import Path
import os
from google_auth_oauthlib.flow import InstalledAppFlow
from dotenv import load_dotenv, set_key

load_dotenv(".env.local")
config = {"installed": {
    "client_id": os.environ["GOOGLE_CLIENT_ID"],
    "client_secret": os.environ["GOOGLE_CLIENT_SECRET"],
    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
    "token_uri": "https://oauth2.googleapis.com/token",
    "redirect_uris": ["http://localhost"]
}}
scopes = ["https://www.googleapis.com/auth/drive.readonly"]
if os.getenv("AUTHORIZED_INBOX") or "--upload" in __import__("sys").argv:
    scopes.append("https://www.googleapis.com/auth/drive.file")
flow = InstalledAppFlow.from_client_config(config, scopes)
credentials = flow.run_local_server(port=0, prompt="consent", access_type="offline")
if not credentials.refresh_token:
    raise RuntimeError("Offline access was not granted")
if not set(scopes).issubset(credentials.granted_scopes or credentials.scopes):
    raise RuntimeError("Missing requested permissions")
from google.auth.transport.requests import AuthorizedSession
session = AuthorizedSession(credentials)
folder = os.environ["DRIVE_FOLDER_ID"]
response = session.get(f"https://www.googleapis.com/drive/v3/files/{folder}",
    params={"fields":"id,trashed,capabilities(canAddChildren)"}, timeout=20)
response.raise_for_status()
target = response.json()
if target["trashed"] or (len(scopes)>1 and not target["capabilities"]["canAddChildren"]):
    raise RuntimeError("Check destination folder permissions")
set_key(".env.local", "GOOGLE_REFRESH_TOKEN", credentials.refresh_token, quote_mode="never")
set_key(".env.local", "DRIVE_UPLOAD", str(len(scopes)>1).lower(), quote_mode="never")
print("Verified folder and saved permissions")
