import path from 'node:path';
const fold=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export function localLyricNames(entries,stem,track){
 const files=entries.filter(e=>e.isFile()&&/\.lrc$/i.test(e.name));
 const exact=files.find(e=>e.name.normalize('NFKC').toLowerCase()===(stem+'.lrc').normalize('NFKC').toLowerCase());if(exact)return [path.parse(exact.name).name];
 if(!track?.title)return [stem];
 const titles=[track.title];
 // A bilingual title's English translation may be absent in an existing Chinese LRC filename.
 if(/[\p{Script=Han}]/u.test(track.title)&&!/(?:live|remix|instrumental|伴奏|现场)/i.test(track.title))titles.push(track.title.replace(/[（(][A-Za-z\s'’.-]+[)）]\s*$/u,''));
 const allowed=new Set(titles.flatMap(t=>[fold(t),...(track.artist?[fold(t+' - '+track.artist),fold(track.artist+' - '+t)]:[])]));
 const found=files.filter(e=>allowed.has(fold(path.parse(e.name).name))&&!/\.zh(?:-cn)?\.lrc$/i.test(e.name));
 return found.length===1?[path.parse(found[0].name).name]:[stem];
}

// A CUE track number does not imply a shared physical audio file.
export function localAssetStem(file,location){
 const numbered=location.sacdTrack || (location.cueNumber && location.cueShared!==false ? location.cueNumber : undefined);
 return path.parse(file).name+(numbered?'.'+String(numbered).padStart(2,'0'):'');
}
