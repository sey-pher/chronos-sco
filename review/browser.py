"""Exercise dashboard -> engine on loopback from Chromium, with replay or native SCO."""
import argparse
import csv
from hashlib import sha256
from contextlib import contextmanager
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import shutil
from threading import Thread
from time import monotonic
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from audit import ROOT, SnapshotReader, r

PREFIX = '/api/chronos-sco/v1/'
DATA = ROOT/'sam/crunchco.zip'


class Replay(BaseHTTPRequestHandler):
    def do_GET(self):
        uri = urlsplit(self.path).path
        if not uri.startswith(PREFIX):
            self.send_error(404)
            return
        resource = uri[len(PREFIX):]
        if resource == 'resilience-preview':
            obj = json.loads(r.response(self.server.reader, DATA))
            obj['inventory_source'] = 'Official CSV replay'
            data = json.dumps(obj).encode()
            mime = 'application/json'
        else:
            filename = 'dashboard.html' if resource == 'dashboard' else resource
            asset = ROOT/'web'/filename
            if not filename or '/' in filename or not asset.is_file():
                self.send_error(404)
                return
            data = asset.read_bytes()
            mime = mimetypes.guess_type(filename)[0] or 'application/octet-stream'
        self.send_response(200)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


@contextmanager
def replay():
    server = ThreadingHTTPServer(('127.0.0.1',0),Replay)
    server.reader = SnapshotReader(DATA)
    thread = Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}', server.reader
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def visit(origin, output, replay_reader=None):
    output.mkdir(parents=True,exist_ok=True)
    native = replay_reader is None
    expected_source = 'SC_Data.ProductInventory' if native else 'Official CSV replay'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        for width in (1140,390):
            options = {'viewport': {'width':width,'height':900}}
            if native:
                options['http_credentials'] = {'username':'ScoReader','password':os.environ['CHRONOS_READER_PASSWORD']}
            context = browser.new_context(**options)
            if native:
                anonymous = pw.request.new_context()
                try:
                    assert anonymous.get(origin+PREFIX+'dashboard').status == 401
                finally:
                    anonymous.dispose()
            page = context.new_page()
            methods = []
            page.on('request',lambda request: methods.append(request.method))
            t = monotonic()
            assert page.goto(origin+PREFIX+'dashboard').ok
            with page.expect_response(lambda resp: resp.url.endswith('/resilience-preview')) as waiter:
                page.get_by_role('link',name='Open Resilience Engine').click()
            assert waiter.value.ok
            payload = waiter.value.json()
            assert payload['inventory_source'] == expected_source
            assert payload['stock_sha256'] == 'f204047716bb05fa7c88c54e7dfa0608fb18b7dd3611159c895a1d3f54ec08b8'
            if native:
                reread = context.request.get(origin+PREFIX+'resilience-preview')
                assert reread.ok and reread.json() == payload
            assert payload['policies']['optimized']['stable'] == 330
            page.locator('#result').wait_for(state='visible')
            assert page.locator('#stable').inner_text() == '330 / 400'
            assert page.locator('#urgent').inner_text() == '25 / 25'
            assert page.locator('#cost').inner_text() == '0'
            for i in (7,0,8,9,10):
                page.select_option('#world',str(i))
                rows = page.locator('#rows tr').all()
                assert len(rows) == 4
                for row, name in zip(rows, ('optimized','v3','fefo','nominal')):
                    vals = row.locator('td').all_text_contents()
                    p = payload['policies'][name]
                    assert vals == list(map(str,[p['counts'][i] if i<8 else p['reserved'][i-8],25,p['stable']]))
            with page.expect_download() as event:
                page.get_by_role('link',name='Download packing priority (CSV)').click()
            with event.value.path().open() as stream:
                priority = list(csv.DictReader(stream))
            assert len(priority) == 400 and sum(row['ready_in_all_design_cases']=='true' for row in priority) == 330
            assert {row['order_id'] for row in priority if row['protected_urgent']=='true'} == set(payload['urgent_ids'])
            digest = sha256(('\n'.join(row['order_id'] for row in priority)+'\n').encode()).hexdigest()
            assert digest == payload['policies']['optimized']['priority_sha256']
            page.get_by_text('Inspect the decision and its assumptions',exact=True).click()
            page.get_by_text('Protected order IDs',exact=True).click()
            assert page.locator('#urgent-ids li').all_text_contents() == payload['urgent_ids']
            assert payload['added_example'] in page.locator('#trace').inner_text()
            assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
            page.get_by_text('Inspect the decision and its assumptions',exact=True).click()
            page.screenshot(path=str(output/f'engine-{width}.png'), full_page=True)
            assert set(methods) == {'GET'}
            print(f'PASS {width}px dashboard -> engine, design and reserved outcomes, urgent IDs, fixed-priority CSV hash, source and fit; {monotonic()-t:.2f}s automated warm path; {expected_source}.')
            if not native:
                page.route('**/resilience-preview', lambda route: route.fulfill(status=503,body='unavailable'))
                page.reload()
                page.get_by_text('Comparison unavailable.',exact=False).wait_for()
                assert page.locator('#result').is_hidden()
            context.close()
        browser.close()
    if replay_reader:
        assert replay_reader.calls == 2
        print('PASS one stock read per viewport; scenario changes reused the same decision; failure clears the result.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--native-loopback', action='store_true')
    args = parser.parse_args()
    if args.native_loopback:
        visit('http://127.0.0.1:53181', args.output)
    else:
        with replay() as (url, reader):
            visit(url,args.output,reader)
