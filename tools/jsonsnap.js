(() => {
  const roots = globalThis.__roots || (globalThis.__roots = []);
  const origFTS = Function.prototype.toString;
  try { if (!origFTS.__cfSpoof) { const spoof=function toString(){try{if(this&&this.__origStr)return this.__origStr;}catch{}return origFTS.call(this);}; spoof.__cfSpoof=true; Function.prototype.toString=spoof; } } catch {}
  try { const p=Element.prototype,d=Object.getOwnPropertyDescriptor(p,'attachShadow'),o=d.value; if(!o.__w){const w=function(...a){const r=o.apply(this,a);roots.push(r);return r;};w.__origStr=origFTS.call(o);w.__w=1;Object.defineProperty(p,'attachShadow',{...d,value:w});} } catch {}
  function collect(label,obj,out){
    if(!obj)return; let cur=obj; let depth=0; const seen=new Set();
    while(cur && cur!==Object.prototype && depth++<5){
      let names=[]; try{names=Object.getOwnPropertyNames(cur)}catch{}
      for(const n of names){ if(seen.has(n)||n==='constructor')continue; seen.add(n);
        try{ const v=obj[n]; let p=null;
          if(typeof v==='number'){ if(Number.isFinite(v)||isNaN(v)) p=String(v); }
          else if(typeof v==='boolean') p=String(v);
          else if(typeof v==='string' && v.length<=160) p=v;
          else if(v===null) p='null';
          if(p!==null) out[label+'.'+n]=p;
        }catch(e){}
      }
      try{cur=Object.getPrototypeOf(cur)}catch{break}
    }
  }
  const orig=JSON.stringify; if(!orig||orig.__w)return;
  function wrapped(value){let r;try{r=orig.apply(this,arguments)}catch(e){r=undefined}try{
    if(typeof r==='string'&&r.indexOf('closed')>=0&&r.indexOf('attachShadow')>=0){
      const out={}; const cs={};
      const targets={window:globalThis,document,navigator,screen,history,location,performance,html:document.documentElement,head:document.head,body:document.body};
      if(roots[0]){targets.root=roots[0]; targets.host=roots[0].host;}
      for(const [k,o] of Object.entries(targets)){ try{collect(k,o,out)}catch(e){} }
      try{cs.computedLen=getComputedStyle(document.body).length}catch(e){cs.computedLen='ERR'}
      try{out['cs.host.before']=getComputedStyle(targets.host||document.body,'::before').content}catch(e){}
      console.log('__CFLAY__'+orig({api:'snap',str:r.slice(0,220),vals:out,cs}));
    }
  }catch{}return r;}
  wrapped.__w=1; JSON.stringify=wrapped;
})();
