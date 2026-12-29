"""Optional Playwright integration check with fake serial devices only."""
import sys
import threading
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import sync_playwright, expect

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from test_isp import FakeChip, isp

SERIAL = """
Object.defineProperty(navigator, 'serial', {value:{requestPort:async()=>({
  async open(opts) { window.opts = opts; },
  readable:new ReadableStream({start(c){window.inject = data => c.enqueue(Uint8Array.from(data));}}),
  writable:new WritableStream({write(bytes){window.sent = Array.from(bytes);}}),
  async close(){}
})}});
"""


def check(page):
    page.add_init_script(SERIAL)
    page.goto('http://127.0.0.1:8100/#hardware')
    page.click('#uartOpen')
    expect(page.locator("#uartState")).to_contain_text("115200")
    assert page.is_disabled('#ispStart')
    page.evaluate('inject([228,184]); inject([173])')
    expect(page.locator("#uartLog")).to_have_text("中")
    page.check('#uartHex')
    page.fill('#uartText', '55 AA 01')
    page.select_option('#uartEnd', 'CRLF')
    page.click('#uartSend')
    expect(page.locator("#uartCounts")).to_contain_text("TX 5")
    assert page.evaluate('sent') == [85, 170, 1, 13, 10]
    page.fill('#uartText', 'AB C')
    page.click('#uartSend')
    assert '完整字节' in page.inner_text('#uartNote')
    page.select_option('#uartMode', 'hex')
    page.evaluate('inject([0,255])')
    expect(page.locator("#uartLog")).to_contain_text("00 FF")
    page.click('#uartOpen')
    page.click('#ispRefresh')
    page.select_option('#ispPort', 'mock')
    page.click('#editMode')
    page.fill('#source', 'LOOP: CPL P1.0\nSJMP LOOP\nEND')
    page.click('#ispStart')
    page.wait_for_selector('#ispWrite')
    assert not FakeChip.last.packets
    assert page.is_disabled('#uartOpen')
    page.fill("#source", "NOP")
    page.wait_for_selector("#ispWrite", state="hidden")
    assert not FakeChip.last.packets
    page.fill("#source", "LOOP: CPL P1.0\nSJMP LOOP\nEND")
    page.wait_for_selector("#ispWrite")
    page.once('dialog', lambda dialog: dialog.accept())
    page.click('#ispWrite')
    page.wait_for_selector('#ispStatus[data-state=done]')
    assert FakeChip.last.packets[1][5:9] == bytes.fromhex('b29080fc')
    print('Mock serial and ISP browser checks passed')


if __name__ == '__main__':
    with patch.multiple(isp, Programmer=FakeChip, ports=lambda: {'mock': 'Mock'}), \
            isp.ThreadingHTTPServer(('127.0.0.1', 8100), isp.Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=sys.argv[1] if len(sys.argv) > 1 else None)
                page = browser.new_page()
                page.set_default_timeout(6000)
                page.on('pageerror', lambda error: print(error))
                check(page)
                browser.close()
        finally:
            server.shutdown()
