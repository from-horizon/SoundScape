import test from 'node:test'
import assert from 'node:assert/strict'
import { activeLyricIndex, parseLrc, parseBilingualLrc } from '../src/lyrics.ts'
test('plain local lyrics stay visible without a false synchronized highlight',()=>{const lines=parseLrc('[ar:Artist]\nFirst line\n第二行');assert.deepEqual(lines,[{time:0,text:'First line'},{time:0,text:'第二行'}]);assert.equal(activeLyricIndex(lines,45),-1);assert.equal(parseLrc('纯音乐 请欣赏')[0].text,'纯音乐 请欣赏');});

test('Chinese translations align to original timestamps without displacing playback or interpreting markup',()=>{
 const result=parseBilingualLrc('[00:01]A controlled line\n[00:02]次のテスト\n[00:03]没有译文','[00:01.1]测试译文\n[00:02]下一句测试\n[00:05]不能错配');
 assert.deepEqual(result,[{time:1,text:'A controlled line',translation:'测试译文'},{time:2,text:'次のテスト',translation:'下一句测试'},{time:3,text:'没有译文'}]);
 assert.deepEqual(parseBilingualLrc('[00:01]Original\n[00:01]中文译文'),[{time:1,text:'Original',translation:'中文译文'}]);
 assert.deepEqual(parseBilingualLrc('[00:01]<script>untrusted</script>'),[{time:1,text:'<script>untrusted</script>'}]);
});

test('LRC accepts common fractional stamps, offsets, and multiple timestamps on one row', () => {
  const lines = parseLrc('\uFEFF[ar:Artist]\r\n[offset:+250]\r\n[00:01]第一句\r\n[00:02.5][00:03.25][00:04.125]第二句')
  assert.deepEqual(lines, [
    { time: 1.25, text: '第一句' },
    { time: 2.75, text: '第二句' },
    { time: 3.5, text: '第二句' },
    { time: 4.375, text: '第二句' },
  ])
})

test('LRC clamps negative offset times, ignores metadata-only rows, and keeps lyric markup as text', () => {
  const lines = parseLrc('[ti:Album]\n[offset:-9000]\n[00:02.00]\n[00:01.00]<b>safe text</b>')
  assert.deepEqual(lines, [{ time: 0, text: '<b>safe text</b>' }])
})

test('active lyric lookup uses binary-search boundary semantics', () => {
  const lines = parseLrc('[00:01]A\n[00:03]B\n[00:05]C')
  assert.equal(activeLyricIndex(lines, 0.99), -1)
  assert.equal(activeLyricIndex(lines, 1), 0)
  assert.equal(activeLyricIndex(lines, 4.9), 1)
  assert.equal(activeLyricIndex(lines, 5), 2)
})

test('plain one-line instrumental marker is visible without timestamps',()=>{assert.deepEqual(parseLrc('纯音乐 请欣赏'),[{time:0,text:'纯音乐 请欣赏'}]);});


test('plain bilingual lyrics pair by row without repeating the final translation or merging originals',()=>{
 assert.deepEqual(parseBilingualLrc('First line\nSecond line','第一行\n第二行'),[{time:0,text:'First line',translation:'第一行'},{time:0,text:'Second line',translation:'第二行'}]);
 assert.deepEqual(parseBilingualLrc('First line\nSecond line','只有一行'),[{time:0,text:'First line'},{time:0,text:'Second line'}]);
 assert.equal(parseBilingualLrc('[00:00]Original','非同步译文')[0].translation,undefined);
 assert.equal(parseBilingualLrc('Original','[00:00]同步译文')[0].translation,undefined);
});
