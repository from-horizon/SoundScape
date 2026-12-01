import { buildFolderIndex } from "../folder-index.ts";
import type { MusicAlbum, MusicLibrary } from "../music-types";

export interface AlbumFolder {
  key: string;
  name: string;
  path: string;
  parent?: AlbumFolder;
  children: AlbumFolder[];
  albums: MusicAlbum[];
  allAlbums: Set<MusicAlbum>;
}

/** Keep physical paths separate, including releases merged across source roots. */
export function buildAlbumFolders(library: MusicLibrary) {
  const source = buildFolderIndex(library);
  const home: AlbumFolder = { key: "", name: "音乐目录", path: "", children: [], albums: [], allAlbums: new Set() };
  const nodes = new Map<string, AlbumFolder>([["", home]]);
  const albums = new Map(library.albums.map(a => [a.id, a]));
  for (const node of source.nodes.values()) {
    nodes.set(node.key, { key: node.key, name: node.name, path: node.path, children: [], albums: [], allAlbums: new Set() });
  }
  for (const node of source.nodes.values()) {
    const target = nodes.get(node.key)!;
    target.parent = node.parent ? nodes.get(node.parent.key)! : home;
    target.parent.children.push(target);
    target.albums = [...new Set(node.files.map(f => albums.get(f.albumId)).filter((a): a is MusicAlbum => !!a))];
  }
  // Album directories are represented by their existing album cards. Containers
  // with subdirectories remain navigable, including mixed tracks + subfolders.
  function collect(node: AlbumFolder) {
    node.albums.forEach(a => node.allAlbums.add(a));
    node.children.forEach(child => { collect(child); child.allAlbums.forEach(a => node.allAlbums.add(a)); });
  }
  collect(home);
  home.albums = library.albums.filter(a => !home.allAlbums.has(a));
  home.albums.forEach(a => home.allAlbums.add(a));
  // The landing page contains folders only, even with a single music root.
  // Keep older entries without path metadata accessible through a folder too.
  if (home.albums.length) {
    const unfiled: AlbumFolder = { key: "unfiled", name: "未归类专辑", path: "", parent: home, children: [], albums: home.albums, allAlbums: new Set(home.albums) };
    nodes.set(unfiled.key, unfiled);
    home.children.push(unfiled);
    home.albums = [];
  }
  return { home, nodes };
}

export function folderContents(folder: AlbumFolder) {
  if (folder.key === "") return { folders: folder.children, albums: [] };
  const folders = folder.children.filter(child => child.children.length > 0 || child.albums.length === 0);
  const albums = [...new Set([...folder.albums, ...folder.children.filter(child => child.children.length === 0).flatMap(child => child.albums)])];
  return { folders, albums };
}
