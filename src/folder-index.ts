import type {MusicLibrary,MusicTrack} from './music-types';
export interface FolderFile {albumId:string;albumTitle:string;track:MusicTrack;name:string;relative:string;root:string;search:string;folder:FolderNode}
export interface FolderNode {key:string;name:string;path:string;parent?:FolderNode;children:Map<string,FolderNode>;files:FolderFile[];count:number;offline:boolean}
const clean=(p:string)=>p.replace(/\\/g,'/').replace(/\/+$/,'');
const pathIdentity=(p:string)=>p.toLocaleLowerCase();
export const searchKey=(s:string)=>s.normalize('NFKC').toLocaleLowerCase();
export function buildFolderIndex(library:MusicLibrary){
 const roots:FolderNode[]=[],files:FolderFile[]=[],nodes=new Map<string,FolderNode>(),seen=new Set<string>();
 const rootFor=(path:string,offline=false)=>{const p=clean(path),key=pathIdentity(p);let node=nodes.get(key);if(!node){node={key,name:p.split('/').pop()||p,path:p,children:new Map(),files:[],count:0,offline};nodes.set(key,node);roots.push(node)}return node};
 for(const root of library.roots)rootFor(root.path,root.status==='offline');
 for(const album of library.albums)for(const track of album.tracks){
  const rootPath=track.sourceRoot||[...library.roots].sort((a,b)=>b.path.length-a.path.length).find(r=>{const p=pathIdentity(clean(album.folder)),base=pathIdentity(clean(r.path));return p===base||p.startsWith(base+'/')})?.path;
  if(!rootPath||!track.relativePath)continue;
  const relative=track.relativePath.replace(/\\/g,'/');if(relative.startsWith('/')||/^[A-Za-z]:/.test(relative))continue;
  const parts=relative.split('/').filter(p=>p&&p!=='.');if(!parts.length||parts.includes('..'))continue;
  const root=rootFor(rootPath),identity=pathIdentity(root.path+'/'+relative);if(seen.has(identity))continue;seen.add(identity);
  const name=parts.pop()!;let folder=root;folder.count++;
  for(const part of parts){const key=pathIdentity(folder.path+'/'+part);let child=folder.children.get(key);if(!child){child={key,name:part,path:folder.path+'/'+part,parent:folder,children:new Map(),files:[],count:0,offline:root.offline};folder.children.set(key,child);nodes.set(key,child)}folder=child;folder.count++}
  const entry={albumId:album.id,albumTitle:album.title,track,name,relative,root:root.path,search:searchKey([name,root.path,relative,album.title,track.title,track.artist,library.genres.find(g=>g.id===album.genreId)?.name||'',...album.rawGenres].join(' ')),folder};folder.files.push(entry);files.push(entry);
 }
 return {roots,files,nodes};
}
export function findFolderFiles(files:FolderFile[],query:string){const terms=searchKey(query.trim()).split(/\s+/).filter(Boolean);return terms.length?files.filter(f=>terms.every(term=>f.search.includes(term))):files}
