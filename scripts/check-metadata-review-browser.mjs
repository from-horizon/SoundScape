import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const cover='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#a1b7b0"/></svg>')
const names=['已有歌词','明确纯音乐','无歌词待确认','需要歌词','无封面','读取失败']
const albums=names.map((title,i)=>({id:'album-'+i,title,artist:'测试歌手',folder:'D:/Music/分类/'+i,genreId:'all',rawGenres:[],offline:false,producers:[],coverUrl:i===4?undefined:cover,tracks:[{id:'track-'+i,albumId:'album-'+i,title,artist:'测试歌手',relativePath:'分类/'+i+'/01.wav',sourceRoot:'D:/Music',format:'WAV',duration:120,browserPlayable:true,audioUrl:'/none'}]}))
const statuses=['present','instrumental','missing','missing','present','unavailable'];let checks=0,matches=0,creates=0
const library={version:1,albums,roots:[{path:'D:/Music',status:'online'}],genres:[],scan:{running:false}}
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost').pathname
 if(url.startsWith('/api/')){res.setHeader('Content-Type','application/json');let data={};
  if(url==='/api/library')data=library;else if(url==='/api/playlists')data={playlists:[]};
  else if(url.startsWith('/api/metadata-check/')){const i=Number(url.split('-').at(-1));if(req.method==='POST'){let body='';for await(const c of req)body+=c;if(JSON.parse(body).action==='instrumental'){creates++;statuses[i]='instrumental';data={ok:true}}else data={status:statuses[i],cover:i===4?{status:'missing',embedded:'missing',local:'missing'}:{status:'unknown',embedded:'unknown',local:'unknown'},auto:{state:'review',reason:'来源未找到资料'}}}else{checks++;await new Promise(r=>setTimeout(r,20));data={status:statuses[i],reason:'本地检查结果',cover:i===4?{status:'missing',embedded:'missing',local:'missing'}:i===5?{status:'unknown',embedded:'unknown',local:'unknown'}:{status:'present',embedded:i===0?'present':'missing',local:i===0?'missing':'present'}}}}
  else if(url.includes('/qq')&&req.method!=='GET')matches++;
  return res.end(JSON.stringify(data))
 }
 try{const file=path.join(path.resolve('dist'),url==='/'?'index.html':url);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file))}catch{res.statusCode=404;res.end()}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[]
page.on('pageerror',e=>errors.push(e.message));const out='../metadata-review-validation';await fs.mkdir(out,{recursive:true})
async function choose(id,value){await page.locator(`[data-album="album-${id}"]`).click();await page.locator(`.track-actions [data-info="track-${id}"]`).click();await page.locator(`[data-metadata-detail="track-${id}"]`).click();await page.locator(`[data-metadata-choice="${value}"]`).click();await page.waitForFunction(()=>document.querySelector('#dialog-body').textContent.includes('纯音乐（已有歌词文件）'));await page.locator('#close-dialog').click();await page.locator('.back-to-albums').click();}
try{
 await page.addInitScript(()=>localStorage.setItem('soundscape-metadata-review-v1',JSON.stringify({version:1,results:{},choices:{'track-3':{status:'instrumental'}}})))
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.album-card');assert.equal(checks,0)
 assert.deepEqual(await page.locator('#metadata-filter option').allTextContents(),['全部专辑','缺封面','缺歌词','无法判断'])
 await page.locator('[data-action="metadata-cover"]').click();await page.waitForFunction(()=>document.querySelector('#metadata-progress').textContent.includes('上次检查'))
 assert.equal(checks,6);assert.equal(matches,0);assert.equal(creates,0)
 await page.locator('#metadata-filter').selectOption('missing');assert.equal(await page.locator('.album-card').count(),2)
 await choose(2,'instrumental');await page.locator('#metadata-filter').selectOption('missing');assert.equal(await page.locator('.album-card').count(),1)
 assert.equal(creates,1)
 await page.locator('#metadata-filter').selectOption('cover');assert.equal(await page.locator('.album-card').count(),1);assert.equal(await page.locator('.album-card').getAttribute('data-album'),'album-4')
 await page.locator('#metadata-filter').selectOption('unknown');assert.equal(await page.locator('.album-card').count(),2);assert.equal(await page.locator('[data-album="album-5"]').count(),1)
 await page.locator('#metadata-filter').selectOption('all');await page.screenshot({animations:'disabled',path:out+'/01-album-status.png'})
 // Keep the newly written v2 record; subsequent reloads do not repeat the seed.
 const saved=await page.evaluate(()=>localStorage.getItem('soundscape-metadata-review-v1'));await page.removeAllListeners('pageerror');
 const page2=await browser.newPage({viewport:{width:1440,height:960}});page2.on('pageerror',e=>errors.push(e.message));
 await page2.addInitScript(value=>localStorage.setItem('soundscape-metadata-review-v1',value),saved)
 await page2.goto('http://127.0.0.1:'+server.address().port);await page2.waitForSelector('.album-card');assert.equal(checks,7)
 await page2.locator('#metadata-filter').selectOption('missing');assert.equal(await page2.locator('.album-card').count(),1)
 await page2.locator('.album-card').click();await page2.locator('.track-actions [data-info="track-3"]').click();await page2.locator('[data-metadata-detail="track-3"]').click();statuses[3]='present'
 await page2.locator('[data-metadata-recheck="track-3"]').click();await page2.waitForFunction(()=>document.querySelector('#dialog-body').textContent.includes('已有歌词文件'))
 await page2.locator('#close-dialog').click();await page2.locator('.back-to-albums').click();assert.equal(await page2.locator('.album-card').count(),0)
 await page2.locator('#metadata-filter').selectOption('all');await page2.setViewportSize({width:800,height:650});await page2.locator('.sidebar-tools [data-action="theme"]').click();await page2.screenshot({animations:'disabled',path:out+'/02-narrow-dark.png'})
 assert.equal(matches,0);assert.deepEqual(errors,[])
 await fs.writeFile(out+'/results.json',JSON.stringify({fourFilters:true,noStartupChecks:true,noAutomaticMatching:matches===0,localFileRule:true,embeddedAndLocalArtwork:true,explicitInstrumentalFileCreation:creates===1,persistence:true,recheckClearsResolved:true,errors},null,2))
 console.log('PASS: four filters, local lyric-file rule, embedded/local artwork, explicit pure music file, persistence and recheck; no automatic matching')
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}

