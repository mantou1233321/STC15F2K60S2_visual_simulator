// One speed selection for both views. Rate is independent of the simulated crystal.
(function(STC){
  'use strict';
  const choices=[
    ['0.5','超低速 · 2 秒一条'],['1','超低速 · 1 秒一条'],
    ['2','慢速 · 2 条/秒'],['5','慢速 · 5 条/秒'],['10','慢速 · 10 条/秒'],
    ['20','逐条 · 20 条/秒'],['60','低速 · 60 条/秒'],['300','中速 · 300 条/秒'],
    ['3000','快速 · 3 千条/秒'],['30000','高速 · 3 万条/秒'],
    ['100000','高速 · 10 万条/秒'],['300000','极速 · 30 万条/秒'],
    ['1000000','极速 · 100 万条/秒'],['auto','全速 · 自适应']
  ];
  const legacy={'120':'3000','600':'30000','2400':'100000','12000':'300000'};
  let chosen=false, speed='30000', revision=0, controls=[];
  function set(value){
    chosen=true;
    speed=choices.some(([v])=>v===value)?value:Object.hasOwn(legacy,value)?legacy[value]:'30000';
    for(const el of controls) el.value=speed;
    revision++;
  }
  function preset(value){
    if(chosen) return;
    set(value);
    chosen=false;
  }
  function bind(...elements){
    controls=elements;
    for(const el of controls){
      el.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));
      el.value=speed;
      el.onchange=()=>set(el.value);
    }
  }
  class Player {
    constructor(advance,render,renderDelay=100){
      this.renderDelay=renderDelay;
      this.advance=advance;
      this.render=render;
      this.frame=this.frame.bind(this);
      this.running=false;
    }
    reset(now){
      this.revision=revision;
      this.previous=now;
      this.credit=0;
      this.nextRender=0;
    }
    start(){
      if(this.running) return;
      this.running=true;
      this.reset(performance.now());
      this.id=requestAnimationFrame(this.frame);
    }
    stop(){
      this.running=false;
      cancelAnimationFrame(this.id);
    }
    frame(now){
      if(!this.running) return;
      if(this.revision!==revision){ this.reset(now); this.render(); }
      const rate=speed==='auto'?Infinity:Number(speed);
      const slow=rate<=20;
      const elapsed=Math.max(0,now-this.previous);
      this.previous=now;
      // No burst of skipped lines after a slow render or an inactive tab.
      if(Number.isFinite(rate)) this.credit+=Math.min(elapsed,slow?2000:100)*rate/1000;
      const count=Number.isFinite(rate)?Math.min(slow?1:Infinity,Math.floor(this.credit)):Infinity;
      if(count){
        this.credit=slow?0:this.credit-count;
        this.advance(count,performance.now()+(rate===Infinity?18:10));
        if(slow || now>=this.nextRender){
          this.render();
          this.nextRender=now+(rate>3000?this.renderDelay:0);
        }
      }
      if(this.running) this.id=requestAnimationFrame(this.frame);
    }
  }
  STC.playback={Player,set,preset,bind,get speed(){return speed;}};
})(globalThis.STC);
