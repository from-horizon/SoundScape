import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {validateAppearance} from './playlists.mjs';import {variantFor,variants} from '../src/soundscape/artwork.ts';
import {PlaylistStore} from './playlists.mjs';import os from 'node:os';import path from 'node:path';
import {detailBudgets} from './cassette-detail-budget.mjs';
test('70 variants have safe local vector sources and distinct family designs',async()=>{
 assert.equal(variants.length,70);assert.equal(new Set(variants.map(v=>v.id)).size,70);
 for(const v of variants){const svg=await fs.readFile('public-soundscape/assets/cassettes/'+v.file,'utf8');assert.match(svg,/viewBox="0 0 800 500"/);assert.match(svg,/data-reel="left"/);assert.match(svg,/data-reel="right"/);assert.doesNotMatch(svg,/<script|<foreignObject|(?:href|src)=|onload=/i);assert.equal(validateAppearance({version:1,variantId:v.id}).variantId,v.id)}
 const allFamilies=[...new Set(variants.map(v=>v.family))];assert.equal(allFamilies.length,14);for(const family of allFamilies)assert.equal(variants.filter(v=>v.family===family).length,5,family);
 const fresh=variants.filter(v=>!/^[A-E]0[1-5]$/.test(v.id));const families=[...new Set(fresh.map(v=>v.family))];assert.equal(families.length,9);for(const family of families)assert.equal(fresh.filter(v=>v.family===family).length,5);
 for(const [family,ids] of [['精密金属',['F01','F02']],['标准标签',['F03','F04']],['椭圆视窗',['F05']],['透明带盘',['F06']],['开放卷盘',['F07','F09','F10']],['暗透平板',['F08']]])for(const id of ids)assert.equal(variants.find(v=>v.id===id).family,family);
 assert.equal(variantFor('old-id','G35').id,'G35');assert.equal(variantFor('old-id','A05').id,'A05');assert.equal(variantFor('old-id','E05').id,'E05');
 const legacy=variants.filter(v=>/^[A-E]0[1-4]$/.test(v.id));assert.equal(legacy.length,20);for(const id of ['old-id','playlist-1','古典歌单','550e8400-e29b-41d4-a716-446655440000']){const h=Array.from(id).reduce((h,c)=>((h*31+c.charCodeAt(0))>>>0),0);assert.equal(variantFor(id).id,legacy[h%20].id)}assert.equal(variantFor('old-id','E04').id,'E04');assert.equal(variantFor('old-id','F10').id,'F10');
});
test('optional visual config remains backwards compatible and rejects unsafe values',()=>{
 assert.deepEqual(validateAppearance({version:1,labelText:'旧标签'}),{version:1,labelText:'旧标签'});
 for(const id of ['../A01','A06','E06','F11','F00','G36','a01','<script>',null])assert.throws(()=>validateAppearance({version:1,variantId:id}));
});
test('each modern shape keeps the 1 large / 2 medium / 2 small addition budget and stable rotating groups',async()=>{
 assert.equal(detailBudgets.length,9);for(const b of detailBudgets){assert.equal(b.features.length,5);assert.ok(b.references.length>0);}
 for(const v of variants){const svg=await fs.readFile('public-soundscape/assets/cassettes/'+v.file,'utf8'),scales=[...svg.matchAll(/data-detail-scale="([^"]+)"/g)].map(m=>m[1]);if(/^[A-E]0[1-5]$/.test(v.id)){assert.equal(scales.length,0);continue;}
  assert.equal(scales.length,5,v.id);assert.equal(scales.filter(s=>s==='large').length,1,v.id);assert.equal(scales.filter(s=>s==='medium').length,2,v.id);assert.equal(scales.filter(s=>s==='small').length,2,v.id);assert.ok(detailBudgets.some(b=>b.family===v.family));
  assert.equal((svg.match(/data-reel="left"/g)||[]).length,1);assert.equal((svg.match(/data-reel="right"/g)||[]).length,1);
 }
});
test('creating a playlist atomically persists every new skin and rejects invalid appearances without a partial playlist',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-skins-'));t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
 const store=await new PlaylistStore({dataDir:dir}).init();
 const extended=variants.filter(v=>!/^[A-E]0[1-4]$/.test(v.id));
 for(const v of extended)await store.create(v.colorway,{version:1,variantId:v.id});
 const reloaded=await new PlaylistStore({dataDir:dir}).init();assert.deepEqual(reloaded.value.playlists.map(p=>p.appearance.variantId),extended.map(v=>v.id));
 await assert.rejects(store.create('invalid',{version:1,variantId:'F11'}),/外观/);assert.equal(store.value.playlists.length,50);assert.equal(JSON.parse(await fs.readFile(store.file,'utf8')).playlists.length,50);
});
