import test from 'node:test';import assert from 'node:assert/strict';import {decodeLocalText} from './text-decoding.mjs';import {repairRiffText} from './riff-text.mjs';
test('local lyrics preserve UTF-8 and BOM Unicode while decoding old GBK',()=>{
 assert.equal(decodeLocalText(Buffer.from('[00:00]歌词','utf8')),'[00:00]歌词');
 assert.equal(decodeLocalText(Buffer.concat([Buffer.from([255,254]),Buffer.from('[00:00]歌词','utf16le')])),'[00:00]歌词');
 assert.equal(decodeLocalText(Buffer.from('5b30303a30305dd7f7b4ca','hex')),'[00:00]作词');
});
test('GBK RIFF Japanese kana and fullwidth album labels recover without changing valid Japanese',()=>{
 assert.equal(repairRiffText('Üç¤µ¤¹£ü£å£ö£å£ò£ì£á£ó£ô£é£î£ç¡¡£ó£î£ï£÷'),'茜さす｜ｅｖｅｒｌａｓｔｉｎｇ　ｓｎｏｗ');
 assert.equal(repairRiffText('茜さす｜everlasting snow'),'茜さす｜everlasting snow');
});
