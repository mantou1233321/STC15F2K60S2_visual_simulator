// STC15F2K60S2 series guide, pin function tables. Symbols group pins by port.
(function(STC){
  'use strict';
  const numbers={
    LQFP44:[40,41,42,43,44,1,2,3, 4,5,7,8,9,10,11,12, 30,31,32,33,34,35,36,37,
      18,19,20,21,22,23,24,25, 17,26,27,28,29,38,39,6, 13,15,14,16],
    PDIP40:[1,2,3,4,5,6,7,8, 9,10,11,12,13,14,15,16, 32,33,34,35,36,37,38,39,
      21,22,23,24,25,26,27,28, 0,29,30,0,31,40,0,0, 17,19,18,20]
  };
  const port=n=>Array.from({length:8},(_,i)=>'P'+n+'.'+i);
  const names=[...port(0),...port(1),...port(2),...port(3),...port(4),'P5.4','P5.5','VCC','GND'];
  const number=(c,name)=>numbers[c.pkg||'LQFP44'][names.indexOf(name)];
  const aliases={'P3.0':'RX','P3.1':'TX','P5.4':'RST'};
  function terminals(c){
    const result={};
    const serial=port(3).reverse();
    if(c.mirror) [serial[6],serial[7]]=[serial[7],serial[6]];
    const sides=[[...port(0),...port(1),'P4.6','P4.7','P5.4','P5.5','VCC','GND'],
      [...port(2),...port(4).slice(0,6),...serial]];
    sides.forEach((side,j)=>side.forEach((name,i)=>{
      const n=number(c,name), dir=(j?1:-1)*(c.mirror?-1:1);
      if(n) result[name]={n,dir,x:dir*150,y:i*20-210};
    }));
    return result;
  }
  function symbol(c,device,hz){
    return `<g class="chip-body">
      <rect class="outline" x="-110" y="-230" width="220" height="460"/>
      <text class="ref" y="-243">${c.id} · ${device}</text>
      <text class="pkg" y="-10">${c.pkg}</text>
      <text y="12" class="clock">${hz/1e6} MHz</text>
      <text y="34" id="pc-${c.id}"></text></g>`+
      Object.entries(terminals(c)).map(([name,{n,dir:d,y}])=>{
        const alias=aliases[name], pad=alias==='TX'||alias==='RX';
        return `<g data-terminal="${name}" ${pad?'data-pad="'+alias+'"':''} transform="translate(0 ${y})">
          <rect x="${d>0?34:-157}" y="-10" width="123" height="20" fill="transparent"/>
          <path d="M${110*d} 0H${150*d}" class="lead"/>
          <circle cx="${150*d}" r="3.2" class="contact"/>
          <text x="${100*d}" y="5" text-anchor="${d>0?'end':'start'}">${name}${alias?' '+alias:''}</text>
          <text x="${128*d}" y="-4" class="pin-no">${n}</text>
        </g>`;
      }).join('');
  }
  const size={vcc:[34,40],gnd:[34,40],chip:[160,265],key:[50,46],led:[46,112],digit:[58,112],oled:[145,108],
    pcf:[136,68],eeprom:[105,64],lcd:[210,126],pad:[292,92]};
  const digitalTypes=Object.keys(STC.digital.specs);
  for(const type of digitalTypes) size[type]=[78,64];
  function digitalArt(p){
    const d=STC.digital, labels=d.labels(p), output=d.source(p);
    const bubble=['not','nand','nor','xnor'].includes(p.type);
    const right=output?42:58;
    return `<rect class="outline" x="-42" y="-35" width="${right+42}" height="70"/>
      <text class="ref" y="-47">${p.id}${p.type==='clock'?' · '+p.rate+' Hz':p.type==='gen'?' · '+p.generator.mode.toUpperCase():''}</text>
      <text x="${labels.length?12:0}" y="5" font-size="17">${d.specs[p.type][1]}</text>
      ${labels.map((s,i)=>`<g data-socket="${i}" transform="translate(0 ${(i-(labels.length-1)/2)*20})">
      <rect x="-86" y="-10" width="70" height="20" fill="transparent"/>
      <path class="lead" d="M-78 0H-42"/><circle cx="-78" r="4" class="contact"/>
      <text class="pin-no" x="-28" y="4">${s}</text></g>`).join('')}
      ${output?`<g data-socket="out"><rect x="42" y="-18" width="46" height="36" fill="transparent"/>
      <path class="lead" d="M42 0H78"/>${bubble?'<circle class="outline" cx="47" r="5"/>':''}
      <circle cx="78" r="4" class="contact"/></g>`:''}
      <text id="logic-${p.id}" font-weight="bold" x="${output?65:40}" y="${output?-9:5}"></text>`;
  }
  function digitalNets(parts,nets){
    const d=STC.digital;
    for(const p of parts.filter(d.has)){
      const labels=d.labels(p);
      p.ins.forEach((s,i)=>{
        const x=p.x-78,y=p.y+(i-(labels.length-1)/2)*20;
        const end=p.id+'.'+labels[i];
        const src=parts.find(q=>q.id===s);
        const chip=parts.find(q=>q.type==='chip'&&s.startsWith(q.id+'.'));
        const name=chip?s.slice(chip.id.length+1):s;
        const pin=chip&&terminals(chip)[name];
        let u=x-24,v=y,dir=1;
        if(pin){u=chip.x+pin.x;v=chip.y+pin.y;dir=pin.dir;}
        if(src){
          dir=src.type==='key'&&src.x>src.owner.x?-1:1;
          u=src.x+(d.has(src)?78:src.type==='key'?dir*50:0);v=src.y;
        }
        nets.push({digital:true,c:chip||p.owner,p,name,source:src,signal:s,x,y,u,v,dir,
          label:labels[i],socket:i,title:s+(pin?' #'+pin.n:'')+' → '+end,
          constant:!src&&!chip,read:()=>chip?chip.pins.pins[name].level:src?d.read(src):[0,1,'Z'][d.constants.indexOf(s)]});
      });
      if(p.pin){
        const c=p.owner,pin=terminals(c)[p.pin];
        nets.push({digital:true,c,p,name:p.pin,signal:p.id,x:c.x+pin.x,y:c.y+pin.y,u:p.x+78,v:p.y,
          dir:1,endDir:pin.dir,socket:'out',title:p.id+' → '+c.id+'.'+p.pin+' #'+pin.n,read:()=>p.value});
      }
    }
  }
  function digitalTrace(n,i){
    const {u,v,x,y,dir,endDir=-1}=n;
    let path='M'+u+' '+v;
    if(dir===1&&endDir===-1&&x>u){
      const mid=Math.round((u+x)/2)+(n.socket===1?8:0);
      path+='H'+mid+'V'+y+'H'+x;
    }else{
      const via=Math.min(v,y)-86;
      path+='H'+(u+dir*18)+'V'+via+'H'+(x+endDir*18)+'V'+y+'H'+x;
    }
    return `<g data-net="${i}" data-line="${n.signal}" aria-label="${n.title}">
      <path class="trace" d="${path}"/><path class="hit" d="${path}"/>
      ${n.constant?`<text class="signal" x="${u-6}" y="${y+4}">${n.read()}</text>`:''}</g>`;
  }
  function signals(p){
    if(STC.digital.has(p)) return p.pin?[[p.pin,'Y']]:[];
    switch(p.type){
      case 'lcd':return Object.keys(STC.trainer.defaultLCD).map(k=>[(p.lines||STC.trainer.defaultLCD)[k],k]);
      case 'pad':return [['P3.6','R2'],['P3.5','R1'],['P3.4','C1'],['P3.3','C2'],['P3.2','C3']];
      case 'key':return [[p.pin||'P3.2','OUT']];
      case 'vcc':case 'gnd':return p.pin?[[p.pin,p.type.toUpperCase()]]:[];
      case 'led':case 'digit':return port(p.port).map((name,i)=>[name,p.type==='led'?'D'+i:'abcdefg'.charAt(i)||'dp']);
      default:return [[p.owner.bus.scl,'SCL'],[p.owner.bus.sda,'SDA']];
    }
  }
  function connections(parts,links){
    const nets=[];
    for(const c of parts.filter(p=>p.type==='chip')){
      const pins=terminals(c);
      for(const p of parts.filter(q=>q.owner===c&&!STC.digital.has(q))){
        const list=signals(p), side=p.x<c.x?-1:1;
        list.forEach(([name,label],i)=>{
          const a=pins[name], y=p.y+(i-(list.length-1)/2)*20;
          if(!a) return;
          const x=['vcc','gnd'].includes(p.type)?p.x:p.x-side*size[p.type][0];
          nets.push({c,p,name,label,a,x,y,side,i,count:list.length});
        });
      }
    }
    for(const key of parts.filter(p=>p.type==='key' && p.supply)){
      const source=parts.find(q=>q.id===key.supply);
      const dir=key.x<key.owner.x?-1:1;
      nets.push({c:key.owner,p:key,source,name:source.id,x:key.x+dir*size.key[0],y:key.y});
    }
    for(const {from:c,to:p} of links){
      const a=terminals(c)['P3.1'], b=terminals(p)['P3.0'];
      nets.push({c,p,a,name:'P3.1',label:'P3.0 RX #'+b.n,x:p.x+b.x,y:p.y+b.y,side:-b.dir,i:0,count:1});
    }
    digitalNets(parts,nets);
    return nets;
  }
  function trace(net,index){
    if(net.digital) return digitalTrace(net,index);
    const {c,p,name,label,a,x,y,side,i,count}=net;
    if(net.source){
      const s=net.source;
      net.title=s.id+' → '+p.id+'.IN';
      const path='M'+x+' '+y+'H'+s.x+'V'+s.y;
      return `<g data-net="${index}" data-line="${s.id}" aria-label="${net.title}">
        <path class="trace" d="${path}"/><path class="hit" d="${path}"/></g>`;
    }
    const u=c.x+a.x,v=c.y+a.y,d=a.dir;
    const uart=p.type==='chip';
    const id=c.id+'.'+name;
    net.title=id+(uart?' TX':'')+' #'+a.n+' → '+p.id+'.'+label;
    let path='M'+u+' '+v;
    const bus=label==='SCL'||label==='SDA';
    const lane=(bus?i:y>v?count-1-i:i)*10;
    if(d===side && (x-u)*d>15){
      const via=u+d*Math.min(Math.abs(x-u)-8,36+lane);
      path+='H'+via+'V'+y+'H'+x;
    }else{
      const top=Math.min(c.y-284,p.y-size[p.type][1]-24);
      const bottom=Math.max(c.y+248,p.y+size[p.type][1]+24);
      const bridge=v+y<top+bottom?top-i*8:bottom+i*8;
      path+='H'+(u+d*(16+lane))+'V'+bridge+'H'+(x-side*(16+lane))+'V'+y+'H'+x;
    }
    const small=['led','digit','key','vcc','gnd'].includes(p.type);
    const tag=uart?'':`<circle cx="${x}" cy="${y}" r="3" class="contact"/>
      ${small?'':`<text class="signal" x="${x-side*6}" y="${y-4}" text-anchor="${side>0?'end':'start'}">${label}</text>`}`;
    return `<g data-net="${index}" data-line="${id}" aria-label="${net.title}">
      <path d="${path}" class="trace"/><path d="${path}" class="hit"/>${tag}</g>`;
  }
  STC.schematic={digitalArt,numbers,number,terminals,symbol,size,signals,connections,trace};
})(globalThis.STC);
