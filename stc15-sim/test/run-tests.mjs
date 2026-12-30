/* =============================================================================
 * 自动化测试：汇编器编码 + CPU 指令语义 + 全覆盖扫描
 * 运行： node test/run-tests.mjs
 * ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STC } from './loader.mjs';

/* 相对脚本自身定位仓库里的 research/（而不是 process.cwd()），
   这样从仓库根目录或 stc15-sim/ 目录运行都能找到权威数据 */
const RESEARCH_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'research');

let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; }
  catch (e) { failed++; failures.push({ name, msg: e.message }); }
}
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error((msg || '') + ` 期望 ${b}，实际 ${a}`);
}
function ok(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }
function hx(v, w = 2) { return (v >>> 0).toString(16).toUpperCase().padStart(w, '0'); }

function asm(src) { return STC.assembler.assemble(src); }
function asmOk(src) {
  const r = asm(src);
  if (!r.ok) throw new Error('汇编出错：' + r.errors.map(e => `第${e.line}行 ${e.msg}`).join(' | '));
  return r;
}
function bytes(r, addr, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(r.rom[(addr + i) & 0xFFFF]);
  return out;
}
/** 编码一条指令并返回机器码 */
function enc(line) { return bytes(asmOk('ORG 0\n' + line + '\nEND'), 0, 4).slice(0, -0); }

function cpuOf(src, entry) {
  const r = asmOk(src);
  const cpu = new STC.CPU();
  cpu.loadRom(r.rom, entry === undefined ? r.entry : entry);
  return { cpu, r };
}
function stepN(cpu, n) { for (let i = 0; i < n; i++) cpu.step(); }

// Exercise slave devices through SDA and SCL transitions, including the ninth clock.
function wireBus() {
  const b=new STC.Circuit();
  const c=b.add('U1','SJMP $');
  const bus=c.bus=new STC.i2c.Bus(c,'P1.0','P1.1');
  function line(pin,value) { c.cpu.writeBit(pin,value); bus.sample(); }
  const sda=v=>line(0x91,v), scl=v=>line(0x90,v);
  function start() { sda(1); scl(1); sda(0); scl(0); }
  function stop() { sda(0); scl(1); sda(1); }
  function send(value) {
    for (let i=7;i>=0;i--) { sda((value>>i)&1); scl(1); scl(0); }
    sda(1); scl(1);
    const ack=!c.cpu.readBit(0x91);
    scl(0);
    return ack;
  }
  function read(more) {
    let value=0;
    sda(1);
    for(let i=0;i<8;i++) { scl(1); value=value*2+c.cpu.readBit(0x91); scl(0); }
    sda(more?0:1); scl(1); scl(0); sda(1);
    return value;
  }
  function write(...values) {
    start();
    for (const value of values) ok(send(value),'NACK '+hx(value));
    stop();
  }
  return {b,c,bus,start,stop,send,read,write};
}

test('I²C：地址不符与 OLED 读请求 NACK，SDA 在 ACK 后释放',()=>{
  const {bus,c,start,stop,send}=wireBus();
  bus.devices.set(60,new STC.i2c.types.oled());
  for (const addr of [0x7a,0x79,0x78]) {
    start(); eq(send(addr),addr===0x78); eq(c.cpu.readBit(0x91),1); stop();
  }
});

test('SSD1306：页定位、显示开关、镜像和反显',()=>{
  const {bus,write}=wireBus(), d=new STC.i2c.types.oled();
  bus.devices.set(61,d);
  write(0x7a,0,0xb2,0x11,0x05);
  write(0x7a,64,0x80);
  eq(d.ram[277],128); eq(d.pixel(21,23),false);
  write(0x7a,0,0xaf); eq(d.pixel(21,23),true);
  write(0x7a,0,0xa0,0xc0); eq(d.pixel(106,40),true);
  write(0x7a,0,0xa7); eq(d.pixel(106,40),false);
  write(0x7a,0,0xa5); eq(d.pixel(106,40),true);
  write(0x7a,0,0xae); eq(d.pixel(106,40),false);
});

test('SSD1306：水平与垂直寻址、命令续传、地址窗口回绕',()=>{
  const {bus,write}=wireBus(), d=new STC.i2c.types.oled();
  bus.devices.set(60,d);
  for(const mode of [0,1]) {
    write(0x78,0x80,0x20,0,mode,0x21,0,1,0x22,0,1);
    write(0x78,64,1,2,3,4,5);
    eq([d.ram[0],d.ram[1],d.ram[128],d.ram[129]],mode?[5,3,2,4]:[5,2,3,4]);
  }
});

test('AT24C02：8 字节页回绕、复位保存、重复起始和连续读',()=>{
  const {bus,b,start,stop,send,read,write}=wireBus(), d=new STC.i2c.types.eeprom();
  bus.devices.set(0x50,d);
  write(0xa0,7,0x12,0xab,0xcd);
  eq(d.memory[7],0x12); eq(d.memory[8],255);
  b.reset();
  start();ok(send(0xa0));ok(send(0));start();ok(send(0xa1));
  eq([read(true),read(false)],[0xab,0xcd]);stop();
});

test('PCF8574：端口锁存和外部开关共同控制读回电平',()=>{
  const {bus,start,stop,send,read,write}=wireBus(),d=new STC.i2c.types.pcf();
  bus.devices.set(32,d);
  write(64,0xf3); d.inputs=0x3f;
  start();ok(send(65));eq(read(false),0x33);stop();
});

test('OLED 示例：CPU 逐指令通过 I²C 驱动屏幕，切换输入后末页和 P2 同步更新',()=>{
  const b=new STC.Circuit(), c=b.add('U1',STC.oledDemo);
  const bus=c.bus=new STC.i2c.Bus(c,'P1.0','P1.1');
  const d=new STC.i2c.types.oled(),p=new STC.i2c.types.pcf();
  bus.devices.set(60,d);bus.devices.set(32,p);
  b.advance(220000);
  ok(d.pixel(6,6)); eq(d.ram[896],126);
  p.inputs=0x7f;b.advance(65000);
  eq([c.cpu.sfr[160],d.ram[896],d.ram[912]],[127,66,126]);
  b.reset();eq(d.on,false);eq(bus.history.length,0);
});

function pair() {
  const board = new STC.Circuit();
  const a = board.add('U1', STC.boardPrograms.sender), b = board.add('U2');
  board.connect(a, b);
  board.connect(b, a);
  return { board, a, b };
}

test('断点：整板遇到另一颗芯片的断点同步停下，继续可重复命中',()=>{
  const b=new STC.Circuit(), a=b.add('U1','SJMP $'), c=b.add('U2','INC A\nSJMP 0');
  STC.debug.points(c.cpu).addresses.add(1);
  b.advance(5000,true);
  eq([b.hit.id,c.cpu.pc,c.cpu.getA()],[c.id,1,1]);
  ok(b.time<5000);ok(!b.checkBreaks());
  b.advance(5000,true);
  eq([b.hit.id,c.cpu.pc,c.cpu.getA()],[c.id,1,2]);
});
test('回退：重放双机串口在途帧、寄存器、RAM 和引脚',()=>{
  const {board:b,a,b:c}=pair();
  b.history=new STC.debug.Timeline(b);
  const state=()=>JSON.stringify([b.time,b.links.map(l=>l.count),b.events,...[a,c].map(x=>[
    x.cpu.pc,x.cpu.iram,x.cpu.sfr,x.cpu.cycles,x.cpu.steps,x.tx?.bit,x.next,x.pins.pins,x.rx])]);
  b.advance(18000);
  while(!a.tx||a.tx.bit<3) b.tick();
  const then=state();
  b.tick();ok(b.history.back());eq(state(),then);
  b.step(c);const prior=state();
  b.step(c);ok(b.history.back(c));eq(state(),prior);
  b.reset();ok(!b.history.back(c));
});
test('回退：恢复 XRAM、定时器和 GPIO，能切换到新执行分支',()=>{
  const b=new STC.Circuit(), c=b.add('U1','SETB TR0\nMOV DPTR,#10H\nMOV A,#42H\nMOVX @DPTR,A\nCPL P1.0\nSJMP $');
  b.history=new STC.debug.Timeline(b);
  for(let i=0;i<3;i++) b.step(c);
  const ticks=c.cpu.sfr[0x8a];
  b.step(c);b.step(c);eq(c.cpu.xram[16],66);
  ok(b.history.back(c));ok(b.history.back(c));
  eq([c.cpu.xram[16],c.cpu.sfr[0x8a],c.pins.pins['P1.0'].level],[0,ticks,1]);
  b.step(c);eq(c.cpu.xram[16],66);
  b.inputs(c,[['P1.0',0]]);ok(!b.history.back(c));
});
test('回退：保留 OLED 器件身份和总线内部状态',()=>{
  const b=new STC.Circuit(),c=b.add('U1',STC.oledDemo);
  const bus=c.bus=new STC.i2c.Bus(c,'P1.0','P1.1'),d=new STC.i2c.types.oled();
  bus.devices.set(60,d);
  b.advance(30000);
  b.history=new STC.debug.Timeline(b);
  for(let i=0;i<200;i++) b.step(c);
  const snapshot=()=>JSON.stringify([bus.state,bus.byte,bus.bits,bus.history,d.ram,d.x,b.time]);
  const before=snapshot();
  b.step(c);ok(b.history.back(c));
  eq(snapshot(),before);ok(bus.devices.get(60)===d);
});
test('逻辑分析仪：UART 8N1、I²C 地址及 ACK、SPI 模式 0、CSV/VCD',()=>{
  const uart=[{t:0,v:1},{t:10,v:0}];
  for(let i=0;i<8;i++) uart.push({t:20+i*10,v:(0xa5>>i)&1});
  uart.push({t:100,v:1});
  eq(STC.scope.decode('uart',uart,[],10,110)[0].text,'0xA5');
  const clk=[{t:0,v:1}],data=[{t:0,v:1},{t:1,v:0}];
  for(let i=0;i<9;i++){
    clk.push({t:2+3*i,v:0},{t:4+3*i,v:1});
    const v=i===8?0:(0x78>>(7-i))&1;
    if(v!==data.at(-1).v) data.push({t:3+3*i,v});
  }
  eq(STC.scope.decode('i2c',clk,data,1,40)[0].text,'0x3C W ACK');
  eq(STC.scope.decode('spi',clk,data,1,40)[0].text,'0x78');
  const ch=[{name:'U1.P1.0',edges:uart}];
  ok(STC.scope.serialize(ch,0,110,1e6,false).includes('10,10,0'));
  ok(STC.scope.serialize(ch,0,110,1e6,true).includes('#10000000\n0!'));
});
test('PCB：双机计数回传、LED 和数码管输出', () => {
  const {board,a,b} = pair();
  board.advance(13000);
  eq([a.cpu.sfr[0x80],b.cpu.sfr[0x90],b.cpu.sfr[0xa0]], [5,5,0x6d]);
  eq(board.links.map(l=>l.count),[6,6]);
  eq(board.events.slice(-2).map(e=>[e.from,e.to,e.value]),[['U1','U2',5],['U2','U1',5]]);
});

test('PCB：串口帧按 8N1、低位在前驱动 TX/RX，完整一帧后才置位 RI/TI', () => {
  const board = new STC.Circuit();
  const a = board.add('U1','MOV SCON,#50H\nMOV SBUF,#55H\nSJMP $');
  const b = board.add('U2','MOV SCON,#50H\nSJMP $');
  board.connect(a,b);
  board.advance(6 + 1041);
  eq(board.events.length,0);
  eq(a.pins.pins['P3.1'].history,b.pins.pins['P3.0'].history);
  eq(a.pins.pins['P3.1'].edges,10);
  board.advance(1);
  eq([a.cpu.sfr[0x98],b.cpu.sfr[0x98],b.cpu.sfr[0x99]],[0x52,0x51,0x55]);
});

test('PCB：同一发送端可连接多个接收端，拒绝 RX 冲突', () => {
  const {board,a,b}=pair();
  const c=board.add('U3');
  board.connect(a,c);
  let rejected=false;
  try { board.connect(b,c); } catch (_) { rejected=true; }
  ok(rejected);
  board.advance(13000);
  eq(c.cpu.sfr[0x90],5);
  board.remove(b);
  eq(board.links.length,1);
  eq(board.links[0].to.id,'U3');
});

test('PCB：波特率不符和 REN 未打开均不交付数据', () => {
  const {board,b}=pair();
  b.baud=9600;
  board.advance(1100);
  eq(board.events[0].status,'波特率不符');
  eq(b.cpu.sfr[0x98]&1,0);
  b.baud=115200;
  board.reset();
  board.advance(500);
  b.cpu.sfr[0x98]=0x40;
  board.advance(600);
  eq(board.events[0].status,'接收未启用');
});

test('PCB：断开进行中的帧立即释放 RX，复位清除队列', () => {
  const {board,a,b}=pair();
  board.advance(100);
  eq(b.cpu.readBit(0xb0),0);
  board.disconnect(board.links[0]);
  eq(b.cpu.readBit(0xb0),1);
  board.advance(1000);
  eq(board.events[0].status,'未连接');
  board.reset();
  eq([board.time,a.cpu.steps,b.cpu.steps,board.events.length,a.tx],[0,0,0,0,null]);
});

test('电平源：高低驱动、锁存、读引脚、冲突和释放',()=>{
  const board=new STC.Circuit();
  const a=board.add('U1','MOV P3M1,#28H\nCLR P3.5\nMOV A,P3\nSJMP $');
  board.step(a);board.step(a);
  const pin=()=>a.pins.pins['P3.5'].level;
  eq(pin(),'Z');
  board.inputs(a,[['P3.5',1],['P3.3',0]]);
  board.step(a);
  eq([a.cpu.getA(),a.cpu.readDirect(0xb0,true),pin()],[0xf7,0xdf,1]);
  board.inputs(a,[['P3.5',1],['P3.5',0]]);
  eq([pin(),a.cpu.readBit(0xb5)],[0,0]);
  board.inputs(a,[]);
  eq([pin(),a.cpu.readBit(0xb5)],['Z',0]);
});
test('电平源：端口独立、复位保持且释放不覆盖其他外部输入',()=>{
  const b=new STC.Circuit(),a=b.add('U1'),other=b.add('U2');
  b.inputs(a,[['P1.1',0],['P4.2',0],['P3.0',1]]);
  b.reset();
  eq([a.cpu.readBit(0x91),a.cpu.readBit(0xc2),other.cpu.readBit(0x91)],[0,0,1]);
  b.drive(a,1,false);
  b.inputs(a,[]);
  eq([a.cpu.readBit(0xb0),a.cpu.readBit(0x91)],[0,1]);
});

test('PCB：开关只影响引脚输入，读改写仍访问锁存器', () => {
  const board=new STC.Circuit();
  const a=board.add('U1','MOV A,P3\nANL P3,#0FFH\nSJMP $');
  board.key(a,true);
  board.resetChip(a);
  board.step(a);
  board.step(a);
  eq([a.cpu.getA(),a.cpu.sfr[0xb0]],[0xfb,0xff]);
  board.key(a,false);
  eq(a.cpu.readBit(0xb2),1);
});

test('PCB：子界面单步同步推进其他 CPU，程序和 RAM 独立', () => {
  const board=new STC.Circuit();
  const a=board.add('U1','DIV AB'), b=board.add('U2','NOP\nINC A\nSJMP $');
  board.step(a);
  eq([a.cpu.steps,b.cpu.steps,b.cpu.getA(),board.time],[1,3,1,6]);
  a.cpu.iram[40]=0xaa;
  eq(b.cpu.iram[40],0);
  board.resetChip(a);
  eq(b.cpu.getA(),1);
});

test('Keil：A51 与已知 Intel HEX 方波样例一致', () => {
  const read = name => fs.readFileSync(new URL('../examples/blink.' + name, import.meta.url), 'utf8');
  const src = asmOk(read('a51'));
  eq(STC.keil.exportHex(src), read('hex').trim().replace(/\r?\n/g, '\r\n') + '\r\n');
  const r = STC.keil.compile(read('hex'));
  eq(r.listing.map(row => row.addr), [0, 2]);
  eq(bytes(r, 0, 4), [0xb2, 0x90, 0x80, 0xfc]);
});

test('A51：段切换保留各段位置，DS 和 DBIT 不覆盖代码', () => {
  const r = asmOk('DSEG AT 30H\nCNT: DS 1\nBSEG AT 2\nFLAG: DBIT 1\nCSEG AT 0\nJMP MAIN\nDSEG\nTEMP: DS 1\nCSEG\nMAIN: MOV TEMP,CNT\nSETB FLAG\nCALL SUB\nSUB: RET\nEND');
  eq(bytes(r, 0, 12), [2,0,3,0x85,0x30,0x31,0xd2,2,0x12,0,11,0x22]);
  eq(r.codeBytes, 12);
  eq(r.used[0x30], 0);
});

test('A51：IDATA、XDATA 和 CODE 符号', () => {
  const r = asmOk('BUF IDATA 80H\nEXT XDATA 123H\nEXIT CODE 30H\nMOV R0,#BUF\nMOV DPTR,#EXT\nLJMP EXIT');
  eq(bytes(r, 0, 8), [0x78,0x80,0x90,1,0x23,2,0,0x30]);
});

test('A51：不支持的头文件、条件汇编、段溢出及错误跳转不能静默生成固件', () => {
  for (const source of ['$INCLUDE(OTHER.INC)', 'IF 0\nNOP\nENDIF', 'CSEG AT MISSING', 'DSEG AT 7FH\nDS 2',
    'DSEG\nNOP', 'AJMP 800H', 'NOP\nORG 0\nNOP']) ok(!asm(source).ok, source);
});

test('HEX：扩展段地址、线性地址、稀疏区域和显式 FF 字节往返', () => {
  const r = STC.keil.importHex(':020000020100FB\n:02100000FFFFF0\n:020000040000FA\n:0100000000FF\n:00000001FF');
  eq(r.used[0x2001], 1);
  eq(r.used[1], 0);
  const back = STC.keil.importHex(STC.keil.exportHex(r));
  eq(back.codeBytes, 3);
  eq(back.rom[0x2001], 255);
  eq(back.blockMap[0x20], 2);
});

test('HEX：校验、长度、越界、地址冲突和 EOF 检查', () => {
  const record = ':0100000000FF\n', eof = ':00000001FF';
  for (const text of [record, eof, record + record + eof, record + eof + '\n' + record,
    ':0100000000FE\n' + eof, ':01F00000000F\n' + eof, ':02000000FE\n' + eof,
    ':020000040001F9\n' + record + eof]) {
    let rejected = false;
    try { STC.keil.importHex(text); } catch (e) { rejected = /HEX 第/.test(e.message); }
    ok(rejected, text);
  }
});

test('HEX：跨 2KB 页边界的 AJMP 反汇编使用下一条指令所在页', () => {
  const r = asmOk('ORG 7FEH\nAJMP 810H');
  const imported = STC.keil.importHex(STC.keil.exportHex(r));
  ok(imported.listing[0].text.includes('0810'), imported.listing[0].text);
});

function tracePins(source, count) {
  const { cpu } = cpuOf(source);
  const monitor = new STC.PinMonitor();
  monitor.reset(cpu);
  for (let i = 0; i < count; i++) monitor.step(cpu, cpu.step().writes);
  return { cpu, monitor, pin: monitor.pins['P1.0'] };
}

test('GPIO：端口复位及 P5 保留位', () => {
  const { monitor } = tracePins('MOV P5,#0', 1);
  eq(Object.keys(monitor.pins).length, 46);
  eq(monitor.pins['P5.5'].level, 0);
  ok(!monitor.pins['P5.6']);
  eq(monitor.pins['P4.7'].level, 1);
});

test('GPIO：两条指令循环，按系统时钟测量且历史有界', () => {
  const { cpu, monitor, pin } = tracePins('LOOP: CPL P1.0\nSJMP LOOP', 1000);
  eq(pin.edges, 500);
  ok(pin.history.length <= 82);
  eq(monitor.measure(pin, cpu.cycles, 12), { us: 1, hz: 1e6, duty: 50 });
  eq(monitor.measure(pin, cpu.cycles, 6).us, 2);
  cpu.reset();
  monitor.reset(cpu);
  eq(monitor.pins['P1.0'].edges, 0);
});

test('GPIO：非对称波形、重复写入和停振', () => {
  const { cpu, monitor, pin } = tracePins('CLR P1.0\nCLR P1.0\nSETB P1.0\nCLR P1.0', 4);
  eq(pin.edges, 3);
  eq(monitor.measure(pin, cpu.cycles, 12).duty, 100 / 3);
  eq(monitor.measure(pin, cpu.cycles + 18, 12), null);
});

test('GPIO：高阻输入、开漏释放及低电平驱动', () => {
  const { monitor, pin } = tracePins('MOV P1M1,#3\nMOV P1M0,#5\nCLR P1.0', 3);
  eq(pin.history.map(p => p.level), [1, 'Z', 0]);
  eq(pin.edges, 0);
  eq(monitor.pins['P1.1'].level, 'Z');
  eq(monitor.pins['P1.2'].mode, 1);
});

/* ==========================================================================
 * 一、指令表自身
 * ======================================================================== */
test('指令表：255 个已定义操作码，仅 0xA5 保留', () => {
  const s = STC.opcodes.stats();
  eq(s.total, 255);
  eq(s.reserved, [0xA5]);
});
test('指令表：长度分布 140/91/24', () => {
  eq(STC.opcodes.stats().byLen, { 1: 140, 2: 91, 3: 24 });
});
test('指令表：0x85 (MOV direct,direct) 标记为操作数反序', () => {
  ok(STC.opcodes.byOp[0x85].rev === true);
  ok(STC.opcodes.byOp[0xE5].rev === false);
});
test('指令表：唯一保留操作码 0xA5 执行不抛异常', () => {
  const cpu = new STC.CPU();
  cpu.rom[0] = 0xA5;
  const s = cpu.step();
  eq(cpu.pc, 1);
  ok(s.notes.length > 0, '应给出保留操作码提示');
});
test('指令表：255 个操作码逐个执行均不抛异常', () => {
  for (let op = 0; op < 256; op++) {
    if (op === 0xA5) continue;
    const cpu = new STC.CPU();
    cpu.rom[0] = op; cpu.rom[1] = 0x00; cpu.rom[2] = 0x00;
    cpu.iram[0] = 0x20; cpu.iram[1] = 0x30;
    try { cpu.step(); } catch (e) { throw new Error(`操作码 ${hx(op)} 执行异常：${e.message}`); }
  }
});

/* ==========================================================================
 * 二、汇编器：全部 255 个操作码的编码回环测试
 * ======================================================================== */
function operandText(kind, e) {
  switch (kind) {
    case 'A': return 'A';
    case 'AB': return 'AB';
    case 'C': return 'C';
    case 'DPTR': return 'DPTR';
    case 'Rn': return 'R' + e.rn;
    case '@R0': return '@R0';
    case '@R1': return '@R1';
    case '@DPTR': return '@DPTR';
    case '@A+DPTR': return '@A+DPTR';
    case '@A+PC': return '@A+PC';
    case 'direct': return '30H';
    case '#immed': return '#12H';
    case '#immed16': return '#1234H';
    case 'bit': return '20H.0';
    case '/bit': return '/20H.0';
    case 'rel': return '$';
    case 'addr11': return hx(e.page << 8, 4) + 'H';
    case 'addr16': return '0000H';
    default: throw new Error('未知操作数种类 ' + kind);
  }
}
test('汇编器：255 个操作码全部能正确回环编码', () => {
  for (let op = 0; op < 256; op++) {
    const e = STC.opcodes.byOp[op];
    if (!e) continue;
    const text = e.mnemonic + (e.kinds.length ? ' ' + e.kinds.map(k => operandText(k, e)).join(',') : '');
    const r = asm('ORG 0\n' + text + '\nEND');
    if (!r.ok) throw new Error(`[${hx(op)}] ${text} 汇编失败：${r.errors.map(x => x.msg).join(';')}`);
    const got = bytes(r, 0, e.len);
    // 期望机器码
    const exp = [];
    if (e.kinds.indexOf('addr11') >= 0) exp.push((e.op & 0x1F) | (e.page << 5));
    else exp.push(op);
    if (e.op === 0x85) exp.push(0x30, 0x30);
    else for (const k of e.kinds) {
      switch (k) {
        case 'direct': exp.push(0x30); break;
        case 'bit': case '/bit': exp.push(0x00); break;
        case '#immed': exp.push(0x12); break;
        case '#immed16': exp.push(0x12, 0x34); break;
        case 'addr16': exp.push(0x00, 0x00); break;
        case 'addr11': exp.push(0x00); break;
        case 'rel': exp.push((0 - e.len) & 0xFF); break;
        default: break;
      }
    }
    eq(got, exp, `[${hx(op)}] ${text}`);
  }
});

/* ==========================================================================
 * 三、汇编器：寻址方式 / 伪指令 / 表达式
 * ======================================================================== */
test('汇编：立即数、注释、大小写混合', () => {
  const r = asmOk('Org 0000h\nmov a, #55h ; 送数\nEND');
  eq(bytes(r, 0, 2), [0x74, 0x55]);
});
test('汇编：MOV direct,direct 机器码为先源后目的 (85H 源 目的)', () => {
  eq(bytes(asmOk('ORG 0\nMOV 30H,40H\nEND'), 0, 3), [0x85, 0x40, 0x30]);
});
test('汇编：SFR 名称与位名解析', () => {
  eq(bytes(asmOk('ORG 0\nMOV A,PSW\nEND'), 0, 2), [0xE5, 0xD0]);
  eq(bytes(asmOk('ORG 0\nMOV SP,#60H\nEND'), 0, 3), [0x75, 0x81, 0x60]);
  eq(bytes(asmOk('ORG 0\nSETB P1.0\nEND'), 0, 2), [0xD2, 0x90]);
  eq(bytes(asmOk('ORG 0\nCLR CY\nEND'), 0, 1), [0xC3]);
  eq(bytes(asmOk('ORG 0\nMOV C,P1.7\nEND'), 0, 2), [0xA2, 0x97]);
  eq(bytes(asmOk('ORG 0\nMOV P1.2,C\nEND'), 0, 2), [0x92, 0x92]);
  eq(bytes(asmOk('ORG 0\nSETB 2FH.7\nEND'), 0, 2), [0xD2, 0x7F]);
  eq(bytes(asmOk('ORG 0\nSETB ACC.7\nEND'), 0, 2), [0xD2, 0xE7]);
  eq(bytes(asmOk('ORG 0\nANL C,/P1.0\nEND'), 0, 2), [0xB0, 0x90]);
});
test('汇编：寄存器寻址与间接寻址', () => {
  eq(bytes(asmOk('ORG 0\nMOV R0,#10H\nEND'), 0, 2), [0x78, 0x10]);
  eq(bytes(asmOk('ORG 0\nMOV R7,#0\nEND'), 0, 2), [0x7F, 0x00]);
  eq(bytes(asmOk('ORG 0\nMOV @R0,#5\nEND'), 0, 2), [0x76, 0x05]);
  eq(bytes(asmOk('ORG 0\nMOV @R1,A\nEND'), 0, 1), [0xF7]);
  eq(bytes(asmOk('ORG 0\nMOV @R0,40H\nEND'), 0, 2), [0xA6, 0x40]);
  eq(bytes(asmOk('ORG 0\nMOVX A,@DPTR\nEND'), 0, 1), [0xE0]);
  eq(bytes(asmOk('ORG 0\nMOVX @R0,A\nEND'), 0, 1), [0xF2]);
  eq(bytes(asmOk('ORG 0\nMOVC A,@A+DPTR\nEND'), 0, 1), [0x93]);
});
test('汇编：跳转指令的 rel / addr11 / addr16 编码', () => {
  eq(bytes(asmOk('ORG 0\nSJMP $\nEND'), 0, 2), [0x80, 0xFE]);
  eq(bytes(asmOk('ORG 0\nLJMP 0100H\nEND'), 0, 3), [0x02, 0x01, 0x00]);
  eq(bytes(asmOk('ORG 0\nAJMP 0100H\nEND'), 0, 2), [0x21, 0x00]);
  eq(bytes(asmOk('ORG 0\nACALL 0000H\nEND'), 0, 2), [0x11, 0x00]);
  eq(bytes(asmOk('ORG 0\nDJNZ R0,$\nEND'), 0, 2), [0xD8, 0xFE]);
  const r = asmOk('ORG 0\nLOOP: SJMP LOOP\nNOP\nEND');
  eq(bytes(r, 0, 2), [0x80, 0xFE]);
});
test('汇编：前向标签（需要迭代收敛）', () => {
  const r = asmOk('ORG 0\nSJMP NEXT\nNOP\nNEXT: MOV A,#1\nEND');
  eq(bytes(r, 0, 4), [0x80, 0x01, 0x00, 0x74]);
});
test('DW 字符串按字长分配地址，后续指令不覆盖数据', () => {
  const r = asmOk('LJMP NEXT\nDW "AB",1234H\nNEXT: RET\nEND');
  eq(bytes(r, 0, 10), [2, 0, 9, 0, 65, 0, 66, 0x12, 0x34, 0x22]);
});
test('DB 转义字符按解码后的长度定位标签', () => {
  const r = asmOk("DB 'A\\n',0\nNEXT: SJMP NEXT\nEND");
  eq(bytes(r, 0, 5), [65, 10, 0, 0x80, 0xfe]);
});
test('DB 连续反斜杠只解码一次', () => {
  const r = asmOk('DB "\\\\n"\nEND');
  eq(bytes(r, 0, 2), [92, 110]);
});

test('汇编：伪指令 EQU / BIT / DATA / ORG / DB / DW / DS', () => {
  eq(bytes(asmOk('COUNT EQU 5\nORG 0\nMOV A,#COUNT\nEND'), 0, 2), [0x74, 0x05]);
  eq(bytes(asmOk('FLAG BIT 20H.3\nORG 0\nSETB FLAG\nEND'), 0, 2), [0xD2, 0x03]);
  eq(bytes(asmOk('ADDR DATA 30H\nORG 0\nMOV ADDR,#1\nEND'), 0, 3), [0x75, 0x30, 0x01]);
  eq(bytes(asmOk('ORG 0\nDB 1,2,3\nDW 1234H\nDS 2\nMOV A,#0\nEND'), 0, 9),
     [0x01, 0x02, 0x03, 0x12, 0x34, 0x00, 0x00, 0x74, 0x00]);
  eq(bytes(asmOk("ORG 0\nDB 'AB',0\nEND"), 0, 3), [0x41, 0x42, 0x00]);
  eq(bytes(asmOk('ORG 0\nDB "Hi"\nEND'), 0, 2), [0x48, 0x69]);
  eq(bytes(asmOk('ORG 0100H\nMOV A,#1\nEND'), 0x100, 2), [0x74, 0x01]);
});
test('汇编：表达式运算与 HIGH/LOW', () => {
  eq(bytes(asmOk('ORG 0\nMOV A,#(1+2)*3\nEND'), 0, 2), [0x74, 0x09]);
  eq(bytes(asmOk('ORG 0\nMOV A,#10H MOD 7\nEND'), 0, 2), [0x74, 0x02]);
  eq(bytes(asmOk('ORG 0\nMOV A,#HIGH(1234H)\nEND'), 0, 2), [0x74, 0x12]);
  eq(bytes(asmOk('ORG 0\nMOV A,#LOW(1234H)\nEND'), 0, 2), [0x74, 0x34]);
  eq(bytes(asmOk('ORG 0\nMOV A,#NOT 0\nEND'), 0, 2), [0x74, 0xFF]);
  eq(bytes(asmOk('ORG 0\nMOV A,#1 SHL 4\nEND'), 0, 2), [0x74, 0x10]);
  eq(bytes(asmOk('ORG 0\nMOV A,#1010B\nEND'), 0, 2), [0x74, 0x0A]);
  eq(bytes(asmOk("ORG 0\nMOV A,#'A'\nEND"), 0, 2), [0x74, 0x41]);
  // $ 表示当前指令地址
  eq(bytes(asmOk('ORG 0100H\nLJMP $\nEND'), 0x100, 3), [0x02, 0x01, 0x00]);
});
test('汇编：错误检测（越界 rel、未知指令、未定义符号）', () => {
  ok(!asm('ORG 0\nSJMP 1000H\nEND').ok, '越界 SJMP 应报错');
  ok(!asm('ORG 0\nJB P1.0,1000H\nEND').ok, '越界 JB 应报错');
  ok(!asm('ORG 0\nFOO A,#1\nEND').ok, '未知指令应报错');
  ok(!asm('ORG 0\nMOV A,UNDEF\nEND').ok, '未定义符号应报错');
  ok(!asm('ORG 0\nMOV A,#(1+\nEND').ok, '表达式语法错误应报错');
  const r = asm('ORG 0\nSJMP 1000H\nEND');
  ok(/范围/.test(r.errors[0].msg), 'rel 越界错误信息应说明范围');
});
test('指令表：长度/机器周期与外部权威表逐条一致（Keil+Actel+Atmel+Intel 多源）', () => {
  const jf = path.join(RESEARCH_DIR, '8051-opcodes.json');
  if (!fs.existsSync(jf)) { console.log('    ⚠ 跳过：未找到 ' + jf + '（只复制了 stc15-sim/ 子目录时属正常）'); return; }
  const ref = JSON.parse(fs.readFileSync(jf, 'utf8'));
  const list = ref.opcodes || ref;
  eq(list.length, 256, '参考表条目数');
  const lenBad = [], cycBad = [], mnBad = [];
  for (const r of list) {
    const e = STC.opcodes.byOp[r.op];
    if (!e) { if (r.op !== 0xA5) lenBad.push(hx(r.op)); continue; }
    if (r.bytes !== null && e.len !== r.bytes) lenBad.push(`${hx(r.op)} ${e.mnemonic} 我=${e.len} 参考=${r.bytes}`);
    if (r.cycles !== null && e.classicCycles !== r.cycles) cycBad.push(`${hx(r.op)} ${e.mnemonic} 我=${e.classicCycles} 参考=${r.cycles}`);
    if (r.mnemonic && e.mnemonic.replace(/[^A-Z]/g, '') !== r.mnemonic.replace(/[^A-Z]/g, '')) mnBad.push(hx(r.op));
  }
  eq(lenBad, [], '长度不一致');
  eq(cycBad, [], '机器周期不一致');
  eq(mnBad, [], '助记符不一致');
  // 统计口径也应一致（参考表把保留码 0xA5 记为 None，这里只比已定义操作码）
  const refLen = ref.stats.bytes_distribution;
  const myLen = STC.opcodes.stats().byLen;
  eq({ 1: myLen[1], 2: myLen[2], 3: myLen[3] },
     { 1: refLen[1] || refLen['1'], 2: refLen[2] || refLen['2'], 3: refLen[3] || refLen['3'] }, '长度分布');
});
test('汇编：只有标号的行（"CZX:" 独占一行）不产生字节，保留为清单里的标号行', () => {
  const r = asmOk('ORG 0\n        MOV A,#1\nCZX:\n        MOV A,#2\n        SJMP $\nEND');
  eq(r.codeBytes, 6, '标号行不占字节（2+2+2 = 6 字节）');
  const rows = r.listing;
  const lab = rows.filter(x => x.kind === 'label');
  eq(lab.length, 1, '应有 1 个标号行');
  eq(lab[0].text, 'CZX:');
  eq(lab[0].addr, 2, '标号行地址 = 它所在位置（0002H）');
  eq(lab[0].bytes, [], '标号行没有字节');
  eq(r.symbols.find(s => s.name === 'CZX').value, 2, '标号值应为 0002H');
  const instrs = rows.filter(x => x.kind === 'instr');
  eq(instrs.map(x => x.addr), [0, 2, 4], '后续指令地址不受影响');
  // 标号行不能挤掉 PC 高亮：行长度为 0
  ok(!asm('ORG 0\nCZX:\nEND').errors.some(e => /null/.test(e.msg)), '不应出现 “null” 报错');
  ok(asmOk('ORG 0\nCZX:\nEND').ok, '只含标号的程序也能汇编通过');
});
test('汇编：0000H 没有指令时提示复位向量问题（真机 PC 从 0000H 开始）', () => {
  const r = asmOk('ORG 0030H\nSTART: MOV A,#1\nSJMP $\nEND');
  const h = (r.hints || []).filter(x => /复位后 PC/.test(x.msg));
  eq(h.length, 1, '应给出复位向量提示');
  ok(/0000H/.test(h[0].msg) && /0030H/.test(h[0].msg), '提示应同时提到 0000H 与 0030H：' + h[0].msg);
  ok(/LJMP/.test(h[0].msg), '提示应建议加 LJMP');
  // 0000H 有指令时不应提示
  const r2 = asmOk('ORG 0000H\nLJMP START\nORG 0030H\nSTART: MOV A,#1\nEND');
  eq((r2.hints || []).filter(x => /复位后 PC/.test(x.msg)).length, 0, '0000H 有跳转时不应提示');
  // 真机行为：从 0000H 开始执行会先跑空片 FFH（MOV R7,A）
  const cpu = new STC.CPU();
  cpu.loadRom(r.rom, 0);
  const s = cpu.step();
  eq([s.mnemonic, s.bytes[0]], ['MOV', 0xFF], '0000H 处空片是 FFH → MOV R7,A');
  eq(cpu.pc, 1, 'PC 逐字节前进，直到滑到 0030H');
  for (let i = 0; i < 0x2F; i++) cpu.step();
  eq(cpu.pc, 0x30, '执行 48 个空片字节后到达 0030H');
  eq(cpu.step().mnemonic, 'MOV', '从 0030H 开始执行真正的程序');
});
test('汇编：未定义符号的可定位诊断（END 之后的标号 / 拼写近似 / 无任何标号）', () => {
  // 1) 标号定义在 END 之后
  const r1 = asm('ORG 0\n        LCALL PTDS\n        SJMP $\n        END\nPTDS:   RET\n');
  ok(!r1.ok, 'END 之后的标号不算定义，应报未定义');
  ok(/第 5 行/.test(r1.errors[0].msg) && /END 移到最后一行/.test(r1.errors[0].msg),
     '错误应指出标号在第 5 行且位于 END 之后：' + r1.errors[0].msg);
  ok(r1.warnings.some(w => /END 之后的 \d+ 行/.test(w.msg) && /PTDS/.test(w.msg)),
     'END 行应给出“后面 N 行被忽略”的警告：' + JSON.stringify(r1.warnings.map(w => w.msg)));
  // 把 END 移到最后就正常了
  ok(asm('ORG 0\n        LCALL PTDS\n        SJMP $\nPTDS:   RET\n        END\n').ok, 'END 移到最后应汇编通过');

  // 2) 拼写近似
  const r2 = asm('ORG 0\n        LCALL PTDSS\n        SJMP $\nPTDS:   RET\n        END\n');
  ok(!r2.ok && /是不是想写 “PTDS”/.test(r2.errors[0].msg), '应给出拼写建议：' + r2.errors[0].msg);
  ok(/定义在第 4 行/.test(r2.errors[0].msg), '建议里应含定义位置');

  // 3) 源码里一个标号都没有
  const r3 = asm('ORG 0\n        LCALL FOO\n        END\n');
  ok(!r3.ok && /当前源码里没有定义任何标号/.test(r3.errors[0].msg), '应说明压根没有标号：' + r3.errors[0].msg);
});
test('汇编：常见写法兼容（CSEG AT / NAME / 端口位 / HIGH-LOW 前向引用）', () => {
  ok(asm('CSEG AT 0000H\nAJMP MAIN\nCSEG AT 0030H\nMAIN: MOV A,#1\nEND').ok, 'CSEG AT 应可用');
  const r1 = asmOk('CSEG AT 0000H\nAJMP MAIN\nCSEG AT 0030H\nMAIN: MOV A,#1\nEND');
  eq(bytes(r1, 0, 2), [0x01, 0x30]);
  eq(bytes(r1, 0x30, 2), [0x74, 0x01]);
  ok(asm('ORG 0\nNAME TEST\nMOV A,#1\nEND').ok, 'NAME 伪指令应被忽略而非报错');
  eq(bytes(asmOk('ORG 0\nMOV A,#0FFH\nMOV P1,A\nCPL A\nEND'), 0, 4), [0x74, 0xFF, 0xF5, 0x90]);
  eq(bytes(asmOk('ORG 0\nSTART: JNB P1.0,START\nEND'), 0, 3), [0x30, 0x90, 0xFD]);
  // HIGH/LOW 引用后面的标签（需要迭代收敛）；注意 MOV B,#n 按直接寻址编码为 75H F0H nn（与 A51 一致）
  const r2 = asmOk('ORG 0\nMOV A,#LOW(TAB)\nMOV B,#HIGH(TAB)\nTAB: DB 0\nEND');
  eq(bytes(r2, 0, 5), [0x74, 0x05, 0x75, 0xF0, 0x00]);
});
test('汇编：未使用的代码空间保持 Flash 擦除态 FFH（不是 00H）', () => {
  const r = asmOk('ORG 0\nNOP\nEND');
  eq(r.rom[0], 0x00, '已编程字节');
  eq(r.rom[1], 0xFF, '紧邻的未编程字节应为 FFH');
  eq(r.rom[0x1234], 0xFF, '远处未编程区域应为 FFH');
  eq(r.rom[0xFFFF], 0xFF, '代码空间末尾应为 FFH');
  // 与硬件一致：MOVC 读未编程区域得到 FFH
  const { cpu } = cpuOf('ORG 0\nMOV DPTR,#8000H\nCLR A\nMOVC A,@A+DPTR\nEND');
  stepN(cpu, 3);
  eq(cpu.getA(), 0xFF, 'MOVC 读未编程 Flash 应得 FFH');
  // 复位后 CPU 的默认 rom 也应是擦除态
  const fresh = new STC.CPU();
  eq([fresh.rom[0], fresh.rom[0x8000]], [0xFF, 0xFF]);
});
test('汇编：列出每条指令的地址与字节（清单）', () => {
  const r = asmOk('ORG 0030H\nMAIN: MOV A,#1\n      ADD A,#2\n      SJMP MAIN\nEND');
  eq(r.listing.filter(x => x.kind === 'instr').map(x => [hx(x.addr, 4), x.bytes.length]),
     [['0030', 2], ['0032', 2], ['0034', 2]]);
  eq(r.listing.find(x => x.kind === 'instr').text, 'MOV A,#01H');
  eq(r.entry, 0x30);
});

/* ==========================================================================
 * 四、CPU 语义
 * ======================================================================== */
test('CPU：复位初值 SP=07H', () => {
  const cpu = new STC.CPU();
  eq(cpu.getSP(), 0x07);
  eq(cpu.pc, 0);
  eq(cpu.getDPTR(), 0);
});
test('CPU：MOV 与寄存器寻址', () => {
  const { cpu } = cpuOf('ORG 0\nMOV A,#55H\nMOV R3,A\nMOV 30H,#7\nMOV 31H,30H\nEND');
  stepN(cpu, 4);
  eq(cpu.getA(), 0x55);
  eq(cpu.iram[3], 0x55);
  eq(cpu.iram[0x30], 0x07);
  eq(cpu.iram[0x31], 0x07);
});
test('CPU：加法标志位 CY/AC/OV/P', () => {
  let c = cpuOf('ORG 0\nMOV A,#55H\nADD A,#0AAH\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY'), c.flag('AC'), c.flag('OV')], [0xFF, 0, 0, 0]);
  eq(c.flag('P'), 0);                       // 0xFF 有 8 个 1 → 偶校验

  c = cpuOf('ORG 0\nMOV A,#0FFH\nADD A,#1\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY'), c.flag('AC'), c.flag('OV')], [0x00, 1, 1, 0]);

  c = cpuOf('ORG 0\nMOV A,#7FH\nADD A,#1\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY'), c.flag('OV'), c.flag('AC')], [0x80, 0, 1, 1]);

  c = cpuOf('ORG 0\nMOV A,#50H\nADD A,#50H\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY'), c.flag('OV')], [0xA0, 0, 1]);
});
test('CPU：ADDC 带进位相加', () => {
  let c = cpuOf('ORG 0\nMOV A,#0FFH\nADD A,#1\nMOV A,#0\nADDC A,#0\nEND').cpu; stepN(c, 4);
  eq([c.getA(), c.flag('CY')], [1, 0]);
});
test('CPU：SUBB 借位与溢出', () => {
  let c = cpuOf('ORG 0\nMOV A,#0\nSUBB A,#1\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY'), c.flag('AC'), c.flag('OV')], [0xFF, 1, 1, 0]);
  c = cpuOf('ORG 0\nMOV A,#7FH\nSUBB A,#0FFH\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY'), c.flag('OV')], [0x80, 1, 1]);
  c = cpuOf('ORG 0\nSETB C\nMOV A,#5\nSUBB A,#2\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.flag('CY')], [2, 0]);
});
test('CPU：逻辑运算与累加器取反', () => {
  let c = cpuOf('ORG 0\nMOV A,#0FH\nANL A,#3\nORL A,#10H\nXRL A,#0FFH\nCPL A\nEND').cpu; stepN(c, 5);
  eq(c.getA(), ((0x0F & 3) | 0x10) ^ 0xFF ^ 0xFF);
  c = cpuOf('ORG 0\nMOV 30H,#0F0H\nANL 30H,#0FH\nORL 30H,#81H\nXRL 30H,#1\nEND').cpu; stepN(c, 4);
  eq(c.iram[0x30], ((0xF0 & 0x0F) | 0x81) ^ 1);
});
test('CPU：MUL / DIV / DA', () => {
  let c = cpuOf('ORG 0\nMOV A,#25\nMOV B,#4\nMUL AB\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.getB(), c.flag('OV'), c.flag('CY')], [100, 0, 0, 0]);
  c = cpuOf('ORG 0\nMOV A,#0FFH\nMOV B,#0FFH\nMUL AB\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.getB(), c.flag('OV')], [0x01, 0xFE, 1]);
  c = cpuOf('ORG 0\nMOV A,#0AH\nMOV B,#3\nDIV AB\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.getB(), c.flag('OV')], [3, 1, 0]);
  c = cpuOf('ORG 0\nMOV A,#5\nMOV B,#0\nDIV AB\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.getB(), c.flag('OV')], [0, 0, 1]);
  c = cpuOf('ORG 0\nMOV A,#9AH\nDA A\nEND').cpu; stepN(c, 2);
  eq([c.getA(), c.flag('CY')], [0x00, 1]);
  c = cpuOf('ORG 0\nMOV A,#15H\nADD A,#27H\nDA A\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.flag('CY')], [0x42, 0]);
});
test('CPU：循环移位与 SWAP', () => {
  let c = cpuOf('ORG 0\nMOV A,#81H\nRL A\nRR A\nSWAP A\nSETB C\nRLC A\nEND').cpu; stepN(c, 6);
  eq(c.getA(), 0x31, '81H→03H→81H→18H→(带进位)31H');
  c = cpuOf('ORG 0\nMOV A,#01H\nSETB C\nRRC A\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.flag('CY')], [0x80, 1]);
});
test('CPU：位操作 SETB/CLR/CPL/MOV C,bit/JBC', () => {
  const { cpu } = cpuOf('ORG 0\nSETB 20H.0\nSETB P1.3\nCPL P1.3\nMOV C,20H.0\nCLR 20H.0\nJBC 21H.0,NEXT\nNEXT: MOV A,#1\nEND');
  stepN(cpu, 7);
  eq(cpu.readBit(0x00), 0);
  eq(cpu.readBit(0x93), 0);
  eq(cpu.flag('CY'), 1);
  eq(cpu.getA(), 1);
});
test('CPU：JBC 置位时清位并跳转', () => {
  const { cpu } = cpuOf('ORG 0\nSETB 20H.1\nJBC 20H.1,L1\nMOV A,#0FFH\nL1: MOV A,#11H\nEND');
  stepN(cpu, 3);
  eq(cpu.getA(), 0x11);
  eq(cpu.readBit(0x01), 0);
});
test('CPU：PUSH/POP 与堆栈指针', () => {
  const { cpu } = cpuOf('ORG 0\nMOV SP,#30H\nMOV A,#5AH\nPUSH ACC\nMOV A,#0\nPOP ACC\nEND');
  stepN(cpu, 5);
  eq(cpu.getA(), 0x5A);
  eq(cpu.getSP(), 0x30);
  eq(cpu.iram[0x31], 0x5A);
});
test('CPU：LCALL/RET 返回地址与堆栈内容（低字节先入栈）', () => {
  const { cpu, r } = cpuOf('ORG 0\nLCALL SUB\nMOV A,#2\nSJMP $\nSUB: MOV A,#1\nRET\nEND');
  stepN(cpu, 1);
  eq(cpu.getSP(), 0x09);
  eq(cpu.iram[0x08], 0x03);   // 返回地址低字节
  eq(cpu.iram[0x09], 0x00);   // 返回地址高字节
  stepN(cpu, 3);              // MOV A,#1 / RET / MOV A,#2
  eq(cpu.getA(), 2);
  eq(cpu.getSP(), 0x07);
});
test('CPU：DJNZ 循环', () => {
  const { cpu } = cpuOf('ORG 0\nMOV R0,#5\nMOV A,#0\nLOOP: INC A\nDJNZ R0,LOOP\nSJMP $\nEND');
  stepN(cpu, 2 + 5 * 2);
  eq([cpu.getA(), cpu.getR0()], [5, 0]);
});
test('CPU：CJNE 比较与 CY', () => {
  let c = cpuOf('ORG 0\nMOV A,#5\nCJNE A,#7,L1\nL1: NOP\nEND').cpu; stepN(c, 3);
  eq(c.flag('CY'), 1);
  c = cpuOf('ORG 0\nMOV A,#7\nCJNE A,#5,L1\nL1: NOP\nEND').cpu; stepN(c, 3);
  eq(c.flag('CY'), 0);
  c = cpuOf('ORG 0\nMOV A,#5\nCJNE A,#5,L1\nMOV A,#0AAH\nL1: NOP\nEND').cpu; stepN(c, 3);
  eq(c.getA(), 0xAA);   // 相等则不跳转
});
test('CPU：条件转移 JC/JNC/JZ/JNZ/JB/JNB', () => {
  let c = cpuOf('ORG 0\nCLR C\nJC L1\nMOV A,#1\nSJMP $\nL1: MOV A,#2\nEND').cpu; stepN(c, 3);
  eq(c.getA(), 1);
  c = cpuOf('ORG 0\nMOV A,#0\nJNZ L1\nMOV A,#1\nSJMP $\nL1: MOV A,#2\nEND').cpu; stepN(c, 3);
  eq(c.getA(), 1);
  c = cpuOf('ORG 0\nMOV A,#3\nJZ L1\nMOV A,#1\nSJMP $\nL1: MOV A,#2\nEND').cpu; stepN(c, 3);
  eq(c.getA(), 1);
  c = cpuOf('ORG 0\nSETB P1.0\nJB P1.0,L1\nMOV A,#1\nSJMP $\nL1: MOV A,#2\nEND').cpu; stepN(c, 3);
  eq(c.getA(), 2);
  c = cpuOf('ORG 0\nCLR P1.0\nJNB P1.0,L1\nMOV A,#1\nSJMP $\nL1: MOV A,#2\nEND').cpu; stepN(c, 3);
  eq(c.getA(), 2);
});
test('CPU：直接/间接地址 80H 重叠（直接=SFR，间接=高 128B RAM）', () => {
  const { cpu } = cpuOf('ORG 0\nMOV 80H,#11H\nMOV R0,#80H\nMOV @R0,#22H\nMOV A,@R0\nMOV 81H,A\nEND');
  stepN(cpu, 5);
  eq(cpu.sfr[0x80], 0x11, '直接寻址 80H 应写入 SFR P0');
  eq(cpu.iram[0x80], 0x22, '间接寻址 80H 应写入高 128B RAM');
  eq(cpu.getSP(), 0x22);
});
test('CPU：MOV 0AAH,A 写的是 SFR WKTCL，不是内部 RAM 0AAH（并给出教学提示）', () => {
  const src = 'ORG 0\nMOV A,#03H\nADD A,#05H\nMOV 0AAH,A\nSJMP $\nEND';
  const r = asmOk(src);
  const cpu = new STC.CPU();
  cpu.loadRom(r.rom, r.entry);
  stepN(cpu, 3);
  eq(cpu.getA(), 8);
  eq(cpu.sfr[0xAA], 8, '直接寻址 AAH 写入 SFR（STC15F2K60S2 的 WKTCL）');
  eq(cpu.iram[0xAA], 0, '内部 RAM 0AAH 不受影响');
  eq(r.listing.filter(x => x.kind === 'instr')[2].text, 'MOV WKTCL,A');
  // 汇编时给出提示
  ok((r.hints || []).length === 1, '应产生 1 条提示');
  ok(/特殊功能寄存器/.test(r.hints[0].msg) && /间接寻址/.test(r.hints[0].msg), '提示应说明原因与正确写法');
  // 正确写法：间接寻址才能写内部 RAM 0AAH
  const r2 = asmOk('ORG 0\nMOV A,#03H\nADD A,#05H\nMOV R0,#0AAH\nMOV @R0,A\nSJMP $\nEND');
  const cpu2 = new STC.CPU();
  cpu2.loadRom(r2.rom, r2.entry);
  stepN(cpu2, 4);
  eq(cpu2.iram[0xAA], 8, '间接寻址才能写内部 RAM 0AAH');
  eq(cpu2.sfr[0xAA] === 8, false, '此时不应改动 SFR WKTCL');
  eq((r2.hints || []).length, 0, '用 SFR 名或间接寻址时不应产生提示');
});
test('CPU：工作寄存器组切换（PSW 的 RS1/RS0）', () => {
  const { cpu } = cpuOf('ORG 0\nMOV R0,#11H\nSETB RS0\nMOV R0,#22H\nEND');
  stepN(cpu, 3);
  eq(cpu.iram[0x00], 0x11);
  eq(cpu.iram[0x08], 0x22);
  eq(cpu.getR0(), 0x22);
});
test('CPU：MOVX 访问片内 XRAM', () => {
  const { cpu } = cpuOf('ORG 0\nMOV DPTR,#0100H\nMOV A,#77H\nMOVX @DPTR,A\nCLR A\nMOVX A,@DPTR\nEND');
  stepN(cpu, 5);
  eq(cpu.xram[0x100], 0x77);
  eq(cpu.getA(), 0x77);
  eq(cpu.getDPTR(), 0x100);
});
test('CPU：MOVC 查表（@A+DPTR 与 @A+PC）', () => {
  let c = cpuOf('ORG 0\nMOV DPTR,#TAB\nCLR A\nMOVC A,@A+DPTR\nSJMP $\nTAB: DB 11H,22H,33H\nEND').cpu;
  stepN(c, 3);
  eq(c.getA(), 0x11);
  // MOVC 位于 0002H，执行时 PC 已指向 0003H，故 A=4 → 读 0007H
  c = cpuOf('ORG 0\nMOV A,#4\nMOVC A,@A+PC\nSJMP $\nNOP\nNOP\nDB 0CCH\nEND').cpu;
  stepN(c, 2);
  eq(c.getA(), 0xCC);
});
test('CPU：MOVC 查表八项全对（@A+DPTR 拷表到 RAM）', () => {
  const src = `
        ORG 0
        MOV DPTR,#TAB
        MOV R0,#0            ; 表内偏移（MOVC 用）
        MOV R1,#40H          ; 目标指针（@R1）
        MOV R2,#8            ; 计数（R2 只计数，不做指针）
LOOP:   MOV A,R0
        MOVC A,@A+DPTR
        MOV @R1,A
        INC R0
        INC R1
        DJNZ R2,LOOP
        SJMP $
TAB:    DB 0AAH,0BBH,0CCH,0DDH,11H,22H,33H,44H
        END`;
  const { cpu, r } = cpuOf(src);
  const halt = r.listing.filter(x => x.kind === 'instr').find(x => x.op === 'SJMP');
  for (let i = 0; i < 5000 && cpu.pc !== halt.addr; i++) cpu.step();
  eq(cpu.pc, halt.addr, '应运行到 SJMP $ 停机');
  eq([0, 1, 2, 3, 4, 5, 6, 7].map(i => cpu.iram[0x40 + i]),
     [0xAA, 0xBB, 0xCC, 0xDD, 0x11, 0x22, 0x33, 0x44], '八个表项应逐字节拷入 40H~47H');
});
test('CPU：MOVC @A+PC 的基址是「本条的下一条指令地址」', () => {
  // 布局：0000 MOV A,#2 / 0002 MOVC(base=0003) / 0003 SJMP NEXT / 0005 TAB: DB 5AH,6BH / 0007 NEXT:
  const src = 'ORG 0\nMOV A,#2\nMOVC A,@A+PC\nSJMP NEXT\nTAB: DB 5AH,6BH\nNEXT: SJMP $\nEND';
  let c = cpuOf(src).cpu;
  stepN(c, 2);
  eq(c.getA(), 0x5A, 'A=2 → 读 0003H+2 = 0005H（表首）');
  c = cpuOf('ORG 0\nMOV A,#3\nMOVC A,@A+PC\nSJMP NEXT\nTAB: DB 5AH,6BH\nNEXT: SJMP $\nEND').cpu;
  stepN(c, 2);
  eq(c.getA(), 0x6B, 'A=3 → 读 0006H（表第二项）');
  // 偏移写错会读到别的字节，模拟器在单步说明里给出实际地址
  c = cpuOf('ORG 0\nMOV A,#0\nMOVC A,@A+PC\nSJMP NEXT\nTAB: DB 5AH,6BH\nNEXT: SJMP $\nEND').cpu;
  stepN(c, 1);
  const s = c.step();
  eq(s.bytes[0], 0x83, 'MOVC A,@A+PC 机器码是 83H');
  ok(s.notes.some(n => /0003H/.test(n)), '说明里应出现基址 0003H（实际：' + s.notes.join('；') + '）');
  eq(c.getA(), 0x80, 'A=0 时读到 MOVC 下一条指令（SJMP 的 80H）——正是常见的偏移写错现象');
});
test('CPU：MOVC 会说明「基址 + A → 实际地址」，便于排查 @A+PC 偏移', () => {
  const { cpu } = cpuOf('ORG 0\nMOV DPTR,#0100H\nMOV A,#7\nMOVC A,@A+DPTR\nEND');
  stepN(cpu, 2);
  const s = cpu.step();
  eq(s.mnemonic, 'MOVC');
  ok(s.notes.some(n => /查表/.test(n) && /0107H/.test(n)), '本步说明应含 0100H + 7 → 0107H（实际：' + s.notes.join('；') + '）');
  eq(s.bytes[0], 0x93, 'MOVC A,@A+DPTR 机器码是 93H');
});
test('汇编：MOVC / MOVX 写错时给出可直接照抄的正确写法', () => {
  let r = asm('ORG 0\nMOVC A,@DPTR\nEND');
  ok(!r.ok && /MOVC A,@A\+DPTR/.test(r.errors[0].msg), 'MOVC A,@DPTR 的报错应给出正确写法：' + r.errors[0].msg);
  r = asm('ORG 0\nMOVX A,@A+DPTR\nEND');
  ok(!r.ok && /MOVX A,@DPTR/.test(r.errors[0].msg), 'MOVX A,@A+DPTR 的报错应给出正确写法');
  r = asm('ORG 0\nMOVC A,@R0\nEND');
  ok(!r.ok && /不支持 @R0/.test(r.errors[0].msg), 'MOVC A,@R0 应说明不支持');
  // 兼容 @DPTR+A / @PC+A 两种书写
  eq(bytes(asmOk('ORG 0\nMOVC A,@DPTR+A\nEND'), 0, 1), [0x93]);
  eq(bytes(asmOk('ORG 0\nMOVC A,@PC+A\nEND'), 0, 1), [0x83]);
});
test('CPU：INC/DEC/DPTR 自增与 XCH/XCHD', () => {
  let c = cpuOf('ORG 0\nMOV DPTR,#0FFFFH\nINC DPTR\nMOV A,#35H\nMOV R0,#40H\nMOV @R0,#0AH\nXCHD A,@R0\nEND').cpu;
  stepN(c, 6);
  eq(c.getDPTR(), 0);
  eq([c.getA(), c.iram[0x40]], [0x3A, 0x05]);
  c = cpuOf('ORG 0\nMOV A,#11H\nMOV 30H,#22H\nXCH A,30H\nEND').cpu; stepN(c, 3);
  eq([c.getA(), c.iram[0x30]], [0x22, 0x11]);
});
test('CPU：JMP @A+DPTR 散转', () => {
  const { cpu } = cpuOf('ORG 0\nMOV DPTR,#TAB\nMOV A,#2\nJMP @A+DPTR\nTAB: AJMP L1\nAJMP L2\nL1: MOV A,#0F1H\nSJMP $\nL2: MOV A,#0F2H\nEND');
  stepN(cpu, 5);
  eq(cpu.getA(), 0xF2, 'A=2 → 落到 TAB+2 的 AJMP L2 → A=0F2H');
});
test('CPU：RETI 等价 RET', () => {
  const { cpu } = cpuOf('ORG 0\nLCALL SUB\nMOV A,#9\nSJMP $\nSUB: NOP\nRETI\nEND');
  stepN(cpu, 4);
  eq(cpu.getA(), 9);
});
test('CPU：每条指令都产生写入追踪（供可视化）', () => {
  const { cpu } = cpuOf('ORG 0\nMOV A,#5\nMOV 30H,A\nEND');
  const s1 = cpu.step();
  ok(s1.writes.some(w => w.space === 'sfr' && w.addr === 0xE0 && w.to === 5), '应记录 ACC 写入');
  eq(s1.writes, s1.writes.slice());
  const s2 = cpu.step();
  ok(s2.writes.some(w => w.space === 'iram' && w.addr === 0x30 && w.to === 5), '应记录 RAM 写入');
  eq(s1.text, 'MOV A,#05H');
  eq(s2.text, 'MOV 30H,A');
});
test('STC-Y5：255 个操作码归并为手册的 111 种指令和 283 个时钟', () => {
  const forms = new Map();
  for (const entry of STC.opcodes.byOp) {
    if (!entry) continue;
    const key = entry.sig.replace(/@R[01]/g, '@Ri');
    if (forms.has(key)) eq(entry.cycles, forms.get(key), key);
    forms.set(key, entry.cycles);
  }
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const clocks of forms.values()) counts[clocks]++;
  eq(counts, [0, 22, 37, 31, 12, 8, 1]);
  eq([...forms.values()].reduce((a, b) => a + b, 0), 283);
});

test('STC-Y5：片内 MOVX 读写、查表、分支、乘除及时钟累计', () => {
  const { cpu } = cpuOf('MOVX A,@DPTR\nMOVX @DPTR,A\nMOVX A,@R0\nMOVX @R1,A\nMOVC A,@A+PC\nMOVC A,@A+DPTR\nMUL AB\nDIV AB\nMOV R2,#2\nDJNZ R2,$');
  const costs = [2, 3, 3, 4, 4, 5, 2, 6, 2, 4, 4];
  eq(costs.map(() => cpu.step().cycles), costs);
  eq(cpu.cycles, costs.reduce((a, b) => a + b, 0));
});

test('保留 A5 按 NOP 处理时同步推进时钟与步数', () => {
  const { cpu } = cpuOf('DB 0A5H');
  eq(cpu.step().cycles, 1);
  eq([cpu.steps, cpu.cycles, cpu.pc], [1, 1, 1]);
});

test('CPU：STC15 系统时钟累计', () => {
  const { cpu } = cpuOf('ORG 0\nNOP\nMOV A,#1\nMOV DPTR,#1234H\nEND');
  stepN(cpu, 3);
  eq(cpu.cycles, 1 + 2 + 3);
});

/* ==========================================================================
 * 五、综合程序
 * ======================================================================== */
test('综合：子程序求和（含堆栈、间接寻址、MOVC 载入）', () => {
  const src = `
        ORG 0000H
        LJMP START
        ORG 0030H
START:  MOV SP,#60H
        MOV R0,#40H
        MOV R1,#6
        CLR A
LOAD:   MOV @R0,A
        INC A
        INC R0
        DJNZ R1,LOAD
        MOV R0,#40H
        MOV R1,#6
        LCALL SUM
        MOV A,R2
        MOV 50H,A
        SJMP $
SUM:    CLR A
SUM1:   ADD A,@R0
        INC R0
        DJNZ R1,SUM1
        MOV R2,A
        RET
        END`;
  const { cpu, r } = cpuOf(src);
  const halt = r.listing.filter(x => x.kind === 'instr').find(x => x.op === 'SJMP');
  for (let i = 0; i < 2000 && cpu.pc !== halt.addr; i++) cpu.step();
  eq(cpu.pc, halt.addr, '应运行到 SJMP $ 停机');
  eq([cpu.iram[0x40], cpu.iram[0x41], cpu.iram[0x45]], [0, 1, 5]);
  eq(cpu.iram[0x50], 15, '0+1+2+3+4+5 = 15');
  eq(cpu.getSP(), 0x60, '子程序返回后 SP 应复原');
  eq(cpu.getR2(), 15);
});
test('综合：冒泡排序（间接寻址 + CJNE 比较 + 交换）', () => {
  const src = `
        ORG 0000H
        LJMP MAIN
        ORG 0030H
MAIN:   MOV R0,#40H
        MOV R1,#5
        MOV DPTR,#TAB
COPY:   CLR A
        MOVC A,@A+DPTR
        MOV @R0,A
        INC R0
        INC DPTR
        DJNZ R1,COPY
        MOV R7,#4
OUTER:  MOV R0,#40H
        MOV R6,#4
INNER:  MOV A,@R0
        INC R0
        MOV B,@R0
        CJNE A,B,CHK
CHK:    JC  NEXT
        MOV @R0,A
        DEC R0
        MOV @R0,B
        INC R0
NEXT:   DJNZ R6,INNER
        DJNZ R7,OUTER
        SJMP $
TAB:    DB 05H,03H,09H,01H,07H
        END`;
  const { cpu, r } = cpuOf(src);
  const halt = r.listing.filter(x => x.kind === 'instr').find(x => x.op === 'SJMP');
  for (let i = 0; i < 20000 && cpu.pc !== halt.addr; i++) cpu.step();
  eq(cpu.pc, halt.addr, '应运行到 SJMP $ 停机');
  eq([0, 1, 2, 3, 4].map(i => cpu.iram[0x40 + i]), [1, 3, 5, 7, 9]);
});
test('综合：定时器风格的软件延时（DJNZ 嵌套计数）', () => {
  const { cpu } = cpuOf('ORG 0\nMOV R7,#100\nD1: MOV R6,#10\nD2: DJNZ R6,D2\nDJNZ R7,D1\nSJMP $\nEND');
  let guard = 0;
  while (guard++ < 10000) {
    const s = cpu.step();
    if (s.mnemonic === 'SJMP') break;
  }
  eq([cpu.getR7(), cpu.getR6()], [0, 0]);
  // 1(MOV R7) + 100*(1(MOV R6) + 10(DJNZ R6) + 1(DJNZ R7)) + 1(SJMP)
  eq(cpu.steps, 1 + 100 * 12 + 1);
});

function link(...sources) {
  return STC.keil.compile({files:sources.map((source,i)=>typeof source==='string'?{name:'m'+i+'.a51',source}:source)});
}
test('链接：跨模块 LCALL、局部标号隔离、HEX 往返和执行',()=>{
  const r=link('EXTRN CODE (foo)\nORG 0\nlocal: LCALL foo\nSJMP $\nEND\nNOP',
    'PUBLIC FOO\nlocal:\nFOO: MOV A,#42H\nRET');
  ok(r.ok,JSON.stringify(r.errors));
  eq(Array.from(r.rom.slice(0,8)),[18,0,5,128,254,116,66,34]);
  eq(STC.keil.importHex(STC.keil.exportHex(r)).codeBytes,8);
  const cpu=new STC.CPU();
  cpu.loadRom(r.rom,0);
  cpu.step(); cpu.step(); cpu.step();
  eq([cpu.pc,cpu.getA()],[3,66]);
});
test('链接：双向引用、代码段重入与固定地址避让',()=>{
  const r=link('PUBLIC start\nEXTRN CODE (work)\nCSEG AT 0\nLJMP start\napp SEGMENT CODE\nRSEG app\nstart: LCALL work\nRSEG app\nSJMP $',
    'EXTRN CODE (start)\nPUBLIC work\nwork: LJMP start');
  ok(r.ok,JSON.stringify(r.errors));
  eq(Array.from(r.rom.slice(0,11)),[2,0,3,18,0,8,128,254,2,0,3]);
  ok(r.map.includes('0008H  CODE  WORK'));
});
test('链接：DATA 与 BIT 段分配，数据预留不写入 Flash',()=>{
  const r=link('EXTRN DATA (buf), BIT (ready)\nMOV buf,#1\nSETB ready',
    'PUBLIC buf,ready\nvars SEGMENT DATA\nflags SEGMENT BIT\nRSEG vars\nbuf: DS 2\nRSEG flags\nready: DBIT 1');
  ok(r.ok,JSON.stringify(r.errors));
  eq(Array.from(r.rom.slice(0,5)),[117,48,1,210,0]);
  eq(r.codeBytes,5);
});
test('链接：头文件、源行和循环包含',()=>{
  const r=link('$INCLUDE (HW.INC)\nMOV A,#val',{name:'hw.inc',source:'val EQU 55H'});
  ok(r.ok); eq(r.rom[1],85); eq([r.listing[0].file,r.listing[0].line],['m0.a51',2]);
  const bad=link('$INCLUDE (x.inc)',{name:'x.inc',source:';a\n$INCLUDE (x.inc)'});
  eq([bad.ok,bad.errors[0].file,bad.errors[0].line],[false,'x.inc',2]);
});
test('链接：拒绝私有符号访问、未解析、重名和类型冲突',()=>{
  const lib='PUBLIC foo\nfoo: RET';
  for (const r of [link('LCALL foo',lib),link('EXTRN CODE (foo)\nNOP'),link(lib,lib),
    link('PUBLIC foo\nNOP'),link('EXTRN DATA (foo)\nNOP',lib),link('foo: NOP\nfoo: RET')]) ok(!r.ok);
});
test('链接：跨文件重叠、分支距离、Flash 容量检查',()=>{
  for (const r of [link('ORG 0\nNOP','ORG 0\nRET'),
    link('ORG 0\nEXTRN CODE (go)\nSJMP go','ORG 200H\nPUBLIC go\ngo: RET'),
    link('ORG 0EFFFH\nDW 1'),link('NOP\nDSEG AT 20H\nbuf: DS 1','BSEG AT 0\nflag1: DBIT 1')]) ok(!r.ok);
});
test('链接：多芯片独立工程和文件名校验',()=>{
  const board=new STC.Circuit();
  const project={files:[{name:'a.asm',source:'MOV A,#1'},{name:'b.asm',source:'SJMP $'}]};
  const a=board.add('U1',project), b=board.add('U2','MOV A,#2\nSJMP $');
  board.advance(50); eq([a.cpu.getA(),b.cpu.getA()],[1,2]);
  let rejected=false;
  try { STC.linker.validate({files:[...project.files,{name:'A.ASM',source:''}]}); } catch { rejected=true; }
  ok(rejected);
});

test('Keil：排除独立编译的 A51 允许被包含，条件编译保留原始行号',()=>{
  const r=STC.keil.compile({files:[
    {name:'boot.a51',source:'ENABLE EQU 1\n$INCLUDE (src\\driver.a51)\nEND'},
    {name:'driver.a51',excluded:true,source:'IF ENABLE\nIF 0\nBAD\nELSE\nMOV A,#7\nENDIF\nENDIF'}]});
  ok(r.ok,JSON.stringify(r.errors)); eq(r.codeBytes,2);
  eq([r.listing[0].file,r.listing[0].line],['driver.a51',5]);
});
test('Keil：条件未知、分支不闭合时拒绝载入',()=>{
  for(const s of ['IF missing\nNOP\nENDIF','IF 1\nNOP','ELSE\nNOP']) ok(!link(s).ok);
});
test('Timer0：1T 自动重装、压栈、中断向量和 RETI',()=>{
  const cpu=new STC.CPU();
  cpu.rom.fill(0); cpu.rom[11]=0x32;
  cpu.writeDirect(0x8e,128);cpu.writeDirect(0x8c,255);cpu.writeDirect(0x8a,240);
  cpu.writeDirect(0xa8,130);cpu.writeDirect(0x88,16);
  cpu.pc=0x100;
  for(let i=0;i<16;i++) cpu.step();
  eq([cpu.pc,cpu.timer0.interrupts,cpu.getSP(),cpu.sfr[0x8a]],[11,1,9,240]);
  cpu.step(); eq([cpu.pc,cpu.timer0.busy,cpu.getSP()],[0x110,false,7]);
});
test('Timer0：12T 分频和模式 2 的 8 位重装',()=>{
  const cpu=new STC.CPU();
  cpu.writeDirect(0x8e,0);cpu.writeDirect(0x89,2);cpu.writeDirect(0x88,16);
  cpu.writeDirect(0x8c,123);cpu.writeDirect(0x8a,255);
  cpu.tickTimer0(11);eq(cpu.sfr[0x8a],255);
  cpu.tickTimer0(1);eq([cpu.sfr[0x8a],cpu.sfr[0x88]],[123,48]);
});
test('原理图：封装编号唯一、换封装保留信号名',()=>{
  for(const [pkg,count,tx,rx] of [['LQFP44',44,19,18],['PDIP40',40,22,21]]){
    const pins=STC.schematic.terminals({pkg});
    eq(Object.values(pins).map(p=>p.n).sort((a,b)=>a-b),Array.from({length:count},(_,i)=>i+1));
    eq([pins['P3.1'].n,pins['P3.0'].n],[tx,rx]);
    eq(!!pins['P4.0'],pkg==='LQFP44');
  }
});
test('原理图：LCD 改接引脚在整板复位后继续解码',()=>{
  const board=new STC.Circuit(), chip=board.add('U1','SJMP $');
  chip.trainer=chip.hasLCD=true;
  chip.lcdPins={CS:'P1.2',SID:'P1.1',SCLK:'P1.0'};
  board.resetChip(chip);
  const c=chip.cpu;
  c.writeBit(0x92,0);c.writeBit(0x92,1);
  for(const b of [248,0,192]) for(let i=7;i>=0;i--){
    c.writeBit(0x90,0);c.writeBit(0x91,(b>>i)&1);c.writeBit(0x90,1);
  }
  ok(c.peripheral.display);
});
test('开发板：矩阵按键响应行选，读锁存值不受影响',()=>{
  const c=new STC.CPU(), d=c.peripheral=new STC.trainer.Trainer(c,11059200);
  d.press('Enter',true);eq(c.readBit(0xb4),1);
  c.writeBit(0xb5,0);eq(c.readBit(0xb4),0);eq(c.readBit(0xb4,true),1);
  c.writeBit(0xb5,1);eq(c.readBit(0xb4),1);
  d.press('Space',false);eq(c.readBit(0xb3),0);
  c.cycles+=d.hz;eq(c.readBit(0xb3),1);
});
test('开发板：串行 LCD 下半屏地址和像素数据',()=>{
  const c=new STC.CPU(), d=c.peripheral=new STC.trainer.Trainer(c,11059200);
  function send(sync,data){
    c.writeBit(0xc2,0);c.writeBit(0xc2,1);
    for(const b of [sync,data&240,(data&15)<<4]) for(let i=7;i>=0;i--){
      c.writeBit(0xb7,0); c.writeBit(0xc1,(b>>i)&1);c.writeBit(0xb7,1);
    }
  }
  for(const v of [12,54,128,136]) send(248,v);
  send(250,0xa5);eq(d.screen[512],0xa5);ok(d.display);
});
test('开发板：DS1302 单字节读写与模拟时钟',()=>{
  const c=new STC.CPU(), d=c.peripheral=new STC.trainer.Trainer(c,11059200);
  function reg(cmd,val){
    c.writeBit(0xc4,0);c.writeBit(0xa1,0);c.writeBit(0xc4,1);
    let r=0;
    for(let i=0;i<16;i++){
      c.writeBit(0xa2,i<8?(cmd>>i)&1:(cmd&1)||((val>>(i-8))&1));
      c.writeBit(0xa1,0);
      if(i>=8) r|=c.readBit(0xa2)<<(i-8);
      c.writeBit(0xa1,1);
    }
    c.writeBit(0xc4,0);
    return r;
  }
  reg(0xc0,92);eq(reg(0xc1),92);
  reg(0x80,0x59);c.cycles+=d.hz;eq(reg(0x81),0);eq(reg(0x83),1);
});

test('数字库 · 二输入逻辑门完整真值表',()=>{
  const table={and:'0001',or:'0111',xor:'0110',nand:'1110',nor:'1000',xnor:'1001'};
  for(const [type,expected] of Object.entries(table)){
    const fn=STC.digital.specs[type][3];
    eq([fn(0,0),fn(0,1),fn(1,0),fn(1,1)].join(''),expected,type);
  }
  const f=t=>STC.digital.specs[t][3];
  eq([f('not')(0),f('not')(1),f('not')('Z'),f('buf')(1)],[1,0,'Z',1]);
  eq([f('and3')(1,1,1),f('and3')('Z',0,1),f('or3')(1,'Z',0)],[1,0,1]);
  eq([f('mux')(1,0,0),f('mux')(1,0,1),f('tri')(1,0),f('tri')(0,1)],[1,0,'Z',0]);
});
function digitalBoard(){
  const b=new STC.Circuit(), c=b.add('U1','CPL P1.0\nSJMP 0');
  c.type='chip';
  const parts=[c];
  function add(type,id,ins=[],pin){
    const p={type,id,owner:c,ins,pin};parts.push(p);return p;
  }
  function build(){
    b.digital=new STC.digital.Network(b,parts);b.digital.init();
    b.history=new STC.debug.Timeline(b);
  }
  return {b,c,add,build};
}
test('数字库 · 乱序多级级联与跨芯片 GPIO',()=>{
  const {b,c,add,build}=digitalBoard();
  const dest=b.add('U2','MOV A,P2\nSJMP 0');
  const probe=add('probe','PROBE1',['NOT1']);
  add('not','NOT1',['AND1'],'P2.2').owner=dest;
  add('and','AND1',['U1.P1.0','高 1']);
  build();
  eq([probe.value,dest.pins.pins['P2.2'].level],[0,0]);
  b.step(c);
  eq([probe.value,dest.pins.pins['P2.2'].level],[1,1]);
  b.step(dest);b.step(dest);b.step(dest);
  eq(dest.cpu.getA()&4,4);
});
test('数字库 · 三态释放、高低冲突与低优先',()=>{
  const {b,c,add,build}=digitalBoard();
  const en=add('toggle','TOGGLE1');
  add('tri','TRI1',['低 0','TOGGLE1'],'P1.2');
  add('vcc','VCC1',[],'P1.2');
  build();
  eq(c.pins.pins['P1.2'].level,1);
  en.down=true;b.digital.update();
  eq([...b.digital.conflicts],['U1.P1.2']);eq(c.pins.pins['P1.2'].level,0);
  en.down=false;b.digital.update();
  eq(b.digital.conflicts.size,0);eq(c.pins.pins['P1.2'].level,1);
});
test('数字库 · 禁止直接及经过 GPIO 的组合反馈',()=>{
  for(const s of ['NOT1','U1.P1.3','UNKNOWN']){
    const {add,build}=digitalBoard();
    add('not','NOT1',[s],'P1.3');
    let failed=false;
    try{build();}catch(e){failed=/反馈环|信号源不存在/.test(e.message);}
    ok(failed);
  }
});
test('数字库 · 方波精确调度、T 分频及反向重放',()=>{
  const {b,c,add,build}=digitalBoard();
  add('clock','CLOCK1',[],'P1.2').rate=100000;
  const t=add('tff','TFF1',['高 1','CLOCK1','低 0'],'P1.3');
  build();
  b.advance(180);
  eq(c.pins.pins['P1.2'].period,120);
  eq([b.time,t.value,c.pins.pins['P1.3'].level],[180,0,0]);
  ok(b.history.back());eq([t.value,c.pins.pins['P1.3'].level],[1,1]);
  b.tick();eq([b.time,t.value],[180,0]);
  b.reset();eq([b.time,t.value,b.digital.next],[0,0,60]);
});
test('数字库 · D 触发器同时采样、异步清零',()=>{
  const {b,add,build}=digitalBoard();
  const clk=add('toggle','TOGGLE1'),rst=add('toggle','TOGGLE2');
  const a=add('dff','DFF1',['高 1','TOGGLE1','TOGGLE2']);
  const d=add('dff','DFF2',['DFF1','TOGGLE1','TOGGLE2']);
  build();
  clk.down=true;b.digital.update();eq([a.value,d.value],[1,0]);
  clk.down=false;b.digital.update();clk.down=true;b.digital.update();eq([a.value,d.value],[1,1]);
  rst.down=true;b.digital.update();eq([a.value,d.value],[0,0]);
});
test('数字库 · 同一仿真时刻传播级联时钟',()=>{
  const {b,add,build}=digitalBoard();
  const clk=add('toggle','TOGGLE1');
  const a=add('tff','TFF1',['高 1','TOGGLE1','低 0']);
  const d=add('tff','TFF2',['高 1','TFF1','低 0']);
  build();
  clk.down=true;b.digital.update();eq([a.value,d.value],[1,1]);
  clk.down=false;b.digital.update();clk.down=true;b.digital.update();eq([a.value,d.value],[0,1]);
});

function signalBoard(settings={}){
  const b=new STC.Circuit(),c=b.add('U1','');
  c.type='chip';
  const p={type:'gen',id:'GEN1',ins:[],owner:c,pin:'P1.0',
    generator:{...STC.digital.generatorDefaults(),...settings}};
  b.digital=new STC.digital.Network(b,[c,p]);
  b.history=new STC.debug.Timeline(b);
  b.digital.init();
  return {b,c,p};
}
test('信号发生器 · PWM 与实际引脚边沿对齐',()=>{
  const {b,c,p}=signalBoard();
  b.advance(36000);
  eq(p.history.map(e=>e.t),[0,9000,12000,21000,24000,33000,36000]);
  const pin=c.pins.pins['P1.0'];
  eq([pin.period,pin.high],[12000,3000]);
  eq(p.history.map(e=>e.v),[0,1,0,1,0,1,0]);
});
test('信号发生器 · 精确脉冲数、停止、回退和复位',()=>{
  const {b,p}=signalBoard({mode:'burst',count:3});
  for(let i=0;i<6;i++) ok(b.tick());
  const before=JSON.stringify(p.history);
  eq(p.history.filter(e=>e.v).length,3);
  eq([p.value,b.tick()],[0,false]);
  ok(b.history.back());eq(p.value,1);
  ok(b.tick());eq(JSON.stringify(p.history),before);
  b.reset();eq(p.history,[{t:0,v:0}]);eq(b.digital.next,9000);
});
test('信号发生器 · 循环序列按位速率输出，连续同值无伪边沿',()=>{
  const {b,p}=signalBoard({mode:'bits',bits:'1100',rate:1000000});
  b.advance(96);
  eq(p.history.map(e=>[e.t,e.v]),[[0,1],[24,0],[48,1],[72,0],[96,1]]);
});
test('信号发生器 · 频率量化、方波与关闭输出',()=>{
  const {b,p}=signalBoard({mode:'square',rate:700000});
  eq(p.timing,{period:17,high:9});
  b.advance(17000);
  eq(p.history.at(-1),{t:17000,v:0});
  const off=signalBoard({enabled:false});
  eq([off.b.tick(),off.p.value],[false,0]);
});
test('信号发生器 · 导入参数校验',()=>{
  for(const settings of [{rate:0},{rate:Infinity},{duty:100},{bits:'012'},{count:0},{mode:'xyz'}]){
    let rejected=false;
    try{signalBoard(settings);}catch(e){rejected=e.message.includes('频率');}
    ok(rejected);
  }
});
function irqCpu(){
  const c=new STC.CPU();
  c.rom.fill(0); c.pc=0x100;
  return c;
}
test('T0/T1/T2 · 73 个系统时钟同时计时，1T 与 12T 独立',()=>{
  const c=irqCpu();
  c.writeDirect(0x89,0x11);c.writeDirect(0x88,0x50);c.writeDirect(0x8e,0xd4);
  for(let i=0;i<73;i++) c.step();
  eq([c.cycles,c.sfr[0x8a],c.sfr[0x8b],c.sfr[0xd7]],[73,73,73,73]);
  c.writeDirect(0x8e,0x90);
  for(let i=0;i<24;i++) c.step();
  eq([c.sfr[0x8a],c.sfr[0x8b],c.sfr[0xd7]],[97,75,75]);
});
test('T1 · 16 位重装、自由计数、8 位重装、模式 3 停止',()=>{
  for(const [mode,high,low,wraps] of [[0,255,253,2],[1,0,5,1],[2,255,255,6],[3,255,252,0]]){
    const c=irqCpu();
    c.writeDirect(0x89,mode<<4);c.writeDirect(0x8e,64);c.writeDirect(0x8d,255);
    c.writeDirect(0x8b,252);c.writeDirect(0x88,64);
    c.advanceTimersTo(9);
    eq([c.sfr[0x8d],c.sfr[0x8b],c.timer1.overflows],[high,low,wraps]);
    eq(c.sfr[0x88]&128,wraps?128:0);
  }
});
test('T0/T1 · 门控输入分别取自 INT0、INT1',()=>{
  const c=irqCpu();
  c.writeDirect(0x89,0x88);c.writeDirect(0x88,0x50);c.writeDirect(0x8e,0xc0);
  c.writeBit(0xb2,0);c.advanceTimersTo(15);
  c.writeDirect(0xb0,0xf7);c.advanceTimersTo(24);
  eq([c.sfr[0x8a],c.sfr[0x8b]],[9,15]);
});
test('三个计数器 · P3.4、P3.5、P3.1 只计下降沿，无 12T 分频',()=>{
  const b=new STC.Circuit(),c=b.add('U1','SJMP $');
  c.cpu.writeDirect(0x89,0x44);c.cpu.writeDirect(0x8e,0x18);c.cpu.writeDirect(0x88,0x50);
  const pins=['P3.4','P3.5','P3.1'];
  for(let i=0;i<3;i++){
    b.inputs(c,pins.map(pin=>[pin,0]));b.advance(2);b.inputs(c,[]);b.advance(50);
  }
  eq([c.cpu.sfr[0x8a],c.cpu.sfr[0x8b],c.cpu.sfr[0xd7]],[3,3,3]);
});
test('INT0/1 · 默认双沿，ITx 置位改为下降沿',()=>{
  for(const i of [0,1]){
    const c=irqCpu(),flag=2<<(2*i),it=flag>>1,pin=0xb2+i;
    c.writeBit(pin,0);eq(c.sfr[0x88],flag);
    c.writeDirect(0x88,0);c.writeBit(pin,1);eq(c.sfr[0x88],flag);
    c.writeDirect(0x88,it);c.writeBit(pin,0);eq(c.sfr[0x88],it|flag);
    c.writeDirect(0x88,it);c.writeBit(pin,1);eq(c.sfr[0x88],it);
  }
});
test('INT2/3/4 · 隐藏请求及禁止清除、固定低优先级',()=>{
  for(const [pin,mask,id] of [[6,16,10],[7,32,11],[0,64,16]]){
    const c=irqCpu();
    c.writeDirect(0x8f,mask);c.writeBit(0xb0+pin,0);
    eq(c.hiddenIRQ,1<<id);c.writeDirect(0x8f,0);eq(c.hiddenIRQ,0);
    c.writeDirect(0x8f,mask);c.writeBit(0xb0+pin,1);eq(c.hiddenIRQ,0);
    c.writeBit(0xb0+pin,0);c.writeDirect(0xa8,128);c.writeDirect(0xb5,255);c.step();
    eq([c.pc,c.hiddenIRQ,c.isrStack[0].priority],[3+8*id,0,0]);
  }
});
test('T2 · 16 位重装、IE2.2 控制隐藏标志、向量 0063H',()=>{
  const c=irqCpu();
  c.writeDirect(0xd6,255);c.writeDirect(0xd7,252);c.writeDirect(0x8e,20);
  c.writeDirect(0xaf,4);
  for(let i=0;i<4;i++) c.step();
  eq([c.sfr[0xd7],c.hiddenIRQ],[252,4096]);
  c.writeDirect(0xaf,0);eq(c.hiddenIRQ,0);
  c.writeDirect(0xaf,4);c.writeDirect(0xa8,128);
  for(let i=0;i<4;i++) c.step();
  eq([c.pc,c.hiddenIRQ,c.timer2.interrupts],[0x63,0,1]);
});
test('IRQ · 优先级、同级阻塞和 RETI 恢复被抢占现场',()=>{
  const c=irqCpu();
  c.writeDirect(0xa8,0x8f);c.writeDirect(0x88,0xa0);
  c.step();eq([c.pc,c.getSP(),c.sfr[0x88]],[11,9,128]);
  c.step();eq(c.pc,12);
  c.writeDirect(0xb8,4);c.writeBit(0x8b,1);c.step();
  eq([c.pc,c.getSP(),c.isrStack.length],[19,11,2]);
  c.rom[19]=0x32;c.rom[13]=0x32;
  c.step();eq([c.pc,c.getSP(),c.isrStack.length],[13,9,1]);
  c.step();eq([c.pc,c.getSP(),c.isrStack.length],[257,7,0]);
  c.step();eq(c.pc,27);
});
test('IRQ · T0 模式 3 仅需 ET0，抢占高优先级且不自嵌套',()=>{
  const c=irqCpu();
  c.writeDirect(0xb8,8);c.writeDirect(0xa8,0x88);c.writeDirect(0x88,128);c.step();
  eq(c.pc,27);
  c.writeDirect(0x89,3);c.writeDirect(0x8a,255);c.writeDirect(0x8c,255);
  c.writeDirect(0x8e,128);c.writeDirect(0x88,16);c.writeDirect(0xa8,2);c.step();
  eq([c.pc,c.isrStack.length,c.isrStack[1].priority],[11,2,2]);
  c.step();eq([c.pc,c.timer0.interrupts,c.timer0.overflows],[12,1,10]); // 2 次入口各 4T，加 2 条 NOP
});
test('IRQ · UART1/2、ADC、LVD、PCA、SPI 标志由软件清除',()=>{
  for(const [id,addr,flag] of [[4,0x98,2],[5,0xbc,16],[6,0x87,32],[7,0xd8,1],[8,0x9a,1],[9,0xcd,128]]){
    const c=irqCpu();c.writeDirect(0x87,0);
    c.writeDirect(0xa8,id<7?128|(1<<id):128);
    c.writeDirect(0xaf,3);c.writeDirect(0xb5,3);
    c.writeDirect(0xda,1);c.writeDirect(addr,flag);c.step();
    eq([c.pc,c.sfr[addr]&flag,c.isrStack[0].priority],[3+id*8,flag,id>=8?1:0]);
  }
});
test('时钟输出 · 长指令内捕获每次溢出，不改写端口锁存器',()=>{
  const b=new STC.Circuit(),c=b.add('U1','DIV AB\nSJMP 0');
  const cpu=c.cpu;cpu.writeDirect(0x8e,128);cpu.writeDirect(0x8f,1);
  cpu.writeDirect(0x8a,255);cpu.writeDirect(0x8c,255);cpu.writeDirect(0x88,16);
  b.advance(5);
  eq([cpu.steps,cpu.readBit(0xb5),cpu.readBit(0xb5,true)],[0,0,1]);
  b.advance(1);
  eq(c.pins.pins['P3.5'].history.map(e=>e.cycles),[0,1,2,3,4,5,6]);
  eq([cpu.steps,cpu.timer0.overflows,cpu.cycles],[1,6,6]);
});
test('板级 · 定时器示例、入口耗时、跨中断回退与重放',()=>{
  const b=new STC.Circuit(),c=b.add('U1',STC.boardPrograms.timers);
  b.history=new STC.debug.Timeline(b);
  while(!c.cpu.timer1.interrupts) b.tick();
  const start=b.time;
  eq(c.cpu.pc,27);eq(c.cpu.entryClocks,4);
  b.step(c);eq(b.time-start,4+STC.opcodes.byOp[0xb2].cycles);
  ok(b.history.back(c));eq(c.cpu.pc,27);eq(c.cpu.entryClocks,4);
  ok(c.cpu.timer1===c.cpu.timers[1]);
  b.advance(72000-b.time);
  eq(c.cpu.timers.map(t=>t.interrupts),[3,23,5]);
  eq(c.pins.pins['P3.4'].period,6000);eq(c.pins.pins['P3.0'].period,24000);
});
test('独立模式 · 保留指令内全部 T2 时钟边沿',()=>{
  const c=irqCpu(),pins=new STC.PinMonitor();
  pins.reset(c);c.rom[0x100]=0x84;
  c.writeDirect(0xd6,255);c.writeDirect(0xd7,255);
  c.writeDirect(0x8f,4);c.writeDirect(0x8e,20);
  c.step(pins);
  eq(pins.pins['P3.0'].history.map(e=>e.cycles),[0,1,2,3,4,5,6]);
});
test('IRQ · RET 保持优先级锁定，IP2 可使串口 2 抢占低优先级',()=>{
  const c=irqCpu();
  c.rom[11]=0x22;
  c.writeDirect(0xa8,0x8a);c.writeDirect(0x88,0xa0);
  c.step();c.step();c.step();
  eq([c.pc,c.isrStack.length,c.timer1.interrupts],[258,1,0]);
  c.writeDirect(0xaf,1);c.writeDirect(0xb5,1);c.writeDirect(0x9a,1);
  c.step();eq([c.pc,c.isrStack.length],[0x43,2]);
});
test('串口中断 · 板级发送 TI 与接收 RI 驱动两个独立的 ISR',()=>{
  const b=new STC.Circuit();
  const a=b.add('U1','LJMP MAIN\nORG 0023H\nCLR TI\nINC 30H\nRETI\nMAIN: MOV SCON,#50H\nMOV IE,#90H\nMOV SBUF,#5AH\nSJMP $');
  const c=b.add('U2','LJMP MAIN\nORG 0023H\nMOV 30H,SBUF\nCLR RI\nRETI\nMAIN: MOV SCON,#50H\nMOV IE,#90H\nSJMP $');
  b.connect(a,c);b.advance(1600);
  eq([a.cpu.iram[48],c.cpu.iram[48],a.cpu.irqCounts[4],c.cpu.irqCounts[4]],[1,90,1,1]);
});
/* ========================================================================== */
console.log(`\n通过 ${passed} 项，失败 ${failed} 项`);
if (failed) {
  console.log('\n失败明细：');
  for (const f of failures) console.log(`  ✗ ${f.name}\n      ${f.msg}`);
  process.exit(1);
} else {
  console.log('全部测试通过 ✓');
}
