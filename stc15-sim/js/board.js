(function (STC) {
  'use strict';
  const $ = id => document.getElementById(id);
  const panel=STC.trainerView;
  const names = {lcd:'LCD12864 · ST7920',pad:'矩阵按键',chip:'STC15F2K60S2', led:'LED 灯组', digit:'数码管', key:'单开关',vcc:'VCC 高电平',gnd:'GND 低电平',oled:'0.96″ OLED',eeprom:'AT24C02',pcf:'PCF8574'};
  const prefix = {lcd:'LCD',pad:'KP',chip:'U', led:'D', digit:'DS', key:'K',vcc:'VCC',gnd:'GND',oled:'OLED',eeprom:'EE',pcf:'IO'};
  const baudRates = [2400,4800,9600,19200,38400,57600,115200];
  const hex = (n, len = 2) => n.toString(16).toUpperCase().padStart(len, '0');
  const label = '拖动空白处平移 · 滚轮缩放 · 点击芯片调试';
  const hint = text => $('boardHint').textContent = text;
  const byId = id => parts.find(p => p.id === id);
  const each = (n, fn) => Array.from({length:n}, (_, i) => fn(i)).join('');
  const rail=p=>p?.type==='vcc'||p?.type==='gnd';
  const keySource=p=>p.supply||p.bias||'GND';
  const rewirable=p=>p.type==='key'||rail(p)||p.type==='lcd'||isBus(p);
  let connecting=null;
  const node = p => p.type === 'chip' ? p : p.owner;
  let model, parts, selected, pending, running = false, drag;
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
  const digital=STC.digital;
  for(const [type,[name]] of Object.entries(digital.specs)){
    prefix[type]=type.toUpperCase();
    names[type]=name+' · '+prefix[type];
  }
  let socket=null;
  function editLogic(p,key,value){
    const old=p[key];
    p[key]=value;
    try{new digital.Network(model,parts);}
    catch(e){p[key]=old;hint(e.message);return false;}
    hint(p.id+' · 接线已更新');
    return true;
  }
  function connectInput(p,i,s){
    const ins=p.ins.slice();
    ins[i]=s;
    return editLogic(p,'ins',ins);
  }
  function generatorFields(p,cfg){
    const form=document.createElement('form');
    form.id='generator';
    form.innerHTML=`
      <label>波形<select name="mode"><option value="square">方波</option><option value="pwm">PWM</option><option value="burst">脉冲串</option><option value="bits">循环位序列</option></select></label>
      <label><span>频率 Hz</span><input name="rate" type="number" min="1" max="${Math.min(1000000,model.hz/2)}" step="any" required></label>
      <label>占空比 %<input name="duty" type="number" min="1" max="99" step="any" required></label>
      <label>脉冲数<input name="count" type="number" min="1" max="65535" required></label>
      <label>位序列<input name="bits" pattern="[01]{1,128}" maxlength="128" required></label>
      <svg viewBox="0 0 240 46" role="img" aria-label="信号预览"><path/></svg>
      <output></output>
      <label>启用输出<input type="checkbox" name="enabled"></label>
      <div class="pcb-row"><button type="submit" class="pcb-primary">应用并重启</button><button type="button">查看波形</button></div>`;
    const f=form.elements;
    for(const k of ['mode','rate','duty','count','bits']) f[k].value=p.generator[k];
    f.enabled.checked=p.generator.enabled;
    const read=()=>({mode:f.mode.value,rate:f.rate.valueAsNumber,duty:f.duty.valueAsNumber,
      count:f.count.valueAsNumber,bits:f.bits.value,enabled:f.enabled.checked});
    const info=form.querySelector('output'), path=form.querySelector('path');
    form.oninput=()=>{
      const g=read(),bits=g.mode==='bits';
      f.rate.previousElementSibling.textContent=bits?'位速率 bps':'频率 Hz';
      f.duty.parentElement.hidden=bits||g.mode==='square';
      f.count.parentElement.hidden=g.mode!=='burst';
      f.bits.parentElement.hidden=!bits;
      for(const k of ['count','bits','duty']) if(f[k].parentElement.hidden) f[k].value=p.generator[k];
      try{
        const {period,high}=digital.timing(read(),model.hz);
        const n=bits?g.bits.length:4,w=232/n;
        let d='M4 37';
        for(let i=0;i<n;i++){
          if(g.enabled&&(bits?g.bits[i]==='1':g.mode!=='burst'||i<g.count)){
            if(!bits) d+='h'+(w*(1-high/period));
            d+='V9h'+(bits?w:w*high/period);
          }else d+='V37h'+w;
          if(!bits) d+='V37';
        }
        path.setAttribute('d',d);
        info.textContent=g.enabled?'实际 '+Number((model.hz/period).toPrecision(6))+
          (bits?' bps · '+n+' 位循环':' Hz · '+Number((100*high/period).toFixed(2))+'%'):'关闭后输出低电平';
      }catch(e){path.removeAttribute('d');info.textContent=e.message;}
    };
    form.onsubmit=e=>{
      e.preventDefault();
      const g=read();
      try{digital.timing(g,model.hz);}catch(e){hint(e.message);return;}
      const resume=running;
      stop();p.generator=g;p.origin=model.time;
      for(const q of model.digital.nodes) q.history=[];
      build();if(resume) start();
      hint(p.id+' 已更新 · 点击逻辑分析仪查看输出');
    };
    form.querySelector('[type=button]').onclick=()=>STC.scope.open(model,null,model.hz,transport,p);
    cfg.append(form);form.oninput();
  }
  function timerDemo(){
    stop();
    model=new STC.Circuit();
    const c=model.add('U1',STC.boardPrograms.timers);
    Object.assign(c,{type:'chip',x:500,y:320});
    const gen={type:'gen',id:'GEN1',x:870,y:480,owner:c,ins:[],pin:'P3.2',generator:{...digital.generatorDefaults(),mode:'square'}};
    parts=[c,gen,{type:'led',id:'D1',owner:c,x:180,y:340,port:1}];
    selected=c;pending=null;
    build();model.advance(72000);refresh();
    hint('GEN1 → INT0 · T1 输出接 T0 计数 · 点击 U1 查看定时器和中断统计');
  }
  function signalDemo(){
    stop();
    model=new STC.Circuit();
    const c=model.add('U1','');
    Object.assign(c,{type:'chip',x:845,y:310});
    const gen={type:'gen',id:'GEN1',x:140,y:260,owner:c,ins:[],pin:'P1.0',generator:digital.generatorDefaults()};
    parts=[c,gen,{type:'tff',id:'TFF1',x:450,y:400,owner:c,ins:['高 1','GEN1','低 0'],pin:'P1.1'}];
    selected=gen;pending=null;
    $('digitalLibrary').open=true;
    build();model.advance(8*gen.timing.period);refresh();
    hint('GEN1 · 1 kHz PWM → TFF1 二分频 · 可修改参数后运行，再点逻辑分析仪');
    STC.scope.open(model,null,model.hz,transport,gen);
  }
  function digitalFields(p,field,cfg){
    const choices=digital.sources(parts,p);
    digital.labels(p).forEach((s,i)=>field(s,choices,p.ins[i],v=>connectInput(p,i,v)));
    if(p.type==='clock') field('频率 Hz',digital.rates,p.rate,v=>p.rate=Number(v));
    if(digital.source(p)){
      const pins=Object.keys(sheet.terminals(p.owner)).filter(n=>n.startsWith('P')).sort();
      field('输出 GPIO',['未直连',...pins],p.pin||'未直连',v=>editLogic(p,'pin',v==='未直连'?undefined:v));
    }
    if(p.type==='gen') return generatorFields(p,cfg);
    cfg.append(({toggle:'点击器件切换 0 / 1。',clock:'仿真运行时产生 50% 占空比方波。',
      probe:'实时显示输入电平。',tri:'EN 为高时输出 A，否则为高阻。',
      mux:'S 为低选 I0，为高选 I1。',dff:'上升沿锁存 D，R 高电平清零。',
      tff:'T 为高时上升沿翻转，R 高电平清零。'})[p.type]||'点击输入端，再点 GPIO 或另一器件的输出端接线。');
  }
  function socketClick(p,port,pin){
    const out=port==='out';
    if(socket){
      const a=socket;
      socket=null;
      stop();
      if(pin&&pin.startsWith('P')){
        if(a.out){
          const old=a.p.owner;
          a.p.owner=p;
          if(!editLogic(a.p,'pin',pin)) a.p.owner=old;
        }else connectInput(a.p,a.port,p.id+'.'+pin);
      }else if(!a.out&&digital.source(p)&&(out||!digital.has(p))) connectInput(a.p,a.port,p.id);
      else if(a.out&&!out&&port!==undefined) connectInput(p,port,a.p.id);
      else return hint('请选择一个输入端和一个输出端');
      selected=a.p;build();return;
    }
    if(connecting&&!out){
      connectInput(p,port,connecting.id);
      selected=p;build();return;
    }
    connecting=lock=null;
    select(p);
    socket={p,port,out};
    hint(p.id+' · 请选择'+(out?'下一级输入端或目标 GPIO':'信号源输出端、开关、电源或 GPIO')+'，点击空白处取消');
  }
  function gateDemo(){
    stop();
    model=new STC.Circuit();
    const c=model.add('U1',`; 半加器，P1.0 为和，P1.1 为进位
MOV P1M1,#03H
LOOP: MOV A,P1
      ANL A,#03H
      MOV P2,A
      SJMP LOOP`);
    Object.assign(c,{type:'chip',x:840,y:340});
    const part=(type,n,x,y,ins=[],pin,down=false)=>({type,id:prefix[type]+n,x,y,owner:c,ins,pin,down});
    parts=[c,part('toggle',1,110,130,[],undefined,true),part('toggle',2,110,290),
      part('xor',1,420,130,['TOGGLE1','TOGGLE2'],'P1.0'),
      part('and',1,420,290,['TOGGLE1','TOGGLE2'],'P1.1'),
      {type:'led',id:'D1',owner:c,x:1160,y:200,port:2}];
    selected=parts[3];pending=null;
    STC.playback.preset('30000');
    build();start();
    hint('半加器 · 点击两个 IN 切换输入，XOR 输出和，AND 输出进位。U1 读取 P1 后点亮 D0、D1。');
  }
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
    STC.playback.preset('100000');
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
    if(p.type==='key'||rail(p)){
      if(!name.startsWith('P')||!sheet.number(c,name)) return hint('请选择 GPIO 引脚');
      p.pin=name;
      return hint(p.id+' → '+c.id+'.'+name);
    }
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

  function breakpoint(){
    stop();
    const c=model.hit;
    const msg='命中断点 · '+c.id+' · '+hex(c.cpu.pc,4)+'H';
    hint(msg);
    if(debugChip) STC.ui.breakpoint(msg);
    else {select(c);refresh();}
  }
  function start() {
    if(running) return;
    if(!Number.isFinite(model.digital?.next)&&!model.chips.some(c=>c.asm?.codeBytes)) return hint(model.digital?.generators.length?'请启用输出或点击应用并重启':'请先点击芯片，载入 A51、HEX 或 Keil 工程');
    if(model.checkBreaks()) return breakpoint();
    running=true;
    runState();
    player.start();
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
    STC.playback.preset('auto');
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
  function logicDemo(){
    stop();
    model=new STC.Circuit();
    const a=model.add('U1',`; P3.5、P3.3 设为高阻输入，未驱动时仿真器按锁存值读取
MOV P3M1,#28H
CLR P3.5
MOV P1,#0
SAMPLE: MOV C,P3.5
        MOV P1.0,C
        MOV C,P3.3
        MOV P1.1,C
        SJMP SAMPLE`);
    Object.assign(a,{type:'chip',x:410,y:300});
    parts=[a,{type:'led',id:'D1',x:110,y:320,owner:a,port:1},
      {type:'key',id:'K1',x:740,y:330,owner:a,pin:'P3.5',supply:'VCC1'},
      {type:'vcc',id:'VCC1',x:890,y:330,owner:a},
      {type:'key',id:'K2',x:740,y:490,owner:a,pin:'P3.3',supply:'GND1'},
      {type:'gnd',id:'GND1',x:890,y:490,owner:a}];
    selected=parts[2];pending=null;
    STC.playback.preset('30000');
    build();start();
    hint('点击 K1 给 P3.5 输入高电平，D0 亮 · 点击 K2 给 P3.3 输入低电平，D1 灭');
  }
  function demo() {
    STC.playback.preset('30000');
    model = new STC.Circuit();
    const a = model.add('U1', STC.boardPrograms.sender);
    const b = model.add('U2');
    Object.assign(a, {type:'chip', x:280, y:300});
    Object.assign(b, {type:'chip', x:840, y:300, mirror:true});
    parts = [a,b,
      {type:'led',id:'D1',x:60,y:160,owner:a,port:0},
      {type:'led',id:'D2',x:1060,y:320,owner:b,port:1},
      {type:'key',id:'K1',x:540,y:430,owner:a,pin:'P3.2',supply:'GND1'},
      {type:'gnd',id:'GND1',x:650,y:430,owner:a},
      {type:'digit',id:'DS1',x:560,y:160,owner:b,port:2}];
    model.connect(a,b);
    model.connect(b,a);
    model.advance(13000);
    selected = a;

    pending = null;
    build();
  }

  function art(p) {
    if(digital.has(p)) return sheet.digitalArt(p);
    if(p.type==='chip') return sheet.symbol(p,deviceName(p),model.hz);
    if(panel.supported(p)) return panel.art(p);
    if(rail(p)){
      const high=p.type==='vcc';
      return `<rect x="-32" y="-38" width="64" height="76" fill="transparent"/>
        <text y="${high?-27:37}" class="ref">${p.id}</text>
        <path class="lead" d="${high?'M0 0V-16M-14 -16H14':'M0 0V8M-14 8H14M-9 13H9M-4 18H4'}"/>
        <circle r="4" fill="${high?'var(--wire)':'var(--low)'}"/>`;
    }
    const [w,h]=size[p.type];
    const title=isBus(p)?names[p.type]+' · 0x'+hex(p.addr):p.owner.id+'.'+(p.type==='key'?p.pin:'P'+p.port);
    const box=`<rect class="outline" x="${-w}" y="${20-h}" width="${2*w}" height="${2*h-40}"/>
      <text class="ref" y="${10-h}">${p.id} · ${title}</text>`;
    if(p.type==='oled') return box+`<rect x="-132" y="-68" width="264" height="136" fill="#10191c"/>
      <path class="oled-pixels" id="screen-${p.id}" transform="translate(-128,-64) scale(2)" fill="#b3f6ff"/>`;
    if(p.type==='pcf') return box+each(8,i=>`<g data-input="${7-i}" transform="translate(${i*30-105} -6)">
      <rect x="-12" y="-20" width="24" height="40" class="keycap"/>
      <rect id="io-${p.id}-${7-i}" x="-8" width="16" height="14"/>
      <text y="37">P${7-i}</text></g>`);
    if(p.type==='eeprom') return box+`<text id="mem-${p.id}" y="5"></text>`;
    if(p.type==='key'){
      const dir=p.x<p.owner.x?-1:1;
      return box+`<g transform="scale(${dir} 1)">
        <path class="lead" d="M-50 0H-20L20 ${p.down?0:-16}M20 0H50"/>
        <circle cx="-20" r="3" class="contact"/><circle cx="20" r="3" class="contact"/></g>
        <circle id="key-${p.id}" cx="${dir*38}" cy="-12" r="5"/>
        <text y="19" font-size="12">${keySource(p)}</text>`;
    }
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
    for(const c of model.chips) if(c.trainer) c.pins.external(c.cpu,0xb0,model.time-c.epoch);
    for(const n of nets){
      const level=n.digital?n.read():n.source?Number(n.source.type==='vcc'):n.c.pins.pins[n.name]?.level;
      if(n.level!==level){ n.el.dataset.level=level; n.level=level; }
      n.el.classList.toggle('active',!!pick && (n.digital||pick.digital?n.el.dataset.line===pick.el?.dataset.line:n.name===pick.name && (n.source || n.c===pick.c)));
    }
    let msg='悬停引脚或导线查看信号 · 点击锁定';
    if(pick){
      const {c,name,title}=pick,pin=c.pins.pins[name];
      msg=(lock?'◆ ':'')+title;
      if(pick.digital) msg+=' · '+({0:'L',1:'H',Z:'高阻'})[pick.read()];
      else if(pick.source) msg+=pick.source.type==='vcc'?' · H':' · L';
      if(pin&&!pick.digital){
        const m=c.pins.measure(pin,c.cpu.cycles,model.hz/1e6);
        msg+=' · '+(pin.level==='Z'?'高阻':pin.level?'H · '+$('pinV').value+' V':'L · 0 V');
        if(pick.p?.type==='chip') msg+=' · '+c.baud+' baud';
        else if(m) msg+=' · '+Math.round(m.hz)+' Hz';
      }
    }
    if(model.digital) conflicts.splice(0,conflicts.length,...model.digital.conflicts);
    if(conflicts.length) msg='高低冲突，按低电平处理 · '+conflicts.join('、');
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
  function build(keepHistory=false) {
    model.history??=new STC.debug.Timeline(model);
    if(!keepHistory) model.history.clear();
    releaseKeys();
    socket=connecting=null;
    syncPanels();
    syncBuses();
    updateKeys();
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
        const invalid=nets.filter(n=>!n.constant&&!n.source&&n.c===p&&!sheet.number({pkg:v},n.name));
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
        if(digital.has(p)) editLogic(p,'owner',byId(v));
        else p.owner=byId(v);
      });
      if(digital.has(p)) digitalFields(p,field,cfg);
      else if (isBus(p)) busFields(p,field,cfg);
      else if (p.type==='lcd'){
        const gpio=Object.keys(sheet.terminals(p.owner)).filter(name=>name.startsWith('P')).sort();
        for(const [name,label] of sheet.signals(p)) field(label,gpio,name,v=>rewire(p,label,v));
      }
      else if (p.type==='pad') cfg.append('行 P3.5 / P3.6 · 列 P3.4 / P3.3 / P3.2 · 空格 P3.3');
      else if (p.type==='key'||rail(p)){
        const gpio=Object.keys(sheet.terminals(p.owner)).filter(name=>name.startsWith('P')).sort();
        if(rail(p)) gpio.unshift('未直连');
        field(rail(p)?'直连引脚':'输出引脚',gpio,p.pin||'未直连',v=>p.pin=v==='未直连'?undefined:v);
        if(p.type==='key'){
          field('输入电源',['GND','VCC','断开',...parts.filter(rail).map(q=>q.id)],keySource(p),v=>{
            p.supply=byId(v)?.id;
            p.bias=p.supply?undefined:v;
          });
          cfg.append('点击开关切换通断，点击输出线可改接 GPIO。');
        }else cfg.append('点击此电源，再点单开关或 GPIO。直连会持续驱动引脚。');
      }
      else field('端口',(p.owner.pkg==='PDIP40'?[0,1,2,3]:[0,1,2,3,4]).map(i=>'P'+i),'P'+p.port,v=>p.port=Number(v[1]));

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
      } else if(digital.has(p)){
        const text=$('logic-'+p.id);
        text.textContent=p.value;
        text.setAttribute('fill',p.value===1?'var(--wire)':p.value===0?'var(--low)':'var(--focus)');
      } else if (rail(p)) continue;
      else if (p.type === 'key') {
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
    player.stop();
    runState();
  }
  // A board owns one clock even while the debugger is visible.
  let debugChip=null, reference=null;
  const player=new STC.playback.Player((count,deadline)=>{
    if(!model.chips.includes(reference)||!Number.isFinite(reference.next))
      reference=model.chips.find(c=>Number.isFinite(c.next));
    if(!reference){
      if(!model.digital?.clocks.length) return stop();
      // An otherwise blank board can still run from its square-wave sources.
      const limit=count===Infinity?4096:count;
      for(let i=0;i<limit&&performance.now()<deadline;i++) if(!model.tick()){stop();refresh();break;}
      return;
    }
    if(model.checkBreaks()) return breakpoint();
    const fast=count>100;
    if(fast) for(const c of model.chips) c.cpu.fast=true;
    try {
      if(count===Infinity){
        do { model.advance(4096,true); if(model.hit) return breakpoint(); } while(performance.now()<deadline);
      }else{
        for(let i=0;i<count;i++){
          model.step(reference,true);
          if(model.hit) return breakpoint();
          if((i&255)===255 && performance.now()>=deadline) break;
        }
      }
    }finally{
      if(fast) for(const c of model.chips) c.cpu.fast=false;
    }
  },()=>{
    if(debugChip) STC.ui.refreshNode();
    else if(!$('board').hidden) refresh();
  },0);
  const transport={start,stop,get running(){return running;}};
  const conflicts=[];
  function updateKeys() {
    conflicts.length=0;
    model.digital=null;
    if(parts.some(digital.has)){
      model.digital=new digital.Network(model,parts);
      model.digital.init();
      return;
    }
    for(const c of model.chips){
      const drivers=[];
      for(const p of parts){
        if(p.owner!==c||!p.pin) continue;
        if(rail(p)) drivers.push([p.pin,Number(p.type==='vcc')]);
        if(p.type==='key'&&p.down&&keySource(p)!=='断开') drivers.push([p.pin,Number(keySource(p).startsWith('VCC'))]);
      }
      const levels=new Map();
      for(const [pin,value] of drivers) levels.set(pin,(levels.get(pin)||0)|(1<<value));
      for(const [pin,state] of levels) if(state===3) conflicts.push(c.id+'.'+pin);
      model.inputs(c,drivers);
    }
  }
  function enter(c) {
    debugChip=c;
    player.renderDelay=c?100:0;
    if(c && Number.isFinite(c.next)) reference=c;
    releaseKeys();
    scroll=window.scrollY;
    $('board').hidden=true;
    $('debugger').hidden=false;
    $('debugLabel').textContent = c ? c.id+' · 板级联调' : '独立模式';
    STC.ui.bindNode(c, c ? model : null, c ? transport : null);
    window.scrollTo(0,0);
  }
  function back() {
    STC.ui.leaveNode();
    $('debugger').hidden=true;
    $('board').hidden=false;
    build(true);
    window.scrollTo(0,scroll);
    debugChip=null;
    player.renderDelay=0;
  }
  function activate(p) {
    select(p);
    if(rail(p)){
      lock=hover=null;
      connecting=p;
      hint(p.id+' 已选择 · 点击单开关接入电源，或点击 GPIO 持续驱动');
      return;
    }
    if (p.type==='chip') enter(p);
    if(p.type==='toggle'||(p.type==='key'&&model.digital)){
      model.history.clear();
      p.down=!p.down;
      model.digital.update();
      if(p.type==='key') $('part-'+p.id).innerHTML=art(p);
      hint(p.id+' · '+(p.type==='key'?(p.down?'闭合':'断开'):'输出 '+p.value));
      refresh();return;
    }
    if (p.type==='key') {
      p.down=!p.down;
      $('part-'+p.id).innerHTML=art(p);
      updateKeys();
      hint(keySource(p)+' → '+p.id+(p.down?' 已闭合 · ':' 已断开 · ')+p.owner.id+'.'+p.pin);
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
    if(held.size || model.chips.some(c=>c.cpu.peripheral?.keys.size)) model.history?.clear();
    held.clear();
    for(const c of model.chips) panel.release(c);
  }
  function press(id,p,code){
    if(held.has(id)) return;
    model.history.clear();
    held.set(id,{p,code});
    p.owner.cpu.peripheral.press(code,true);
    if(!running){panel.paint(p);showSignals();}
  }
  function release(id){
    const key=held.get(id);
    if(!key) return;
    model.history.clear();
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
    $('addGenerator').onclick=()=>{$('digitalLibrary').open=true;add('gen');};
    $('timerDemo').onclick=()=>{
      if(confirm('打开定时中断示例？将替换当前电路，请先保存修改。')) timerDemo();
    };
    $('signalDemo').onclick=()=>{
      if(confirm('打开信号发生器与二分频示例？将替换当前电路，请先保存修改。')) signalDemo();
    };
    $('gateDemo').onclick=()=>{
      if(confirm('打开半加器示例？将替换当前电路，请先保存修改。')) gateDemo();
    };
    $('logicDemo').onclick=()=>{
      if(confirm('打开电平输入示例？当前电路将被替换，请先保存修改。')) logicDemo();
    };
    $('trainerDemo').onclick=()=>{
      if(confirm('新建 LCD 按键板？当前电路将被替换，请先保存修改。'))
        prepareBoard({source:'; 在此编写程序，或从左侧导入工程',clock:12000000},true);
    };
    $('boardArchive').onchange=$('boardDirectory').onchange=importBoard;
    $('boardFolder').onclick=()=>$('boardDirectory').click();
    $('pcb').addEventListener('lostpointercapture',e=>release(e.pointerId));
    $('boardRun').onclick=()=>{ if(running) stop(); else start(); };
    $('boardBack').onclick=()=>{
      stop();
      const ok=model.history.back();
      traceLast=busTrace=null;
      for(const p of parts) if(p.type==='oled') $('screen-'+p.id).removeAttribute('data-rev');
      refresh();hint(ok?'已回退一个整板事件':'没有更早的记录');
    };
    $('boardScope').onclick=()=>STC.scope.open(model,null,model.hz,transport,selected?.type==='gen'?selected:null);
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
      model.history.clear();
      if ($('traceMode').value==='i2c') {
        for(const c of model.chips) if(c.bus) c.bus.history=[];
      } else model.events=[];
      refresh();
    };
    $('partSelect').onchange=e=>{socket=connecting=lock=null;select(byId(e.target.value));};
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
        socket=lock=hover=pending=connecting=null;
        showSignals();hint(label);
        pan={x:e.clientX,y:e.clientY,cx,cy};
        $('pcb').setPointerCapture(e.pointerId);
        return;
      }
      if(e.button!==0) return;
      const pin=e.target.closest('[data-terminal]');
      const port=e.target.closest('[data-socket]')?.dataset.socket;
      if(port!==undefined||socket&&group){
        socketClick(byId(group.dataset.part),port,pin?.dataset.terminal);
        return;
      }
      if(connecting){
        const src=connecting,target=byId(group?.dataset.part);
        connecting=null;
        if(target?.type==='key'){
          target.supply=src.id;target.bias=undefined;selected=target;
          build();hint(src.id+' → '+target.id+' · 点击开关切换通断');return;
        }
        if(pin && pin.dataset.terminal.startsWith('P')){
          src.owner=target;src.pin=pin.dataset.terminal;selected=src;
          build();hint(src.id+' → '+target.id+'.'+src.pin+' · 已持续驱动');return;
        }
      }
      if(pin && lock?.p && !lock.source && rewirable(lock.p) && group.dataset.part===lock.c.id){
        stop();rewire(lock.p,lock.label,pin.dataset.terminal);
        build();return;
      }
      const signal=inspect(e.target);
      if(signal && !e.target.closest('[data-pad]')){
        const wire=e.target.closest('[data-net]');
        lock=wire?signal:{...signal,p:null};
        select(wire&&signal.p.type!=='chip'?signal.p:signal.c);
        if(lock.p&&!lock.source&&rewirable(lock.p)) hint('点击同一芯片的 GPIO 改接 '+lock.label+' · 点击空白处取消');
        showSignals();return;
      }
      if(!group) return;
      const p=byId(group.dataset.part);
      const input=e.target.closest('[data-input]');
      if (input) {
        model.history.clear();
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
    for(const [type,[name]] of Object.entries(digital.specs)){
      const button=document.createElement('button');
      button.dataset.add=type;
      button.textContent='＋ '+name;
      button.title=names[type];
      $('gateLibrary').append(button);
    }
    for(const b of document.querySelectorAll('[data-add]')) b.onclick=()=>add(b.dataset.add);
    $('removePart').onclick=()=>{
      const p=selected;
      if(p.type==='chip' && (model.chips.length===1 || !confirm('移除 '+p.id+'、其程序和连线？外设将转接到剩余芯片。'))) return;
      if (p.type==='chip' && parts.some(q=>q.owner===p && (isBus(q)||panel.supported(q)))) {
        hint('请先移除或转接该芯片的总线模块或按键板器件'); return;
      }
      if(p.type==='chip'&&parts.some(q=>digital.has(q)&&(q.owner===p||q.ins.some(s=>s.startsWith(p.id+'.')))))
        return hint('请先转接该芯片的数字器件和信号源');
      if(p.type==='chip'){
        const target=model.chips.find(c=>c!==p);
        if(parts.some(q=>q.owner===p && sheet.signals(q).some(([name])=>!sheet.number(target,name))))
          return hint('剩余芯片封装缺少所需引脚，请先转接外设');
      }
      stop();releaseKeys();pending=null;
      parts=parts.filter(x=>x!==p);
      for(const q of parts.filter(digital.has)) q.ins=q.ins.map(s=>s===p.id?digital.constants[2]:s);
      if (p.type==='chip') model.remove(p);
      if(rail(p)) for(const q of parts) if(q.supply===p.id){q.supply=undefined;q.bias='断开';}
      selected=model.chips[0];
      for(const q of parts) if(q.owner===p) q.owner=selected;

      build();hint(label);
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
    if(digital.has(p)){
      p.ins=digital.labels(p).map((s,i)=>s==='R'?digital.constants[0]:
        i===0&&digital.source(selected)?selected.id:p.owner.id+'.P1.'+i);
      if(type==='clock') p.rate=1000;
      if(type==='gen') p.generator=digital.generatorDefaults();
    }
    if(type==='key'){
      p.pin='P3.2';
      if(rail(selected)) p.supply=selected.id;
    }
    const base=node(selected), side=(base.mirror?-1:1)*(isBus(p)||type==='led'?-1:1);
    let x,y;
    outer: for(let r=0;;r++) for(const dy of [r,-r]) for(const dir of [side,-side]){
      x=base.x+dir*(rail(p)?420:Math.ceil((240+w)/10)*10);
      y=base.y+dy*20;
      if(parts.every(q=>Math.abs(q.x-x)>w+size[q.type][0]+48 ||
          Math.abs(q.y-y)>h+size[q.type][1]+24)) break outer;
    }
    if(type==='key'&&rail(selected)){
      const near=selected.x+(selected.x<base.x?120:-120);
      if(parts.every(q=>Math.abs(q.x-near)>w+size[q.type][0] || Math.abs(q.y-selected.y)>h+size[q.type][1])){
        x=near;y=selected.y;
      }
    }
    if(rail(p)&&selected.type==='key'&&!selected.supply){
      selected.supply=id;selected.bias=undefined;
      const near=selected.x+(selected.x<base.x?-110:110);
      if(parts.every(q=>Math.abs(q.x-near)>w+size[q.type][0] || Math.abs(q.y-selected.y)>h+size[q.type][1])){
        x=near;y=selected.y;
      }
    }
    Object.assign(p,{id,type,x,y});

    parts.push(p);
    selected=p;
    build();
    fit();
    if(type==='gen'){
      $('generator').scrollIntoView({block:'nearest'});
      return hint(id+' · 在器件属性设置波形，点击输出端接线，或直接用逻辑分析仪观察');
    }
    if(digital.has(p)) return hint(id+' · 点击端点连接，或在器件属性中选择信号源和输出引脚');
    if(rail(p)){
      const key=parts.find(q=>q.supply===id);
      if(!key) connecting=p;
      return hint(key?id+' → '+key.id+' · 点击开关切换通断':id+' · 请点击单开关或 GPIO 接线');
    }
    hint(type==='chip'?id+' 已载入回传程序，点击芯片可修改':id+' 已连接至 '+p.owner.id+'，可在属性中改接');
  }
  function save() {
    const project={version:1,layout:'schematic',hz:model.hz,speed:STC.playback.speed,parts:parts.map(p=>({breaks:p.cpu?[...STC.debug.points(p.cpu).addresses]:undefined,pkg:p.pkg,mirror:p.mirror,lines:p.lines,id:p.id,type:p.type,x:p.x,y:p.y,
      ins:p.ins,rate:p.rate,generator:p.generator,source:p.source,deviceName:p.type==='chip'?deviceName(p):undefined,activeFile:p.activeFile,fileName:p.fileName,loaded:p.asm && !p.asm.blanked?p.loaded:null,baud:p.baud,owner:p.owner?.id,port:p.port,pin:p.pin,supply:p.supply,bias:p.bias,down:p.down,addr:p.addr,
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
        if(part.breaks!==undefined){
          if(!Array.isArray(part.breaks)||part.breaks.some(a=>!Number.isInteger(a)||a<0||a>65535))
            throw Error('断点地址无效');
          STC.debug.points(p.cpu).addresses=new Set(part.breaks);
        }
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
      if(digital.has(part)){
        if(part.pin!==undefined&&typeof part.pin!=='string') throw Error('输出引脚无效');
        if(part.type==='gen'){
          digital.timing(part.generator,hz);
          ids.get(part.id).generator=part.generator;
        }
        Object.assign(ids.get(part.id),{ins:part.ins,rate:part.rate,pin:part.pin});
      }else if(isBus(part)) {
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
      } else if(part.type==='key'||rail(part)){
        const p=ids.get(part.id);
        p.pin=part.pin??(p.type==='key'?'P3.2':undefined);
        if(p.pin!==undefined && (typeof p.pin!=='string'||!p.pin.startsWith('P')||!sheet.number(owner,p.pin))) throw Error('数字输入引脚无效');
        if(p.type==='key'){
          if(part.supply!==undefined&&!rail(ids.get(part.supply))) throw Error('开关电源无效');
          if(part.bias!==undefined&&!['VCC','GND','断开'].includes(part.bias)) throw Error('开关电平无效');
          p.supply=part.supply;p.bias=part.bias;
        }
      } else if(![0,1,2,3,4].includes(part.port)) throw new Error('外设端口无效');
      Object.assign(ids.get(part.id),{owner,port:part.port,down:!!part.down});
    }
    if([...ids.values()].some(digital.has)) new digital.Network(next,[...ids.values()]);
    for(const p of ids.values()) if(p.owner){
      const missing=sheet.signals(p).find(([name])=>!sheet.number(p.owner,name));
      if(missing) throw Error(p.owner.pkg+' 未引出 '+missing[0]+'，无法连接 '+p.id);
    }
    for(const [a,b] of data.links) next.connect(ids.get(a),ids.get(b));
    STC.playback.set(data.speed);
    stop();model=next;parts=[...ids.values()];selected=model.chips[0];pending=null;

    build();hint('已打开工程 · 从复位开始');
  }
  function init() {
    STC.playback.bind($('boardSpeed'),$('speed'));
    if(location.hash==='#timers') timerDemo();
    else if(location.hash==='#signals') signalDemo();
    else if(location.hash==='#gates') gateDemo();
    else if (location.hash==='#oled') screenDemo();
    else demo();
    bind();
    if (!['#sim','#iram','#xram','#sfr','#flash','#pins','#hardware'].includes(location.hash)) {
      $('debugger').hidden=true;
      $('board').hidden=false;
    }
  }
  document.addEventListener('DOMContentLoaded',init);
})(window.STC);
