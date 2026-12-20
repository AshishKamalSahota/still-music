import sys,hashlib
from pathlib import Path
exec(Path('worker/probe.py').read_text(encoding='utf-8-sig').split('rows =')[0])
p=Path('STILL-upload-check.wav')
digest=hashlib.md5(p.read_bytes()).hexdigest()
rows=drive.files().list(q=f"'{e['DRIVE_FOLDER_ID']}' in parents and name='{p.name}' and trashed=false",fields='files(id,md5Checksum,isAppAuthorized)').execute()['files']
print('test copies',len(rows))
if sys.argv[-1]=='clean' and len(rows)==1 and rows[0]['md5Checksum']==digest and rows[0]['isAppAuthorized']:
 print(drive.files().update(fileId=rows[0]['id'],body={'trashed':True},fields='trashed').execute())
 Path('.still-scan').touch()
