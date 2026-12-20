from pathlib import Path
import json, webbrowser, threading, runpy
from http.server import BaseHTTPRequestHandler,HTTPServer
from dotenv import set_key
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
exec(Path('worker/authorize.py').read_text(encoding='utf-8-sig').replace('port=0,','port=0, authorization_prompt_message=None, timeout_seconds=1200,'))

