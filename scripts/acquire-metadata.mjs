import {trackKey} from './qq-metadata.mjs';
import fs from 'node:fs/promises';
import {stripTrackNumber,stripArtistPrefix,artistFromAlbum} from './text-normalize.mjs';
import {assetNorm,validAssetArtist as valid,matchingAssets,usableAssetLyrics} from './asset-matching.mjs';
import {albumLyricsMatch} from './strict-qq-match.mjs';
export {matchingAssets,usableAssetLyrics} from './asset-matching.mjs';
import {embeddedAssetLyrics} from './embedded-asset-lyrics.mjs';
import {embeddedAssetCover} from './embedded-asset-cover.mjs';
export async function acquireMetadata(store,providers,id,fields,inspect,remember=()=>{}){
 if(!['lyrics','cover'].includes(fields))throw Error('请选择封面或歌词');
 let local=await inspect(id);const original=store.trackRecord(id);
 if(!original||original.offline||local.status==='unavailable')return {...local,auto:{state:'failed',reason:'本地歌曲不可读取'}};
 // Cover completeness means a real album-level cover file exists, not just an embedded picture.
 if(fields==='lyrics'?['present','instrumental','narration'].includes(local.status):local.cover?.album==='present')return {...local,auto:{state:'complete',reason:local.status==='narration'?'曲目是 Demo/引子/对白，不需要歌词':'已有有效本地资料，已保留'}};
 const album=store.index?.albums?.find(a=>a.id===original.albumId);
 // 标签常缺歌手或把曲序号写进歌名（“01 六等星の夜”“玩 PLay”），匹配前先补齐。
 const artist=valid(original.track.artist)?original.track.artist:(valid(album?.artist)?album.artist:(artistFromAlbum(original.albumTitle)||original.track.artist));
 const track={...original.track,title:stripArtistPrefix(stripTrackNumber(original.track.title),artist)||original.track.title,artist,albumTitle:original.albumTitle},key=trackKey(track),errors=[];
 if(fields==='lyrics'){
  const embedded=await embeddedAssetLyrics(store,id);
  if(embedded){const saved=await providers.get('qq').sidecar.writeAuto(track,{trackKey:key,mid:'embedded',candidate:{title:track.title,artists:[track.artist],album:track.albumTitle,duration:track.duration},source:'embedded',fetchedAt:new Date().toISOString()},{lyrics:embedded,replaceInvalid:true});const checked=await inspect(id);if(['present','instrumental'].includes(checked.status))return {...checked,auto:{state:'filled',reason:'已将歌曲内嵌歌词保存为同名 LRC',written:saved.written}};}
 }else{
  // Materialise a local album cover from an existing track sidecar or the embedded picture.
  const bytes=local.cover?.track==='present'&&local.cover.trackPath?await fs.readFile(local.cover.trackPath).catch(()=>null):await embeddedAssetCover(store,id).catch(()=>null);
  if(bytes?.length)try{
   const saved=await providers.get('qq').sidecar.writeAlbumCover(track,bytes);
   if(saved.written){const checked=await inspect(id);return {...checked,auto:{state:'filled',reason:local.cover?.track==='present'?'已将本曲封面保存为专辑封面 cover.jpg':'已从音频内嵌图片生成专辑封面 cover.jpg',written:{cover:true}}};}
  }catch(error){errors.push('本地封面导出：'+error.message)}
 }
 if(!valid(track.artist)||!assetNorm(track.title)||!(track.duration>0))return {...local,auto:{state:'review',reason:'歌名、歌手或有效时长不足，无法按三项标准匹配'}};
 for(const name of ['qq','netease']){
  const provider=providers.get(name);
  try{
   let known=[];try{const loc=await provider.sidecar.paths(track),meta=await provider.sidecar.metadata(loc);known=[meta.lyrics,meta.cover].filter(Boolean).map(v=>({...v.candidate,mid:v.mid,provider:v.candidate?.provider||(String(v.mid).startsWith('ne:')?'netease':'qq')})).filter(c=>c.provider===name);}catch{}
   let candidates=matchingAssets(track,known),songs=[],relaxed=false;
   if(!candidates.length){songs=await provider.search(track);candidates=matchingAssets(track,songs);}
   // 严格条件不成立时，同专辑 + 同歌名 + 时长接近（≤15 秒）也可采纳歌词。
   if(!candidates.length&&fields==='lyrics'){
    const alt=albumLyricsMatch(track,Array.isArray(songs)?songs:[]);
    if(alt.candidate){candidates=[alt.candidate];relaxed=true}
   }
   if(!candidates.length){errors.push(provider.providerName+'：没有歌名、歌手相同且时长差 ≤3 秒的结果');continue;}
   // A compliant alternate may supply lyrics even when another edition has no lyric data.
   for(const candidate of candidates.slice(0,5))try{
    const assets=await provider.fetchSupplement(track,candidate,{lyrics:fields==='lyrics',cover:fields==='cover'});
    if(fields==='lyrics'){if(!assets.lyrics)throw Error(assets.errors?.join('；')||'来源未提供歌词，不能据此判断为纯音乐');assets.lyrics=usableAssetLyrics(assets.lyrics);}
    if(fields==='cover'&&!assets.coverBytes?.length)throw Error(assets.errors?.join('；')||'来源没有有效封面');
    const latest=store.trackRecord(id);if(!latest||latest.offline||trackKey({...latest.track,albumTitle:latest.albumTitle})!==key)throw Error('本地曲目信息已变化');
    local=await inspect(id);
    if(fields==='lyrics'?['present','instrumental','narration'].includes(local.status):local.cover?.status==='present')return {...local,auto:{state:'complete',reason:'已发现本地资料，已保留'}};
    assets.replaceInvalid=true;
    const saved=await provider.sidecar.writeAuto(track,{trackKey:key,mid:candidate.mid,candidate,source:candidate.source,fetchedAt:new Date().toISOString()},assets);
    const checked=await inspect(id),ok=fields==='lyrics'?['present','instrumental','narration'].includes(checked.status):checked.cover?.status==='present';
    if(!ok)throw Error('保存后未检出有效文件，请检查目录权限或已有无效文件');
    if(saved.cache)remember(id,saved.cache);providers.confirmed(id,name,candidate.mid);
    return {...checked,auto:{state:'filled',reason:provider.providerName+(relaxed?'：同专辑、同歌名且时长接近，已采纳歌词':'：三项标准通过，已保存到音乐文件目录'),written:saved.written}};
   }catch(error){errors.push(provider.providerName+' '+candidate.mid+'：'+error.message);}
  }catch(error){errors.push(provider.providerName+'：'+error.message);}
 }
 return {...local,auto:{state:'review',reason:errors.join('；')||'未找到可用资料；未将无歌词误判为纯音乐'}};
}

