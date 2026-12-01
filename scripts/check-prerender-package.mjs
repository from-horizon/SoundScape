import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),dir=path.resolve(process.argv[2]);
const sha=b=>createHash('sha256').update(b).digest('hex');
const modelHash=sha(await fs.readFile(path.join(root,'src/universal-art.ts')));
const projection=JSON.parse(await fs.readFile(path.join(dir,'shelf-projection.json'),'utf8'));
if(projection.modelVersion!=='optical-disc-v3'||projection.modelHash!==modelHash||!projection.quads?.length)throw Error('Projection/model binding mismatch');
const files=[];
for(const theme of ['day','dusk','night']){
 const bucket=path.join(dir,theme+'-2560x1334');let entries;try{entries=await fs.readdir(bucket)}catch{continue}
 for(const name of entries.filter(name=>/\.(mp4|png)$/.test(name))){
  const bytes=await fs.readFile(path.join(bucket,name)),meta=JSON.parse(await fs.readFile(path.join(bucket,name+'.json'),'utf8'));
  if(meta.sha256!==sha(bytes)||meta.theme!==theme||(meta.modelVersion??meta.version)!=='optical-disc-v3'||meta.sources?.['src/universal-art.ts']!==modelHash||meta.width!==2560||meta.height!==1334)throw Error('Asset binding mismatch: '+theme+'/'+name);
  files.push({path:theme+'-2560x1334/'+name,bytes:bytes.length,sha256:meta.sha256,modelVersion:'optical-disc-v3'});
 }
}
if(!files.length)throw Error('Empty media package');
console.log(JSON.stringify({modelVersion:'optical-disc-v3',modelHash,files,totalBytes:files.reduce((sum,file)=>sum+file.bytes,0),projectionSha256:sha(await fs.readFile(path.join(dir,'shelf-projection.json')))}));
