// GPIO-driven, single-master I²C. Sample on rising SCL and drive SDA only on falling SCL.
(function (STC) {
  'use strict';
  const addresses = {oled:[0x3c,0x3d], eeprom:[], pcf:[]};
  for (let i=0;i<8;i++) {
    addresses.eeprom.push(0x50+i);
    addresses.pcf.push(0x20+i);
  }
  const pins = [];
  for (const port of [0,1,2,3,4,5]) {
    for (let i=port===3?3:0;i<(port===5?6:8);i++) pins.push('P'+port+'.'+i);
  }
  const parameters = {0x20:1,0x21:2,0x22:2,0x26:6,0x27:6,0x29:5,0x2a:5,0x81:1,
    0x8d:1,0xa3:2,0xa8:1,0xd3:1,0xd5:1,0xd6:1,0xd9:1,0xda:1,0xdb:1};

  class SSD1306 {
    constructor() { this.reset(); }
    reset() {
      Object.assign(this,{ram:new Uint8Array(1024),on:false,all:false,invert:false,
        mode:2,x:0,page:0,x0:0,x1:127,p0:0,p1:7,contrast:127,offset:0,start:0,
        flipX:false,flipY:false,remaining:0,revision:(this.revision||0)+1});
    }
    begin(read) {
      this.control=true;
      return !read;
    }
    write(value) {
      if (this.control) {
        this.data=!!(value&64);
        this.single=!!(value&128);
        this.control=false;
        return;
      }
      this.control=this.single;
      if (this.data) {
        this.ram[this.page*128+this.x]=value;
        if (this.mode===2) this.x=(this.x+1)&127;
        else if (this.mode===1) {
          if (++this.page>this.p1) {
            this.page=this.p0;
            if (++this.x>this.x1) this.x=this.x0;
          }
        } else if (++this.x>this.x1) {
          this.x=this.x0;
          if (++this.page>this.p1) this.page=this.p0;
        }
      } else this.command(value);
      this.revision++;
    }
    command(v) {
      if (this.remaining) {
        this.args.push(v);
        if (--this.remaining) return;
        const [a,b]=this.args;
        switch (this.cmd) {
          case 0x20: this.mode=a&3; break;
          case 0x21: this.x=this.x0=a&127; this.x1=b&127; break;
          case 0x22: this.page=this.p0=a&7; this.p1=b&7; break;
          case 0x81: this.contrast=a; break;
          case 0xd3: this.offset=a&63; break;
        }
      } else if (parameters[v]) {
        this.cmd=v;
        this.remaining=parameters[v];
        this.args=[];
      } else if (v<16) this.x=(this.x&112)|v;
      else if (v<32) this.x=(this.x&15)|((v&7)<<4);
      else if (v>=0x40 && v<=0x7f) this.start=v&63;
      else if (v>=0xb0 && v<=0xb7) this.page=v&7;
      else if (v===0xae || v===0xaf) this.on=!!(v&1);
      else if (v===0xa4 || v===0xa5) this.all=!!(v&1);
      else if (v===0xa6 || v===0xa7) this.invert=!!(v&1);
      // Common 0.96" modules are mounted with A1/C8 as upright orientation.
      else if (v===0xa0 || v===0xa1) this.flipX=v===0xa0;
      else if (v===0xc0 || v===0xc8) this.flipY=v===0xc0;
    }
    pixel(x,y) {
      if (!this.on) return false;
      x=this.flipX?127-x:x;
      y=((this.flipY?63-y:y)+this.start-this.offset)&63;
      return this.all || (!!(this.ram[(y>>3)*128+x] & (1<<(y&7))) !== this.invert);
    }
  }

  class AT24C02 {
    constructor() { this.memory=new Uint8Array(256).fill(255); this.reset(); }
    reset() { this.ptr=0; this.pending=[]; }
    begin(read) { this.pointer=!read; this.pending=[]; return true; }
    write(v) {
      if (this.pointer) { this.ptr=v; this.pointer=false; return; }
      this.pending.push([this.ptr,v]);
      this.ptr=(this.ptr&248)|((this.ptr+1)&7);
    }
    stop() {
      for (const [i,v] of this.pending) this.memory[i]=v;
      this.pending=[];
    }
    read() { const v=this.memory[this.ptr]; this.ptr=(this.ptr+1)&255; return v; }
  }
  class PCF8574 {
    constructor() { this.inputs=255; this.reset(); }
    reset() { this.latch=255; }
    begin() { return true; }
    write(v) { this.latch=v; }
    read() { return this.latch & this.inputs; }
  }

  function pin(name) {
    if (!pins.includes(name)) throw new Error('I²C 引脚无效');
    return {addr:STC.chip.sfrByName[name.slice(0,2)].addr, mask:1<<Number(name[3])};
  }
  class Bus {
    constructor(c,scl,sda) {
      this.chip=c;
      this.devices=new Map();
      this.configure(scl,sda);
    }
    configure(scl,sda) {
      if (scl===sda) throw new Error('SCL 和 SDA 不能共用引脚');
      if (this.data) this.drive(1);
      this.scl=scl; this.sda=sda;
      this.clock=pin(scl); this.data=pin(sda);
      this.reset();
    }
    reset() {
      this.state='idle';
      this.drive(1);
      this.clk=this.master(this.clock);
      this.dat=this.master(this.data);
      this.last=null;
      this.history=[];
      this.frames=0;
      this.device=null;
    }
    master(p) { return (this.chip.cpu.sfr[p.addr]&p.mask)?1:0; }
    drive(high) {
      const {cpu,pins}=this.chip, {addr,mask}=this.data;
      const before=cpu.externalLow[addr];
      cpu.externalLow[addr]=high ? before&~mask : before|mask;
      if (cpu.externalLow[addr]!==before) pins.external(cpu,addr,cpu.cycles);
    }
    sample() {
      const clk=this.master(this.clock), dat=this.master(this.data);
      if (clk && this.clk && dat!==this.dat) {
        if (!dat) {
          this.state='input'; this.address=true; this.bits=this.byte=0;
          this.device=null;
        } else {
          this.device?.stop?.();
          this.state='idle';
        }
        this.drive(1);
      } else if (clk && !this.clk) this.rise(dat);
      else if (!clk && this.clk) this.fall();
      this.clk=clk; this.dat=dat;
    }
    rise(dat) {
      if (this.state==='input') {
        this.byte=(this.byte<<1)|dat;
        if (++this.bits<8) return;
        if (this.address) {
          const addr=this.byte>>1;
          this.read=!!(this.byte&1);
          this.device=this.devices.get(addr);
          if (!this.device?.begin(this.read)) this.device=null;
          this.last={addr,read:this.read,ack:!!this.device,count:0,bytes:[],
            time:this.chip.epoch+this.chip.cpu.cycles,owner:this.chip.id};
          this.history.unshift(this.last);
          if (this.history.length>30) this.history.pop();
          this.frames++;
          this.address=false;
        } else {
          this.device.write(this.byte);
          this.record();
        }
        this.state='ackSetup';
      } else if (this.state==='masterAck') this.more=!dat;
      else if (this.state==='output' && ++this.bits===8) this.record();
    }
    record() {
      this.last.value=this.byte;
      this.last.count++;
      if (this.last.bytes.length<8) this.last.bytes.push(this.byte);
    }
    fall() {
      if (this.state==='ackSetup') {
        this.drive(!this.device);
        this.state='ack';
      } else if (this.state==='ack' || this.state==='masterAck') {
        this.drive(1);
        if (!this.device || (this.state==='masterAck' && !this.more)) {
          this.state='idle';
          return;
        }
        this.bits=this.byte=0;
        this.state=this.read?'output':'input';
        if (this.read) {
          this.byte=this.device.read();

        }
      }
      if (this.state==='output') {
        if (this.bits===8) { this.drive(1); this.state='masterAck'; }
        else this.drive(this.byte&(128>>this.bits));
      }
    }
  }
  STC.i2c={Bus,addresses,pins,types:{oled:SSD1306,eeprom:AT24C02,pcf:PCF8574}};
})(globalThis.STC);
