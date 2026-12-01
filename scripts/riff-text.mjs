/** Old Windows RIFF INFO often contains GBK bytes decoded as Latin-1. */
export function repairRiffText(value) {
  if(typeof value!=='string'||[...value].some(c=>c.charCodeAt(0)>255))return value;
  const bytes=Buffer.from(value,'latin1');
  if([...bytes].filter(b=>b>=128).length<4)return value;
  for(const encoding of ['utf-8','gb18030']){
    try{const decoded=new TextDecoder(encoding,{fatal:true}).decode(bytes);
      const han=[...decoded].filter(c=>/\p{Script=Han}/u.test(c)).length;
      const kana=[...decoded].filter(c=>/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c)).length;
      if((han>=2||kana>=2)&&!/[\u0000-\u001f\ufffd]/.test(decoded))return decoded;
    }catch{}
  }
  return value;
}
export function repairRiffMetadata(metadata){
 const replacements=new Map((metadata.native?.exif??[]).map(t=>[t.value,repairRiffText(t.value)]).filter(([a,b])=>a!==b));
 if(!replacements.size)return metadata;
 const common={...metadata.common};
 for(const field of ['title','album','artist','albumartist'])if(replacements.has(common[field]))common[field]=replacements.get(common[field]);
 for(const field of ['artists','genre'])if(Array.isArray(common[field]))common[field]=common[field].map(s=>replacements.get(s)??s);
 // Ripping software's generic placeholders carry no release identity. Use the
 // existing filename/folder fallback instead of merging unrelated unknown CDs.
 if(/^曲目\s*\d+$/u.test(common.title??''))delete common.title;
 if(/^未知唱片集(?:\s*\(.*\))?$/u.test(common.album??''))delete common.album;
 if(Array.isArray(common.genre))common.genre=common.genre.filter(s=>s!=='未知流派');
 return {...metadata,common};
}
