import type {MusicTrack} from '../music-types';
import {api,escape as e,time} from './service';
import {bestCandidate} from './best-candidate';
type Candidate={mid:string;provider?:string;providerName?:string;title:string;artists:string[];album:string;duration:number;reasons?:string[]};
type Review={state(t:MusicTrack):{auto?:{candidates?:Candidate[];reason?:string};status:string;cover?:{status:string}};record(t:MusicTrack,result:unknown):void};
export function renderBulkMetadataReview(host:HTMLElement,tracks:MusicTrack[],review:Review,albumTitle:(id:string)=>string,saved:()=>Promise<void>){
 const drafts=new Map(tracks.map(t=>[t.id,{track:t,candidates:review.state(t).auto?.candidates||[],selected:'',message:'',done:false}]));
 const live=()=>host.isConnected&&host.closest('dialog')?.open!==false;
 let page=0,busy=false,token=0;const size=20;
 host.innerHTML='<p>集中核对待处理歌曲；每行直接选择版本，也可跳过。默认仅获取歌词，不改变封面。分页仅供浏览，搜索、最佳选择和提交均处理全部待处理项。</p><div class="bulk-review-tools"><select id="bulk-source" aria-label="批量核对来源"><option value="auto">自动来源</option><option value="qq">QQ 音乐</option><option value="netease">网易云音乐</option></select><select id="bulk-fields" aria-label="批量获取类型"><option value="lyrics">仅歌词</option><option value="cover">仅封面</option></select><button id="bulk-stop" hidden>停止</button><button id="bulk-network">网络检测</button><button id="bulk-search">搜索全部候选</button><button id="bulk-first">自动采用最佳候选</button><button id="bulk-clear">清空全部选择</button></div><p id="bulk-status" role="status"></p><div id="bulk-rows"></div><div class="bulk-review-footer"><button id="bulk-prev">上一页</button><span id="bulk-page"></span><button id="bulk-next">下一页</button><button class="primary" id="bulk-apply">确认并获取全部所选歌曲</button></div>';
 const $=<T extends HTMLElement=HTMLElement>(s:string)=>host.querySelector<T>(s)!;
 const list=()=>[...drafts.values()].filter(d=>!d.done),current=()=>list().slice(page*size,(page+1)*size);
 const key=(c:Candidate)=>(c.provider|| (c.mid.startsWith('ne:')?'netease':'qq'))+'|'+c.mid;
 const lock=(value:boolean)=>{busy=value;host.querySelectorAll<HTMLButtonElement|HTMLSelectElement>('button,select').forEach(n=>n.disabled=value);const stop=$<HTMLButtonElement>('#bulk-stop');stop.hidden=!value;stop.disabled=!value;if(!value)navigation();};
 function navigation(){const count=list().length;$('#bulk-page').textContent=count?`${page+1} / ${Math.ceil(count/size)} 页 · 待处理 ${count} 首`:'全部核对完成';$<HTMLButtonElement>('#bulk-prev').disabled=busy||page===0;$<HTMLButtonElement>('#bulk-next').disabled=busy||(page+1)*size>=count;$<HTMLButtonElement>('#bulk-apply').disabled=busy||!list().some(d=>d.selected);}
 function draw(){page=Math.min(page,Math.max(0,Math.ceil(list().length/size)-1));$('#bulk-rows').innerHTML=current().map(d=>{
  const t=d.track;return `<article class="bulk-review-row" data-bulk-row="${e(t.id)}"><div><strong>${e(t.title)} · ${e(t.artist)}</strong><small>${e(albumTitle(t.id))} · ${time(t.duration)}</small><small>${e(d.message||review.state(t).auto?.reason||'请选择版本，或保持跳过')}</small></div><select aria-label="为 ${e(t.title)} 核对版本" data-bulk-select="${e(t.id)}"><option value="">跳过，不获取</option>${d.candidates.map(c=>`<option value="${e(key(c))}" ${key(c)===d.selected?'selected':''}>${e(c.providerName||c.provider||'QQ')} · ${e(c.title)} / ${e(c.artists.join(' / '))} / ${e(c.album)} / ${time(c.duration)}${t.duration>0&&c.duration>0?' · 差 '+Math.abs(t.duration-c.duration).toFixed(1)+' 秒':''}</option>`).join('')}</select><p data-bulk-difference="${e(t.id)}"></p></article>`;
 }).join('')||'<p>暂无待核对歌曲；可先在专辑页进行自动检测。</p>';for(const d of current())difference(d.track.id);navigation();}
 function difference(id:string){const d=drafts.get(id)!,c=d.candidates.find(c=>key(c)===d.selected),node=host.querySelector<HTMLElement>(`[data-bulk-difference="${CSS.escape(id)}"]`);if(node)node.textContent=c?`${c.title} · ${c.artists.join(' / ')} · ${c.album} · ${time(c.duration)}；${(c.reasons||[]).join('；')}`:'';}
 host.addEventListener('change',ev=>{const n=ev.target as HTMLSelectElement;if(n.dataset.bulkSelect){drafts.get(n.dataset.bulkSelect)!.selected=n.value;difference(n.dataset.bulkSelect);navigation();}});
 $('#bulk-prev').onclick=()=>{if(!busy){page--;draw();}};$('#bulk-next').onclick=()=>{if(!busy){page++;draw();}};
 $('#bulk-stop').onclick=()=>{token++;$<HTMLButtonElement>('#bulk-stop').disabled=true;$('#bulk-status').textContent='当前项完成后停止，尚未处理的歌曲会保留。';};
 $('#bulk-clear').onclick=()=>{list().forEach(d=>d.selected='');draw();};
 $('#bulk-first').onclick=()=>{list().forEach(d=>{const best=bestCandidate(d.track,albumTitle(d.track.id),d.candidates);d.selected=best?key(best):'';});draw();$('#bulk-status').textContent='已为全部待处理歌曲采用综合误差最小的候选（歌名、完整歌手、时长、专辑及版本）；请确认后提交，尚未获取文件。';};
 $('#bulk-network').onclick=async()=>{if(busy)return;lock(true);$('#bulk-status').textContent='正在检测代理及音乐来源…';try{const r=await api<{proxyMode:string;proxyEnabled:boolean;checks:Array<{source:string;ok:boolean;candidates?:number;error?:string}>}>('/api/metadata-network');$('#bulk-status').textContent=(r.proxyEnabled?'已启用应用 HTTP 代理':'未启用应用 HTTP 代理（全局 VPN 路由仍可能生效）')+' · '+r.proxyMode+'；'+r.checks.map(c=>c.source+': '+(c.ok?'可用，'+c.candidates+' 个候选':c.error)).join('；');}catch(error){$('#bulk-status').textContent=(error as Error).message;}finally{lock(false);}};
 $('#bulk-search').onclick=async()=>{if(busy)return;lock(true);const generation=++token,rows=list();let count=0;try{for(const d of rows){if(!live()||generation!==token)break;try{const r=await api<{candidates:Candidate[]}>('/api/qq/search/'+d.track.id,{provider:$<HTMLSelectElement>('#bulk-source').value});d.candidates=r.candidates;d.selected='';d.message=r.candidates.length?'候选已更新，请选择版本':'未找到候选，可更换来源后再搜';}catch(error){d.message=(error as Error).message;}$('#bulk-status').textContent=`已搜索 ${++count} / ${rows.length} 首`;}}finally{if(host.isConnected){draw();lock(false);}}};
 $('#bulk-apply').onclick=async()=>{if(busy)return;const fields=$<HTMLSelectElement>('#bulk-fields').value,chosen=list().filter(d=>d.selected);if(!chosen.length)return;lock(true);const generation=++token;let success=0,failed=0;try{for(const d of chosen){if(!live()||generation!==token)break;const candidate=d.candidates.find(c=>key(c)===d.selected);if(!candidate)continue;try{
    const provider=candidate.provider||(candidate.mid.startsWith('ne:')?'netease':'qq');
    const value=await api<{result:{errors?:string[]};checked:unknown;fallback:boolean}>('/api/metadata-confirm/'+d.track.id,{candidate:{...candidate,provider},fields,fallback:$<HTMLSelectElement>('#bulk-source').value==='auto'});
    const checked=value.checked;
    if(value.result.errors?.length)throw Error(value.result.errors.join('；'));
    review.record(d.track,checked);
    d.done=true;d.candidates=[];d.selected='';d.message='';success++;
   }catch(error){d.message=(error as Error).message;failed++;}$('#bulk-status').textContent=`成功 ${success} · 失败 ${failed} / 已选 ${chosen.length}`;}
   await saved();
  }finally{if(host.isConnected){draw();lock(false);$('#bulk-status').textContent=`本次成功 ${success} 首，失败 ${failed} 首；跳过项及失败项均保留。`;}}};
 draw();
}
