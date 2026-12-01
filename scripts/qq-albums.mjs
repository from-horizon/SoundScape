import {randomUUID} from 'node:crypto'
import {rankSong,trackKey} from './qq-metadata.mjs'
import {sameText,toSimplified} from './text-normalize.mjs'
const valid=mid=>/^(?:[A-Za-z0-9]{10,20}|ne:\d{1,16})$/.test(mid)
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')
export function titleSimilarity(local,online,artist=''){
 // 本地标签可能是繁体或拼音，先按同一文本快速判定，其余再算相似度。
 if(sameText(local,online))return 1;
 const clean=value=>{
  let s=toSimplified(String(value||'')).normalize('NFKC').toLowerCase().replace(/\.(flac|wav|ape|mp3|m4a|ogg|wv|tta)$/i,'').replace(/^\s*(?:cd\s*\d+\s*[-_. ]+)?\d{1,3}(?:\s*[-_.、)\]]+\s*|\s+)/i,'');
  const prefix=toSimplified(String(artist||'')).normalize('NFKC').toLowerCase();
  if(prefix&&s.startsWith(prefix)&&/^\s*[-–—]\s*/.test(s.slice(prefix.length)))s=s.slice(prefix.length).replace(/^\s*[-–—]\s*/,'');
  return norm(s);
 };
 const a=clean(local),b=clean(online);if(!a||!b)return 0;if(a===b)return 1;
 if((a.includes(b)||b.includes(a))&&(Math.min(a.length,b.length)>=4||/^[\p{Script=Han}]{2,}$/u.test(a.length<b.length?a:b)))return .96;
 if(Math.min(a.length,b.length)<4||Math.max(a.length,b.length)>500)return 0;
 const prev=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=1;i<=a.length;i++){let diagonal=prev[0];prev[0]=i;for(let j=1;j<=b.length;j++){const old=prev[j];prev[j]=Math.min(prev[j]+1,prev[j-1]+1,diagonal+(a[i-1]===b[j-1]?0:1));diagonal=old}}
 const lev=1-prev[b.length]/Math.max(a.length,b.length);
 const grams=s=>{const map=new Map();for(let i=0;i<s.length-1;i++)map.set(s.slice(i,i+2),(map.get(s.slice(i,i+2))||0)+1);return map};
 const ga=grams(a),gb=grams(b);let shared=0;for(const[k,v]of ga)shared+=Math.min(v,gb.get(k)||0);
 return Math.max(lev,2*shared/(a.length+b.length-2));
}
export function albumMatches(tracks,songs){
 const rows=tracks.map(track=>{
  const choices=songs.filter(s=>valid(s.songmid)).map(s=>{
   const similarity=titleSimilarity(track.title,s.songname,track.artist),delta=track.duration>0&&s.interval>0?Math.abs(track.duration-s.interval):null;
   return {song:s,similarity,delta};
  }).filter(s=>s.similarity>=.78).sort((a,b)=>b.similarity-a.similarity);
  const best=choices[0],clear=best&&(!choices[1]||(best.similarity===1&&choices[1].similarity<1)||best.similarity-choices[1].similarity>=.10-1e-9);
  const candidate=clear?rankSong(best.song,track):null;
  return {trackId:track.id,title:track.title,artist:track.artist,candidate,similarity:best?.similarity||0,reason:candidate?`歌名相似度 ${Math.round(best.similarity*100)}%${best.delta!==null?' · 时长差 '+Math.round(best.delta)+'秒'+(best.delta>Math.max(12,track.duration*.1)?'（版本时长不同）':''):''} · 请核对`:choices.length?'候选接近，待手动确认':'没有高相似度候选，待确认'};
 });
 const counts=new Map();for(const row of rows)if(row.candidate)counts.set(row.candidate.mid,(counts.get(row.candidate.mid)||0)+1);
 for(const row of rows)if(row.candidate&&counts.get(row.candidate.mid)>1){row.candidate=null;row.reason='对应关系重复，待手动确认'}
 return rows;
}
export class QQAlbums {
 constructor(provider){this.qq=provider;this.issued=new Map();this.plans=new Map();this.jobs=new Map()}
 async search(album,query){
  const first=await this.searchOnce(album,query);
  if(first.length||query)return first;
  const simplified=toSimplified(album.title);
  if(simplified===album.title)return first;
  return this.searchOnce(album,simplified).catch(()=>first);
 }
 async searchOnce(album,query){
  const url=new URL('https://c.y.qq.com/soso/fcgi-bin/client_search_cp');const keyword=String(query||toSimplified(album.title)).trim();if(!keyword||keyword.length>200)throw Error('专辑关键词需为1–200字')
  for(const[k,v]of Object.entries({w:keyword,t:'8',format:'json',n:'10',p:'1'}))url.searchParams.set(k,v)
  const result=JSON.parse((await this.qq.request(url)).bytes.toString('utf8'));if(result.code!==0)throw Error('专辑搜索暂不可用')
  const candidates=(result.data?.album?.list||[]).filter(a=>valid(a.albumMID)).map(a=>({mid:a.albumMID,title:a.albumName,artist:a.singerName,year:a.publicTime,count:a.song_count}))
  this.issued.set(album.id,new Map(candidates.map(a=>[a.mid,a])));return candidates
 }
 async plan(album,mid){
  const candidate=this.issued.get(album.id)?.get(mid);if(!candidate)throw Error('请先搜索并选择专辑版本')
  const url=new URL('https://c.y.qq.com/v8/fcg-bin/fcg_v8_album_info_cp.fcg');url.searchParams.set('albummid',mid);url.searchParams.set('format','json')
  const data=JSON.parse((await this.qq.request(url)).bytes.toString('utf8'));if(data.code!==0||!Array.isArray(data.data?.list)||data.data.mid!==mid)throw Error('无法读取该专辑的曲目列表')
  const tracks=album.tracks.filter(t=>!t.offline).map(t=>({...t,albumTitle:album.title})),rows=albumMatches(tracks,data.data.list)
  const songs=[...new Map(data.data.list.filter(s=>valid(s.songmid)).map(s=>[s.songmid,rankSong({...s,albummid:s.albummid||mid,albumname:s.albumname||candidate.title}, {})])).values()];
  const plan={id:randomUUID(),candidate,rows,songs,keys:tracks.map(t=>[t.id,trackKey(t)])};this.plans.set(album.id,plan)
  for(const row of rows)if(row.candidate){const track=tracks.find(t=>t.id===row.trackId);this.qq.issued.set(track.id,{key:trackKey(track),songs:new Map([[row.candidate.mid,row.candidate]])})}
  return {planId:plan.id,candidate,rows:rows.map((r,i)=>({...r,duration:tracks[i].duration})),songs}
 }
 start(album,resolve,apply,options={}){
  const fields=options.fields||'lyrics';if(!['lyrics','cover','both'].includes(fields))throw Error('无效资料类型');
  if(this.jobs.get(album.id)?.running)throw Error('此专辑正在获取资料')
  const plan=this.plans.get(album.id);if(!plan)throw Error('请先预览专辑曲目匹配')
  const current=album.tracks.filter(t=>!t.offline).map(t=>[t.id,trackKey({...t,albumTitle:album.title})]);if(JSON.stringify(current)!==JSON.stringify(plan.keys))throw Error('专辑内容已变化，请重新匹配')
  let rows=plan.rows.filter(r=>r.candidate);
  if(options.mappings!==undefined){
   if(options.planId!==plan.id)throw Error('预览已变化，请重新核对专辑');
   if(!Array.isArray(options.mappings)||options.mappings.length!==plan.rows.length)throw Error('请提交完整的曲目对应表');
   const tracks=new Map(plan.rows.map(r=>[r.trackId,r])),songs=new Map(plan.songs.map(s=>[s.mid,s])),seenTracks=new Set(),seenSongs=new Set();
   rows=[];
   for(const item of options.mappings){
    if(!item||!tracks.has(item.trackId)||seenTracks.has(item.trackId))throw Error('本地曲目对应关系不合法');seenTracks.add(item.trackId);
    if(item.mid==='')continue;
    if(!songs.has(item.mid)||seenSongs.has(item.mid))throw Error('歌曲不属于所选专辑，或被重复分配');seenSongs.add(item.mid);
    rows.push({...tracks.get(item.trackId),candidate:songs.get(item.mid)});
   }
  }
  if(!rows.length)throw Error('请至少选择一首对应歌曲');
  const keyMap=new Map(plan.keys);
  for(const row of rows)this.qq.issued.set(row.trackId,{key:keyMap.get(row.trackId),songs:new Map([[row.candidate.mid,row.candidate]])});
  const job={running:true,total:rows.length,completed:0,success:0,failed:0,skipped:plan.rows.length-rows.length,current:'',errors:[],storage:{musicFolder:0,userData:0}};this.jobs.set(album.id,job)
  void(async()=>{try{for(const row of rows){job.current=row.title;try{const track=resolve(row.trackId);if(!track||trackKey(track)!==new Map(plan.keys).get(row.trackId))throw Error('本地歌曲已变化');const result=await this.qq.select(track,row.candidate.mid,{fields});apply(track.id,result);if(result.storage==='music-folder')job.storage.musicFolder++;else if(result.storage==='user-data')job.storage.userData++;if(result.errors.length)throw Error(result.errors.join('；'));job.success++}catch(e){job.failed++;job.errors.push({title:row.title,error:e.message})}finally{job.completed++}}}finally{job.running=false;job.current=''}})()
  return job
 }
}
