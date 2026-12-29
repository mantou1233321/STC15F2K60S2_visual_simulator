// Read Keil projects locally. Never run project hooks or extract files to disk.
(function(STC) {
  'use strict';
  const max=16*1024*1024;
  function decode(bytes,utf=true) {
    if (utf) try { return new TextDecoder('utf-8',{fatal:true}).decode(bytes); } catch {}
    return new TextDecoder('gb18030').decode(bytes);
  }
  const path=s=>s.replace(/\\/g,'/').split('/').reduce((a,p)=>{
    if(p==='..') { if(!a.length) throw Error('路径超出工程目录'); a.pop(); }
    else if(p && p!=='.') a.push(p);
    return a;
  },[]).join('/');
  const base=s=>s.split('/').pop();
  const dir=s=>s.slice(0,s.lastIndexOf('/')+1);
  const key=s=>path(s).toLowerCase();
  const wanted=/\.(?:uvprojx?|a51|asm|inc|hex|ihx|h)$/i;
  async function unzip(file,add) {
    if(file.size>64*1024*1024) throw Error('ZIP 超过 64 MB');
    const data=new Uint8Array(await file.arrayBuffer()), view=new DataView(data.buffer);
    const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
    let end=data.length-22;
    while(end>=0 && data.length-end<=65557 && u32(end)!==0x06054b50) end--;
    if(end<0 || data.length-end>65557 || u16(end+10)>4096) throw Error('ZIP 格式错误或文件过多');
    let pos=u32(end+16), total=0;
    for(let i=0;i<u16(end+10);i++){
      if(u32(pos)!==0x02014b50) throw Error('ZIP 目录错误');
      const checksum=u32(pos+16), flags=u16(pos+8), method=u16(pos+10), len=u32(pos+20), size=u32(pos+24), local=u32(pos+42);
      const name=decode(data.subarray(pos+46,pos+46+u16(pos+28)),!!(flags&2048));
      pos+=46+u16(pos+28)+u16(pos+30)+u16(pos+32);
      if(!wanted.test(name) || name.includes('__MACOSX/')) continue;
      if((flags&1) || ![0,8].includes(method) || u32(local)!==0x04034b50) throw Error('请选择未加密的普通 ZIP');
      if((total+=size)>max) throw Error('源码总大小超过 16 MB');
      const start=local+30+u16(local+26)+u16(local+28);
      let bytes=data.subarray(start,start+len);
      if(method===8){
        const dest=new Uint8Array(size);
        const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        let n=0;
        for(;;){
          const {done,value}=await reader.read();
          if(done) break;
          if(n+value.length>size){await reader.cancel();throw Error('ZIP 数据长度错误');}
          dest.set(value,n); n+=value.length;
        }
        bytes=dest.subarray(0,n);
      }
      if(bytes.length!==size) throw Error('ZIP 文件不完整');
      let crc=-1;
      for(const b of bytes){
        crc^=b;
        for(let j=0;j<8;j++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
      }
      if((~crc>>>0)!==checksum) throw Error('ZIP 校验失败 '+name);
      add(name,decode(bytes));
    }
  }

  async function read(input) {
    const entries=new Map();
    function add(name,text){
      const k=key(name);
      if(entries.has(k)) throw Error('重复路径 '+name);
      entries.set(k,{name:path(name),text});
    }
    if(input.length===1 && /\.zip$/i.test(input[0].name)) await unzip(input[0],add);
    else {
      let total=0;
      for(const f of input) if(wanted.test(f.name)){
        if((total+=f.size)>max) throw Error('源码总大小超过 16 MB');
        add(f.webkitRelativePath||f.name,decode(await f.arrayBuffer()));
      }
    }
    const projects=[...entries.keys()].filter(k=>/\.uvprojx?$/.test(k));
    const names=new Set(projects.map(k=>k.replace(/x$/,'')));
    if(names.size!==1) throw Error('请选择只含一个 Keil 工程的 ZIP 或文件夹（.uvproj / .uvprojx）');
    const file=entries.get(projects.find(k=>k.endsWith('x'))||projects[0]);
    if(/<!DOCTYPE/i.test(file.text)) throw Error('不支持带 DTD 的工程');
    const xml=new DOMParser().parseFromString(file.text,'application/xml');
    const targets=[...xml.querySelectorAll('Targets > Target')];
    const text=(el,sel)=>el.querySelector(sel)?.textContent.trim()||'';
    if(!targets.length || xml.querySelector('parsererror')) throw Error('无法解析 Keil 工程');
    const t=targets.length===1?targets[0]:targets[Number(prompt(targets.map((v,i)=>(i+1)+' · '+text(v,'TargetName')).join('\n')+'\n选择目标编号','1'))-1];
    if(!t) throw Error('未选择构建目标');
    const device=text(t,'Device'), clock=Number(/CLOCK\((\d+)\)/i.exec(text(t,'Cpu'))?.[1])||12000000;
    if(!/^(STC15|IAP15|AT89|805[12]|80C5[12])/i.test(device) && !/MODP2|8051/i.test(text(t,'Cpu'))) throw Error('仅支持 8051 系列工程');
    const root=dir(file.name), files=[], seen=new Map(), dirs=[root];
    for(const tag of t.querySelectorAll('IncludePath')) for(const v of tag.textContent.split(';')) if(v.trim()) dirs.push(root+v.trim()+'/');
    const lookup=(rel,paths)=>{
      for(const d of paths){
        const found=entries.get(key(d+rel));
        if(found) return found;
      }
    };
    function append(f,excluded){
      const name=base(f.name), id=name.toLowerCase();
      if(seen.has(id)){
        if(seen.get(id)!==f) throw Error('不同目录有同名文件 '+name);
        return;
      }
      seen.set(id,f);
      files.push({name,source:f.text,...(excluded?{excluded:true}:{})});
    }
    let unsupported=false;
    for(const group of t.querySelectorAll('Groups > Group')){
      const enabled=text(group,'GroupOption IncludeInBuild')!=='0';
      for(const node of group.querySelectorAll('Files > File')){
        const rel=text(node,'FilePath'), option=text(node,'FileOption IncludeInBuild');
        const excluded=option==='0'||(!enabled && option!=='1');
        if(!/\.(asm|a51|inc)$/i.test(rel)){
          if(!excluded && /\.(c|cpp|obj|lib)$/i.test(rel)) unsupported=true;
          continue;
        }
        const f=lookup(rel,[root]);
        if(f) append(f,excluded);
        else if(!excluded) throw Error('缺少工程文件 '+rel+'，请导入包含源码的 ZIP 或文件夹');
      }
    }
    const output=text(t,'OutputName').toLowerCase().replace(/\.hex$/,'');
    const hex=[...entries.values()].filter(f=>base(f.name).toLowerCase()===output+'.hex');
    if(unsupported || !files.some(f=>!f.excluded && /\.(asm|a51)$/i.test(f.name))){
      if(hex.length!==1) throw Error('此目标需要 Keil 编译。请在工程中附上同名 HEX');
      STC.keil.importHex(hex[0].text);
      return {source:hex[0].text,name:base(hex[0].name),clock,device};
    }
    for(const f of files){
      for(const match of f.source.matchAll(/^\s*\$?INCLUDE\s*\(?\s*["']?([^"'\s;)]+)["']?/gim)){
        const inc=lookup(match[1],[dir(seen.get(f.name.toLowerCase()).name),...dirs]);
        if(inc) append(inc,true);
      }
    }
    const source={files,target:{device,clock}};
    const result=STC.keil.compile(source);
    let comparison='';
    if(result.ok && hex.length===1){
      const ref=STC.keil.importHex(hex[0].text);
      comparison=ref.used.every((v,i)=>v===result.used[i] && ref.rom[i]===result.rom[i])?'与随包 HEX 一致':'与随包 HEX 不同，使用源码构建结果';
    }
    return {source,clock,device,comparison,active:files.findIndex(f=>!f.excluded && /\.(asm|a51)$/i.test(f.name))};
  }
  STC.readKeilProject=read;
})(STC);
