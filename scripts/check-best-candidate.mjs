import test from 'node:test';import assert from 'node:assert/strict';import {bestCandidate} from '../src/soundscape/best-candidate.ts';
const song={title:'Song',artist:'Artist',duration:120},good={mid:'best',title:'Song',artists:['Artist'],album:'Album',duration:121};
test('best candidate uses all differences instead of upstream order',()=>{const wrong={...good,mid:'first',title:'Songs',artists:['Other'],album:'Elsewhere',duration:180};assert.equal(bestCandidate(song,'Album',[wrong,good]).mid,'best');assert.equal(bestCandidate(song,'Album',[good,wrong]).mid,'best');});
test('duration, album, full singer and recording version distinguish similar candidates',()=>{
 assert.equal(bestCandidate(song,'Album',[{...good,mid:'far',duration:135},good]).mid,'best');
 assert.equal(bestCandidate(song,'Album',[{...good,mid:'other-album',album:'Other'},good]).mid,'best');
 assert.equal(bestCandidate(song,'Album',[{...good,mid:'duet',artists:['Artist','Guest']},good]).mid,'best');
 assert.equal(bestCandidate(song,'Album',[{...good,mid:'live',album:'Album Live'},good]).mid,'best');
 assert.equal(bestCandidate(song,'Album',[{...good,mid:'missing-duration',duration:0},good]).mid,'best');assert.equal(bestCandidate(song,'Album',[]),undefined);
});
