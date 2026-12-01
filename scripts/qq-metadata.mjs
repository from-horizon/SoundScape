import fs from 'node:fs/promises';
import path from 'node:path';
import {usableAssetLyrics} from './asset-matching.mjs';
import {metadataFetch} from './metadata-network.mjs';
import {sameText,sameArtists,searchVariants} from './text-normalize.mjs';
const midPattern=/^[A-Za-z0-9]{10,20}$/;
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export const trackKey=t=>JSON.stringify([t.title,t.artist,t.albumTitle,Math.round(t.duration||0)]);
export function rankSong(song,track){
 const artists=(song.singer||[]).map(s=>String(s.name||'')).filter(Boolean);
 const reasons=[];let score=0;
 if(norm(song.songname)===norm(track.title)){score+=4;reasons.push('歌名相同')}
 if(artists.some(a=>norm(a)===norm(track.artist))){score+=3;reasons.push('歌手相同')}
 if(track.duration>0&&song.interval>0&&Math.abs(track.duration-song.interval)<=3){score+=2;reasons.push('时长接近')}
 if(norm(song.albumname)===norm(track.albumTitle)){score++;reasons.push('专辑相同')}
 return {provider:'qq',providerName:'QQ 音乐',mid:String(song.songmid||''),title:String(song.songname||''),artists,album:String(song.albumname||''),albumMid:String(song.albummid||''),duration:Number(song.interval)||0,score,reasons,source:`https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(song.songmid)}`};
}
export function readLyrics(data,field="lyric"){
 if(data.code!==0||data.retcode&&data.retcode!==0)throw Error('QQ 音乐未返回可用歌词');
 let lyric=String(data[field]||'');
 if(!lyric.includes('[')&&/^[A-Za-z0-9+/=\r\n]+$/.test(lyric))lyric=Buffer.from(lyric,'base64').toString('utf8');
 lyric=lyric.replace(/&#(\d+);/g,(_,n)=>Number(n)<=0x10ffff?String.fromCodePoint(Number(n)):"").replace(/&apos;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
 if(!lyric.trim())throw Error('该版本暂无歌词');
 if(lyric.length>1024*1024)throw Error('歌词过大');
 return lyric;
}
export class QQMetadata {
 constructor(directory,{fetcher=metadataFetch,interval=800,sidecar,retries=1,retryDelay=400}={}){this.sidecar=sidecar;this.directory=directory;this.fetcher=fetcher;this.interval=interval;this.retries=retries;this.retryDelay=retryDelay;this.failures=0;this.blockedUntil=0;this.providerName='QQ 音乐';this.referer='https://y.qq.com/';this.tail=Promise.resolve();this.last=0;this.issued=new Map();this.coverCache=new Map()}
 async request(url,max=2*1024*1024){
  const task=this.tail.then(async()=>{
   if(Date.now()<this.blockedUntil)throw Error(`${this.providerName} 暂不可用，正在冷却；可切换其他来源`);
   const wait=Math.max(0,this.last+this.interval-Date.now());if(wait)await new Promise(r=>setTimeout(r,wait));this.last=Date.now();
   let response;
   for(let attempt=0;;attempt++){
    try{response=await this.fetcher(url,{headers:{Referer:this.referer,'User-Agent':'Mozilla/5.0'},redirect:'error',signal:AbortSignal.timeout(10000)});
     if(response.ok){this.failures=0;break;}
     const status=response.status;await response.body?.cancel();
     if(status===429){const header=response.headers.get('retry-after'),seconds=Number(header)||Math.max(0,(Date.parse(header)-Date.now())/1000)||30;this.blockedUntil=Date.now()+Math.min(120,Math.max(2,seconds))*1000;}
     const error=Object.assign(Error(`${this.providerName} 服务暂不可用 HTTP ${status}`),{transient:status>=500||status===429});throw error;
    }catch(error){
     // Redirects and 4xx are permanent for this request; only 5xx/429/timeout/network errors are retried.
     const transient=error.transient===true||error.transient===undefined&&!/HTTP (?:3\d\d|4\d\d)/.test(error.message);
     if(transient&&attempt<this.retries){await new Promise(r=>setTimeout(r,this.retryDelay*(attempt+1)));continue;}
     if(transient&&++this.failures>=2)this.blockedUntil=Date.now()+30000;
     throw error;
    }
   }
   const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>max)throw Error('QQ 音乐响应超过大小限制');chunks.push(chunk)}
   return {bytes:Buffer.concat(chunks),type:response.headers.get('content-type')||''};
  });this.tail=task.catch(()=>{});return task;
 }
 async searchOnce(track,keyword){
  if(!keyword||keyword.length>200)throw Error('搜索词需为 1–200 字');
  const url=new URL('https://c.y.qq.com/soso/fcgi-bin/client_search_cp');for(const[k,v]of Object.entries({w:keyword,format:'json',n:'20',p:'1'}))url.searchParams.set(k,v);
  const {bytes}=await this.request(url);let result;try{result=JSON.parse(bytes.toString('utf8'))}catch{throw Error('QQ 音乐返回异常，请稍后重试')}
  if(result.code!==0)throw Error('QQ 音乐暂不接受搜索请求');
  return (result.data?.song?.list||[]).map(s=>rankSong(s,track)).filter(s=>midPattern.test(s.mid)).sort((a,b)=>b.score-a.score);
 }
 // 本地标签可能是繁体或拼音，原样搜不到时改用简体或专辑名再搜一次。
 async searchByVariants(track,query,run){
  const base=String(`${track.title} ${track.artist}`).replace(/\s+/g,' ').trim();
  let songs=await run(String(query||base).trim());
  if(!Array.isArray(songs))songs=[];
  // 只有歌名、歌手与 ≤3 秒时长都吻合才算找到了，否则继续换关键词试。
  const hit=song=>sameText(track.title,song.title)&&sameArtists(track.artist,song.artists||[])&&!!(track.duration>0&&song.duration>0&&Math.abs(track.duration-song.duration)<=3);
  if(!query&&!songs.some(hit))for(const variant of searchVariants(track)){
   if(variant===base)continue;
   const more=await run(variant).catch(()=>[]);
   if(Array.isArray(more)&&more.length){songs=[...songs,...more.filter(song=>!songs.some(x=>x.mid===song.mid))].sort((a,b)=>b.score-a.score);if(songs.some(hit))break}
  }
  this.issued.set(track.id,{key:trackKey(track),songs:new Map(songs.map(s=>[s.mid,s]))});return songs;
 }
 async search(track,query){return this.searchByVariants(track,query,keyword=>this.searchOnce(track,keyword))}
 async fetchSupplement(track,candidate,need){
  const assets={lyrics:'',translation:'',coverBytes:undefined,errors:[]};
  if(need.lyrics)try{
   const url=new URL('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg');
   for(const[k,v]of Object.entries({songmid:candidate.mid,format:'json',nobase64:'1'}))url.searchParams.set(k,v);
   const data=JSON.parse((await this.request(url)).bytes.toString('utf8'));
   const lyrics=readLyrics(data);
   assets.lyrics=usableAssetLyrics(lyrics);
   // 同一次返回里带中文译文（trans），外文歌词可直接同步显示翻译。
   try{const translation=readLyrics(data,'trans');if(translation.trim()&&translation.trim()!==lyrics.trim())assets.translation=translation}catch{}
  }catch(error){assets.errors.push('歌词：'+error.message)}
  if(need.cover)try{
   if(!midPattern.test(candidate.albumMid))throw Error('候选缺少专辑封面标识');
   const response=await this.request(`https://y.gtimg.cn/music/photo_new/T002R500x500M000${candidate.albumMid}.jpg`,8*1024*1024);
   if(!response.type.startsWith('image/')||response.bytes[0]!==255||response.bytes[1]!==216)throw Error('未返回有效 JPEG 图片');
   assets.coverBytes=response.bytes;
  }catch(error){assets.errors.push('封面：'+error.message)}
  return assets;
 }
 directoryFor(track,mid){if(!/^track-[a-f0-9]+$/.test(track.id)||!midPattern.test(mid))throw Error('无效歌曲标识');return path.join(this.directory,track.id,mid)}
 async cached(track,{readOnly=false}={}){
  const automatic=await this.sidecar?.readAuto?.(track,trackKey(track));
  let primary=await this.cachedPrimary(track,{readOnly});
  if(!primary)return automatic||null;
  if(!automatic)return primary;
  if(primary.cover&&primary.storage==='user-data')try{
   const handle=await fs.open(primary.coverPath,'r'),head=Buffer.alloc(2);
   try{const stat=await handle.stat();await handle.read(head,0,2,0);if(!stat.isFile()||stat.size>8*1024*1024||head[0]!==255||head[1]!==216)primary={...primary,cover:false};}finally{await handle.close();}
  }catch{primary={...primary,cover:false};}
  return {...primary,...automatic,lyrics:automatic.lyrics?.trim()?automatic.lyrics:primary.lyrics,translation:automatic.lyrics?.trim()?automatic.translation||(automatic.lyrics.trim()===primary.lyrics?.trim()?primary.translation:''):primary.translation,cover:!!(primary.cover||automatic.cover),coverPath:automatic.cover?automatic.coverPath:primary.coverPath,cacheRoot:automatic.cover?automatic.cacheRoot:primary.cacheRoot};
 }
 async cachedPrimary(track,{readOnly=false}={}){
  const portable=await this.sidecar?.read(track,trackKey(track));
  try{
   const binding=JSON.parse(await fs.readFile(path.join(this.directory,track.id,'selection.json'),'utf8'));
   const dir=this.directoryFor(track,binding.mid),metadata=JSON.parse(await fs.readFile(path.join(dir,'metadata.json'),'utf8'));
   if(metadata.trackKey!==trackKey(track))return portable||null;
   const result={...metadata,lyrics:await fs.readFile(path.join(dir,'lyrics.lrc'),'utf8').catch(()=>''),translation:await fs.readFile(path.join(dir,'translation.zh.lrc'),'utf8').catch(()=>''),cached:true,storage:'user-data',coverPath:metadata.cover?path.join(dir,'cover.jpg'):undefined,cacheRoot:this.directory};
   if(portable&&(Date.parse(portable.fetchedAt)||0)>=(Date.parse(result.fetchedAt)||0))return portable;
   if(result.cover&&norm(result.candidate?.album)!==norm(track.albumTitle))result.cover=false;
   return result;
  }catch{return portable||null}
 }
 async migrateFlat(track){
  if(!this.sidecar?.writeAssets)return;
  const old=await this.cachedPrimary(track,{readOnly:true});if(!old)return;
  let coverBytes;if(old.cover&&old.coverPath)try{const stat=await fs.stat(old.coverPath);if(stat.isFile()&&stat.size<=8*1024*1024)coverBytes=await fs.readFile(old.coverPath)}catch{}
  return this.sidecar.writeAssets(track,old,{lyrics:old.lyrics,translation:old.translation,coverBytes});
 }
 async fetchSelectedAssets(track,mid,candidate,fields,reuse){

  let lyrics=reuse?.lyrics||'',translation=reuse?.translation||'',coverBytes;const errors=[];
  if(fields!=='cover'&&(!lyrics||!reuse?.translationChecked)){
   try{
    const url=new URL('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg');
    for(const[k,v]of Object.entries({songmid:mid,format:'json',nobase64:'1'}))url.searchParams.set(k,v);
    const data=JSON.parse((await this.request(url)).bytes.toString('utf8'));
    lyrics=readLyrics(data);try{translation=readLyrics(data,'trans')}catch{translation=''}
   }catch(e){if(!lyrics)errors.push('歌词：'+e.message)}
  }
  if(fields!=='lyrics'&&reuse?.cover)coverBytes=await fs.readFile(reuse.coverPath).catch(()=>undefined);
  if(fields!=='lyrics'&&!coverBytes&&midPattern.test(candidate.albumMid)){
   try{
    const response=this.coverCache.get(candidate.albumMid)??await this.request(`https://y.gtimg.cn/music/photo_new/T002R500x500M000${candidate.albumMid}.jpg`,8*1024*1024);
    if(!response.type.startsWith('image/')||response.bytes[0]!==255||response.bytes[1]!==216)throw Error('返回的不是 JPEG 封面');
    this.coverCache.set(candidate.albumMid,response);if(this.coverCache.size>8)this.coverCache.delete(this.coverCache.keys().next().value);coverBytes=response.bytes;
   }catch(e){errors.push('封面：'+e.message)}
  }else if(fields!=='lyrics'&&!coverBytes)errors.push('封面：该版本没有专辑图片标识');
  if(fields==='cover'){lyrics='';translation='';}
  return {lyrics,translation,coverBytes,errors};
 }
 async select(track,mid,{fields='lyrics'}={}){
  if(!['lyrics','cover','both'].includes(fields))throw Error('请选择歌词或封面获取类型');
  const issued=this.issued.get(track.id),candidate=issued?.key===trackKey(track)?issued.songs.get(mid):undefined;
  if(!candidate)throw Error('请先为当前歌曲搜索并确认候选版本');
 const previous=await this.cached(track),reuse=previous?.mid===mid?previous:null;
 const selected=await this.fetchSelectedAssets(track,mid,candidate,fields,reuse);
 let {lyrics,translation,coverBytes}=selected;const errors=[...selected.errors];
 // The manual selection path must apply the same placeholder rejection as the automatic path;
 // otherwise "暂无歌词" is written as a valid-looking .lrc.
 if(lyrics)try{lyrics=usableAssetLyrics(lyrics)}catch(error){errors.push('歌词：'+error.message);lyrics=''}
 const metadata={candidate,mid,cover:!!coverBytes,errors,fetchedAt:reuse?.fetchedAt||new Date().toISOString(),source:candidate.source,trackKey:trackKey(track),translationChecked:true};
  const result={...metadata,lyrics,translation,cached:false};
  if(!lyrics&&!coverBytes)return result;
  let storageMessage='已保存到用户数据目录。';
  if(this.sidecar)return await this.sidecar.write(track,result,coverBytes);
  const dir=this.directoryFor(track,mid);await fs.mkdir(dir,{recursive:true});
  if(lyrics)await fs.writeFile(path.join(dir,'lyrics.lrc'),lyrics,'utf8');
  if(translation)await fs.writeFile(path.join(dir,'translation.zh.lrc'),translation,'utf8');
  if(coverBytes)await fs.writeFile(path.join(dir,'cover.jpg'),coverBytes);
  await fs.writeFile(path.join(dir,'metadata.json'),JSON.stringify(metadata,null,2),'utf8');
  await fs.writeFile(path.join(this.directory,track.id,'selection.json'),JSON.stringify({mid}),'utf8');
  return {...result,storage:'user-data',storageMessage,coverPath:coverBytes?path.join(dir,'cover.jpg'):undefined,cacheRoot:this.directory};
 }
}

/** Do not expose internal cache filenames; source links are restricted to QQ. */
export function publicQQResult(result){
 if(!result)return null;const {coverPath,cacheRoot,...value}=result;
 value.source=/^https:\/\/(?:y\.qq\.com\/|music\.163\.com\/)/.test(value.source||'')?value.source:'';
 return value;
}

