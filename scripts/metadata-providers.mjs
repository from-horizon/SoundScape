import {autoSupplement} from './metadata-auto.mjs';
export class MetadataProviders{
 constructor(qq,netease){this.providers={qq,netease};this.lastSearch={};}
 get(name){if(!this.providers[name])throw Error('不支持的音乐来源');return this.providers[name];}
 confirmed(trackId,provider,mid){for(const [name,p]of Object.entries(this.providers)){const issued=p.issued?.get(trackId);if(name===provider&&issued?.songs.has(mid))issued.songs=new Map([[mid,issued.songs.get(mid)]]);else p.issued?.delete(trackId);}delete this.lastSearch[trackId];}
 async search(track,query,provider='auto'){
  if(provider!=='auto')return this.get(provider).search(track,query);
  const failures=[];
  for(const name of ['qq','netease'])try{const candidates=await this.get(name).search(track,query);if(candidates.length){this.lastSearch[track.id]={provider:name,note:failures.join('；')};return candidates;}}catch(error){failures.push(`${this.get(name).providerName}：${error.message}`);}
  if(failures.length)throw Error(failures.join('；'));return [];
 }
 async auto(store,id,inspect,remember){
  const results=[];
  for(const name of ['qq','netease']){
   const result=await autoSupplement(store,this.get(name),id,inspect,remember);results.push(result);
   if(['complete','filled'].includes(result.auto?.state))break;
  }
  const last=results.at(-1),written={lyrics:results.some(r=>r.auto?.written?.lyrics),cover:results.some(r=>r.auto?.written?.cover)};
  if(last.auto){last.auto.written=written;last.auto.reason=results.map((r,i)=>`${this.get(i===0?'qq':'netease').providerName}：${r.auto?.reason||r.reason||'未完成'}`).join('；');last.auto.candidates=results.flatMap(r=>r.auto?.candidates||[]).slice(0,20);}
  if(last.auto?.state==='filled'&&last.auto.candidate?.mid)this.confirmed(id,last.auto.candidate.provider||(results.length===1?'qq':'netease'),last.auto.candidate.mid);
  return last;
 }
}
