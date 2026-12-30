"""Digital parts, wiring, cascade and round-trip checks."""
from board_browser import (Path, ThreadingHTTPServer, SimpleHTTPRequestHandler, sync_playwright,
                           expect, threading, partial, sys)


def check(page,url):
    page.on('dialog',lambda d:d.accept())
    page.goto(url+'#gates')
    def level(id,value):
        expect(page.locator('#logic-'+id)).to_have_text(str(value))
    level('XOR1',1)
    level('AND1',0)
    page.click('#part-TOGGLE2 .outline')
    level('XOR1',0)
    level('AND1',1)
    expect(page.locator('#led-D1 g').nth(6).locator('circle')).to_have_attribute('fill','#6dfdbb')
    page.click('#digitalLibrary summary')
    if '--capture' in sys.argv:
        page.mouse.move(0,0)
        page.evaluate('window.scrollTo(0,0)')
        page.screenshot(path='docs/gates.png')
    page.click('#boardRun')
    page.click('[data-add="not"]')
    page.click('#part-NOT1 [data-socket="0"]')
    page.click('#part-XOR1 [data-socket="out"]')
    level('NOT1',1)
    page.click('#part-TOGGLE1 .outline')
    level('NOT1',0)
    page.click('#part-NOT1 [data-socket="out"]')
    page.click('#part-U1 [data-terminal="P1.2"]')
    expect(page.locator('[data-line="NOT1"]')).to_have_attribute('data-level','0')
    page.click('#part-XOR1 [data-socket="0"]')
    page.click('#part-NOT1 [data-socket="out"]')
    expect(page.locator('#boardHint')).to_contain_text('反馈环')
    with page.expect_download() as file:
        page.click('#projectSave')
    page.click('#boardDemo')
    page.set_input_files('#projectFile',file.value.path())
    level('NOT1',0)
    page.click('#part-TOGGLE1 .outline')
    level('NOT1',1)
    page.select_option('#partSelect','NOT1')
    page.click('#removePart')
    expect(page.locator('#part-NOT1')).to_have_count(0)
    for kind in ('and3','or3','nand','nor','or','xnor','buf','tri','mux','clock','dff','tff','probe'):
        page.click('[data-add="'+kind+'"]')
        expect(page.locator('#logic-'+kind.upper()+'1')).to_have_count(1)
    page.click('#boardStep')
    page.click('#boardBack')
    page.click('#boardReset')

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
        print('Digital checks passed')
