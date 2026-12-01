import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAlbumFolders,folderContents} from '../src/soundscape/album-folders.ts';
const album=(id,root,relative)=>({id,title:id,artist:'艺人',folder:root,rawGenres:[],tracks:[{id,albumId:id,sourceRoot:root,relativePath:relative}]});
const library=albums=>({roots:[{path:'D:/Music',status:'online'}],albums,genres:[]});
test('physical categories remain folders and album leaves use existing cards',()=>{
 const a=album('a','D:/Music','华语/周杰伦/专辑A/01.flac'),b=album('b','D:/Music','古典/专辑B/01.flac');
 const tree=buildAlbumFolders(library([a,b]));
 assert.equal(tree.home.path,'');
 assert.deepEqual(folderContents(tree.home).folders.map(n=>n.name),['Music']);
 assert.deepEqual(folderContents(tree.nodes.get('d:/music')).folders.map(n=>n.name),['华语','古典']);
 assert.equal(folderContents(tree.home).albums.length,0);
 const artist=tree.nodes.get('d:/music/华语/周杰伦');
 assert.deepEqual(folderContents(artist).albums,[a]);
 assert.equal(artist.parent.name,'华语');
 assert.equal(tree.home.allAlbums.size,2);
});
test('mixed direct albums and nested directories retain every release',()=>{
 const a=album('a','D:/Music','直接.flac'),b=album('b','D:/Music','分类/直接.flac'),c=album('c','D:/Music','分类/子类/专辑/曲目.flac');
 const tree=buildAlbumFolders(library([a,b,c]));
 assert.deepEqual(folderContents(tree.home).albums,[]);
 assert.deepEqual(folderContents(tree.nodes.get('d:/music')).albums,[a]);
 const category=tree.nodes.get('d:/music/分类');
 assert.deepEqual(folderContents(category).albums,[b]);
 assert.equal(folderContents(category).folders[0].name,'子类');
});
test('merged album appears under each physical root without duplicate cards',()=>{
 const a=album('a','D:/Music','古典/专辑/01.flac');
 a.tracks.push({...a.tracks[0],id:'b',sourceRoot:'E:/Backup',relativePath:'古典/专辑/02.flac'});
 const tree=buildAlbumFolders({...library([a]),roots:[{path:'D:/Music',status:'online'},{path:'E:/Backup',status:'offline'}]});
 assert.equal(tree.home.children.length,2);
 for(const key of ['d:/music/古典','e:/backup/古典'])assert.deepEqual(folderContents(tree.nodes.get(key)).albums,[a]);
 assert.equal(tree.home.allAlbums.size,1);
});
test('legacy metadata stays accessible after entering its folder',()=>{
 const a={id:'legacy',title:'Legacy',folder:'test',tracks:[]};
 const tree=buildAlbumFolders(library([a]));
 assert.deepEqual(folderContents(tree.home).albums,[]);
 assert.deepEqual(folderContents(tree.nodes.get('unfiled')).albums,[a]);
});
test('even a root containing only albums requires entering a folder',()=>{
 const a=album('a','D:/Music','专辑/01.flac');
 const tree=buildAlbumFolders(library([a]));
 assert.deepEqual(folderContents(tree.home).albums,[]);
 assert.equal(folderContents(tree.home).folders.length,1);
 assert.deepEqual(folderContents(tree.nodes.get('d:/music')).albums,[a]);
});
