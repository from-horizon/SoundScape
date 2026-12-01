import {chromium} from '../work/ui-v11/tools/node_modules/playwright/index.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#92a7ac"/></svg>');
const albums=Array.from({length:3},(_,i)=>({id:'album-'+i,title:['已有资料','严格匹配可补全','多个版本待核对'][i],artist:'测试歌手',folder:'D:/Music/'+i,genreId:'all',rawGenres:[],producers:[],offline:false,coverUrl:i===1?undefined:image,tracks:[{id:'track-'+i,albumId:'album-'+i,title:'Song '+i,artist:'Artist',relativePath:i+'/01.wav',sourceRoot:'D:/Music',format:'WAV',duration:120,audioUrl:'/none',browserPlayable:true}]}));
const statuses=['present','missing','missing'];let localCalls=0;const autoCalls=[],errors=[];
const library={version:1,albums,roots:[{path:'D:/Music',status:'online'}],genres:[],scan:{running:false}};
const coverStatus=i=>i===1&&!albums[i].coverUrl?'missing':'present';
const result=i=>({status:statuses[i],cover:{status:coverStatus(i),local:coverStatus(i),embedded:'missing'}});
const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost').pathname;
 if(url.startsWith('/api/')){res.setHeader('Content-Type','application/json');let value={};
  if(url==='/api/library')value=library;else if(url==='/api/playlists')value={playlists:[]};
  else if(url.startsWith('/api/metadata-check/')){const i=Number(url.split('-').at(-1));
   if(req.method==='POST'){let body='';for await(const c of req)body+=c;assert.equal(JSON.parse(body).action,'acquire');autoCalls.push(i);await new Promise(r=>setTimeout(r,450));
    if(i===1){statuses[i]='present';albums[i].coverUrl=image;value={...result(i),auto:{state:'filled',reason:'严格匹配通过',written:{lyrics:true,cover:true}}};}
    else value={...result(i),auto:{state:'review',reason:'多个版本均符合，需人工核对',candidates:[{mid:'00000000000001',title:'<script>unsafe()</script>',artists:['Artist'],album:'Album',duration:120,reasons:['歌名一致','歌手名单一致','时长差 0.00 秒','多个版本无法唯一确认']}]}};
   }else{localCalls++;await new Promise(r=>setTimeout(r,20));value=result(i);}
  }
  return res.end(JSON.stringify(value));
 }
 try{const file=path.join(path.resolve('dist'),url==='/'?'index.html':url);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream');res.end(await fs.readFile(file));}catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1440,height:960}}),out='../metadata-auto-validation';await fs.mkdir(out,{recursive:true});page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.album-card');assert.equal(localCalls,0);assert.equal(autoCalls.length,0);
 await page.locator('[data-action="metadata-lyrics"]').click();await page.waitForFunction(()=>document.querySelector('#metadata-progress').textContent.includes('补全 1 首'));
 assert.equal(localCalls,3);assert.deepEqual(autoCalls,[1,2]);assert.equal(await page.locator('[data-action="metadata-lyrics"]').isEnabled(),true);
 await page.screenshot({animations:'disabled',path:out+'/01-auto-summary.png'});await page.reload();await page.waitForSelector('.album-card');assert.equal(autoCalls.length,2);
 await page.locator('[data-album="album-2"]').click();await page.locator('.track-actions [data-info="track-2"]').click();await page.locator('[data-metadata-detail="track-2"]').click();
 assert.ok((await page.locator('.metadata-candidates').textContent()).includes('多个版本'));assert.equal(await page.locator('.metadata-candidates script').count(),0);
 await page.screenshot({animations:'disabled',path:out+'/02-candidate-differences.png'});await page.locator('#close-dialog').click();await page.locator('.back-to-albums').click();
 // Stop prevents scheduling the next item, while the active request can finish safely.
 statuses[1]='missing';const before=autoCalls.length;
 await page.locator('[data-action="metadata-lyrics"]').click();await page.waitForFunction(()=>document.querySelector('#metadata-progress').textContent.includes('自动获取'));
 await page.locator('[data-action="metadata-stop"]').click();await page.waitForFunction(()=>document.querySelector('#metadata-progress').textContent.includes('已停止'));
 assert.equal(autoCalls.length,before+1);assert.equal(await page.locator('[data-action="metadata-stop"]').isVisible(),false);
 await page.locator('#metadata-filter').selectOption('unknown');assert.equal(await page.locator('.album-card').count(),1);
 assert.deepEqual(errors,[]);await fs.writeFile(out+'/results.json',JSON.stringify({button:true,noStartupRequests:true,localFirst:true,completeSkipped:true,strictFill:true,ambiguityDetails:true,escaped:true,stop:true,coverRefresh:true,errors},null,2));console.log('PASS: auto button, local-first pipeline, progress, fill, candidate differences, stop and no startup network');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}

