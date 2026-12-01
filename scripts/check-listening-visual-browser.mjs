import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
const out=path.resolve('../listening-visual-validation');await fs.mkdir(out,{recursive:true});
const tracks=[0,1].map(i=>({id:'visual-'+i,albumId:'album-visual',title:i?'长歌曲名称'.repeat(30):'Midnight Lines',artist:'SOUNDSCAPE Studio',duration:90,format:'WAV',bitsPerSample:16,sampleRate:44100,browserPlayable:true,audioUrl:'/test.wav',sourceRoot:'D:/Fixture',relativePath:i+'.wav'}));
const album={id:'album-visual',title:'After the light',artist:'SOUNDSCAPE Studio',folder:'D:/Fixture',genreId:'all',rawGenres:[],producers:[],offline:false,tracks,coverUrl:'/cover.svg'};
const library={version:1,albums:[album],roots:[],genres:[],scan:{running:false}};
const cover=`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><defs><linearGradient id="b" x2="1" y2="1"><stop stop-color="#193C52"/><stop offset="1" stop-color="#0F202D"/></linearGradient></defs><rect width="800" height="800" fill="url(#b)"/><circle cx="495" cy="310" r="202" fill="#D8A570"/><path d="M0 510Q205 385 380 510T800 500V800H0Z" fill="#53737A"/><path d="M0 600Q240 460 432 600T800 575V800H0Z" fill="#253F50"/><text x="64" y="80" font-family="Arial" font-size="19" fill="#ECE7D9" letter-spacing="5">SOUNDSCAPE STUDIO</text><text x="64" y="701" font-family="Arial" font-size="52" fill="#ECE7D9">After the light</text><text x="67" y="747" font-family="Arial" font-size="14" fill="#BDCAC9" letter-spacing="3">LOCAL AUDIO / 01</text></svg>`;
const server=http.createServer(async(req,res)=>{
 const route=new URL(req.url,'http://localhost').pathname;
 if(route==='/cover.svg'){res.setHeader('Content-Type','image/svg+xml');return res.end(cover);}
 if(route==='/test.wav'){res.setHeader('Content-Type','audio/wav');return res.end(await fs.readFile('work/ui-v1/audio/First Light.wav'));}
 if(route.startsWith('/api/')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(route==='/api/library'?library:route.startsWith('/api/lyrics/')?{found:true,text:Array.from({length:25},(_,i)=>`[${String(i).padStart(2,'0')}:00]${['灯光越过窗沿','Listen to the quiet','Keep the moment close'][i%3]}`).join('\n')}:{playlists:[]}));}
 try{const file=path.join(path.resolve('dist'),route==='/'?'index.html':route);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
const region=()=>page.locator('#inline-lyrics').evaluate(e=>{const r=e.getBoundingClientRect();return {top:r.top,left:r.left,height:r.height,width:r.width}});
try{
 await page.goto(origin);await page.evaluate(()=>localStorage.setItem('soundscape-preferences-v1',JSON.stringify({turntableTheme:'amber'})));await page.reload();await page.waitForFunction(()=>window.soundscape?.library.albums.length===1);
 await page.evaluate(tracks=>window.soundscape.playerController.play(tracks[0].id,tracks),tracks);await page.waitForFunction(()=>window.soundscape.player.playing);
 await page.locator('.sidebar [data-route="playing"]').click();await page.waitForSelector('.album-sleeve img');await page.locator('.album-sleeve img').evaluate(img=>img.decode());
 assert.equal(await page.locator('.listening-visual').getAttribute('data-view'),'cover');assert.equal(await page.locator('.disc-rotor').count(),0);assert.equal(await page.locator('#content [data-action="toggle"]').count(),0);
 assert.equal(await page.locator('.album-sleeve img').evaluate(e=>getComputedStyle(e).objectFit),'contain');
 const sleeveStyle=await page.locator('.album-sleeve').evaluate(e=>({border:getComputedStyle(e).borderTopWidth,padding:getComputedStyle(e).padding,shadow:getComputedStyle(e).boxShadow}));assert.equal(sleeveStyle.border,'0px');assert.equal(sleeveStyle.padding,'0px');assert.notEqual(sleeveStyle.shadow,'none');assert.equal(await page.locator('.sleeve-image').evaluate(e=>getComputedStyle(e).borderRadius),'18px');
 await page.locator('.listening').evaluate(e=>Promise.all(e.getAnimations({subtree:false}).map(a=>a.finished.catch(()=>{}))));
 const checkAlbumText=async()=>{
   const box=await page.locator('.now-details [data-album]').evaluate(button=>{
     const b=button.getBoundingClientRect(),p=button.parentElement.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(button);const text=range.getBoundingClientRect();
     return {buttonTop:b.top,buttonBottom:b.bottom,parentTop:p.top,parentBottom:p.bottom,textTop:text.top,textBottom:text.bottom};
   });
   assert.ok(box.buttonTop>=box.parentTop&&box.buttonBottom<=box.parentBottom+1,JSON.stringify(box));
   assert.ok(box.textTop>=box.parentTop&&box.textBottom<=box.parentBottom+1,JSON.stringify(box));
 };
 await checkAlbumText();await page.locator('.now-details [data-album]').focus();await checkAlbumText();
 const navigationBefore=await page.evaluate(()=>({id:window.soundscape.player.currentTrack.id,queue:window.soundscape.player.queue.map(t=>t.id)}));
 await page.locator('.now-details [data-album]').focus();await page.keyboard.press('Enter');
 await page.waitForSelector('.album-heading');assert.equal(await page.locator('.album-heading h1').textContent(),album.title);
 await page.locator('.sidebar [data-route="playing"]').click();
 await page.locator('.now-details [data-artist]').click();await page.waitForSelector('#search');assert.equal(await page.locator('#search').inputValue(),album.artist);assert.equal(await page.locator('.album-card').count(),1);
 await page.locator('.album-card').click();await page.waitForSelector('.album-heading');
 await page.locator('.sidebar [data-route="playing"]').click();
 const navigationAfter=await page.evaluate(()=>({id:window.soundscape.player.currentTrack.id,queue:window.soundscape.player.queue.map(t=>t.id)}));assert.deepEqual(navigationAfter,navigationBefore);assert.equal(await page.evaluate(()=>window.soundscape.player.playing),true);
 await page.locator('.listening').evaluate(e=>Promise.all(e.getAnimations({subtree:false}).map(a=>a.finished.catch(()=>{}))));
 const originalRegion=await region();await page.evaluate(()=>window.originalLyrics=document.querySelector('#inline-lyrics'));
 await page.screenshot({animations:'disabled',path:path.join(out,'01-cover-view.png')});
 const card=page.locator('.album-sleeve'),box=await card.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width+100,box.y+box.height+100,{steps:8});
 const offsets=await card.evaluate(e=>({x:parseFloat(e.style.getPropertyValue('--sleeve-x')),y:parseFloat(e.style.getPropertyValue('--sleeve-y')),rx:parseFloat(e.style.getPropertyValue('--sleeve-rx')),ry:parseFloat(e.style.getPropertyValue('--sleeve-ry'))}));assert.ok(offsets.x>0&&offsets.x<=10&&offsets.y>0&&offsets.y<=10&&Math.abs(offsets.rx)<=3&&Math.abs(offsets.ry)<=3);
 await page.screenshot({animations:'disabled',path:path.join(out,'02-cover-drag.png')});await page.mouse.up();await page.waitForTimeout(320);assert.equal(await card.evaluate(e=>e.style.getPropertyValue('--sleeve-x')),'');assert.deepEqual(await region(),originalRegion);
 const before=await page.evaluate(()=>({track:window.soundscape.player.currentTrack.id,queue:window.soundscape.player.queue.map(t=>t.id),time:window.soundscape.playbackTime}));
 await page.locator('[data-action="playing-visual"]').click();assert.equal(await page.locator('.turntable').count(),1);assert.equal(await page.locator('.turntable image').count(),0);assert.equal(await page.locator('.album-sleeve').count(),0);assert.deepEqual(await region(),originalRegion);assert.equal(await page.evaluate(()=>window.originalLyrics===document.querySelector('#inline-lyrics')),true);
 assert.equal(await page.locator('.deck-skin').count(),0);assert.equal(await page.locator('.turntable').getAttribute('data-theme'),'porcelain');assert.match(await page.locator('.turntable').getAttribute('aria-label'),/瓷白/);
 assert.equal(await page.locator('.disc-rotor').evaluate(e=>getComputedStyle(e).animationPlayState),'running');
 await page.screenshot({animations:'disabled',path:path.join(out,'03-deck-porcelain.png')});
 const after=await page.evaluate(()=>({track:window.soundscape.player.currentTrack.id,queue:window.soundscape.player.queue.map(t=>t.id),time:window.soundscape.playbackTime,playing:window.soundscape.player.playing}));assert.equal(after.track,before.track);assert.deepEqual(after.queue,before.queue);assert.equal(after.playing,true);assert.ok(after.time>=before.time-.1);
 await page.locator('#mini-toggle').click();await page.waitForFunction(()=>!window.soundscape.player.playing);assert.equal(await page.locator('.disc-rotor').evaluate(e=>getComputedStyle(e).animationPlayState),'paused');await page.locator('#mini-toggle').click();await page.waitForFunction(()=>window.soundscape.player.playing);
 await page.locator('[data-action="playing-visual"]').click();assert.deepEqual(await region(),originalRegion);
 await page.locator('.sidebar-tools [data-action="theme"]').click();await page.screenshot({animations:'disabled',path:path.join(out,'05-cover-dark.png')});
 await page.emulateMedia({reducedMotion:'reduce'});const reducedBox=await card.boundingBox();await page.mouse.move(reducedBox.x+20,reducedBox.y+20);await page.mouse.down();await page.mouse.move(reducedBox.x+100,reducedBox.y+100);await page.mouse.up();assert.equal(await card.evaluate(e=>e.style.getPropertyValue('--sleeve-x')),'');await page.emulateMedia({reducedMotion:'no-preference'});
 await page.setViewportSize({width:800,height:650});await page.locator('.listening').evaluate(e=>Promise.all(e.getAnimations({subtree:false}).map(a=>a.finished.catch(()=>{}))));const narrow=await region();await page.locator('[data-action="playing-visual"]').click();assert.deepEqual(await region(),narrow);await page.locator('[data-action="playing-visual"]').click();assert.ok(await page.locator('#content').evaluate(e=>e.scrollWidth<=e.clientWidth+1));await page.screenshot({animations:'disabled',path:path.join(out,'06-narrow.png')});
 await page.evaluate(tracks=>window.soundscape.playerController.play(tracks[1].id,tracks),tracks);await page.waitForFunction(()=>window.soundscape.player.currentTrack.id==='visual-1');await page.locator('.listening').evaluate(e=>Promise.all(e.getAnimations({subtree:false}).map(a=>a.finished.catch(()=>{}))));assert.deepEqual(await region(),narrow);
 await page.locator('[data-action="playing-visual"]').click();await page.reload();await page.locator('.sidebar [data-route="playing"]').click();assert.equal(await page.locator('.listening-visual').getAttribute('data-view'),'deck');assert.equal(await page.locator('.turntable image').count(),0);
 await page.locator('[data-action="playing-visual"]').click();assert.equal(await page.locator('.sleeve-empty').isVisible(),true);assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify({defaultCover:true,fullArtwork:true,boundedDrag:offsets,releaseReturns:true,stableLyricsDOMAndLayout:true,viewAndSkinKeepPlayback:true,vinylHasNoAlbumImage:true,playPauseControlsRotation:true,prefRemembered:true,darkNarrowReducedMotion:true,missingCoverFallback:true,errors},null,2));console.log('PASS: sleeve/deck views, bounded drag/reset, stable lyrics, playback continuity, skins, black vinyl, pause, preferences, fallback and accessibility');
}catch(error){await page.screenshot({path:path.join(out,'failure.png'),fullPage:true});await fs.writeFile(path.join(out,'failure.html'),await page.content());console.log(JSON.stringify({errors,visual:await page.locator('.listening-visual').innerHTML().catch(()=>''),notice:await page.locator('#toast').textContent(),player:await page.evaluate(()=>window.soundscape?.player)}));throw error;}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}


