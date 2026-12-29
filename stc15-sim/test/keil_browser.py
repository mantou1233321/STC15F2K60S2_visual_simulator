"""Offline ZIP import with generated fixtures. Run with an optional Chromium path."""
import io
import sys
import threading
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright, expect


def fixture(c51=False):
    archive = io.BytesIO()
    source = 'main.c' if c51 else 'entry.a51'
    target = f"""<Project><Targets><Target><TargetName>Board</TargetName>
        <Device>STC15F2K60S2</Device><Cpu>CLOCK(11059200)</Cpu>
        <OutputName>test</OutputName><IncludePath>inc</IncludePath>
        <Groups><Group><Files><File><FilePath>src/{source}</FilePath></File></Files></Group>
        <Group><GroupOption><CommonProperty><IncludeInBuild>0</IncludeInBuild>
        </CommonProperty></GroupOption><Files><File><FilePath>inc/lib.a51</FilePath>
        </File></Files></Group></Groups></Target></Targets></Project>"""
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('工程/test.uvprojx', target)
        z.writestr('工程/test.uvproj', target)
        z.writestr('工程/src/entry.a51', 'USE EQU 1\r\n$INCLUDE (lib.a51)\nEND')
        z.writestr('工程/inc/lib.a51', 'IF USE\nCPL P1.0\nSJMP $-2\nENDIF')
        z.writestr('工程/build/test.hex', ':04000000B29080FC3E\n:00000001FF\n')
    return dict(name='test.zip', mimeType='application/zip', buffer=archive.getvalue())


def check(page, url):
    page.goto(url)
    page.on('dialog', lambda d: d.accept())
    with page.expect_file_chooser() as picker:
        page.click('#quickKeil')
    picker.value.set_files(fixture())
    expect(page.locator('#boardHint')).to_contain_text('与随包 HEX 一致')
    expect(page.locator('#boardState')).to_have_text('运行中')
    expect(page.locator('#part-LCD1')).to_have_count(0)
    page.click('#part-U1 .chip-body')
    expect(page.locator('#debugger [data-key],#debugger canvas')).to_have_count(0)
    assert page.evaluate('STC.ui.state.cpu.steps') > 0
    expect(page.locator('#pinClock')).to_have_value('11.0592')
    expect(page.locator('#sourceFiles button')).to_have_count(2)
    page.click('#btnAsm')
    expect(page.locator('#asmStatus')).to_contain_text('4 字节')
    page.set_input_files('#keilArchive', fixture(True))
    expect(page.locator('#msgBox')).to_contain_text('使用工程附带的 HEX')
    expect(page.locator('#runStatus')).to_contain_text('运行中')
    page.click('#btnRun')
    page.set_input_files('#keilArchive', dict(name='bad.zip',mimeType='application/zip',buffer=b'bad'))
    expect(page.locator('#msgBox')).to_contain_text('导入失败')
    assert page.evaluate('STC.ui.state.asm.codeBytes') == 4
    page.click('#backBoard')
    expect(page.locator('#boardState')).to_have_text('运行中')
    page.select_option('#boardProfile','lcd')
    page.set_input_files('#boardArchive',fixture())
    expect(page.locator('#part-LCD1')).to_be_visible()
    expect(page.locator('#part-KP1 [data-key]')).to_have_count(7)
    page.click('#boardRun')
    page.click('#part-U1 .chip-body')
    assert page.evaluate('STC.ui.state.cpu.peripheral.hz')==11059200
    page.click('#backBoard')
    expect(page.locator('#boardState')).to_have_text('已暂停')
    expect(page.locator('#reg-U1')).not_to_have_text('未载入修改')

    # A bare program without board-specific symbols can read the preset's P3.3 key.
    page.click('#trainerDemo')
    expect(page.locator('#part-LCD1')).to_be_visible()
    page.click('#part-U1 .chip-body')
    page.fill('#source','MOV A,P3\nMOV P1,A\nSJMP $')
    page.click('#btnAsm')
    page.click('#backBoard')
    page.click('[data-key="Space"]')
    page.click('#boardStep')
    page.click('#part-U1 .chip-body')
    assert page.evaluate('STC.ui.state.cpu.getA()') == 0xF7


if __name__ == '__main__':
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parents[1]))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as p:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch(executable_path=sys.argv[1] if len(sys.argv)>1 else None)
        page = browser.new_page()
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda e: errors.append(e))
        try:
            check(page, f'http://127.0.0.1:{server.server_port}/')
            assert not errors, errors
        finally:
            browser.close()
            server.shutdown()
        print('Keil ZIP browser checks passed')
