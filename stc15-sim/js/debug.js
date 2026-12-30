// Bounded checkpoint/replay. Firmware, connections and user inputs are constant
// within one recording. Keep live object identities used by the UI and buses.
(function(STC){
  'use strict';
  const except=(obj,...keys)=>Object.fromEntries(Object.entries(obj).filter(([k,v])=>!keys.includes(k)&&typeof v!=='function'));
  const sessions=new WeakMap();
  function points(cpu){
    if(!sessions.has(cpu)) sessions.set(cpu,{addresses:new Set(),skip:-1});
    return sessions.get(cpu);
  }
  function hit(cpu){
    const p=sessions.get(cpu);
    if(!p?.addresses.has(cpu.pc)||p.skip===cpu.steps) return false;
    p.skip=cpu.steps;
    return true;
  }
  function snapshot(c,board){
    const {cpu,pins,bus,tx}=c;
    return {
      cpu:except(cpu,'rom','peripheral','fast','inputLow','inputHigh'),
      peripheral:cpu.peripheral && except(cpu.peripheral,'cpu'),
      pins:except(pins,'capture'),lastWrite:c.lastWrite,lastStep:c.lastStep,
      next:c.next,rx:c.rx,low:c.inputLow,high:c.inputHigh,
      tx:tx && {...tx,targets:tx.targets.map(t=>board.links.indexOf(t))},
      bus:bus && {state:except(bus,'chip','device','devices'),
        devices:Array.from(bus.devices,([addr,d])=>[addr,except(d),d===bus.device])}
    };
  }
  function restore(c,s,board){
    Object.assign(c.cpu,s.cpu);
    if(board){c.cpu.inputLow=c.inputLow=s.low;c.cpu.inputHigh=c.inputHigh=s.high;}
    if(s.peripheral) Object.assign(c.cpu.peripheral,s.peripheral,{dirty:true,lines:c.cpu.peripheral.lines});
    Object.assign(c.pins,s.pins);
    Object.assign(c,{next:s.next,rx:s.rx,lastStep:s.lastStep});
    for(const space of ['iram','xram','sfr']) c.lastWrite[space]=s.lastWrite[space];
    if(board) c.tx=s.tx && {...s.tx,targets:s.tx.targets.map(i=>board.links[i]).filter(Boolean)};
    if(s.bus){
      Object.assign(c.bus,s.bus.state,{device:null});
      for(const [addr,state,active] of s.bus.devices){
        const d=c.bus.devices.get(addr);
        Object.assign(d,state);
        if(active) c.bus.device=d;
      }
    }
    points(c.cpu).skip=-1;
  }
  class Timeline {
    constructor(board=null){
      this.board=board;
      this.clear();
    }
    clear(){
      this.frames=[];
      this.index=0;
    }
    before(solo){
      if(this.index%2048===0){
        const b=this.board;
        this.frames.push(structuredClone({at:this.index,time:b?.time,events:b?.events,digital:b?.digital?.snapshot(),
          counts:b?.links.map(l=>l.count),chips:(b?b.chips:[solo]).map(c=>snapshot(c,b))}));
        if(this.frames.length>12) this.frames.shift();
      }
      this.index++;
    }
    // With a selected CPU rewind one instruction, otherwise one board timestamp.
    back(node,execute){
      const b=this.board, chips=b?b.chips:[node], i=chips.indexOf(node);
      const target=node?node.cpu.steps-1:this.index-1;
      let pos=this.frames.findLastIndex(f=>(node?f.chips[i].cpu.steps:f.at)<=target);
      if(pos<0) return false;
      if(node && pos>0 && this.frames[pos].chips[i].cpu.steps===target) pos--;
      const f=structuredClone(this.frames[pos]);
      this.frames.length=pos+1;
      if(b){
        b.time=f.time;
        b.events=f.events;
        b.links.forEach((l,k)=>l.count=f.counts[k]);
      }
      chips.forEach((c,j)=>restore(c,f.chips[j],b));
      b?.digital?.restore(f.digital);
      this.index=f.at;
      if(this.index%2048===0) this.frames.pop();
      while((node?node.cpu.steps:this.index)<target){
        if(b){ if(!b.tick()) throw Error('无法重放电路'); }
        else execute();
      }
      for(const c of chips) c.pins.capture?.rewind(c.pins,b?b.time-c.epoch:c.cpu.cycles);
      return true;
    }
  }
  STC.debug={points,hit,Timeline};
})(globalThis.STC);
