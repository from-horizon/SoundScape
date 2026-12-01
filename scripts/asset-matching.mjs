import {plain,sameText,sameArtists,named} from './text-normalize.mjs';
export const assetNorm=plain;
export const validAssetArtist=named;
// 繁体与拼音标签同样可匹配：比较走原样、简体、拼音三条通道。
export function matchingAssets(track,candidates){
 return candidates.filter(c=>named(track.artist)&&c.artists?.length&&c.artists.every(named)&&plain(track.title)&&sameText(track.title,c.title)&&sameArtists(track.artist,c.artists)&&Number.isFinite(track.duration)&&track.duration>0&&Number.isFinite(c.duration)&&c.duration>0&&Math.abs(track.duration-c.duration)<=3)
 .sort((a,b)=>Number(sameText(b.album,track.albumTitle))-Number(sameText(a.album,track.albumTitle))||Math.abs(track.duration-a.duration)-Math.abs(track.duration-b.duration)||(b.score||0)-(a.score||0)||String(a.mid).localeCompare(String(b.mid)));
}
// Only an explicit statement establishes instrumental music. Empty/no-lyrics responses do not.
export function usableAssetLyrics(value){
 const raw=String(value||'').trim(),lines=raw.replace(/\[[^\]\r\n]*\]/g,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 const pure=/^(?:纯音乐(?:\s*[，,]?\s*请欣赏)?|此歌曲为没有填词的纯音乐(?:\s*[，,]?\s*请(?:您)?欣赏)?|純音樂(?:\s*[，,]?\s*請欣賞)?|instrumental(?: music)?)[。.!！\s]*$/i;
 if(lines.length&&lines.every(l=>pure.test(l)))return '纯音乐 请欣赏';
 if(!lines.length||lines.every(l=>/^(?:暂无歌词|暂时没有歌词|无歌词|no lyrics(?: available)?)[。.!！\s]*$/i.test(l)))throw Error('来源未提供歌词，不能据此判断为纯音乐');
 return raw;
}


