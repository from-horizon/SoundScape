import test from 'node:test';import assert from 'node:assert/strict';
import {QQMetadata,publicQQResult} from './qq-metadata.mjs';import {NeteaseMetadata} from './netease-metadata.mjs';import {NeteaseAlbums} from './netease-albums.mjs';import {MetadataProviders} from './metadata-providers.mjs';
const track={id:'track-a',title:'Song',artist:'Artist',albumTitle:'Album',duration:120};
test('HTTP 500 retries are bounded, recover transient failure and never retry 403',async()=>{
 let calls=0;const qq=new QQMetadata('unused',{interval:0,retryDelay:0,fetcher:async()=>++calls===1?new Response('',{status:500}):Response.json({code:0})});assert.ok((await qq.request('https://example.invalid')).bytes.length);assert.equal(calls,2);
 calls=0;const denied=new QQMetadata('unused',{interval:0,retryDelay:0,fetcher:async()=>{calls++;return new Response('',{status:403})}});await assert.rejects(denied.request('https://example.invalid'),/403/);assert.equal(calls,1);
 const failed=new QQMetadata('unused',{interval:0,retryDelay:0,fetcher:async()=>{calls++;return new Response('',{status:500})}});await assert.rejects(failed.request('https://example.invalid'),/500/);await assert.rejects(failed.request('https://example.invalid'),/500/);const before=calls;await assert.rejects(failed.request('https://example.invalid'),/冷却/);assert.equal(calls,before);
});
test('manual auto source falls back on QQ failure or empty results and explicit source is respected',async()=>{
 let qqCalls=0,neCalls=0;const q={providerName:'QQ',search:async()=>{qqCalls++;throw Error('HTTP 500')}},n={providerName:'网易云',search:async()=>{neCalls++;return [{provider:'netease',mid:'ne:1'}]}};
 const manager=new MetadataProviders(q,n);assert.equal((await manager.search(track))[0].provider,'netease');assert.equal(qqCalls,1);assert.equal(neCalls,1);assert.match(manager.lastSearch[track.id].note,/500/);
 await manager.search(track,'Song','netease');assert.equal(qqCalls,1);q.search=async()=>[];assert.equal((await manager.search(track))[0].mid,'ne:1');await assert.rejects(manager.search(track,'Song','unknown'),/不支持/);
});
function fixture(){
 const requests=[],writes=[];const candidate={id:123,name:'Song',artists:[{name:'Artist'}],album:{id:7,name:'Album'},duration:120000};
 const ne=new NeteaseMetadata('unused',{interval:0,retryDelay:0,sidecar:{read:async()=>null,write:async(t,result,bytes)=>{writes.push({result,bytes});return result}},fetcher:async raw=>{const url=new URL(raw);requests.push(url);
  if(url.pathname.includes('/search/')||url.pathname.includes('/cloudsearch/'))return Response.json({code:200,result:url.searchParams.get('type')==='10'?{albums:[{id:7,name:'Album',artist:{name:'Artist'},size:1}]}:{songs:[candidate]}});
  if(url.pathname.includes('/song/lyric'))return Response.json({code:200,lrc:{lyric:'[00:01]Actual lyric'},tlyric:{lyric:'[00:01]译文'}});
  if(url.pathname.includes('/song/detail'))return Response.json({code:200,songs:[{id:123,album:{picUrl:'https://p1.music.126.net/example.jpg'}}]});
  if(url.pathname==='/api/v1/album/7')return Response.json({code:200,album:{id:7,name:'Album'},songs:[candidate]});
  return new Response(Buffer.from([255,216,0,0]),{headers:{'content-type':'image/jpeg'}});
 }});return {ne,requests,writes};
}
test('NetEase maps IDs, milliseconds and source, and lyric/cover requests stay independent',async()=>{
 const {ne,requests,writes}=fixture();const candidates=await ne.search(track);assert.equal(candidates[0].mid,'ne:123');assert.equal(candidates[0].duration,120);assert.equal(candidates[0].provider,'netease');
 await ne.select(track,'ne:123',{fields:'lyrics'});assert.equal(requests.length,2);assert.equal(writes[0].bytes,undefined);assert.match(writes[0].result.translation,/译文/);
 await ne.select(track,'ne:123',{fields:'cover'});assert.equal(requests.filter(u=>u.pathname.includes('lyric')).length,1);assert.equal(writes[1].result.lyrics,'');assert.ok(writes[1].bytes);await assert.rejects(ne.select(track,'ne:999',{fields:'cover'}),/先为当前/);
 assert.equal(publicQQResult({source:'https://music.163.com/song?id=123'}).source,'https://music.163.com/song?id=123');assert.equal(publicQQResult({source:'https://music.163.com.evil.example/'}).source,'');
});
test('NetEase album planning and explicit batch type use the NetEase provider',async()=>{
 const {ne,writes}=fixture(),albums=new NeteaseAlbums(ne),album={id:'album-a',title:'Album',tracks:[track]};const list=await albums.search(album);assert.equal(list[0].mid,'ne:7');const plan=await albums.plan(album,'ne:7');assert.equal(plan.rows[0].candidate.mid,'ne:123');
 const job=albums.start(album,()=>track,()=>{},{planId:plan.planId,fields:'lyrics',mappings:[{trackId:track.id,mid:'ne:123'}]});while(job.running)await new Promise(r=>setTimeout(r,1));assert.equal(job.success,1);assert.equal(writes[0].bytes,undefined);
});
test('automatic fallback also handles QQ lyric failure without changing an existing cover or relaxing matching',async()=>{
 let local={status:'missing',cover:{status:'present'}},qqCalls=0,neCalls=0,need;
 const candidate={mid:'00000000000001',title:'Song',artists:['Artist'],album:'Album',duration:120};
 const q={providerName:'QQ',search:async()=>{qqCalls++;return [candidate]},fetchSupplement:async()=>({lyrics:'',errors:['HTTP 500']})};
 const n={providerName:'网易云',search:async()=>{neCalls++;return [{...candidate,mid:'ne:123',provider:'netease'}]},fetchSupplement:async(t,c,n)=>{need=n;return {lyrics:'[00:01]Actual',errors:[]}},sidecar:{writeAuto:async()=>{local={status:'present',cover:{status:'present'}};return {written:{lyrics:true,cover:false}}}}};
 const result=await new MetadataProviders(q,n).auto({trackRecord:()=>({track,albumTitle:'Album'})},track.id,async()=>local,()=>{});assert.equal(result.auto.state,'filled');assert.equal(qqCalls,1);assert.equal(neCalls,1);assert.equal(need.cover,false);assert.equal(result.auto.written.cover,false);assert.match(result.auto.reason,/QQ.*500.*网易云/);
});
test('NetEase cannot redirect image downloads to a non-provider host',async()=>{
 let unexpected=false;const ne=new NeteaseMetadata('unused',{interval:0,retryDelay:0,fetcher:async raw=>{if(new URL(raw).hostname!=='music.163.com')unexpected=true;return Response.json({code:200,songs:[{id:123,album:{picUrl:'https://p1.music.126.net.evil.example/secret'}}]})}});
 const assets=await ne.fetchSelectedAssets(track,'ne:123',{songId:'123'},'cover');assert.equal(assets.coverBytes,undefined);assert.match(assets.errors.join(),/来源无效/);assert.equal(unexpected,false);
});
