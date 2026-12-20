from pathlib import Path
exec(Path('worker/probe.py').read_text(encoding='utf-8-sig').split('rows =')[0])
import psycopg
rows=drive.files().list(q=f"'{e['DRIVE_FOLDER_ID']}' in parents and trashed=false",fields='files(id,name,size,md5Checksum,mimeType)').execute()['files']
db=psycopg.connect(e['DATABASE_URL'])
for x in rows:print(x['name'],x.get('size'),x['mimeType'],db.execute('select title,id=%s from tracks where digest=%s',(x['id'],x.get('md5Checksum'))).fetchall())
print(db.execute('select title,duration from tracks').fetchall())
