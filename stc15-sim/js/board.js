(function (STC) {
  'use strict';
  const $ = id => document.getElementById(id);
  const names = {chip:'STC15F2K60S2', led:'LED 灯组', digit:'数码管', key:'开关'};
  const prefix = {chip:'U', led:'D', digit:'DS', key:'K'};
  const baudRates = [2400,4800,9600,19200,38400,57600,115200];
  const hex = (n, len = 2) => n.toString(16).toUpperCase().padStart(len, '0');
  const label = '点击芯片进入调试 · 拖动器件布局 · 依次点 TX 和 RX 连线';
  const hint = text => $('boardHint').textContent = text;
  const byId = id => parts.find(p => p.id === id);
  const each = (n, fn) => Array.from({length:n}, (_, i) => fn(i)).join('');
  const node = p => p.type === 'chip' ? p : p.owner;
  let model, parts, selected, pending, running = false, raf, height, drag;
  let scroll = 0, traceLast;
  function demo() {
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
        <text y="-5" class="chip-model">STC15F2K60S2</text>
        <text y="14" class="chip-clock">Y5 · 12 MHz</text>
        <rect x="-51" y="30" width="102" height="26" rx="5" fill="#0c1419"/>
        <text y="48" id="pc-${c.id}" fill="#87eace"></text>
      </g>${pad('TX',-30*dir)}${pad('RX',30*dir)}`;
  }
  function art(p) {
    const tag = (y,port) => `<text y="${y}" class="silk-tag">${p.id}　${p.owner.id}.${port}</text>`;
    if (p.type === 'chip') return chipArt(p);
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
    <text x="480" y="43" class="board-name">STC LAB　 /　 UART</text>
    <text x="480" y="${h-24}" class="chip-clock">VIRTUAL PCB　·　REV 01</text>`;
  }
  function place(p) {
    $('part-'+p.id).setAttribute('transform',`translate(${p.x} ${p.y})`);
  }
  function build() {
    silk();
    $('devices').innerHTML = parts.map(p=>`<g id="part-${p.id}" data-part="${p.id}" tabindex="0" role="button" aria-label="${p.id} ${names[p.type]}">${art(p)}</g>`).join('');
    parts.forEach(place);
    routes();
    $('chipList').innerHTML = model.chips.map(c=>`<button data-debug="${c.id}"><b>${c.id}</b> STC15F2K60S2 <span id="reg-${c.id}"></span></button>`).join('');
    $('chipCount').textContent = model.chips.length;
    $('linkList').innerHTML = model.links.map((l,i)=>`<div class="pcb-row"><span>${l.from.id}.TX → ${l.to.id}.RX</span><small id="count-${i}"></small><button data-unlink="${i}" title="断开">×</button></div>`).join('');
    for (const id of ['wireTX','wireRX']) $(id).replaceChildren(...model.chips.map(c=>new Option(c.id,c.id)));
    $('wireRX').selectedIndex = Math.min(1,model.chips.length-1);
    $('partSelect').replaceChildren(...parts.map(p=>new Option(p.id+' · '+names[p.type],p.id)));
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
        p.owner=byId(v);
        updateKeys();
      });
      if (p.type!=='key') field('端口',[0,1,2,3,4].map(i=>'P'+i),'P'+p.port,v=>p.port=Number(v[1]));
      else cfg.append('P3.2 · 点击锁定低电平，再点释放');
    }
    $('removePart').disabled = p.type==='chip' && model.chips.length===1;
    $('enterChip').textContent = '调试 '+node(p).id+' ↗';
  }
  function refresh() {
    $('boardTime').textContent = (model.time / 12000).toFixed(4) + ' ms';
    for (const p of parts) {
      if (p.type === 'chip') {
        $('pc-'+p.id).textContent = 'PC '+hex(p.cpu.pc,4)+'H';
        $('reg-'+p.id).textContent = p.source !== p.loaded ? '未载入修改' :
          !p.asm || p.asm.blanked || !p.asm.codeBytes ? '空片' : p.tx ? 'TX '+hex(p.tx.value) : 'A '+hex(p.cpu.getA());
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
    const last = model.events[model.events.length-1];
    if (last !== traceLast) {
      traceLast = last;
      $('trace').innerHTML = model.events.slice(-30).reverse().map(e=>
        `<tr><td>${(e.time/12000).toFixed(4)}</td><td>${e.from}</td><td>${e.to}</td><td>${hex(e.value)}H</td><td>${e.value}</td><td class="${e.status==='已接收'?'ok':'bad'}">${e.status}</td></tr>`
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
    model.advance(Number($('boardSpeed').value));
    refresh();
    raf=requestAnimationFrame(frame);
  }
  function updateKeys() {
    for (const c of model.chips) model.key(c,parts.some(p=>p.type==='key' && p.owner===c && p.down));
  }
  function enter(c) {
    stop();
    scroll=window.scrollY;
    $('board').hidden=true;
    $('debugger').hidden=false;
    $('debugLabel').textContent = c ? c.id+' · 板级联调' : '独立模式';
    STC.ui.bindNode(c, c ? model : null);
    window.scrollTo(0,0);
  }
  function back() {
    STC.ui.leaveNode();
    $('debugger').hidden=true;
    $('board').hidden=false;
    updateKeys();
    refresh();
    window.scrollTo(0,scroll);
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
  function bind() {
    $('boardRun').onclick=()=>{ if(running) stop(); else { running=true; runState(); frame(); } };
    $('boardStep').onclick=()=>{stop();model.tick();refresh();};
    $('boardReset').onclick=()=>{
      stop();model.reset();updateKeys();refresh();pending=null;hint(label);
    };
    $('boardDemo').onclick=()=>{
      if (confirm('用双机示例替换当前工程？未保存的修改会丢失。')) {stop();demo();hint(label);}
    };
    $('clearTrace').onclick=()=>{model.events=[];refresh();};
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
      if (!e.isPrimary) return;
      const group=e.target.closest('[data-part]');
      if (!group || e.button!==0) { pending=null;hint(label);return; }
      const p=byId(group.dataset.part);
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
      const w=p.type==='chip'?155:p.type==='led'?135:56;
      const h=p.type==='chip'?110:p.type==='led'?47:76;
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
        e.preventDefault();activate(byId(e.target.closest('[data-part]').dataset.part));
      }
    };
    for(const b of document.querySelectorAll('[data-add]')) b.onclick=()=>add(b.dataset.add);
    $('removePart').onclick=()=>{
      const p=selected;
      if(p.type==='chip' && (model.chips.length===1 || !confirm('移除 '+p.id+'、其程序和连线？外设将转接到剩余芯片。'))) return;
      stop();pending=null;
      parts=parts.filter(x=>x!==p);
      if (p.type==='chip') model.remove(p);
      selected=model.chips[0];
      for(const q of parts) if(q.owner===p) q.owner=selected;
      height=Math.max(548,...parts.map(q=>q.y+112));
      updateKeys();build();hint(label);
    };
    $('projectSave').onclick=save;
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
    const p=type==='chip'?model.add(id):{owner:node(selected),port:type==='digit'?2:1};
    const w=type==='chip'?160:type==='led'?135:55, h=type==='chip'?110:type==='led'?50:80;
    let x,y;
    outer: for(y=h+15;;y+=30) for(x=w+20;x<950-w;x+=30) {
      if (parts.every(q=>Math.abs(q.x-x)>w+(q.type==='chip'?160:q.type==='led'?135:55) ||
          Math.abs(q.y-y)>h+(q.type==='chip'?110:q.type==='led'?50:80))) break outer;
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
    const project={version:1,parts:parts.map(p=>({id:p.id,type:p.type,x:p.x,y:p.y,
      source:p.source,loaded:p.asm && !p.asm.blanked?p.loaded:null,baud:p.baud,owner:p.owner?.id,port:p.port,down:p.down})),
      links:model.links.map(l=>[l.from.id,l.to.id])};
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(project,null,2)],{type:'application/json'}));
    a.download='stc-board.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    hint('已导出工程 · 包含电路和源码，重新打开时从复位开始');
  }
  function load(data) {
    const next=new STC.Circuit(), ids=new Map();
    if(data.version!==1 || !Array.isArray(data.parts) || !Array.isArray(data.links)) throw new Error('工程格式错误');
    for(const part of data.parts) {
      const {id,type,x,y,baud,loaded,source}=part;
      if (typeof type!=='string' || !Object.hasOwn(names,type) || typeof id!=='string' || !new RegExp('^'+prefix[type]+'[1-9][0-9]*$').test(id) ||
          ids.has(id) || !Number.isFinite(x) || !Number.isFinite(y) || x<0 || x>960 || y<0 || y>100000) throw new Error('器件参数错误');
      let p={};
      if(type==='chip') {
        if(!baudRates.includes(baud) || typeof source!=='string' || !(loaded===null || typeof loaded==='string')) throw new Error('芯片参数错误');
        p=next.add(id,loaded || '');
        Object.assign(p,{baud,source,loaded});
      }
      ids.set(id,Object.assign(p,{id,type,x,y}));
    }
    if(!next.chips.length) throw new Error('工程至少需要一个芯片');
    for(const part of data.parts) if(part.type!=='chip') {
      const owner=ids.get(part.owner);
      if(!next.chips.includes(owner) || (part.type!=='key' && ![0,1,2,3,4].includes(part.port))) throw new Error('外设端口无效');
      Object.assign(ids.get(part.id),{owner,port:part.port,down:!!part.down});
    }
    for(const [a,b] of data.links) next.connect(ids.get(a),ids.get(b));
    stop();model=next;parts=[...ids.values()];selected=model.chips[0];pending=null;
    height=Math.max(548,...parts.map(q=>q.y+(q.type==='chip'?110:80)));
    updateKeys();build();hint('已打开工程 · 从复位开始');
  }
  function init() {
    demo();
    bind();
    if (!['#sim','#iram','#xram','#sfr','#flash','#pins','#hardware'].includes(location.hash)) {
      $('debugger').hidden=true;
      $('board').hidden=false;
    }
  }
  document.addEventListener('DOMContentLoaded',init);
})(window.STC);
