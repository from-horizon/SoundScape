import type {MusicLibrary} from './music-types';
import {buildFolderIndex,findFolderFiles,type FolderNode} from './folder-index';
export function renderFolderLineage(host:HTMLElement,library:MusicLibrary){
 let index=buildFolderIndex(library),query='',limit=240,current:FolderNode|undefined;
 const open=new Set(index.roots.map(n=>n.key)),closedSearch=new Set<string>();
 host.innerHTML='<div class="lineage-heading"><small>LOCAL PATH / 本地目录脉络</small><span id="lineage-count"></span></div><nav class="lineage-trail" aria-label="当前文件夹路径"></nav><div class="lineage-tree" aria-label="音乐文件夹层级"></div>';
 const tree=host.querySelector<HTMLElement>('.lineage-tree')!,trail=host.querySelector<HTMLElement>('.lineage-trail')!,count=host.querySelector<HTMLElement>('#lineage-count')!;
 function breadcrumbs(node?:FolderNode){trail.replaceChildren();if(!node){trail.textContent='从音乐根目录展开分类，点击文件定位歌曲。';return}const chain:FolderNode[]=[];for(let n:FolderNode|undefined=node;n;n=n.parent)chain.unshift(n);for(const n of chain){const button=document.createElement('button');button.type='button';button.textContent=n.parent?n.name:n.path;button.onclick=()=>{current=n;for(let p:FolderNode|undefined=n;p;p=p.parent){open.add(p.key);closedSearch.delete(p.key)}draw()};trail.append(button)}}
 function draw(){
  if(!host.isConnected)return;tree.replaceChildren();breadcrumbs(current);
  const matched=findFolderFiles(index.files,query),matches=new Set(matched),counts=new Map<string,number>();
  for(const f of matched)for(let n:FolderNode|undefined=f.folder;n;n=n.parent)counts.set(n.key,(counts.get(n.key)||0)+1);
  count.textContent=query?`${matched.length} 个匹配文件`:`${index.files.length} 首 · ${index.roots.length} 个根目录`;let budget=limit,truncated=false;
  const render=(node:FolderNode,parent:HTMLElement,isRoot=false)=>{
   if(query&&!counts.has(node.key))return;if(!isRoot&&budget--<=0){truncated=true;return}
   const wrapper=document.createElement('div');wrapper.className='lineage-node';const expanded=query?!closedSearch.has(node.key):open.has(node.key);
   const button=document.createElement('button');button.className='lineage-folder';button.type='button';button.dataset.folder=node.path;button.setAttribute('aria-expanded',String(expanded));if(current?.key===node.key)button.classList.add('is-current');
   const label=document.createElement('span');label.textContent=node.parent?node.name:node.path;const tally=document.createElement('small');tally.textContent=`${query?counts.get(node.key)||0:node.count} 首${node.offline?' · 离线':''}`;button.append(label,tally);button.onclick=()=>{current=node;if(query){expanded?closedSearch.add(node.key):closedSearch.delete(node.key)}else{expanded?open.delete(node.key):open.add(node.key)}draw()};wrapper.append(button);parent.append(wrapper);if(!expanded)return;
   const children=document.createElement('div');children.className='lineage-children';wrapper.append(children);
   for(const child of [...node.children.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}))){if(budget<=0){truncated=true;break}render(child,children)}
   for(const file of node.files){if(query&&!matches.has(file))continue;if(budget--<=0){truncated=true;break}const row=document.createElement('button');row.type='button';row.className='lineage-file';row.dataset.album=file.albumId;row.dataset.searchTrack=file.track.id;row.title=file.root+'/'+file.relative;const name=document.createElement('strong');name.textContent=file.name;const subtitle=document.createElement('small');subtitle.textContent=[file.track.title!==file.name?file.track.title:'',file.track.artist,file.track.offline?'离线':''].filter(Boolean).join(' · ');const ext=document.createElement('em');ext.textContent=file.track.format;const copy=document.createElement('span');copy.append(name,subtitle);row.append(copy,ext);row.onclick=()=>{current=node;breadcrumbs(node)};children.append(row)}
  };
  for(const root of index.roots)render(root,tree,true)
  if(!index.roots.length){const p=document.createElement('p');p.textContent='尚未配置音乐目录，请先在“音乐库”添加文件夹。';tree.append(p)}else if(query&&!matched.length){const p=document.createElement('p');p.textContent='未找到匹配的文件名、路径或音乐标签。';tree.append(p)}
  if(truncated){const more=document.createElement('button');more.className='text-button lineage-more';more.textContent='继续显示更多路径与文件 ↗';more.onclick=()=>{limit+=240;draw()};tree.append(more)}
 }
 draw();return {search(value:string){if(value!==query){query=value;limit=240;closedSearch.clear()}draw()},update(value:MusicLibrary){index=buildFolderIndex(value);current=current?index.nodes.get(current.key):undefined;draw()}};
}
