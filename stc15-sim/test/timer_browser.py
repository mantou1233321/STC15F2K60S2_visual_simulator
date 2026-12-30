"""Timer demo, interrupt statistics, rewind and clock output."""
from board_browser import (Path, ThreadingHTTPServer, SimpleHTTPRequestHandler, sync_playwright,
                           expect, threading, partial, sys)


def check(page,url):
    page.on('dialog',lambda d:d.accept())
    page.goto(url+'#timers')
    page.click('#part-U1 .chip-body')
    page.click('#irqPanel summary')
    expect(page.locator('#irqStats')).to_contain_text('Timer1 23')
    expect(page.locator('#irqStats')).to_contain_text('Timer2 5')
    expect(page.locator('#irqStats')).to_contain_text('INT0 5')
    expect(page.locator('#timerRows')).to_contain_text('P3.4')
    if '--capture' in sys.argv:
        page.mouse.move(1,1)
        page.screenshot(path='docs/timers.png')
    page.click('#btnStep')
    before=page.inner_text('#irqStats')
    page.click('#btnBackStep')
    page.click('#btnStep')
    assert before==page.inner_text('#irqStats')
    page.click('#btnReset')
    expect(page.locator('#irqStats')).to_contain_text('无')
    page.click('#btnRun')
    expect(page.locator('#irqStats')).to_contain_text('Timer2')
    page.click('#btnRun')
    page.click('#backBoard')
    page.click('#boardScope')
    page.select_option('#scopeRows select >> nth=0','U1.P3.4')
    page.click('#scopeFit')
    expect(page.locator('#scopeRows small').first).to_contain_text('2000 Hz')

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
        print('Timer checks passed')
