import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
const out=path.resolve('../folder-validation');await fs.mkdir(out,{recursive:true});
const albums=Array.from({length:94},(_,i)=>{
 const title=i===93?'古典精选':`专辑 ${String(i+1).padStart(3,'0')}`;
 const folder=i===93?'古典与精选/精选集':`华语音乐/周杰伦/${title}`;
 const id=`a${i}`;
 return {id,title,artist:i===93?'多位艺人':'周杰伦',genreId:'all',rawGenres:[],folder:`D:/音乐/${folder}`,producers:[],offline:false,tracks:[{id:`t${i}`,albumId:id,title:'第一首',artist:'艺人',duration:90,format:'FLAC',browserPlayable:true,audioUrl:'/test.wav',sourceRoot:'D:/音乐',relativePath:`${folder}/01.flac`}]};
});
const library={version:1,albums,roots:[{path:'D:/音乐',status:'online'}],genres:[],scan:{running:false}};
const dist=path.resolve('dist');
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://localhost').pathname; if(u==='/test.wav'){res.setHeader('Content-Type','audio/wav');res.end(await fs.readFile('work/ui-v1/audio/First Light.wav'));return;}
 if(u.startsWith('/api/')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(u==='/api/library'?library:u==='/api/playlists'?{playlists:[]}:{text:''}));return;}
 try{const f=path.join(dist,u==='/'?'index.html':decodeURIComponent(u));res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f));}catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.waitForSelector('.folder-card');
 assert.equal(await page.locator('.folder-card').count(),1);
 assert.equal(await page.locator('.album-card').count(),0);
 await page.screenshot({path:path.join(out,'00-首页仅文件夹.png')});
 await page.locator('.folder-card').click();
 assert.equal(await page.locator('.folder-card').count(),2);
 assert.equal(await page.locator('.album-card').count(),0);
 await page.screenshot({path:path.join(out,'01-音乐目录.png')});
 await page.locator('.folder-card').filter({hasText:'华语音乐'}).click();
 assert.equal(await page.locator('.folder-card').count(),1);
 await page.locator('.folder-card').filter({hasText:'周杰伦'}).click();
 assert.ok(await page.locator('.album-card').count()>=80);
 await page.locator('#content').evaluate(e=>e.scrollTop=e.scrollHeight);
 await page.waitForFunction(()=>document.querySelectorAll('.album-card').length===93);
 assert.equal(await page.locator('.album-card').count(),93);
 await page.locator('[data-album="a88"]').scrollIntoViewIfNeeded();
 const scroll=await page.locator('#content').evaluate(e=>e.scrollTop);
 await page.locator('[data-album="a88"]').click();
 assert.equal(await page.locator('.album-heading h1').textContent(),'专辑 089');
 await page.locator('.back-to-albums').click();
 assert.equal(await page.locator('.album-card').count(),93);
 await page.waitForTimeout(100);
 assert.ok(Math.abs(await page.locator('#content').evaluate(e=>e.scrollTop)-scroll)<3);
 assert.equal(await page.locator('.folder-breadcrumb [aria-current]').textContent(),'周杰伦');
 await page.locator('#content').evaluate(e=>e.scrollTop=0);
 await page.screenshot({path:path.join(out,'02-目录内专辑.png')});
 await page.locator('#search').fill('古典精选');
 assert.equal(await page.locator('.album-card').count(),1);
 assert.equal(await page.locator('.folder-card').count(),0);
 await page.locator('#search').fill('');
 assert.ok(await page.locator('.album-card').count()>=80);
 await page.locator('.folder-breadcrumb button').first().click();
 assert.equal(await page.locator('.folder-card').count(),1);
 assert.equal(await page.locator('.album-card').count(),0);
 await page.locator('.folder-card').click();
 assert.equal(await page.locator('.folder-card').count(),2);
 await page.locator('[data-action="theme"]').click();
 await page.screenshot({path:path.join(out,'03-夜间目录.png')});
 await page.setViewportSize({width:800,height:800});
 assert.ok(await page.locator('#content').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 await page.screenshot({path:path.join(out,'04-窄窗口.png')});
 await page.setViewportSize({width:1440,height:960});
 assert.equal(await page.locator('[data-action="dock-expand"]').count(),0);
 assert.equal(await page.locator('.sidebar [data-route]').count(),5);
 await page.locator('.sidebar [data-route="queue"]').click();
 assert.equal(await page.locator('.queue-row').count(),0);
 await page.evaluate(ts=>window.soundscape.playerController.enqueue(ts),albums.slice(0,3).flatMap(a=>a.tracks));
 assert.equal(await page.locator('[data-queue-row]').count(),3);
 await page.locator('[data-queue-row="t1"] [data-queue-move][data-direction="-1"]').click();
 assert.equal(await page.locator('[data-queue-row]').first().getAttribute('data-queue-row'),'t1');
 await page.locator('[data-queue-remove="t2"]').click();
 assert.equal(await page.locator('[data-queue-row]').count(),2);
 await page.locator('[data-queue-play="t1"]').click();
 await page.waitForFunction(()=>window.soundscape.player.playing);
 assert.ok((await page.locator('.queue-current').textContent()).includes('第一首'));
 assert.equal(await page.locator('[data-queue-row]').count(),1);
 await page.evaluate(()=>window.soundscape.playerController.enqueue([{...window.soundscape.player.queue[0],id:'extra-track',title:'New queued song'}]));
 assert.equal(await page.locator('[data-queue-row]').count(),2);
 await page.screenshot({path:path.join(out,'05-播放队列.png')});
 await page.locator('[data-action="next"]').click();
 await page.waitForFunction(()=>window.soundscape.player.currentTrack.id==='a0'||window.soundscape.player.currentTrack.id==='t0');
 assert.equal(await page.locator('[data-queue-row]').count(),1);
 await page.setViewportSize({width:800,height:600});
 assert.ok(await page.locator('#content').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 const visible=await page.locator('.sidebar [data-route="history"]').boundingBox();assert.ok(visible.y+visible.height<600);
 await page.screenshot({path:path.join(out,'06-队列窄窗口.png')});
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'browser-results.json'),JSON.stringify({folderHierarchy:true,breadcrumb:true,pagination:true,returnPosition:true,globalSearch:true,darkAndNarrow:true,queueAddPlayMoveRemoveLiveUpdate:true,expandControlRemoved:true,errors},null,2));
 console.log('PASS: folder navigation; queue add/play/reorder/remove/live updates; sidebar and narrow layout');
}finally{await browser.close();await new Promise(r=>server.close(r));}



