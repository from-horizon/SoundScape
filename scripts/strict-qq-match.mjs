import {sameText,sameArtists} from './text-normalize.mjs';
const norm=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
function versions(value){
 const s=String(value||'').normalize('NFKC').toLowerCase(),out=[];
 for(const [tag,pattern]of [['live',/\blive\b|\bconcert\b|现场|演唱会/],['instrumental',/\binstrumental\b|\bkaraoke\b|off[ -]?vocal|伴奏|纯音乐/],['remix',/\bremix\b|混音/],['rerecord',/re[ -]?record|重录|重新录制/],['remaster',/\bremaster(?:ed)?\b|重制|重製/],['acoustic',/\bacoustic\b|不插电/],['demo',/\bdemo\b/]])if(pattern.test(s))out.push(tag);
 return out.sort().join(',');
}
export function strictQQMatch(track,candidates){
 const unique=[...new Map(candidates.map(c=>[c.mid,c])).values()];
 const rows=unique.map(c=>{
  const title=!!norm(track.title)&&sameText(track.title,c.title),artist=sameArtists(track.artist,c.artists);
  const delta=Number.isFinite(track.duration)&&track.duration>0&&Number.isFinite(c.duration)&&c.duration>0?Math.abs(track.duration-c.duration):null;
  // 与自动获取保持一致：时长差 ≤3 秒即可，版本标识只用于优先排序，不再作为硬门槛。
  const duration=delta!==null&&delta<=3,version=versions(track.title+' '+(track.albumTitle||''))===versions(c.title+' '+c.album);
  const album=!!norm(track.albumTitle)&&sameText(track.albumTitle,c.album);
  return {...c,strict:title&&artist&&duration,albumEqual:album,versionEqual:version,delta,checks:{title,artist,duration,version},reasons:[title?'歌名一致':'歌名不同',artist?'歌手名单一致':'歌手名单不同或不完整',duration?`时长差 ${delta.toFixed(2)} 秒（≤3 秒）`:delta===null?'时长信息无效':`时长差 ${delta.toFixed(2)} 秒，超过 3 秒`,version?'版本标识一致':'现场 / 伴奏 / 混音等版本标识不同（仅作排序参考）',album?'专辑一致':'专辑不同或未提供']};
 });
 const passing=rows.filter(c=>c.strict),sameVersion=passing.filter(c=>c.versionEqual),sameAlbum=passing.filter(c=>c.albumEqual);
 const selected=sameVersion.length===1?sameVersion[0]:sameAlbum.length===1?sameAlbum[0]:passing.length===1?passing[0]:null;
 return {candidate:selected,reason:selected?'歌名、完整歌手与 ≤3 秒时长条件通过，已确认':passing.length?'多个版本均符合歌名、歌手和时长条件，需人工核对':'没有候选同时满足歌名、完整歌手和 ≤3 秒时长条件',candidates:rows.slice(0,10)};
}

/**
 * 放宽采纳：用于补齐仍缺歌词的曲目。
 * 1) 歌名一致 + 专辑一致 + 时长接近（默认 ≤15 秒）：同专辑同名曲目几乎不可能是另一首歌，
 *    母带/压制差异会让时长偏离几秒；
 * 2) 歌名一致 + 版本标记一致 + 歌手一致 + 时长差 ≤3 秒：本地专辑名常写成另一个语言或精选集名，
 *    这时以“同一位歌手的同一版本”为准；
 * 3) 开启 sameAlbumOnly 时（批量补词专用）：专辑一致 + 时长差 ≤2 秒 + 歌手一致，
 *    用于本地歌名是拼音/日文译名的情况——同一张专辑里时长几乎相同的就是同一首。
 * 歌手只作排序参考，因为本地标签常写成拼音、英文或“多位艺人”。
 */
export function albumLyricsMatch(track,candidates,{maxDelta=15,allowTies=false,sameAlbumOnly=false}={}){
 const unique=[...new Map(candidates.map(c=>[c.mid,c])).values()];
 const rows=unique.map(c=>{
  const title=!!norm(track.title)&&sameText(track.title,c.title);
  const album=!!norm(track.albumTitle)&&sameText(track.albumTitle,c.album);
  const delta=Number.isFinite(track.duration)&&track.duration>0&&Number.isFinite(c.duration)&&c.duration>0?Math.abs(track.duration-c.duration):null;
  const close=delta!==null&&delta<=maxDelta,tight=delta!==null&&delta<=3;
  const artist=sameArtists(track.artist,c.artists)===true;
  // 平台把对唱嘉宾一起列出时，只要本曲歌手在其中即可（如“王力宏”对“王力宏/Tony Bennett”）。
  const primary=!!norm(track.artist)&&(c.artists||[]).some((name)=>sameText(track.artist,name));
  const version=versions(track.title+' '+(track.albumTitle||''))===versions(c.title+' '+c.album);
  const sameAlbumEdition=title&&album&&close&&version,sameVersionRecording=title&&version&&(artist||primary)&&tight;
  const sameAlbumSlot=album&&artist&&version&&delta!==null&&delta<=2&&!title;
  return {...c,albumEqual:album,titleEqual:title,artistEqual:artist,delta,tier:sameAlbumEdition?1:sameVersionRecording?2:sameAlbumSlot&&sameAlbumOnly?3:0,acceptable:sameAlbumEdition||sameVersionRecording||(sameAlbumOnly&&sameAlbumSlot),reasons:[title?'歌名一致':'歌名不同',album?'专辑一致':'专辑不同',close?`时长差 ${delta.toFixed(2)} 秒（≤${maxDelta} 秒）`:delta===null?'时长信息无效':`时长差 ${delta.toFixed(2)} 秒，超过 ${maxDelta} 秒`,artist?'歌手一致':'歌手不一致（仅作排序参考）',version?'版本标识一致':'版本标识不同']};
 });
 const passing=rows.filter(c=>c.acceptable).sort((a,b)=>a.tier-b.tier||(Number(!!b.artistEqual)-Number(!!a.artistEqual))||a.delta-b.delta);
 const best=passing[0]||null;
 // 两个同样接近的候选（同曲不同上传）默认不替用户拍板；批量补词时可以按最接近的确定。
 const tied=best&&!allowTies&&passing.some(c=>c!==best&&c.tier===best.tier&&Math.abs(c.delta-best.delta)<0.5);
 return {candidate:tied?null:best,reason:best?(tied?'多个候选同样接近，需人工核对':best.tier===1?'同专辑、同歌名且时长接近，已采纳':best.tier===2?'同歌名、同版本且歌手一致，已采纳':'同专辑、同时长（歌名为拼音或译名），已采纳'):`没有候选同时满足“同专辑 + 同歌名 + 时长差 ≤${maxDelta} 秒”或“同歌名 + 同版本 + 歌手一致 + ≤3 秒”`,candidates:rows.slice(0,10)};
}
