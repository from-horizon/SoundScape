import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import ts from 'typescript';
const source=await fs.readFile(new URL('../src/prerender-motion.ts',import.meta.url),'utf8');
let {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}});
outputText=outputText.replace('"./viewport-layout"',JSON.stringify(new URL('../src/viewport-layout.ts',import.meta.url).href));
outputText=outputText.replace('"./album-leaf"',JSON.stringify(new URL('../src/album-leaf.ts',import.meta.url).href));
outputText=outputText.replace('"./theme-frames"',JSON.stringify(new URL('../src/theme-frames.ts',import.meta.url).href));
const {PrerenderMotion}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
let themeCase=0;
function themeFixture(t,delayed=false){
 const original=globalThis.Image,pending=[];
 globalThis.Image=class{set src(value){this._src=value;const done=()=>this.onload();if(delayed)pending.push(done);else queueMicrotask(done)}get src(){return this._src}decode(){return Promise.resolve()}};
 t.after(()=>{globalThis.Image=original});
 const {layer}=fixture();layer.base='/theme-test-'+(++themeCase);layer.aspect='2560x1334';layer.phase='detail';layer.theme='day';
 const root={dataset:{theme:'day'},remove(){throw Error('theme must preserve root')}};
 const image={src:'/old.png',cloneNode:()=>({style:{},removeAttribute(){},remove(){},animate(){return{finished:Promise.resolve(),cancel(){}}}})};
 layer.root=root;layer.still={...image};layer.detailStill={...image};layer.media={append(){}};
 const leaf={clear(){throw Error('theme must preserve cover')},dispose(){throw Error('theme must preserve cover')}};layer.leaf=leaf;
 layer.stopIdle=()=>{};layer.startIdle=()=>{};layer.resetInspect=()=>{};
 return{layer,root,leaf,pending};
}
test('theme changes retain the detail root, cover canvas, selection and clip capability cache',async t=>{
 const {layer,root,leaf}=themeFixture(t);layer.visual={lane:9,row:42};layer.target={...layer.visual};const loaded=layer.loaded;
 assert.equal(await layer.setTheme('dusk'),true);assert.equal(layer.root,root);assert.equal(layer.leaf,leaf);assert.equal(layer.phase,'detail');assert.equal(layer.active,true);assert.deepEqual(layer.visual,{lane:9,row:42});assert.equal(layer.loaded,loaded);assert.match(layer.detailStill.src,/dusk-2560x1334/);assert.equal(root.dataset.theme,'dusk');
});
test('a slow older theme decode cannot override the latest choice',async t=>{
 const {layer,pending}=themeFixture(t,true);const old=layer.setTheme('night'),latest=layer.setTheme('dusk');
 pending[0]();pending[1]();assert.equal(await old,false);assert.equal(layer.theme,'day');
 pending[2]();pending[3]();assert.equal(await latest,true);assert.equal(layer.theme,'dusk');
});
test('theme decode failure leaves the current scene and cover usable',async t=>{
 const {layer,root,leaf}=themeFixture(t);globalThis.Image=class{set src(_){queueMicrotask(()=>this.onerror())}};
 assert.equal(await layer.setTheme('night'),false);assert.equal(layer.theme,'day');assert.equal(layer.root,root);assert.equal(layer.leaf,leaf);assert.equal(layer.active,true);
});
test('a distant search replaces an in-flight exit with one local hop and accelerated A1',()=>{
 const {layer,video}=fixture();let exitDone;
 layer.model={location:()=>({lane:27,row:93})};layer.phase='detail';
 layer.leaf={leave:()=>new Promise(resolve=>exitDone=resolve),clear(){},enter(){}};
 layer.loaded.add('row-next-1');layer.resolved.set('row-next-1','/hop.mp4');layer.durations.set('/hop.mp4',1.5);
 layer.returnArchive();layer.revealSelection(7000);
 assert.deepEqual(layer.visual,{lane:27,row:93});assert.deepEqual(layer.target,layer.visual);
 assert.equal(layer.motion.clip.id,'row-next-1');assert.equal(video.playbackRate,6);
 assert.ok(layer.motion.deadline<=.4);
 layer.finishMotion(layer.motion);assert.equal(layer.archiveReady,true);
 layer.enterDetail();assert.equal(video.playbackRate,4);assert.equal(video.defaultPlaybackRate,4);assert.equal(layer.motion.clip.id,'open');
 assert.ok(layer.motion.deadline<=.71);
 exitDone();assert.equal(layer.phase,'opening');
 layer.setPhase('detail');assert.equal(layer.leaf.enterDuration,350);
 layer.returnArchive();assert.equal(layer.fastReveal,false);
});
function fixture(){
 const pending=[];const video={src:'',currentTime:0,ended:false,seeking:false,readyState:2,pauseCount:0,loadCount:0,
 getAttribute(){return this.src},setAttribute(_,value){this.src=value},removeAttribute(){this.src=''},pause(){this.pauseCount++},load(){this.loadCount++},play(){return new Promise((resolve,reject)=>pending.push({resolve,reject}))}};
 const layer=new PrerenderMotion({clientWidth:1600,clientHeight:834});layer.video=video;layer.active=true;
 for(const [id,duration]of [['open',2.2],['close',1.8]]){layer.loaded.add(id);layer.resolved.set(id,'/'+id+'.mp4');layer.durations.set('/'+id+'.mp4',duration)}
 return {layer,video,pending};
}
test('a rejected old play cannot finish a newer reversed transition',async()=>{
 const {layer,pending}=fixture();layer.enterDetail();layer.returnArchive();const close=layer.motion;
 pending[0].reject(Object.assign(Error('old play interrupted'),{name:'AbortError'}));await Promise.resolve();
 assert.equal(layer.phase,'closing');assert.equal(layer.motion,close);
});
test('a queued old ended event cannot complete a clip before its real endpoint',()=>{
 const {layer,video}=fixture();layer.enterDetail();layer.returnArchive();const close=layer.motion;
 layer.onEnded(video,close);assert.equal(layer.phase,'closing');assert.equal(layer.motion,close);assert.equal(layer.stats.staleEnded,1);
 video.ended=true;video.currentTime=1.8;layer.onEnded(video,close);assert.equal(layer.phase,'archive');assert.equal(layer.motion,undefined);
});
test('current decode/play failure is visible and still reaches a safe phase',async()=>{
 const {layer,pending}=fixture();layer.loadStill=async()=>{};layer.enterDetail();pending[0].reject(Error('decode failed'));await Promise.resolve();await Promise.resolve();assert.match(layer.error,/静态画面/);assert.equal(layer.phase,'detail');
});

test('opening holds its last video frame until the matching detail still is ready',async()=>{
 const {layer}=fixture();let ready;layer.loadStill=()=>new Promise(resolve=>ready=resolve);
 layer.enterDetail();layer.finishMotion(layer.motion);assert.equal(layer.phase,'opening');
 ready();await Promise.resolve();assert.equal(layer.phase,'detail');
});

test('a late opening still cannot replace a newer return animation',async()=>{
 const {layer}=fixture();let ready;layer.loadStill=()=>new Promise(resolve=>ready=resolve);
 layer.enterDetail();layer.finishMotion(layer.motion);layer.returnArchive();const closing=layer.motion;
 ready();await Promise.resolve();assert.equal(layer.phase,'closing');assert.equal(layer.motion,closing);
});
test('disposing releases every decoder, including the idle loop',()=>{
 const {layer,video}=fixture();const idle={...video},rotation={...video};layer.idleVideo=idle;layer.rotateVideo=rotation;layer.dispose();for(const item of [video,idle,rotation]){assert.equal(item.pauseCount,1);assert.equal(item.loadCount,1);assert.equal(item.src,'')}assert.equal(layer.active,false);
});

test('B2 finishes before A2 starts, and a new enter cancels the queued return',async()=>{
 const {layer}=fixture();layer.phase='detail';let finish,enters=0;
 layer.leaf={leave:()=>new Promise(resolve=>finish=resolve),enter:()=>{enters++},clear(){}};
 layer.returnArchive();assert.equal(layer.phase,'detail');assert.equal(layer.motion,undefined);
 layer.enterDetail();finish();await Promise.resolve();assert.equal(layer.phase,'detail');assert.equal(layer.motion,undefined);assert.equal(enters,1);
 layer.returnArchive();finish();await Promise.resolve();assert.equal(layer.phase,'closing');assert.equal(layer.motion.clip.id,'close');
});

test('a zero-angle click never enables an empty rotation layer',()=>{
 const {layer}=fixture();let inspect=false;layer.root={removeAttribute:()=>inspect=false,setAttribute:()=>inspect=true};
 layer.setInspectAngle(0,true);assert.equal(inspect,false);assert.equal(layer.angle,0);
});

test('navigation clears a leftover inspection layer before playing',()=>{
 const {layer}=fixture();let reset=false;layer.resetInspect=()=>{reset=true};
 layer.enterDetail();assert.equal(reset,true);assert.equal(layer.motion.clip.id,'open');
});
