import test from 'node:test';import assert from 'node:assert/strict';
import {bootPlaybackRate,bootAlbumCaption,BOOT_END_TIME} from '../src/boot-playback.ts';
test('boot is approximately halved while the complete array/select section retains its accepted speed',()=>{
 for(const t of [22,23,25.68,28.299])assert.equal(bootPlaybackRate(t),1.5);
 for(const t of [0,9.52,21.999,28.3,35,38.5])assert.equal(bootPlaybackRate(t),3.75);
 const seconds=22/bootPlaybackRate(0)+6.3/bootPlaybackRate(22)+10.2/bootPlaybackRate(28.3);
 assert.ok(Math.abs(seconds/(38.5/1.5)-.5)<.01);
});

test('album singer remains blank during selecting and appears with the selected title',()=>{
 const album={title:'Album QA',artist:'Artist QA'};
 assert.deepEqual(bootAlbumCaption(24,album),{title:'SELECTING ALBUMS...',artist:''});
 assert.deepEqual(bootAlbumCaption(25.68,album),{title:'Album QA',artist:'Artist QA'});
 assert.ok(BOOT_END_TIME<27.3);
 assert.ok(22/3.75+(BOOT_END_TIME-22)/1.5<9.4);
});
