// FD51F_DB V3.0 signals, sampled at GPIO transitions. No framebuffer or game-state hooks.
(function(STC){
  'use strict';
  const P2=0xa0,P3=0xb0,P4=0xc0;
  const defaultLCD={SID:'P4.1',CS:'P4.2',SCLK:'P3.7'};
  const keys={Enter:[32,16],ArrowUp:[32,8],Escape:[32,4],ArrowLeft:[64,16],
    ArrowDown:[64,8],ArrowRight:[64,4],Space:[0,8]};
  const bcd=v=>(Math.floor(v/10)<<4)|(v%10);
  const decimal=v=>(v>>4)*10+(v&15);
  class Trainer {
    constructor(cpu,hz){
      this.cpu=cpu;
      this.hasLCD=true;
      this.connectLCD();
      this.hz=hz;
      this.keys=new Map();
      this.screen=new Uint8Array(1024);
      this.dirty=true;
      this.bits=this.serial=this.bytes=0;
      this.graphics=this.display=this.second=false;
      this.rtc=new Uint8Array(64);
      this.rtc[0]=128;
      this.rtc[3]=this.rtc[4]=this.rtc[5]=1;
      this.last=0;
      this.command=this.count=this.val=0;
      this.sounding=0;
      this.lcdRow=this.lcdColumn=0;
    }
    connectLCD(lines=defaultLCD){
      if(this.lines===lines) return;
      this.lines=lines;
      this.bits=this.serial=0;
      const pin=name=>({addr:STC.chip.sfrByName[name.slice(0,2)].addr,mask:1<<Number(name[3])});
      this.cs=pin(lines.CS);
      this.sid=pin(lines.SID);
      this.sclk=pin(lines.SCLK);
    }
    press(code,down){
      if(!Object.hasOwn(keys,code)) return;
      // Retain a short tap long enough for the firmware's debounce samples.
      this.keys.set(code,down?Infinity:this.cpu.cycles+Math.ceil(this.hz*0.045));
      this.scan();
    }
    scan(){
      let low=0;
      for(const [code,until] of this.keys){
        if(until<=this.cpu.cycles){this.keys.delete(code);continue;}
        const [row,col]=keys[code];
        if(!(this.cpu.sfr[P3]&row)) low|=col;
      }
      this.cpu.keyLow=low;
    }
    lcd(byte,data){
      if(!data){
        if(byte>=128 && this.graphics){
          if(this.second) this.lcdColumn=(byte&15)*2;
          else this.lcdRow=byte&31;
          this.second=!this.second;
        } else {
          this.second=false;
          if((byte&0xe0)===0x20) this.graphics=!!(byte&2);
          if((byte&0xf8)===8){this.display=!!(byte&4);this.dirty=true;}
        }
      } else if(this.graphics){
        const x=this.lcdColumn;
        this.screen[(this.lcdRow+(x>=16?32:0))*16+(x&15)]=byte;
        this.lcdColumn=(x+1)&31;
        this.bytes++; this.dirty=true;
      }
    }
    advanceClock(){
      const r=this.rtc, now=this.cpu.cycles;
      if(r[0]&128){this.last=now;return;}
      const elapsed=Math.floor((now-this.last)/this.hz);
      if(!elapsed) return;
      this.last+=elapsed*this.hz;
      const d=new Date(Date.UTC(2000+decimal(r[6]),decimal(r[4])-1,decimal(r[3]),decimal(r[2]),decimal(r[1]),decimal(r[0])+elapsed));
      r.set([bcd(d.getUTCSeconds()),bcd(d.getUTCMinutes()),bcd(d.getUTCHours()),bcd(d.getUTCDate()),
        bcd(d.getUTCMonth()+1),d.getUTCDay()+1,bcd(d.getUTCFullYear()%100)]);
    }
    write(addr,old,v){
      const s=this.cpu.sfr;
      if(addr===P3 && ((old^v)&96)) this.scan();
      if(!this.hasLCD) return;
      const {cs,sid,sclk}=this;
      if(addr===cs.addr && !(v&cs.mask)) this.bits=this.serial=0;
      if(addr===sclk.addr && !(old&sclk.mask) && (v&sclk.mask) && (s[cs.addr]&cs.mask)){
        this.serial=(this.serial<<1)|Number(!!(s[sid.addr]&sid.mask));
        if(++this.bits===24){
          const sync=this.serial>>>16;
          if(sync===248 || sync===250) this.lcd(((this.serial>>>8)&240)|((this.serial>>>4)&15),sync===250);
          this.serial=this.bits=0;
        }
      }
      if(addr===0x90 && ((old^v)&64)) this.sounding=this.cpu.cycles+this.hz/20;
      if(addr===P4){
        if((old^v)&16){
          this.cpu.rtcLow=0;
          this.count=this.command=this.val=0;
          this.advanceClock();
        }
      }
      if(addr===P2 && (s[P4]&16) && ((old^v)&2)){
        const bit=(v>>2)&1, reg=(this.command>>1)&63;
        if(v&2){
          if(this.count<8) this.command|=bit<<this.count;
          else if(!(this.command&1) && this.count<16){
            this.val|=bit<<(this.count-8);
            if(this.count===15 && (reg===7 || !(this.rtc[7]&128))){
              this.rtc[reg]=this.val;
              if(!reg) this.last=this.cpu.cycles;
            }
          }
          this.count++;
        } else if(this.count>=8 && this.count<16 && (this.command&1)){
          this.cpu.rtcLow=(this.rtc[reg]>>(this.count-8))&1?0:4;
        }
      }
    }
  }
  function attach(cpu,enabled,hz){
    cpu.keyLow=cpu.rtcLow=0;
    cpu.peripheral=enabled?new Trainer(cpu,hz):null;
  }
  STC.trainer={Trainer,attach,keys,defaultLCD};
})(STC);
