(function (STC) {
  'use strict';
  const $ = id => document.getElementById(id);
  const panel=STC.trainerView;
  const names = {lcd:'LCD12864 · ST7920',pad:'矩阵按键',chip:'STC15F2K60S2', led:'LED 灯组', digit:'数码管', key:'开关',oled:'0.96″ OLED',eeprom:'AT24C02',pcf:'PCF8574'};
  const prefix = {lcd:'LCD',pad:'KP',chip:'U', led:'D', digit:'DS', key:'K',oled:'OLED',eeprom:'EE',pcf:'IO'};
  const baudRates = [2400,4800,9600,19200,38400,57600,115200];
  const hex = (n, len = 2) => n.toString(16).toUpperCase().padStart(len, '0');
  const label = '点击芯片进入调试 · 拖动器件布局 · 依次点 TX 和 RX 连线';
  const hint = text => $('boardHint').textContent = text;
  const byId = id => parts.find(p => p.id === id);
  const each = (n, fn) => Array.from({length:n}, (_, i) => fn(i)).join('');
  const node = p => p.type === 'chip' ? p : p.owner;
  let model, parts, selected, pending, running = false, raf, height, drag;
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
  const size={lcd:[230,134],pad:[318,97],chip:[160,110],led:[135,50],digit:[55,80],key:[55,80],
    oled:[160,124],pcf:[136,65],eeprom:[105,63]};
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
    Object.assign(a,{type:'chip',x:219,y:247});
    const oled={type:'oled',id:'OLED1',x:688,y:195,owner:a};
    const pcf={type:'pcf',id:'IO1',x:688,y:417,owner:a};
    attach(oled,0x3c);
    attach(pcf,0x20);
    pcf.device.inputs=0xb6;
    parts=[a,oled,pcf,{type:'led',id:'D1',x:219,y:439,owner:a,port:2}];
    syncBuses();
    model.advance(220000);
    selected=oled;
    height=548;
    pending=null;
    $('boardSpeed').value='2400';
    build();
    hint('点击运行，切换 IO1 的输入位，观察 OLED 底部与 D1 同步更新');
  }
  function moduleArt(p) {
    const who=p.id+' · '+p.owner.id+' · 0x'+hex(p.addr);
    if(p.type==='oled') return `
      <rect x="-153" y="-106" width="306" height="212" rx="9" class="outline"/>
      <rect x="-150" y="-103" width="300" height="206" rx="8" fill="#1c4e87" stroke="#6194d3"/>
      ${each(4,i=>`<circle cx="${i%2?137:-137}" cy="${i<2?-90:90}" r="6" fill="#0b2d37" stroke="#c1c6b7" stroke-width="3"/>`)}
      ${each(4,i=>`<circle cx="${i*40-60}" cy="-94" r="5" stroke="#f0cc8b" stroke-width="3" fill="#0a2438"/><text x="${i*40-60}" y="-78" font-size="11" fill="white">${['GND','VCC','SCL','SDA'][i]}</text>`)}
      <rect x="-139" y="-73" width="278" height="147" rx="3" fill="#080f1a" stroke="#527297"/>
      <path class="oled-pixels" id="screen-${p.id}" transform="translate(-128,-64) scale(2)" fill="#8deaff"/>
      <text y="94" fill="white">0.96″　SSD1306　128×64</text>
      <text y="123" class="silk-tag">${who}</text>`;
    if(p.type==='pcf') return `
      <rect x="-130" y="-49" width="260" height="98" rx="6" class="outline"/>
      <text y="-28" class="silk-tag">PCF8574 · ${who}</text>
      ${each(8,i=>`<g data-input="${7-i}" transform="translate(${i*30-105} 4)">
        <rect x="-12" y="-20" width="24" height="40" rx="3" fill="#13272b" stroke="#81b1a7"/>
        <rect id="io-${p.id}-${7-i}" x="-8" width="16" height="14" rx="2"/>
        <text y="36" font-size="11">P${7-i}</text></g>`)}`;
    return `<rect x="-99" y="-48" width="198" height="96" rx="6" class="outline"/>
      <text y="-25" class="silk-tag">AT24C02 · ${who}</text>
      <rect x="-68" y="-14" width="136" height="44" fill="url(#package)" stroke="#0b1519" rx="4"/>
      ${each(8,i=>`<rect x="${i<4?-81:68}" y="${(i%4)*10-10}" width="13" height="5" fill="url(#lead)"/>`)}
      <text id="mem-${p.id}" y="13" fill="#afe0fe"></text>`;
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
  function busFields(p,field,cfg) {
    const bus=p.owner.bus;
    field('七位地址',addresses[p.type].map(v=>'0x'+hex(v)),'0x'+hex(p.addr),v=>{
      if (bus.devices.has(Number(v))) return hint('该地址已被占用');
      p.addr=Number(v);
    });
    for (const key of ['scl','sda']) {
      field(key.toUpperCase()+' · '+p.owner.id,pins,bus[key],v=>{
        const scl=key==='scl'?v:bus.scl, sda=key==='sda'?v:bus.sda;
        if(scl===sda) return hint('SCL 与 SDA 不能使用相同引脚');
        bus.configure(scl,sda);
        hint('已更新 '+p.owner.id+' 的整条 I²C 总线，请同步修改程序');
      });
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
    Object.assign(c,{type:'chip',x:withPanel?216:480,y:withPanel?196:270,
      fileName:incoming.name,activeFile:incoming.active,device:incoming.device});
    stop();
    model=next;
    parts=[c];
    if(withPanel) parts.push({type:'lcd',id:'LCD1',owner:c,x:646,y:188},
      {type:'pad',id:'KP1',owner:c,x:480,y:427});
    selected=c; height=548; pending=null;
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
      const lcd=parts.some(p=>p.owner===c && p.type==='lcd');
      const pad=parts.some(p=>p.owner===c && p.type==='pad');
      const enabled=lcd || pad;
      if(enabled!==!!c.trainer) {
        c.trainer=enabled;
        STC.trainer.attach(c.cpu,enabled,model.hz);
      }
      c.hasLCD=lcd;
      if(enabled) c.cpu.peripheral.hasLCD=lcd;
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
    Object.assign(a, {type:'chip', x:240, y:264});
    Object.assign(b, {type:'chip', x:720, y:264});
    parts = [a,b,
      {type:'led',id:'D1',x:240,y:83,owner:a,port:0},
      {type:'led',id:'D2',x:720,y:83,owner:b,port:1},
      {type:'key',id:'K1',x:240,y:450,owner:a},
      {type:'digit',id:'DS1',x:720,y:450,owner:b,port:2}];
    model.connect(a,b);
    model.connect(b,a);
    model.advance(13000);
    selected = a;
    height = 548;
    pending = null;
    build();
  }

  function chipArt(c) {
    const dir = c.x <= 480 ? 1 : -1;
    const pad = (role,y) => `<g class="pad" data-pad="${role}" transform="translate(${dir*119} ${y})">
      <circle r="16" fill="transparent"/><circle r="8" fill="#0c302d" stroke="#ffcc75" stroke-width="4"/>
      <text x="${dir*26}" y="-9" class="pad-name">${role}</text></g>`;
    return `<rect x="-98" y="-98" width="196" height="196" rx="5" class="outline"/>
      ${each(4,side=>`<g transform="rotate(${side*90})">${each(11,i=>`<rect x="${i*13-68}" y="-93" width="6" height="23" rx="1" fill="url(#lead)"/>`)}</g>`)}
      <g class="chip-body">
        <rect x="-76" y="-73" width="152" height="152" rx="8" fill="#061914" opacity=".8"/>
        <rect x="-76" y="-76" width="152" height="152" rx="7" fill="url(#package)" stroke="#11191c" stroke-width="2"/>
        <rect x="-71" y="-71" width="142" height="142" rx="5" fill="none" stroke="#445058"/>
        <circle cx="-58" cy="-58" r="5" fill="#13191e" stroke="#61676b"/>
        <text y="-31" class="chip-id">${c.id}</text>
        <text y="-5" class="chip-model">${deviceName(c)}</text>
        <text y="14" class="chip-clock">Y5 · ${model.hz/1e6} MHz</text>
        <rect x="-51" y="30" width="102" height="26" rx="5" fill="#0c1419"/>
        <text y="48" id="pc-${c.id}" fill="#87eace"></text>
      </g>${pad('TX',-30*dir)}${pad('RX',30*dir)}`;
  }
  function art(p) {
    const tag = (y,port) => `<text y="${y}" class="silk-tag">${p.id}　${p.owner.id}.${port}</text>`;
    if (p.type === 'chip') return chipArt(p);
    if (panel.supported(p)) return panel.art(p);
    if (isBus(p)) return moduleArt(p);
    if (p.type === 'key') return `<rect x="-36" y="-36" width="72" height="72" rx="5" class="outline"/>
      <rect x="-29" y="-29" width="58" height="58" rx="5" fill="#a9b3ab" stroke="#0c201c" stroke-width="3"/>
      ${each(4,i=>`<circle cx="${i%2?21:-21}" cy="${i>1?21:-21}" r="3" fill="#263633"/>`)}
      <circle r="19" fill="#151e22"/><circle r="15" id="key-${p.id}" stroke="#536368" stroke-width="2"/>
      ${tag(54,'P3.2')}`;
    if (p.type === 'digit') return `<rect x="-41" y="-53" width="82" height="106" rx="5" class="outline"/>
      <rect x="-36" y="-48" width="72" height="96" rx="4" fill="#17191d" stroke="#62706b"/>
      <g id="digit-${p.id}" transform="skewX(-4)" stroke-width="6" stroke-linecap="round">
        ${['M-14 -36h28','M19 -30v24','M19 6v24','M-14 36h28','M-19 6v24','M-19 -30v24','M-14 0h28','M28 36h0.1'].map(d=>`<path d="${d}"/>`).join('')}
      </g>${tag(70,'P'+p.port)}`;
    return `<rect x="-123" y="-22" width="246" height="44" rx="5" class="outline"/>
      <g id="led-${p.id}">${each(8,i=>`<g transform="translate(${i*29-102} 0)"><rect x="-11" y="-15" width="22" height="30" rx="4" fill="#0d2829" stroke="#639188"/>
      <rect x="-7" y="-11" width="14" height="22" rx="3"/><text y="35" font-size="10">${7-i}</text></g>`)}</g>${tag(-32,'P'+p.port)}`;
  }
  function routes() {
    const lines = [];
    function wire(x,y,u,v,color,offset=0) {
      const mid = (x+u)/2 + offset;
      const d = Math.abs(u-x)<5 ? `M${x} ${y}L${u} ${v}` : `M${x} ${y}H${mid}V${v}H${u}`;
      lines.push(`<path d="${d}" stroke="#09322d" stroke-width="7"/><path d="${d}" stroke="${color}" stroke-width="2.8"/>`);
    }
    for (const p of parts) if (p.owner) {
      if(isBus(p)) {
        for(const i of [-1,1]) {
          wire(p.owner.x,p.owner.y+58+i*6,p.x,p.y+i*6,i===1?'#9be1fc':'#c0aaff',i*6);
        }
        continue;
      }
      if(panel.supported(p)){
        if(p.type==='lcd') {
          for(let i=-1;i<=1;i++) wire(p.owner.x,p.owner.y+i*10,p.x,p.y+i*10,'#8fd9eb',i*8);
        } else {
          const y=(p.y+p.owner.y)/2;
          lines.push(`<path d="M${p.owner.x} ${p.owner.y}V${y}H${p.x-140}V${p.y-72}" stroke="#5ad3b3" stroke-width="3" fill="none"/>`);
        }
        continue;
      }
      const inset = p.type==='led'?22:p.type==='key'?36:53;
      const sign = Math.sign(p.owner.y-p.y);
      const dy = Math.abs(p.owner.y-p.y) > 105+inset ? sign : 0;
      wire(p.x,p.y+dy*inset,p.owner.x,p.owner.y-dy*98,'#5ad3b3');
    }
    for (const [i,l] of model.links.entries()) {
      const a = l.from, b = l.to;
      const da=a.x<=480?1:-1, db=b.x<=480?1:-1;
      const x=a.x+da*119, y=a.y-da*30, u=b.x+db*119, v=b.y+db*30;
      wire(x,y,u,v,'#ffbd61',i%2?31:-31);
      const dx=Math.sign(u-x);
      if (Math.abs(u-x)>100) lines.push(`<path transform="translate(${u-dx*67} ${v}) scale(${dx} 1)" d="M-6 -6L6 0L-6 6Z" fill="#ffcf80"/>`);
    }
    $('nets').innerHTML = lines.join('');
  }
  function silk() {
    const h=height;
    $('pcb').setAttribute('viewBox','0 0 960 '+h);
    $('silk').innerHTML = `<rect x="3" y="3" width="954" height="${h-6}" rx="21" fill="url(#boardFill)" stroke="#539184" stroke-width="2"/>
    <rect x="10" y="10" width="940" height="${h-20}" rx="15" fill="url(#pcbDots)" stroke="#85c9b2" stroke-opacity=".4"/>
    ${each(4,i=>`<circle cx="${i%2?927:33}" cy="${i>1?h-33:33}" r="11" fill="#101d23" stroke="#c9b177" stroke-width="5"/>`)}
    ${each(2,i=>`<g transform="${i?'translate(960 0) scale(-1 1)':''}">
      ${each(7,k=>`<path d="M${120+k*9} 190l-56 -56V${61+k*6} M${120+k*9} 336l-56 56v${61+k*6}" stroke="#338675" fill="none" opacity=".5" stroke-width="2"/>`)}
      ${each(16,k=>`<rect x="31" y="${148+k*15}" width="13" height="13" rx="2" fill="#0f2626"/><rect x="35" y="${152+k*15}" width="5" height="5" fill="#c8ac71"/>`)}
      ${each(5,k=>`<rect x="395" y="${120+k*14}" width="24" height="8" rx="1" fill="#b6c5b7"/><rect x="400" y="${120+k*14}" width="14" height="8" fill="#273031"/>`)}
    </g>`)}
    <text x="480" y="43" class="board-name">STC LAB　 /　 ${parts.some(panel.supported)?'GPIO':parts.some(isBus)?'I²C':'UART'}</text>
    <text x="480" y="${h-24}" class="chip-clock">VIRTUAL PCB　·　REV 01</text>`;
  }
  function place(p) {
    $('part-'+p.id).setAttribute('transform',`translate(${p.x} ${p.y})`);
  }
  function build() {
    releaseKeys();
    syncPanels();
    syncBuses();
    $('boardClock').textContent='STC-Y5　/　'+model.hz/1e6+' MHz　/　1T';
    $('busLegend').hidden=!parts.some(isBus);
    setTrace(isBus(selected) || (parts.some(isBus) && !model.links.length) ? 'i2c' : 'uart');
    silk();
    $('devices').innerHTML = parts.map(p=>`<g id="part-${p.id}" data-part="${p.id}" tabindex="0" role="button" aria-label="${p.id} ${names[p.type]}">${art(p)}</g>`).join('');
    parts.forEach(place);
    routes();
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
    if (p.type==='chip') field('UART 波特率',baudRates,p.baud,v=>p.baud=Number(v));
    else {
      field('所属芯片',model.chips.map(c=>c.id),p.owner.id,v=>{
        if(panel.supported(p) && parts.some(q=>q.type===p.type && q.owner===byId(v))) return hint('目标芯片已连接同类器件');
        if(p.type==='pad') panel.release(p.owner);
        if (isBus(p) && byId(v).bus?.devices.has(p.addr)) return hint('目标芯片的该地址已被占用');
        p.owner=byId(v);
        updateKeys();
      });
      if (isBus(p)) busFields(p,field,cfg);
      else if (p.type==='lcd') cfg.append('ST7920 图形模式 · CS P4.2 / SID P4.1 / SCLK P3.7');
      else if (p.type==='pad') cfg.append('行 P3.5 / P3.6 · 列 P3.4 / P3.3 / P3.2 · 空格 P3.3');
      else if (p.type!=='key') field('端口',[0,1,2,3,4].map(i=>'P'+i),'P'+p.port,v=>p.port=Number(v[1]));
      else cfg.append('P3.2 · 点击锁定低电平，再点释放');
    }
    $('removePart').disabled = p.type==='chip' && model.chips.length===1;
    $('enterChip').textContent = '调试 '+node(p).id+' ↗';
  }
  function refresh() {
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
    if(!running) panel.paint(p);
  }
  function release(id){
    const key=held.get(id);
    if(!key) return;
    held.delete(id);
    if(!Array.from(held.values()).some(k=>k.p===key.p && k.code===key.code))
      key.p.owner.cpu.peripheral?.press(key.code,false);
  }
  function bind() {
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
      if (!group || e.button!==0) { pending=null;hint(label);return; }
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
      if(!drag) return;
      const at=point(e), dx=at.x-drag.at.x, dy=at.y-drag.at.y, p=drag.p;
      if(!drag.moved && Math.hypot(dx,dy)<5) return;
      drag.moved=true;
      const [w,h]=size[p.type];
      const left=p.x<=480;
      p.x=Math.min(960-w,Math.max(w,Math.round(drag.x+dx)));
      p.y=Math.min(height-h,Math.max(h,Math.round(drag.y+dy)));
      if(p.type==='chip' && left!==(p.x<=480)) $('part-'+p.id).innerHTML=art(p);
      place(p);routes();
    };
    $('pcb').onpointerup=e=>{
      if (!e.isPrimary) return;
      const d=drag;
      drag=null;
      if(d && !d.moved) activate(d.p);
      else refresh();
    };
    $('pcb').onpointercancel=()=>{drag=null;};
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
      stop();releaseKeys();pending=null;
      parts=parts.filter(x=>x!==p);
      if (p.type==='chip') model.remove(p);
      selected=model.chips[0];
      for(const q of parts) if(q.owner===p) q.owner=selected;
      height=Math.max(548,...parts.map(q=>q.y+size[q.type][1]+12));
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
    let x,y;
    outer: for(y=h+15;;y+=30) for(x=w+20;x<950-w;x+=30) {
      if (parts.every(q=>Math.abs(q.x-x)>w+size[q.type][0] ||
          Math.abs(q.y-y)>h+size[q.type][1])) break outer;
    }
    Object.assign(p,{id,type,x,y});
    height=Math.max(height,y+h+15);
    parts.push(p);
    selected=p;
    build();
    $('part-'+id).scrollIntoView({block:'nearest'});
    hint(type==='chip'?id+' 已载入回传程序，点击芯片可修改':id+' 已连接至 '+p.owner.id+'，可在属性中改接');
  }
  function save() {
    const project={version:1,hz:model.hz,speed:$('boardSpeed').value,parts:parts.map(p=>({id:p.id,type:p.type,x:p.x,y:p.y,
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
          ids.has(id) || !Number.isFinite(x) || !Number.isFinite(y) || x<0 || x>960 || y<0 || y>100000) throw new Error('器件参数错误');
      let p={};
      if(type==='chip') {
        if(typeof source!=='string') STC.linker.validate(source);
        if(loaded!==null && typeof loaded!=='string') STC.linker.validate(loaded);
        if(!baudRates.includes(baud)) throw new Error('芯片参数错误');
        p=next.add(id,loaded || '');
        Object.assign(p,{baud,device:part.deviceName,source:STC.linker.same(source,loaded)?loaded:source,loaded,activeFile:part.activeFile,fileName:typeof part.fileName==='string'?part.fileName:undefined});
        if(part.scl!==undefined) p.bus=new Bus(p,part.scl,part.sda);
      }
      ids.set(id,Object.assign(p,{id,type,x,y}));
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
        if([...ids.values()].some(other=>other.type===part.type && other.owner===owner)) throw Error('同一芯片的器件重复');
      } else if(part.type!=='key' && ![0,1,2,3,4].includes(part.port)) throw new Error('外设端口无效');
      Object.assign(ids.get(part.id),{owner,port:part.port,down:!!part.down});
    }
    for(const [a,b] of data.links) next.connect(ids.get(a),ids.get(b));
    $('boardSpeed').value=['120','600','2400','12000','auto'].includes(data.speed)?data.speed:'600';
    stop();model=next;parts=[...ids.values()];selected=model.chips[0];pending=null;
    height=Math.max(548,...parts.map(q=>q.y+size[q.type][1]+12));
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
