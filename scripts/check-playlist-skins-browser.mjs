import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';
import {createMusicServer} from './music-server.mjs';import {PlaylistStore} from './playlists.mjs';
import variants from '../src/soundscape/cassette-manifest.json' with {type:'json'};
import {renderCassetteDetails} from './render-cassette-details.mjs';
const out=path.resolve('../playlist-skins-validation');await fs.mkdir(out,{recursive:true});
const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-playlist-ui-'));
const seed=await new PlaylistStore({dataDir}).init();
await seed.create('原有歌单',{version:1,variantId:'C01',labelText:'保留标签',catalogNumber:'SC-EXIST'});
for(let i=0;i<12;i++)await seed.create('收藏 '+i);
const {server}=await createMusicServer({dataDir,distDir:path.resolve('dist'),autoScan:false});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(origin);await page.waitForFunction(()=>window.soundscape?.library);await page.locator('.sidebar [data-route="playlists"]').click();await page.waitForSelector('.cassette-card');
 await page.locator('[data-action="new-playlist"]').click();assert.equal(await page.locator('#create-playlist [name="variantId"]').count(),65);
 assert.equal(await page.locator('.five-skins').count(),9);for(const family of [...new Set(variants.filter(v=>!/^[A-E]0[1-4]$/.test(v.id)).map(v=>v.family))])assert.equal(await page.locator('fieldset[data-family="'+family+'"] [name="variantId"]').count(),5);
 for(const family of [...new Set(variants.filter(v=>!/^[A-E]0[1-4]$/.test(v.id)).map(v=>v.family))]){const cells=await page.locator('fieldset[data-family="'+family+'"] .variant-choice').evaluateAll(nodes=>nodes.map(n=>({top:n.getBoundingClientRect().top,left:n.getBoundingClientRect().left})));assert.ok(cells.every(c=>Math.abs(c.top-cells[0].top)<1));assert.ok(cells.every((c,i)=>i===0||c.left>cells[i-1].left));}
 await page.locator('#create-playlist [name="name"]').fill('制式歌单');await page.locator('[name="variantId"][value="F08"]').check();
 assert.match(await page.locator('#cassette-preview img').getAttribute('src'),/F08-violet-shell/);
 await page.locator('[name="variantId"][value="G35"]').check();assert.match(await page.locator('#cassette-preview img').getAttribute('src'),/G35-family-9/);
 await page.locator('#dialog-body').evaluate(e=>e.scrollTop=0);await page.screenshot({animations:'disabled',path:path.join(out,'01-create-with-skin.png')});
 await page.locator('#create-playlist [type="submit"]').click();await page.waitForFunction(()=>!document.querySelector('#dialog').open);
 let playlists=(await (await page.request.get(origin+'/api/playlists')).json()).playlists;let created=playlists.find(p=>p.name==='制式歌单');assert.equal(created.appearance.variantId,'G35');
 const card=page.locator(`[data-list="${created.id}"]`);await card.scrollIntoViewIfNeeded();const wallScroll=await page.locator('#content').evaluate(e=>e.scrollTop);await card.click();await page.waitForSelector('.back-to-playlists');
 assert.match(await page.locator('.playlist-heading .cassette-art img').getAttribute('src'),/G35-family-9/);
 await page.locator('.back-to-playlists').click();assert.ok(Math.abs(await page.locator('#content').evaluate(e=>e.scrollTop)-wallScroll)<=2);
 await page.locator(`[data-list="${created.id}"]`).click();await page.locator('[data-action="appearance"]').click();assert.equal(await page.locator('[name="variantId"]').count(),65);
 await page.locator('[name="variantId"][value="F10"]').check();await page.locator('#appearance-form [type="submit"]').click();await page.waitForFunction(()=>!document.querySelector('#dialog').open);assert.match(await page.locator('.playlist-heading .cassette-art img').getAttribute('src'),/F10-red-reel/);
 await page.screenshot({animations:'disabled',path:path.join(out,'02-detail-with-back.png')});
 await page.locator('.back-to-playlists').click();await page.locator('[data-list="'+playlists[0].id+'"]').click();await page.locator('[data-action="appearance"]').click();await page.locator('[name="variantId"][value="F01"]').check();await page.locator('#appearance-form [type="submit"]').click();await page.waitForFunction(()=>!document.querySelector('#dialog').open);
 playlists=(await (await page.request.get(origin+'/api/playlists')).json()).playlists;assert.equal(playlists[0].appearance.labelText,'保留标签');assert.equal(playlists[0].appearance.catalogNumber,'SC-EXIST');
 await page.locator('.back-to-playlists').click();await page.locator('.sidebar-tools [data-action="theme"]').click();await page.setViewportSize({width:800,height:650});
 await page.locator('[data-action="new-playlist"]').click();await page.locator('[name="variantId"][value="F09"]').check();
 assert.ok(await page.locator('#dialog-body').evaluate(e=>e.scrollWidth<=e.clientWidth+1));await page.locator('#dialog-body').evaluate(e=>e.scrollTop=0);await page.screenshot({animations:'disabled',path:path.join(out,'03-dark-narrow-picker.png')});
 await page.locator('#close-dialog').click();assert.equal((await (await page.request.get(origin+'/api/playlists')).json()).playlists.length,14);
 await page.reload();await page.locator('.sidebar [data-route="playlists"]').click();await page.waitForSelector(`[data-list="${created.id}"]`);assert.match(await page.locator(`[data-list="${created.id}"] img`).getAttribute('src'),/F10-red-reel/);
 const disk=await new PlaylistStore({dataDir}).init();assert.equal(disk.value.playlists.find(p=>p.id===created.id).appearance.variantId,'F10');
 const sheet=await browser.newPage({viewport:{width:1800,height:800}});await sheet.goto(origin);
 await sheet.setContent(`<style>body{background:#EBECE9;font:16px Arial,sans-serif;margin:40px;color:#343B3C}header{display:flex;align-items:baseline;justify-content:space-between;border-bottom:1px solid #BFC6C2;padding-bottom:14px;margin-bottom:30px}h1{font-size:22px;font-weight:500;letter-spacing:2px;margin:0}header span{font-size:12px;letter-spacing:1px;color:#68716D}h2{font-size:15px;letter-spacing:2px;font-weight:500;margin:0 0 12px}section{margin-bottom:34px}main{display:grid;grid-template-columns:repeat(5,1fr);gap:24px}figure{margin:0}img{width:100%;filter:drop-shadow(0 5px 5px #26332C16)}figcaption{text-align:center;font-size:13px;color:#48534F;margin-top:10px;letter-spacing:.5px}</style><header><h1>SOUNDSCAPE / CASSETTE STUDIES</h1><span>09 COLLECTIONS · 05 EDITIONS EACH</span></header>${[...new Set(variants.filter(v=>!/^[A-E]0[1-4]$/.test(v.id)).map(v=>v.family))].map((family,i)=>`<section><h2>0${i+1} / ${family} <small>— 5 款</small></h2><main>${variants.filter(v=>!/^[A-E]0[1-4]$/.test(v.id)&&v.family===family).map(v=>`<figure><img src="${origin}/assets/cassettes/${v.file}"><figcaption>${v.id} / ${v.colorway}</figcaption></figure>`).join('')}</main></section>`).join('')}`);
 await sheet.locator('img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));await sheet.screenshot({path:path.join(out,'04-new-skins.png'),fullPage:true});
 for(let part=0;part<3;part++){await sheet.evaluate(part=>document.querySelectorAll('section').forEach((section,i)=>section.style.display=i>=part*3&&i<part*3+3?'':'none'),part);await sheet.screenshot({path:path.join(out,['05-groups-1-3.png','06-groups-4-6.png','07-new-templates.png'][part]),fullPage:true});}
 const trials=JSON.parse(await fs.readFile('work/cassette-palette-lab/manifest.json','utf8'));
 await sheet.route('**/palette-lab/*.svg',async route=>{const file=path.basename(new URL(route.request().url()).pathname);await route.fulfill({contentType:'image/svg+xml',body:await fs.readFile(path.join('work/cassette-palette-lab',file))});});
 await sheet.setContent(`<style>body{font:13px Arial,sans-serif;background:#EBECE9;margin:28px;color:#394744}h1{font-size:20px;font-weight:500}h2{font-size:14px;font-weight:500;margin:24px 0 6px}main{display:grid;grid-template-columns:repeat(10,1fr);gap:12px}figure{margin:0}img{width:100%}figcaption{text-align:center;font-size:11px}</style><h1>SOUNDSCAPE / REFERENCE PALETTE LAB — 90 跨模板配色试验</h1>${[...new Set(trials.map(t=>t.family))].map(f=>`<section><h2>${f}</h2><main>${trials.filter(t=>t.family===f).map(t=>`<figure><img src="${origin}/palette-lab/${t.file}"><figcaption>${t.colorway}</figcaption></figure>`).join('')}</main></section>`).join('')}`);
 await sheet.locator('img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));await sheet.screenshot({path:path.join(out,'08-palette-trials.png'),fullPage:true});await sheet.close();
 await renderCassetteDetails(browser,variants,out);
 assert.deepEqual(errors,[]);await fs.writeFile(path.join(out,'results.json'),JSON.stringify({createWithSkin:true,all65Selectable:true,shapeFamiliesOfFive:true,returnPreservesScroll:true,existingSkinChange:true,metadataPreserved:true,cancelDoesNotCreate:true,reloadAndDiskPersistence:true,darkAndNarrow:true,errors},null,2));console.log('PASS: create with skin, all 65 options, return/scroll, existing changes, metadata preservation, cancel, persistence, dark/narrow');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
