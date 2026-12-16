// AudioWorklet: collects 480-sample hops and runs the WASM engine on the audio thread.
const HOP=480;
function h2f(u,out){const b=new Uint32Array(out.buffer,out.byteOffset,u.length);
  for(let i=0;i<u.length;i++){const h=u[i],s=(h&0x8000)<<16,e=(h>>10)&31,m=h&1023;
    if(e===0)out[i]=(s?-1:1)*m*5.960464477539063e-8;else b[i]=s|((e+112)<<23)|(m<<13);}}
class Cleaner extends AudioWorkletProcessor{
  constructor(o){
    super();
    const {wasm,model}=o.processorOptions;
    const x=this.x=new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports;
    const u=new Uint16Array(model);
    h2f(u,new Float32Array(x.memory.buffer,x.weights_ptr(),u.length));
    if(!x.init(u.length)) throw new Error('model');
    this.inp=new Float32Array(x.memory.buffer,x.input_ptr(),HOP);
    this.out=new Float32Array(x.memory.buffer,x.output_ptr(),HOP);
    this.col=new Float32Array(HOP);this.n=0;
    this.fifo=new Float32Array(8192);this.r=0;this.w=0;
    this.channel=0;this.spread=false;this.pending=-1;this.rec=false;this.recBuf=[];
    this.meas=null;this.ms=0;this.frames=0;this.under=0;this.blocks=0;
    this.prime();
    this.port.onmessage=e=>{const d=e.data;
      if(d.params)x.set_params(...d.params);
      if(d.channel!==undefined)this.channel=d.channel;
      if(d.spread!==undefined&&d.spread!==this.spread){this.spread=d.spread;x.reset();this.prime();}
      if(d.rec!==undefined)this.rec=d.rec;
      if(d.noise)x.set_noise(...d.noise);
      if(d.wpe!==undefined)x.set_wpe(d.wpe);
      if(d.learn)x.learn_noise(200);
      if(d.clear)x.clear_noise();
      if(d.measure){ // 20 ms sweep 1-6 kHz, then record the raw input for 1 s
        const c=new Float32Array(960);for(let i=0;i<960;i++){const t=i/sampleRate;c[i]=0.5*Math.sin(2*Math.PI*(1000*t+125000*t*t))*Math.sin(Math.PI*i/959)**0.5;}
        this.meas={chirp:c,rec:new Float32Array(48000),n:0};}};
    this.port.postMessage({ready:true});
  }
  // silence in the FIFO so that output never runs dry: 448 samples, +256 when the work is spread
  prime(){this.fifo.fill(0);this.r=0;this.n=0;this.pending=-1;this.w=this.spread?704:448;}
  emit(){for(let i=0;i<HOP;i++)this.fifo[(this.w+i)&8191]=this.out[i];this.w+=HOP;this.frames++;
    if(this.rec){this.recBuf.push(this.out.slice());if(this.recBuf.length>=50){this.port.postMessage({chunks:this.recBuf});this.recBuf=[];}}}
  step(){ // one group of stages per render quantum
    const x=this.x;
    if(this.pending===0){x.stage(0);x.stage(1);this.pending=1;}
    else if(this.pending===1){x.stage(2);this.pending=2;}
    else if(this.pending===2){x.stage(3);x.stage(4);this.pending=-1;this.emit();}
  }
  process(inputs,outputs){
    const inp=inputs[0],out=outputs[0][0],N=out.length;
    let a=inp&&inp[0],b=inp&&inp[1];
    const t=Date.now();
    for(let i=0;i<N;i++){
      let v=0;
      if(a){v=this.channel===1&&b?b[i]:this.channel===2&&b?0.5*(a[i]+b[i]):a[i];}
      this.col[this.n++]=v;
      if(this.n===HOP){
        while(this.pending>=0)this.step();
        this.inp.set(this.col);this.n=0;
        if(this.spread)this.pending=0;else{this.x.process();this.emit();}
      }
    }
    if(this.pending>=0)this.step();
    this.ms+=Date.now()-t;
    for(let i=0;i<N;i++){if(this.r<this.w){out[i]=this.fifo[this.r&8191];this.r++;}else{out[i]=0;this.under++;}}
    const m=this.meas;
    if(m){for(let i=0;i<N;i++){const k=m.n+i;out[i]=k<960?m.chirp[k]:0;if(k<48000)m.rec[k]=a?(this.channel===1&&b?b[i]:a[i]):0;}
      m.n+=N;if(m.n>=48000){this.port.postMessage({measured:{rec:m.rec,chirp:m.chirp}});this.meas=null;}}
    for(let c=1;c<outputs[0].length;c++)outputs[0][c].set(out);
    if(++this.blocks>=188){
      const audioMs=this.blocks*N/sampleRate*1000;
      this.port.postMessage({stats:{load:this.ms/audioMs,under:this.under,t60:this.x.meter_t60(),rev:this.x.meter_rev(),in:this.x.meter_in(),out:this.x.meter_out(),noise:this.x.noise_state()}});
      this.ms=0;this.blocks=0;
    }
    return true;
  }
}
registerProcessor('cleaner',Cleaner);
