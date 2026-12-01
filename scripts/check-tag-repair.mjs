import test from 'node:test';
import assert from 'node:assert/strict';
import {repairTagText, isGarbledTagText, artistFromFolder, artistFromTitle, isPlaceholderArtist} from './tag-repair.mjs';

test('mojibake from EUC-JP bytes read as single bytes is repaired', () => {
  // “everlasting snow”的 EUC-JP 字节被逐字节当成 Latin-1 读入后的样子。
  assert.equal(repairTagText('£å£ö£å£ò£ì£á£ó£ô£é£î£ç¡¡£ó£î£ï£÷'), 'everlasting snow');
});

test('GBK full-width letters read as Latin-1 are repaired (Aimer album)', () => {
  // 全角“ｅｖｅｒｌａｓｔｉｎｇ　ｓｎｏｗ…”的 GBK 字节被当成 Latin-1，且 U+00A8 被拆成空格 + 组合符号。
  const damaged = '£å£ö£å£ò£ì£á£ó£ô£é£î£ç¡¡£ó£î£ï£÷£ \u0308£é£î£ó£ô£ò£õ£í£å£î£ô£á£ì£©';
  assert.equal(isGarbledTagText(damaged), true);
  assert.equal(repairTagText(damaged), 'everlasting snow instrumental');
  // 正常的日文/西文标签不能被当成乱码。
  assert.equal(isGarbledTagText('米津玄師'), false);
  assert.equal(isGarbledTagText('Cécile Corbel'), false);
  assert.equal(repairTagText('米津玄師'), '米津玄師');
});

test('replacement characters and full-width letters are normalised', () => {
  assert.equal(repairTagText('Symphony N\uFFFD 1 Op. 10'), 'Symphony No. 1 Op. 10');
  // 只是全角字母、没有乱码时保留原样，避免动到正常排版。
  assert.equal(repairTagText('Ａｉｍｅｒ'), 'Ａｉｍｅｒ');
  assert.equal(repairTagText('  Cécile Corbel  '), 'Cécile Corbel');
  assert.equal(repairTagText(undefined), '');
});

test('artist falls back to folder or album prefix', () => {
  assert.equal(artistFromFolder('E:/music/无损/古典/Yo-Yo Ma - Classic Yo-Yo (2001) [SACD] (2016 Sony)'), 'Yo-Yo Ma');
  assert.equal(artistFromFolder('E:/music/无损/吉他指弹/岸部真明——奇迹の山'), '岸部真明');
  assert.equal(artistFromFolder('E:/music/无损/日韩/Aimer - BEST SELECTION _blanc_'), 'Aimer');
  assert.equal(artistFromFolder('E:/music/无损/欧美/Queen - Queen II (1974)'), 'Queen');
  // 没有明确分隔时宁可不猜。
  assert.equal(artistFromFolder('E:/music/无损/华语/滚石香港黄金十年系列-张震岳精选'), '');
  assert.equal(artistFromTitle('Aimer - BEST SELECTION _noir_'), 'Aimer');
});

test('placeholder artists are recognised so they can be replaced', () => {
  assert.equal(isPlaceholderArtist('未知艺术家'), true);
  assert.equal(isPlaceholderArtist('   '), true);
  assert.equal(isPlaceholderArtist('Various Artists'), true);
  assert.equal(isPlaceholderArtist('多位艺人'), true);
  assert.equal(isPlaceholderArtist('Yo-Yo Ma'), false);
});
