(function (STC) {
  'use strict';
  const $=id=>document.getElementById(id);
  const editor=$('source');
  const demo=[
    {name:'main.a51',source:'NAME MAIN\nEXTRN CODE (TOGGLE_LED)\nCSEG AT 0000H\n    LJMP START\nAPP SEGMENT CODE\nRSEG APP\nSTART:\n    LCALL TOGGLE_LED\n    SJMP START\nEND'},
    {name:'led.a51',source:'NAME LED\n$INCLUDE (board.inc)\nPUBLIC TOGGLE_LED\nDRIVER SEGMENT CODE\nRSEG DRIVER\nTOGGLE_LED:\n    CPL LED_PIN\n    RET\nEND'},
    {name:'board.inc',source:'; 接到 P1.0 的 LED\nLED_PIN BIT P1.0'}
  ];
  function create({updateGutter,build,notify,clear}) {
    let files=null, index=0, generation=0;
    function modified() {
      if (!files) return;
      $('asmStatus').textContent='工程已修改 · 待构建';
      $('asmStatus').className='status status-run';
      $('msgBox').querySelector('pre')?.remove();
    }
    editor.addEventListener('input',modified);
    function sync() { if (files) files[index].source=editor.value; }
    function snapshot() {
      sync();
      return files ? {files:files.map(f=>({...f}))} : editor.value;
    }
    function show(i) {
      index=i;
      const multi=!!files;
      $('moduleTools').hidden=$('moduleTabs').hidden=!multi;
      $('openKeil').hidden=multi;
      $('saveA51').textContent=multi?'保存当前文件':'保存 A51';
      $('saveHex').title=multi?'构建全部模块并导出一个 HEX':'从编辑区重新生成 Intel HEX';
      $('editorTitle').textContent=multi?'源码工程':'汇编源程序';
      $('btnAsm').textContent=multi?'构建并载入':'汇编并载入';
      $('projectMode').textContent=multi?'转单文件':'多文件工程';
      $('moduleTabs').replaceChildren();
      if (multi) {
        files.forEach((f,n)=>{
          const tab=document.createElement('button');
          tab.textContent=f.name;
          if (n===i) tab.setAttribute('aria-current','page');
          tab.onclick=()=>{ sync(); show(n); };
          $('moduleTabs').append(tab);
        });
        const tab=$('moduleTabs').children[i];
        $('moduleTabs').scrollLeft=Math.max(0,tab.offsetLeft-$('moduleTabs').offsetLeft-40);
        editor.value=files[i].source;
      }
      editor.setSelectionRange(0,0);
      editor.scrollTop=0;
      updateGutter();
    }
    function load(source,active=0) {
      generation++;
      if (typeof source==='string') {
        files=null;
        editor.value=source;
      } else {
        STC.linker.validate(source);
        files=source.files.map(({name,source})=>({name,source}));
      }
      show(Number.isInteger(active) && files?.[active]?active:0);
    }
    function locate(file,line) {
      if (!files) return;
      const i=files.findIndex(f=>f.name===file);
      if (i<0) return;
      sync(); show(i);
      const lines=editor.value.split('\n');
      const start=lines.slice(0,line-1).reduce((n,s)=>n+s.length+1,0);
      editor.focus();
      editor.setSelectionRange(start,start+(lines[line-1]?.length||0));
      editor.scrollTop=Math.max(0,(line-4)*21);
    }
    function replace(next,i=0) {
      try { load({files:next},i); modified(); }
      catch(e) { notify(e.message,'err'); }
    }
    $('projectMode').onclick=()=>{
      if (files) {
        if (/\.inc$/i.test(files[index].name)) return notify('请先选择要保留的 A51 或 ASM 文件。','warn');
        if (files.length>1 && !confirm('仅保留当前文件，其他文件将退出工程。请先保存工程。继续吗？')) return;
        load(editor.value);
      } else {
        if (/^\s*:/.test(editor.value)) return notify('HEX 没有源码，请先打开 A51 文件。','warn');
        replace([{name:'main.a51',source:editor.value}]);
      }
      clear();
    };
    $('moduleDemo').onclick=()=>{
      if (!confirm('用多文件示例替换当前源码工程并载入？请先保存修改。')) return;
      replace(demo);
      build();
    };
    function editName(add) {
      sync();
      const name=prompt('文件名（.a51 / .asm / .inc）',add?'module'+files.length+'.a51':files[index].name)?.trim();
      if (!name) return;
      const next=files.slice();
      const i=add?next.length:index;
      next[i]={name,source:add?'':files[i].source};
      replace(next,i);
    }
    $('moduleNew').onclick=()=>editName(true);
    $('moduleRename').onclick=()=>editName(false);
    $('moduleRemove').onclick=()=>{
      if (!confirm('从工程移除 '+files[index].name+'？')) return;
      replace(files.filter((_,n)=>n!==index),Math.max(0,index-1));
    };
    $('moduleImport').onclick=()=>$('modulePicker').click();
    $('modulePicker').onchange=async function () {
      const picked=Array.from(this.files);
      this.value='';
      const token=generation;
      if (!picked.length) return;
      try {
        const incoming=await Promise.all(picked.map(async f=>{
          const bytes=await f.arrayBuffer();
          let source;
          try { source=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
          catch { source=new TextDecoder('gb18030',{fatal:true}).decode(bytes); }
          return {name:f.name,source};
        }));
        if (token!==generation) return;
        if (incoming.length===1 && /\.json$/i.test(incoming[0].name)) {
          const project=JSON.parse(incoming[0].source);
          STC.linker.validate(project);
          if (confirm('用此源码工程替换当前所有文件？')) { load(project); clear(); modified(); }
          return;
        }
        sync();
        const next=files.slice();
        for (const f of incoming) {
          const n=next.findIndex(x=>x.name.toUpperCase()===f.name.toUpperCase());
          if (n>=0 && !confirm('覆盖工程中的 '+f.name+'？')) return;
          next[n<0?next.length:n]=f;
        }
        replace(next,next.findIndex(f=>f.name===incoming[0].name));
      } catch(e) { notify(e.message,'err'); }
    };
    $('moduleSave').onclick=()=>{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot(),null,2)],{type:'application/json'}));
      a.download='source-project.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    };
    $('moduleMap').onclick=()=>{
      clear();
      try {
        const r=STC.linker.link(snapshot());
        if (!r.ok) return notify(r.errors.map(e=>e.file+':'+e.line+' '+e.msg).join(' · '),'err');
        const pre=document.createElement('pre');
        pre.textContent=r.map;
        $('msgBox').append(pre);
      } catch(e) { notify(e.message,'err'); }
    };
    return {snapshot,load,locate,get active(){return index;},get name(){return files?.[index].name;},get generation(){return generation;}};
  }
  STC.createProjectEditor=create;
})(STC);
