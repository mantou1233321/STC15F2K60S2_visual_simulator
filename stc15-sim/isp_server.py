"""Optional loopback-only STC15 ISP service. Run with python isp_server.py."""
import json
import secrets
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from serial.tools import list_ports
from stcgal.protocols import Stc15Protocol

ROOT = Path(__file__).resolve().parent
MODEL = 'STC15F2K60S2'
LIMIT = 61440
CLOCKS = (0, 11059200, 12000000, 22118400, 24000000)
LOCK = threading.Lock()
current = None


class Programmer(Stc15Protocol):
    def pulse(self, character=b'\x7f', timeout=0):
        # Only bound the initial cold-start sync. Keep stcgal calibration timings.
        if timeout:
            return super().pulse(character, timeout)
        while True:
            if self.cancelled.is_set():
                raise RuntimeError('已取消，未擦写')
            if time.monotonic() >= self.deadline:
                raise TimeoutError('等待冷启动超时，请检查串口、交叉接线及供电')
            if self.ser.in_waiting:
                return
            self.ser.write(character)
            self.ser.flush()
            time.sleep(0.03)


def ports():
    return {p.device: p.description for p in list_ports.comports()}


class Job:
    def __init__(self, port, image, clock):
        if port not in ports() or clock not in CLOCKS:
            raise ValueError('串口或时钟无效')
        if not 0 < len(image) <= LIMIT or all(x == 255 for x in image):
            raise ValueError('固件为空或超出用户 Flash')
        self.token = secrets.token_urlsafe(24)
        self.cancelled = threading.Event()
        self.confirmed = threading.Event()
        self.port, self.clock = port, clock
        self.data = image + b'\xff' * (-len(image) % 512)
        self.update('waiting', '请将目标板断电再上电，等待识别（30 秒）')

    def update(self, state, message, progress=0):
        self.status = dict(state=state, message=message, progress=progress)

    def run(self):
        chip = None
        destructive = False
        try:
            chip = Programmer(self.port, 2400, 115200, self.clock)
            chip.deadline = time.monotonic() + 30
            chip.cancelled = self.cancelled
            chip.connect()
            if chip.mcu_magic != 0xf408 or chip.model.name != MODEL or chip.model.code != LIMIT:
                raise ValueError('芯片型号不匹配，检测到 ' + chip.model.name)
            chip.initialize()
            if chip.external_clock and self.clock:
                raise ValueError('当前芯片使用外部时钟，请选保留原频率')
            hz = self.clock or chip.mcu_clock_hz
            if not hz:
                raise ValueError('芯片未校频，请选择内部时钟频率并重新连接')
            info = f'{MODEL} · ISP {chip.mcu_bsl_version} · {self.port} · {hz/1e6:g} MHz'
            if chip.options.get_ee_erase():
                info += ' · 芯片已启用擦除 EEPROM 选项'
            self.update('ready', info + '。请在 60 秒内确认。')
            if not self.confirmed.wait(60) or self.cancelled.is_set():
                raise RuntimeError('已取消或确认超时')
            self.update('writing', '正在握手并校准时钟，请勿断电')
            chip.handshake()
            # Validate the option payload before any destructive command.
            if len(chip.build_options()) != 64:
                raise ValueError('芯片配置长度无效')
            self.update('writing', '正在擦除程序区，请勿断电')
            destructive = True
            chip.erase_flash(len(self.data), LIMIT)

            def progress(offset, block, size):
                self.update('writing', '正在写入程序，请勿断电', offset * 100 // size)

            chip.progress_cb = progress
            chip.program_flash(self.data)
            self.update('writing', '正在写入芯片选项，请勿断电', 100)
            chip.program_options()
            chip.disconnect()
            self.update('done', '芯片已应答写入，未执行独立读回校验。', 100)
        except Exception as exc:
            suffix = '。可能已部分擦写，请检查后重试' if destructive else '。未擦写'
            self.update('error', (str(exc) or type(exc).__name__) + suffix)
        finally:
            if getattr(chip, 'ser', None) is not None:
                chip.ser.close()


def command(action, body):
    global current
    if action == '/isp/ports':
        return ports()
    with LOCK:
        if action == '/isp/probe':
            if current and current.status['state'] not in ('done', 'error'):
                raise ValueError('已有任务，请等待结束')
            image = bytes.fromhex(body['image'])
            current = Job(body['port'], image, body['clock'])
            threading.Thread(target=current.run, daemon=False).start()
            return {'token': current.token}
        if not current or current.token != body.get('token'):
            raise ValueError('烧录任务已失效')
        if action == '/isp/status':
            return current.status
        if current.confirmed.is_set():
            raise ValueError('任务已确认或已取消')
        state = current.status['state']
        if action == '/isp/cancel' and state in ('waiting', 'ready'):
            current.cancelled.set()
        elif action != '/isp/write' or state != 'ready':
            raise ValueError('当前状态不允许此操作')
        current.confirmed.set()
        return {'ok': True}


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data, mime='application/json'):
        if mime == 'application/json':
            data = json.dumps(data).encode()
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "frame-ancestors 'none'; default-src 'self'; style-src 'self' 'unsafe-inline'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            return self.send_error(403)
        name = self.path.split('?')[0]
        if name == '/':
            name = '/index.html'
        file = (ROOT / name[1:]).resolve()
        if file == ROOT / 'index.html':
            mime = 'text/html'
        elif file.parent == ROOT / 'js' and file.suffix == '.js':
            mime = 'text/javascript'
        elif file == ROOT / 'css/style.css':
            mime = 'text/css'
        else:
            return self.send_error(404)
        if not file.is_file():
            return self.send_error(404)
        self.reply(200, file.read_bytes(), mime + '; charset=utf-8')

    def do_POST(self):
        host = '127.0.0.1:' + str(self.server.server_port)
        if (self.headers.get('Host') != host or self.headers.get('Origin') != 'http://' + host
                or self.headers.get('Content-Type') != 'application/json'):
            return self.reply(403, {'error': '仅允许本机烧录页面访问'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 128000:
                raise ValueError('请求大小无效')
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError('请求格式错误')
            result = command(self.path, body)
        except (ValueError, TypeError, KeyError, OSError) as exc:
            return self.reply(400, {'error': str(exc)})
        self.reply(200, result)


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 8100), Handler) as server:
        url = 'http://127.0.0.1:8100/#hardware'
        print('STC15 ISP  ' + url)
        webbrowser.open(url)
        server.serve_forever()
