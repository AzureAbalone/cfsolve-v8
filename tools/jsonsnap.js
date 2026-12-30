(() => {
  try {
    const protos = [];
    if (globalThis.SubtleCrypto) protos.push(SubtleCrypto.prototype);
    const origFTS = Function.prototype.toString;
    if (!origFTS.__sp) { const sp=function toString(){try{if(this&&this.__origStr)return this.__origStr;}catch{}return origFTS.call(this);}; sp.__sp=1; Function.prototype.toString=sp; }
    for (const proto of protos) {
      const d = Object.getOwnPropertyDescriptor(proto, 'digest'); if (!d || !d.value || d.value.__w) continue;
      const o = d.value;
      const w = function(algo, data) {
        try {
          let text = null;
          if (typeof data === 'string') text = data;
          else {
            const u8 = new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data);
            if (u8.length <= 500) { try { text = new TextDecoder('utf-8', {fatal:true}).decode(u8); } catch {} }
            if (text === null) text = 'BYTES:' + u8.length + ':' + Array.from(u8.slice(0,40)).join(',');
          }
          console.log('__CFLAY__' + JSON.stringify({api:'digest',href:location.href.slice(0,80), algo: String(algo && algo.name || algo), text}));
        } catch {}
        return o.apply(this, arguments);
      };
      w.__origStr = origFTS.call(o); w.__w=1;
      Object.defineProperty(proto, 'digest', {...d, value:w});
    }
  } catch(e) { try{ console.log('__CFLAY__'+JSON.stringify({api:'digesterr',error:String(e)})); }catch{} }
})();
