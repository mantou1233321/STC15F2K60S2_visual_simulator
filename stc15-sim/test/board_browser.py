"""Offline board integration test. Optional argv[1] points to a Chromium executable."""
from pathlib import Path
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect


def check(page, url):
    page.emulate_media(color_scheme='dark')
    page.goto(url)
    root = page.locator('html')
    expect(root).to_have_attribute('data-theme', 'dark')
    page.click('.pcb-head .theme-toggle')
    expect(root).to_have_attribute('data-theme', 'light')
    page.reload()
    expect(root).to_have_attribute('data-theme', 'light')
    expect(page.locator('#trace')).to_contain_text('05H')
    page.click('#part-U1 .chip-body')
    expect(page.locator('.topbar .theme-toggle')).to_have_text('深色模式')
    draft = page.input_value('#source')
    page.click('.topbar .theme-toggle')
    assert page.input_value('#source') == draft
    expect(root).to_have_attribute('data-theme', 'dark')
    page.click('[data-space="pins"]')
    page.click('[data-pin="P3.1"]')
    expect(page.locator('#pinStats')).to_contain_text('115200 baud')
    page.fill('#source', '; U1 draft')
    page.click('#backBoard')
    expect(page.locator('.pcb-head .theme-toggle')).to_have_text('浅色模式')
    page.click('#part-U2 .chip-body')
    assert 'MOV P2,A' in page.input_value('#source')
    page.click('#backBoard')
    page.click('#part-U1 .chip-body')
    assert page.input_value('#source') == '; U1 draft'
    page.fill('#source', 'MOV A,#42H\nSJMP $')
    page.click('#btnAsm')
    page.click('#btnStep')
    page.click('#backBoard')
    page.click('#part-U1 .chip-body')
    assert page.evaluate('STC.ui.state.cpu.getA()') == 66
    page.click('#backBoard')
    page.on('dialog', lambda dialog: dialog.accept())
    page.click('#boardDemo')
    page.click('[data-unlink="0"]')
    page.click('#part-U1 [data-pad="TX"]')
    page.click('#part-U2 [data-pad="RX"]')
    expect(page.locator('#linkList .pcb-row')).to_have_count(2)
    page.click('[data-add="digit"]')
    page.select_option('#partConfig select >> nth=0', 'U2')
    page.select_option('#partConfig select >> nth=1', 'P4')
    assert 'U2.P4' in page.text_content('#devices')
    page.click('#removePart')
    page.click('#boardDemo')
    page.click('#key-K1')
    page.click('#boardRun')
    expect(page.locator('#trace tr').first).to_contain_text('00H')
    page.click('#boardRun')
    page.click('[data-add="chip"]')
    page.click('[data-unlink="0"]')
    page.select_option('#wireRX', 'U3')
    page.click('#connectWire')
    page.click('#boardReset')
    page.click('#boardRun')
    expect(page.locator('#trace')).to_contain_text('U3')
    page.click('#boardRun')
    with page.expect_download() as result:
        page.click('#projectSave')
    page.click('#boardDemo')
    page.set_input_files('#projectFile', result.value.path())
    expect(page.locator('#chipCount')).to_have_text('3')
    expect(page.locator('#linkList')).to_contain_text('U3.RX')


    page.click('#oledDemo')
    expect(page.locator('#trace')).to_contain_text('0x3C')
    assert 'M0 58H14' in page.get_attribute('#screen-OLED1', 'd')
    page.click('[data-input="7"]')
    page.click('#boardRun')
    page.wait_for_function("!document.querySelector('#screen-OLED1').getAttribute('d').includes('M0 58H14')")
    page.click('#boardRun')
    page.click('[data-add="eeprom"]')
    expect(page.locator('#eepromBytes')).to_contain_text('00  FF FF')
    page.click('[data-add="oled"]')
    assert page.input_value('#partConfig select >> nth=1') == '0x3D'
    with page.expect_download() as result:
        page.click('#projectSave')
    page.click('#boardDemo')
    page.set_input_files('#projectFile', result.value.path())
    expect(page.locator('#part-OLED2')).to_have_count(1)


if __name__ == '__main__':
    handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).resolve().parents[1]))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as p:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch(executable_path=sys.argv[1] if len(sys.argv) > 1 else None)
        page = browser.new_page()
        page.set_default_timeout(5000)
        errors = []
        page.on('pageerror', lambda e: errors.append(e))
        try:
            check(page, f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
        assert not errors, errors
        browser.close()
        print('PCB browser checks passed')
