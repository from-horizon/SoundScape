import {randomUUID} from 'node:crypto';
import {QQAlbums,albumMatches} from './qq-albums.mjs';
import {rankSong,trackKey} from './qq-metadata.mjs';
import {toSimplified} from './text-normalize.mjs';
export class NeteaseAlbums extends QQAlbums{
 async searchOnce(album,query){
  const keyword=String(query||toSimplified(album.title)).trim();if(!keyword||keyword.length>200)throw Error('专辑关键词需为 1–200 字');
  const url=new URL('https://music.163.com/api/cloudsearch/pc');for(const[k,v]of Object.entries({s:keyword,type:'10',limit:'10',offset:'0'}))url.searchParams.set(k,v);
  const data=await this.qq.json(url),candidates=(data.result?.albums||[]).filter(a=>/^\d{1,16}$/.test(String(a.id))).map(a=>({mid:'ne:'+a.id,title:a.name,artist:a.artist?.name||a.artists?.map(s=>s.name).join(' / ')||'',count:a.size||a.songCount||0,provider:'netease',providerName:'网易云音乐'}));
  this.issued.set(album.id,new Map(candidates.map(c=>[c.mid,c])));return candidates;
 }
 async plan(album,mid){
  const candidate=this.issued.get(album.id)?.get(mid);if(!candidate||!/^ne:\d{1,16}$/.test(mid))throw Error('请先搜索并选择网易云专辑');
  const data=await this.qq.json('https://music.163.com/api/v1/album/'+mid.slice(3));if(!Array.isArray(data.songs))throw Error('网易云专辑曲目不可用');
  const tracks=album.tracks.filter(t=>!t.offline).map(t=>({...t,albumTitle:album.title})),raw=data.songs.filter(s=>/^\d{1,16}$/.test(String(s.id))).map(s=>({songmid:'ne:'+s.id,songname:s.name,singer:s.artists||s.ar||[],albumname:data.album?.name??candidate.title,albummid:mid.slice(3),interval:Number(s.duration??s.dt)/1000}));
  const songs=raw.map(s=>({...rankSong(s,{}),provider:'netease',providerName:'网易云音乐',songId:s.songmid.slice(3),source:'https://music.163.com/song?id='+s.songmid.slice(3)})),byId=new Map(songs.map(s=>[s.mid,s]));
  const rows=albumMatches(tracks,raw).map(row=>({...row,candidate:row.candidate?byId.get(row.candidate.mid):null})),plan={id:randomUUID(),candidate,rows,songs,keys:tracks.map(t=>[t.id,trackKey(t)])};this.plans.set(album.id,plan);
  return {planId:plan.id,candidate,rows:rows.map((r,i)=>({...r,duration:tracks[i].duration})),songs};
 }
}
