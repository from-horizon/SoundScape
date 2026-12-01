import { prerenderOverscan } from './viewport-layout';
import type { MusicBootOptions } from './music-boot';
import { bootMotion } from './boot-motion';
import { bootPlaybackRate, bootAlbumCaption, BOOT_END_TIME } from './boot-playback';

/** Media-only opening. No renderer, scene, composer or GL context is created. */
export class PrerenderBoot {
  readonly root=document.createElement('section');
  private video=document.createElement('video');
  private message=document.createElement('p');
  private skipButton=document.createElement('button');
  private graphics=document.createElement('div');
  private caption=document.createElement('div');
  private callout=document.createElement('section');
  private handoff=document.createElement('img');
  private resize:ResizeObserver;
  private handoffTheme:string;
  private expectedDuration=0;
  private revision=0;
  private running=false;
  private startedAt=0;
  private lastMediaTime=0;
  private lastProgressAt=0;
  private siblings:{node:HTMLElement;inert:boolean;visibility:string}[]=[];
  private opener:HTMLElement|null=null;
  constructor(private parent:HTMLElement,private options:MusicBootOptions,private theme:()=>string){
    this.root.className='music-boot-overlay prerender-boot';this.root.hidden=true;
    this.handoff.id='boot-handoff-still';this.handoff.alt='';this.handoff.setAttribute('aria-hidden','true');
    Object.assign(this.handoff.style,{position:'absolute',inset:'0',width:'100%',height:'100%',objectFit:'contain',pointerEvents:'none',zIndex:'0',visibility:'hidden'});
    // Start decoding the archive pose before the opening can be skipped.
    this.handoffTheme=this.theme();this.handoff.src=`/prerender/${this.handoffTheme}-2560x1334/archive-still.png`;parent.prepend(this.handoff);
    this.root.dataset.mode='boot';
    this.root.setAttribute('role','dialog');this.root.setAttribute('aria-modal','true');this.root.setAttribute('aria-label','完整开场');
    this.video.playbackRate=bootPlaybackRate(0);this.video.defaultPlaybackRate=bootPlaybackRate(0);this.video.muted=true;this.video.playsInline=true;this.video.preload='auto';
    Object.assign(this.video.style,{position:'absolute',inset:'0',width:'100%',height:'100%',objectFit:'contain'});
    this.message.setAttribute('role','status');Object.assign(this.message.style,{position:'absolute',left:'5%',bottom:'10%'});
    this.skipButton.type='button';this.skipButton.className='music-boot-skip';this.skipButton.textContent='跳过进场 ↗';
    this.caption.className='cinema-caption';
    this.callout.className='archive-ui';this.callout.inert=true;this.callout.setAttribute('aria-hidden','true');
    this.callout.innerHTML='<div class="archive-callout"><div class="eyebrow">MUSIC ARCHIVE</div><div class="file-title"></div><div class="callout-rule"><i></i></div><div class="file-summary"><span></span><span></span></div></div>';
    Object.assign(this.graphics.style,{position:'absolute',left:'50%',top:'50%',width:'1920px',height:'1000.5px',transformOrigin:'0 0',pointerEvents:'none'});
    this.graphics.append(this.callout,this.caption);
    this.resize=new ResizeObserver(()=>this.fitGraphics());this.resize.observe(parent);
    this.skipButton.onclick=()=>this.skip();this.root.append(this.video,this.graphics,this.message,this.skipButton);parent.append(this.root);
    this.root.onkeydown=e=>{e.stopPropagation();if(['Escape','Enter'].includes(e.key)){e.preventDefault();this.skip()}else if(e.key==='Tab'){e.preventDefault();this.skipButton.focus()}};
  }
  get active(){return this.running}
  start(now=performance.now()/1000,forceMotion=false){
    const revision=++this.revision;
    if(!this.running){this.opener=document.activeElement instanceof HTMLElement?document.activeElement:null;this.siblings=[...this.parent.children].filter((n):n is HTMLElement=>n instanceof HTMLElement&&n!==this.root).map(node=>({node,inert:node.inert,visibility:node.style.visibility}));}
    this.running=true;this.startedAt=this.lastProgressAt=now;this.lastMediaTime=0;this.options.onStart?.();
    if(this.handoffTheme!==this.theme()){this.handoffTheme=this.theme();this.handoff.src=`/prerender/${this.handoffTheme}-2560x1334/archive-still.png`;}
    this.fitGraphics();this.caption.textContent='';this.callout.style.opacity='0';
    for(const {node} of this.siblings){node.inert=true;node.style.visibility='hidden'}
    this.parent.dataset.musicBoot='running';this.root.hidden=false;delete this.root.dataset.mediaError;this.message.textContent='正在准备完整开场…';this.skipButton.focus();
    const reduced=typeof this.options.reduced==='function'?this.options.reduced():this.options.reduced;
    if(reduced&&!forceMotion){this.skip();return}
    this.video.pause();this.video.removeAttribute('src');this.video.load();
    const theme=this.theme(),source=`/prerender/${theme}-2560x1334/boot.mp4`;
    const current=()=>this.running&&revision===this.revision;
    this.video.onloadeddata=()=>{if(!current())return;this.video.playbackRate=bootPlaybackRate(this.video.currentTime);if(Math.abs(this.video.duration-this.expectedDuration)>.1){this.fail('开场长度不匹配，可跳过继续使用音乐库。');return}this.message.textContent='';void this.video.play().catch(()=>{if(current())this.fail('开场无法播放，可跳过继续使用音乐库。')})};
    this.video.onerror=()=>{if(current())this.fail('完整开场素材不可用，可跳过继续使用音乐库。')};
    // ended is only a hint. Completion also requires the active generation and endpoint.
    this.video.onended=()=>{if(current()&&this.video.duration>0&&Math.abs(this.video.duration-BOOT_END_TIME)<.1&&this.video.currentTime>=this.video.duration-.12)this.finish('complete')};
    void fetch(source+'.json').then(async response=>{
      if(!response.ok)throw Error('missing Boot manifest');
      const manifest=await response.json();
      if(manifest.theme!==theme||manifest.version!=='optical-disc-v3'||manifest.action!=='boot-to-archive'||manifest.width!==2560||manifest.height!==1334||Math.abs(manifest.duration-BOOT_END_TIME)>.1)throw Error('Boot manifest mismatch');
      if(current()){this.expectedDuration=manifest.duration;this.video.src=source;}
    }).catch(()=>{if(current())this.fail('完整开场素材或版本不匹配，可跳过继续使用音乐库。')});
  }
  replay(now=performance.now()/1000){this.start(now,true)}
  skip(){if(this.running)this.finish('skip')}
  update(now:number):undefined{
    if(!this.running)return;
    const t=this.video.currentTime,album=this.options.album?.(),step=bootMotion(t).step;
    const rate=bootPlaybackRate(t);if(this.video.playbackRate!==rate)this.video.playbackRate=rate;
    const phase=t>=25.68?'select':t>=22?'array':step;
    if(this.root.dataset.boot!==phase)this.root.dataset.boot=phase;
    this.callout.style.opacity=t>=22&&t<28.3?'1':'0';
    const {title,artist:artistText}=bootAlbumCaption(t,album);
    const titleNode=this.callout.querySelector('.file-title')!;
    if(titleNode.textContent!==title)titleNode.textContent=title;
    const artist=this.callout.querySelector('.file-summary span')!;
    if(artist.textContent!==artistText)artist.textContent=artistText;
    if(album?.id)this.callout.dataset.albumId=album.id;
    if(this.video.currentTime>this.lastMediaTime+.01){this.lastMediaTime=this.video.currentTime;this.lastProgressAt=now;}
    if(this.video.duration>0&&Math.abs(this.video.duration-BOOT_END_TIME)<.1&&this.video.currentTime>=this.video.duration-1/120&&!this.video.seeking){this.finish('complete');return}
    if(now-this.lastProgressAt>8||now-this.startedAt>55)this.fail('开场加载停滞，可跳过继续使用音乐库。');
  }
  private fail(message:string){this.video.pause();this.message.textContent=message;this.root.dataset.mediaError='true'}
  private finish(reason:'complete'|'skip'){
    this.revision++;this.running=false;this.video.pause();this.video.onloadeddata=this.video.onerror=this.video.onended=null;
    this.root.hidden=true;delete this.root.dataset.mediaError;
    for(const {node,inert,visibility}of this.siblings){node.inert=inert;node.style.visibility=visibility}this.siblings=[];
    this.parent.dataset.musicBoot='done';this.options.onComplete?.(reason);this.options.onReady?.();
    this.handoff.style.visibility='visible';
    if(this.opener?.isConnected&&!this.opener.closest('[inert],[hidden]'))this.opener.focus({preventScroll:true});
  }
  private fitGraphics(){const overscan=prerenderOverscan(this.parent.clientWidth);this.video.style.transform=this.handoff.style.transform=`scale(${overscan})`;const scale=Math.min(this.parent.clientWidth/1920,this.parent.clientHeight/1000.5);this.graphics.style.transform=`translate(${-960*scale}px,${-500.25*scale}px) scale(${scale})`}
  releaseHandoff(){this.handoff.style.visibility='hidden'}
  dispose(){if(this.running)this.finish('skip');this.resize.disconnect();this.handoff.remove();this.root.remove()}
}
