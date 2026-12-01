import path from 'node:path';
import {QQMetadata,rankSong,trackKey} from './qq-metadata.mjs';
import {musicImageFormat} from './music-image.mjs';
import {usableAssetLyrics} from './asset-matching.mjs';
const id=value=>{const s=String(value||'');if(!/^\d{1,16}$/.test(s))throw Error('网易云歌曲标识无效');return s;};
export class NeteaseMetadata extends QQMetadata{
 constructor(directory,options={}){super(directory,options);this.providerName='网易云音乐';this.referer='https://music.163.com/';}
 async json(url){const data=JSON.parse((await this.request(url)).bytes.toString('utf8'));if(data.code!==200)throw Error(data.code===-462?'网易云限制此资料访问（-462），请换来源或使用单曲搜索':`网易云音乐未返回可用资料（${data.code||'异常响应'}）`);return data;}
 async searchOnce(track,keyword){
  if(!keyword||keyword.length>200)throw Error('搜索词需为 1–200 字');
  // /api/search/get/web 会被限流成 code 405（“操作频繁”），cloudsearch 接口稳定且字段更全。
  const url=new URL('https://music.163.com/api/cloudsearch/pc');for(const [k,v]of Object.entries({s:keyword,type:'1',limit:'10',offset:'0'}))url.searchParams.set(k,v);
  const data=await this.json(url),songs=(data.result?.songs||[]).map(s=>{
   const songId=id(s.id),album=s.al||s.album||{},artists=s.ar||s.artists||[],rank=rankSong({songmid:'ne:'+songId,songname:s.name,singer:artists,albumname:album.name,albummid:String(album.id||''),interval:Number(s.dt??s.duration)/1000},track);
   return {...rank,mid:'ne:'+songId,provider:'netease',providerName:'网易云音乐',songId,source:'https://music.163.com/song?id='+songId};
  }).sort((a,b)=>b.score-a.score);
  return songs;
 }
 async search(track,query){return this.searchByVariants(track,query,keyword=>this.searchOnce(track,keyword))}
 directoryFor(track,mid){if(!/^track-[a-f0-9]+$/.test(track.id)||!/^ne:\d{1,16}$/.test(mid))throw Error('无效歌曲标识');return path.join(this.directory,track.id,mid.replace(':','-'));}
 async fetchSelectedAssets(track,mid,candidate,fields){
  const songId=id(candidate.songId||mid.slice(3)),assets={lyrics:'',translation:'',coverBytes:undefined,errors:[]};
  if(fields!=='cover')try{
   const data=await this.json('https://music.163.com/api/song/lyric?id='+songId+'&lv=-1&tv=-1');
   const lyrics=String(data.lrc?.lyric||'').trim();if(!lyrics||lyrics.length>1024*1024)throw Error('该版本没有可用歌词');
   assets.lyrics=usableAssetLyrics(lyrics);const translation=String(data.tlyric?.lyric||'');if(translation.length<=1024*1024)assets.translation=translation;
  }catch(error){assets.errors.push('歌词：'+error.message);}
  if(fields!=='lyrics')try{
   const data=await this.json('https://music.163.com/api/song/detail/?ids='+encodeURIComponent(JSON.stringify([Number(songId)]))),song=data.songs?.find(s=>String(s.id)===songId);
   const pic=new URL((song?.album||song?.al)?.picUrl||'');
   if(!['http:','https:'].includes(pic.protocol)||pic.username||pic.password||pic.port||!pic.hostname.endsWith('.music.126.net'))throw Error('专辑图片来源无效');
   pic.protocol='https:';pic.searchParams.set('param','600y600');
   const image=await this.request(pic,8*1024*1024);if(!image.type.startsWith('image/')||!musicImageFormat(image.bytes))throw Error('未返回有效的 JPEG / PNG / WebP 封面');assets.coverBytes=image.bytes;
  }catch(error){assets.errors.push('封面：'+error.message);}
  return assets;
 }
 async fetchSupplement(track,candidate,need){
  const fields=need.lyrics&&need.cover?'both':need.cover?'cover':'lyrics';
  if(!need.lyrics&&!need.cover)return {lyrics:'',coverBytes:undefined,errors:[]};
  const assets=await this.fetchSelectedAssets(track,candidate.mid,candidate,fields);
  if(assets.lyrics)try{assets.lyrics=usableAssetLyrics(assets.lyrics)}catch(error){assets.lyrics='';assets.errors.push(error.message)}
  return assets;
 }
}

