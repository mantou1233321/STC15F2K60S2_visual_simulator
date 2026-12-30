// All timestamps in the analyzer are absolute simulator clocks, not display frames.
(function(STC){
  'use strict';
  const hex=v=>'0x'+v.toString(16).toUpperCase().padStart(2,'0');
  function valueAt(edges,t){
    let l=0,r=edges.length;
    while(l<r){
      const mid=(l+r)>>1;
      if(edges[mid].t<=t) l=mid+1; else r=mid;
    }
    return edges[l-1]?.v;
  }
  function decode(mode,clk,data,period,end){
    const result=[];
    if(mode==='uart'){
      let free=-1;
      for(let i=1;i<clk.length;i++){
        const t=clk[i].t;
        if(t<free || clk[i-1].v!==1 || clk[i].v!==0 || t+9.5*period>end) continue;
        if(valueAt(clk,t+period/2)!==0) continue;
        let n=0,valid=true;
        for(let b=0;b<8;b++){
          const v=valueAt(clk,t+(1.5+b)*period);
          if(v!==0&&v!==1) valid=false;
          n|=v<<b;
        }
        result.push({t,text:valid&&valueAt(clk,t+9.5*period)===1?hex(n):'帧错误'});
        free=t+9.5*period;
      }
    }else if(data){
      const i2c=mode==='i2c';
      let active=!i2c,address=false,n=0,bits=0,start=0;
      const events=clk.map((e,i)=>({...e,i,clock:true}));
      if(i2c) data.forEach((e,i)=>events.push({...e,i,clock:false}));
      events.sort((a,b)=>a.t-b.t);
      for(const {t,i,v,clock} of events){
        if(!i||t>end) continue;
        if(!clock){
          if(valueAt(clk,t)===1 && v!=='Z' && data[i-1].v!=='Z'){
            active=v===0; address=true; n=bits=0;
          }
          continue;
        }
        if(!active||clk[i-1].v!==0||v!==1) continue;
        const bit=valueAt(data,t);
        if(bit!==0&&bit!==1){bits=n=0;active=!i2c;continue;}
        if(!bits) start=t;
        if(bits<8) n=(n<<1)|bit;
        if(++bits===(i2c?9:8)){
          const label=address?hex(n>>1)+(n&1?' R':' W'):hex(n);
          result.push({t:start,text:label+(i2c?(bit?' NACK':' ACK'):'')});
          address=false; n=bits=0;
        }
      }
    }
    return result;
  }
  function serialize(channels,from,to,hz,vcd){
    const events=[], codes=channels.map((_,i)=>String.fromCharCode(33+i));
    channels.forEach(({edges},i)=>{
      for(const e of edges) if(e.t>from&&e.t<=to) events.push({...e,i});
    });
    events.sort((a,b)=>a.t-b.t);
    const values=channels.map(c=>valueAt(c.edges,from)??'X');
    const out=vcd?['$timescale 1 ps $end','$scope module STC $end',
      ...channels.map((c,i)=>'$var wire 1 '+codes[i]+' '+c.name.replaceAll('.','_')+' $end'),
      '$upscope $end','$enddefinitions $end','#0','$dumpvars',...values.map((v,i)=>String(v).toLowerCase()+codes[i]),'$end']:
      [['cycles','time_us',...channels.map(c=>c.name)].join(','),[from,from*1e6/hz,...values].join(',')];
    let previous=from;
    events.forEach(({t,v,i},k)=>{
      values[i]=v;
      if(vcd){
        if(t!==previous) out.push('#'+Math.round((t-from)*1e12/hz));
        out.push(String(v).toLowerCase()+codes[i]);
      }else if(t!==events[k+1]?.t) out.push([t,t*1e6/hz,...values].join(','));
      previous=t;
    });
    if(previous<to) out.push(vcd?'#'+Math.round((to-from)*1e12/hz):[to,to*1e6/hz,...values].join(','));
    return out.join('\n')+'\n';
  }
  const $=id=>document.getElementById(id);
  const saved=new WeakMap();
  function open(board,focus,hz,transport,preferred){
    const dialog=$('scope'), list=board?.chips||[focus], key=board||focus.cpu;
    const now=()=>board?board.time:focus.cpu.cycles;
    const options=new Map();
    const digital=board?.digital;
    for(const part of digital?.nodes||[]) options.set(part.id,{part});
    for(const c of list){
      for(const pin of Object.keys(c.pins.pins)){
        if(board&&!STC.schematic.number(c,pin)) continue;
        options.set(c.id+'.'+pin,{c,pin});
      }
    }
    const base=focus||list[0];
    const defaults=[base.bus?.scl,base.bus?.sda,'P3.1','P3.0','P1.0','P1.1','P3.2','P3.3','P3.5','P3.7'].filter(Boolean);
    const gpio=[...new Set(defaults)].map(p=>base.id+'.'+p).filter(n=>options.has(n)).slice(0,8);
    let names=(saved.get(key)||gpio).filter(n=>options.has(n));
    const gen=preferred?.type==='gen'?preferred:digital?.generators[0];
    function signals(){
      const parts=[preferred,...digital.generators,...digital.nodes].filter(Boolean);
      const outputs=parts.filter(p=>p.pin).map(p=>p.owner.id+'.'+p.pin);
      return [...new Set([...parts.map(p=>p.id),...outputs])].slice(0,32);
    }
    if(!focus&&digital&&(preferred||!saved.has(key))){
      names=signals().slice(0,12);
    }
    if(!names.length) names=[options.keys().next().value];
    const rows=$('scopeRows'), trigger=$('triggerPin'), mode=$('protocol'), baud=$('scopeBaud');
    baud.value=base.baud||115200;
    const data=new Map();
    let frozen=null,armed=false,reason='',span=Math.max(100,Math.round(hz*0.00025)),to,from;
    if(gen) span=gen.timing.period*(gen.generator.mode==='bits'?gen.generator.bits.length*2:6);
    let a=.25,b=.75, next='A', timer, lastRunning, lastReason;
    const number=x=>Number(x.toPrecision(5));
    const us=t=>number(t*1e6/hz)+' µs';
    function stopCapture(){
      for(const c of list) delete c.pins.capture;
      if(digital) delete digital.capture;
    }
    function record(name,t,v){
      if(frozen!==null&&t!==frozen) return;
      const edges=data.get(name);
      if(!edges) return;
      const prev=edges.at(-1)?.v;
      edges.push({t,v});
      if(edges.length>4096) edges.splice(0,512);
      if(armed&&trigger.value===name&&prev===1-v&&v===Number($('triggerEdge').value)){
        frozen=t; armed=false;reason='已触发 · '+name;
      }
    }
    function subscribe(){
      if(digital) digital.capture=record;
      for(const c of list){
        c.pins.capture={
          edge(pin,cycles,v){record(c.id+'.'+pin,cycles+(c.epoch||0),v);},
          rewind(){data.clear();}
        };
      }
    }
    function seed(){
      data.clear();
      for(const name of names){
        const {c,pin,part}=options.get(name);
        data.set(name,part?part.history.slice():c.pins.pins[pin].history.map(e=>({t:e.cycles+(c.epoch||0),v:e.level})));
      }
    }
    function live(){
      frozen=null;armed=false;reason='';seed();draw();
    }
    function rebuild(){
      const old=trigger.value;
      trigger.replaceChildren(...names.map(n=>new Option(n,n)));
      if(names.includes(old)) trigger.value=old;
      rows.replaceChildren();
      names.forEach((name,i)=>{
        const row=document.createElement('div');
        row.className='wave-row';
        const sel=document.createElement('select');
        sel.setAttribute('aria-label','通道 '+(i+1));
        for(const n of options.keys()) sel.add(new Option('CH'+(i+1)+' '+n,n));
        sel.value=name;
        sel.onchange=()=>{const j=names.indexOf(sel.value); if(j>=0) names[j]=name; names[i]=sel.value; rebuild();};
        const del=document.createElement('button');
        del.textContent='×';del.title='移除通道';del.disabled=names.length===1;
        del.onclick=()=>{names.splice(i,1);rebuild();};
        const label=document.createElement('div');
        label.append(sel,del,document.createElement('small'));
        row.append(label);
        row.insertAdjacentHTML('beforeend','<svg viewBox="0 0 1000 56" preserveAspectRatio="none"><path class="wave"/><path class="cursorA"/><path class="cursorB"/></svg>');
        row.lastChild.onclick=e=>{
          const r=e.currentTarget.getBoundingClientRect(),pos=(e.clientX-r.left)/r.width;
          if(next==='A') a=pos; else b=pos;
          next=next==='A'?'B':'A';draw();
        };
        rows.append(row);
      });
      $('addChannel').disabled=names.length>=Math.min(32,options.size);
      saved.set(key,[...names]);
      live();
    }
    function channels(){return names.map(name=>({name,edges:data.get(name)||[]}));}
    function draw(){
      if(!data.size) seed();
      lastRunning=transport.running; lastReason=reason;
      to=frozen??now();
      from=Math.max(0,to-span);
      const width=Math.max(1,to-from), delta=Math.round(Math.abs(a-b)*width);
      $('scopeTime').textContent=us(from)+' — '+us(to)+'  ·  '+width+' T';
      $('scopeDelta').textContent='A '+us(Math.round(a*width)+from)+'   B '+us(Math.round(b*width)+from)+'   Δ '+us(delta)+(delta?'  /  '+number(hz/delta)+' Hz':'');
      $('scopeStatus').textContent=armed?'等待触发':reason||'实时采集';
      $('freeze').textContent=frozen===null?'冻结波形':'重新采集';
      $('scopeRun').textContent=transport.running?'暂停仿真':'运行仿真';
      $('arm').textContent=armed?'取消触发':'等待边沿';
      const y=v=>v==='Z'?28:v?9:47;
      const groups=channels();
      groups.forEach(({edges},i)=>{
        const row=rows.children[i],svg=row.lastChild;
        let d='',prev, rise,fall,period,high;
        for(const {t,v} of edges){
          if(t>to) break;
          if(v===1&&prev===0){
            if(rise!==undefined){period=t-rise;high=fall-rise;}
            rise=t;
          }
          if(v===0&&prev===1) fall=t;
          if(v==='Z') rise=period=undefined;
          prev=v;
          const x=Math.max(0,Math.round(1000*(t-from)/width));
          d=!d||t<=from?'M'+x+' '+y(v):d+'H'+x+'V'+y(v);
        }
        svg.children[0].setAttribute('d',d?d+'H1000':'');
        svg.children[1].setAttribute('d','M'+a*1000+' 0V56');
        svg.children[2].setAttribute('d','M'+b*1000+' 0V56');
        row.firstChild.lastChild.textContent=(prev??'—')+' · '+(period && to-edges.at(-1).t<period*2?
          number(hz/period)+' Hz · '+number(100*high/period)+'%':edges.length-1+' 次变化');
      });
      const desc={uart:'CH1 · 8N1',i2c:'CH1 SCL · CH2 SDA',spi:'CH1 SCK · CH2 MOSI · 模式 0'};
      baud.hidden=mode.value!=='uart';
      const result=$('scopeDecode');
      result.hidden=!mode.value;
      if(mode.value){
        const frames=decode(mode.value,groups[0].edges,groups[1]?.edges,hz/Number(baud.value),to).filter(e=>e.t>=from);
        result.textContent=desc[mode.value]+'　'+(frames.slice(-48).map(e=>us(e.t)+' '+e.text).join('   ')||'窗口内无完整帧');
      }
    }
    $('scopeSignals').hidden=$('scopeGPIO').hidden=!digital;
    $('scopeSignals').onclick=()=>{names=signals();rebuild();};
    $('scopeGPIO').onclick=()=>{names=gpio.slice();rebuild();};
    $('addChannel').onclick=()=>{names.push([...options.keys()].find(n=>!names.includes(n)));rebuild();};
    $('scopeRun').onclick=()=>{if(transport.running) transport.stop();else transport.start();draw();};
    $('freeze').onclick=()=>{if(frozen!==null) live();else{armed=false;frozen=now();reason='波形已冻结';draw();}};
    $('arm').onclick=()=>{if(armed) live();else{if(frozen!==null) live();armed=true;draw();}};
    $('scopeIn').onclick=()=>{span=Math.max(10,Math.round(Math.min(span,to||span)/2));draw();};
    $('scopeOut').onclick=()=>{span=Math.min(1e10,span*2);draw();};
    $('scopeFit').onclick=()=>{span=Math.max(10,to-Math.min(...channels().map(c=>c.edges[0]?.t??to)));draw();};
    for(const [id,dir] of [['earlier',-1],['later',1]]) $(id).onclick=()=>{
      armed=false;reason='波形已冻结';frozen=Math.max(Math.min(span,now()),Math.min(now(),to+dir*Math.ceil(span/2)));draw();
    };
    mode.onchange=baud.oninput=draw;
    for(const ext of ['csv','vcd']) $('scope'+ext).onclick=()=>{
      const link=document.createElement('a');
      link.download='stc15-logic.'+ext;
      link.href=URL.createObjectURL(new Blob([serialize(channels(),from,to,hz,ext==='vcd')],{type:'text/plain'}));
      link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    };
    dialog.onclose=()=>{clearInterval(timer);stopCapture();};
    dialog.onkeydown=e=>e.stopPropagation();
    $('scopeClose').onclick=()=>dialog.close();
    subscribe(); rebuild();dialog.showModal();timer=setInterval(()=>{
      if(to!==(frozen??now())||lastRunning!==transport.running||lastReason!==reason) draw();
    },125);
  }
  STC.scope={open,decode,serialize};
})(globalThis.STC);
