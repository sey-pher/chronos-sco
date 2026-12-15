"""Dashboard entry, both matched policies, downloaded receipts and error handling."""
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import sys
from threading import Thread
from urllib.parse import urlsplit

ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'review'),str(ROOT/'sam')]
from browser import DATA, PREFIX, Replay
from audit import SnapshotReader
from dispatch_receipt import check_inventory,verify
from playwright.sync_api import sync_playwright


class DispatchReplay(Replay):
    def do_GET(self):
        path=urlsplit(self.path).path
        if path.startswith(PREFIX+'dispatch-receipt/'):
            rule=path.rsplit('/',1)[1]
            if rule not in ('inclusive','strict'):
                self.send_error(404)
                return
            p=ROOT/'web/dispatch'/(rule+'.json')
            if not check_inventory(self.server.reader,DATA,p,rule):
                self.send_error(409)
                return
            self.send_response(200)
            self.send_header('Content-Type','application/json')
            self.end_headers()
            self.wfile.write(p.read_bytes())
        else:
            super().do_GET()


@contextmanager
def origin(native):
    if native:
        yield 'http://127.0.0.1:53181'
        return
    server=ThreadingHTTPServer(('127.0.0.1',0),DispatchReplay)
    server.reader=SnapshotReader(DATA)
    thread=Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try: yield 'http://127.0.0.1:'+str(server.server_port)
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def run(output,native):
    output.mkdir(exist_ok=True,parents=True)
    with origin(native) as host,sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
        for width in (1140,390):
            opts={'viewport':{'width':width,'height':900},'accept_downloads':True}
            if native: opts['http_credentials']={'username':'ScoReader','password':os.environ['CHRONOS_READER_PASSWORD']}
            page=browser.new_page(**opts)
            requests=[]
            page.on('request',lambda req:requests.append(req.method))
            assert page.goto(host+PREFIX+'dashboard').ok
            page.get_by_role('link',name='Compare a receipt with RushProof').click()
            for rule,ready,risk in [('strict',133,22),('inclusive',146,57)]:
                if rule!='strict': page.select_option('#rule',rule)
                page.get_by_text(str(ready),exact=True).first.wait_for()
                assert page.locator('#ready').inner_text()==str(ready)
                assert page.locator('#risk').inner_text()==str(risk)
                assert page.locator('#protected').inner_text()=='96'
                assert ('current SCO stock matched' if native else 'official CSV replay') in page.locator('#status').inner_text()
                with page.expect_download() as d:
                    page.locator('#download').click()
                data=d.value.path().read_bytes()
                assert data==(ROOT/'web/dispatch'/(rule+'.json')).read_bytes()
                verify(json.loads(data))
            assert '88d49e60-f509-49e8-9c14-3888a1219807' in page.locator('#trade').inner_text()
            page.get_by_text('Inspect one protected reservation').click()
            assert 'units from lot' in page.locator('#line').inner_text()
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.screenshot(path=str(output/f'comparison-{width}.png'),full_page=True)
            if not native:
                page.route('**/dispatch-receipt/strict',lambda route:route.fulfill(status=200,body='{}'))
                page.select_option('#rule','strict')
                page.get_by_text('Unable to verify this receipt.',exact=False).wait_for()
                assert page.locator('#result').is_hidden()
            assert set(requests)=={'GET'}
            page.close()
            print(f'PASS {width}px dashboard, both rules, 96 locks, lost ID, both byte-identical downloads, read-only HTTP.')
        browser.close()


if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument('--output',required=True,type=Path)
    p.add_argument('--native-loopback',action='store_true')
    args=p.parse_args()
    run(args.output,args.native_loopback)
