import nightIconSvg from "./brand-icon-night.svg?raw";
import type { RGB } from "./color-lyrics";
import { DEFAULT_BRAND_RGB, NIGHT_BRAND_RGB } from "./theme";
export { NIGHT_BRAND_RGB } from "./theme";
import { tintBrand, tintNightBrand } from "./brand-color";
export class AdaptiveBrandIcon {
 private original: string;
 private pixels?: ImageData;
 private nightPixels?: ImageData;
 private nightOriginal=nightIconSvg.match(/href="([^"]+)"/)![1];
 private ready: Promise<void>;
 private request=0;
 private lastKey="";
 private cache=new Map<string,string>();
 private svg: SVGSVGElement;
 constructor(svg: SVGSVGElement){
  this.svg=svg;
  this.original=svg.querySelector("image")!.getAttribute("href")!;
  const load=(url:string,night:boolean)=>new Promise<void>(resolve=>{
   const img=new Image();img.onload=()=>{
    const canvas=document.createElement("canvas");canvas.width=128;canvas.height=128;
    const ctx=canvas.getContext("2d",{willReadFrequently:true})!;ctx.drawImage(img,0,0,128,128);
    const pixels=ctx.getImageData(0,0,128,128);
    if(night)this.nightPixels=pixels;else this.pixels=pixels;resolve();
   };img.onerror=()=>resolve();img.src=url;
  });
  this.ready=Promise.all([load(this.original,false),load(this.nightOriginal,true)]).then(()=>{});
 }
 async update(album: RGB|undefined,dark: boolean){
  const target=album || (dark?NIGHT_BRAND_RGB:DEFAULT_BRAND_RGB);
  const key=!album?(dark?"night-original":"original"):`${dark}:${target.join(',')}`;
  if(this.lastKey===key)return;this.lastKey=key;
  const request=++this.request;await this.ready;if(request!==this.request)return;
  let href=dark?this.nightOriginal:this.original;
  const pixels=dark?this.nightPixels:this.pixels;
  if(album && pixels){
   href=this.cache.get(key)||"";
   if(!href){
    const canvas=document.createElement("canvas");canvas.width=pixels.width;canvas.height=pixels.height;
    const ctx=canvas.getContext("2d")!;const data=ctx.createImageData(canvas.width,canvas.height);
    data.data.set(dark?tintNightBrand(pixels.data,target):tintBrand(pixels.data,target,false));ctx.putImageData(data,0,0);href=canvas.toDataURL();
    if(this.cache.size>=32)this.cache.delete(this.cache.keys().next().value!);this.cache.set(key,href);
   }
  }
  const previous=this.svg.querySelector("image")!;
  this.svg.querySelectorAll("image:not(:first-of-type)").forEach(n=>n.remove());
  previous.style.opacity="1";
  const current=previous.cloneNode(true) as SVGImageElement;current.setAttribute("href",href);current.style.opacity="0";
  this.svg.append(current);this.svg.dataset.palette=key;
  requestAnimationFrame(()=>{if(request===this.request)current.style.opacity="1";});
  setTimeout(()=>{if(request===this.request)previous.remove();},300);
 }
}
