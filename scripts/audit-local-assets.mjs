import fs from 'node:fs/promises';import path from 'node:path';
const data=process.argv[2];if(!data)throw Error('请提供应用数据目录');
const index=JSON.parse(await fs.readFile(path.join(data,'library-index.json'),'utf8'));
const folders=new Set(index.albums.flatMap(a=>a.tracks.map(t=>path.dirname(t._path)))),counts={albums:index.albums.length,tracks:index.albums.reduce((n,a)=>n+a.tracks.length,0),folders:folders.size,lrc:0,flatCovers:0,otherImages:0,legacyFolders:0},cache={};
for(const folder of folders)try{for(const e of await fs.readdir(folder)){if(/\.lrc$/i.test(e))counts.lrc++;else if(/\.cover\.(jpg|jpeg|png|webp)$/i.test(e))counts.flatCovers++;else if(/\.(jpg|jpeg|png|webp)$/i.test(e))counts.otherImages++;if(['.soundscapemusic','.rhine-music'].includes(e))counts.legacyFolders++;}}catch{}
for(const name of ['qq-cache-v1','legacy-music-cache-backups','file-metadata-v1']){const found={metadata:0,lrc:0,images:0};async function visit(folder){for(const e of await fs.readdir(folder,{withFileTypes:true})){if(e.isDirectory())await visit(path.join(folder,e.name));else if(e.isFile()){if(e.name==='metadata.json')found.metadata++;if(/\.lrc$/i.test(e.name))found.lrc++;if(/\.(jpg|png|webp)$/i.test(e.name))found.images++;}}}await visit(path.join(data,name));cache[name]=found;}
console.log(JSON.stringify({counts,cache},null,2));

