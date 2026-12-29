// 本机 ISP 与浏览器 Web Serial 分开工作，避免同时占用同一个串口。
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const hex = n => n.toString(16).toUpperCase().padStart(2, '0');
  const encoder = new TextEncoder();
  let port, reader, opening = false, closing = false, sending = false;
  let job, busy = false, snapshot, writing = false;
  let rx = 0, tx = 0, decoder, pending = '', frame;

  function controls() {
    const serial = !!port || opening || closing;
    for (const id of ['ispRefresh', 'ispStart', 'ispClock', 'ispPort']) $(id).disabled = busy || serial;
    for (const id of ['uartBaud', 'uartParity', 'uartStop']) $(id).disabled = serial;
    $('uartOpen').disabled = busy || opening || closing || sending || !navigator.serial;
    $('uartOpen').textContent = port ? '断开串口' : '连接串口';
    $('uartSend').disabled = !port || closing || sending;
    $('ispCancel').disabled = !job || writing;
  }

  function counts() {
    $('uartCounts').textContent = 'RX ' + rx + ' · TX ' + tx + ' B';
  }

  function receive(data) {
    rx += data.length;
    const mode = $('uartMode').value;
    pending += mode === 'hex' ? Array.from(data, hex).join(' ') + ' ' : decoder.decode(data, { stream: true });
    pending = pending.slice(-65536);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      const log = $('uartLog');
      log.textContent = (log.textContent + pending).slice(-65536);
      pending = '';
      if ($('uartScroll').checked) log.scrollTop = log.scrollHeight;
      counts();
    });
  }

  function resetDecoder() {
    decoder = new TextDecoder($('uartMode').value === 'hex' ? 'utf-8' : $('uartMode').value);
  }
  $('uartMode').onchange = resetDecoder;
  $('uartClear').onclick = () => {
    rx = tx = 0;
    pending = $('uartLog').textContent = '';
    resetDecoder();
    counts();
  };

  async function connect() {
    if (port) {
      closing = true;
      controls();
      try { await reader.cancel(); }
      catch (e) { $('uartNote').textContent = e.message; }
      return;
    }
    const baudRate = $('uartBaud').valueAsNumber;
    if (!Number.isInteger(baudRate) || !$('uartBaud').validity.valid) {
      $('uartNote').textContent = '请输入有效波特率';
      return;
    }
    opening = true;
    controls();
    $('uartNote').textContent = '';
    try {
      const selected = await navigator.serial.requestPort();
      await selected.open({ baudRate, dataBits: 8, parity: $('uartParity').value, stopBits: Number($('uartStop').value) });
      port = selected;
      reader = port.readable.getReader();
      opening = false;
      resetDecoder();
      $('uartState').textContent = '已连接 · ' + baudRate + ' baud · 8 数据位';
      controls();
      while (!closing) {
        const { value, done } = await reader.read();
        if (done) break;
        receive(value);
      }
    } catch (e) {
      if (e.name !== 'NotFoundError') $('uartNote').textContent = '串口错误：' + e.message;
    } finally {
      closing = true;
      controls();
      if (reader) reader.releaseLock();
      reader = null;
      try { if (port) await port.close(); }
      catch (e) { $('uartNote').textContent = '串口已断开：' + e.message; }
      port = null;
      opening = closing = false;
      $('uartState').textContent = '未连接';
      controls();
    }
  }
  $('uartOpen').onclick = connect;
  $('uartSend').onclick = async () => {
    let writer;
    try {
      const text = $('uartText').value;
      const end = { '': '', CR: '\r', LF: '\n', CRLF: '\r\n' }[$('uartEnd').value];
      let data;
      if ($('uartHex').checked) {
        const raw = text.replace(/\s/g, '');
        if (!/^(?:[a-f0-9]{2})*$/i.test(raw)) throw new Error('HEX 必须是完整字节，例如 55 AA 01');
        data = Uint8Array.from([...(raw.match(/../g) || []).map(x => parseInt(x, 16)), ...encoder.encode(end)]);
      } else data = encoder.encode(text + end);
      if (!data.length) throw new Error('请输入发送内容');
      sending = true;
      controls();
      writer = port.writable.getWriter();
      await writer.write(data);
      tx += data.length;
      counts();
      $('uartNote').textContent = '';
    } catch (e) { $('uartNote').textContent = '发送失败：' + e.message; }
    finally {
      if (writer) writer.releaseLock();
      sending = false;
      controls();
    }
  };

  const setup = '在项目目录运行 python isp_server.py，使用 http://127.0.0.1:8100/#hardware 打开。';
  async function api(action, body = {}) {
    if (location.origin !== 'http://127.0.0.1:8100') throw new Error(setup);
    const response = await fetch('/isp/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error(setup);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '本机服务异常');
    return result;
  }
  function status(message, state = '') {
    $('ispStatus').textContent = message;
    $('ispStatus').dataset.state = state;
  }

  $('ispRefresh').onclick = async () => {
    $('ispPort').length = 1;
    try {
      const ports = Object.entries(await api('ports'));
      for (const [name, label] of ports) $('ispPort').add(new Option(name + ' · ' + label, name));
      status(ports.length ? '选择目标串口，点击识别芯片。' : '未发现串口，请检查 USB 转串口驱动。');
    } catch (e) { status(e.message, 'error'); }
  };

  async function poll() {
    try {
      const result = await api('status', job);
      const changed = result.state === 'ready' && !STC.linker.same(snapshot,STC.ui.sourceSnapshot());
      status(changed ? '编辑区已改变，请取消后重新识别。' : result.message, changed ? 'error' : result.state);
      $('ispProgress').value = result.progress;
      if (['error', 'done'].includes(result.state)) {
        job = null;
        busy = writing = false;
        $('ispWrite').hidden = true;
        controls();
        return;
      }
      $('ispWrite').hidden = result.state !== 'ready' || writing || changed;
    } catch (e) {
      $('ispWrite').hidden = true;
      if (e.message === '烧录任务已失效') {
        job = null;
        busy = writing = false;
        controls();
        status('任务已失效，请检查本机服务与芯片状态。', 'error');
        return;
      }
      status('无法获取烧录状态，请勿断电。正在重试。' + e.message, 'error');
    }
    setTimeout(poll, 500);
  }

  $('ispStart').onclick = async () => {
    try {
      const name = $('ispPort').value;
      if (!name) throw new Error('请先刷新并选择烧录串口');
      snapshot = STC.ui.sourceSnapshot();
      const asm = STC.keil.compile(snapshot);
      if (!asm.ok) throw new Error('第 ' + asm.errors[0].line + ' 行：' + asm.errors[0].msg);
      if (!asm.used[0]) throw new Error('缺少 0000H 复位向量，请检查固件');
      if (asm.warnings.length) throw new Error('请先解决汇编警告：' + asm.warnings[0].msg);
      const image = Array.from(asm.rom.subarray(0, asm.endAddr + 1), hex).join('');
      $('ispImage').textContent = '固件 ' + asm.codeBytes + ' 字节 · 0000H～' +
        hex(asm.endAddr).padStart(4, '0') + 'H · 地址空洞填 FF';
      $('ispProgress').value = 0;
      busy = true;
      controls();
      job = await api('probe', { port: name, image, clock: Number($('ispClock').value) });
      controls();
      poll();
    } catch (e) {
      busy = false;
      controls();
      status(e.message, 'error');
    }
  };

  async function decide(write) {
    if (write) {
      if (!STC.linker.same(snapshot,STC.ui.sourceSnapshot())) {
        status('编辑区已改变，请取消后重新识别。', 'error');
        return;
      }
      if (!confirm($('ispStatus').textContent + '\n' + $('ispImage').textContent +
        '\n将擦除实片程序、写入固件和配置。EEPROM 可能丢失。确认已备份并继续？')) return;
    }
    writing = true;
    $('ispWrite').hidden = true;
    controls();
    try { await api(write ? 'write' : 'cancel', job); }
    catch (e) { status(e.message, 'error'); }
  }
  $('ispWrite').onclick = () => decide(true);
  $('ispCancel').onclick = () => decide(false);
  window.addEventListener('beforeunload', event => {
    if (busy && writing) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  if (!navigator.serial) $('uartNote').textContent = '请使用支持 Web Serial 的桌面 Chrome 或 Edge，在 localhost 或 HTTPS 下打开。';
  if (location.origin !== 'http://127.0.0.1:8100') status(setup);
  controls();
})();
