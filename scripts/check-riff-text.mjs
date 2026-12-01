import test from 'node:test';import assert from 'node:assert/strict';import {repairRiffText,repairRiffMetadata} from './riff-text.mjs';
test('old GBK RIFF tags recover Chinese and generic titles use existing path fallbacks',()=>{
 const title=Buffer.from('c7fac4bf2031','hex').toString('latin1'),album=Buffer.from('ceb4d6aab3aac6acbcaf','hex').toString('latin1'),artist=Buffer.from('ceb4d6aad2d5caf5bcd2','hex').toString('latin1');
 assert.equal(repairRiffText(title),'曲目 1');assert.equal(repairRiffText(artist),'未知艺术家');
 const fixed=repairRiffMetadata({native:{exif:[{value:title},{value:album},{value:artist}]},common:{title,album,artist}});assert.equal(fixed.common.title,undefined);assert.equal(fixed.common.album,undefined);assert.equal(fixed.common.artist,'未知艺术家');
});
test('valid Unicode, western accents and non-RIFF metadata are unchanged',()=>{
 for(const text of ['Björk','André Rieu','Frédéric Chopin','みちしるべ','舒伯特','Allegro vivace'])assert.equal(repairRiffText(text),text);
 const m={native:{vorbis:[{value:'Î´ÖªÒÕÊõ¼Ò'}]},common:{artist:'Î´ÖªÒÕÊõ¼Ò'}};assert.equal(repairRiffMetadata(m),m);
});
