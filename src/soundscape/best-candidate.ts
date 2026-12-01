type Song={title:string;artist:string;duration:number};
export type RankedCandidate={mid:string;title:string;artists:string[];album:string;duration:number};
const norm=(s:string)=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
function distance(a:string,b:string){a=norm(a).slice(0,200);b=norm(b).slice(0,200);if(!a||!b)return 1;let row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+Number(a[i-1]!==b[j-1]));row=next;}return row[b.length]/Math.max(a.length,b.length);}
const versions=(s:string)=>[...String(s).toLowerCase().matchAll(/\blive\b|现场|演唱会|\binstrumental\b|伴奏|\bremix\b|混音|\bacoustic\b|\bdemo\b|\bremaster(?:ed)?\b|重录/g)].map(m=>m[0]).sort().join('|');
export function bestCandidate<T extends RankedCandidate>(song:Song,album:string,candidates:T[]):T|undefined{
 const artist=(value:string)=>value.split(/\s*[、,，/&;；]\s*/).map(norm).filter(Boolean).sort().join('|');
 const ranked=candidates.filter(c=>c.mid&&norm(c.title)&&c.artists?.length).map(c=>{
  const title=distance(song.title,c.title),singer=distance(artist(song.artist),artist(c.artists.join(' / '))),record=distance(album,c.album);
  const delta=Number.isFinite(song.duration)&&song.duration>0&&Number.isFinite(c.duration)&&c.duration>0?Math.abs(song.duration-c.duration):Infinity;
  const duration=Number.isFinite(delta)?Math.min(1,delta/Math.max(2,Math.min(song.duration*.1,30))):1;
  const version=versions(song.title+' '+album)===versions(c.title+' '+c.album)?0:1;
  return {c,score:4*title+3*singer+2*duration+record+3*version,delta};
 }).sort((a,b)=>a.score-b.score||a.delta-b.delta||a.c.mid.localeCompare(b.c.mid));return ranked[0]?.c;
}
