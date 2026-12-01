import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const cover='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#a1b7b0"/></svg>')
const names=['已有歌词','明确纯音乐','无歌词待确认','需要歌词','无封面','读取失败']
const albums=names.map((title,i)=>({id:'album-'+i,title,artist:'测试歌手',folder:'E:/music/无损/古典/作曲家/分类/'+i,genreId:'all',rawGenres:[],offline:false,producers:[],coverUrl:i===4?undefined:cover,tracks:[{id:'track-'+i,albumId:'album-'+i,title,artist:'测试歌手',relativePath:'分类/'+i+'/01.wav',sourceRoot:'E:/music/无损/古典/作曲家',format:'WAV',duration:120,browserPlayable:true,audioUrl:'/none'}]}))
const statuses=['present','instrumental','missing','missing','present','unavailable'];let checks=0,matches=0,creates=0
const library={version:1,albums,roots:[{path:'E:/music/无损/古典/作曲家',status:'online'}],genres:[],scan:{running:false}}
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost').pathname
 if(url.startsWith('/api/')){res.setHeader('Content-Type','application/json');let data={};
  if(url==='/api/library/status')data={scan:{running:false}};else if(url==='/api/library/scan')data=library;else if(url==='/api/library')data=library;else if(url==='/api/playlists')data={playlists:[]};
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
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.album-card');assert.equal(checks,0);
 assert.equal(await page.locator('.folder-notes [data-folder]').count(),11);
 assert.deepEqual((await page.locator('.folder-notes button').allTextContents()).map(s=>s.replace(/[♪♫♩♬]/g,'')),['全部专辑','纯音','动画 原声集','古典','华语','吉他指弹','路途','欧美','跑步','日韩','游戏 原声集']);
 await page.locator('[data-folder="e:/music/无损/古典"]').click();assert.equal(await page.locator('.album-card').count(),6);
 assert.equal(await page.locator('[data-folder-toggle],[role=tree]').count(),0);
 assert.equal(await page.locator('[data-action="metadata-cover"],[data-action="metadata-lyrics"],[data-action="metadata-check"]').count(),0);
 await page.locator('[data-action="scan"]').click();await page.waitForFunction(()=>document.querySelector('#metadata-progress').textContent.includes('上次检查'));
 assert.equal(checks,6);assert.equal(matches,0);assert.equal(creates,0);
 await page.locator('#metadata-filter').selectOption('missing');assert.equal(await page.locator('.album-card').count(),2);
 await page.locator('#metadata-filter').selectOption('all');await page.locator('[data-album="album-0"]').click();
 assert.equal(await page.locator('[data-action^="album-qq"],[data-action="metadata-check-album"]').count(),0);
 await page.locator('[data-info="track-0"]').click();assert.equal(await page.locator('#qq-search').count(),0);
 await page.locator('[data-metadata-detail="track-0"]').click();assert.ok((await page.locator('#dialog-body').textContent()).includes('已有歌词文件'));
 await page.screenshot({animations:'disabled',path:out+'/1.6-local-details.png'});assert.deepEqual(errors,[]);
 console.log('PASS 1.7.2 fixed categories and local scan: no startup inspection; scan checks all tracks; missing filter; no acquisition controls; local details');
}finally{await browser.close();await new Promise(r=>server.close(r));}
