import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';import http from 'node:http';import path from 'node:path';import assert from 'node:assert/strict';
const out=path.resolve('../refresh-validation');await fs.mkdir(out,{recursive:true});
const album=(id,folder)=>({id,title:'专辑 '+id,artist:'测试歌手',folder:'D:/Music/'+folder,genreId:'all',rawGenres:[],offline:false,producers:[],tracks:[0,1,2].map(i=>({id:id+'t'+i,albumId:id,title:i===0?'长标题'.repeat(35):'歌曲 '+i,artist:'测试歌手',duration:90,format:'WAV',browserPlayable:true,audioUrl:'/test.wav',sourceRoot:'D:/Music',relativePath:folder+'/'+i+'.wav'}))});
const albums=[album('a','华语/薛之谦/意外'),album('b','古典/莫扎特')],library={version:1,albums,roots:[{path:'D:/Music',status:'online'}],genres:[],scan:{running:false}};
const lists=[{id:'p1',name:'我的歌单',tracks:albums[0].tracks.map(t=>({id:t.id,trackId:t.id,available:true,track:t,...t})),createdAt:'2026-11-12',updatedAt:'2026-11-12'}];
const server=http.createServer(async(req,res)=>{const u=new URL(req.url,'http://localhost').pathname;if(u==='/test.wav'){res.setHeader('Content-Type','audio/wav');return res.end(await fs.readFile('work/ui-v1/audio/First Light.wav'));}if(u.startsWith('/api/')){let data={};if(u==='/api/library')data=library;if(u==='/api/playlists'){if(req.method==='POST'){let body='';for await(const b of req)body+=b;const name=JSON.parse(body).name;lists.push({id:'p2',name,tracks:[]});}data={playlists:lists};}if(u.includes('/api/lyrics/'))data={found:true,text:'[00:00]第一行歌词\n[00:03]第二行歌词\n[00:06]第三行歌词'};res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(data));}try{const file=path.join(path.resolve('dist'),u==='/'?'index.html':u);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.addInitScript(()=>{Storage.prototype.getItem=function(){throw new DOMException('blocked','SecurityError')};Storage.prototype.setItem=function(){throw new DOMException('full','QuotaExceededError')};});
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.album-card');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),'#f5ab18');
 assert.equal(await page.locator('#mini-toggle').evaluate(n=>getComputedStyle(n).color),'rgb(41, 32, 0)');
 await page.locator('.sidebar-tools [data-action="theme"]').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),'#f5ab18');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--cover-color').trim()),'rgb(255,190,66)');
 await page.locator('.album-grid [data-album="a"]').click();await page.locator('.actions [data-play]').click();await page.waitForFunction(()=>window.soundscape.player.playing);
 await page.locator('.sidebar [data-route="playing"]').click();await page.waitForFunction(()=>document.querySelector('#inline-lyrics').textContent.includes('第一行歌词'));
 assert.equal(await page.evaluate(()=>window.soundscape.player.playing),true);assert.deepEqual(errors,[]);
 await page.screenshot({animations:'disabled',path:path.join(out,'audit-storage-unavailable.png')});
 await fs.writeFile(path.join(out,'audit-results.json'),JSON.stringify({storageReadAndWriteUnavailable:true,applicationStillStarts:true,themeStillWorks:true,playbackAndLyricsStillUpdate:true,errors},null,2));
 console.log('PASS: blocked storage does not prevent startup, theme switching, playback or lyrics updates');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
