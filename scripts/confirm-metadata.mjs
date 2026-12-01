import {strictQQMatch} from './strict-qq-match.mjs';
import {trackKey} from './qq-metadata.mjs';
// A previously displayed candidate is a hint, never authority to write an arbitrary ID.
export async function confirmMetadata(store,providers,id,chosen,fields,inspect,remember,allowFallback=true){
 if(!['lyrics','cover'].includes(fields))throw Error('请选择仅歌词或仅封面');
 const record=store.trackRecord(id);if(!record||record.offline)throw Error('本地歌曲不可用');
 if(!chosen||typeof chosen.title!=='string'||!Array.isArray(chosen.artists)||!chosen.artists.every(s=>typeof s==='string')||typeof chosen.album!=='string')throw Error('候选资料无效，请重新搜索');
 const first=chosen.provider||(String(chosen.mid).startsWith('ne:')?'netease':'qq');providers.get(first);
 const track={...record.track,albumTitle:record.albumTitle},key=trackKey(track),reference={title:chosen.title,artist:chosen.artists.join(' / '),albumTitle:chosen.album,duration:chosen.duration};
 const names=allowFallback?[first,...Object.keys(providers.providers).filter(n=>n!==first)]:[first],errors=[];
 for(const name of names){const provider=providers.get(name);let candidate,stage='验证候选';
  try{
   const issued=provider.issued.get(id);
   if(name===first&&issued?.key===key){const known=issued.songs.get(chosen.mid);if(known&&strictQQMatch(reference,[known]).candidate)candidate=known;}
   if(!candidate){
    const fresh=await provider.search(track,(reference.title+' '+reference.artist).slice(0,200));
    if(name===first){const same=fresh.find(c=>c.mid===chosen.mid);if(same&&strictQQMatch(reference,[same]).candidate)candidate=same;}
    if(!candidate&&name!==first)candidate=strictQQMatch(reference,fresh).candidate;
   }
   if(!candidate)throw Error('该候选已变化或没有可唯一确认的同版本，请重新核对');
   if(name!==first&&fields==='cover'&&!strictQQMatch(reference,[candidate]).candidate?.albumEqual)throw Error('备用来源专辑不同，未更换封面');
   const latest=store.trackRecord(id);if(!latest||latest.offline||trackKey({...latest.track,albumTitle:latest.albumTitle})!==key)throw Error('本地曲目信息已变化');
   stage='获取'+(fields==='lyrics'?'歌词':'封面');
   const result=await provider.select(track,candidate.mid,{fields});
   if(result.errors?.length)throw Error(result.errors.join('；'));
   stage='验证保存';const checked=await inspect(id);
   const saved=fields==='lyrics'?['present','instrumental'].includes(checked.status):checked.cover?.status==='present';
   if(!saved)throw Error('资料未能保存为有效本地文件；请检查目录权限或已有空文件，应用未覆盖已有文件');
   remember(id,result);providers.confirmed(id,name,candidate.mid);
   return {result,checked,provider:name,fallback:name!==first};
  }catch(error){errors.push(`${provider.providerName} · ${stage}：${error.message}`);}
 }
 throw Error(errors.join('；'));
}
