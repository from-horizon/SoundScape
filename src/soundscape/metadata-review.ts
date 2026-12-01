import type {MusicAlbum,MusicTrack} from '../music-types';
import {api,escape as e,preferenceStorage} from './service';
type Status='present'|'instrumental'|'narration'|'missing'|'unavailable'|'unchecked';
type CoverStatus='present'|'missing'|'unknown';
type AutoResult={state:'filled'|'review'|'failed'|'complete';reason:string;written?:{lyrics:boolean;cover:boolean};candidates?:Array<{provider?:string;providerName?:string;mid:string;title:string;artists:string[];album:string;duration:number;reasons?:string[]}>};
type Result={status:Status;reason?:string;source?:string;signature:string;auto?:AutoResult;cover?:{status:CoverStatus;embedded:CoverStatus|'not-applicable';local:CoverStatus;track?:CoverStatus;album?:CoverStatus;trackPath?:string;albumPath?:string;note?:string}};
const labels:Record<Status,string>={present:'已有歌词文件',instrumental:'纯音乐（已有歌词文件）',narration:'Demo/引子·无需歌词',missing:'缺歌词',unavailable:'无法判断',unchecked:'尚未检查'};
const signature=(t:MusicTrack)=>JSON.stringify([t.sourceRoot,t.relativePath,t.title,t.artist,t.duration,t.format]);
const key='soundscape-metadata-review-v3';
export class MetadataReview{
 private loaded=false;
 private results:Record<string,Result>={};
 private checkedAt='';
 private controller?:AbortController;
 running=false;completed=0;total=0;changed=()=>{};
 phase='local';automatic=false;stopping=false;filled=0;reviewed=0;
 stop(){if(this.running){this.stopping=true;this.controller?.abort(new DOMException('已停止','AbortError'));this.changed();}}
 hasChecked(){this.read();return !!this.checkedAt;}
 private read(){if(this.loaded)return;this.loaded=true;try{const value=JSON.parse(preferenceStorage.getItem(key)||'{}');if(value.version===6){this.results=value.results||{};this.checkedAt=typeof value.checkedAt==='string'?value.checkedAt:'';}}catch{}}
 private save(){
  // Keep large libraries within WebView preference storage; full candidates stay in memory.
  let reports=0;const results=Object.fromEntries(Object.entries(this.results).map(([id,value])=>{
   const auto=value.auto?{state:value.auto.state,reason:value.auto.reason.slice(0,300),written:value.auto.written,candidates:['review','failed'].includes(value.auto.state)&&reports++<100?(value.auto.candidates||[]).slice(0,3).map(c=>({provider:c.provider,providerName:c.providerName,mid:c.mid,title:c.title.slice(0,160),artists:c.artists.slice(0,8).map(s=>s.slice(0,80)),album:c.album.slice(0,160),duration:c.duration,reasons:c.reasons?.slice(0,5).map(s=>s.slice(0,160))})):[]}:undefined;
   return [id,{status:value.status,reason:value.reason,source:value.source,signature:value.signature,cover:value.cover,auto}];
  }));preferenceStorage.setItem(key,JSON.stringify({version:6,results,checkedAt:this.checkedAt}));
 }
 state(t:MusicTrack):Result{this.read();const stamp=signature(t),saved=this.results[t.id];if(t.offline)return {status:'unavailable',signature:stamp,reason:'目录离线'};return saved?.signature===stamp&&labels[saved.status]?saved:{status:'unchecked',signature:stamp};}
 record(t:MusicTrack,result:unknown){const clean={...(result as Result),signature:signature(t)};delete clean.auto;this.results[t.id]=clean;this.save();this.changed();}
 prune(tracks:MusicTrack[]){this.read();const ids=new Set(tracks.map(t=>t.id));let changed=false;for(const [id,value]of Object.entries(this.results)){if(!ids.has(id)){delete this.results[id];changed=true;}else if(value.auto&&['filled','complete'].includes(value.auto.state)&&value.auto.candidates?.length){value.auto={state:value.auto.state,reason:value.auto.reason,written:value.auto.written};changed=true;}}if(changed)this.save();}
 pending(tracks:MusicTrack[]){return tracks.filter(t=>{const s=this.state(t);return !t.offline&&(s.status==='missing'||s.status==='unavailable'||s.cover?.album!=='present'||['review','failed'].includes(s.auto?.state||''));});}
 async choose(t:MusicTrack,status:string){if(status!=='instrumental')return;await api('/api/metadata-check/'+encodeURIComponent(t.id),{action:'instrumental'});}
 async check(tracks:readonly MusicTrack[],automatic=false,fields?:'lyrics'|'cover'){
  if(this.running)return;this.read();this.running=true;this.automatic=false;this.stopping=false;this.phase='local';this.filled=0;this.reviewed=0;this.completed=0;this.total=tracks.length;this.changed();
  const controller=new AbortController();this.controller=controller;const signal=controller.signal;
  try{
   const online=tracks.filter(t=>!t.offline);
   for(const t of tracks){if(t.offline){this.results[t.id]={status:'unavailable',reason:'目录离线',signature:signature(t)};this.completed++;}}
   if(online.length>4){
    const batchSize=200;
    for(let i=0;i<online.length&&!this.stopping&&!signal.aborted;i+=batchSize){
     const slice=online.slice(i,i+batchSize);
     try{
      const payload=await api<{results:Record<string,Omit<Result,'signature'>>}>('/api/metadata-check/batch',{trackIds:slice.map(t=>t.id)},'POST',signal);
      for(const t of slice){
       const raw=payload.results?.[t.id];
       const result:Omit<Result,'signature'>=raw&&labels[raw.status]?raw:{status:'unavailable',reason:'检查结果不可用'};
       this.results[t.id]={...result,signature:signature(t)};
       this.completed++;
      }
     }catch{
      for(const t of slice){this.results[t.id]={status:'unavailable',reason:'本地服务或文件暂不可用',signature:signature(t)};this.completed++;}
     }
     this.save();this.changed();
    }
   }else{
    for(const t of online){
     if(this.stopping||signal.aborted)break;
     let result:Omit<Result,'signature'>={status:'unavailable',reason:'本地服务或文件暂不可用'};
     try{const value=await api<Omit<Result,'signature'>>('/api/metadata-check/'+encodeURIComponent(t.id),undefined,'GET',signal);result=labels[value.status]?value:{status:'unavailable',reason:'检查结果不可用'};}catch{}
     this.results[t.id]={...result,signature:signature(t)};this.completed++;this.changed();
    }
   }
  }finally{this.controller=undefined;this.running=false;this.checkedAt=new Date().toISOString();this.save();this.changed();}
 }
 label(t:MusicTrack){const value=this.state(t);return labels[value.status]+(value.auto?.state==='review'||value.auto?.state==='failed'?' · 未获取':value.auto?.state==='filled'?' · 已自动补全':'');}
 // 逐曲标签的 CSS 状态：缺歌词要醒目，纯音乐与已补齐保持中性。
 labelTone(t:MusicTrack){const status=this.state(t).status;return status==='missing'?'missing':status==='unavailable'||status==='unchecked'?'pending':'';}
 counts(a:MusicAlbum){const counts={present:0,instrumental:0,narration:0,missing:0,unavailable:0,unchecked:0};a.tracks.forEach(t=>counts[this.state(t).status]++);return counts;}
 coverState(a:MusicAlbum):CoverStatus{const states=a.tracks.map(t=>this.state(t).cover?.status||'unknown');return states.includes('present')?'present':states.length&&states.every(s=>s==='missing')?'missing':'unknown';}
 matches(a:MusicAlbum,filter:string){if(filter==='all')return true;const counts=this.counts(a),cover=this.coverState(a);return filter==='cover'?cover==='missing':counts.missing>0;}
 badges(a:MusicAlbum){const counts=this.counts(a),items=[];if(this.coverState(a)==='missing')items.push('<span class="metadata-badge missing">缺封面</span>');if(counts.missing)items.push(`<span class="metadata-badge missing">缺歌词 ${counts.missing}</span>`);if(a.tracks.some(t=>['review','failed'].includes(this.state(t).auto?.state||'')))items.push('<span class="metadata-badge">未获取</span>');return items.join('');}
 tools(filter:string){return `<div class="metadata-review-tools"><button class="primary" data-action="metadata-check" ${this.running?'disabled':''}>开始本地体检</button><button data-action="metadata-stop" ${!this.running?'hidden':''}>${this.stopping?'停止中…':'停止'}</button><select id="metadata-filter" aria-label="资料状态筛选">${[['all','全部专辑'],['cover','缺封面'],['missing','缺歌词']].map(([id,label])=>`<option value="${id}" ${id===filter?'selected':''}>${label}</option>`).join('')}</select><span id="metadata-progress" role="status">${this.progress()}</span><button data-action="audit-mode" class="audit-close">退出体检</button></div>`;} progress(){this.read();return this.running?`${this.stopping?'停止中，当前批次完成后停止 · ':''}本地检查 ${this.completed} / ${this.total}`:this.checkedAt?`上次检查 ${new Date(this.checkedAt).toLocaleString()}${this.stopping?' · 已停止':''}`:'按需核对本地歌词与封面，支持拖入图片或 LRC 补全';}
 private autoDetails(value?:AutoResult){return value?`<section class="metadata-candidates"><h3>多渠道自动检测结果</h3><p>${e(value.reason)}</p>${(value.candidates||[]).slice(0,20).map(c=>`<article><strong>${c.providerName?'['+e(c.providerName)+'] ':''}${e(c.title)} · ${e(c.artists.join(' / '))}</strong><small>${e(c.album)} · ${e(c.duration)} 秒</small><p>${e((c.reasons||[]).join('；'))}</p></article>`).join('')}</section>`:'';}
 details(t:MusicTrack){const value=this.state(t),hasLocal=value.cover?.local==='present'||value.cover?.album==='present'||value.cover?.track==='present',display=(s?:CoverStatus|'not-applicable')=>s==='not-applicable'?'镜像格式不适用':s==='present'?'有':s==='missing'?'无':hasLocal?'未读取（本地已有封面）':'无法判断';return `<h2>${e(t.title)}</h2><p>${e(this.label(t))}</p><p>${e(value.reason||'尚未检查本地文件。')}${value.source?' · '+e(value.source):''}</p><p>音乐文件内嵌图片：${display(value.cover?.embedded)}；歌曲同目录图片：${display(value.cover?.local)}；优先采用：${value.cover?.embedded==='present'?'曲目内嵌图片':value.cover?.local==='present'?'目录图片':'暂无可用封面'}</p><p>只按本地歌词文件判断，不根据曲名、流派或内嵌歌词推测。若此曲为纯音乐，可建立同名 LRC，内容仅为“纯音乐 请欣赏”。已有文件不会被覆盖。</p><div class="metadata-choices"><button data-metadata-choice="instrumental" data-track="${e(t.id)}" ${this.running||t.offline?'disabled':''}>建立纯音乐歌词文件</button><button data-metadata-recheck="${e(t.id)}" ${this.running?'disabled':''}>重新检查此曲</button><button data-info="${e(t.id)}">打开歌曲资料</button></div>`;}
}

