// Virtual board. Instruction completions and UART stop bits share a 12 MHz time base.
(function (STC) {
  'use strict';
  const SCON = 0x98, SBUF = 0x99, P3 = 0xb0;
  const sender = `; U1 · 发送 0～9，按下 K1 时发送 0
ORG 0
MOV SCON,#50H
MOV R7,#0
NEXT: JB P3.2,SEND
      MOV R7,#0
SEND: MOV SBUF,R7
TX:   JNB TI,TX
      CLR TI
RX:   JNB RI,RX
      MOV A,SBUF
      CLR RI
      MOV P0,A
      INC R7
      CJNE R7,#10,NEXT
      MOV R7,#0
      SJMP NEXT
END`;
  const receiver = `; U2 · 收到字节后显示低 8 位，并回传原值
ORG 0
MOV SCON,#50H
MOV DPTR,#TABLE
WAIT: JNB RI,WAIT
      MOV A,SBUF
      CLR RI
      MOV P1,A
      MOV SBUF,A
      ANL A,#0FH
      MOVC A,@A+DPTR
      MOV P2,A
TX:   JNB TI,TX
      CLR TI
      SJMP WAIT
TABLE: DB 3FH,06H,5BH,4FH,66H,6DH,7DH,07H
       DB 7FH,6FH,77H,7CH,39H,5EH,79H,71H
END`;

  function createChip(id, source = receiver) {
    const asm = STC.keil.compile(source);
    if (!asm.ok) throw new Error(asm.errors[0].msg);
    const cpu = new STC.CPU();
    const chip = { id, cpu, asm, source, loaded: source, baud: 115200, pins: new STC.PinMonitor() };
    cpu.loadRom(asm.rom, 0);
    return chip;
  }

  class Circuit {
    constructor(hz=12000000) {
      this.hz=hz;
      this.chips = [];
      this.links = [];
      this.events = [];
      this.time = 0;
    }
    add(id, source) {
      if (this.chips.some(c => c.id === id)) throw new Error('重复芯片编号');
      const c = createChip(id, source);
      this.chips.push(c);
      this.resetChip(c);
      return c;
    }
    remove(c) {
      this.chips = this.chips.filter(x => x !== c);
      for (const link of [...this.links]) if (link.from === c || link.to === c) this.disconnect(link);
    }
    disconnect(link) {
      this.links = this.links.filter(l => l !== link);
      this.drive(link.to, 1, 1);
    }
    abort(c) {
      c.tx = null;
      this.drive(c, 2, 1);
      for (const link of this.links) if (link.from === c) this.drive(link.to, 1, 1);
    }
    connect(from, to) {
      if (!this.chips.includes(from) || !this.chips.includes(to)) throw new Error('未知芯片');
      if (from === to) throw new Error('请选择另一颗芯片的 RX');
      if (this.links.some(l => l.to === to)) throw new Error(to.id + ' 的 RX 已占用，请先断开');
      this.links.push({ from, to, count: 0 });
    }
    resetChip(c) {
      this.history?.clear();
      this.hit=null;
      if(STC.debug) STC.debug.points(c.cpu).skip=-1;
      if (c.tx) this.abort(c);
      c.cpu.reset();
      STC.trainer.attach(c.cpu,c.trainer,this.hz);
      if(c.cpu.peripheral) {
        c.cpu.peripheral.hasLCD=c.hasLCD;
        c.cpu.peripheral.connectLCD(c.lcdPins);
      }
      c.cpu.externalLow = new Uint8Array(256);
      c.cpu.inputLow=c.inputLow;
      c.cpu.inputHigh=c.inputHigh;
      c.pins.reset(c.cpu);
      c.pins.uartBaud = () => c.baud;
      c.pins.now = () => this.time - c.epoch;
      c.lastWrite = { iram: {}, xram: {}, sfr: {} };
      c.initial = { iram: c.cpu.iram.slice(), xram: c.cpu.xram.slice(), sfr: c.cpu.sfr.slice() };
      c.lastStep = null;
      c.tx = null;
      c.rx = 0;
      c.epoch = this.time;
      c.bus?.reset();
      this.schedule(c);
    }
    reset() {
      this.time = 0;
      this.events = [];
      for (const c of this.chips) c.tx = null;
      for (const c of this.chips) this.resetChip(c);
      for (const c of this.chips) if (c.bus) for (const device of c.bus.devices.values()) device.reset();
      for (const link of this.links) link.count = 0;
      this.digital?.init(true);
    }
    schedule(c) {
      const cpu = c.cpu;
      c.next = c.asm && !c.asm.blanked && c.asm.codeBytes ?
        this.time + cpu.entryClocks + (STC.opcodes.byOp[cpu.rom[cpu.pc]]?.cycles || 1) : Infinity;
    }
    key(c, pressed) {
      this.inputs(c,pressed ? [['P3.2',0]] : []);
    }
    // Replace this chip's complete set of active switch and rail drivers atomically.
    inputs(c,drivers) {
      const low=new Uint8Array(256), high=new Uint8Array(256), changed=new Set();
      for(const [name,level] of drivers){
        const addr=STC.chip.sfrByName[name.slice(0,2)].addr;
        (level?high:low)[addr]|=1<<Number(name[3]);
      }
      for(let addr=0x80;addr<256;addr++){
        if(low[addr]!== (c.inputLow?.[addr]||0) || high[addr]!== (c.inputHigh?.[addr]||0)) changed.add(addr);
      }
      if(changed.size) this.history?.clear();
      c.cpu.inputLow=c.inputLow=low;
      c.cpu.inputHigh=c.inputHigh=high;
      for(const addr of changed) c.pins.external(c.cpu,addr,this.time-c.epoch);
    }
    drive(c, mask, high) {
      const low = c.cpu.externalLow;
      low[P3] = high ? low[P3] & ~mask : low[P3] | mask;
      c.pins.external(c.cpu, P3, this.time - c.epoch);
    }
    // Start bit, 8 LSB-first data bits, then stop. Round from the frame origin.
    shift(c) {
      const tx = c.tx;
      if (tx.bit === 10) return this.finish(c);
      const level = tx.bit === 0 ? 0 : tx.bit === 9 ? 1 : (tx.value >> (tx.bit-1)) & 1;
      this.drive(c, 2, level);
      for (const link of tx.targets) {
        if (this.links.includes(link)) this.drive(link.to, 1, level);
      }
      tx.bit++;
      tx.next = tx.start + Math.ceil(tx.bit * this.hz / tx.baud);
    }
    log(from, to, value, status) {
      this.events.push({ time: this.time, from: from.id, to: to?.id || '—', value, status });
      if (this.events.length > 100) this.events.shift();
    }
    receive(c, value) {
      const sfr = c.cpu.sfr;
      if ((sfr[SCON] & 0xd0) !== 0x50) return '接收未启用';
      if (sfr[SCON] & 1) return '接收溢出';
      sfr[SBUF] = c.rx = value;
      sfr[SCON] |= 1;
      return '已接收';
    }
    finish(c) {
      const tx = c.tx;
      c.tx = null;
      c.cpu.sfr[SCON] |= 2;
      let connected = false;
      for (const link of this.links) {
        if (link.from !== c || !tx.targets.includes(link) || link.to.epoch > tx.start) continue;
        connected = true;
        const status = tx.baud === link.to.baud ? this.receive(link.to, tx.value) : '波特率不符';
        if (status === '已接收') link.count++;
        this.log(c, link.to, tx.value, status);
      }
      if (!connected) this.log(c, null, tx.value, '未连接');
    }
    execute(c) {
      const s = c.lastStep = c.cpu.step();
      for (const w of s.writes) {
        c.lastWrite[w.space][w.addr] = { from:w.from,to:w.to,same:w.same,step:c.cpu.steps };
        if (c.bus && w.space === "sfr" && (w.addr === c.bus.clock.addr || w.addr === c.bus.data.addr)) c.bus.sample();
        if (w.space !== 'sfr' || w.addr !== SBUF) continue;
        // SBUF has separate hardware receive and transmit buffers at one address.
        c.cpu.sfr[SBUF] = c.rx;
        if ((c.cpu.sfr[SCON] & 0xc0) !== 0x40) this.log(c, null, w.to, '需模式 1');
        else if (c.tx) this.log(c, null, w.to, '发送忙');
        else {
          c.tx = { value: w.to, start: this.time, baud: c.baud, bit: 0,
            targets: this.links.filter(l => l.from === c) };
          this.shift(c);
        }
      }
      c.pins.step(c.cpu, s.writes);
      this.schedule(c);
    }
    // All nodes due at a timestamp execute together. UART completion precedes polling.
    checkBreaks() {
      this.hit=this.chips.find(c=>Number.isFinite(c.next) && STC.debug.hit(c.cpu));
      return this.hit;
    }
    tick(limit = Infinity,watch=false) {
      let next = this.digital?.next ?? Infinity;
      for (const c of this.chips) {
        next = Math.min(next, c.next, c.tx?.next ?? Infinity);
        if(c.cpu.clockMask && Number.isFinite(c.next))
          next=Math.min(next,c.epoch+c.cpu.nextClockEdge());
      }
      if (!Number.isFinite(next) || next > limit) return false;
      this.history?.before();
      this.time = next;
      this.syncTimers();
      for (const c of this.chips) if (c.tx?.next === next) this.shift(c);
      for (const c of this.chips) if (c.next === next) this.execute(c);
      this.digital?.update();
      if(watch) this.checkBreaks();
      return true;
    }
    syncTimers(){
      for(const c of this.chips){
        const cpu=c.cpu;
        if(!Number.isFinite(c.next)) continue;
        const prev=cpu.clockLevels;
        cpu.advanceTimersTo(this.time-c.epoch);
        if(prev!==cpu.clockLevels) c.pins.external(cpu,P3,this.time-c.epoch);
      }
    }
    advance(clocks,watch=false) {
      const end = this.time + clocks;
      while (this.tick(end,watch)) { if(watch && this.hit) return; }
      this.time = end;
      this.syncTimers();
    }
    step(c,watch=false) {
      const before = c.cpu.steps;
      if (!Number.isFinite(c.next)) return null;
      while (c.cpu.steps === before && this.tick(Infinity,watch)) { if(watch && this.hit) break; }
      return c.lastStep;
    }
  }
  STC.Circuit = Circuit;
  const timers = `; 12 MHz · T1 每 250 µs 溢出，P3.4 输出 2 kHz
; T0 在 P3.4 计满 4 个下降沿响应一次
; T2 每 1 ms 溢出，GEN1 给 INT0 输入 1 kHz
ORG 0000H
LJMP MAIN
ORG 0003H
CPL P1.3
RETI
ORG 000BH
CPL P1.0
RETI
ORG 001BH
CPL P1.1
RETI
ORG 0063H
CPL P1.2
RETI
ORG 0100H
MAIN: MOV P1,#0
MOV TMOD,#04H
MOV AUXR,#44H
MOV TH0,#0FFH
MOV TL0,#0FCH
MOV TH1,#0F4H
MOV TL1,#48H
MOV T2H,#0D1H
MOV T2L,#20H
MOV INT_CLKO,#06H
SETB IT0
CLR IE0
SETB PX0
MOV IE2,#04H
MOV IE,#8BH
SETB TR0
SETB TR1
ORL AUXR,#10H
SJMP $
END`;
  STC.boardPrograms = { sender, receiver, timers };
})(globalThis.STC);
