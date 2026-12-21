/* Crease platform layer for the standalone app (PWA / Android).
   Gives the app the same small interface it used inside Claude:
   AI coach (via /api/coach), on-phone photo storage, voice typing,
   read-aloud and file downloads. All athlete data stays on the phone. */
(function(){
 const LSK='crease.v1',CODEK='crease.code';
 const profile=()=>{try{return JSON.parse(localStorage.getItem(LSK)||'{}').profile||{}}catch(e){return {}}};
 const langTag=()=>({Hindi:'hi-IN',Marathi:'mr-IN',Tamil:'ta-IN',Bengali:'bn-IN',Telugu:'te-IN',Kannada:'kn-IN',Malayalam:'ml-IN',Gujarati:'gu-IN',Punjabi:'pa-IN'}[profile().lang]||'en-IN');

 /* ---------- photo storage (IndexedDB) ---------- */
 let dbp=null;
 const idb=()=>dbp=dbp||new Promise((ok,no)=>{const r=indexedDB.open('crease',1);r.onupgradeneeded=()=>r.result.createObjectStore('assets');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
 const tx=async(mode,fn)=>{const d=await idb();return new Promise((ok,no)=>{const t=d.transaction('assets',mode),s=t.objectStore('assets');const r=fn(s);t.oncomplete=()=>ok(r&&r.result);t.onerror=()=>no(t.error)})};
 const urls={};
 const assets={
  upload:async blob=>{const id='a'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);await tx('readwrite',s=>s.put(blob,id));return {id,url:URL.createObjectURL(blob),sizeBytes:blob.size,contentType:blob.type}},
  get:id=>tx('readonly',s=>s.get(id)),
  all:async()=>{const d=await idb();return new Promise((ok,no)=>{const out={},t=d.transaction('assets'),c=t.objectStore('assets').openCursor();c.onsuccess=()=>{const x=c.result;if(x){out[x.key]=x.value;x.continue()}else ok(out)};c.onerror=()=>no(c.error)})},
  delete:id=>tx('readwrite',s=>s.delete(id))
 };
 window.__assetURL=async id=>{if(urls[id])return urls[id];const b=await assets.get(id);return b?urls[id]=URL.createObjectURL(b):''};

 /* ---------- AI coach ---------- */
 const toDataURL=b=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(b)});
 async function call(input,opts={},json=false){
  const code=localStorage.getItem(CODEK)||'';
  if(!navigator.onLine)throw {code:'offline',message:'You are offline. The coach needs internet. Your logs are saved.'};
  const images=opts.images?.length?await Promise.all(opts.images.slice(0,4).map(toDataURL)):[];
  let r;
  try{r=await fetch('/api/coach',{method:'POST',headers:{'Content-Type':'application/json','x-crease-code':code},body:JSON.stringify({input,images,json})})}
  catch(e){throw {code:'offline',message:'Could not reach the coach. Check your internet.'}}
  if(r.status===401)throw {code:'no_code',message:'Add your app code in Profile to use the coach.'};
  if(r.status===429)throw {code:'rate_limited',message:'The coach is busy. Try again in a minute.'};
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw {code:'error',message:'The coach could not answer right now. Try again.'};
  const text=d.text||'';
  if(opts.onText)opts.onText({text,delta:text});
  if(!json)return {text,truncated:false};
  const m=text.replace(/```(json)?/g,'').trim();const a=m.indexOf('{'),b=m.lastIndexOf('}');
  try{return JSON.parse(m.slice(a,b+1))}catch(e){throw {code:'error',message:'The coach answer was unclear. Try again.'}}
 }
 const sample=(input,opts)=>call(typeof input==='string'?input:input.map(m=>`${m.role}: ${m.content}`).join('\n\n'),opts,false);
 sample.json=(input,opts)=>call(input,opts,true);
 sample.limits=async()=>({images:true,webSearch:false});

 /* ---------- voice typing ---------- */
 const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
 let dictation=null;
 if(SR){
  const cb={p:[],f:[],s:[]};let rec=null;
  dictation={
   onPartial:f=>cb.p.push(f),onFinal:f=>cb.f.push(f),onState:f=>cb.s.push(f),
   start(){return new Promise((ok,no)=>{try{
    rec=new SR();rec.lang=langTag();rec.interimResults=true;rec.continuous=true;
    rec.onstart=()=>{cb.s.forEach(f=>f({state:'listening'}));ok()};
    rec.onresult=e=>{let interim='';for(let i=e.resultIndex;i<e.results.length;i++){const t=e.results[i][0].transcript;if(e.results[i].isFinal)cb.f.forEach(f=>f({text:t.trim()}));else interim+=t}if(interim)cb.p.forEach(f=>f({text:interim.trim()}))};
    rec.onerror=e=>{cb.s.forEach(f=>f({state:'idle',reason:e.error}));if(e.error==='not-allowed')no({code:'not_granted'})};
    rec.onend=()=>cb.s.forEach(f=>f({state:'idle',reason:'stopped'}));
    rec.start();
   }catch(e){no({code:'unavailable'})}})},
   stop:async()=>{try{rec&&rec.stop()}catch(e){}}
  };
 }

 /* ---------- read aloud ---------- */
 let tts=null;
 if('speechSynthesis' in window){
  const cbs=[];const st=s=>cbs.forEach(f=>f({state:s}));
  tts={
   onState:f=>cbs.push(f),
   stop:()=>{speechSynthesis.cancel();st('idle')},
   speak:text=>new Promise((ok,no)=>{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(String(text));
    const hi=/[\u0900-\u097F]/.test(text);u.lang=hi?'hi-IN':langTag();
    const v=speechSynthesis.getVoices().find(v=>v.lang===u.lang)||speechSynthesis.getVoices().find(v=>v.lang.startsWith(u.lang.slice(0,2)));if(v)u.voice=v;
    u.rate=.95;u.onstart=()=>st('speaking');u.onend=()=>{st('idle');ok()};u.onerror=()=>{st('idle');ok()};speechSynthesis.speak(u)})
  };
 }

 /* ---------- downloads ---------- */
 const downloads={save:async({filename,data})=>{const b=data instanceof Blob?data:new Blob([data]);const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),30000);return {status:'saved'}}};

 const caps={sample,assets,dictation,tts,downloads};
 window.claude={use:async n=>caps[n]||null};

 /* ---------- backup / restore ---------- */
 window.__backup=async()=>{
  const raw=localStorage.getItem(LSK)||'{}';const all=await assets.all().catch(()=>({}));const files={};
  for(const k in all)files[k]=await toDataURL(all[k]);
  const d=new Date(),n=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  await downloads.save({filename:`crease-backup-${n}.json`,data:new Blob([JSON.stringify({app:'crease',v:1,data:JSON.parse(raw),files})],{type:'application/json'})});
 };
 window.__restore=async file=>{
  const o=JSON.parse(await file.text());if(o.app!=='crease'||!o.data)throw new Error('Not a Crease backup');
  for(const k in (o.files||{})){const b=await (await fetch(o.files[k])).blob();await tx('readwrite',s=>s.put(b,k))}
  localStorage.setItem(LSK,JSON.stringify(o.data));location.reload();
 };
 window.__getCode=()=>localStorage.getItem(CODEK)||'';
 window.__setCode=c=>{try{localStorage.setItem(CODEK,(c||'').trim())}catch(e){}};

 /* ---------- install + offline ---------- */
 window.__install=null;
 addEventListener('beforeinstallprompt',e=>{e.preventDefault();window.__install=e;dispatchEvent(new Event('crease:install'))});
 if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
 if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{});
})();
