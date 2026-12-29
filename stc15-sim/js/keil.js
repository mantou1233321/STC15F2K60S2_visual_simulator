// Keil µVision 文件交换。Intel HEX 地址单位为字节，空洞保持擦除态。
(function (STC) {
  'use strict';
  const limit = STC.chip.data.flashBytes;
  const byte = n => n.toString(16).toUpperCase().padStart(2, '0');
  const sum = values => values.reduce((a, b) => a + b, 0) & 255;

  function exportHex({ rom, used }) {
    const lines = [];
    for (let i = 0; i < used.length;) {
      if (!used[i]) { i++; continue; }
      if (i >= limit) throw new Error('超出用户 Flash');
      const start = i;
      while (i < limit && used[i] && i < start + 16) i++;
      const values = [i - start, start >> 8, start & 255, 0, ...rom.slice(start, i)];
      values.push((-sum(values)) & 255);
      lines.push(':' + values.map(byte).join(''));
    }
    if (!lines.length) throw new Error('没有可导出的代码或数据');
    return lines.join('\r\n') + '\r\n:00000001FF\r\n';
  }

  function importHex(source) {
    const rom = new Uint8Array(65536).fill(255);
    const used = new Uint8Array(65536);
    const owner = new Uint32Array(limit);
    const blockMap = new Array(256).fill(0);
    const lines = source.split(/\r\n?|\n/);
    let base = 0, eof = false, line = 0, startAddr = limit, endAddr = -1, codeBytes = 0;
    function fail(msg) { throw new Error('HEX 第 ' + line + ' 行：' + msg); }
    for (const raw of lines) {
      line++;
      const s = raw.trim();
      if (!s) continue;
      if (eof) fail('结束记录之后仍有内容');
      if (!/^:(?:[0-9a-f]{2}){5,260}$/i.test(s)) fail('记录格式错误');
      const record = s.slice(1).match(/../g).map(x => parseInt(x, 16));
      const [length, hi, lo, type] = record;
      const offset = hi * 256 + lo;
      if (record.length !== length + 5) fail('数据长度不符');
      if (sum(record)) fail('校验和错误');
      if (type !== 0) {
        if (type > 5 || offset || length !== [0, 0, 2, 4, 2, 4][type]) fail('无效的记录类型、长度或地址');
        if (type === 1) eof = true;
        if (type === 2 || type === 4) base = (record[4] * 256 + record[5]) * (type === 2 ? 16 : 65536);
        // 03/05 记录给出的启动地址不改变 8051 的硬件复位向量。
        continue;
      }
      for (let i = 0; i < length; i++) {
        const addr = base + offset + i;
        if (addr >= limit) fail('地址超出用户 Flash（0000H～EFFFH）');
        if (used[addr]) fail('地址与第 ' + owner[addr] + ' 行重叠');
        rom[addr] = record[i + 4];
        owner[addr] = line;
        used[addr] = 1;
        blockMap[addr >> 8]++;
        codeBytes++;
        startAddr = Math.min(startAddr, addr);
        endAddr = Math.max(endAddr, addr);
      }
    }
    if (!eof) fail('缺少结束记录');
    if (!codeBytes) fail('没有数据');
    const listing = [];
    for (let addr = startAddr; addr <= endAddr;) {
      if (!used[addr]) { addr++; continue; }
      const d = STC.opcodes.disasm(rom, addr);
      const complete = d.entry && d.bytes.every((_, i) => used[addr + i]);
      const bytes = complete ? d.bytes : [rom[addr]];
      listing.push({ addr, bytes, kind: complete ? 'instr' : 'data', line: owner[addr],
        text: complete ? d.text : 'DB ' + byte(rom[addr]) + 'H', src: 'HEX · 第 ' + owner[addr] + ' 行' });
      addr += bytes.length;
    }
    return { ok: true, isHex: true, rom, used, listing, blockMap, codeBytes, startAddr, endAddr,
      entry: startAddr, symbols: [], warnings: [], errors: [], hints: [] };
  }

  function compile(source) {
    if (typeof source !== "string") return STC.linker.link(source);
    return /^\s*:/.test(source) ? importHex(source) : STC.assembler.assemble(source, { maxAddr: limit - 1 });
  }

  STC.keil = { importHex, exportHex, compile };
})(globalThis.STC);
