// Zero-delay digital network. Each output may fan out to gates and one GPIO.
// Resolve all drivers of a pin together before evaluating downstream devices.
(function(STC){
  'use strict';
  const inv=a=>a==='Z'?'Z':1-a;
  const and=(...v)=>v.includes(0)?0:v.includes('Z')?'Z':1;
  const or=(...v)=>v.includes(1)?1:v.includes('Z')?'Z':0;
  const xor=(a,b)=>a==='Z'||b==='Z'?'Z':a^b;
  const specs={
    and:['与门','&','A B',and], or:['或门','≥1','A B',or],
    not:['非门','1','A',inv], buf:['缓冲器','1','A',a=>a],
    nand:['与非门','&','A B',(...v)=>inv(and(...v))],
    nor:['或非门','≥1','A B',(...v)=>inv(or(...v))],
    xor:['异或门','=1','A B',xor], xnor:['同或门','=1','A B',(a,b)=>inv(xor(a,b))],
    and3:['三输入与门','&','A B C',and], or3:['三输入或门','≥1','A B C',or],
    tri:['三态缓冲器','▷','A EN',(a,en)=>en===1?a:'Z'],
    mux:['二选一','MUX','I0 I1 S',(a,b,s)=>s===0?a:s===1?b:a===b?a:'Z'],
    dff:['D 触发器','D FF','D CLK R'], tff:['T 触发器','T FF','T CLK R'],
    gen:['信号发生器','GEN',''],toggle:['逻辑输入','IN',''], clock:['方波源','CLK',''], probe:['逻辑探针','OUT','A',a=>a]
  };
  const has=p=>!!p&&Object.hasOwn(specs,p.type);
  const labels=p=>specs[p.type][2].split(' ').filter(Boolean);
  const sequential=p=>p.type==='dff'||p.type==='tff';
  const source=p=>has(p)?p.type!=='probe':['key','vcc','gnd'].includes(p.type);
  const constants=['低 0','高 1','高阻 Z'];
  const rates=[1,10,100,1000,10000,100000];
  function sources(parts,p){
    return [...constants,...parts.filter(q=>q!==p&&source(q)).map(q=>q.id),
      ...parts.filter(q=>q.type==='chip').flatMap(c=>Object.keys(STC.schematic.terminals(c))
        .filter(n=>n.startsWith('P')).sort().map(n=>c.id+'.'+n))];
  }
  function read(p){
    if(p.type==='key') return !p.down||p.bias==='断开'?'Z':Number((p.supply||p.bias||'').startsWith('VCC'));
    if(has(p)) return p.value;
    return Number(p.type==='vcc');
  }
  const generatorDefaults=()=>({mode:'pwm',rate:1000,duty:25,count:4,bits:'10110010',enabled:true});
  function timing(g,hz){
    if(!g||!['square','pwm','burst','bits'].includes(g.mode)||
       !Number.isFinite(g.rate)||g.rate<1||g.rate>Math.min(1000000,hz/2)||
       !Number.isFinite(g.duty)||g.duty<1||g.duty>99||
       !Number.isInteger(g.count)||g.count<1||g.count>65535||
       typeof g.bits!=='string'||!/^[01]{1,128}$/.test(g.bits)||typeof g.enabled!=='boolean')
      throw Error('请检查频率、占空比、脉冲数或二进制序列');
    const period=Math.round(hz/g.rate);
    const high=Math.max(1,Math.min(period-1,Math.round(period*(g.mode==='square'?50:g.duty)/100)));
    return {period,high};
  }
  // Integer clock ticks keep edge times identical during playback and replay.
  function generate(p,time){
    const g=p.generator,{period,high}=p.timing;
    const elapsed=time-p.origin, index=Math.floor(elapsed/period), offset=elapsed%period;
    if(!g.enabled||g.mode==='burst'&&index>=g.count){
      p.value=0;
      return Infinity;
    }
    if(g.mode==='bits'){
      p.value=Number(g.bits[index%g.bits.length]);
      return time+period-offset;
    }
    p.value=Number(offset>=period-high);
    return time+period-offset-(p.value?0:high);
  }
  class Network{
    constructor(board,parts){
      this.board=board;
      this.nodes=parts.filter(has);
      this.flops=this.nodes.filter(sequential);
      this.clocks=this.nodes.filter(p=>p.type==='clock'||p.type==='gen');
      this.generators=this.clocks.filter(p=>p.type==='gen');
      for(const p of this.generators) timing(p.generator,board.hz);
      this.next=Infinity;
      this.conflicts=new Set();
      const ids=new Map(parts.map(p=>[p.id,p])), pins=new Map();
      const order=[], visiting=new Set(),done=new Set();
      // Pin nodes make feedback through a microcontroller terminal detectable too.
      for(const p of parts){
        if(!source(p)||!p.pin) continue;
        const c=p.owner, key=c.id+'.'+p.pin;
        if(typeof p.pin!=='string'||!/^P[0-5]\.[0-7]$/.test(p.pin)||!STC.schematic.number(c,p.pin))
          throw Error('无效输出引脚 '+key);
        if(!pins.has(key)) pins.set(key,{key,c,name:p.pin,drivers:[],addr:STC.chip.sfrByName[p.pin.slice(0,2)].addr,mask:1<<Number(p.pin[3])});
        pins.get(key).drivers.push(p);
      }
      const reference=(s)=>{
        if(typeof s!=='string') throw Error('信号名称无效');
        if(constants.includes(s)) return ()=>[0,1,'Z'][constants.indexOf(s)];
        const q=ids.get(s);
        if(q&&source(q)){visit(q);return ()=>read(q);}
        const [id,name]=s.split('.'),c=ids.get(id),pin=s.slice(id.length+1);
        if(c?.type!=='chip'||!name||!/^P[0-5]\.[0-7]$/.test(pin)||!STC.schematic.number(c,pin))
          throw Error('信号源不存在 '+s);
        if(pins.has(s)) visit(pins.get(s));
        return ()=>c.pins.pins[pin].level;
      };
      const visit=p=>{
        if(done.has(p)) return;
        if(visiting.has(p)) throw Error('组合逻辑形成反馈环，请更换信号源');
        visiting.add(p);
        if(p.drivers){
          p.drivers.forEach(visit);
          order.push(()=>this.drive(p));
        }else if(has(p)){
          if(!Array.isArray(p.ins)||p.ins.length!==labels(p).length) throw Error(p.id+' 输入数量无效');
          if(p.type==='clock'&&!rates.includes(p.rate)) throw Error('方波频率无效');
          if(!sequential(p)){
            const inputs=p.ins.map(reference),fn=specs[p.type][3];
            if(fn) order.push(()=>{p.value=fn(...inputs.map(f=>f()));});
          }
        }
        visiting.delete(p);done.add(p);
      };
      this.nodes.forEach(visit);
      pins.forEach(visit);
      this.samples=this.flops.map(p=>p.ins.map(reference));
      this.order=order;
      this.pins=pins;
    }
    init(reset=false){
      // Release pins that no longer have a driver, without pulsing retained outputs.
      for(const c of this.board.chips){
        c.inputLow??=new Uint8Array(256); c.inputHigh??=new Uint8Array(256);
        c.cpu.inputLow=c.inputLow;c.cpu.inputHigh=c.inputHigh;
        for(const name of Object.keys(c.pins.pins)){
          if(this.pins.has(c.id+'.'+name)) continue;
          const addr=STC.chip.sfrByName[name.slice(0,2)].addr,mask=1<<Number(name[3]);
          if((c.inputHigh[addr]|c.inputLow[addr])&mask)
            this.drive({c,name,addr,mask,drivers:[]});
        }
      }
      for(const p of this.flops) if(reset||p.value===undefined) p.value=0;
      for(const p of this.generators){
        if(reset||p.origin===undefined) p.origin=this.board.time;
        p.timing=timing(p.generator,this.board.hz);
      }
      for(const p of this.nodes) if(reset||!p.history) p.history=[];
      this.update(true);
    }
    drive({key,c,addr,mask,drivers}){
      let state=0;
      for(const p of drivers){const v=read(p);if(v!=='Z') state|=1<<v;}
      if(state===3) this.conflicts.add(key);else this.conflicts.delete(key);
      const lo=(c.inputLow[addr]&~mask)|(state&1?mask:0);
      const hi=(c.inputHigh[addr]&~mask)|(state&2?mask:0);
      if(c.inputLow[addr]===lo&&c.inputHigh[addr]===hi) return;
      c.inputLow[addr]=lo;c.inputHigh[addr]=hi;
      c.pins.external(c.cpu,addr,this.board.time-c.epoch);
    }
    update(initial=false){
      const {time,hz}=this.board;
      this.next=Infinity;
      for(const p of this.clocks){
        if(p.type==='gen'){
          this.next=Math.min(this.next,generate(p,time));
          continue;
        }
        const half=Math.max(1,Math.round(hz/(2*p.rate)));
        p.value=Math.floor(time/half)%2;
        this.next=Math.min(this.next,time-time%half+half);
      }
      for(const p of this.nodes) if(p.type==='toggle') p.value=Number(!!p.down);
      for(const f of this.order) f();
      // Commit synchronous changes together, then settle derived clock edges
      // at the same board time. Bound propagation even for feedback via Q.
      for(let round=0;round<this.flops.length;round++){
        let changed=false;
        this.flops.forEach((p,i)=>{
          const [input,clk,rst]=this.samples[i].map(f=>f());
          let q=p.value;
          if(rst===1) q=0;
          else if(!initial&&p.last===0&&clk===1&&input!=='Z') q=p.type==='dff'?input:q^input;
          p.last=clk;p.pending=q;
          if(q!==p.value) changed=true;
        });
        if(!changed) break;
        for(const p of this.flops) p.value=p.pending;
        for(const f of this.order) f();
      }
      for(const p of this.nodes){
        const last=p.history.at(-1);
        if(last?.v===p.value) continue;
        p.history.push({t:time,v:p.value});
        if(p.history.length>256) p.history.splice(0,32);
        this.capture?.(p.id,time,p.value);
      }
    }
    snapshot(){
      return {flops:this.flops.map(p=>[p.value,p.last]),history:this.nodes.map(p=>p.history)};
    }
    restore({flops:values,history}){
      this.nodes.forEach((p,i)=>p.history=history[i]);
      this.flops.forEach((p,i)=>{[p.value,p.last]=values[i];});
      this.update(true);
      this.flops.forEach((p,i)=>p.last=values[i][1]);
    }
  }
  STC.digital={timing,generatorDefaults,has,specs,source,sources,constants,labels,rates,read,Network};
})(globalThis.STC);
