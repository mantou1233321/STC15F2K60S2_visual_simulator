"""Offline debugger, reverse execution, cross-chip breakpoints and analyzer."""
from board_browser import (Path, ThreadingHTTPServer, SimpleHTTPRequestHandler, sync_playwright,
                           expect, threading, partial, sys)


def check(page,url):
    page.on('dialog',lambda d:d.accept())
    page.goto(url)
    steps=lambda:page.evaluate('STC.ui.state.cpu.steps')
    page.click('#boardReset')
    page.click('#boardStep')
    page.click('#boardBack')
    expect(page.locator('#boardTime')).to_contain_text('0.0000')
    page.click('#part-U1 .chip-body')
    page.click('#btnStep')
    assert steps()==1
    page.click('#btnBackStep')
    assert steps()==0
    page.click('#editMode')
    page.fill('#source','MOV A,#0\nINC A\nCPL P1.0\nSJMP 2')
    page.click('#btnAsm')
    row=page.locator('#listing [data-a="3"] .col-addr')
    row.click()
    expect(row).to_have_attribute('aria-pressed','true')
    page.select_option('#speed','auto')
    page.click('#btnRun')
    expect(page.locator('#runStatus')).to_contain_text('命中断点')
    assert page.evaluate('STC.ui.state.cpu.getA()')==1
    assert page.evaluate('STC.ui.state.cpu.pc')==3
    page.click('#btnRun')
    expect(page.locator('#runStatus')).to_contain_text('命中断点')
    assert page.evaluate('STC.ui.state.cpu.getA()')==2
    page.keyboard.press('Shift+F8')
    assert page.evaluate('STC.ui.state.cpu.getA()')==1
    page.click('#backBoard')
    page.click('#part-U2 .chip-body')
    page.click('#btnRun')
    expect(page.locator('#runStatus')).to_contain_text('U1')
    page.click('#backBoard')
    page.click('#part-U1 .chip-body')
    page.click('#breakCount')
    page.click('#btnScope')
    page.select_option('#triggerPin','U1.P1.0')
    page.click('#arm')
    page.click('#scopeRun')
    expect(page.locator('#scopeStatus')).to_contain_text('已触发')
    page.click('#scopeRun')
    page.click('#freeze')
    page.click('#scopeFit')
    page.click('#scopeRows svg >> nth=0',position={'x':120,'y':12})
    expect(page.locator('#scopeDelta')).to_contain_text('Δ')
    for ext in ['csv','vcd']:
        with page.expect_download() as file:
            page.click('#scope'+ext)
        content=file.value.path().read_text()
        assert ('U1.P1.0' if ext=='csv' else '$enddefinitions') in content
    page.click('#scopeClose')
    before=steps()
    page.click('#btnBackStep')
    assert steps()==before-1
    page.click('#backBoard')
    page.click('#boardDemo')
    page.click('#boardScope')
    page.select_option('#protocol','uart')
    expect(page.locator('#scopeDecode')).to_contain_text('0x')
    page.click('#scopeClose')
    page.click('#solo')
    page.click('#editMode')
    page.fill('#source','MOV A,#42H\nINC A\nSJMP $')
    page.click('#btnAsm')
    page.click('#editMode')
    page.click('#gutter div >> nth=1')
    page.click('#runMode')
    page.click('#btnRun')
    expect(page.locator('#runStatus')).to_contain_text('命中断点')
    assert steps()==1
    page.click('#btnBackStep')
    assert steps()==0 and page.evaluate('STC.ui.state.cpu.getA()')==0

if __name__=='__main__':
    handler=partial(SimpleHTTPRequestHandler,directory=str(Path(__file__).resolve().parents[1]))
    with ThreadingHTTPServer(('127.0.0.1',0),handler) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(executable_path=sys.argv[1] if len(sys.argv)>1 else None)
        page=browser.new_page()
        page.set_default_timeout(15000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(e))
        try:
            check(page,f'http://127.0.0.1:{server.server_port}/')
            assert not errors, errors
        finally:
            browser.close()
            server.shutdown()
        print('Debug checks passed')
