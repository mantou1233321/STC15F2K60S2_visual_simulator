// A51 source linker. Only explicitly imported names enter another module's symbol table.
(function (STC) {
  'use strict';
  const flash = STC.chip.data.flashBytes;
  const spaces = {CODE:'CSEG', DATA:'DSEG', IDATA:'ISEG', XDATA:'XSEG', BIT:'BSEG'};
  const limits = {CSEG:flash, DSEG:128, ISEG:256, XSEG:65536, BSEG:128};
  const types = Object.fromEntries(Object.entries(spaces).map(([k,v])=>[v,k]));
  const ident = /^[A-Z_?][A-Z0-9_?]*$/;
  const hex = n => n.toString(16).toUpperCase().padStart(4,'0')+'H';
  // Textareas normalize Windows line endings even when the user only inspects the code.
  // Project property order is immaterial, but module order affects linking.
  function same(a,b) {
    if (a===b) return true;
    if (typeof a==='string' && typeof b==='string') return a.replace(/\r\n?/g,'\n')===b.replace(/\r\n?/g,'\n');
    if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) return false;
    const keys=Object.keys(a);
    return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && same(a[k],b[k]));
  }
  function validate(project) {
    const files = project?.files;
    if (!Array.isArray(files) || !files.length || files.length>64) throw Error('工程需要 1～64 个文件');
    const names = new Set();
    for (const f of files) {
      if (typeof f?.name!=='string' || !/^[^/\\:*?"<>|\x00-\x1f]+\.(a51|asm|inc)$/i.test(f.name) ||
          typeof f.source!=='string' || f.source.includes('\0')) throw Error('工程仅支持 A51、ASM、INC 文本文件');
      const key=f.name.toUpperCase();
      if (names.has(key)) throw Error('文件名重复 '+f.name);
      names.add(key);
    }
    if (!files.some(f=>!f.excluded && ! /\.inc$/i.test(f.name))) throw Error('至少保留一个 A51 或 ASM 模块');
  }

  function link(project) {
    validate(project);
    const files=new Map(project.files.map(f=>[f.name.toUpperCase(),f]));
    const errors=[], warnings=[], hints=[], exports=new Map(), modules=[];
    const fail=(at,msg)=>errors.push({file:at.file,line:at.line,msg});
    const failed=()=>({ok:false,errors,warnings,hints});
    const externalType=/^(CODE|DATA|IDATA|XDATA|BIT|NUMBER)\s*\(([^()]+)\)\s*(?:,\s*|$)/;
    for (const file of files.values()) {
      if (file.excluded || /\.inc$/i.test(file.name)) continue;
      const m={file:file.name,lines:[],imports:new Map(),defs:new Map(),sections:new Map(),base:0};
      modules.push(m);
      const stack=new Set();
      const constants=Object.create(null);
      function condition(expr) {
        return STC.assembler.evaluate(expr,{symbols:constants,addr:0,allowUnknown:false});
      }
      let expanded=0;
      function expand(f) {
        stack.add(f);
        const branches=[];
        let active=true;
        for (const [i,raw] of f.source.split(/\r\n?|\n/).entries()) {
          if (++expanded>50000) throw Error('展开后模块过大，请检查 INCLUDE');
          const at={file:f.name,line:i+1};
          const o=STC.assembler.parseLine(raw,i+1);
          if(o.op==='IF'){
            const b={parent:active,taken:false};
            branches.push(b);
            try { b.taken=active && !!condition(o.operands[0]); }
            catch(e){ fail(at,'IF 需要已定义常量 '+e.message); }
            active=b.taken;
            continue;
          }
          if(o.op==='ELSE' || o.op==='ENDIF'){
            const b=branches[branches.length-1];
            if(!b || (b.otherwise && o.op==='ELSE')) fail(at,'条件汇编不匹配 '+o.op);
            else if(o.op==='ENDIF') active=branches.pop().parent;
            else { b.otherwise=true; active=b.parent && !b.taken; }
            continue;
          }
          if(!active) continue;
          if(o.op==='EQU' || o.op==='SET'){
            try { constants[o.label.toUpperCase()]={value:condition(o.operands[0])}; }
            catch { /* Forward references remain for the assembler. */ }
          }
          if (o.op==='INCLUDE' || o.op==='$INCLUDE') {
            const name=(o.operands[0]||'').replace(/^["']|["']$/g,'').toUpperCase();
            const inc=files.get(name.split(/[\\/]/).pop());
            if (inc) {
              if (stack.has(inc)) fail(at,'循环包含 '+name);
              else if (expand(inc)) break;
              continue;
            }
          }
          const row={...at,raw,op:o.op};
          m.lines.push(row);
          if (o.op==='END') { stack.delete(f); return true; }
          if (o.label) {
            const key=o.label.toUpperCase();
            if (m.defs.has(key) && o.op!=='SET') fail(at,'重复定义 '+key);
            m.defs.set(key,at);
          }
          const text=o.text.toUpperCase();
          const section=/^([A-Z_?][\w?]*)\s+SEGMENT\s+(CODE|DATA|BIT|IDATA|XDATA)$/.exec(text);
          if (section) {
            if (m.sections.has(section[1])) fail(at,'重复声明段 '+section[1]);
            m.sections.set(section[1],{name:section[1],space:spaces[section[2]],base:0});
            row.raw='';
          } else if (o.op==='RSEG') {
            row.target=o.operands.join(',').toUpperCase();
          } else if (o.op==='PUBLIC') {
            row.raw='';
            if (!o.operands.length) fail(at,'PUBLIC 缺少符号');
            for (const item of o.operands) {
              const key=item.toUpperCase();
              if (!ident.test(key)) fail(at,'无效的 PUBLIC 符号 '+key);
              else if (exports.has(key)) fail(at,'重复导出 '+key+'，已在 '+exports.get(key).file+' 声明');
              else exports.set(key,{...at,m,value:0});
            }
          } else if (o.op==='EXTRN') {
            row.raw='';
            let rest=text.slice(5).trim();
            do {
              const match=externalType.exec(rest);
              if (!match) { fail(at,'请使用 EXTRN CODE (符号名) 等声明'); break; }
              for (const key of match[2].split(',').map(x=>x.trim())) {
                if (!ident.test(key) || m.imports.has(key)) fail(at,'无效或重复的 EXTRN 符号 '+key);
                else m.imports.set(key,{...at,type:match[1]});
              }
              rest=rest.slice(match[0].length);
            } while(rest);
          }
        }
        if(branches.length) fail({file:f.name,line:1},'IF 缺少 ENDIF');
        stack.delete(f);
        return false;
      }
      expand(file);
      for (const row of m.lines) if (row.op==='RSEG') {
        row.section=m.sections.get(row.target);
        if (!row.section) fail(row,'未声明段 '+row.target);
      }
    }
    for (const [key,e] of exports) if (!e.m.defs.has(key)) fail(e,'PUBLIC 未定义 '+key);
    for (const m of modules) for (const [key,at] of m.imports) {
      if (!exports.has(key)) fail(at,'未解析的外部符号 '+key);
      if (m.defs.has(key)) fail(at,'外部符号与本地定义冲突 '+key);
    }
    if (errors.length) return failed();

    // Re-encode after placement so relative branches, HIGH/LOW and page calls use final addresses.
    let stable=false, regions;
    for (let pass=0; pass<modules.length+6 && !stable; pass++) {
      stable=true;
      const update=(obj,key,v)=>{ if (obj[key]!==v) { obj[key]=v; stable=false; } };
      regions=[];
      const reloc=[];
      for (const m of modules) {
        const externals=Object.create(null);
        for (const [name] of m.imports) externals[name]={name,value:exports.get(name).value,kind:'EXTRN',line:0};
        const src=m.lines.map(r=>r.section ? r.section.space+' AT '+(r.section.base+(r.offset||0)) : r.raw).join('\n');
        const result=STC.assembler.assemble(src,{module:true,externals,startAddr:m.base,maxAddr:flash-1});
        m.result=result;
        for (const s of result.symbols) {
          const e=exports.get(s.name.toUpperCase());
          if (e?.m!==m) continue;
          update(e,'value',s.value);
          e.type=s.kind==='LABEL'?types[result.lines[s.line-1].segment]:s.kind==='EQU'?'NUMBER':s.kind;
        }
        m.space='CSEG'; m.name='DEFAULT';
        for (const sec of [m,...m.sections.values()]) sec.size=0;
        let section=m, absoluteCode=false;
        for (const [i,o] of result.lines.entries()) {
          const row=m.lines[i];
          if (!row) continue;
          if ((o.op==='ORG' && o.segment==='CSEG') || (o.op==='CSEG' && o.operands.length) ||
              row.section?.space==='CSEG') absoluteCode=true;
          if (row.section) {
            section=row.section;
            update(row,'offset',section.size);
          } else if (o.op==='CSEG' && !o.operands.length && !absoluteCode) {
            section=m;
          } else if (o.op==='ORG' || Object.hasOwn(limits,o.op)) {
            section=null;
          } else if (o.len) {
            if (section) {
              if (!section.size) section.at=row;
              section.size+=o.len;
            } else regions.push({space:o.segment,base:o.addr,size:o.len,at:row,name:'ABS'});
          }
        }
        for (const sec of [m,...m.sections.values()]) if (sec.size) reloc.push(sec);
      }
      // Fixed addresses take priority. Keep register banks and bit-addressable RAM free by default.
      const pools={CSEG:[],RAM:[],XSEG:[]};
      function reserve(r) {
        const bit=r.space==='BSEG';
        const start=bit?256+r.base:r.base*(r.space==='DSEG'||r.space==='ISEG'?8:1);
        const end=start+r.size*(r.space==='DSEG'||r.space==='ISEG'?8:1);
        const pool=pools[r.space]||pools.RAM;
        const last=pool[pool.length-1];
        if (last && last.end===start) last.end=end;
        else pool.push({start,end,at:r.at});
      }
      for (const r of regions) reserve(r);
      for (const r of reloc) {
        const scale=['DSEG','ISEG'].includes(r.space)?8:1;
        const offset=r.space==='BSEG'?256:0;
        let pos=({DSEG:48,ISEG:128}[r.space]||0)*scale+offset;
        const pool=pools[r.space]||pools.RAM;
        for (const item of pool.sort((a,b)=>a.start-b.start)) {
          if (pos+r.size*scale<=item.start) break;
          pos=Math.max(pos,Math.ceil(item.end/scale)*scale);
        }
        update(r,'base',(pos-offset)/scale);
        reserve(r);
      }
      if (stable) {
        for (const pool of Object.values(pools)) {
          pool.sort((a,b)=>a.start-b.start);
          for (let i=1;i<pool.length;i++) {
            const prev=pool[i-1];
            if (prev.end>pool[i].start) fail(pool[i].at,'地址重叠，与 '+prev.at.file+':'+prev.at.line+' 冲突');
          }
        }
        regions.push(...reloc);
      }
    }
    if (!stable) fail({file:modules[0].file,line:1},'段地址或外部符号未收敛，请检查循环依赖');
    for (const r of regions) if (r.base+r.size>limits[r.space]) fail(r.at,r.space+' 段超出地址范围');
    const out={errors,warnings,hints,rom:new Uint8Array(65536).fill(255),used:new Uint8Array(65536),
      blockMap:Array(256).fill(0),listing:[],symbols:[],startAddr:65536,endAddr:-1,codeBytes:0};
    for (const m of modules) {
      for (const [key,at] of m.imports) if (exports.get(key).type!==at.type)
        fail(at,key+' 类型不匹配，导出类型为 '+exports.get(key).type);
      const locate=item=>{
        const row=m.lines[item.line-1];
        return {...item,file:row?.file||m.file,line:row?.line||1};
      };
      const result=m.result;
      for (const key of ['errors','warnings','hints','listing','symbols']) {
        for (const item of result[key]) if (item.kind!=='EXTRN') out[key].push(locate(item));
      }
      for (let a=result.startAddr;a<=result.endAddr;a++) if (result.used[a]) {
        if (out.used[a]) {
          if (!errors.length) fail({file:m.file,line:1},'Flash 地址重叠 '+hex(a));
          continue;
        }
        out.rom[a]=result.rom[a]; out.used[a]=1; out.blockMap[a>>8]++; out.codeBytes++;
        out.startAddr=Math.min(out.startAddr,a); out.endAddr=Math.max(out.endAddr,a);
      }
    }
    out.listing.sort((a,b)=>(a.addr??65536)-(b.addr??65536));
    out.entry=out.listing.find(x=>x.kind==='instr')?.addr??0;
    if (!out.codeBytes) fail({file:modules[0].file,line:1},'工程没有可链接的代码');
    if (out.entry) hints.push({file:modules[0].file,line:1,msg:'复位从 0000H 开始，请检查入口跳转'});
    const clock=project.target?.clock;
    out.hz=Number.isFinite(clock) && clock>=1000 && clock<=100000000?clock:12000000;
    out.ok=!errors.length;
    out.map=['段地址    长度   类型   模块 / 段',...regions.map(r=>
      hex(r.base)+'  '+hex(r.size)+'  '+types[r.space]+'  '+r.at.file+' / '+r.name),
      '', 'PUBLIC 符号', ...Array.from(exports,([name,e])=>hex(e.value)+'  '+e.type+'  '+name+'  '+e.m.file)].join('\n');
    return out;
  }
  STC.linker={link,validate,same};
})(STC);
