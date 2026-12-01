import type { RGB } from "./color-lyrics";
function hsl([r,g,b]: RGB): [number,number,number] {
 r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,l=(max+min)/2;
 if(!d)return [0,0,l];
 const h=max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4;
 return [h/6,d/(1-Math.abs(2*l-1)),l];
}
function rgb(h:number,s:number,l:number): RGB {
 const c=(1-Math.abs(2*l-1))*s,x=c*(1-Math.abs((h*6)%2-1)),m=l-c/2;
 const a=h<1/6?[c,x,0]:h<2/6?[x,c,0]:h<3/6?[0,c,x]:h<4/6?[0,x,c]:h<5/6?[x,0,c]:[c,0,x];
 return a.map(v=>Math.round((v+m)*255)) as RGB;
}
/** Recolor chromatic materials, preserve neutral hardware and alpha; adapt luminance at night. */
export function tintBrand(source: Uint8ClampedArray, target: RGB, dark: boolean): Uint8ClampedArray {
 if(dark)return tintNightBrand(source,target);
 const result=new Uint8ClampedArray(source),[h,s]=hsl(target);
 for(let i=0;i<source.length;i+=4){
  if(!source[i+3])continue;
  const [,sat,light]=hsl([source[i],source[i+1],source[i+2]]);
  const materialSat=sat<.025?0:Math.min(.94,sat*Math.max(.4,Math.min(1.3,s*1.8)));
  const [r,g,b]=rgb(h,materialSat,light);
  result[i]=r;result[i+1]=g;result[i+2]=b;
 }
 return result;
}
function linear(value:number){const v=value/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}
export function pixelLuminance(r:number,g:number,b:number){return linear(r)*.2126+linear(g)*.7152+linear(b)*.0722;}
/** Preserve the dedicated night artwork's per-pixel luminance envelope when changing hue. */
export function tintNightBrand(source:Uint8ClampedArray,target:RGB){
 const result=tintBrand(source,target,false);
 for(let i=0;i<result.length;i+=4){
  if(!source[i+3])continue;
  const ceiling=pixelLuminance(source[i],source[i+1],source[i+2]);
  const actual=pixelLuminance(result[i],result[i+1],result[i+2]);
  if(actual>ceiling){
   const scale=ceiling/actual;
   for(let c=0;c<3;c++){const v=linear(result[i+c])*scale;result[i+c]=Math.floor(255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055));}
  }
 }
 return result;
}
