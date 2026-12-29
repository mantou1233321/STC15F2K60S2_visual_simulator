(function(STC){
  'use strict';
  const $=id=>document.getElementById(id);
  const canvas=$('lcd'), ctx=canvas.getContext('2d');
  const buttons=Array.from($('pad').children);
  let current;
  STC.drawTrainer=cpu=>{
    const device=cpu.peripheral;
    if(current!==device){
      current=device;
      $('trainer').hidden=!device;
      if(device){
        device.dirty=true;
        $('trainerClock').textContent=(device.hz/1e6)+' MHz';
      }
    }
    if(!device) return;
    if(device.dirty){
      ctx.fillStyle='#c6da8b';ctx.fillRect(0,0,128,64);
      ctx.fillStyle='#1b352b';
      if(device.display) for(let i=0;i<1024;i++){
        const v=device.screen[i];
        if(v) for(let j=0;j<8;j++) if(v&(128>>j)) ctx.fillRect((i%16)*8+j,i>>4,1,1);
      }
      device.dirty=false;
    }
    $('trainerInfo').textContent='T0 · '+cpu.timer0.interrupts+' 次中断  /  '+(cpu.cycles/device.hz).toFixed(3)+' s'+(cpu.cycles<device.sounding?' · 蜂鸣':'');
    for(const b of buttons) b.classList.toggle('held',device.keys.get(b.dataset.key)>cpu.cycles);
  };
  STC.releasePad=()=>{ if(current){ current.keys.clear(); current.scan(); } };
  window.addEventListener('blur',STC.releasePad);
  for(const b of buttons){
    b.onpointerdown=e=>{ b.setPointerCapture(e.pointerId); current?.press(b.dataset.key,true); };
    b.onlostpointercapture=()=>current?.press(b.dataset.key,false);
    b.onclick=e=>{ if(e.detail===0) current?.press(b.dataset.key,false); };
  }
  for(const kind of ['keydown','keyup']) document.addEventListener(kind,e=>{
    if(!current || $('debugger').hidden || $('runView').hidden || e.ctrlKey || e.altKey || e.metaKey ||
       !Object.hasOwn(STC.trainer.keys,e.code)) return;
    if(kind==='keydown' && e.target.matches('textarea, input, select, [contenteditable]')) return;
    e.preventDefault();
    if(!e.repeat) current.press(e.code,kind==='keydown');
  });
})(STC);
