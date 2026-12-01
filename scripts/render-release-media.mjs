import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
import {connect,sleep} from './offline-devtools-client.mjs';import {assetFingerprint} from './asset-fingerprint.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const opt=(name,fallback)=>{const n=process.argv.indexOf('--'+name);return n<0?fallback:process.argv[n+1]};
const sample=process.argv.includes('--sample'),only=opt('only','').split(',').filter(Boolean);
const themes=opt('themes',sample?'day':'day,dusk,night').split(',');
const out=path.resolve(opt('out',sample?path.join(root,'work/seam-samples'):path.join(root,'work/phase8-assets')));
const fingerprint=await assetFingerprint(root);
const reuseList=JSON.parse(await fs.readFile(opt('reuse-index',path.join(root,'docs/phase8/14-release-resource-validation.json')),'utf8'));const approvedReuse=new Map(reuseList.files.map(f=>[f.path,f.sha256]));
if(sample){
 const allowed=['archive-still','detail-still','row-next-1','row-prev-1','open','close'];
 if(themes.length!==1||!only.length||only.some(name=>!allowed.includes(name)))throw Error('Seam sample mode is limited to one theme and the six required handoff assets');
}else{
 const gate=JSON.parse(await fs.readFile(opt('gates',path.join(root,'docs/phase8/production-gates.json')),'utf8'));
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
let scriptCommit;try{scriptCommit=execFileSync('git',['-c',`safe.directory=${root.replaceAll('\\','/')}`,'rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();}catch{scriptCommit=JSON.parse(await fs.readFile(path.join(root,'BUILD-SNAPSHOT.json'),'utf8')).commit}
const renderPort=Number(opt('port','9683')),renderProfile=opt('profile',path.join(path.join(root,'work/release-render-profile'),'run-'+Date.now()));
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',[`--remote-debugging-port=${renderPort}`,`--user-data-dir=${renderProfile}`,'--no-first-run','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling','about:blank'],{windowsHide:true,stdio:'ignore'});
let c;
async function readRenderProgress(){let timeout;try{return await Promise.race([c.evaluate('({done:window.__enc?.done,error:window.__encError,url:location.href,hud:document.querySelector("#hud")?.textContent})'),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Offline renderer unresponsive for 240 seconds')),240000)})])}catch(error){if(/Execution context was destroyed|Cannot find context/.test(error.message))return {};throw error}finally{clearTimeout(timeout)}}

try{
 c=await connect(renderPort);await c.send('Runtime.enable');await c.send('Page.enable');
 for(const theme of themes){
  if(!['day','dusk','night'].includes(theme))throw Error('Invalid theme');
  const dir=path.join(out,`${theme}-2560x1334`);await fs.mkdir(dir,{recursive:true});
  const records=[];
  for(const job of jobs.filter(job=>!only.length||only.includes(job.name))){
   const name=job.name+(job.png?'.png':'.mp4'),file=path.join(dir,name),meta=file+'.json';
   const config=sha(JSON.stringify({job,theme,fingerprint:fingerprint.fingerprint}));
   try{const m=JSON.parse(await fs.readFile(meta,'utf8'));if((m.config===config||approvedReuse.get(theme+'-2560x1334/'+name)===m.sha256)&&m.sha256===sha(await fs.readFile(file))){records.push(m);console.log('SKIP',theme,name);continue}}catch{}
   const fps=job.fps??60,mbps=job.mbps??24;
   const query=new URLSearchParams({clip:job.clip,dir:String(job.dir??1),dist:String(job.dist??1),frames:String(job.frames),fps:String(fps),theme,w:'2560',h:'1334',master:'1',art:'universal',intra:String(job.intra??0),targets:`2560x1334x${fps}x${mbps},3840x2000x${fps}x80`});
   console.log('START',theme,name);await c.send('Page.navigate',{url:`http://127.0.0.1:5199/experiments/prerender/encode.html?${query}`});
   let done=false;const deadline=Date.now()+(job.clip==='idle'?35:10)*60000;for(let n=0;n<3600;n++){if(Date.now()>deadline)throw Error('Offline clip exceeded wall-clock deadline');await sleep(500);const state=await readRenderProgress();if(state.url&&!state.url.startsWith('http://127.0.0.1:5199/experiments/prerender/encode.html?'))throw Error('Renderer target changed: '+state.url);if(state.error)throw Error(state.error);if(state.done){done=true;break}if(n%120===119)console.log('RENDERING',theme,name)}if(!done)throw Error('Render timed out');
   const info=await c.evaluate('window.__enc.info');
   if(info.size[0]!==2560||info.size[1]!==1334||info.theme!==theme||info.buffer[0]<3840)throw Error('Source size/theme contract failed');
   let bytes;
   if(job.png){const png=await c.evaluate('window.__enc.stillPNG');if(!png)throw Error('Lossless PNG was not captured synchronously from the source');bytes=Buffer.from(png.split(',')[1],'base64')}
   else{const length=await c.evaluate('window.__enc.files[0].size'),chunks=[];for(let offset=0;offset<length;offset+=1400000)chunks.push(Buffer.from(await c.evaluate(`window.__enc.read(0,${offset},1400000)`),'base64'));bytes=Buffer.concat(chunks);if(bytes.length!==length)throw Error('Truncated export')}
   const masterDir=path.join(path.join(root,'work/masters'),theme);await fs.mkdir(masterDir,{recursive:true});
   const masterFiles=await c.evaluate('window.__enc.files'),masterLength=masterFiles[1].size,masterChunks=[];
   for(let offset=0;offset<masterLength;offset+=1400000)masterChunks.push(Buffer.from(await c.evaluate(`window.__enc.read(1,${offset},1400000)`),'base64'));
   const masterBytes=Buffer.concat(masterChunks);if(masterBytes.length!==masterLength)throw Error('Truncated master');
   await fs.writeFile(path.join(masterDir,job.name+'.mp4'),masterBytes);
   await fs.writeFile(path.join(masterDir,job.name+'.json'),JSON.stringify({theme,job,...fingerprint,width:3840,height:2000,fps,duration:job.frames/fps,codec:'H.264 High 80Mbps high-quality intermediate; not lossless',sourceBuffer:info.buffer,bytes:masterBytes.length,sha256:sha(masterBytes)},null,2));
   const detail=['detail','detailstep','rotate','close'].includes(job.clip);
   const result={assetId:`${theme}/${job.name}@${fingerprint.version}`,name,action:job.clip,theme,aspect:'2560x1334',width:2560,height:1334,fps:job.png?0:fps,duration:job.png?0:job.frames/fps,codec:job.png?'PNG lossless':'H.264 High',bitrate:job.png?0:mbps*1e6,modelVersion:fingerprint.version,scriptCommit,scriptWorkingTree:true,firstFrame:{phase:detail?'detail':'archive',angle:0},lastFrame:{phase:job.clip==='open'?'detail':job.clip==='close'?'archive':detail?'detail':'archive',angle:job.clip==='rotate'?(job.dir??1)*.8:0},bytes:bytes.length,sha256:sha(bytes),config,job,info,...fingerprint,deliveryPath:`public/prerender/${theme}-2560x1334/${name}`};
   await fs.writeFile(file,bytes);await fs.writeFile(meta,JSON.stringify(result,null,2));records.push(result);console.log('DONE',theme,name,bytes.length);
  }
  await fs.writeFile(path.join(dir,'manifest.json'),JSON.stringify({generatedAt:new Date().toISOString(),sample,theme,...fingerprint,files:records},null,2));
 }
}finally{c?.close();browser.kill()}process.exit(0);
