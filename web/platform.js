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
  if(r.status===503)throw {code:'ai_off',message:'The AI coach is switched off for this test. Everything else works.'};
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

 /* ---------- Android app (Capacitor): native share, voice, read-aloud, Health Connect, reminders ---------- */
 const Cap=window.Capacitor,isNative=!!(Cap&&Cap.isNativePlatform&&Cap.isNativePlatform());
 const NP=n=>Cap&&Cap.Plugins&&Cap.Plugins[n];
 if(isNative){
  const b64=b=>toDataURL(b).then(u=>u.slice(u.indexOf(',')+1));
  downloads.save=async({filename,data})=>{
   const b=data instanceof Blob?data:new Blob([data]);
   const w=await NP('Filesystem').writeFile({path:filename,data:await b64(b),directory:'CACHE'});
   try{await NP('Share').share({title:filename,files:[w.uri],dialogTitle:'Send or save'})}catch(e){if(!/cancel/i.test(String(e&&e.message)))throw e}
   return {status:'saved'};
  };
  if(NP('TextToSpeech')){const T=NP('TextToSpeech'),cbs=[];const st=x=>cbs.forEach(f=>f({state:x}));
   tts={onState:f=>cbs.push(f),stop:()=>{T.stop().catch(()=>{});st('idle')},
    speak:async text=>{const hi=/[\u0900-\u097F]/.test(text);st('speaking');try{await T.speak({text:String(text),lang:hi?'hi-IN':langTag(),rate:.95})}finally{st('idle')}}};
  }
  if(NP('SpeechRecognition')){const S=NP('SpeechRecognition'),cb={p:[],f:[],s:[]};let last='',on=false;
   S.addListener('partialResults',d=>{last=(d.matches&&d.matches[0])||'';cb.p.forEach(f=>f({text:last}))});
   S.addListener('listeningState',d=>{if(d.status==='stopped'&&on){on=false;if(last)cb.f.forEach(f=>f({text:last}));last='';cb.s.forEach(f=>f({state:'idle',reason:'stopped'}))}});
   dictation={onPartial:f=>cb.p.push(f),onFinal:f=>cb.f.push(f),onState:f=>cb.s.push(f),
    async start(){const pm=await S.requestPermissions();if(pm.speechRecognition!=='granted')throw {code:'not_granted'};
     last='';on=true;cb.s.forEach(f=>f({state:'listening'}));S.start({language:langTag(),partialResults:true,popup:false,maxResults:1}).catch(()=>{on=false;cb.s.forEach(f=>f({state:'idle'}))})},
    stop:async()=>{try{await S.stop()}catch(e){}}};
  }
 }
 const pad2=n=>String(n).padStart(2,'0'),dkey=d=>`${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`,hm=iso=>{const d=new Date(iso);return pad2(d.getHours())+':'+pad2(d.getMinutes())};
 window.__native={
  isNative,
  async healthStatus(){if(!isNative||!NP('Health'))return 'none';const a=await NP('Health').isAvailable().catch(()=>({available:false}));return a.available?'ok':'missing'},
  openHealthSettings(){return NP('Health')?.openHealthConnectSettings().catch(()=>{})},
  async healthSync(days=14,ask=false){
   const H=NP('Health');if(!H)return {ok:false,msg:'Only in the Android app.'};
   const a=await H.isAvailable().catch(()=>({available:false}));if(!a.available)return {ok:false,missing:true,msg:'Health Connect is not on this phone. Install "Health Connect" from the Play Store, then try again.'};
   const read=['sleep','restingHeartRate','heartRateVariability','steps','heartRate'];
   if(ask){const au=await H.requestAuthorization({read}).catch(()=>null);if(!au||!(au.readAuthorized||[]).includes('sleep'))return {ok:false,msg:'Crease needs sleep access. Open Health Connect and allow it.'}}
   const end=new Date(),start=new Date(end-days*864e5),range={startDate:start.toISOString(),endDate:end.toISOString()},out={},row=d=>out[d]=out[d]||{};
   const sl=await H.readSamples({dataType:'sleep',...range,limit:500,ascending:true}).catch(()=>({samples:[]}));
   const by={};for(const s of sl.samples||[]){const d=dkey(new Date(s.endDate));(by[d]=by[d]||[]).push(s)}
   for(const d in by){const dur=s=>(new Date(s.endDate)-new Date(s.startDate))/6e4;const m=by[d].sort((x,y)=>dur(y)-dur(x))[0];let deep=0,rem=0,awake=0;
    for(const g of m.stages||[]){if(g.stage==='deep')deep+=g.durationMinutes;else if(g.stage==='rem')rem+=g.durationMinutes;else if(g.stage==='awake')awake+=g.durationMinutes}
    const r=row(d);r.sleepH=Math.round((dur(m)-awake)/6)/10;if(deep)r.deepH=Math.round(deep/6)/10;if(rem)r.remH=Math.round(rem/6)/10;r.bed=hm(m.startDate);r.wake=hm(m.endDate)}
   const avgBy=async(t,f)=>{const res=await H.readSamples({dataType:t,...range,limit:1000,ascending:true}).catch(()=>({samples:[]}));const acc={};for(const s of res.samples||[]){const d=dkey(new Date(s.startDate));(acc[d]=acc[d]||[]).push(s.value)}for(const d in acc)row(d)[f]=Math.round(acc[d].reduce((x,y)=>x+y,0)/acc[d].length);return Object.keys(acc).length};
   if(!await avgBy('restingHeartRate','rhr')){const hr=await H.readSamples({dataType:'heartRate',...range,limit:5000,ascending:true}).catch(()=>({samples:[]}));const acc={};
    for(const s of hr.samples||[]){const t=new Date(s.startDate);if(t.getHours()<=7){const d=dkey(t);(acc[d]=acc[d]||[]).push(s.value)}}
    for(const d in acc){const v=acc[d].sort((x,y)=>x-y),lo=v.slice(0,Math.max(1,Math.round(v.length*.1)));row(d).rhr=Math.round(lo.reduce((x,y)=>x+y,0)/lo.length)}}
   await avgBy('heartRateVariability','hrv');
   const st=await H.queryAggregated({dataType:'steps',...range,bucket:'day',aggregation:'sum'}).catch(()=>({samples:[]}));for(const s of st.samples||[])row(dkey(new Date(s.startDate))).steps=Math.round(s.value);
   const n=Object.keys(out).length;return n?{ok:true,days:out,msg:`Synced ${n} days from your band`}:{ok:false,msg:'No data yet. In the NoiseFit app, turn on Health Connect sharing for sleep, heart rate and steps.'};
  },
  async notifPermission(ask=false){const L=NP('LocalNotifications');if(!L)return 'none';let p=await L.checkPermissions();if(p.display!=='granted'&&ask)p=await L.requestPermissions();return p.display},
  async schedule(list){const L=NP('LocalNotifications');if(!L)return 0;if((await L.checkPermissions()).display!=='granted')return 0;
   await L.createChannel({id:'crease',name:'Coach reminders',description:'Check-in, water, sleep and match reminders',importance:4,vibration:true}).catch(()=>{});
   const pend=await L.getPending().catch(()=>({notifications:[]}));const ours=(pend.notifications||[]).filter(n=>n.id>=7000&&n.id<8000);if(ours.length)await L.cancel({notifications:ours.map(n=>({id:n.id}))});
   const now=Date.now()+30000,fut=list.filter(n=>n.at>now).slice(0,48);
   if(fut.length)await L.schedule({notifications:fut.map((n,i)=>({id:7000+i,title:n.title,body:n.body,channelId:'crease',schedule:{at:new Date(n.at),allowWhileIdle:true},extra:{route:n.route||''}}))});
   return fut.length},
  onTap(cb){NP('LocalNotifications')?.addListener('localNotificationActionPerformed',e=>cb((e.notification.extra||{}).route||''))},
  onResume(cb){NP('App')?.addListener('appStateChange',s=>{if(s.isActive)cb()})}
 };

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
 if('serviceWorker' in navigator&&!isNative)addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
 if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{});
})();
