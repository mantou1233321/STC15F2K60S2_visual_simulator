// 在指令结束时采样端口，保留有限的边沿历史，与界面刷新率无关。
(function (STC) {
  'use strict';
  const ports = Array.from({ length: 6 }, (_, i) => {
    const name = 'P' + i;
    const addr = suffix => STC.chip.sfrByName[name + suffix].addr;
    return { name, data: addr(''), m0: addr('M0'), m1: addr('M1'), width: i === 5 ? 6 : 8 };
  });
  const byAddress = [];
  for (const port of ports) {
    for (const a of [port.data, port.m0, port.m1]) byAddress[a] = port;
  }

  class PinMonitor {
    reset(cpu) {
      this.pins = {};
      cpu.lastP3=cpu.readDirect(0xb0);
      this.lastChange = -Infinity;
      for (const port of ports) this.sample(port, cpu);
    }
    step(cpu, writes) {
      if(cpu.clockMask || writes.some(w=>w.space==='sfr'&&w.addr===0x8f)) this.sample(byAddress[0xb0],cpu);
      for (const w of writes) {
        if (w.space === 'sfr' && !w.same && byAddress[w.addr]) this.sample(byAddress[w.addr], cpu);
      }
    }
    external(cpu, addr, cycles) {
      if(addr===0xb0) cpu.sampleP3();
      this.sample(byAddress[addr], cpu, cycles);
    }
    sample(port, cpu, cycles = cpu.cycles) {
      const { sfr } = cpu;
      for (let bit = 0; bit < port.width; bit++) {
        const name = port.name + '.' + bit;
        const latch = (sfr[port.data] >> bit) & 1;
        const mode = (((sfr[port.m1] >> bit) & 1) << 1) | ((sfr[port.m0] >> bit) & 1);
        const mask=1<<bit;
        const driven=((port.data===0xb0?cpu.clockMask:0) | cpu.inputLow?.[port.data] | cpu.inputHigh?.[port.data] | cpu.externalLow?.[port.data]) & mask;
        const value=(cpu.readDirect(port.data)>>bit)&1;
        const level = driven || value!==latch ? value : mode === 2 || (mode === 3 && latch) ? 'Z' : latch;
        let pin = this.pins[name];
        if (!pin) {
          pin = this.pins[name] = { name, level, edges: 0, history: [{ cycles, level }] };
        }
        pin.mode = mode;
        pin.latch = latch;
        if (level === pin.level) continue;
        this.lastChange = cpu.steps;
        pin.history.push({ cycles, level });
        this.capture?.edge(name,cycles,level);
        if (pin.history.length > 82) pin.history.shift();
        if (level === 'Z' || pin.level === 'Z') {
          pin.rise = pin.fall = pin.period = null;
        } else {
          pin.edges++;
          // 相邻两个同向边沿构成一个完整周期。
          const key = level ? 'rise' : 'fall';
          if (pin[key] != null) {
            pin.period = cycles - pin[key];
            pin.high = level ? pin.fall - pin.rise : cycles - pin.rise;
          }
          pin[key] = cycles;
        }
        pin.level = level;
      }
    }
    measure(pin, now, mhz) {
      if (!pin.period || now - pin.history[pin.history.length - 1].cycles >= 2 * pin.period) return null;
      const us = pin.period / mhz;
      return { us, hz: 1e6 / us, duty: 100 * pin.high / pin.period };
    }
  }
  STC.PinMonitor = PinMonitor;
})(globalThis.STC);
