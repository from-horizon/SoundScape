// Input: [{name,path,crop?:[left,top,width,height]}], normalized crop values.
// Only color statistics are saved, never the reference photos or local paths.
import sharp from '../work/ui-v11/tools/node_modules/sharp/dist/index.mjs';
import fs from 'node:fs/promises';
const [input,output]=process.argv.slice(2);if(!input||!output)throw Error('Pass reference-map.json and output.json');
const results=[];
for(const reference of JSON.parse(await fs.readFile(input,'utf8'))){
 let source=sharp(reference.path);const meta=await source.metadata();if(reference.crop){const [x,y,w,h]=reference.crop;source=source.extract({left:Math.floor(meta.width*x),top:Math.floor(meta.height*y),width:Math.floor(meta.width*w),height:Math.floor(meta.height*h)});}
 const {data,info}=await source.resize(180,180,{fit:'inside'}).removeAlpha().raw().toBuffer({resolveWithObject:true});
 const bins=new Map();for(let i=0;i<data.length;i+=info.channels){const rgb=[data[i],data[i+1],data[i+2]],max=Math.max(...rgb),min=Math.min(...rgb);if(max<35||min>242)continue;const key=rgb.map(v=>Math.min(248,Math.floor(v/16)*16+8)).join(',');const bin=bins.get(key)||{count:0,saturation:(max-min)/max};bin.count++;bins.set(key,bin);}
 const hex=key=>'#'+key.split(',').map(v=>(+v).toString(16).padStart(2,'0')).join('').toUpperCase();
 const ordered=[...bins].sort((a,b)=>b[1].count-a[1].count);
 results.push({reference:reference.name,neutral:ordered.filter(([,b])=>b.saturation<.14).slice(0,3).map(([key,b])=>({hex:hex(key),pixels:b.count})),chroma:ordered.filter(([,b])=>b.saturation>.23).slice(0,6).map(([key,b])=>({hex:hex(key),pixels:b.count}))});
}
await fs.writeFile(output,JSON.stringify(results,null,2)+'\n');console.log(`Extracted quantized material colors from ${results.length} references.`);
