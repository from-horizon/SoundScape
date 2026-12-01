import fs from 'node:fs/promises';import path from 'node:path';
import {detailBudgets} from './cassette-detail-budget.mjs';
const representatives=['F01','F03','F05','F06','F10','F08','G21','G26','G31'];
const svgURI=text=>'data:image/svg+xml;base64,'+Buffer.from(text).toString('base64');
export async function renderCassetteDetails(browser,variants,out){
 let refs=[];try{refs=JSON.parse(await fs.readFile('work/cassette-detail-reference-map.json','utf8'));}catch{}
 const rows=[];for(let i=0;i<detailBudgets.length;i++){
  const budget=detailBudgets[i],variant=variants.find(v=>v.id===representatives[i]);
  const before=await fs.readFile('work/cassette-detail-base/'+variant.id+'.svg','utf8'),after=await fs.readFile('public-soundscape/assets/cassettes/'+variant.file,'utf8');
  let reference='';const mapping=refs.find(r=>r.family===budget.family);if(mapping){try{reference='data:image/png;base64,'+(await fs.readFile(mapping.path)).toString('base64');}catch{}}
  rows.push({...budget,id:variant.id,before:svgURI(before),after:svgURI(after),reference});
 }
 const css=`body{margin:32px;background:#ECEDE9;color:#34403D;font:14px Arial,sans-serif}h1{font-size:23px;font-weight:500;letter-spacing:1px}h2{font-size:17px;font-weight:500;margin:20px 0 10px}section{margin-bottom:28px}main{display:grid;grid-template-columns:1fr 1fr;gap:30px}.reference main{grid-template-columns:1fr 1fr 1fr}figure{margin:0}img{width:100%;height:auto;display:block;max-height:490px;object-fit:contain}figcaption{font-size:13px;margin:0 0 5px;color:#687670}.reference img{height:300px;cursor:zoom-in}.reference img:active{position:fixed;inset:3vh 3vw;width:94vw;height:94vh;max-height:none;background:#ECEDE9;z-index:2;object-fit:contain}p{font-size:13px;line-height:1.6;color:#64736D;margin:8px 0}small{font-size:12px;color:#79847F}`;
 const features=r=>`<p>大：${r.features[0]}　｜　中：${r.features[1]}、${r.features[2]}　｜　小：${r.features[3]}、${r.features[4]}</p>`;
 const rowHTML=(r,i,reference=false)=>`<section><h2>${i+1}. ${r.family} <small>对应原附件 ${r.references.map(n=>'#'+n).join(' / ')} · ${r.id} · 1 : 2 : 2</small></h2><main>${reference?`<figure><figcaption>用户提供的参考原图</figcaption>${r.reference?`<img src="${r.reference}">`:'<p>对应图片请查看原对话附件。</p>'}</figure>`:''}<figure><figcaption>补充前</figcaption><img src="${r.before}"></figure><figure><figcaption>补充后</figcaption><img src="${r.after}"></figure></main>${features(r)}</section>`;
 const review=`<!doctype html><meta charset="UTF-8"><title>SOUNDSCAPE 原图与细节核对</title><style>${css}</style><body class="reference"><h1>SOUNDSCAPE / 对应原图与五处细节核对</h1><p>每种模板仅增加：1处大细节、2处中细节、2处小细节。按住图片可放大查看。</p>${rows.map((r,i)=>rowHTML(r,i,true)).join('')}</body>`;
 await fs.writeFile(path.join(out,'09-original-reference-review.html'),review);
 const page=await browser.newPage({viewport:{width:1800,height:900}});
 for(let part=0;part<3;part++){
  await page.setContent(`<style>${css}</style><h1>SOUNDSCAPE / DETAIL STUDIES — 1 : 2 : 2</h1>${rows.slice(part*3,part*3+3).map((r,i)=>rowHTML(r,part*3+i)).join('')}`);
  await page.locator('img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
  await page.screenshot({path:path.join(out,['10-details-1-3.png','11-details-4-6.png','12-details-7-9.png'][part]),fullPage:true});
 }
 await page.close();await fs.writeFile(path.join(out,'detail-budgets.json'),JSON.stringify(detailBudgets,null,2)+'\n');
}
