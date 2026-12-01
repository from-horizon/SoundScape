import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {addCassetteDetails,detailBudgets} from './cassette-detail-budget.mjs';
const root=new URL('../',import.meta.url),folder=new URL('public-soundscape/assets/cassettes/',root);
const palette=(name,shell,accent,paper='#E7E9E2')=>({name,shell,accent,paper});
const candidates=[
 palette('钛银','#BCC0BE','#3D4B52'),palette('雾白','#E4E1D4','#48515D'),
 palette('石墨','#30383C','#CFD8D5'),palette('竞速青','#187878','#D6E8E1'),
 palette('藏蓝','#2C4358','#DCE5EA'),palette('橄榄','#63734E','#EAEBDA'),
 palette('暖陶','#9D7258','#EFE1CC'),palette('灰紫','#6C587B','#ECE0EF'),
 palette('琥珀','#B18B46','#F8B808'),palette('朱红','#983F47','#C83838'),
];
const light=(color,amount=.8)=>'#'+[1,3,5].map(n=>Math.round(parseInt(color.slice(n,n+2),16)*(1-amount)+238*amount).toString(16).padStart(2,'0')).join('');
const isDark=color=>[1,3,5].map(n=>parseInt(color.slice(n,n+2),16)).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)<145;
export async function expandCassetteFamilies(h){
 const {frame,r,t,reel,moulding,clearSkeleton,screw}=h;
 const manifest=new URL('src/soundscape/cassette-manifest.json',root),original=JSON.parse(await fs.readFile(manifest,'utf8'));
 const base=original.filter(v=>/^F\d{2}$/.test(v.id)),source=new Map(await Promise.all(base.map(async v=>[v.id,await fs.readFile(new URL(v.file,folder),'utf8')])));
 const groups=[
  {name:'精密金属',base:'F01',existing:['F01','F02'],selected:[palette('雾蓝',light('#2C4358'), '#3D5362'),palette('浅鼠尾草',light('#63734E'),'#445848'),palette('暖砂',light('#B18B46',.65),'#5D5140')]},
  {name:'标准标签',base:'F03',existing:['F03','F04'],selected:[palette('橄榄 · 米白','#3E493B','#87936B','#E7E7D8'),palette('藏蓝 · 白','#253B50','#507D9F','#E2E8E7'),palette('棕黑 · 暖纸','#3D3430','#AD8F70','#E4D8C4')]},
  {name:'椭圆视窗',base:'F05',existing:['F05'],selected:[candidates[2],candidates[4],palette('暖砂 · 黑','#C1B28F','#3E4844'),palette('酒红 · 米白','#77414A','#E3DCD3')]},
  {name:'透明带盘',base:'F06',existing:['F06'],selected:[palette('冰蓝','#3D7894','#697F87'),palette('橄榄透明','#788848','#5F6C4D'),palette('茶褐透明','#9D7258','#796451'),palette('烟灰透明','#58626A','#607078')]},
  {name:'开放卷盘',base:'F10',existing:['F07','F09','F10'],selected:[palette('深海蓝卷盘','#DDE3E2','#2C627C'),palette('石墨卷盘','#DDE3E2','#606C70')]},
  {name:'暗透平板',base:'F08',existing:['F08'],selected:[candidates[2],candidates[4],candidates[3],palette('琥珀暗透','#96703A','#D6B277')]},
  {name:'陶瓷导带',model:'ceramic',existing:[],selected:[palette('瓷白 · 钴蓝','#E9E9E1','#33548C'),palette('暖瓷 · 铜','#E5DDCF','#856447'),palette('薄荷 · 灰','#CDDCD3','#4E6E66'),palette('雾蓝 · 银','#B5C5CF','#38576B'),palette('玄黑 · 白','#323A3D','#DDE3DE')]},
  {name:'透明骨架',model:'skeleton',existing:[],selected:[palette('无色玻璃','#DFE5E3','#768789'),palette('冰蓝玻璃','#50809A','#587C92'),palette('烟灰玻璃','#52606A','#4F6571'),palette('茶晶玻璃','#AA7B47','#927450'),palette('橄榄玻璃','#788848','#62724A')]},
  {name:'纸签索引',model:'index',existing:[],selected:[palette('薄荷 · 白签','#B4CDBF','#516D5C','#EEF0E8'),palette('米白 · 墨签','#DAD8CA','#545C59','#EAE9DF'),palette('雾蓝 · 白签','#A3BCC9','#425F71','#E8ECEB'),palette('浅紫 · 白签','#C4B2CC','#74607E','#EEEBED'),palette('暖砂 · 黑签','#C7B799','#685A47','#343B3D')]},
 ];
 function recolor(id,p){
  const v=base.find(v=>v.id===id);let svg=source.get(id);
  const map=new Map([[v.shell.toUpperCase(),p.shell],[v.accent.toUpperCase(),p.accent]]);
  if(id==='F01')map.set('#343C3D',isDark(p.shell)?'#E3E8E2':'#343C3D');
  if(id==='F03')map.set('#E5E5DB',p.paper);
  if(id==='F05')map.set('#E1E5DF',isDark(p.shell)?'#E1E5DF':'#27393A');
  if(id==='F06')svg=svg.replace('fill-opacity=".12" stroke="#657071"','fill-opacity=".26" stroke="#657071"');
  if(id==='F08'){map.set('#20182B',isDark(p.shell)?'#1A2428':'#20262A');map.set('#B188C8',light(p.shell,.45));map.set('#8E72A8',p.accent);map.set('#C3B7D0','#C9D4CF');}
  return svg.replace(/#[0-9a-fA-F]{6}/g,color=>map.get(color.toUpperCase())||color);
 }
 function newShape(model,id,p){
  const clear=model!=='ceramic',ink=isDark(p.shell)&&!clear?'#DDE5E0':'#34464A';
  let middle='';
  if(model==='ceramic'){
   middle=r(87,130,626,177,'#182328',2,'stroke="#A3B0AC" stroke-width="2"')+r(345,153,110,132,'#8A9A98',0)+Array.from({length:9},(_,i)=>`<path d="M${360+i*10} 154V284" stroke="#C6D0C7" stroke-opacity=".45" stroke-width=".8"/>`).join('')+reel(268,{rad:78,metal:true,accent:p.accent})+reel(532,{rad:78,metal:true,accent:p.accent})+t(89,99,'CERAMIC / TAPE GUIDE',15,isDark(p.shell)?ink:p.accent,'letter-spacing="1.4"')+t(710,100,'46',29,ink,'text-anchor="end"')+t(89,333,'A',19,ink)+t(710,332,'NORMAL / 120 μs',10,ink,'text-anchor="end"');
  }else if(model==='skeleton'){
   middle=clearSkeleton(5)+`<path d="M163 148H637L672 183V260L636 296H164L128 260V183Z" fill="#344A50" fill-opacity=".1" stroke="${p.accent}" stroke-opacity=".65" stroke-width="1.4"/><path d="M155 151H645M155 294H645M76 114H724M95 338H705" stroke="#F7F9F5" stroke-opacity=".75" fill="none" stroke-width="2"/>`+r(333,194,134,52,'none',12,`stroke="${p.accent}" stroke-opacity=".7"`)+Array.from({length:7},(_,i)=>`<path d="M${351+i*16} ${i%2?207:201}V${i%2?233:239}" stroke="${p.accent}" stroke-width="2"/>`).join('')+reel(268,{rad:0,metal:true,accent:p.accent})+reel(532,{rad:0,metal:true,accent:p.accent})+t(92,92,'SC / SKELETON',10,'#566E71','letter-spacing="1.5"')+t(706,329,'90',19,'#566E71','text-anchor="end"');
  }else{
   const pi=isDark(p.paper)?'#E3E8E2':'#30413E';
   middle=clearSkeleton(5)+r(62,77,676,266,p.paper,8,'stroke="#B3C1B8" stroke-width="1"')+r(157,166,486,115,'#253334',57)+reel(268,{rad:0,metal:true,accent:p.accent})+reel(532,{rad:0,metal:true,accent:p.accent})+r(361,195,78,54,p.shell,0)+`<path d="M361 195Q378 222 361 249M439 195Q422 222 439 249" stroke="#253334" stroke-width="14" fill="none"/>`+t(87,109,'SC / INDEX',16,pi,'letter-spacing="2"')+t(710,109,'60',28,pi,'text-anchor="end"')+`<path d="M88 132H710M663 150V321M675 150V321" stroke="${p.accent}" stroke-opacity=".45"/>`+t(88,320,'SIDE A / PERSONAL RECORDINGS',10,pi,'letter-spacing="1.2"')+r(694,162,17,118,p.shell,0)+Array.from({length:9},(_,i)=>`<path d="M${89+i*5} 294V308" stroke="${pi}" stroke-width="${i%3?1:2}"/>`).join('');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500" role="img" aria-label="SOUNDSCAPE ${model} ${id}">${frame(11,p.shell,clear)}<g clip-path="url(#case-inside)">${middle}${moulding(clear,ink)}</g>${[[49,57],[751,57],[49,442],[751,442]].map(([x,y])=>screw(x,y)).join('')}${t(696,450,'SC / '+id,7,ink,'text-anchor="end" letter-spacing="1"')}</svg>\n`;
 }
 const added=[],trials=[],lab=new URL('work/cassette-palette-lab/',root);await fs.mkdir(lab,{recursive:true});let sequence=0;
 for(let groupIndex=0;groupIndex<groups.length;groupIndex++){
  const g=groups[groupIndex];
  for(const id of g.existing)added.push({...base.find(v=>v.id===id),family:g.name});
  for(const p of g.selected){const id='G'+String(++sequence).padStart(2,'0'),file=`cassette-${id}-family-${groupIndex+1}.svg`;let svg=g.model?newShape(g.model,id,p):recolor(g.base,p).replaceAll(`SC / ${g.base}`,`SC / ${id}`);await fs.writeFile(new URL(file,folder),svg);added.push({id,family:g.name,colorway:p.name,file,shell:p.shell,accent:p.accent});}
  // Contact sheets preserve the cross-family palette experiment for review.
  for(let n=0;n<candidates.length;n++){const p=candidates[n],file=`trial-${groupIndex+1}-${n+1}.svg`;await fs.writeFile(new URL(file,lab),g.model?newShape(g.model,'TRIAL',p):recolor(g.base,p));trials.push({family:g.name,colorway:p.name,file});}
 }
 if(added.length!==45||sequence!==35)throw Error('Expected nine groups of five');
 await fs.writeFile(new URL('manifest.json',lab),JSON.stringify(trials,null,2)+'\n');
 const detailBase=new URL('work/cassette-detail-base/',root);await fs.mkdir(detailBase,{recursive:true});
 const detailed=[];
 for(const variant of added){
  const raw=await fs.readFile(new URL(variant.file,folder),'utf8');await fs.writeFile(new URL(variant.id+'.svg',detailBase),raw);
  const svg=addCassetteDetails(raw,variant),hash=createHash('sha256').update(svg).digest('hex').slice(0,8),file=variant.file.replace(/\.svg$/,`-${hash}.svg`);
  await fs.writeFile(new URL(file,folder),svg);detailed.push({...variant,file});
 }
 const retained=new Set(detailed.map(v=>v.file));
 for(const file of new Set([...original.filter(v=>!/^[A-E]0[1-4]$/.test(v.id)),...added].map(v=>v.file))){if(!retained.has(file)&&/^cassette-[FG]\d{2}-[a-z0-9-]+\.svg$/.test(file))await fs.unlink(new URL(file,folder)).catch(error=>{if(error.code!=='ENOENT')throw error;});}
 await fs.writeFile(new URL('budgets.json',detailBase),JSON.stringify(detailBudgets.map(b=>({...b,scales:['large','medium','medium','small','small']})),null,2)+'\n');
 await fs.writeFile(manifest,JSON.stringify([...original.filter(v=>/^[A-E]0[1-4]$/.test(v.id)),...detailed],null,2)+'\n');
 console.log('Expanded to nine shape families × five editions: 45 study skins + 20 unchanged originals. Palette lab: 90 cross-family trials.');
}
