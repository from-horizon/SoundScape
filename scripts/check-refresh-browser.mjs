import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';import http from 'node:http';import path from 'node:path';import assert from 'node:assert/strict';
const out=path.resolve('../refresh-validation');await fs.mkdir(out,{recursive:true});
const album=(id,folder)=>({id,title:'专辑 '+id,artist:'测试歌手',folder:'D:/Music/'+folder,genreId:'all',rawGenres:[],offline:false,producers:[],tracks:[0,1,2].map(i=>({id:id+'t'+i,albumId:id,title:i===0?'长标题'.repeat(35):'歌曲 '+i,artist:'测试歌手',duration:90,format:'WAV',browserPlayable:true,audioUrl:'/test.wav',sourceRoot:'D:/Music',relativePath:folder+'/'+i+'.wav'}))});
const albums=[album('a','华语/薛之谦/意外'),album('b','古典/莫扎特')],library={version:1,albums,roots:[{path:'D:/Music',status:'online'}],genres:[],scan:{running:false}};
const lists=[{id:'p1',name:'我的歌单',tracks:albums[0].tracks.map(t=>({id:t.id,trackId:t.id,available:true,track:t,...t})),createdAt:'2026-11-12',updatedAt:'2026-11-12'}];
const server=http.createServer(async(req,res)=>{const u=new URL(req.url,'http://localhost').pathname;if(u==='/test.wav'){res.setHeader('Content-Type','audio/wav');return res.end(await fs.readFile('work/ui-v1/audio/First Light.wav'));}if(u.startsWith('/api/')){let data={};if(u==='/api/library')data=library;if(u==='/api/playlists'){if(req.method==='POST'){let body='';for await(const b of req)body+=b;const name=JSON.parse(body).name;lists.push({id:'p2',name,tracks:[]});}data={playlists:lists};}if(u.includes('/api/lyrics/'))data={found:true,text:'[00:00]第一行歌词\n[00:03]第二行歌词\n[00:06]第三行歌词'};res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(data));}try{const file=path.join(path.resolve('dist'),u==='/'?'index.html':u);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.addInitScript(()=>localStorage.setItem('soundscape-history-v1',JSON.stringify(['bt1'])));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.folder-notes');
 assert.equal(await page.locator('#genre').count(),0);assert.equal(await page.locator('#content h1').count(),0);
 assert.equal(await page.locator('.library-toolbar button + #sort').count(),1);
 assert.equal(await page.locator('.topbar,#breadcrumb,[data-action="appearance-options"],[data-action="turntable-theme"]').count(),0);
 assert.equal(await page.locator('.sidebar-tools button').count(),2);
 assert.ok(await page.locator('#content').evaluate(e=>e.getBoundingClientRect().top<10));
 await page.evaluate(()=>{window.folderRequests=[];window.chrome.webview={postMessage:message=>window.folderRequests.push(message)};});
 await page.locator('.library-toolbar [data-action="import"]').click();
 assert.equal(await page.evaluate(()=>window.folderRequests[0].type),'pick-music-folder');
 await page.locator('.sidebar-tools [data-action="dock-side"]').click();await page.waitForTimeout(300);
 assert.equal(await page.locator('.soundscape').getAttribute('data-dock'),'right');
 await page.locator('.sidebar-tools [data-action="dock-side"]').click();await page.waitForTimeout(300);
 assert.equal(await page.locator('.soundscape').getAttribute('data-dock'),'left');
 assert.equal(await page.locator('[data-folder-toggle], [role="tree"]').count(),0);
 assert.ok(await page.locator('.folder-notes').evaluate(e=>e.clientHeight<=80&&getComputedStyle(e).backgroundImage==='none'));
 assert.equal(await page.locator('.album-grid .album-card').count(),2);
 await page.locator('.folder-notes [data-folder="d:/music/华语/薛之谦"]').click();
 assert.equal(await page.locator('.album-grid .album-card').count(),1);
 await page.locator('.folder-notes [data-folder=""]').click();
 assert.equal(await page.locator('.album-grid .album-card').count(),2);
 await page.screenshot({animations:'disabled',path:path.join(out,'01-compact-notes.png')});
 await page.locator('.album-grid [data-album="a"]').click();
 assert.equal(await page.locator('.album-management [data-action="import"]').count(),1);
 assert.equal(await page.locator('.album-management [data-action="scan"]').count(),1);
 assert.equal(await page.locator('.actions .primary').textContent(),'播放全部');
 assert.equal(await page.locator('.actions [data-action="album-qq"]').isVisible(),false);
 await page.locator('[data-action="enqueue-album"]').click();
 await page.locator('.sidebar [data-route="queue"]').click();assert.equal(await page.locator('[data-queue-row]').count(),3);
 assert.equal(await page.locator('[data-queue-move]').count(),0);
 const first=page.locator('[data-queue-row="at0"]'),last=page.locator('[data-queue-row="at2"]');const box=await last.boundingBox();await first.dragTo(last,{targetPosition:{x:30,y:box.height-2}});
 assert.deepEqual(await page.evaluate(()=>window.soundscape.player.queue.map(t=>t.id)),['at1','at2','at0']);
 await page.locator('[data-drag-id="at0"]').focus();await page.keyboard.press('Alt+ArrowUp');assert.deepEqual(await page.evaluate(()=>window.soundscape.player.queue.map(t=>t.id)),['at1','at0','at2']);
 await page.locator('[data-queue-play="at1"]').click();await page.waitForFunction(()=>window.soundscape.player.playing);
 await page.screenshot({animations:'disabled',path:path.join(out,'02-queue.png')});
 await page.locator('.sidebar [data-route="playing"]').click();assert.equal(await page.locator('#content [data-action="toggle"]').count(),0);
 assert.equal(await page.locator('.album-sleeve').count(),1);await page.locator('[data-action="playing-visual"]').click();
 assert.equal(await page.locator('.deck-stage [data-action="turntable-theme"]').count(),0);
 const trackBeforeSkin=await page.evaluate(()=>window.soundscape.player.currentTrack.id);
 assert.equal(await page.locator('.turntable').getAttribute('data-theme'),'porcelain');
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('soundscape-preferences-v1')).turntableTheme),'porcelain');
 assert.equal(await page.evaluate(()=>window.soundscape.player.currentTrack.id),trackBeforeSkin);assert.equal(await page.evaluate(()=>window.soundscape.player.playing),true);
 const aura=await page.locator('.listening').evaluate(e=>{const c=getComputedStyle(e,'::before');return {radius:c.borderRadius,mask:c.maskImage||c.webkitMaskImage,inset:c.inset};});assert.equal(aura.radius,'32px');assert.ok(aura.mask.includes('linear-gradient'));assert.equal(aura.inset,'0px');
 await page.waitForTimeout(350);const y1=await page.locator('#inline-lyrics').evaluate(e=>e.getBoundingClientRect().y);
 await page.evaluate(ts=>window.soundscape.playerController.play(ts.id,[ts]),albums[0].tracks[0]);await page.waitForFunction(()=>window.soundscape.player.playing);
 await page.waitForTimeout(350);const y2=await page.locator('#inline-lyrics').evaluate(e=>e.getBoundingClientRect().y);assert.ok(Math.abs(y2-y1)<2,JSON.stringify({y1,y2}));await page.screenshot({animations:'disabled',path:path.join(out,'03-playing.png')});
 await page.locator('.sidebar [data-route="playlists"]').click();assert.equal(await page.locator('#create-playlist').count(),0);assert.equal(await page.locator('.sidebar [data-route="playlists"]').getAttribute('title'),'歌单');
 await page.locator('[data-action="new-playlist"]').click();await page.locator('#create-playlist input[name=name]').fill('新歌单');await page.locator('#create-playlist button').click();await page.waitForFunction(()=>!document.querySelector('#dialog').open);await page.waitForFunction(()=>document.querySelectorAll('.cassette-card').length===2);assert.equal(await page.locator('.cassette-card').count(),2);await page.screenshot({animations:'disabled',path:path.join(out,'04-playlists.png')});
 await page.locator('.sidebar [data-route="history"]').click();assert.ok(await page.locator('.history-ticket').count());assert.ok((await page.locator('.history-tickets').textContent()).includes('时间未记录'));assert.equal(await page.locator('.frequent-artists').count(),1);await page.screenshot({animations:'disabled',path:path.join(out,'05-history.png')});
 await page.setViewportSize({width:800,height:650});await page.locator('.sidebar [data-route="playing"]').click();assert.ok(await page.locator('#content').evaluate(e=>e.scrollWidth<=e.clientWidth+1));await page.screenshot({animations:'disabled',path:path.join(out,'06-narrow.png')});
 assert.equal(await page.locator('.turntable').getAttribute('data-theme'),'porcelain');
 assert.equal(await page.locator('.turntable').getAttribute('data-theme'),'porcelain');
 const sidebarTools=await page.locator('.sidebar-tools').boundingBox(),sidebar=await page.locator('.sidebar').boundingBox();assert.ok(sidebarTools.y+sidebarTools.height<=sidebar.y+sidebar.height);
 const smallButtons=await page.locator('.sidebar-tools button').evaluateAll(nodes=>nodes.map(n=>({x:n.getBoundingClientRect().x,y:n.getBoundingClientRect().y})));assert.ok(Math.abs(smallButtons[0].y-smallButtons[1].y)<1&&smallButtons[1].x>smallButtons[0].x);
 await page.locator('[data-action="theme"]').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');assert.equal(await page.locator('.sidebar-tools [data-action="theme"]').getAttribute('aria-pressed'),'true');await page.screenshot({animations:'disabled',path:path.join(out,'07-dark.png')});assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify({compactNoteFoldersAndAlbumWall:true,toolbar:true,albumMenu:true,dragReorder:true,keyboardReorder:true,stableLyrics:true,playlistDialog:true,historyNoFabricatedTime:true,narrowAndDark:true,errors},null,2));console.log('PASS: compact notes, album actions, drag + keyboard ordering, stable lyrics, playlist dialog, history and responsive layouts');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}





