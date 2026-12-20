from pathlib import Path
import json, webbrowser, threading, runpy
from http.server import BaseHTTPRequestHandler,HTTPServer
from dotenv import set_key
p,=list((Path.home()/'Downloads').glob('client_secret*json'))
c=json.loads(p.read_text())['installed']
assert c['project_id']=='still-518306'
for k in ['client_id','client_secret']:
    set_key('.env.local','GOOGLE_'+k.upper(),c[k],quote_mode='never')
p.rename(Path('desktop-client.private.json'))
class Launch:
    def open(self,url,*args,**kwargs):
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(302)
                self.send_header('Location',url+'&login_hint=aashishkamal2505%40gmail.com')
                self.end_headers()
        server=HTTPServer(('127.0.0.1',34916),Handler)
        threading.Thread(target=server.handle_request,daemon=True).start()
        print('Ready http://127.0.0.1:34916/',flush=True)
        return True
webbrowser.register('still',None,Launch(),preferred=True)
exec(Path('worker/authorize.py').read_text(encoding='utf-8-sig').replace('port=0,','port=0, authorization_prompt_message=None, timeout_seconds=600,'))
