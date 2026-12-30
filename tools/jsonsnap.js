(() => { if (window !== top) return; const NAMES = ["monospace", "Cambria Math", "Lucida Console", "Segoe UI Emoji", "Segoe Fluent Icons", "Nirmala UI", "Leelawadee UI", "HoloLens MDL2 Assets", "Bahnschrift", "Aldhabi", "Gadugi", "Myanmar Text", "Javanese Text", "Ink Free", "Apple Symbols", "Skia", "Geneva", "Luminari", "PingFang HK Light", "Galvji", "InaiMathi Bold", "Arimo", "Ubuntu", "Ubuntu Sans", "Ubuntu Sans Mono", "Cousine", "Tinos", "DejaVu Sans", "Liberation Sans", "Cantarell", "Adwaita Sans", "Adwaita Mono", "Droid Sans Mono", "Cutive Mono", "Dancing Script", "MS Outlook", "ZWAdobeF", "Liberation Mono", "OpenSymbol", "Source Code Pro", "FreeMono", "FreeSans", "FreeSerif", "IPAGothic", "KacstOne", "Loma", "Unifont", "WenQuanYi Zen Hei", "Noto Color Emoji", "Noto Sans", "Noto Serif", "Noto Sans Mono", "Jomolhari", "Caladea", "Carlito", "Arial", "Verdana", "Times New Roman", "Georgia", "Courier New", "Segoe UI", "Helvetica", "Tahoma", "Trebuchet MS", "Impact"];

setTimeout(async () => {
 try {
  const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map(b => b.toString(16).padStart(2,'0')).join('');
  const loaded=[]; const failed=[]; const details={};
  for (let i=0;i<NAMES.length;i++) {
   const family=NAMES[i];
   try {
    const face = new FontFace('CFProbe'+i, 'local("'+family.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'")');
    await face.load();
    loaded.push(family); details[family]=face.status;
   } catch(e) { failed.push(family); details[family]='ERR:'+String(e).slice(0,30); }
  }
  loaded.sort();
  const joined=loaded.join('|');
  console.log('__CFLAY__'+JSON.stringify({api:'fontlocal', loaded, failed, hash:await sha(joined), joined, details}));
 } catch(e) { console.log('__CFLAY__'+JSON.stringify({api:'fontlocal', error:String(e)})); }
}, 1500);
})();
