import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
import {connect,sleep} from './devtools-client.mjs';import {assetFingerprint} from './asset-fingerprint.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const opt=(name,fallback)=>{const n=process.argv.indexOf('--'+name);return n<0?fallback:process.argv[n+1]};
const sample=process.argv.includes('--sample'),only=opt('only','').split(',').filter(Boolean);
const themes=opt('themes',sample?'day':'day,dusk,night').split(',');
const out=path.resolve(opt('out',sample?path.join(root, 'work', 'phase8', 'seam-samples'):path.join(root, 'work', 'phase8', 'assets')));
const fingerprint=await assetFingerprint(root);
if(sample){
 const allowed=['archive-still','detail-still','row-next-1','row-prev-1','open','close'];
 if(themes.length!==1||!only.length||only.some(name=>!allowed.includes(name)))throw Error('Seam sample mode is limited to one theme and the six required handoff assets');
}else{
 const gate=JSON.parse(await fs.readFile(opt('gates',path.join(root, 'work', 'phase8', 'gates.json')),'utf8'));
 if(!['G1','G2','G3'].every(key=>gate[key]==='PASS')||gate.fingerprint!==fingerprint.fingerprint)throw Error('G1/G2/G3 must pass against the current frozen render sources before batch export');
}
const jobs=[];
for(const dir of [1,-1]){
 for(const dist of [1,2,3,4,5,6,8,10])jobs.push({clip:'row',dir,dist,frames:90,name:`row-${dir>0?'next':'prev'}-${dist}`});
 for(const dist of [1,2,3])jobs.push({clip:'lane',dir,dist,frames:90,name:`lane-${dir>0?'next':'prev'}-${dist}`});
 jobs.push({clip:'detailstep',dir,frames:90,name:`detail-${dir>0?'next':'prev'}`},{clip:'rotate',dir,frames:84,intra:1,name:`rotate-${dir>0?'right':'left'}`});
}
jobs.push({clip:'open',frames:132,name:'open'},{clip:'close',frames:108,name:'close'},{clip:'idle',frames:3120,fps:30,mbps:12,name:'idle'},{clip:'still',frames:1,name:'archive-still',png:true},{clip:'detail',frames:1,name:'detail-still',png:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const scriptCommit=execFileSync('git',['-c',`safe.directory=${root.replaceAll('\\','/')}`,'rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--remote-debugging-port=9681',`--user-data-dir=${path.join(root,'work','chrome-prerender')}`,'--no-first-run','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling','about:blank'],{windowsHide:true,stdio:'ignore'});
let c;
try{
 c=await connect(9681);await c.send('Runtime.enable');await c.send('Page.enable');
 for(const theme of themes){
  if(!['day','dusk','night'].includes(theme))throw Error('Invalid theme');
  const dir=path.join(out,`${theme}-2560x1334`);await fs.mkdir(dir,{recursive:true});
  const records=[];
  for(const job of jobs.filter(job=>!only.length||only.includes(job.name))){
   const name=job.name+(job.png?'.png':'.mp4'),file=path.join(dir,name),meta=file+'.json';
   const config=sha(JSON.stringify({job,theme,fingerprint:fingerprint.fingerprint}));
   try{const m=JSON.parse(await fs.readFile(meta,'utf8'));if(m.config===config&&m.sha256===sha(await fs.readFile(file))){records.push(m);console.log('SKIP',theme,name);continue}}catch{}
   const fps=job.fps??60,mbps=job.mbps??24;
   const query=new URLSearchParams({clip:job.clip,dir:String(job.dir??1),dist:String(job.dist??1),frames:String(job.frames),fps:String(fps),theme,w:'2560',h:'1334',master:'1',art:'universal',intra:String(job.intra??0),targets:`2560x1334x${fps}x${mbps}`});
   console.log('START',theme,name);await c.send('Page.navigate',{url:`http://127.0.0.1:5199/experiments/prerender/encode.html?${query}`});
   let done=false;for(let n=0;n<3600;n++){await sleep(500);const state=await c.evaluate('({done:window.__enc?.done,error:window.__encError})').catch(()=>({}));if(state.error)throw Error(state.error);if(state.done){done=true;break}if(n%120===119)console.log('RENDERING',theme,name)}if(!done)throw Error('Render timed out');
   const info=await c.evaluate('window.__enc.info');
   if(info.size[0]!==2560||info.size[1]!==1334||info.theme!==theme||info.buffer[0]<3840)throw Error('Source size/theme contract failed');
   let bytes;
   if(job.png){const png=await c.evaluate('window.__enc.stillPNG');if(!png)throw Error('Lossless PNG was not captured synchronously from the source');bytes=Buffer.from(png.split(',')[1],'base64')}
   else{const length=await c.evaluate('window.__enc.files[0].size'),chunks=[];for(let offset=0;offset<length;offset+=1400000)chunks.push(Buffer.from(await c.evaluate(`window.__enc.read(0,${offset},1400000)`),'base64'));bytes=Buffer.concat(chunks);if(bytes.length!==length)throw Error('Truncated export')}
   const detail=['detail','detailstep','rotate','close'].includes(job.clip);
   const result={assetId:`${theme}/${job.name}@${fingerprint.version}`,name,action:job.clip,theme,aspect:'2560x1334',width:2560,height:1334,fps:job.png?0:fps,duration:job.png?0:job.frames/fps,codec:job.png?'PNG lossless':'H.264 High',bitrate:job.png?0:mbps*1e6,modelVersion:fingerprint.version,scriptCommit,scriptWorkingTree:true,firstFrame:{phase:detail?'detail':'archive',angle:0},lastFrame:{phase:job.clip==='open'?'detail':job.clip==='close'?'archive':detail?'detail':'archive',angle:job.clip==='rotate'?(job.dir??1)*.8:0},bytes:bytes.length,sha256:sha(bytes),config,job,info,...fingerprint,deliveryPath:`public/prerender/${theme}-2560x1334/${name}`};
   await fs.writeFile(file,bytes);await fs.writeFile(meta,JSON.stringify(result,null,2));records.push(result);console.log('DONE',theme,name,bytes.length);
  }
  await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({generatedAt:new Date().toISOString(),sample,theme,...fingerprint,files:records},null,2));
 }
}finally{c?.close();browser.kill()}process.exit(0);
