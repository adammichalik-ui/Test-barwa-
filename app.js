const $=id=>document.getElementById(id);
const PRESETS={soft:{wpe:0.6,atten:18,rev:0.4,floor:8,t60:0.5},room:{wpe:0.8,atten:40,rev:0.7,floor:14,t60:0.5},
  hall:{wpe:1,atten:100,rev:0.9,floor:18,t60:1.4},tv:{wpe:0.5,atten:24,rev:0.6,floor:12,t60:0.6},street:{wpe:0,atten:100,rev:0.5,floor:10,t60:0.4}};
const nunit={noise:v=>(+v).toFixed(1),nfloor:v=>v+' dB',lowcut:v=>+v?v+' Hz':'wył.'};
let measured=null,ready=false;
function sendNoise(){for(const k in nunit)$('v_'+k).textContent=nunit[k]($(k).value);
  node&&node.port.postMessage({noise:[+$('noise').value,+$('nfloor').value,+$('lowcut').value]});}
function sendWpe(){$('v_wpe').textContent=+$('wpe').value?Math.round($('wpe').value*100)+' %':'wył.';node&&node.port.postMessage({wpe:+$('wpe').value});}
const algoMs=()=>($('mode').value==='1'?1184:928)/48;
function showLatency(){
  if(!running){$('big').textContent='– ms';$('bigsub').textContent='Naciśnij Start';return;}
  const algo=algoMs(),sys=((ctx.baseLatency||0)+(ctx.outputLatency||0))*1000,f=v=>v.toFixed(1).replace('.',',');
  if(measured!==null){$('big').textContent=f(measured+algo)+' ms';$('bigsub').textContent='Zmierzone: iOS i karta '+f(measured)+' ms + przetwarzanie '+f(algo)+' ms';}
  else{$('big').textContent=(sys?'≈ '+f(sys+algo):'≥ '+f(algo))+' ms';$('bigsub').textContent='Szacunek. Przetwarzanie '+f(algo)+' ms'+(sys?' + system '+f(sys)+' ms':'')+'. Zmierz, aby znać wartość rzeczywistą.';}
}
// delay of the sweep in the recording (samples), or -1 when it is not clearly there
function findDelay(rec,chirp){
  let ce=0;for(const v of chirp)ce+=v*v;
  let best=0,at=-1;
  for(let d=0;d+chirp.length<=rec.length;d++){let s=0,e=1e-12;for(let i=0;i<chirp.length;i++){const r=rec[d+i];s+=r*chirp[i];e+=r*r;}
    const c=Math.abs(s)/Math.sqrt(e*ce);if(c>best){best=c;at=d;}}
  return best>0.3?at:-1;
}
let wasm,model,ctx,node,stream,src,monGain,an1,an2,raw,dry=false,neural=true,auto=false,mon=false,rec=null,running=false,busy=false;
const msg=t=>$('msg').textContent=t||'';
const unit={atten:v=>v>=100?'bez limitu':v+' dB',rev:v=>(+v).toFixed(2),floor:v=>v+' dB',t60:v=>(+v).toFixed(2)+' s',gain:v=>(+v>0?'+':'')+v+' dB'};
function send(){
  for(const k in unit)$('v_'+k).textContent=unit[k]($(k).value);
  node&&node.port.postMessage({params:[neural?1:0,+$('atten').value,+$('rev').value,+$('t60').value,+$('floor').value,auto?1:0,dry?1:0,10**($('gain').value/20)],
    channel:+$('ch').value,spread:$('mode').value==='1'});
}
function preset(n){for(const k in PRESETS[n])$(k).value=PRESETS[n][k];
  document.querySelectorAll('#presets button').forEach(b=>b.classList.toggle('on',b.dataset.p===n));send();if(ready)sendWpe();}
$('gain').value=0;preset('soft');sendNoise();ready=true;sendWpe();$('wpe').oninput=sendWpe;
$('noise').value=0.5;sendNoise();
for(const k in nunit)$(k).oninput=sendNoise;
$('learn').onclick=()=>node&&node.port.postMessage({learn:true});
$('clear').onclick=()=>node&&node.port.postMessage({clear:true});
$('meas').onclick=()=>{if(!node)return;measured=null;$('meas').disabled=true;$('meas').textContent='Mierzę…';monGain.gain.value=1;node.port.postMessage({measure:true});};
$('presets').onclick=e=>e.target.dataset.p&&preset(e.target.dataset.p);
for(const k of [...Object.keys(unit),'ch','mode'])$(k).oninput=send;
$('auto').onclick=()=>{auto=!auto;$('auto').textContent='T60 auto: '+(auto?'wł.':'wył.');$('auto').classList.toggle('on',auto);send();};
$('neural').onclick=()=>{neural=!neural;$('neural').textContent='Sieć: '+(neural?'wł.':'wył.');$('neural').classList.toggle('on',neural);send();};
$('ab').onclick=()=>{dry=!dry;$('ab').textContent=dry?'A/B: ORYGINAŁ':'A/B: obróbka';$('ab').classList.toggle('on',dry);send();};
$('mon').onclick=()=>{mon=!mon;$('mon').textContent='Odsłuch: '+(mon?'wł.':'wył.');$('mon').classList.toggle('on',mon);if(monGain)monGain.gain.value=mon?1:0;};

function benchmark(){
  const x=new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports,u=new Uint16Array(model);
  const o=new Float32Array(x.memory.buffer,x.weights_ptr(),u.length),b=new Uint32Array(o.buffer,o.byteOffset,u.length);
  for(let i=0;i<u.length;i++){const h=u[i],s=(h&0x8000)<<16,e=(h>>10)&31,m=h&1023;if(e===0)o[i]=(s?-1:1)*m*5.960464477539063e-8;else b[i]=s|((e+112)<<23)|(m<<13);}
  x.init(u.length);
  const inp=new Float32Array(x.memory.buffer,x.input_ptr(),480);
  const t=performance.now();
  for(let f=0;f<60;f++){for(let i=0;i<480;i++)inp[i]=Math.random()*0.1-0.05;x.process();}
  const ms=(performance.now()-t)/60;
  $('bench').textContent=ms.toFixed(1)+' ms';
  if(ms>6){$('mode').value='1';msg('Ten telefon liczy model wolno. Włączyłem tryb stabilny.');}
}
(async()=>{
  try{
    const get=async u=>{const r=await fetch(u);if(!r.ok)throw new Error(u+' '+r.status);return r.arrayBuffer();};
    [wasm,model]=await Promise.all([get('engine.wasm'),get('model.bin')]);
    benchmark();
    $('start').disabled=false;$('start').textContent='Start';
    if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  }catch(e){msg('Nie udało się wczytać silnika: '+e.message+'. Otwórz aplikację z adresu https://, nie z pliku.');}
})();

async function graph(makeSource){
  ctx=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
  await ctx.resume();
  if(ctx.sampleRate!==48000)throw new Error('System nie dał 48 kHz (jest '+ctx.sampleRate+')');
  await ctx.audioWorklet.addModule('worklet.js');
  node=new AudioWorkletNode(ctx,'cleaner',{numberOfInputs:1,outputChannelCount:[2],processorOptions:{wasm,model}});
  node.onprocessorerror=()=>msg('Błąd w wątku audio. Zatrzymaj i uruchom ponownie.');
  node.port.onmessage=onData;
  src=await makeSource(ctx);
  an1=ctx.createAnalyser();an2=ctx.createAnalyser();for(const a of [an1,an2]){a.fftSize=1024;a.smoothingTimeConstant=0;}
  monGain=ctx.createGain();monGain.gain.value=mon?1:0;
  src.connect(node);src.connect(an1);node.connect(an2);an2.connect(monGain).connect(ctx.destination);
  send();sendNoise();sendWpe();running=true;measured=null;$('learn').disabled=$('clear').disabled=false;$('meas').disabled=!stream;
  $('start').textContent='Stop';$('start').classList.add('on');$('ab').disabled=$('recb').disabled=false;
  showLatency();
  try{await navigator.wakeLock.request('screen');}catch(e){}
  draw();
}
async function startMic(){
  if(!navigator.mediaDevices)throw new Error('Mikrofon działa tylko przez https://');
  if(navigator.audioSession)navigator.audioSession.type='play-and-record';
  const id=$('dev').value;
  stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,
    channelCount:{ideal:2},sampleRate:{ideal:48000},...(id?{deviceId:{exact:id}}:{})}});
  await graph(c=>c.createMediaStreamSource(stream));
  const list=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput');
  $('dev').replaceChildren(new Option('Domyślne (karta USB po podłączeniu)',''),...list.map(d=>new Option(d.label||'Wejście',d.deviceId)));
  $('dev').value=id;
  msg('Aktywne wejście: '+(stream.getAudioTracks()[0].label||'nieznane'));
}
async function stop(){
  if(rec)finishRec();
  running=false;stream&&stream.getTracks().forEach(t=>t.stop());stream=null;
  if(ctx)await ctx.close();ctx=node=null;
  $('start').textContent='Start';$('start').classList.remove('on');$('ab').disabled=$('recb').disabled=$('learn').disabled=$('clear').disabled=$('meas').disabled=true;
  showLatency();
}
async function guard(f){if(busy)return;busy=true;msg('');try{await f();}catch(e){await stop();msg('Błąd: '+e.message);}busy=false;}
$('start').onclick=()=>guard(()=>running?stop():startMic());
$('dev').onchange=()=>running&&guard(async()=>{await stop();await startMic();});
$('mode').addEventListener('change',showLatency);
$('file').onchange=()=>{const f=$('file').files[0];if(!f||!model)return;guard(async()=>{
  await stop();
  if(navigator.audioSession)navigator.audioSession.type='playback';
  await graph(async c=>{const s=c.createBufferSource();s.buffer=await c.decodeAudioData(await f.arrayBuffer());s.loop=true;s.start();return s;});
  if(!mon)$('mon').onclick();
  $('file').value='';msg('Odtwarzam plik w pętli przez silnik.');
});};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ctx&&ctx.state!=='running')ctx.resume();});

function onData({data}){
  if(data.chunks&&rec)rec.push(...data.chunks);
  if(data.measured){
    const d=findDelay(data.measured.rec,data.measured.chirp);
    monGain.gain.value=mon?1:0;$('meas').disabled=false;$('meas').textContent='Zmierz rzeczywiste opóźnienie';
    if(d<0)msg('Nie usłyszałem świstu. Przyłóż słuchawkę bliżej mikrofonu i podnieś głośność lub gain.');else{measured=d/48;msg('');}
    showLatency();
  }
  const s=data.stats;if(!s)return;
  $('nstate').textContent=['Profil: brak','Uczę się… zachowaj ciszę','Profil: zapisany'][s.noise];
  if(measured===null)showLatency();
  $('cut').textContent=Math.max(0,s.in-s.out).toFixed(0)+' dB';
  $('load').textContent=Math.round(s.load*100)+' %';$('und').textContent=s.under;
  $('red').textContent=Math.abs(s.rev).toFixed(1)+' dB';
  if(auto)$('v_t60').textContent='auto '+s.t60.toFixed(2)+' s';
  for(const [id,v] of [['m1',s.in],['m2',s.out]])$(id).style.width=Math.max(0,Math.min(100,(v+70)/70*100))+'%';
  if(s.load>0.8)msg('Wysokie obciążenie. Przełącz na tryb stabilny.');
}
let drawing=false;
function draw(){
  if(drawing)return;drawing=true;
  const bins=new Uint8Array(512);
  const frame=()=>{
    if(!running){drawing=false;return;}
    for(const [an,id] of [[an1,'s1'],[an2,'s2']]){
      const c=$(id),g=c.getContext('2d');g.drawImage(c,-2,0);an.getByteFrequencyData(bins);
      for(let y=0;y<150;y++){const v=bins[Math.floor(((150-y)/150)**1.8*430)]/255;
        g.fillStyle=`hsl(${200-v*160},80%,${v*v*65}%)`;g.fillRect(c.width-2,y,2,1);}
    }
    requestAnimationFrame(frame);
  };
  frame();
}
$('recb').onclick=()=>{if(rec)finishRec();else{rec=[];node.port.postMessage({rec:true});$('recb').textContent='Zakończ nagranie';$('recb').classList.add('on');}};
function finishRec(){
  const r=rec;node&&node.port.postMessage({rec:false});rec=null;$('recb').textContent='Nagraj';$('recb').classList.remove('on');
  if(!r.length)return;
  const n=r.length*480,d=new DataView(new ArrayBuffer(44+n*3));
  const str=(o,s)=>[...s].forEach((c,i)=>d.setUint8(o+i,c.charCodeAt(0)));
  str(0,'RIFF');d.setUint32(4,36+n*3,true);str(8,'WAVEfmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);
  d.setUint32(24,48000,true);d.setUint32(28,144000,true);d.setUint16(32,3,true);d.setUint16(34,24,true);str(36,'data');d.setUint32(40,n*3,true);
  let o=44;for(const c of r)for(const v of c){const s=Math.round(Math.max(-1,Math.min(1,v))*8388607);d.setUint8(o++,s&255);d.setUint8(o++,(s>>8)&255);d.setUint8(o++,(s>>16)&255);}
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([d],{type:'audio/wav'}));a.download='deroom.wav';
  a.textContent='Pobierz nagranie (WAV, '+(n/48000).toFixed(1)+' s)';a.style.cssText='display:block;color:var(--acc);padding:12px 0';
  $('dl').prepend(a);
}
