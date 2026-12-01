import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';
const out=path.resolve('validation/seek-1.7.6');await fs.mkdir(out,{recursive:true});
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
try {
 await page.goto(origin); await page.waitForFunction(()=>window.soundscape?.library.albums.length===1);
 await page.evaluate(tracks=>window.soundscape.playerController.play(tracks[0].id,tracks),tracks);
 await page.waitForFunction(()=>window.soundscape.player.playing);
 const seek=page.locator('#seek');
 const value=()=>seek.evaluate(e=>Number(e.value));
 const follows=async()=>{await page.waitForFunction(()=>Math.abs(Number(document.querySelector('#seek').value)-window.soundscape.playerController.playbackTime)<.25);};
 await follows();
 const box=await seek.boundingBox();
 await page.mouse.click(box.x+box.width*.3,box.y+box.height/2);
 assert.equal(await seek.evaluate(e=>document.activeElement===e),true);
 const start=await value(); await page.waitForFunction(start=>Number(document.querySelector('#seek').value)>start+.5,start); await follows();
 await seek.press('ArrowRight'); await follows();
 await page.mouse.move(box.x+box.width*.6,box.y+box.height/2); await page.mouse.down();
 const held=await value(); await page.waitForTimeout(350); assert.equal(await value(),held);
 const fill=await seek.evaluate(e=>parseFloat(e.style.getPropertyValue('--fill')));
 assert.ok(Math.abs(fill-held/Number(await seek.getAttribute('max'))*100)<.2);
 await page.mouse.up(); await follows();
 await page.locator('#mini-toggle').click(); await page.waitForFunction(()=>!window.soundscape.player.playing);
 await page.waitForTimeout(150); const paused=await value(); await page.waitForTimeout(200); assert.equal(await value(),paused);
 await page.locator('[data-action="stop"]').click(); await page.waitForFunction(()=>Number(document.querySelector('#seek').value)===0);
 await page.evaluate(tracks=>window.soundscape.playerController.play(tracks[1].id,tracks),tracks); await follows();
 await seek.focus(); const switched=await value(); await page.waitForFunction(start=>Number(document.querySelector('#seek').value)>start+.5,switched);
 assert.deepEqual(errors,[]);
 await page.screenshot({path:path.join(out,'playback.png')});
 await fs.writeFile(path.join(out,'results.json'),JSON.stringify({version:'1.7.6',focusedPlayback:true,keyboardSeek:true,pointerHold:true,fillMatchesThumb:true,pause:true,stop:true,trackSwitch:true,errors},null,2));
 console.log('PASS: focused playback, keyboard seek, drag/release, fill alignment, pause, stop, track switch; no page errors');
} finally {await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
