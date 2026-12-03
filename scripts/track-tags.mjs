import {probeAudio} from './audio-probe.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import{randomUUID}from'node:crypto';import{spawn}from'node:child_process';import{decoderPath}from'./audio-compat.mjs';import{parseFile}from'music-metadata';
const busy=new Set();
export async function writeTrackTags(store,id,body){
 if(store.scanPromise)throw Error('正在扫描音乐库，请扫描完成后修改标签');
 if(body.confirm!==true)throw Error('请先确认将直接修改原文件标签，不生成备份');
 const d=store.trackPath(id);if(!d)throw Error('歌曲不存在');if(d.cueStart!==undefined||d.sacdTrack)throw Error('CUE/SACD虚拟曲目仅支持分轨播放，本次不修改母轨标签');
 const source=await fs.realpath(d.path),root=await fs.realpath(d.root),relative=path.relative(root,source);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('歌曲已移出音乐目录');
 const ext=path.extname(source).toLowerCase();if(!['.mp3','.flac','.m4a','.ogg','.opus','.wav','.aif','.aiff','.wma','.tta'].includes(ext))throw Error('该格式暂不支持安全写回标签，原文件未修改');
 const tags={};for(const k of['title','artist','genre']){if(typeof body[k]!=='string'||body[k].length>300||/[\u0000-\u001f]/.test(body[k]))throw Error('标签必须为不超过300字的可见文本');tags[k]=body[k].trim()}if(!tags.title)throw Error('歌名不能为空');
 if(body.album!==undefined){if(typeof body.album!=='string'||body.album.length>300||/[\u0000-\u001f]/.test(body.album))throw Error('专辑名必须为不超过300字的可见文本');tags.album=body.album.trim()}
 if(body.year!==undefined){const y=String(body.year).trim();if(y&&!/^\d{4}$/.test(y))throw Error('发行年份必须为 4 位数字（例如 2024）或留空');tags.date=y}
 if(busy.has(source))throw Error('此歌曲正在修改，请等待完成');busy.add(source);
 const temp=path.join(path.dirname(source),'.soundscape-tags-'+randomUUID()+ext),stat=await fs.stat(source);
 try{await new Promise((resolve,reject)=>{const args=['-hide_banner','-loglevel','error','-nostdin','-i',source,'-map','0','-c','copy','-map_metadata','0',...Object.entries(tags).flatMap(([k,v])=>['-metadata',k+'='+v]),temp];const p=spawn(decoderPath,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});let log='';p.stderr.on('data',b=>log=(log+b).slice(-1000));const timer=setTimeout(()=>p.kill(),180000);p.on('error',e=>{clearTimeout(timer);reject(e)});p.on('close',c=>{clearTimeout(timer);c?reject(Error('标签写回失败，原文件未修改：'+log)):resolve()})});
 const metadata=ext==='.tta'?await probeAudio(temp):await parseFile(temp,{skipCovers:true});if(metadata.common.title!==tags.title||String(metadata.common.artist||'')!==tags.artist)throw Error('标签校验失败，原文件未修改');const current=await fs.stat(source);if(current.size!==stat.size||current.mtimeMs!==stat.mtimeMs)throw Error('文件已被其他程序修改，取消写回');await fs.rename(temp,source);await store.scan();return{updated:true,tags};
 }finally{busy.delete(source);await fs.unlink(temp).catch(()=>{})}
}
