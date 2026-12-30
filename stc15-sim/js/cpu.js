/* =============================================================================
 * cpu.js —— STC15F2K60S2（标准 8051 内核）指令级模拟器
 *   · 严格区分：直接地址 0x80~0xFF = SFR；间接地址 0x80~0xFF = 高 128B RAM
 *   · 每条指令执行后给出本步所有写入（供 UI 做数据变动可视化）
 *   · 标志位 CY/AC/OV/P 按 8051 硬件规则更新
 * ========================================================================== */
(function (root) {
  'use strict';

  var STC = root.STC = root.STC || {};
  var OP = STC.opcodes;
  var CHIP = STC.chip;

  var SFR_ACC = 0xE0, SFR_B = 0xF0, SFR_PSW = 0xD0, SFR_SP = 0x81, SFR_DPL = 0x82, SFR_DPH = 0x83;
  var BIT_CY = 0xD7;

  function parityOdd(v) {
    var n = 0;
    v &= 0xFF;
    while (v) { n ^= (v & 1); v >>= 1; }
    return n;
  }

  function CPU(opts) {
    opts = opts || {};
    this.xramSize = opts.xramSize || CHIP.data.xramBytes;
    /* 片上 Flash 擦除后为 FFH */
    this.rom = new Uint8Array(0x10000).fill(0xFF);
    this.reset();
  }

  CPU.prototype.reset = function () {
    this.iram = new Uint8Array(256);
    this.xram = new Uint8Array(this.xramSize);
    this.sfr = CHIP.resetSfr();
    this.pc = 0;
    this.cycles = 0;
    this.steps = 0;
    this.timers=Array.from({length:3},()=>({reload:0,divider:0,busy:false,overflows:0,interrupts:0}));
    [this.timer0,this.timer1,this.timer2]=this.timers;
    this.timerTime=this.entryClocks=this.hiddenIRQ=this.clockMask=0;
    this.lastP3=this.clockLevels=255;
    this.isrStack=[];
    this.irqCounts=new Uint32Array(17);
    this.peripheral=null;
    this.keyLow=this.rtcLow=0;
    this.writes = [];
    this.notes = [];
  };

  CPU.prototype.loadRom = function (rom, entry) {
    this.rom = rom;
    this.pc = entry >>> 0;
  };

  /* --------------------------------------------------------- 寄存器访问 */

  CPU.prototype.getA = function () { return this.sfr[SFR_ACC]; };
  CPU.prototype.setA = function (v) {
    v &= 0xFF;
    this._writeSfr(SFR_ACC, v);
    var psw = this.sfr[SFR_PSW];
    this.sfr[SFR_PSW] = (psw & 0xFE) | parityOdd(v);
  };
  CPU.prototype.getB = function () { return this.sfr[SFR_B]; };
  CPU.prototype.setB = function (v) { this._writeSfr(SFR_B, v & 0xFF); };
  CPU.prototype.getPSW = function () { return this.sfr[SFR_PSW]; };
  CPU.prototype.setPSW = function (v) { this._writeSfr(SFR_PSW, v & 0xFF); };
  CPU.prototype.getSP = function () { return this.sfr[SFR_SP]; };
  CPU.prototype.setSP = function (v) { this._writeSfr(SFR_SP, v & 0xFF); };
  CPU.prototype.getDPTR = function () { return ((this.sfr[SFR_DPH] << 8) | this.sfr[SFR_DPL]) & 0xFFFF; };
  CPU.prototype.setDPTR = function (v) {
    this._writeSfr(SFR_DPH, (v >> 8) & 0xFF);
    this._writeSfr(SFR_DPL, v & 0xFF);
  };
  CPU.prototype.bank = function () { return (this.sfr[SFR_PSW] >> 3) & 3; };
  CPU.prototype.getRn = function (n) { return this.iram[this.bank() * 8 + (n & 7)]; };
  CPU.prototype.setRn = function (n, v) { this._writeIram(this.bank() * 8 + (n & 7), v & 0xFF); };
  for (var rn = 0; rn < 8; rn++) {
    (function (n) {
      CPU.prototype['getR' + n] = function () { return this.getRn(n); };
      CPU.prototype['setR' + n] = function (v) { this.setRn(n, v); };
    })(rn);
  }

  CPU.prototype.flag = function (name) {
    var bit = { CY: 7, AC: 6, F0: 5, RS1: 4, RS0: 3, OV: 2, P: 0 }[name];
    if (bit === undefined) return 0;
    return (this.sfr[SFR_PSW] >> bit) & 1;
  };
  CPU.prototype.setFlag = function (name, v) {
    var bit = { CY: 7, AC: 6, F0: 5, RS1: 4, RS0: 3, OV: 2, P: 0 }[name];
    if (bit === undefined) return;
    var psw = this.sfr[SFR_PSW];
    this.sfr[SFR_PSW] = v ? (psw | (1 << bit)) : (psw & ~(1 << bit));
  };

  /* ------------------------------------------------------------ 存储访问 */

  CPU.prototype._writeIram = function (addr, v) {
    addr &= 0xFF; v &= 0xFF;
    var old = this.iram[addr];
    this.iram[addr] = v;
    this.writes.push({ space: 'iram', addr: addr, from: old, to: v, same: old === v });
  };
  CPU.prototype._writeXram = function (addr, v) {
    addr &= 0xFFFF; v &= 0xFF;
    var a = addr % this.xramSize;
    var old = this.xram[a];
    this.xram[a] = v;
    this.writes.push({ space: 'xram', addr: a, from: old, to: v, same: old === v });
  };
  CPU.prototype._writeSfr = function (addr, v) {
    addr &= 0xFF; v &= 0xFF;
    var old = this.sfr[addr];
    this.sfr[addr] = v;
    if(addr>=0x8a&&addr<=0x8f||addr===0xaf||addr===0xb0||addr===0xd6||addr===0xd7)
      this.timerWrite(addr,v);
    if(this.peripheral && old!==v) this.peripheral.write(addr,old,v);
    this.writes.push({ space: 'sfr', addr: addr, from: old, to: v, same: old === v });
    if (addr === SFR_ACC) {
      var psw = this.sfr[SFR_PSW];
      this.sfr[SFR_PSW] = (psw & 0xFE) | parityOdd(v);
    }
  };

  CPU.prototype.readDirect = function (addr, latch) {
    addr &= 0xFF;
    if(addr<0x80) return this.iram[addr];
    if(latch) return this.sfr[addr];
    if(addr===0xb0 && this.peripheral?.keys.size) this.peripheral.scan();
    const extra=addr===0xb0?this.keyLow:addr===0xa0?this.rtcLow:0;
    // External digital sources affect pin reads only. A simultaneous low wins.
    const latchValue=addr===0xb0&&this.clockMask?
      (this.sfr[addr]&~this.clockMask)|(this.clockLevels&this.clockMask):this.sfr[addr];
    return (latchValue | this.inputHigh?.[addr]) &
      ~(extra | this.externalLow?.[addr] | this.inputLow?.[addr]);
  };
  CPU.prototype.writeDirect = function (addr, v) {
    addr &= 0xFF;
    if (addr < 0x80) this._writeIram(addr, v); else this._writeSfr(addr, v);
  };
  CPU.prototype.readIndirect = function (addr) { return this.iram[addr & 0xFF]; };
  CPU.prototype.writeIndirect = function (addr, v) { this._writeIram(addr & 0xFF, v); };
  CPU.prototype.readXram = function (addr) { return this.xram[(addr & 0xFFFF) % this.xramSize]; };
  CPU.prototype.writeXram = function (addr, v) { this._writeXram(addr, v); };
  CPU.prototype.readRom = function (addr) { return this.rom[addr & 0xFFFF]; };

  CPU.prototype.readBit = function (bitAddr, latch) {
    bitAddr &= 0xFF;
    if (bitAddr < 0x80) {
      var b = this.iram[0x20 + (bitAddr >> 3)];
      return (b >> (bitAddr & 7)) & 1;
    }
    return (this.readDirect(bitAddr & 0xF8, latch) >> (bitAddr & 7)) & 1;
  };
  CPU.prototype.writeBit = function (bitAddr, v) {
    bitAddr &= 0xFF;
    v = v ? 1 : 0;
    if (bitAddr < 0x80) {
      var a = 0x20 + (bitAddr >> 3);
      var b = this.iram[a];
      var nb = v ? (b | (1 << (bitAddr & 7))) : (b & ~(1 << (bitAddr & 7)));
      this._writeIram(a, nb);
    } else {
      var sa = bitAddr & 0xF8;
      var sb = this.sfr[sa];
      var snb = v ? (sb | (1 << (bitAddr & 7))) : (sb & ~(1 << (bitAddr & 7)));
      this._writeSfr(sa, snb);
    }
  };

  /* ------------------------------------------------------------ 单步执行 */

  var rel8 = OP.sign8;

  // STC15F2K60S2, family manual §§6.1.7, 6.6–6.9 and chapter 7.
  const TL=[0x8a,0x8b,0xd7], TH=[0x8c,0x8d,0xd6];
  const FAST=[128,64,4], CIN=[16,32,2], COUT=[32,16,1];
  const IRQ=['INT0','Timer0','INT1','Timer1','UART1','ADC','LVD','PCA',
    'UART2','SPI','INT2','INT3','Timer2',null,null,null,'INT4'];
  // Hardware entry is accounted for before the first ISR instruction. The
  // four-clock LCALL cost is an approximation, not measured interrupt latency.
  const ENTRY=OP.byOp[0x12].cycles;
  function mode(s,i){return i===2?0:(s[0x89]>>(4*i))&3;}
  function enabled(cpu,i,external){
    const s=cpu.sfr;
    if(i===2) return (s[0x8e]&24)===(external?24:16);
    const m=s[0x89]>>(4*i);
    return !!(s[0x88]&(16<<(2*i))) && !!(m&4)===external &&
      !(i===1&&(m&3)===3) && (!(m&8)||!!(cpu.lastP3&(4<<i)));
  }
  function advance(cpu,i,n){
    if(!n) return;
    const t=cpu.timers[i],s=cpu.sfr,m=mode(s,i);
    const limit=m===2?256:65536;
    let count=(m===2?0:s[TH[i]]<<8)+s[TL[i]]+n;
    if(count>=limit){
      const reload=m===1?0:m===2?s[TH[i]]:t.reload;
      const period=limit-reload;
      const wraps=1+Math.floor((count-limit)/period);
      t.overflows+=wraps;
      count=reload+(count-limit)%period;
      if(i<2) s[0x88]|=32<<(2*i);
      else if(s[0xaf]&4) cpu.hiddenIRQ|=1<<12;
      if((wraps&1)&&(s[0x8f]&(1<<i))) cpu.clockLevels^=COUT[i];
    }
    s[TL[i]]=count&255;
    if(m!==2) s[TH[i]]=count>>>8;
  }
  function tick(cpu,i,clocks){
    if(!enabled(cpu,i,false)) return;
    const t=cpu.timers[i];
    if(!(cpu.sfr[0x8e]&FAST[i])){
      clocks+=t.divider;
      t.divider=clocks%12;
      clocks=Math.floor(clocks/12);
    }
    advance(cpu,i,clocks);
  }
  CPU.prototype.tickTimer0=function(clocks){tick(this,0,clocks);};
  CPU.prototype.timerWrite=function(addr,v){
    if(addr>=0x8a&&addr<=0x8d||addr===0xd6||addr===0xd7){
      const i=addr>=0xd6?2:addr&1,t=this.timers[i];
      t.reload=addr===TL[i]?(t.reload&0xff00)|v:(t.reload&255)|(v<<8);
    }
    if(addr===0xaf&&!(v&4)) this.hiddenIRQ&=~(1<<12);
    if(addr===0x8f){
      if(!(v&16)) this.hiddenIRQ&=~(1<<10);
      if(!(v&32)) this.hiddenIRQ&=~(1<<11);
      if(!(v&64)) this.hiddenIRQ&=~(1<<16);
      this.clockMask=(v&1?32:0)|(v&2?16:0)|(v&4?1:0);
    }
    if(addr===0xb0||addr===0x8f) this.sampleP3();
  };
  // Edges can come from software, UART, the timer clock mux or the board.
  CPU.prototype.sampleP3=function(){
    const s=this.sfr;
    for(let pass=0;pass<4;pass++){
      const now=this.readDirect(0xb0),changed=this.lastP3^now;
      if(!changed) break;
      const fall=changed&~now;
      this.lastP3=now;
      if((changed&4)&&(!(s[0x88]&1)||(fall&4))) s[0x88]|=2;
      if((changed&8)&&(!(s[0x88]&4)||(fall&8))) s[0x88]|=8;
      if((fall&64)&&(s[0x8f]&16)) this.hiddenIRQ|=1<<10;
      if((fall&128)&&(s[0x8f]&32)) this.hiddenIRQ|=1<<11;
      if((fall&1)&&(s[0x8f]&64)) this.hiddenIRQ|=1<<16;
      const before=this.clockLevels;
      for(let i=0;i<3;i++) if((fall&CIN[i])&&enabled(this,i,true)) advance(this,i,1);
      if(before===this.clockLevels) break;
    }
  };
  CPU.prototype.advanceTimersTo=function(time){
    const clocks=time-this.timerTime;
    if(clocks<=0) return;
    this.timerTime=time;
    const s=this.sfr,levels=this.clockLevels;
    if(s[0x88]&16) tick(this,0,clocks);
    if(s[0x88]&64) tick(this,1,clocks);
    if(s[0x8e]&16) tick(this,2,clocks);
    if(levels!==this.clockLevels) this.sampleP3();
  };
  // Split board time at clock output edges, even inside a long instruction.
  CPU.prototype.nextClockEdge=function(){
    let delta=Infinity;
    const s=this.sfr;
    for(let i=0;i<3;i++){
      if(!(s[0x8f]&(1<<i))||!enabled(this,i,false)) continue;
      let ticks=(mode(s,i)===2?256:65536-(s[TH[i]]<<8))-s[TL[i]];
      if(!(s[0x8e]&FAST[i])) ticks=ticks*12-this.timers[i].divider;
      delta=Math.min(delta,ticks);
    }
    return this.timerTime+delta;
  };
  CPU.prototype.pendingInterrupts=function(){
    const s=this.sfr,ie=s[0xa8],ie2=s[0xaf],tc=s[0x88];
    let bits=this.hiddenIRQ;
    if(tc&2) bits|=1;
    if(tc&32) bits|=2;
    if(tc&8) bits|=4;
    if(tc&128) bits|=8;
    if(s[0x98]&3) bits|=16;
    if(s[0xbc]&16) bits|=32;
    if(s[0x87]&32) bits|=64;
    bits&=(ie&127)|~127;
    if(((s[0xd8]&128)&&(s[0xd9]&1))||((s[0xd8]&1)&&(s[0xda]&1))||
       ((s[0xd8]&2)&&(s[0xdb]&1))||((s[0xd8]&4)&&(s[0xdc]&1))) bits|=128;
    if((ie2&1)&&(s[0x9a]&3)) bits|=256;
    if((ie2&2)&&(s[0xcd]&128)) bits|=512;
    return bits;
  };
  CPU.prototype.acceptInterrupt=function(){
    const s=this.sfr,ie=s[0xa8],nmi=(s[0x89]&3)===3&&(ie&2)&&(s[0x88]&32);
    if(!nmi&&!(ie&128)) return;
    const current=this.isrStack.at(-1)?.priority??-1;
    let priority=2,id=1;
    if(!nmi){
      if(current>=1) return;
      const pending=this.pendingInterrupts();
      if(!pending) return;
      const high=pending&(s[0xb8]|((s[0xb5]&3)<<8));
      priority=high?1:0;
      // Lowest vector wins among peers. INT2–4 and T2 are fixed low.
      const mask=high||pending;
      id=31-Math.clz32(mask&-mask);
    }
    if(priority<=current) return;
    if(id<4) s[0x88]&=~[2,32,8,128][id];
    else if(id>=10) this.hiddenIRQ&=~(1<<id);
    const timer=id===1?0:id===3?1:id===12?2:-1;
    if(timer>=0){
      this.timers[timer].busy=true;
      this.timers[timer].interrupts++;
    }
    const vector=3+8*id,resume=this.pc;
    this.isrStack.push({id,priority,timer,name:IRQ[id],resume});
    this.irqCounts[id]++;
    this.entryClocks=ENTRY;
    this.setSP(this.getSP()+1);
    this.writeIndirect(this.getSP(),resume&255);
    this.setSP(this.getSP()+1);
    this.writeIndirect(this.getSP(),resume>>8);
    this.notes.push(IRQ[id]+' 中断 → '+vector.toString(16).toUpperCase().padStart(4,'0')+'H');
    return vector;
  };
  CPU.prototype.endInterrupt=function(){
    const frame=this.isrStack.pop();
    if(frame?.timer>=0) this.timers[frame.timer].busy=this.isrStack.some(f=>f.timer===frame.timer);
  };
  STC.interruptNames=IRQ;
  /**
   * 执行一条指令。
   * @returns {null|object} 本步信息 {pc, opcode, bytes, mnemonic, text, cycles, writes, jumped, target}
   */
  CPU.prototype.step = function (monitor) {
    this.writes = [];
    this.notes = [];
    var startPc = this.pc & 0xFFFF;
    var opcode = this.rom[startPc];
    var entry = OP.byOp[opcode];
    if(this.peripheral?.keys.size) this.sampleP3();
    const elapsed=(entry?entry.cycles:1)+this.entryClocks;
    this.entryClocks=0;
    // The board schedules clock edges itself. Standalone execution still
    // needs to expose multiple edges within a single instruction to the scope.
    if(this.clockMask){
      for(let t=this.nextClockEdge();t<=this.cycles+elapsed;t=this.nextClockEdge()){
        this.advanceTimersTo(t);
        monitor?.external(this,0xb0,t);
      }
    }
    this.advanceTimersTo(this.cycles+elapsed);
    if (!entry) {
      this.notes.push('操作码 ' + OP.hex(opcode) + ' 为保留/未定义操作码，模拟器按单字节 NOP 处理');
      this.pc = (startPc + 1) & 0xFFFF;
      const vector=this.acceptInterrupt();
      if(vector!==undefined) this.pc=vector;
      this.cycles+=elapsed;
      this.steps++;
      return {
        pc: startPc, opcode: opcode, bytes: [opcode], mnemonic: '.DB',
        text: '.DB ' + OP.hex(opcode), cycles: elapsed, writes: this.writes, jumped: vector!==undefined, target: vector??null,
        notes: this.notes
      };
    }

    var bytes = [];
    for (var bi = 0; bi < entry.len; bi++) bytes.push(this.rom[(startPc + bi) & 0xFFFF]);

    var self = this;
    /* 取操作数的“值”：直接地址、立即数、位地址、跳转目标 */
    function opVal(i) {
      var kind = entry.kinds[i], b = 1;
      for (var k = 0; k < i; k++) b += OP.KIND_INFO[entry.kinds[k]].bytes;
      switch (kind) {
        case 'direct':
          if (entry.rev) return i === 0 ? bytes[2] : bytes[1];
          return bytes[b];
        case 'bit': case '/bit': case '#immed': case 'rel': case 'addr11':
          return bytes[b];
        case '#immed16': case 'addr16':
          return (bytes[b] << 8) | bytes[b + 1];
        default:
          return null;
      }
    }
    /* 取操作数的“内存内容” */
    function rd(i) {
      var kind = entry.kinds[i];
      switch (kind) {
        case 'A': return self.getA();
        case 'B': return self.getB();
        case 'C': return self.flag('CY');
        case 'AB': return self.getA();
        case 'DPTR': return self.getDPTR();
        case 'Rn': return self.getRn(entry.rn);
        case '@R0': return self.readIndirect(self.getRn(0));
        case '@R1': return self.readIndirect(self.getRn(1));
        case 'direct': return self.readDirect(opVal(i));
        case '#immed': case '#immed16': return opVal(i);
        case 'bit': return self.readBit(opVal(i));
        case '/bit': return self.readBit(opVal(i)) ^ 1;
        default: return 0;
      }
    }
    function wr(i, v) {
      var kind = entry.kinds[i];
      switch (kind) {
        case 'A': self.setA(v & 0xFF); break;
        case 'B': self.setB(v & 0xFF); break;
        case 'C': self.writeBit(BIT_CY, v & 1); break;
        case 'Rn': self.setRn(entry.rn, v & 0xFF); break;
        case '@R0': self.writeIndirect(self.getRn(0), v & 0xFF); break;
        case '@R1': self.writeIndirect(self.getRn(1), v & 0xFF); break;
        case 'direct': self.writeDirect(opVal(i), v & 0xFF); break;
        case 'bit': self.writeBit(opVal(i), v & 1); break;
        case 'DPTR': self.setDPTR(v & 0xFFFF); break;
      }
    }
    function jumpTo(target) {
      self.pc = target & 0xFFFF;
      jumped = true;
      branch = target & 0xFFFF;
    }

    var jumped = false, branch = null;
    /* 默认 PC 前进 */
    this.pc = (startPc + entry.len) & 0xFFFF;

    var m = entry.mnemonic, kinds = entry.kinds;
    var a, b2, r, c;

    switch (m) {
      case 'NOP': break;

      case 'MOV': {
        var dst = kinds[0], srcK = kinds[1];
        var v = rd(1);
        wr(0, v);
        break;
      }
      case 'MOVX': {
        if (kinds[0] === 'A') {
          var addr = (kinds[1] === '@DPTR') ? this.getDPTR() : this.getRn(kinds[1] === '@R0' ? 0 : 1);
          this.setA(this.readXram(addr));
        } else {
          var addr2 = (kinds[0] === '@DPTR') ? this.getDPTR() : this.getRn(kinds[0] === '@R0' ? 0 : 1);
          this.writeXram(addr2, this.getA());
        }
        break;
      }
      case 'MOVC': {
        /* 查表：把「基址 + A → 实际读到的代码地址」写进本步说明，避免 @A+PC 的基址算错 */
        var useDptr = (kinds[1] === '@A+DPTR');
        var base = useDptr ? this.getDPTR() : this.pc;
        var idx = this.getA();
        var codeAddr = (base + idx) & 0xFFFF;
        this.setA(this.readRom(codeAddr));
        this.notes.push('查表：' + (useDptr ? 'DPTR' : 'PC(本条之后)') + '=' + OP.hex(base, 4) +
          ' + A=' + OP.hex(idx) + ' → 读代码空间 ' + OP.hex(codeAddr, 4) + ' = ' + OP.hex(this.getA()));
        break;
      }
      case 'ADD': case 'ADDC': case 'SUBB': {
        a = this.getA();
        b2 = rd(1) & 0xFF;
        c = (m === 'ADD') ? 0 : this.flag('CY');
        if (m === 'SUBB') {
          r = a - b2 - c;
          this.setFlag('CY', r < 0 ? 1 : 0);
          this.setFlag('AC', ((a & 0x0F) - (b2 & 0x0F) - c) < 0 ? 1 : 0);
          this.setFlag('OV', (((a ^ b2) & (a ^ (r & 0xFF))) & 0x80) ? 1 : 0);
          this.setA(r & 0xFF);
        } else {
          r = a + b2 + c;
          this.setFlag('CY', r > 0xFF ? 1 : 0);
          this.setFlag('AC', ((a & 0x0F) + (b2 & 0x0F) + c) > 0x0F ? 1 : 0);
          this.setFlag('OV', (((a ^ (r & 0xFF)) & (b2 ^ (r & 0xFF))) & 0x80) ? 1 : 0);
          this.setA(r & 0xFF);
        }
        break;
      }
      case 'ANL': case 'ORL': case 'XRL': {
        var f = m === 'ANL' ? function (x, y) { return x & y; }
              : m === 'ORL' ? function (x, y) { return x | y; }
              : function (x, y) { return x ^ y; };
        if (kinds[0] === 'C') {
          /* ANL/ORL C,bit 与 C,/bit */
          this.setFlag('CY', f(this.flag('CY'), rd(1)) & 1);
        } else if (kinds[0] === 'direct') {
          this.writeDirect(opVal(0), f(this.readDirect(opVal(0), true), rd(1)));
        } else {
          this.setA(f(this.getA(), rd(1)));
        }
        break;
      }
      case 'INC': case 'DEC': {
        var delta = (m === 'INC') ? 1 : -1;
        if (kinds[0] === 'DPTR') {
          this.setDPTR((this.getDPTR() + 1) & 0xFFFF);
        } else {
          wr(0, ((kinds[0] === 'direct' ? this.readDirect(opVal(0), true) : rd(0)) + delta) & 0xFF);
        }
        break;
      }
      case 'MUL': {
        var prod = this.getA() * this.getB();
        this.setA(prod & 0xFF);
        this.setB((prod >> 8) & 0xFF);
        this.setFlag('CY', 0);
        this.setFlag('OV', (prod > 0xFF) ? 1 : 0);
        break;
      }
      case 'DIV': {
        var num = this.getA(), den = this.getB();
        if (den === 0) {
          this.setA(0); this.setB(0);
          this.setFlag('OV', 1);
          this.notes.push('除数为 0：硬件行为未定义，本模拟器置 A=0、B=0、OV=1');
        } else {
          this.setA(Math.floor(num / den));
          this.setB(num % den);
          this.setFlag('OV', 0);
        }
        this.setFlag('CY', 0);
        break;
      }
      case 'DA': {
        /* 标准 8051 十进制调整：先修低 4 位，再修高 4 位 */
        a = this.getA();
        var cy = this.flag('CY');
        if ((a & 0x0F) > 9 || this.flag('AC')) {
          var t1 = a + 0x06;
          if (t1 > 0xFF) cy = 1;
          a = t1 & 0xFF;
        }
        if (((a >> 4) & 0x0F) > 9 || cy) {
          var t2 = a + 0x60;
          if (t2 > 0xFF) cy = 1;
          a = t2 & 0xFF;
        }
        this.setA(a & 0xFF);
        this.setFlag('CY', cy ? 1 : 0);
        break;
      }
      case 'CLR': {
        if (kinds[0] === 'A') this.setA(0);
        else if (kinds[0] === 'C') this.setFlag('CY', 0);
        else this.writeBit(opVal(0), 0);
        break;
      }
      case 'CPL': {
        if (kinds[0] === 'A') this.setA(~this.getA() & 0xFF);
        else if (kinds[0] === 'C') this.setFlag('CY', this.flag('CY') ^ 1);
        else this.writeBit(opVal(0), this.readBit(opVal(0), true) ^ 1);
        break;
      }
      case 'SETB': {
        if (kinds[0] === 'C') this.setFlag('CY', 1);
        else this.writeBit(opVal(0), 1);
        break;
      }
      case 'RL': a = this.getA(); this.setA(((a << 1) | (a >> 7)) & 0xFF); break;
      case 'RR': a = this.getA(); this.setA(((a >> 1) | (a << 7)) & 0xFF); break;
      case 'RLC': a = this.getA(); c = this.flag('CY'); this.setFlag('CY', (a >> 7) & 1); this.setA(((a << 1) | c) & 0xFF); break;
      case 'RRC': a = this.getA(); c = this.flag('CY'); this.setFlag('CY', a & 1); this.setA(((a >> 1) | (c << 7)) & 0xFF); break;
      case 'SWAP': a = this.getA(); this.setA(((a >> 4) | (a << 4)) & 0xFF); break;

      case 'XCH': {
        var oldA = this.getA();
        this.setA(rd(1));
        wr(1, oldA);
        break;
      }
      case 'XCHD': {
        var oldA2 = this.getA();
        var mem = rd(1);
        this.setA((oldA2 & 0xF0) | (mem & 0x0F));
        wr(1, (mem & 0xF0) | (oldA2 & 0x0F));
        break;
      }
      case 'PUSH': {
        this.setSP((this.getSP() + 1) & 0xFF);
        this.writeIndirect(this.getSP(), this.readDirect(opVal(0)));
        break;
      }
      case 'POP': {
        this.writeDirect(opVal(0), this.readIndirect(this.getSP()));
        this.setSP((this.getSP() - 1) & 0xFF);
        break;
      }

      case 'SJMP': jumpTo((this.pc + rel8(opVal(0))) & 0xFFFF); break;
      case 'AJMP': jumpTo(((this.pc & 0xF800) | ((entry.page << 8) | opVal(0))) & 0xFFFF); break;
      case 'LJMP': jumpTo(opVal(0)); break;
      case 'ACALL': case 'LCALL': {
        var target = (m === 'ACALL') ? ((this.pc & 0xF800) | ((entry.page << 8) | opVal(0))) : opVal(0);
        var ret = this.pc;
        this.setSP((this.getSP() + 1) & 0xFF);
        this.writeIndirect(this.getSP(), ret & 0xFF);
        this.setSP((this.getSP() + 1) & 0xFF);
        this.writeIndirect(this.getSP(), (ret >> 8) & 0xFF);
        jumpTo(target);
        break;
      }
      case 'RET': case 'RETI': {
        var hi = this.readIndirect(this.getSP());
        this.setSP((this.getSP() - 1) & 0xFF);
        var lo = this.readIndirect(this.getSP());
        this.setSP((this.getSP() - 1) & 0xFF);
        jumpTo(((hi << 8) | lo) & 0xFFFF);
        if (m === 'RETI') this.endInterrupt();
        break;
      }
      case 'JMP': jumpTo((this.getA() + this.getDPTR()) & 0xFFFF); break;

      case 'JC': if (this.flag('CY')) jumpTo((this.pc + rel8(opVal(0))) & 0xFFFF); break;
      case 'JNC': if (!this.flag('CY')) jumpTo((this.pc + rel8(opVal(0))) & 0xFFFF); break;
      case 'JZ': if (this.getA() === 0) jumpTo((this.pc + rel8(opVal(0))) & 0xFFFF); break;
      case 'JNZ': if (this.getA() !== 0) jumpTo((this.pc + rel8(opVal(0))) & 0xFFFF); break;
      case 'JB': if (this.readBit(opVal(0))) jumpTo((this.pc + rel8(opVal(1))) & 0xFFFF); break;
      case 'JNB': if (!this.readBit(opVal(0))) jumpTo((this.pc + rel8(opVal(1))) & 0xFFFF); break;
      case 'JBC': {
        if (this.readBit(opVal(0), true)) {
          this.writeBit(opVal(0), 0);
          jumpTo((this.pc + rel8(opVal(1))) & 0xFFFF);
        }
        break;
      }
      case 'DJNZ': {
        var nv = ((kinds[0] === 'direct' ? this.readDirect(opVal(0), true) : rd(0)) - 1) & 0xFF;
        wr(0, nv);
        if (nv !== 0) jumpTo((this.pc + rel8(opVal(1))) & 0xFFFF);
        break;
      }
      case 'CJNE': {
        var x = rd(0), y = rd(1);
        if (x !== y) {
          this.setFlag('CY', x < y ? 1 : 0);
          jumpTo((this.pc + rel8(opVal(2))) & 0xFFFF);
        }
        break;
      }
      default:
        this.notes.push('未实现指令 ' + m + '（按 NOP 处理）');
        break;
    }

    if(m!=='RETI'){
      const vector=this.acceptInterrupt();
      if(vector!==undefined) jumpTo(vector);
    }
    var ret2 = {
      pc: startPc,
      opcode: opcode,
      bytes: bytes,
      mnemonic: entry.mnemonic,
      text: this.fast ? entry.mnemonic : OP.disasm(this.rom, startPc, {
        directName: function (x) { return CHIP.directName(x); },
        bitName: function (x) { return CHIP.bitNameShort(x); }
      }).text,
      cycles: elapsed,
      writes: this.writes,
      jumped: jumped,
      target: branch,
      notes: this.notes
    };
    this.cycles += elapsed;
    this.steps++;
    return ret2;
  };

  /** 连续执行到某个地址或太多步为止 */
  CPU.prototype.runTo = function (targetPc, maxSteps) {
    maxSteps = maxSteps || 2000000;
    var n = 0;
    while (n < maxSteps) {
      this.step();
      n++;
      if (targetPc !== null && targetPc !== undefined && (this.pc & 0xFFFF) === (targetPc & 0xFFFF)) break;
    }
    return n;
  };

  STC.CPU = CPU;
})(typeof window !== 'undefined' ? window : globalThis);
