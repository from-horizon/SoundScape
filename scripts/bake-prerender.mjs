import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {connect,sleep} from './devtools-client.mjs';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputIndex=process.argv.indexOf('--out');
const out=path.resolve(outputIndex>=0?process.argv[outputIndex+1]:path.join(root,'work','prerender-hd'));
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',[
  '--remote-debugging-port=9681',`--user-data-dir=${path.join(root,'work','chrome-prerender')}`,
  '--no-first-run','--no-default-browser-check','--force_high_performance_gpu',
  '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding',
  '--disable-background-timer-throttling','about:blank'
],{stdio:'ignore',windowsHide:true});
let c;
const jobs=[];
for(const dir of [1,-1]){
 for(const dist of [1,2,3,4,5,6,8,10])jobs.push({clip:'row',dir,dist,frames:90,name:`row-${dir>0?'next':'prev'}-${dist}`});
 for(const dist of [1,2,3])jobs.push({clip:'lane',dir,dist,frames:90,name:`lane-${dir>0?'next':'prev'}-${dist}`});
 jobs.push({clip:'detailstep',dir,frames:90,name:`detail-${dir>0?'next':'prev'}`});
 jobs.push({clip:'rotate',dir,frames:84,intra:1,name:`rotate-${dir>0?'right':'left'}`});
}
jobs.push({clip:'open',frames:132,name:'open'},{clip:'close',frames:108,name:'close'},
 {clip:'idle',frames:3120,fps:30,mbps:12,name:'idle'},
 {clip:'still',frames:1,name:'archive-still',png:true},{clip:'detail',frames:1,name:'detail-still',png:true});
try{
 c=await connect(9681,40000);
 await c.send('Runtime.enable');await c.send('Page.enable');
 for(const theme of ['day','dusk','night']){
  const dir=path.join(out,`${theme}-2560x1334`);await fs.mkdir(dir,{recursive:true});
  for(const job of jobs){
   const file=path.join(dir,job.name+(job.png?'.png':'.mp4'));
   const meta=file+'.json';
   try{const m=JSON.parse(await fs.readFile(meta,'utf8'));const b=await fs.readFile(file);if((!job.png||m.capture==='decoded-video')&&m.sha256===createHash('sha256').update(b).digest('hex')){console.log(`SKIP ${theme}/${job.name}`);continue;}}catch{}
   const query=new URLSearchParams({clip:job.clip,dir:String(job.dir??1),dist:String(job.dist??1),frames:String(job.frames),
    fps:String(job.fps??60),theme,w:'2560',h:'1334',master:'1',intra:String(job.intra??0),targets:`2560x1334x${job.fps??60}x${job.mbps??24}`});
   const start=Date.now();console.log(`START ${theme}/${job.name}`);
   await c.send('Page.navigate',{url:`http://127.0.0.1:5199/experiments/prerender/encode.html?${query}`});
   let done=false;
   for(let n=0;n<1800;n++){
    await sleep(500);
    const state=await c.evaluate('({done:window.__enc?.done,error:window.__encError,url:location.href,hud:document.querySelector("#hud")?.textContent})').catch(()=>({}));
    if(state.error)throw Error(state.error);
    if(state.url?.startsWith('chrome-error:'))throw Error('Rendering server is unavailable');
    if(state.done){done=true;break;}
    if(n%120===119)console.log(`PROGRESS ${theme}/${job.name}: ${state.hud}`);
   }
   if(!done)throw Error(`Timeout ${theme}/${job.name}`);
   const info=await c.evaluate('window.__enc.info');
   if(info.size[0]!==2560||info.size[1]!==1334||info.theme!==theme||info.buffer[0]<2560)throw Error('Invalid render dimensions/theme');
   let bytes;
   if(job.png){
    // The WebGL drawing buffer is cleared after presentation. Decode the
    // frame captured synchronously by the encoder rather than reading it late.
    const data=await c.evaluate(`(async()=>{
      const v=document.createElement('video');v.muted=true;v.preload='auto';
      const ready=new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=()=>reject(Error('still frame decode failed'))});
      v.src='data:video/mp4;base64,'+window.__enc.read(0,0,window.__enc.files[0].size);await ready;
      const canvas=document.createElement('canvas');canvas.width=v.videoWidth;canvas.height=v.videoHeight;
      const ctx=canvas.getContext('2d');ctx.drawImage(v,0,0);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      let min=255,max=0;for(let i=0;i<pixels.length;i+=64){min=Math.min(min,pixels[i]);max=Math.max(max,pixels[i])}
      if(max-min<10)throw Error('Still frame is blank');
      return canvas.toDataURL('image/png').split(',')[1];
    })()`,true);
    bytes=Buffer.from(data,'base64');
   }else{
    const files=await c.evaluate('window.__enc.files');const chunks=[];
    for(let offset=0;offset<files[0].size;offset+=1400000)chunks.push(Buffer.from(await c.evaluate(`window.__enc.read(0,${offset},1400000)`),'base64'));
    bytes=Buffer.concat(chunks);if(bytes.length!==files[0].size)throw Error('Truncated MP4');
   }
   await fs.writeFile(file,bytes);
   await fs.writeFile(meta,JSON.stringify({theme,job,info,capture:job.png?'decoded-video':undefined,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},null,2));
   console.log(`DONE ${theme}/${job.name}: ${(bytes.length/1e6).toFixed(2)} MB / ${((Date.now()-start)/1000).toFixed(1)} s`);
  }
  const files=[];for(const job of jobs){const file=job.name+(job.png?'.png':'.mp4');const m=JSON.parse(await fs.readFile(path.join(dir,file+'.json'),'utf8'));files.push({name:file,size:m.bytes,sha256:m.sha256});}
  await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({generatedAt:new Date().toISOString(),theme,width:2560,height:1334,master:'Supersampled; actual source buffer recorded in per-clip metadata',files},null,2));
 }
 console.log('COMPLETE: three themes, 29 videos + 2 stills each.');
}finally{c?.close();browser.kill();}
process.exit(0);
