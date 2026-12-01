import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
let release=false,requests=0;
const server=http.createServer(async(req,res)=>{const u=new URL(req.url,'http://localhost').pathname;if(u.startsWith('/api/')){res.setHeader('Content-Type','application/json');if(u==='/api/library'){requests++;if(!release){res.statusCode=202;return res.end('{"loading":true}');}return res.end(JSON.stringify({version:1,albums:[],genres:[],roots:[],scan:{running:false}}));}return res.end('{"playlists":[]}');}try{const f=path.join(path.resolve('dist'),u==='/'?'index.html':u);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(f)]||'application/octet-stream');res.end(await fs.readFile(f));}catch{res.statusCode=404;res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:1280,height:800}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.addInitScript(()=>{window.soundscapeDesktopService=new Promise(resolve=>window.releaseDesktopService=resolve);window.libraryRequestsBeforePaint=0;const original=window.fetch;window.fetch=function(url,...args){if(String(url).includes('/api/library')&&document.documentElement.dataset.shellReady!=='true')window.libraryRequestsBeforePaint++;return original.call(this,url,...args);};});
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.library-loading');assert.equal(requests,0);assert.equal(await page.evaluate(()=>window.libraryRequestsBeforePaint),0);
 assert.equal(await page.locator('.sidebar [data-route]').count(),5);assert.equal(await page.locator('.mini-player .transport').isVisible(),true);
 await page.locator('#search').fill('startup');await page.locator('#sort').selectOption('artist');
 await page.locator('.sidebar-tools [data-action="theme"]').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 await page.locator('.sidebar [data-route="playing"]').click();assert.equal(await page.locator('.listening-heading h1').textContent(),'正在播放');
 await page.locator('.sidebar [data-route="albums"]').click();assert.equal(await page.locator('.library-loading').count(),1);
 assert.equal(await page.locator('#search').inputValue(),'startup');assert.equal(await page.locator('#sort').inputValue(),'artist');assert.equal(requests,0);
 await page.evaluate(()=>window.releaseDesktopService());for(let attempt=0;attempt<100&&requests===0;attempt++)await new Promise(r=>setTimeout(r,20));assert.ok(requests>0);
 await fs.mkdir('../shell-first-validation',{recursive:true});await page.screenshot({animations:'disabled',path:'../shell-first-validation/library-still-loading.png'});
 release=true;await page.waitForFunction(()=>document.querySelector('.empty h2')?.textContent==='暂无专辑');assert.equal(await page.locator('.library-loading').count(),0);assert.deepEqual(errors,[]);
 const failed=await browser.newPage({viewport:{width:1280,height:800}});
 failed.on('pageerror',e=>errors.push(e.message));
 await failed.addInitScript(()=>{window.soundscapeDesktopService=new Promise((_,reject)=>window.failDesktopService=()=>reject(Error('isolated service failure')));window.soundscapeDesktopService.catch(()=>{});});
 await failed.goto('http://127.0.0.1:'+server.address().port);await failed.waitForSelector('.library-loading');
 await failed.evaluate(()=>window.failDesktopService());await failed.waitForSelector('.library-error');
 assert.equal(await failed.locator('#search').isVisible(),true);assert.equal(await failed.locator('.mini-player .transport').isVisible(),true);
 await failed.locator('.sidebar [data-route="queue"]').click();assert.equal(await failed.locator('.sidebar [data-route="queue"]').getAttribute('aria-current'),'page');
 assert.deepEqual(errors,[]);await failed.close();
 await fs.writeFile('../shell-first-validation/results.json',JSON.stringify({realControlsVisibleBeforeService:true,searchAndSortRetained:true,shellPaintedBeforeLibraryRequest:true,themeUsableWhileLoading:true,navigationUsableWhileLoading:true,libraryAppearsAfterRelease:true,errors},null,2));console.log('PASS: real sidebar, search, sort and player render before service; navigation/theme work; library loads after service release');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
