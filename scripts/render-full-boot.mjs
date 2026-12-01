import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {connect,sleep} from './devtools-client.mjs';import {assetFingerprint} from './asset-fingerprint.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const handoff=process.argv.includes('--handoff');
const theme=process.argv[2]??'day';if(!['day','dusk','night'].includes(theme))throw Error('Invalid theme');
const out=path.resolve(process.argv[3]??path.join(root,'work/full-boot',theme));await fs.mkdir(out+'/frames',{recursive:true});
const fingerprint=await assetFingerprint(root);
const browser=spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',['--remote-debugging-port=9694',`--user-data-dir=${root}/work/boot-profile`,'--no-first-run','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling',`http://127.0.0.1:5199/experiments/prerender/boot.html?art=universal&theme=${theme}${handoff?'&handoff=1':''}`],{windowsHide:true,stdio:'ignore'});
let c;try{
c=await connect(9694);await c.send('Page.enable');await c.send('Runtime.enable');await c.send('Page.bringToFront');
let info;for(let n=0;n<180;n++){info=await c.evaluate('window.fullBoot?.info');if(info)break;await sleep(500)}if(!info)throw Error('Boot unavailable');
await c.send('Emulation.setDeviceMetricsOverride',{width:2560,height:1334,deviceScaleFactor:1,mobile:false});
await c.evaluate(`import('/experiments/prerender/boot-encoder.ts')`,true);
const frames=Math.round((info.authoredDuration+info.returnDuration)*60),checkpoints=[];
for(let i=0;i<frames;i++){
 const checkpoint=i%120===0||i===frames-1;
 const state=await c.evaluate(`fullBoot.seek(${i}/60)`);
 const shot=await c.send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
 await fs.writeFile(path.join(out,'frames',String(i).padStart(5,'0')+'.png'),Buffer.from(shot.data,'base64'));
 await c.evaluate(`bootEncoder.push(${JSON.stringify(shot.data)})`,true);
 if(checkpoint){checkpoints.push(state);await fs.writeFile(out+'/progress.json',JSON.stringify({frame:i,frames,info,checkpoints},null,2));console.log(`${theme} ${i}/${frames} (${(i/60).toFixed(1)} s)`)}
}
const encoded=await c.evaluate('bootEncoder.finish()',true),chunks=[];
for(let offset=0;offset<encoded.bytes;offset+=1_400_000)chunks.push(Buffer.from(await c.evaluate(`bootEncoder.read(${offset},1400000)`),'base64'));
const bytes=Buffer.concat(chunks);if(bytes.length!==encoded.bytes)throw Error('Truncated Boot');
await fs.writeFile(out+'/boot.mp4',bytes);
await fs.writeFile(out+'/manifest.json',JSON.stringify({assetId:`boot-${theme}-optical-disc-v3`,theme,action:handoff?'boot-to-archive':'full-boot-plus-archive-return',info,...encoded,duration:frames/60,codec:'H.264 High',bitrate:24000000,sourceComposite:'2560x1334 lossless PNG sequence; 3D rendered with supersampled buffer recorded in info; not a 4K composite master',...fingerprint,sha256:createHash('sha256').update(bytes).digest('hex'),checkpoints},null,2));
console.log('COMPLETE',out+'/boot.mp4');
}finally{c?.close();browser.kill()}process.exit(0);
