"""Exercise both sides of the shared transport against a running dual-chip board."""
import json
from board_browser import Path, ThreadingHTTPServer, SimpleHTTPRequestHandler, sync_playwright, expect, threading, partial, sys


def check(page, url):
    page.goto(url)
    page.on('dialog', lambda d: d.accept())
    options = lambda selector: page.locator(selector+' option').all_text_contents()
    assert options('#boardSpeed') == options('#speed')
    assert len(options('#speed')) >= 14
    page.select_option('#boardSpeed','1')
    page.click('#boardReset')
    page.click('#boardRun')
    page.click('#part-U1 .chip-body')
    expect(page.locator('#speed')).to_have_value('1')
    expect(page.locator('#runStatus')).to_contain_text('运行中')
    steps = lambda: page.evaluate('STC.ui.state.cpu.steps')
    first = steps()
    page.wait_for_function('n=>STC.ui.state.cpu.steps>n',arg=first)
    assert steps()==first+1
    assert page.evaluate("parseInt(document.querySelector('.listing-row.ispc').dataset.a,16)===STC.ui.state.cpu.pc")
    page.wait_for_timeout(280)
    assert steps()==first+1
    page.select_option('#speed','5')
    page.wait_for_function('n=>STC.ui.state.cpu.steps>=n+3',arg=first)
    page.click('#editMode')
    before=steps()
    page.wait_for_function('n=>STC.ui.state.cpu.steps>n',arg=before)
    page.click('#runMode')
    page.click('#backBoard')
    expect(page.locator('#boardState')).to_have_text('运行中')
    expect(page.locator('#boardSpeed')).to_have_value('5')
    t=page.inner_text('#boardTime')
    expect(page.locator('#boardTime')).not_to_have_text(t)
    page.click('#part-U2 .chip-body')
    assert steps()>0
    page.click('#btnRun')
    paused=steps()
    page.click('#backBoard')
    expect(page.locator('#boardState')).to_have_text('已暂停')
    page.click('#part-U2 .chip-body')
    assert steps()==paused
    page.select_option('#speed','300000')
    page.click('#btnRun')
    page.wait_for_function('n=>STC.ui.state.cpu.steps>n+1000',arg=paused)
    page.click('#backBoard')
    expect(page.locator('#boardState')).to_have_text('运行中')
    expect(page.locator('#boardSpeed')).to_have_value('300000')
    page.click('#boardRun')
    with page.expect_download() as data:
        page.click('#projectSave')
    page.select_option('#boardSpeed','0.5')
    page.set_input_files('#projectFile',data.value.path())
    expect(page.locator('#boardSpeed')).to_have_value('300000')
    old=json.loads(data.value.path().read_text())
    old['speed']='600'
    page.set_input_files('#projectFile',dict(name='legacy.json',mimeType='application/json',buffer=json.dumps(old).encode()))
    expect(page.locator('#boardSpeed')).to_have_value('30000')
    page.select_option('#boardSpeed','auto')
    page.click('#boardRun')
    page.click('#part-U1 .chip-body')
    before=steps()
    page.wait_for_function('n=>STC.ui.state.cpu.steps>n+1000',arg=before)
    page.select_option('#speed','0.5')
    page.wait_for_timeout(250)
    before=steps()
    page.wait_for_timeout(900)
    assert steps()==before
    page.wait_for_function('n=>STC.ui.state.cpu.steps>n',arg=before)
    assert steps()==before+1
    page.click('#btnRun')
    page.click('#backBoard')
    page.select_option('#boardSpeed','2')
    page.click('#solo')
    page.click('#btnRun')
    page.wait_for_function('STC.ui.state.cpu.steps>0')
    before=steps()
    page.click('#backBoard')
    page.wait_for_timeout(650)
    page.click('#solo')
    assert steps()>before
    page.click('#btnRun')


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
        print('Playback checks passed')
