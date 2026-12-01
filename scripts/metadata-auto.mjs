import {strictQQMatch,albumLyricsMatch} from './strict-qq-match.mjs'
import {trackKey} from './qq-metadata.mjs'

export async function autoSupplement(store,qq,id,inspect,remember=()=>{}){
 let local=await inspect(id);
 if(local.status==='unavailable')return {...local,auto:{state:'review',reason:'本地文件不可读取，未进行网络匹配',candidates:[]}};
 const initial=store.trackRecord(id);if(!initial||initial.offline)return local;
 const track={...initial.track,albumTitle:initial.albumTitle},key=trackKey(track);
 const need={lyrics:local.status==='missing',cover:local.cover?.status==='missing'};
 if(!need.lyrics&&!need.cover)return {...local,auto:{state:local.cover?.status==='unknown'?'review':'complete',reason:local.cover?.status==='unknown'?'本地封面读取不完整，网络结果不能证明本地无封面':'本地资料已完整，无需联网',candidates:[]}};
 if(!track.title?.trim()||/^(未知艺术家|未知歌手|unknown artist|群星|多位艺人|various artists)$/i.test(track.artist?.trim()||'')||!track.artist?.trim()||!Number.isFinite(track.duration)||track.duration<=0)return {...local,auto:{state:'review',reason:'歌名、完整歌手或有效时长不足，不能自动确认',candidates:[]}};
 try{
  const songs=await qq.search(track),decision=strictQQMatch(track,songs);
  let candidate=decision.candidate,reason=decision.reason;
  // 严格条件不成立时，同专辑 + 同歌名 + 时长接近（≤15 秒）也可采纳，用来补齐残留的空缺歌词。
  if(!candidate&&need.lyrics){
   const relaxed=albumLyricsMatch(track,songs);
   if(relaxed.candidate){candidate=relaxed.candidate;reason=relaxed.reason}
  }
  if(!candidate)return {...local,auto:{state:'review',reason,candidates:decision.candidates}};
  const assets=await qq.fetchSupplement(track,candidate,{...need,cover:need.cover&&candidate.albumEqual});
  if(need.cover&&!candidate.albumEqual)assets.errors.push('候选专辑与本地不同，封面需人工核对');
  // Recheck after network I/O so files added by the user are never replaced.
  const latest=store.trackRecord(id);
  if(!latest||latest.offline||trackKey({...latest.track,albumTitle:latest.albumTitle})!==key)throw Error('本地曲目信息已变化，请重新检测');
  local=await inspect(id);
  if(local.status!=='missing')assets.lyrics='';
  if(local.cover?.status!=='missing')assets.coverBytes=undefined;
  let written={lyrics:false,cover:false};
  if(assets.lyrics||assets.coverBytes?.length){
   if(!qq.sidecar?.writeAuto)throw Error('自动资料保存服务不可用');
   const saved=await qq.sidecar.writeAuto(track,{trackKey:key,mid:candidate.mid,candidate,source:candidate.source,fetchedAt:new Date().toISOString()},assets);
   written=saved.written;if(saved.cache)remember(id,saved.cache);
  }
  const after=await inspect(id),remaining=after.status==='missing'||after.cover?.status!=='present';
  return {...after,auto:{state:remaining?'review':'filled',reason:assets.errors.length?assets.errors.join('；'):remaining?'版本已确认，但部分资料仍待补齐':reason+'，已补齐缺失资料',candidate,candidates:decision.candidates,written}};
 }catch(error){return {...local,auto:{state:'failed',reason:error.message,candidates:[]}};}
}
