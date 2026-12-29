(function (STC) {
  'use strict';
  const $ = id => document.getElementById(id);
  const panel=STC.trainerView;
  const names = {lcd:'LCD12864 · ST7920',pad:'矩阵按键',chip:'STC15F2K60S2', led:'LED 灯组', digit:'数码管', key:'开关',oled:'0.96″ OLED',eeprom:'AT24C02',pcf:'PCF8574'};
  const prefix = {lcd:'LCD',pad:'KP',chip:'U', led:'D', digit:'DS', key:'K',oled:'OLED',eeprom:'EE',pcf:'IO'};
  const baudRates = [2400,4800,9600,19200,38400,57600,115200];
  const hex = (n, len = 2) => n.toString(16).toUpperCase().padStart(len, '0');
  const label = '拖动空白处平移 · 滚轮缩放 · 点击芯片调试';
  const hint = text => $('boardHint').textContent = text;
  const byId = id => parts.find(p => p.id === id);
  const each = (n, fn) => Array.from({length:n}, (_, i) => fn(i)).join('');
  const node = p => p.type === 'chip' ? p : p.owner;
  let model, parts, selected, pending, running = false, raf, drag;
  let scroll = 0, traceLast, busTrace;
  function setTrace(mode) {
    $('traceMode').value=mode;
    $('traceHead').innerHTML=mode==='uart' ? '<tr><th>时间 / ms</th><th>发送</th><th>接收</th><th>HEX</th><th>十进制</th><th>状态</th></tr>' :
      '<tr><th>时间 / ms</th><th>主机</th><th>地址</th><th>方向</th><th>数据 / HEX</th><th>应答</th></tr>';
    traceLast=busTrace=null;
  }
  function showI2C() {
    const events=model.chips.flatMap(c=>c.bus?.history || []).sort((a,b)=>b.time-a.time).slice(0,30);
    const key=events.map(e=>e.owner+':'+e.time+':'+e.count).join('|');
    if (key===busTrace) return;
    busTrace=key;
    $('trace').innerHTML=events.map(e=>
      `<tr><td>${(e.time*1000/model.hz).toFixed(4)}</td><td>${e.owner}</td><td>0x${hex(e.addr)}</td><td>${e.read?'读':'写'}</td>
      <td>${e.bytes.map(x=>hex(x)).join(' ')}${e.count>8?' …':' ' } (${e.count} B)</td><td class="${e.ack?'ok':'bad'}">${e.ack?'ACK':'NACK'}</td></tr>`
    ).join('') || '<tr><td colspan="6">等待 I²C 数据…</td></tr>';
  }
  const {addresses,types,pins,Bus}=STC.i2c;
  const isBus=p=>Object.hasOwn(types,p.type);
  const sheet=STC.schematic, size=sheet.size;
  function attach(p,addr) {
    p.addr=addr;
    p.device=new types[p.type]();
  }
  function syncBuses() {
    for (const c of model.chips) {
      const devices=parts.filter(p=>p.owner===c && isBus(p));
      if (!devices.length) {
        if (c.bus) c.bus.reset();
        c.bus=null;
        continue;
      }
      if (!c.bus) c.bus=new Bus(c,'P1.0','P1.1');
      const map=c.bus.devices;
      if (devices.length===map.size && devices.every(p=>map.get(p.addr)===p.device)) continue;
      c.bus.reset();
      map.clear();
      for (const p of devices) map.set(p.addr,p.device);
    }
  }
  function screenDemo() {
    stop();
    model=new STC.Circuit();
    const a=model.add('U1',STC.oledDemo);
    Object.assign(a,{type:'chip',x:600,y:300});
    const oled={type:'oled',id:'OLED1',x:200,y:160,owner:a};
    const pcf={type:'pcf',id:'IO1',x:200,y:420,owner:a};
    attach(oled,0x3c);
    attach(pcf,0x20);
    pcf.device.inputs=0xb6;
    parts=[a,oled,pcf,{type:'led',id:'D1',x:910,y:160,owner:a,port:2}];
    syncBuses();
    model.advance(220000);
    selected=oled;

    pending=null;
    $('boardSpeed').value='2400';
    build();
    hint('点击运行，切换 IO1 的输入位，观察 OLED 底部与 D1 同步更新');
  }
  function paint(p) {
    const d=p.device;
    if (p.type==='oled') {
      const path=$('screen-'+p.id);
      if (path.dataset.rev===String(d.revision)) return;
      path.dataset.rev=d.revision;
      let pixels='';
      for(let y=0;y<64;y++) {
        let start=-1;
        for(let x=0;x<=128;x++) {
          if (x<128 && d.pixel(x,y)) {
            if(start<0) start=x;
          } else if(start>=0) {
            pixels+='M'+start+' '+y+'H'+x+'v1H'+start+'Z';
            start=-1;
          }
        }
      }
      path.setAttribute('d',pixels);
      path.setAttribute('opacity',0.25+0.75*d.contrast/255);
    } else if (p.type==='pcf') {
      for(let i=0;i<8;i++) {
        const bit=$('io-'+p.id+'-'+i);
        bit.setAttribute('y',d.inputs&(1<<i)?-16:2);
        bit.setAttribute('fill',d.read()&(1<<i)?'#78f6bb':'#65818c');
      }
    } else $('mem-'+p.id).textContent='['+hex(d.ptr)+'] '+hex(d.memory[d.ptr])+'H';
  }
  function rewire(p,label,name){
    const c=p.owner;
    if(p.type==='lcd'){
      if(!/^P/.test(name)||!sheet.number(c,name)) return hint('请选择 GPIO 引脚');
      const lines={...(p.lines||STC.trainer.defaultLCD),[label]:name};
      if(new Set(Object.values(lines)).size!==3) return hint('LCD 信号不能共用引脚');
      p.lines=lines;
    }else{
      if(!pins.includes(name)||!sheet.number(c,name)) return hint('该引脚不可用于 I²C');
      const scl=label==='SCL'?name:c.bus.scl, sda=label==='SDA'?name:c.bus.sda;
      if(scl===sda) return hint('SCL 与 SDA 不能使用相同引脚');
      c.bus.configure(scl,sda);
    }
    hint(c.id+'.'+name+' → '+(isBus(p)?'整条 I²C 总线':p.id)+'.'+label+' · 请同步修改程序');
  }
  function busFields(p,field,cfg) {
    const bus=p.owner.bus;
    field('七位地址',addresses[p.type].map(v=>'0x'+hex(v)),'0x'+hex(p.addr),v=>{
      if (bus.devices.has(Number(v))) return hint('该地址已被占用');
      p.addr=Number(v);
    });
    for (const key of ['scl','sda']) {
      field(key.toUpperCase()+' · '+p.owner.id,pins.filter(name=>sheet.number(p.owner,name)),bus[key],v=>rewire(p,key.toUpperCase(),v));
    }
    const tips={oled:'0.96 英寸 · 128×64。控制字 00H 发命令，40H 发数据。',
      pcf:'点击板上 P7～P0 切换输入。绿色为高电平。',eeprom:'256 字节，8 字节页。复位保留内容。'};
    cfg.append(tips[p.type]);
    const status=document.createElement('p');
    status.id='i2cStatus';
    cfg.append(status);
    if (p.type==='eeprom') {
      const memory=document.createElement('pre');
      memory.id='eepromBytes';
      cfg.append(memory);
    }
    busInfo(p);
  }
  function busInfo(p) {
    const b=p.owner.bus, last=b.last;
    $('i2cStatus').textContent=last?'总线 #'+b.frames+' · 0x'+hex(last.addr)+(last.read?' 读 ':' 写 ')+
      (last.ack?'ACK':'NACK')+' · '+last.count+' B'+(last.count?' · '+hex(last.value)+'H':''):'I²C · 等待起始信号';
    if(p.type==='eeprom') {
      const view=$('eepromBytes');
      const dump=each(32,i=>hex(i*8)+'  '+Array.from(p.device.memory.slice(i*8,i*8+8),x=>hex(x)).join(' ')+'\n');
      if(view.textContent!==dump) view.textContent=dump;
    }
  }

  function start() {
    if(running) return;
    if(!model.chips.some(c=>c.asm?.codeBytes)) return hint('请先点击芯片，载入 A51、HEX 或 Keil 工程');
    running=true;
    runState();
    frame();
  }
  function prepareBoard(incoming, preset=false) {
    const hz=incoming.clock;
    if(!Number.isFinite(hz) || hz<1000 || hz>100000000) throw Error('工程时钟超出范围');
    const next=new STC.Circuit(hz);
    const c=next.add('U1',incoming.source);
    if(!preset && !c.asm.codeBytes) throw Error('未生成可执行代码');
    const symbols=new Map((c.asm.symbols||[]).map(s=>[s.name.toUpperCase(),s.value]));
    const matches=symbols.get('PIN_LCD_CS')===0xc2 && symbols.get('PIN_LCD_SID')===0xc1 &&
      symbols.get('PIN_LCD_SCLK')===0xb7;
    const profile=$('boardProfile').value;
    const withPanel=preset || profile==='lcd' || (profile==='auto' && matches);
    Object.assign(c,{type:'chip',x:240,y:300,
      fileName:incoming.name,activeFile:incoming.active,device:incoming.device});
    stop();
    model=next;
    parts=[c];
    if(withPanel) parts.push({type:'lcd',id:'LCD1',owner:c,x:810,y:170},
      {type:'pad',id:'KP1',owner:c,x:810,y:430});
    selected=c; pending=null;
    $('boardSpeed').value='auto';
    build();
    hint(preset?'点击 U1 载入程序 · LCD 与矩阵按键已接线':
      [incoming.device,incoming.name?'已载入 HEX':incoming.comparison,withPanel?'回车开始 · 方向键移动 · 空格动作 · Esc 返回':'点击 U1 查看程序'].filter(Boolean).join(' · '));
    if(!preset) start();
  }
  async function importBoard(){
    const files=Array.from(this.files);
    this.value='';
    if(!files.length) return;
    const previous=model;
    try {
      const incoming=await STC.readKeilProject(files);
      if(previous!==model || $('board').hidden) return;
      if(!confirm('用导入的 Keil 工程新建并运行 PCB？当前电路将被替换，请先保存修改。')) return;
      prepareBoard(incoming);
    } catch(error){ hint('导入失败 · '+error.message); }
  }
  function syncPanels(){
    for(const c of model.chips){
      const lcd=parts.find(p=>p.owner===c && p.type==='lcd');
      const pad=parts.some(p=>p.owner===c && p.type==='pad');
      const enabled=!!lcd || pad;
      if(enabled!==!!c.trainer) {
        c.trainer=enabled;
        STC.trainer.attach(c.cpu,enabled,model.hz);
      }
      c.hasLCD=!!lcd;
      c.lcdPins=lcd?.lines;
      if(enabled){
        c.cpu.peripheral.hasLCD=c.hasLCD;
        c.cpu.peripheral.connectLCD(c.lcdPins);
      }
      if(enabled && !pad) panel.release(c);
    }
  }
  function deviceName(c){
    const name=c.loaded?.target?.device || c.device;
    return typeof name==='string' && /^[a-zA-Z0-9_.-]{1,20}$/.test(name)?name:'STC15F2K60S2';
  }
  function demo() {
    $('boardSpeed').value='600';
    model = new STC.Circuit();
    const a = model.add('U1', STC.boardPrograms.sender);
    const b = model.add('U2');
    Object.assign(a, {type:'chip', x:280, y:300});
    Object.assign(b, {type:'chip', x:840, y:300, mirror:true});
    parts = [a,b,
      {type:'led',id:'D1',x:60,y:160,owner:a,port:0},
      {type:'led',id:'D2',x:1060,y:320,owner:b,port:1},
      {type:'key',id:'K1',x:560,y:430,owner:a},
      {type:'digit',id:'DS1',x:560,y:160,owner:b,port:2}];
    model.connect(a,b);
    model.connect(b,a);
    model.advance(13000);
    selected = a;

    pending = null;
    build();
  }

  function art(p) {
    if(p.type==='chip') return sheet.symbol(p,deviceName(p),model.hz);
    if(panel.supported(p)) return panel.art(p);
    const [w,h]=size[p.type];
    const title=isBus(p)?names[p.type]+' · 0x'+hex(p.addr):p.owner.id+'.P'+(p.type==='key'?'3.2':p.port);
    const box=`<rect class="outline" x="${-w}" y="${20-h}" width="${2*w}" height="${2*h-40}"/>
      <text class="ref" y="${10-h}">${p.id} · ${title}</text>`;
    if(p.type==='oled') return box+`<rect x="-132" y="-68" width="264" height="136" fill="#10191c"/>
      <path class="oled-pixels" id="screen-${p.id}" transform="translate(-128,-64) scale(2)" fill="#b3f6ff"/>`;
    if(p.type==='pcf') return box+each(8,i=>`<g data-input="${7-i}" transform="translate(${i*30-105} -6)">
      <rect x="-12" y="-20" width="24" height="40" class="keycap"/>
      <rect id="io-${p.id}-${7-i}" x="-8" width="16" height="14"/>
      <text y="37">P${7-i}</text></g>`);
    if(p.type==='eeprom') return box+`<text id="mem-${p.id}" y="5"></text>`;
    if(p.type==='key') return box+`<circle id="key-${p.id}" cx="32" r="6"/>
      <path class="lead" d="M-50 0H-28L4 ${p.down?0:-14}M4 0H16v6m-9 0h18m-15 4h12m-9 4h6"/>`;
    const side=p.x<p.owner.x?1:-1;
    if(p.type==='digit') return box+`<g id="digit-${p.id}" transform="translate(${-side*10} 0)" stroke-width="6">
        ${['M-14 -36h28','M19 -30v24','M19 6v24','M-14 36h28','M-19 6v24','M-19 -30v24','M-14 0h28','M28 36h4'].map(d=>`<path d="${d}"/>`).join('')}
      </g>`+each(8,i=>`<text x="${side*43}" y="${20*i-65}">${'abcdefg'[i]||'dp'}</text>`);
    return box+`<g id="led-${p.id}">${each(8,i=>`<g transform="translate(0 ${70-i*20})">
      <circle cx="${-side*16}" r="6.5" stroke="currentColor"/><text x="${side*17}" y="5">D${7-i}</text></g>`)}</g>`;
  }
  let nets=[], lock, hover, current, pan, zoom=1, cx=0, cy=0, autoFit=true;
  function viewport(){
    const svg=$('pcb'), w=svg.clientWidth/zoom, h=svg.clientHeight/zoom;
    if(!w||!h) return;
    const x=cx-w/2,y=cy-h/2;
    svg.setAttribute('viewBox',[x,y,w,h].join(' '));
    for(const [k,v] of Object.entries({x,y,width:w,height:h})) $('paper').setAttribute(k,v);
    $('zoomLevel').textContent=Math.round(zoom*100)+'%';
  }
  function fit(){
    const svg=$('pcb');
    if(!svg.clientWidth) return;
    const box=$('devices').getBBox(), lines=$('nets').getBBox();
    const left=Math.min(box.x,nets.length?lines.x:Infinity), top=Math.min(box.y,nets.length?lines.y:Infinity);
    const right=Math.max(box.x+box.width,nets.length?lines.x+lines.width:-Infinity);
    const bottom=Math.max(box.y+box.height,nets.length?lines.y+lines.height:-Infinity);
    cx=(left+right)/2; cy=(top+bottom)/2;
    zoom=Math.min(1.6,svg.clientWidth/(right-left+64),svg.clientHeight/(bottom-top+64));
    autoFit=true;
    viewport();
  }
  function scale(f,anchor={x:cx,y:cy}){
    const next=Math.max(Math.min(zoom,.18),Math.min(4,zoom*f));
    cx=anchor.x+(cx-anchor.x)*zoom/next;
    cy=anchor.y+(cy-anchor.y)*zoom/next;
    zoom=next; autoFit=false; viewport();
  }
  function routes(){
    nets=sheet.connections(parts,model.links);
    $('nets').innerHTML=nets.map(sheet.trace).join('');
    nets.forEach((n,i)=>n.el=$('nets').children[i]);
    showSignals();
  }
  function inspect(el){
    const line=el.closest('[data-net]'), pin=el.closest('[data-terminal]');
    if(line) return nets[+line.dataset.net];
    if(!pin) return null;
    const c=byId(pin.closest('[data-part]').dataset.part), name=pin.dataset.terminal;
    return nets.find(n=>n.c===c && n.name===name || n.p===c && name==='P3.0') ||
      {c,name,title:c.id+'.'+name+' #'+sheet.number(c,name)};
  }
  function showSignals(){
    const pick=lock||hover;
    for(const c of model.chips) if(c.trainer) c.pins.external(c.cpu,0xb0,c.cpu.cycles);
    for(const n of nets){
      const level=n.c.pins.pins[n.name]?.level;
      if(n.level!==level){ n.el.dataset.level=level; n.level=level; }
      n.el.classList.toggle('active',!!pick && n.c===pick.c && n.name===pick.name);
    }
    let msg='悬停引脚或导线查看信号 · 点击锁定';
    if(pick){
      const {c,name,title}=pick,pin=c.pins.pins[name];
      msg=(lock?'◆ ':'')+title;
      if(pin){
        const m=c.pins.measure(pin,c.cpu.cycles,model.hz/1e6);
        msg+=' · '+(pin.level==='Z'?'高阻':pin.level?'H · '+$('pinV').value+' V':'L · 0 V');
        if(pick.p?.type==='chip') msg+=' · '+c.baud+' baud';
        else if(m) msg+=' · '+Math.round(m.hz)+' Hz';
      }
    }
    if($('probe').textContent!==msg) $('probe').textContent=msg;
  }
  function bindSheet(){
    const svg=$('pcb');
    $('fitSheet').onclick=fit;
    $('zoomIn').onclick=()=>scale(1.25);
    $('zoomOut').onclick=()=>scale(.8);
    new ResizeObserver(()=>autoFit?fit():viewport()).observe(svg);
    svg.addEventListener('wheel',e=>{
      e.preventDefault();
      scale(e.deltaY>0?.88:1/.88,point(e));
    },{passive:false});
    svg.onpointerleave=()=>{hover=null;showSignals();};
  }
  function place(p) {
    $('part-'+p.id).setAttribute('transform',`translate(${p.x} ${p.y})`);
  }
  function build() {
    releaseKeys();
    syncPanels();
    syncBuses();
    $('boardClock').textContent='STC-Y5　/　'+model.hz/1e6+' MHz　/　1T';
    for(const c of model.chips) c.pkg??='LQFP44';
    lock=hover=null;
    setTrace(isBus(selected) || (parts.some(isBus) && !model.links.length) ? 'i2c' : 'uart');

    $('devices').innerHTML = parts.map(p=>`<g id="part-${p.id}" data-part="${p.id}" tabindex="0" role="button" aria-label="${p.id} ${names[p.type]}">${art(p)}</g>`).join('');
    parts.forEach(place);
    routes();
    if(current!==model){current=model;autoFit=true;}
    if(autoFit) fit();
    $('chipList').innerHTML = model.chips.map(c=>`<button data-debug="${c.id}"><b>${c.id}</b> ${deviceName(c)} <span id="reg-${c.id}"></span></button>`).join('');
    $('chipCount').textContent = model.chips.length;
    $('linkList').innerHTML = model.links.map((l,i)=>`<div class="pcb-row"><span>${l.from.id}.TX → ${l.to.id}.RX</span><small id="count-${i}"></small><button data-unlink="${i}" title="断开">×</button></div>`).join('');
    for (const id of ['wireTX','wireRX']) $(id).replaceChildren(...model.chips.map(c=>new Option(c.id,c.id)));
    $('wireRX').selectedIndex = Math.min(1,model.chips.length-1);
    $('partSelect').replaceChildren(...parts.map(p=>new Option(p.id+' · '+(p.type==='chip'?deviceName(p):names[p.type]),p.id)));
    select(selected);
    traceLast = null;
    refresh();
  }
  function select(p) {
    selected = p;
    $('partSelect').value = p.id;
    for (const q of parts) $('part-'+q.id).classList.toggle('chosen', q===p);
    const cfg = $('partConfig');
    cfg.replaceChildren();
    function field(label,values,value,change) {
      const row=document.createElement('label'), el=document.createElement('select');
      row.className='pcb-row';
      el.append(...values.map(v=>new Option(v,v)));
      el.value = value;
      el.onchange = () => { stop(); change(el.value); build(); };
      row.append(label,el);
      cfg.append(row);
    }
    if (p.type==='chip') {
      field('芯片封装',Object.keys(sheet.numbers),p.pkg,v=>{
        const invalid=nets.filter(n=>n.c===p&&!sheet.number({pkg:v},n.name));
        if(invalid.length) return hint(v+' 未引出 '+invalid.map(n=>n.name).join('、')+'，请先改接');
        p.pkg=v;
        hint(p.id+' · '+v+' · 引脚编号已更新');
      });
      field('UART 波特率',baudRates,p.baud,v=>p.baud=Number(v));
    }
    else {
      field('所属芯片',model.chips.map(c=>c.id),p.owner.id,v=>{
        if(panel.supported(p) && parts.some(q=>q.type===p.type && q.owner===byId(v))) return hint('目标芯片已连接同类器件');
        if(p.type==='pad') panel.release(p.owner);
        if (isBus(p) && byId(v).bus?.devices.has(p.addr)) return hint('目标芯片的该地址已被占用');
        if(!isBus(p)&&sheet.signals(p).some(([name])=>!sheet.number(byId(v),name)))
          return hint('目标芯片封装缺少所需引脚，请先改接');
        p.owner=byId(v);
        updateKeys();
      });
      if (isBus(p)) busFields(p,field,cfg);
      else if (p.type==='lcd'){
        const gpio=Object.keys(sheet.terminals(p.owner)).filter(name=>name.startsWith('P')).sort();
        for(const [name,label] of sheet.signals(p)) field(label,gpio,name,v=>rewire(p,label,v));
      }
      else if (p.type==='pad') cfg.append('行 P3.5 / P3.6 · 列 P3.4 / P3.3 / P3.2 · 空格 P3.3');
      else if (p.type!=='key') field('端口',(p.owner.pkg==='PDIP40'?[0,1,2,3]:[0,1,2,3,4]).map(i=>'P'+i),'P'+p.port,v=>p.port=Number(v[1]));
      else cfg.append('P3.2 · 点击锁定低电平，再点释放');
    }
    $('removePart').disabled = p.type==='chip' && model.chips.length===1;
    $('enterChip').textContent = '调试 '+node(p).id+' ↗';
  }
  function refresh() {
    showSignals();
    $('boardTime').textContent = (model.time*1000/model.hz).toFixed(4) + ' ms';
    for (const p of parts) {
      if (p.type === 'chip') {
        $('pc-'+p.id).textContent = 'PC '+hex(p.cpu.pc,4)+'H';
        $('reg-'+p.id).textContent = p.source !== p.loaded ? '未载入修改' :
          !p.asm || p.asm.blanked || !p.asm.codeBytes ? '空片' : p.cpu.peripheral?.sounding > p.cpu.cycles ? '蜂鸣' : p.tx ? 'TX '+hex(p.tx.value) : 'A '+hex(p.cpu.getA());
      } else if (panel.supported(p)) {
        panel.paint(p);
      } else if (isBus(p)) {
        paint(p);
        if (p===selected) busInfo(p);
      } else if (p.type === 'key') {
        $('key-'+p.id).setAttribute('fill', p.down ? '#ffc062' : '#36404b');
      } else {
        const bank = $(p.type+'-'+p.id);
        for (let i=0;i<8;i++) {
          const pin = p.owner.pins.pins['P'+p.port+'.'+i];
          const lit = pin.level === 1;
          if (p.type==='led') bank.children[7-i].lastElementChild.previousElementSibling.setAttribute('fill',
            lit ? '#6dfdbb' : pin.level === 'Z' ? '#817459' : '#23443e');
          else bank.children[i].setAttribute('stroke', lit ? '#ff755b' : '#462727');
        }
      }
    }
    model.links.forEach((l,i)=>$('count-'+i).textContent=l.count+' B');
    if ($('traceMode').value==='i2c') return showI2C();
    const last = model.events[model.events.length-1];
    if (last !== traceLast) {
      traceLast = last;
      $('trace').innerHTML = model.events.slice(-30).reverse().map(e=>
        `<tr><td>${(e.time*1000/model.hz).toFixed(4)}</td><td>${e.from}</td><td>${e.to}</td><td>${hex(e.value)}H</td><td>${e.value}</td><td class="${e.status==='已接收'?'ok':'bad'}">${e.status}</td></tr>`
      ).join('') || '<tr><td colspan="6">等待串口数据…</td></tr>';
    }
  }
  function runState() {
    $('boardRun').textContent = running ? 'Ⅱ　暂停' : '▶　运行';
    $('boardState').textContent = running ? '运行中' : '已暂停';
    $('boardState').classList.toggle('live',running);
  }
  function stop() {
    running=false;
    cancelAnimationFrame(raf);
    runState();
  }
  function frame() {
    if (!running) return;
    if($('boardSpeed').value==='auto'){
      const until=performance.now()+20;
      for(const c of model.chips) c.cpu.fast=true;
      try {
        do { model.advance(4096); } while(performance.now()<until);
      } finally { for(const c of model.chips) c.cpu.fast=false; }
    } else model.advance(Math.round(Number($('boardSpeed').value)*model.hz/12000000));
    refresh();
    raf=requestAnimationFrame(frame);
  }
  function updateKeys() {
    for (const c of model.chips) model.key(c,parts.some(p=>p.type==='key' && p.owner===c && p.down));
  }
  let resumeBoard=false, debugChip=null;
  function enter(c) {
    resumeBoard=running && !!c;
    debugChip=c;
    stop();
    releaseKeys();
    scroll=window.scrollY;
    $('board').hidden=true;
    $('debugger').hidden=false;
    $('debugLabel').textContent = c ? c.id+' · 板级联调' : '独立模式';
    STC.ui.bindNode(c, c ? model : null);
    window.scrollTo(0,0);
  }
  function back() {
    resumeBoard=resumeBoard || (debugChip && STC.ui.state.running);
    STC.ui.leaveNode();
    $('debugger').hidden=true;
    $('board').hidden=false;
    updateKeys();
    build();
    window.scrollTo(0,scroll);
    if(resumeBoard && debugChip?.asm?.codeBytes) start();
    resumeBoard=false;
    debugChip=null;
  }
  function activate(p) {
    select(p);
    if (p.type==='chip') enter(p);
    if (p.type==='key') {
      p.down=!p.down;
      $('part-'+p.id).innerHTML=art(p);
      updateKeys();
      hint(p.id+(p.down?' 已按下 · ':' 已释放 · ')+p.owner.id+'.P3.2');
      refresh();
    }
  }
  function link(from,to) {
    stop();
    pending=null;
    try { model.connect(from,to); build(); hint(from.id+'.TX → '+to.id+'.RX 已连接'); }
    catch (e) { hint(e.message); }
  }
  function point(e) {
    return new DOMPoint(e.clientX,e.clientY).matrixTransform($('pcb').getScreenCTM().inverse());
  }
  const held=new Map();
  function releaseKeys(){
    held.clear();
    for(const c of model.chips) panel.release(c);
  }
  function press(id,p,code){
    if(held.has(id)) return;
    held.set(id,{p,code});
    p.owner.cpu.peripheral.press(code,true);
    if(!running){panel.paint(p);showSignals();}
  }
  function release(id){
    const key=held.get(id);
    if(!key) return;
    held.delete(id);
    if(!Array.from(held.values()).some(k=>k.p===key.p && k.code===key.code))
      key.p.owner.cpu.peripheral?.press(key.code,false);
  }
  function bind() {
    bindSheet();
    window.addEventListener('blur',releaseKeys);
    document.addEventListener('keyup',e=>release(e.code));
    document.addEventListener('keydown',e=>{
      if($('board').hidden || e.altKey || e.metaKey || e.ctrlKey ||
        !Object.hasOwn(STC.trainer.keys,e.code) || e.target.matches('input,select,textarea')) return;
      const pad=parts.find(p=>p.type==='pad' && p.owner===node(selected));
      if(!pad) return;
      e.preventDefault();
      if(!e.repeat) press(e.code,pad,e.code);
    });
    $('trainerDemo').onclick=()=>{
      if(confirm('新建 LCD 按键板？当前电路将被替换，请先保存修改。'))
        prepareBoard({source:'; 在此编写程序，或从左侧导入工程',clock:12000000},true);
    };
    $('boardArchive').onchange=$('boardDirectory').onchange=importBoard;
    $('boardFolder').onclick=()=>$('boardDirectory').click();
    $('pcb').addEventListener('lostpointercapture',e=>release(e.pointerId));
    $('boardRun').onclick=()=>{ if(running) stop(); else start(); };
    $('boardStep').onclick=()=>{stop();model.tick();refresh();};
    $('boardReset').onclick=()=>{
      releaseKeys();stop();model.reset();updateKeys();refresh();pending=null;hint(label);
    };
    $('oledDemo').onclick=()=>{
      if (confirm('用 OLED 与 PCF8574 示例替换当前工程？未保存的修改会丢失。')) screenDemo();
    };
    $('boardDemo').onclick=()=>{
      if (confirm('用双机示例替换当前工程？未保存的修改会丢失。')) {stop();demo();hint(label);}
    };
    $('traceMode').onchange=e=>{setTrace(e.target.value);refresh();};
    $('clearTrace').onclick=()=>{
      if ($('traceMode').value==='i2c') {
        for(const c of model.chips) if(c.bus) c.bus.history=[];
      } else model.events=[];
      refresh();
    };
    $('partSelect').onchange=e=>select(byId(e.target.value));
    $('chipList').onclick=e=>{
      const btn=e.target.closest('[data-debug]');
      if(btn) { select(byId(btn.dataset.debug)); enter(selected); }
    };
    $('linkList').onclick=e=>{
      if (e.target.dataset.unlink === undefined) return;
      stop(); model.disconnect(model.links[Number(e.target.dataset.unlink)]); build(); hint('已断开连线');
    };
    $('connectWire').onclick=()=>link(byId($('wireTX').value),byId($('wireRX').value));
    $('enterChip').onclick=()=>enter(node(selected));
    $('solo').onclick=()=>enter(null);
    $('backBoard').onclick=back;
    $('pcb').onpointerdown=e=>{
      const button=e.target.closest('[data-key]');
      if(button && e.button===0){
        e.preventDefault();
        const p=byId(button.closest('[data-part]').dataset.part);
        if(p!==selected) select(p);
        $('pcb').setPointerCapture(e.pointerId);
        press(e.pointerId,p,button.dataset.key);
        return;
      }
      if (!e.isPrimary) return;
      const group=e.target.closest('[data-part]');
      if(e.button===1 || (!group && !e.target.closest('[data-net]') && e.button===0)){
        e.preventDefault();
        lock=hover=pending=null;
        showSignals();hint(label);
        pan={x:e.clientX,y:e.clientY,cx,cy};
        $('pcb').setPointerCapture(e.pointerId);
        return;
      }
      if(e.button!==0) return;
      const pin=e.target.closest('[data-terminal]');
      if(pin && lock?.p && (lock.p.type==='lcd'||isBus(lock.p)) && group.dataset.part===lock.c.id){
        stop();rewire(lock.p,lock.label,pin.dataset.terminal);
        build();return;
      }
      const signal=inspect(e.target);
      if(signal && !e.target.closest('[data-pad]')){
        const wire=e.target.closest('[data-net]');
        lock=wire?signal:{...signal,p:null};
        select(wire&&signal.p.type!=='chip'?signal.p:signal.c);
        if(lock.p&&(lock.p.type==='lcd'||isBus(lock.p))) hint('点击同一芯片的 GPIO 改接 '+lock.label+' · 点击空白处取消');
        showSignals();return;
      }
      if(!group) return;
      const p=byId(group.dataset.part);
      const input=e.target.closest('[data-input]');
      if (input) {
        p.device.inputs^=1<<Number(input.dataset.input);
        select(p);
        refresh();
        hint('IO 输入已更新 · 运行时程序会读取 PCF8574');
        return;
      }
      const pad=e.target.closest('[data-pad]');
      if (pad) {
        if(pad.dataset.pad==='TX') {pending=p;hint(p.id+'.TX 已选择，请点击另一颗芯片的 RX');}
        else if(pending) link(pending,p);
        else hint('请先点击发送芯片的 TX');
        return;
      }
      pending=null;
      hint(label);
      select(p);
      drag={p,at:point(e),x:p.x,y:p.y,moved:false};
      $('pcb').setPointerCapture(e.pointerId);
    };
    $('pcb').onpointermove=e=>{
      if(pan){
        cx=pan.cx-(e.clientX-pan.x)/zoom;
        cy=pan.cy-(e.clientY-pan.y)/zoom;
        autoFit=false;viewport();return;
      }
      if(!drag){hover=inspect(e.target);showSignals();return;}
      const at=point(e), dx=at.x-drag.at.x, dy=at.y-drag.at.y, p=drag.p;
      if(!drag.moved && Math.hypot(dx,dy)<5) return;
      drag.moved=true;
      autoFit=false;
      const snap=v=>Math.max(-100000,Math.min(100000,Math.round(v/10)*10));
      p.x=snap(drag.x+dx);p.y=snap(drag.y+dy);
      place(p);routes();
    };
    $('pcb').onpointerup=e=>{
      if (!e.isPrimary) return;
      pan=null;
      const d=drag;
      drag=null;
      if(d && !d.moved) activate(d.p);
      else if(d) build();
      else refresh();
    };
    $('pcb').onpointercancel=()=>{pan=drag=null;};
    $('pcb').onkeydown=e=>{
      if(e.key==='Enter' || e.key===' ') {
        const button=e.target.closest('[data-key]');
        if(button){
          e.preventDefault();e.stopPropagation();
          if(!e.repeat) press(e.code,byId(button.closest('[data-part]').dataset.part),button.dataset.key);
          return;
        }
        if(parts.some(p=>p.type==='pad' && p.owner===node(selected))) return;
        const group=e.target.closest('[data-part]');
        if(group){e.preventDefault();activate(byId(group.dataset.part));}
      }
    };
    for(const b of document.querySelectorAll('[data-add]')) b.onclick=()=>add(b.dataset.add);
    $('removePart').onclick=()=>{
      const p=selected;
      if(p.type==='chip' && (model.chips.length===1 || !confirm('移除 '+p.id+'、其程序和连线？外设将转接到剩余芯片。'))) return;
      if (p.type==='chip' && parts.some(q=>q.owner===p && (isBus(q)||panel.supported(q)))) {
        hint('请先移除或转接该芯片的总线模块或按键板器件'); return;
      }
      if(p.type==='chip'){
        const target=model.chips.find(c=>c!==p);
        if(parts.some(q=>q.owner===p && sheet.signals(q).some(([name])=>!sheet.number(target,name))))
          return hint('剩余芯片封装缺少所需引脚，请先转接外设');
      }
      stop();releaseKeys();pending=null;
      parts=parts.filter(x=>x!==p);
      if (p.type==='chip') model.remove(p);
      selected=model.chips[0];
      for(const q of parts) if(q.owner===p) q.owner=selected;

      updateKeys();build();hint(label);
    };
    $('projectSave').onclick=save;
    $('quickKeil').onclick=()=>$('boardArchive').click();
    $('projectOpen').onclick=()=>$('projectFile').click();
    $('projectFile').onchange=async e=>{
      const file=e.target.files[0];
      e.target.value='';
      if(!file) return;
      try {
        const project=JSON.parse(await file.text());
        if(confirm('打开工程会替换当前电路和程序，是否继续？')) load(project);
      } catch(err) {hint('无法打开工程：'+err.message);}
    };
  }
  function add(type) {
    stop();
    let i=1;
    while(byId(prefix[type]+i)) i++;
    const id=prefix[type]+i;
    const p=type==='chip'?model.add(id):{type,owner:node(selected),port:type==='digit'?2:1};
    if(panel.supported(p) && parts.some(q=>q.type===type && q.owner===p.owner)) return hint('该芯片已连接同类器件');
    if (isBus(p)) {
      const addr=addresses[type].find(a=>!p.owner.bus?.devices.has(a));
      if (addr===undefined) return hint('该芯片上同类模块的地址已用完');
      attach(p,addr);
    }
    const [w,h]=size[type];
    const base=node(selected), side=(base.mirror?-1:1)*(isBus(p)||type==='led'?-1:1);
    let x,y;
    outer: for(let r=0;;r++) for(const dy of [r,-r]) for(const dir of [side,-side]){
      x=base.x+dir*Math.ceil((240+w)/10)*10;
      y=base.y+dy*20;
      if(parts.every(q=>Math.abs(q.x-x)>w+size[q.type][0]+48 ||
          Math.abs(q.y-y)>h+size[q.type][1]+24)) break outer;
    }
    Object.assign(p,{id,type,x,y});

    parts.push(p);
    selected=p;
    build();
    fit();
    hint(type==='chip'?id+' 已载入回传程序，点击芯片可修改':id+' 已连接至 '+p.owner.id+'，可在属性中改接');
  }
  function save() {
    const project={version:1,layout:'schematic',hz:model.hz,speed:$('boardSpeed').value,parts:parts.map(p=>({pkg:p.pkg,mirror:p.mirror,lines:p.lines,id:p.id,type:p.type,x:p.x,y:p.y,
      source:p.source,deviceName:p.type==='chip'?deviceName(p):undefined,activeFile:p.activeFile,fileName:p.fileName,loaded:p.asm && !p.asm.blanked?p.loaded:null,baud:p.baud,owner:p.owner?.id,port:p.port,down:p.down,addr:p.addr,
      scl:p.bus?.scl,sda:p.bus?.sda,inputs:p.device?.inputs,memory:p.device?.memory && Array.from(p.device.memory)})),
      links:model.links.map(l=>[l.from.id,l.to.id])};
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(project,null,2)],{type:'application/json'}));
    a.download='stc-board.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    hint('已导出工程 · 包含电路和源码，重新打开时从复位开始');
  }
  function load(data) {
    const hz=data.hz??12000000;
    if(!Number.isFinite(hz)||hz<1000||hz>100000000) throw Error('工程时钟错误');
    const next=new STC.Circuit(hz), ids=new Map();
    if(data.version!==1 || !Array.isArray(data.parts) || !Array.isArray(data.links)) throw new Error('工程格式错误');
    for(const part of data.parts) {
      const {id,type,x,y,baud,loaded,source}=part;
      if (typeof type!=='string' || !Object.hasOwn(names,type) || typeof id!=='string' || !new RegExp('^'+prefix[type]+'[1-9][0-9]*$').test(id) ||
          ids.has(id) || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x)>100000 || Math.abs(y)>100000) throw new Error('器件参数错误');
      let p={};
      if(type==='chip') {
        if(typeof source!=='string') STC.linker.validate(source);
        if(loaded!==null && typeof loaded!=='string') STC.linker.validate(loaded);
        if(!baudRates.includes(baud)) throw new Error('芯片参数错误');
        p=next.add(id,loaded || '');
        p.pkg=part.pkg??'LQFP44';
        if(typeof p.pkg!=='string'||!Object.hasOwn(sheet.numbers,p.pkg)) throw Error('未知芯片封装');
        p.mirror=part.mirror===true;
        Object.assign(p,{baud,device:part.deviceName,source:STC.linker.same(source,loaded)?loaded:source,loaded,activeFile:part.activeFile,fileName:typeof part.fileName==='string'?part.fileName:undefined});
        if(part.scl!==undefined) p.bus=new Bus(p,part.scl,part.sda);
      }
      // Older projects used much shorter chip drawings. Expand spacing around them.
      const old=data.layout!=='schematic';
      ids.set(id,Object.assign(p,{id,type,x:old?Math.round(x*1.5):x,y:old?Math.round(y*2.2):y}));
    }
    if(!next.chips.length) throw new Error('工程至少需要一个芯片');
    for(const part of data.parts) if(part.type!=='chip') {
      const owner=ids.get(part.owner);
      if(!next.chips.includes(owner)) throw new Error('外设芯片无效');
      if(isBus(part)) {
        const {addr,memory,inputs}=part, p=ids.get(part.id);
        if (!addresses[p.type].includes(addr) || !owner.bus || owner.bus.devices.has(addr)) throw new Error('总线或器件地址无效');
        attach(p,addr);
        owner.bus.devices.set(addr,p.device);
        const byte=v=>Number.isInteger(v) && v>=0 && v<=255;
        if (p.type==='eeprom') {
          if (!Array.isArray(memory) || memory.length!==256 || !memory.every(byte)) throw new Error('EEPROM 数据错误');
          p.device.memory.set(memory);
        }
        if(p.type==='pcf') {
          if (!byte(inputs)) throw new Error('PCF8574 输入无效');
          p.device.inputs=inputs;
        }
      } else if(panel.supported(part)){
        if(part.type==='lcd' && part.lines!==undefined){
          const lines=part.lines;
          if(!lines || Object.keys(lines).length!==3 || new Set(Object.values(lines)).size!==3 ||
            Object.keys(STC.trainer.defaultLCD).some(k=>typeof lines[k]!=='string'||!lines[k].startsWith('P')||!sheet.number(owner,lines[k])))
            throw Error('LCD 引脚无效');
          ids.get(part.id).lines=lines;
        }
        if([...ids.values()].some(other=>other.type===part.type && other.owner===owner)) throw Error('同一芯片的器件重复');
      } else if(part.type!=='key' && ![0,1,2,3,4].includes(part.port)) throw new Error('外设端口无效');
      Object.assign(ids.get(part.id),{owner,port:part.port,down:!!part.down});
    }
    for(const p of ids.values()) if(p.owner){
      const missing=sheet.signals(p).find(([name])=>!sheet.number(p.owner,name));
      if(missing) throw Error(p.owner.pkg+' 未引出 '+missing[0]+'，无法连接 '+p.id);
    }
    for(const [a,b] of data.links) next.connect(ids.get(a),ids.get(b));
    $('boardSpeed').value=['120','600','2400','12000','auto'].includes(data.speed)?data.speed:'600';
    stop();model=next;parts=[...ids.values()];selected=model.chips[0];pending=null;

    updateKeys();build();hint('已打开工程 · 从复位开始');
  }
  function init() {
    if (location.hash==='#oled') screenDemo();
    else demo();
    bind();
    if (!['#sim','#iram','#xram','#sfr','#flash','#pins','#hardware'].includes(location.hash)) {
      $('debugger').hidden=true;
      $('board').hidden=false;
    }
  }
  document.addEventListener('DOMContentLoaded',init);
})(window.STC);
