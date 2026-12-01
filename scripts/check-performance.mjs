import {fileURLToPath} from 'node:url';
import test from 'node:test';import assert from 'node:assert/strict';import os from 'node:os';import path from 'node:path';import {promises as fs} from 'node:fs';
import {MusicLibraryStore} from './music-library.mjs';import {createMusicServer} from './music-server.mjs';
test('service and cached library are available before slow cover hydration; ETag invalidates on data/rule changes',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-perf-'));const root=path.join(dir,'music'),folder=path.join(root,'Album');await fs.mkdir(folder,{recursive:true});await fs.writeFile(path.join(folder,'a.wav'),'fixture');
 const store=await new MusicLibraryStore({dataDir:path.join(dir,'data'),defaultRoots:[root],metadataParser:async()=>({common:{album:'Test',title:'Song',artist:'Test'},format:{duration:30}})}).init();await store.scan();
 const access=fs.access;let release;const gate=new Promise(r=>release=r);fs.access=async(file,...args)=>{if(file===path.join(folder,'.soundscapemusic'))await gate;return access(file,...args)};
 t.after(async()=>{release();fs.access=access;await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50})});
 const {server}=await createMusicServer({store,distDir:dir,autoScan:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r))});const origin='http://127.0.0.1:'+server.address().port;
 const first=await fetch(origin+'/api/library',{signal:AbortSignal.timeout(2000)});const initial=await first.json();assert.equal(initial.albums.length,1);assert.equal(initial.hydrating,true);
 const status=await(await fetch(origin+'/api/library/status')).json();assert.equal(status.hydrating,true);assert.equal(status.albums,undefined);release();
 for(let i=0;i<100;i++){if(!(await(await fetch(origin+'/api/library/status')).json()).hydrating)break;await new Promise(r=>setTimeout(r,10))}
 const stable=await fetch(origin+'/api/library');const tag=stable.headers.get('etag');const stableBody=await stable.json();assert.equal(stableBody.hydrating,false);assert.ok(tag);
 const unchanged=await fetch(origin+'/api/library',{headers:{'If-None-Match':tag}});assert.equal(unchanged.status,304);assert.equal(await unchanged.text(),'');
 store.index.albums[0].title='Changed';store.onChange();const changed=await fetch(origin+'/api/library',{headers:{'If-None-Match':tag}});assert.equal(changed.status,200);assert.equal((await changed.json()).albums[0].title,'Changed');
 const rules=JSON.parse(await fs.readFile(path.join(store.dataDir,'genre-rules.json'),'utf8'));rules.genres.forEach(g=>g.name+=' updated');await fs.writeFile(path.join(store.dataDir,'genre-rules.json'),JSON.stringify(rules));const ruleChange=await fetch(origin+'/api/library',{headers:{'If-None-Match':changed.headers.get('etag')}});assert.equal(ruleChange.status,200);
});

test('production retains the used font and excludes unreferenced weights from offline payload',async()=>{
 const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
 const build=JSON.parse(await fs.readFile(path.join(project,'dist/pwa-build.json'),'utf8'));
 assert.ok(build.files.includes('fonts/MiSans-Regular.woff2'));
 for(const name of ['Bold','Demibold','Light'])assert.ok(!build.files.includes('fonts/MiSans-'+name+'.woff2'));
 const cssFiles=(await fs.readdir(path.join(project,'dist/assets'))).filter(f=>f.endsWith('.css'));
 const css=(await Promise.all(cssFiles.map(f=>fs.readFile(path.join(project,'dist/assets',f),'utf8')))).join('');assert.match(css,/font-display:optional/);
});

