/** Fade against the same 460ms selection-text transition; stale loads cannot win. */
export class ArchiveArtwork {
 private layer:HTMLDivElement;
 private image:HTMLImageElement;
 private revision=0;
 private key='';
 constructor(host:HTMLElement){this.layer=document.createElement('div');this.layer.className='archive-artwork';this.layer.setAttribute('aria-hidden','true');this.image=document.createElement('img');this.image.alt='';this.layer.append(this.image);host.prepend(this.layer)}
 update(id:string,uri:string|undefined,animated:boolean,reduced:boolean){
  const key=JSON.stringify([id,uri]);if(key===this.key)return;this.key=key;const revision=++this.revision;
  this.layer.dataset.targetAlbum=id;this.layer.style.transition=reduced?'none':'opacity 160ms ease';this.layer.style.opacity='0';
  if(!uri){this.image.removeAttribute('src');delete this.layer.dataset.albumId;return}
  const probe=new Image();probe.decoding='async';const delay=new Promise(resolve=>setTimeout(resolve,animated&&!reduced?160:0));
  probe.onload=()=>{void delay.then(()=>{if(revision!==this.revision)return;this.image.src=uri;this.layer.dataset.albumId=id;this.layer.style.transition=reduced?'none':'opacity 300ms ease';requestAnimationFrame(()=>{if(revision===this.revision)this.layer.style.opacity='1'})})};
  probe.onerror=()=>{if(revision===this.revision){this.image.removeAttribute('src');delete this.layer.dataset.albumId}};
  probe.src=uri;
 }
}
