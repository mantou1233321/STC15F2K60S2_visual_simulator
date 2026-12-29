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
      <rect class="outline" x="-210" y="-106" width="420" height="212"/>
      <text class="ref" y="-116">${p.id} · ST7920 · 128 × 64</text>
      <rect x="-192" y="-96" width="384" height="192" fill="#c6da8b"/>
      <path id="lcd-${p.id}" class="lcd-pixels" fill="#1b352b" transform="translate(-192,-96) scale(3)"/> `;
    return `<rect class="outline" x="-292" y="-68" width="584" height="136"/>
      <text y="-80" class="ref">${p.id} · 矩阵按键</text>
      ${buttons.map(([code,label,x,y],i)=>{
        const w=i<4?56:82;
        return `<g transform="translate(${x},${y})" data-key="${code}" tabindex="0" role="button" aria-label="${label}">
          <rect class="keycap" x="${-w/2}" y="-22" width="${w}" height="44"/>
          <text y="6" font-size="${i<4?23:16}">${label}</text>
          ${i<4?'':`<text y="46">${['ESC','ENTER','SPACE'][i-4]}</text>`}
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
