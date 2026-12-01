import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';import {probeAudio} from './audio-probe.mjs';import {repairTagText} from './tag-repair.mjs';
export function parseCue(text){let file='',track=null;const result={title:'',artist:'',disc:0,tracks:[]};for(const line of text.replace(/^\uFEFF/,'').split(/\r\n?|\n/)){let m;if(m=/^\s*FILE\s+(?:"([^"]+)"|(\S+))\s+/i.exec(line)){file=m[1]||m[2];track=null}else if(m=/^\s*REM\s+DISC(?:NUMBER)?\s+(\d{1,2})\b/i.exec(line)){result.disc=Number(m[1])}else if(m=/^\s*TRACK\s+(\d+)\s+AUDIO/i.exec(line)){track={number:Number(m[1]),file};result.tracks.push(track)}else if(m=/^\s*(TITLE|PERFORMER)\s+(?:"([^"]*)"|(.*))/i.exec(line)){(track||result)[m[1].toUpperCase()==='TITLE'?'title':'artist']=m[2]??m[3]}else if(track&&(m=/^\s*INDEX\s+01\s+(\d+):(\d+):(\d+)/i.exec(line))){if(Number(m[2])<60&&Number(m[3])<75)track.start=Number(m[1])*60+Number(m[2])+Number(m[3])/75}}return result}
const norm=s=>s.normalize('NFC').toLowerCase();
const base=s=>path.basename(s.replace(/\\/g,'/'));
const key=s=>norm(path.resolve(s));
export async function cueTracks(tracks,folder){
 const names=await fs.readdir(folder),cues=names.filter(n=>/\.cue$/i.test(n)).sort(),sheets=[];
 const audio=names.filter(n=>/\.(wav|flac|ape|wv|tta|mp3|m4a|aif|aiff|dsf|dff|ogg|opus)$/i.test(n));
 for(const name of cues){try{const bytes=await fs.readFile(path.join(folder,name));let text;if(bytes[0]===255&&bytes[1]===254)text=new TextDecoder('utf-16le').decode(bytes);else if(bytes[0]===254&&bytes[1]===255)text=new TextDecoder('utf-16be').decode(bytes);else try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{text=new TextDecoder('gb18030').decode(bytes)}sheets.push({file:path.join(folder,name),...parseCue(text)})}catch{}}
 function resolve(ref,sheet){
  const local=ref.replace(/\\/g,path.sep),absolute=path.resolve(folder,local);
  const exact=audio.filter(n=>key(path.join(folder,n))===key(absolute));if(exact.length===1)return key(path.join(folder,exact[0]));
  // Legacy CUEs often keep a WAV or old absolute path after conversion / moving folders.
  const basename=audio.filter(n=>norm(n)===norm(base(ref)));if(basename.length===1)return key(path.join(folder,basename[0]));
  const stems=audio.filter(n=>norm(path.parse(n).name)===norm(path.parse(base(ref)).name));if(stems.length===1)return key(path.join(folder,stems[0]));
  if(audio.length===1&&sheets.length===1&&new Set(sheet.tracks.map(t=>t.file)).size===1)return key(path.join(folder,audio[0]));
  return undefined;
 }
 const used=new Set(),output=[];
 for(let mother of tracks){
  if(mother._sacdTrack||mother._cueStart!==undefined){output.push(mother);continue;}
  const matches=sheets.map(s=>({sheet:s,entries:s.tracks.filter(t=>resolve(t.file,s)===key(mother._path))})).filter(s=>s.entries.length);
  // An embedded sheet belongs to its own audio file; FILE often retains the
  // original rip's WAV name. External sheets keep their established priority.
  if(!matches.length){
   let invalidEmbedded=false;
   for(const text of mother._embeddedCue ?? []){
    const sheet={file:mother._path+'#embedded-cue',...parseCue(text)};
    if(new Set(sheet.tracks.map(t=>t.file)).size>1){output.push({...mother,cueWarning:'内嵌CUE引用多个音频文件，暂按整段音频显示'});invalidEmbedded=true;break;}
    if(sheet.tracks.length)matches.push({sheet,entries:sheet.tracks});
   }
   if(invalidEmbedded)continue;
  }
  if(matches.length!==1){output.push({...mother,...(matches.length>1?{cueWarning:'多个CUE对应同一母轨，请仅保留正确版本后重新扫描'}:sheets.length===1&&!sheets[0].tracks.some(t=>resolve(t.file,sheets[0]))?{cueWarning:'CUE未能唯一关联音频，请核对FILE文件名'}:{})});continue;}
  const {sheet,entries}=matches[0];
  if(!(mother.duration>0)){try{const info=await probeAudio(mother._path);mother={...mother,...info.format}}catch{}}
  if(!(mother.duration>0)||new Set(entries.map(t=>t.number)).size!==entries.length||entries.some((t,i)=>!Number.isInteger(t.number)||t.number<1||t.number>99||!Number.isFinite(t.start)||t.start<0||t.start>=mother.duration||(i&&t.start<=entries[i-1].start))){output.push({...mother,cueWarning:'CUE时间点或母轨时长无效，暂按整段音频显示'});continue;}
  for(let i=0;i<entries.length;i++){
   const t=entries[i],end=entries[i+1]?.start??mother.duration,id='track-'+createHash('sha256').update(mother._path+'#cue:'+sheet.file+':'+t.number).digest('hex').slice(0,24);
   if(used.has(id))continue;used.add(id);
   output.push({...mother,id,title:repairTagText(t.title)||'曲目 '+t.number,artist:repairTagText(t.artist)||repairTagText(sheet.artist)||mother.artist,trackNumber:t.number,discNumber:sheet.disc||mother.discNumber,duration:end-t.start,browserPlayable:true,compatibilityUrl:'/api/audio/'+id+'?compat=1',audioUrl:'/api/audio/'+id,relativePath:mother.relativePath+` · CUE ${String(t.number).padStart(2,'0')}`,_cueStart:t.start,_cueFile:sheet.file,_cueNumber:t.number,_common:{...mother._common,album:repairTagText(sheet.title)||mother._common.album,albumartist:repairTagText(sheet.artist)||mother.artist}});
  }
 }
 return output;
}
