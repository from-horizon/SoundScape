export type RGB = [number, number, number];
export function coverColor(pixels: ArrayLike<number>): RGB | undefined {
 const buckets = new Map<string,{rgb:RGB,count:number,score:number}>();
 for(let i=0;i<pixels.length;i+=4){
  const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
  if(pixels[i+3]<180)continue;
  const hi=Math.max(r,g,b),lo=Math.min(r,g,b),sat=(hi-lo)/Math.max(1,hi),light=(hi+lo)/510;
  if(light<.08||light>.92||sat<.15)continue;
  const key=[r>>5,g>>5,b>>5].join(',');const old=buckets.get(key)||{rgb:[0,0,0] as RGB,count:0,score:0};
  old.count++;old.rgb[0]+=r;old.rgb[1]+=g;old.rgb[2]+=b;old.score+=.5+sat;buckets.set(key,old);
 }
 const best=[...buckets.values()].sort((a,b)=>b.score-a.score)[0];
 return best?.rgb.map(v=>Math.round(v/best.count)) as RGB | undefined;
}
function luminance(rgb: RGB){return rgb.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)}
export function readableAccent(rgb: RGB, dark: boolean): string {
 let color=[...rgb] as RGB; const bg=dark?.019:.9;
 for(let i=0;i<40;i++){
  const l=luminance(color);if((Math.max(l,bg)+.05)/(Math.min(l,bg)+.05)>=4.5)break;
  color=color.map(v=>Math.round(dark?v+(255-v)*.08:v*.92)) as RGB;
 }
 return '#'+color.map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function lineProgress(lines: readonly {time:number,text:string}[], index:number, position:number, duration:number){
 if(index<0||!lines[index]||!Number.isFinite(position))return 0;
 const start=lines[index].time;
 const next=lines.slice(index+1).find(l=>l.time>start)?.time;
 const end=next ?? (duration>start?duration:start+5);
 return Math.max(0,Math.min(1,(position-start)/Math.max(.1,end-start)));
}
