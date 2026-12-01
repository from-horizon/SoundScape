import OpenCC from 'opencc-js'
import {readings,allSyllables} from './hanzi-pinyin.mjs'

// 本地标签常写成繁体或拼音，音乐平台基本是简体汉字。
// 这里提供三条比较通道：原样、繁转简、拼音音节对位。任一命中即视为同一文本。
const cache=new Map()
const limit=20000
let converters=null

function convert(){
 if(!converters)converters={tw:OpenCC.Converter({from:'tw',to:'cn'}),hk:OpenCC.Converter({from:'hk',to:'cn'})}
 return converters
}

function memo(kind,value,produce){
 const key=kind+'\u0000'+value
 if(cache.has(key))return cache.get(key)
 const result=produce()
 if(cache.size>limit)cache.clear()
 cache.set(key,result)
 return result
}

/** 去空白、标点、符号并转小写；保留汉字与字母数字。 */
export function plain(value){
 return String(value??'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')
}

/** 繁体 / 香港字形转简体，保留原有空格与标点，用于拼接搜索词。 */
export function toSimplified(value){
 const text=String(value??'')
 if(!text)return ''
 if(!/[\u3400-\u9fff]/.test(text))return text
 return memo('simp',text,()=>{
  const {tw,hk}=convert()
  try{return hk(tw(text))}catch{return text}
 })
}

/** 简体比较键。 */
export function simplifiedKey(value){
 return memo('simpkey',String(value??''),()=>plain(toSimplified(value)))
}

const syl=allSyllables()
const maxSyllable=6
const maxSegmentations=64

function pinyinLetters(value){
 const text=String(value??'').normalize('NFKC').toLowerCase()
  .replace(/u:|ü/g,'v').replace(/[0-9]/g,'')
  .replace(/[^a-z]/g,'')
 return text
}

function cjkChars(value){
 const text=String(value??'').normalize('NFKC')
 return /^[\u3400-\u9fff]+$/.test(text)?[...text]:null
}

// 单字母音节（m / n / ng / hm / hng）只用于叹词，参与匹配会误伤英文单词。
const usableSyllable=piece=>piece.length>=2||/^[aoe]$/.test(piece)

function segmentations(text,count){
 const found=[],parts=[],total=text.length
 const walk=start=>{
  if(found.length>=maxSegmentations)return
  if(parts.length===count){if(start===total)found.push([...parts]);return}
  const left=count-parts.length,rest=total-start
  if(rest<left||rest>left*maxSyllable)return
  for(let len=Math.min(maxSyllable,rest);len>=1;len--){
   const piece=text.slice(start,start+len)
   if(!syl.has(piece)||!usableSyllable(piece))continue
   parts.push(piece);walk(start+len);parts.pop()
   if(found.length>=maxSegmentations)return
  }
 }
 walk(0)
 return found
}

// 版本说明（(Live)、- Instrumental、伴奏版…）不参与拼音对位，否则汉字侧混入字母就无法比较。
const versionMark=/(?:[（(\[【][^）)\]】]*[）)\]】])|\b(?:live|remix|remaster(?:ed)?|instrumental|off[ -]?vocal|acoustic|demo|version|ver|edit|mix|mono|stereo|feat|ft)\b|(?:现场|演唱会|伴奏|纯音乐|演奏|钢琴|重制|重錄|重录|完整|试听|铃声)?版/gi
const core=value=>String(value??'').replace(versionMark,' ').replace(/\s+/g,' ').trim()

/** 一侧是拼音（纯字母），另一侧是汉字时，按音节与逐字读音对位比较。 */
export function pinyinEquals(pinyinText,hanziText){
 const letters=pinyinLetters(core(pinyinText))
 const chars=cjkChars(String(core(hanziText)??'').normalize('NFKC'))
 if(!letters||!chars?.length||letters.length>chars.length*maxSyllable)return false
 for(const split of segmentations(letters,chars.length)){
  let ok=true
  for(let i=0;i<chars.length;i++){
   const list=readings(chars[i])
   if(!list||!list.includes(split[i])){ok=false;break}
  }
  if(ok)return true
 }
 return false
}

/** 判断两段文本是否指同一内容：原样一致、简体一致或拼音一致。 */
export function sameText(a,b){
 const left=plain(a),right=plain(b)
 if(!left||!right)return false
 if(left===right)return true
 if(simplifiedKey(a)===simplifiedKey(b))return true
 // 用原文比较：拼音对位需要先剥掉 (Live) 这类版本标记。
 if(!/[\u3400-\u9fff]/.test(left)&&/[\u3400-\u9fff]/.test(right))return pinyinEquals(String(a),String(b))
 if(!/[\u3400-\u9fff]/.test(right)&&/[\u3400-\u9fff]/.test(left))return pinyinEquals(String(b),String(a))
 // 一侧带 Live / 伴奏 / Demo 等版本标记、另一侧没有时，判定交给上层的版本校验，不能算同名。
 const VERSION_TAG=/\b(?:live|remix|remaster(?:ed)?|instrumental|off[ -]?vocal|acoustic|demo|edit|mix|mono|stereo|version|ver)\b|现场|演唱会|伴奏|纯音乐|演奏|重制|重錄|重录|试听|铃声|ＤＪ|DJ/i
 if(VERSION_TAG.test(String(a??''))!==VERSION_TAG.test(String(b??'')))return false
 // 本地标签常把中英文写在一起（“玩 PLay”“暗恋 Adoration”），平台只写中文名。
 // 只比汉字部分，仍受歌手与 ≤3 秒时长约束，不会把两首不同的歌判成同一首。
 const hanziA=toSimplified(String(a??'')).replace(/[^\u3400-\u9fff]/g,''),hanziB=toSimplified(String(b??'')).replace(/[^\u3400-\u9fff]/g,'')
 if(hanziA&&hanziB&&hanziA===hanziB)return true
 // 括注里的译名或版本说明（“不一样(Different)”“六等星の夜(六等星之夜)”）不参与歌名比较。
 const bareA=plain(String(a??'').replace(/[（(\[【][^）)\]】]*[）)\]】]/g,' ')),bareB=plain(String(b??'').replace(/[（(\[【][^）)\]】]*[）)\]】]/g,' '))
 if(bareA&&bareA===bareB)return true
 return false
}

const placeholders=/^(?:未知艺术家|未知歌手|unknownartist|variousartists|多位艺人|群星)$/

/** 去掉曲名前的曲序号（“01 六等星の夜”“3.晴天”），只处理开头 1–3 位数字。 */
export function stripTrackNumber(value){
 return String(value??'').replace(/^\s*\d{1,3}\s*[.、_\-－—]?\s+(?=\S)/,'').replace(/^\s*\d{1,3}\s*[.、_\-－—](?=\S)/,'').trim()
}

/** 曲名被写成“歌手 - 歌名”时去掉前面的歌手名。 */
export function stripArtistPrefix(title, artist){
 const name=String(title??''),who=String(artist??'').trim()
 if(!who||!named(who))return name
 const escaped=who.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
 const pattern=new RegExp('^\\s*'+escaped+'\\s*[-–—－]\\s*(?=\\S)','i')
 return pattern.test(name)?name.replace(pattern,'').trim():name
}

/** 歌手字段缺失或写成“未知艺术家”时，从专辑名“Aimer - BEST SELECTION”里取前半段。 */
export function artistFromAlbum(albumTitle){
 const head=String(albumTitle??'').split(/\s+[-–—]\s+/)[0].trim()
 return named(head)?head:''
}

export function named(value){
 const key=plain(value)
 return !!key&&!placeholders.test(key)
}

const splitArtists=value=>String(value??'').split(/\s*(?:[、,，/&;；]|\bfeat\.?\s+|\bft\.?\s+)\s*/i).map(s=>s.trim()).filter(Boolean)

// 本地标签常用罗马字写歌手，平台用中文名。这里只收录确认过的对应关系，避免误配。
const artistAliases=new Map([
 ['leehomwang',['王力宏']],['wanglihom',['王力宏']],
 ['jaychou',['周杰伦']],['jjlin',['林俊杰']],
 ['joehisaishi',['久石让','久石譲']],
 ['langlang',['郎朗']],
 ['easonchan',['陈奕迅']],['fayewong',['王菲']],
 ['jolintsai',['蔡依林']],['stefaniesun',['孙燕姿']],
 ['fishleong',['梁静茹']],['amei',['张惠妹']],['gem',['邓紫棋']],
 ['mayday',['五月天']],['sodagreen',['苏打绿']],
 ['thepianoguys',['The Piano Guys']],
])

/** 返回该歌手名可能对应的全部写法（含原名）。 */
export function artistVariants(name){
 const key=plain(name)
 const extra=artistAliases.get(key)||[]
 return [String(name??''),...extra]
}

const artistEqual=(a,b)=>sameText(a,b)||artistVariants(a).some(x=>artistVariants(b).some(y=>sameText(x,y)))

/** 歌手名单比较：支持 feat. 拆分、繁简、拼音与常见中英艺名对应。 */
export function sameArtists(local,remote){
 const list=(Array.isArray(remote)?remote:[remote]).map(s=>String(s??'').trim()).filter(s=>named(s))
 if(!list.length||!named(local))return false
 if(list.length===1&&artistEqual(local,list[0]))return true
 const mine=splitArtists(local)
 if(mine.length!==list.length)return false
 const used=new Array(list.length).fill(false)
 for(const name of mine){
  const hit=list.findIndex((item,index)=>!used[index]&&artistEqual(name,item))
  if(hit<0)return false
  used[hit]=true
 }
 return true
}

function fullSegmentation(text){
 const parts=[],seen=new Set()
 const walk=start=>{
  if(start===text.length)return parts.length>=2?[...parts]:null
  if(seen.has(start))return null
  for(let len=Math.min(maxSyllable,text.length-start);len>=1;len--){
   const piece=text.slice(start,start+len)
   if(!syl.has(piece)||!usableSyllable(piece))continue
   parts.push(piece)
   const rest=walk(start+len)
   if(rest)return rest
   parts.pop()
  }
  seen.add(start)
  return null
 }
 return walk(0)
}

/** 判断一串字母是否可完整切分为拼音音节，用于识别拼音标题。 */
export function looksLikePinyin(value){
 const letters=pinyinLetters(value)
 if(letters.length<4||letters.length>40)return false
 return !!fullSegmentation(letters)
}

/** 供搜索使用的候选关键词，先原样再简体，最后用专辑名或歌手兜底。 */
export function searchVariants(track){
 const title=String(track?.title??'').trim(),artist=String(track?.artist??'').trim(),album=String(track?.albumTitle??'').trim()
 const out=[],push=value=>{
  const text=value.replace(/\s+/g,' ').trim()
  if(text&&text.length<=200&&!out.includes(text))out.push(text)
 }
 push(`${title} ${artist}`)
 const simpTitle=toSimplified(title),simpArtist=toSimplified(artist),simpAlbum=toSimplified(album)
 if(simpTitle!==title||simpArtist!==artist)push(`${simpTitle} ${simpArtist}`)
 // 括号里的 Live / 伴奏 / 版本说明常让平台搜索跑偏，用去掉括号的主标题再搜一次。
 const bareTitle=title.replace(/[（(\[【][^）)\]】]*[）)\]】]/g,' ').replace(/\s+/g,' ').trim()
 if(bareTitle&&bareTitle!==title){push(`${bareTitle} ${simpArtist}`);for(const alias of artistVariants(artist).slice(1))push(`${bareTitle} ${alias}`)}
 // 拼音标题单独用小写拼音（保留空格）搜索，命中率明显高于与歌手拼接。
 if(bareTitle&&looksLikePinyin(bareTitle))push(bareTitle.toLowerCase())
 const titleIsAscii=!/[\u3400-\u9fff]/.test(title)&&/[a-z]/i.test(title)
 if(titleIsAscii&&/[\u3400-\u9fff]/.test(album))push(`${simpAlbum} ${simpArtist}`)
 // 拼音或英文歌名在平台搜不到时，用专辑名把整张专辑的候选捞出来，再按拼音与时长确认。
 if(titleIsAscii&&album){push(`${simpAlbum} ${simpArtist}`);push(`${simpArtist} ${simpAlbum}`)}
 // 罗马字歌手名换成已知中文名再搜一次（如 Leehom Wang → 王力宏）。
 for(const alias of artistVariants(artist).slice(1))push(`${simpTitle} ${alias}`)
 // 拼音标题无法直接搜到汉字歌名时，用歌手名列出候选，再按拼音与时长确认。
 if(titleIsAscii&&/[\u3400-\u9fff]/.test(artist)&&looksLikePinyin(title))push(simpArtist)
 // 最后兜底：用专辑名把整张专辑的候选捞出来（中文歌名搜不到时同样有效）。
 if(album)push(`${simpAlbum} ${simpArtist}`)
 return out
}
