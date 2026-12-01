import test from 'node:test';
import assert from 'node:assert/strict';
import {plain,toSimplified,sameText,sameArtists,pinyinEquals,searchVariants,named,stripTrackNumber,artistFromAlbum} from './text-normalize.mjs';
import {strictQQMatch} from './strict-qq-match.mjs';
import {matchingAssets} from './asset-matching.mjs';

test('traditional tags match simplified platform names',()=>{
 assert.equal(toSimplified('說好的幸福呢'),'说好的幸福呢');
 assert.equal(sameText('說好的幸福呢','说好的幸福呢'),true);
 assert.equal(sameText('戀愛サーキュレーション','恋爱サーキュレーション'),true);
 assert.equal(sameText('後來','后来'),true);
 assert.equal(sameText('我們不一樣','我们不一样'),true);
 assert.equal(sameText('下雨天','晴天'),false);
});

test('pinyin tags match hanzi names in either direction',()=>{
 for(const [tag,hanzi] of [['qing tian','晴天'],['qingtian','晴天'],['QingTian','晴天'],['zhejiushiwo','这就是我'],['yinyue','音乐'],['xian','西安'],['ni hao','你好'],['lÜe','略']]){
  assert.equal(sameText(tag,hanzi),true,`${tag} 应匹配 ${hanzi}`);
  assert.equal(sameText(hanzi,tag),true,`${hanzi} 应匹配 ${tag}`);
 }
 assert.equal(pinyinEquals('qingtian','晴天'),true);
 assert.equal(pinyinEquals('qingtian','雨天'),false);
 assert.equal(pinyinEquals('','晴天'),false);
 // 汉字之间不做同音比较，避免“晴天/青天”这类误配。
 assert.equal(sameText('晴天','青天'),false);
 assert.equal(sameText('Jay Chou','周杰伦'),false);
});

test('artist comparison keeps strictness while accepting variants',()=>{
 assert.equal(sameArtists('周杰倫',['周杰伦']),true);
 assert.equal(sameArtists('zhou jielun',['周杰伦']),true);
 assert.equal(sameArtists('周杰伦/费玉清',['周杰伦','费玉清']),true);
 assert.equal(sameArtists('周杰伦',['周杰伦','费玉清']),false);
 assert.equal(sameArtists('群星',['群星']),false);
 assert.equal(named('未知艺术家'),false);
 assert.equal(named('MyGO!!!!!'),true);
});

test('search variants fall back to simplified text, pinyin and artist aliases',()=>{
 const traditional=searchVariants({title:'說好的幸福呢',artist:'周杰倫',albumTitle:'魔杰座'});
 assert.ok(traditional.includes('说好的幸福呢 周杰伦'));
 const pinyin=searchVariants({title:'qingtian',artist:'周杰伦',albumTitle:'叶惠美'});
 assert.ok(pinyin.includes('qingtian 周杰伦')&&pinyin.includes('叶惠美 周杰伦')&&pinyin.includes('qingtian'));
 const english=searchVariants({title:'Kiss Goodbye  (Live)',artist:'Leehom Wang',albumTitle:'Leehom XX...Best & More'});
 // 去掉 (Live) 与换成中文艺名后再搜，能命中平台上的 Live 版本。
 assert.ok(english.includes('Kiss Goodbye 王力宏'));
 // 中文歌名原样能搜到时排在最前，专辑名只作为兜底放在后面。
 assert.equal(searchVariants({title:'晴天',artist:'周杰伦',albumTitle:'叶惠美'})[0],'晴天 周杰伦');
 assert.ok(searchVariants({title:'晴天',artist:'周杰伦',albumTitle:'叶惠美'}).includes('叶惠美 周杰伦'));
});

const candidate={mid:'003abcDEF12345',title:'说好的幸福呢',artists:['周杰伦'],album:'魔杰座',duration:260.4};
test('strict matching accepts a simplified candidate for a traditional local tag',()=>{
 const track={title:'說好的幸福呢',artist:'周杰倫',albumTitle:'魔傑座',duration:261};
 const result=strictQQMatch(track,[candidate]);
 assert.equal(result.candidate?.mid,candidate.mid);
 assert.equal(strictQQMatch({...track,duration:300},[candidate]).candidate,null);
 assert.equal(strictQQMatch({...track,title:'說好的快樂呢'},[candidate]).candidate,null);
});

test('asset matching accepts pinyin titles and rejects unrelated ones',()=>{
 const track={title:'qingtian',artist:'zhoujielun',albumTitle:'叶惠美',duration:269};
 assert.equal(matchingAssets(track,[{mid:'ne:1',title:'晴天',artists:['周杰伦'],album:'叶惠美',duration:269.2}]).length,1);
 assert.equal(matchingAssets(track,[{mid:'ne:1',title:'雨天',artists:['周杰伦'],album:'叶惠美',duration:269.2}]).length,0);
 assert.equal(matchingAssets(track,[{mid:'ne:1',title:'晴天',artists:['孙燕姿'],album:'叶惠美',duration:269.2}]).length,0);
 assert.equal(plain(' 說好的幸福呢 '),'說好的幸福呢');
});

test('mixed-language titles and bracketed translations compare by their core name',()=>{
 // 本地标签把中英文写在一起，平台只留中文名。
 assert.equal(sameText('玩 PLay','玩'),true);
 assert.equal(sameText('暗恋 Adoration','暗恋'),true);
 // 括注里的译名不影响歌名，但括注是版本说明时不能算同一首。
 assert.equal(sameText('不一样(Different)','不一样'),true);
 assert.equal(sameText('六等星の夜','六等星の夜 (六等星之夜)'),true);
 assert.equal(sameText('Song','Song (Live)'),false);
 assert.equal(sameText('晴天','晴天 (Live)'),false);
});

test('track numbers and album prefixes are cleaned before searching',()=>{
 assert.equal(stripTrackNumber('01 六等星の夜'),'六等星の夜');
 assert.equal(stripTrackNumber('3.晴天'),'晴天');
 assert.equal(stripTrackNumber('処救生'),'処救生');
 assert.equal(artistFromAlbum('Aimer - BEST SELECTION _blanc_'),'Aimer');
 assert.equal(artistFromAlbum('69乐章'),'69乐章');
});
