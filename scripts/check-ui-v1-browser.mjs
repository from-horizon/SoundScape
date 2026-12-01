import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const out='work/ui-v1/screenshots';await fs.mkdir(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:5188');await page.waitForFunction(()=>window.soundscape?.library.albums.length>0);
await page.locator('[data-route="albums"]').first().click();
await page.screenshot({path:out+'/01-albums-light.png'});
await page.locator('[data-route="playlists"]').click();await page.locator('[name="name"]').fill('夜航 · Glass Mountains');await page.locator('#create-playlist button').click();await page.locator('.cassette-card').first().waitFor();
const lib = await (await page.request.get('http://127.0.0.1:5188/api/library')).json();
const pls = await (await page.request.get('http://127.0.0.1:5188/api/playlists')).json();
await page.request.post('http://127.0.0.1:5188/api/playlists/'+pls.playlists[0].id+'/tracks',{data:{trackIds:lib.albums.flatMap(a=>a.tracks).map(t=>t.id)}});
await page.reload();await page.waitForFunction(()=>window.soundscape?.library.albums.length>0);await page.locator('[data-route="playlists"]').click();
await page.locator('.cassette-card').first().click();await page.locator('[data-action="appearance"]').click();
assert.equal(await page.locator('[name="variantId"]').count(),20);
for(const radio of await page.locator('[name="variantId"]').all()) {await radio.check();await page.waitForTimeout(20);}
await page.screenshot({path:out+'/02-cassette-selector.png'});await page.getByRole('button',{name:'保存风格',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('dialog').open);
await page.locator('[data-route="playlists"]').click();await page.screenshot({path:out+'/03-cassettes.png'});
await page.locator('[data-route="albums"]').click();await page.locator('.album-card').first().click();await page.locator('[data-play]').first().click();await page.waitForFunction(()=>window.soundscape.player.playing);
await page.locator('[data-route="playing"]').first().click();
await page.waitForTimeout(500);assert.equal(await page.locator('.disc-rotor').evaluate(n=>getComputedStyle(n).animationPlayState),'running');
await page.screenshot({path:out+'/04-turntable-amber.png'});
await page.locator('[data-route="playlists"]').click();await page.waitForSelector('.cassette-art.is-active.in-view .cassette-reel');
assert.equal(await page.locator('.cassette-art.is-active .cassette-reel').first().evaluate(n=>getComputedStyle(n).animationPlayState),'running');
await page.locator('[data-route="playing"]').first().click();
const before=await page.evaluate(()=>window.soundscape.playbackTime);
await page.locator('[data-action="appearance-options"]').click();await page.locator('#dock-side').selectOption('right');await page.locator('#turntable-theme').selectOption('porcelain');await page.locator('#close-dialog').click();
assert.equal(await page.locator('.soundscape').getAttribute('data-dock'),'right');
assert.ok(await page.evaluate(()=>window.soundscape.playbackTime)>=before);
await page.locator('[data-action="theme"]').click();await page.screenshot({path:out+'/05-turntable-porcelain-dark-right.png'});
await page.locator('#mini-toggle').click();await page.waitForFunction(()=>!window.soundscape.player.playing);
assert.equal(await page.locator('.disc-rotor').evaluate(n=>getComputedStyle(n).animationPlayState),'paused');
const angle=await page.locator('.disc-rotor').evaluate(n=>getComputedStyle(n).transform);await page.waitForTimeout(200);assert.equal(await page.locator('.disc-rotor').evaluate(n=>getComputedStyle(n).transform),angle);
await page.locator('[data-route="history"]').click();assert.ok(await page.locator('.track').count()>0);await page.screenshot({path:out+'/06-history.png'});
const layouts=[];
for(const width of [1440,1280,1024,768]) for(const side of ['left','right']) {
 await page.setViewportSize({width,height:900});await page.locator('[data-action="appearance-options"]').click();await page.locator('#dock-side').selectOption(side);await page.locator('#close-dialog').click();await page.waitForTimeout(300);
 for(const route of ['albums','playlists','playing','history']) {
  await page.locator(`.sidebar [data-route="${route}"]`).click();
  const r=await page.evaluate(()=>{const content=document.querySelector('#content'),dock=document.querySelector('.sidebar'),volume=document.querySelector('.volume-label');const a=content.getBoundingClientRect(),b=dock.getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,contentOverflow:content.scrollWidth>content.clientWidth+1,overlap:a.left<b.right&&a.right>b.left,volume:getComputedStyle(volume).display!=='none'}});
  assert.deepEqual(r,{overflow:false,contentOverflow:false,overlap:false,volume:true},JSON.stringify({width,side,route,r}));layouts.push({width,side,route,...r});
 }
 if(width===768) await page.screenshot({path:out+`/07-compact-${side}.png`});
}
await page.emulateMedia({reducedMotion:'reduce'});await page.locator('[data-route="playing"]').first().click();assert.equal(await page.locator('.disc-rotor').evaluate(n=>getComputedStyle(n).animationName),'none');
await page.reload();await page.waitForFunction(()=>window.soundscape?.library.albums.length>0);assert.equal(await page.locator('.soundscape').getAttribute('data-dock'),'right');
const scaleChecks=[];
for(const scale of [1,1.25,1.5]) {
 const c=await browser.newContext({viewport:{width:Math.round(1440/scale),height:Math.round(1000/scale)},deviceScaleFactor:scale});
 const scaled=await c.newPage();await scaled.goto('http://127.0.0.1:5188');await scaled.waitForFunction(()=>window.soundscape);await scaled.locator('[data-route="playing"]').first().click();
 assert.equal(await scaled.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await scaled.screenshot({path:out+'/08-scale-'+scale+'.png'});scaleChecks.push({scale,logicalWidth:Math.round(1440/scale)});await c.close();
}
await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.activeElement!==document.body));
assert.equal(errors.length,0,errors.join('\n'));
await fs.writeFile('work/ui-v1/browser-validation.json',JSON.stringify({errors,layouts,scaleChecks,checks:['20 variants preview and save','real audio playback','navigation and docking retain progress','pause retains disc angle','history','reduced motion','dock persistence']},null,2));
await browser.close();console.log('UI validation passed: 32 layouts, 20 cassette choices, playback and persistence.');
