import type { MusicAlbum, MusicLibrary, MusicTrack } from '../music-types';
import { buildFolderIndex } from '../folder-index.ts';
import { escape as e } from './service.ts';

export interface AlbumNoteGroup { key: string; name: string; path: string; albums: Set<MusicAlbum> }

export function albumNoteGroups(library: MusicLibrary): AlbumNoteGroup[] {
  const index = buildFolderIndex(library);
  const groups = new Map<string, AlbumNoteGroup>();
  const members = new Map<AlbumNoteGroup, Map<string, Set<MusicTrack>>>();
  const add = (root: string, name: string) => {
    const path = root.replace(/[/\\]+$/, '') + '/' + name;
    const key = path.replaceAll('\\', '/').toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { key, name, path, albums: new Set() };
      groups.set(key, group);
      members.set(group, new Map());
    }
    return group;
  };
  for (const root of library.roots) {
    for (const name of root.folders ?? []) add(root.path, name);
  }
  for (const file of index.files) {
    const parts = file.relative.split('/').filter(part => part && part !== '.');
    if (parts.length < 2) continue;
    const group = add(file.root, parts[0]);
    const byAlbum = members.get(group)!;
    if (!byAlbum.has(file.albumId)) byAlbum.set(file.albumId, new Set());
    byAlbum.get(file.albumId)!.add(file.track);
  }
  const albums = new Map(library.albums.map(album => [album.id, album]));
  for (const [group, byAlbum] of members) {
    for (const [id, tracks] of byAlbum) {
      const album = albums.get(id)!;
      const scoped = album.tracks.filter(track => tracks.has(track));
      group.albums.add({ ...album, tracks: scoped, offline: scoped.every(track => track.offline) });
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) || a.path.localeCompare(b.path));
}
export function noteMarkup(groups:AlbumNoteGroup[],selected:string,matches?:Set<string>){
 const notes=['♪','♫','♩','♬'];
 return `<nav class="folder-notes" aria-label="音乐目录"><button data-folder="" ${!selected?'aria-current="true"':''}>全部专辑</button>${groups.filter(g=>!matches||[...g.albums].some(a=>matches.has(a.id))).map((g,i)=>`<button data-folder="${e(g.key)}" ${g.key===selected?'aria-current="true"':''} style="--note-offset:${[-4,3,-1,5][i%4]}px" title="${e(g.path)} · ${g.albums.size} 张专辑"><span class="note-glyph" aria-hidden="true">${notes[i%notes.length]}</span><span>${e(g.name)}</span></button>`).join('')}</nav>`;
}
