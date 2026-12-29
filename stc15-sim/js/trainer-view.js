// SVG components on the PCB. Input is routed to the selected chip's GPIO only.
(function(STC){
  'use strict';
  const buttons=[
    ['ArrowLeft','←',-256,0],['ArrowUp','↑',-181,-30],['ArrowDown','↓',-181,30],['ArrowRight','→',-106,0],
    ['Escape','返回',24,0],['Enter','开始',126,0],['Space','动作',232,0]
  ];
  const supported=p=>p.type==='lcd'||p.type==='pad';
  function art(p){
    if(p.type==='lcd') return `
      <rect class="outline" x="-227" y="-130" width="454" height="260" rx="9"/>
      <rect x="-224" y="-127" width="448" height="254" rx="8" fill="#27392e" stroke="#92a98c"/>
      ${[-210,210].map(x=>[-112,112].map(y=>`<circle cx="${x}" cy="${y}" r="6" fill="#10261f" stroke="#d0be8c" stroke-width="3"/>`).join('')).join('')}
      <text y="-107" fill="#c6d6c3">${p.id}　ST7920　128 × 64</text>
      <rect x="-200" y="-101" width="400" height="202" rx="5" fill="#111e1c"/>
      <rect x="-192" y="-96" width="384" height="192" fill="#c6da8b"/>
      <path id="lcd-${p.id}" class="lcd-pixels" fill="#1b352b" transform="translate(-192,-96) scale(3)"/>
      <text y="118" fill="#c6d6c3">${p.owner.id}　CS P4.2　SID P4.1　SCLK P3.7</text>`;
    return `<rect class="outline" x="-315" y="-72" width="630" height="144" rx="12"/>
      <text y="-82" class="silk-tag">${p.id}　·　${p.owner.id}　 P3.2 – P3.6</text>
      ${buttons.map(([code,label,x,y],i)=>{
        const w=i<4?64:86;
        const color=['#334c50','#334c50','#334c50','#334c50','#514a45','#20655d','#9b4a2a'][i];
        return `<g transform="translate(${x},${y})" data-key="${code}" tabindex="0" role="button" aria-label="${label}">
          <rect x="${-w/2-3}" y="-25" width="${w+6}" height="54" rx="9" fill="#0c2623"/>
          <rect class="keycap" x="${-w/2}" y="-24" width="${w}" height="46" rx="7" fill="${color}" stroke="#9bb4a4" stroke-width="1.5"/>
          <text y="6" font-size="${i<4?23:16}" font-weight="bold" fill="white">${label}</text>
          ${i<4?'':`<text y="48" fill="#c5e3d6">${['ESC','ENTER','SPACE'][i-4]}</text>`}
        </g>`;
      }).join('')}`;
  }
  function paint(p){
    const d=p.owner.cpu.peripheral;
    if(p.type==='pad'){
      for(const key of document.querySelectorAll('#part-'+p.id+' [data-key]'))
        key.classList.toggle('held',d.keys.get(key.dataset.key)>d.cpu.cycles);
      return;
    }
    const screen=document.getElementById('lcd-'+p.id);
    if(!d.dirty && screen.hasAttribute('d')) return;
    let path='';
    if(d.display) for(let y=0;y<64;y++){
      let start=-1;
      for(let x=0;x<=128;x++){
        if(x<128 && d.screen[y*16+(x>>3)]&(128>>(x&7))){
          if(start<0) start=x;
        } else if(start>=0){
          path+='M'+start+' '+y+'H'+x+'v1H'+start+'Z';
          start=-1;
        }
      }
    }
    screen.setAttribute('d',path);
    screen.dataset.bytes=d.bytes;
    d.dirty=false;
  }
  function release(c){
    const d=c.cpu.peripheral;
    if(d){d.keys.clear();d.scan();}
  }
  STC.trainerView={supported,art,paint,release};
})(STC);
