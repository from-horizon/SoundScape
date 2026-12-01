import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
const albums=Array.from({length:160},(_,i)=>({id:'a'+i,title:'专辑 '+String(i).padStart(3,'0'),artist:'歌手',folder:'D:/Music/分类/专辑'+i,genreId:'all',rawGenres:[],offline:false,producers:[],tracks:[{id:'t'+i,albumId:'a'+i,title:'歌曲 '+i,artist:'歌手',relativePath:'分类/专辑'+i+'/01.wav',sourceRoot:'D:/Music',format:'WAV',duration:120,browserPlayable:true,audioUrl:'/none'}]}));
const library={version:1,albums,roots:[{path:'D:/Music',status:'online'}],genres:[],scan:{running:false}};
const server=http.createServer(async(req,res)=>{const u=new URL(req.url,'http://localhost').pathname;if(u.startsWith('/api/')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(u==='/api/library'?library:u==='/api/playlists'?{playlists:[]}:{text:''}));}try{const f=path.join(path.resolve('dist'),u==='/'?'index.html':u);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f));}catch{res.statusCode=404;res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));const out='../sticky-search-validation';await fs.mkdir(out,{recursive:true});
async function check(width,height,dark){await page.setViewportSize({width,height});await page.locator('#search').fill('');await page.locator('#content').evaluate(e=>e.scrollTop=1000);await page.waitForTimeout(100);const positions=await page.evaluate(()=>{const content=document.querySelector('#content').getBoundingClientRect(),search=document.querySelector('#search').getBoundingClientRect(),scan=document.querySelector('.library-toolbar [data-action="scan"]').getBoundingClientRect(),sort=document.querySelector('#sort').getBoundingClientRect(),notes=document.querySelector('.folder-notes').getBoundingClientRect();const hit=document.elementFromPoint(search.x+search.width/2,search.y+search.height/2);return {searchTop:search.top,contentTop:content.top,searchBottom:search.bottom,scanBottom:scan.bottom,sortBottom:sort.bottom,notesBottom:notes.bottom,searchHittable:hit.id==='search',position:getComputedStyle(document.querySelector('#search')).position};});assert.equal(positions.position,'sticky');assert.ok(positions.searchTop>=positions.contentTop&&positions.searchTop<positions.contentTop+50,JSON.stringify(positions));assert.ok(positions.scanBottom<positions.contentTop&&positions.sortBottom<positions.contentTop&&positions.notesBottom<positions.contentTop,JSON.stringify(positions));assert.equal(positions.searchHittable,true);if(dark)await page.locator('.sidebar-tools [data-action="theme"]').click();await page.screenshot({animations:'disabled',path:out+`/search-${width}-${dark?'dark':'light'}.png`});await page.locator('#search').click();await page.keyboard.type('专辑 159');await page.waitForFunction(()=>document.querySelectorAll('.album-grid .album-card').length===1);assert.equal(await page.locator('.album-card').getAttribute('data-album'),'a159');assert.equal(await page.locator('#search').evaluate(e=>document.activeElement===e),true);return positions;}
async function checkBackToTop(){
 const button=page.getByRole('button',{name:'回到顶部',exact:true});
 await page.locator('#search').fill('');
 await page.locator('#content').evaluate(e=>e.scrollTop=0);
 await assert.doesNotReject(()=>button.waitFor({state:'hidden'}));
 for(const reducedMotion of ['no-preference','reduce']){
  await page.emulateMedia({reducedMotion});
  await page.locator('#content').evaluate(e=>e.scrollTop=1000);
  await button.waitFor({state:'visible'});
  const box=await button.boundingBox(),footer=await page.locator('.mini-player').boundingBox();
  assert.ok(box.y+box.height<=footer.y,'button must stay above playback bar');
  await button.click();
  await page.waitForFunction(()=>document.querySelector('#content').scrollTop===0);
  await button.waitFor({state:'hidden'});
  assert.equal(await page.locator('#search').inputValue(),'');
 }
 await page.locator('#content').evaluate(e=>e.scrollTop=900);
 await button.waitFor({state:'visible'});
 const before=await page.locator('#content').evaluate(e=>e.scrollTop);
 await page.locator('.sidebar [data-route="playlists"]').click();
 await button.waitFor({state:'hidden'});
 await page.locator('.sidebar [data-route="albums"]').click();
 await button.waitFor({state:'visible'});
 await page.waitForTimeout(250);
 assert.ok(Math.abs(await page.locator('#content').evaluate(e=>e.scrollTop)-before)<=4,'album return retains scroll position: '+JSON.stringify({before,after:await page.locator('#content').evaluate(e=>e.scrollTop)}));
 await page.screenshot({animations:'disabled',path:out+'/back-to-top.png'});
 await button.click();
 await page.waitForFunction(()=>document.querySelector('#content').scrollTop===0);
 await page.locator('#search').fill('专辑 159');
 await page.waitForFunction(()=>document.querySelectorAll('.album-card').length===1);
}
try{await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.album-card');const wide=await check(1440,960,false),narrow=await check(800,650,true);await checkBackToTop();await page.locator('.album-card').click();assert.equal(await page.locator('#search').count(),0);await page.locator('.back-to-albums').click();assert.equal(await page.locator('#search').inputValue(),'专辑 159');assert.deepEqual(errors,[]);await fs.writeFile(out+'/results.json',JSON.stringify({wide,narrow,searchFromScrolledPosition:true,focusRetained:true,detailReturnRetainsQuery:true,backToTop:true,errors},null,2));console.log('PASS: only search sticks; other controls scroll away; live input/filter and return state pass on wide/narrow/dark layouts');}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}

