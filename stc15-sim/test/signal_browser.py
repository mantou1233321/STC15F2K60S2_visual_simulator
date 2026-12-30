"""Signals, wiring, cascade and round-trip checks."""
from board_browser import (Path, ThreadingHTTPServer, SimpleHTTPRequestHandler, sync_playwright,
                           expect, threading, partial, sys)


def check(page,url):
    page.on('dialog',lambda d:d.accept())
    page.goto(url+'#signals')
    expect(page.locator('#scope')).to_be_visible()
    def row(i):return page.locator('#scopeRows small').nth(i)
    expect(row(0)).to_contain_text('1000 Hz · 25%')
    expect(row(1)).to_contain_text('500 Hz · 50%')
    if '--capture' in sys.argv:
        page.mouse.move(0,0)
        page.screenshot(path='docs/signals.png')
    page.click('#scopeGPIO')
    expect(page.locator('#scopeRows select').first).to_have_value('U1.P3.1')
    page.click('#scopeSignals')
    expect(page.locator('#scopeRows select').first).to_have_value('GEN1')
    page.click('#scopeClose')
    page.fill('#generator [name=rate]','2000')
    page.fill('#generator [name=duty]','40')
    page.click('#generator [type=submit]')
    page.click('#boardScope')
    page.click('#arm')
    page.click('#scopeRun')
    expect(page.locator('#scopeStatus')).to_contain_text('已触发')
    page.click('#scopeRun')
    page.click('#freeze')
    expect(row(0)).to_contain_text('2000 Hz · 40%')
    with page.expect_download() as file:
        page.click('#scopecsv')
    assert 'GEN1,TFF1,U1.P1.0,U1.P1.1' in file.value.path().read_text()
    page.click('#scopeClose')
    page.select_option('#generator [name=mode]','bits')
    page.fill('#generator [name=bits]','101001')
    page.click('#generator [type=submit]')
    with page.expect_download() as file:
        page.click('#projectSave')
    page.click('#boardDemo')
    page.set_input_files('#projectFile',file.value.path())
    page.select_option('#partSelect','GEN1')
    expect(page.locator('#generator [name=bits]')).to_have_value('101001')
    page.click('#addGenerator')
    expect(page.locator('#part-GEN2')).to_be_visible()
    page.select_option('#generator [name=mode]','burst')
    page.fill('#generator [name=count]','3')
    page.click('#generator [type=submit]')
    page.click('#generator [type=button]')
    expect(page.locator('#scopeRows select').first).to_have_value('GEN2')

if __name__=='__main__':
    handler=partial(SimpleHTTPRequestHandler,directory=str(Path(__file__).resolve().parents[1]))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(executable_path=sys.argv[1] if len(sys.argv)>1 else None)
        page=browser.new_page(viewport={'width':1520,'height':1000},color_scheme='dark')
        page.set_default_timeout(8000)
        errors=[]
        page.on('pageerror',lambda e:(errors.append(e),print(e,flush=True)))
        try:
            check(page,f'http://127.0.0.1:{server.server_port}/')
            assert not errors, errors
        finally:
            browser.close()
            server.shutdown()
        print('Signal checks passed')
