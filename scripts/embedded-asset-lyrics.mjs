import {parseFile} from 'music-metadata';import {usableAssetLyrics} from './asset-matching.mjs';
export async function embeddedAssetLyrics(store,id){
 const loc=store.trackPath?.(id);if(!loc||loc.cueNumber||loc.sacdTrack||/\.iso$/i.test(loc.path))return '';
 try{const metadata=await (store.parseFile||parseFile)(loc.path,{duration:false,skipCovers:true});for(const item of metadata.common?.lyrics||[]){let text=typeof item==='string'?item:item.text;
   if(!text&&item.syncText?.length)text=item.syncText.map(line=>{const ms=line.timestamp;return item.timeStampFormat===2&&Number.isFinite(ms)?`[${String(Math.floor(ms/60000)).padStart(2,'0')}:${(ms/1000%60).toFixed(2).padStart(5,'0')}]${line.text}`:line.text}).join('\n');
   if(text&&text.length<=1024*1024)try{return usableAssetLyrics(text)}catch{}
  }
  const common=metadata.common||{};
  if(common.genre?.some(g=>/^(?:instrumental|纯音乐|純音樂)$/i.test(String(g).trim()))||/[（(\[]\s*(?:instrumental(?: ver(?:sion)?\.?)?|off[ -]?vocal|纯音乐(?:版)?)\s*[）)\]]\s*$/i.test(common.title||''))return '纯音乐 请欣赏';
 }catch{}return '';
}
