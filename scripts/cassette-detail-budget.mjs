// Each shape receives exactly five feature additions: 1 large, 2 medium, 2 small.
// Reference numbers refer to the user's original 22 image attachments.
export const detailBudgets=[
 {family:'精密金属',references:[7],features:['磁头台座阶梯倒角','左轴套金属环','右轴套金属环','左上螺丝沉孔','观察槽对位刻度']},
 {family:'标准标签',references:[8,4],features:['纸标压贴边缘','观察窗压框','磁头区双轨线','纸标右上切角','A面方向箭头']},
 {family:'椭圆视窗',references:[6,10],features:['椭圆观察窗金属倒角','顶盖接缝','右侧锁边','状态指示灯','小型孔阵列']},
 {family:'透明带盘',references:[1],features:['左盘磁带绕层','右盘磁带绕层','上沿注塑横梁','左导带轮轴销','右导带轮轴销']},
 {family:'开放卷盘',references:[22,2,19],features:['透明壳周圈阶梯','左卷盘切削面','右卷盘切削面','左盘对位刻痕','右盘制式微印']},
 {family:'暗透平板',references:[12],features:['暗色面板缎纹','下沿磁头座折边','中央观察槽压框','左导带轮轴销','右导带轮轴销']},
 {family:'陶瓷导带',references:[9],features:['陶瓷开窗阶梯','左盘陶瓷孔轮','右盘陶瓷孔轮','左上螺丝沉孔','右上螺丝沉孔']},
 {family:'透明骨架',references:[16],features:['透明壳双层侧壁','磁头座加强边','观察窗定位支架','左导带轮轴销','右导带轮轴销']},
 {family:'纸签索引',references:[11,14],features:['纸签厚度与压边','椭圆开窗纸层切边','右侧窄索引框','条码序列微印','裁切对位标记']},
];
const rect=(x,y,w,h,fill='none',rx=2,attrs='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" ${attrs}/>`;
const feature=(scale,index,name,body)=>`<g data-detail-scale="${scale}" data-detail-index="${index}" data-detail-name="${name}">${body}</g>`;
const pin=(x,y)=>`<circle cx="${x}" cy="${y}" r="7" fill="url(#dt-steel)" stroke="#3F4D50" stroke-opacity=".6" stroke-width="1"/><circle cx="${x}" cy="${y}" r="3" fill="#5A6768"/><path d="M${x-3} ${y-3}L${x+3} ${y-1}" stroke="#F6F8F2" stroke-opacity=".9"/>`;
const counterbore=(x,y)=>`<circle cx="${x}" cy="${y}" r="16.5" fill="none" stroke="#223235" stroke-opacity=".3" stroke-width="2.2"/><path d="M${x-12} ${y-10}A16 16 0 0 1 ${x+13} ${y-8}" stroke="#F6F9F2" stroke-opacity=".8" stroke-width="1.3" fill="none"/>`;
const bezel=x=>`<circle cx="${x}" cy="220" r="48.5" fill="none" stroke="#3A4446" stroke-opacity=".45" stroke-width="3"/><circle cx="${x}" cy="220" r="47" fill="none" stroke="url(#dt-steel)" stroke-width="2.1"/><path d="M${x-33} 186A47 47 0 0 1 ${x+35} 188" fill="none" stroke="#F4F6EE" stroke-opacity=".7" stroke-width=".7"/>`;
const platform=()=>`<path d="M187 354H613L647 450H153ZM198 368H602L626 439H174Z" fill="url(#dt-edge)" fill-rule="evenodd"/><path d="M198 366H602M175 440H625" fill="none" stroke="#F7F8EF" stroke-opacity=".6" stroke-width="1.2"/>`;
const caseStep=()=>`<path d="M37 94V78H71V50H108V66H692V50H729V78H763V94M37 375V420H72V449H126V432H674V449H728V420H763V375" fill="none" stroke="url(#dt-glass)" stroke-width="6" stroke-linejoin="round"/><path d="M41 96V82H76V55H102V72H698V55H724V82H759V96M41 371V416H78V443H120V427H680V443H722V416H759V371" fill="none" stroke="#45595C" stroke-opacity=".3" stroke-width="1.1"/>`;
const maskCircles=(x,rad)=>Array.from({length:18},(_,i)=>`<circle cx="${x}" cy="220" r="${rad-i*3.7}" fill="none" stroke="${i%2?'#9DA6A2':'#111B1E'}" stroke-opacity="${i%2?'.23':'.45'}" stroke-width="${i%2?'.65':'.9'}"/>`).filter((_,i)=>rad-i*3.7>49).join('');
function cutouts(x,stroke){return [0,120,240].map(angle=>`<path d="M${x-23} 137Q${x} 131 ${x+23} 137L${x+18} 166Q${x} 160 ${x-18} 166Z" fill="none" stroke="${stroke}" stroke-width="1" transform="rotate(${angle} ${x} 220)"/>`).join('');}
function machined(x){return `<defs><mask id="dt-disc-${x}"><circle cx="${x}" cy="220" r="104" fill="#FFF"/><circle cx="${x}" cy="220" r="50" fill="#000"/>${[0,120,240].map(a=>`<path d="M${x-25} 135Q${x} 129 ${x+25} 135L${x+20} 169Q${x} 162 ${x-20} 169Z" fill="#000" transform="rotate(${a} ${x} 220)"/>`).join('')}</mask></defs><g mask="url(#dt-disc-${x})">${Array.from({length:23},(_,i)=>`<circle cx="${x}" cy="220" r="${52+i*2.2}" fill="none" stroke="${i%2?'#FFFFFF':'#17262A'}" stroke-opacity="${i%2?'.22':'.12'}" stroke-width=".6"/>`).join('')}</g>${cutouts(x,'#152126')}${[0,120,240].map(a=>`<path d="M${x-20} 137Q${x} 134 ${x+19} 138" stroke="#F3F6EC" stroke-opacity=".65" stroke-width="1" fill="none" transform="rotate(${a} ${x} 220)"/>`).join('')}`;}
function ceramicWheel(x){return `<circle cx="${x}" cy="220" r="76" fill="url(#dt-steel)" stroke="#727F7C" stroke-width="1"/><circle cx="${x}" cy="220" r="46" fill="#1D292C"/>${Array.from({length:12},(_,i)=>{const a=i*Math.PI/6;return `<circle cx="${(x+60*Math.cos(a)).toFixed(2)}" cy="${(220+60*Math.sin(a)).toFixed(2)}" r="8.7" fill="#263438" stroke="#E5ECE0" stroke-opacity=".55" stroke-width="1"/>`}).join('')}<circle cx="${x}" cy="220" r="74" fill="none" stroke="#EFF4E9" stroke-opacity=".65" stroke-width=".9"/>`;}
const defs=`<defs><linearGradient id="dt-steel" x2="1" y2="1"><stop stop-color="#3E5158"/><stop offset=".25" stop-color="#EEF2E7"/><stop offset=".48" stop-color="#8E9B9C"/><stop offset=".7" stop-color="#FAF9EB"/><stop offset="1" stop-color="#52646B"/></linearGradient><linearGradient id="dt-edge" x2="0" y2="1"><stop stop-color="#FCFDF1" stop-opacity=".8"/><stop offset=".25" stop-color="#CBD2CA" stop-opacity=".32"/><stop offset="1" stop-color="#26373B" stop-opacity=".32"/></linearGradient><linearGradient id="dt-glass" x2="1" y2=".8"><stop stop-color="#FFFFFF" stop-opacity=".85"/><stop offset=".27" stop-color="#71888E" stop-opacity=".3"/><stop offset=".62" stop-color="#F7FCF3" stop-opacity=".7"/><stop offset="1" stop-color="#607D84" stop-opacity=".3"/></linearGradient><pattern id="dt-satin" width="2" height="4" patternUnits="userSpaceOnUse"><path d="M0 .5H2" stroke="#EEE9F4" stroke-opacity=".13" stroke-width=".6"/></pattern></defs>`;
export function addCassetteDetails(svg,variant){
 const budget=detailBudgets.find(b=>b.family===variant.family);if(!budget)throw Error('Unknown detail family '+variant.family);
 if(svg.includes('data-detail-scale='))throw Error('Details must be applied to the clean base exactly once');
 const parts=[];let n=0;
 const add=(scale,body,slot)=>parts.push({body:feature(scale,++n,budget.features[n-1],body),slot});
 const paperDark=variant.id==='G35',paperInk=paperDark?'#D8E1D8':'#4A5D56';
 switch(variant.family){
 case '精密金属':
  add('large',platform());add('medium',bezel(268),'left');add('medium',bezel(532),'right');add('small',counterbore(49,57));add('small',`<path d="M379 193H421M383 190V196M400 188V197M417 190V196" stroke="#55645E" stroke-opacity=".55" fill="none" stroke-width=".8"/>`);break;
 case '标准标签':{
  const orange=variant.id==='F04',x=orange?72:68,y=orange?77:75,w=orange?656:664,ht=orange?266:258;
  add('large',rect(x+.5,y+.5,w-1,ht-1,'none',5,'stroke="#273733" stroke-opacity=".3" stroke-width="2"')+`<path d="M${x+5} ${y+2}H${x+w-7}M${x+2} ${y+5}V${y+ht-6}" fill="none" stroke="#FFFFF2" stroke-opacity=".8"/>`);
  add('medium',rect(orange?174:172,orange?171:156,orange?453:456,orange?104:134,'none',8,'stroke="url(#dt-edge)" stroke-width="3"'));
  add('medium',`<path d="M218 370H582M220 375H580" stroke="#A6B2A4" stroke-opacity=".48" fill="none" stroke-width="1.1"/>`);
  add('small',`<path d="M${x+w-17} ${y+3}L${x+w-3} ${y+17}V${y+3}Z" fill="#A8B4A8" fill-opacity=".4"/><path d="M${x+w-17} ${y+3}L${x+w-3} ${y+17}" stroke="#F9F9EC" stroke-width=".8"/>`);
  add('small',`<path d="M94 271H110V267L120 274L110 281V277H94Z" fill="${orange?'#21332E':'#E0E8DC'}" fill-opacity=".7"/>`);break;}
 case '椭圆视窗':
  add('large',rect(164,125,472,193,'none',96,'stroke="url(#dt-steel)" stroke-opacity=".7" stroke-width="6"')+rect(169,130,462,183,'none',91,'stroke="#091E22" stroke-opacity=".65" stroke-width="1.4"'));
  add('medium',`<path d="M73 65H727M73 68H727" stroke="#152B2B" stroke-opacity=".4" fill="none" stroke-width="1"/><path d="M76 64H724" stroke="#EAF5E7" stroke-opacity=".4"/>`);
  add('medium',rect(739,120,11,222,'url(#dt-edge)',3,'stroke="#284344" stroke-opacity=".4"')+`<path d="M740 307H748M740 313H748M740 319H748" stroke="#153D3E" stroke-opacity=".6"/>`);
  add('small',`<circle cx="690" cy="105" r="6" fill="#253539" stroke="#CEDDD6" stroke-width="1.1"/><circle cx="690" cy="105" r="3.4" fill="#A44F3A"/><circle cx="689" cy="103.5" r="1.1" fill="#F2B1A0"/>`);
  add('small',Array.from({length:9},(_,i)=>`<circle cx="${91+(i%3)*5}" cy="${314+Math.floor(i/3)*5}" r="1.3" fill="#E4EEE0" fill-opacity=".7"/>`).join(''));break;
 case '透明带盘':
  add('large',maskCircles(268,123),'left');add('medium',maskCircles(532,88),'right');
  add('medium',`<path d="M128 48H672V67H128Z" fill="#EAF0E5" fill-opacity=".14" stroke="#597274" stroke-opacity=".36"/><path d="M143 49V65M158 49V65M642 49V65M657 49V65M170 58H630" stroke="url(#dt-glass)" stroke-width="1.4"/>`);
  add('small',pin(91,406));add('small',pin(709,406));break;
 case '开放卷盘':
  add('large',caseStep());add('medium',machined(268),'left');add('medium',machined(532),'right');
  add('small',`<path d="M278 285H298M281 282V288M288 281V289M295 282V288" stroke="#F6F2DF" stroke-opacity=".65" stroke-width=".8" fill="none"/>`,'left');
  add('small',`<text x="552" y="285" text-anchor="middle" font-family="Arial" font-size="7" letter-spacing="1.2" fill="#F5F0DC" fill-opacity=".75">90 / II</text>`,'right');break;
 case '暗透平板':
  add('large',`<defs><mask id="dt-panel-mask">${rect(65,88,670,242,'#FFF')}<circle cx="268" cy="220" r="48" fill="#000"/><circle cx="532" cy="220" r="48" fill="#000"/>${rect(335,174,130,96,'#000')}</mask></defs>${rect(65,88,670,242,'url(#dt-satin)',1,'mask="url(#dt-panel-mask)"')}`);
  add('medium',platform());add('medium',rect(337,176,126,92,'none',2,'stroke="url(#dt-glass)" stroke-opacity=".5" stroke-width="1.5"'));
  add('small',pin(91,406));add('small',pin(709,406));break;
 case '陶瓷导带':
  add('large',rect(84,127,632,183,'none',3,'stroke="url(#dt-edge)" stroke-width="6"')+rect(89,132,622,173,'none',1,'stroke="#21373A" stroke-opacity=".5" stroke-width="1"'));
  add('medium',ceramicWheel(268),'left-before-hub');add('medium',ceramicWheel(532),'right-before-hub');
  add('small',counterbore(49,57));add('small',counterbore(751,57));break;
 case '透明骨架':
  add('large',caseStep());add('medium',platform());
  add('medium',`<path d="M163 151H637L668 184V258L635 292H165L132 258V184ZM175 157H625L660 189V253L629 284H171L140 253V189Z" fill="url(#dt-glass)" fill-rule="evenodd"/><path d="M186 151V157M614 151V157M186 284V291M614 284V291" stroke="#657D80" stroke-opacity=".55"/>`);
  add('small',pin(91,406));add('small',pin(709,406));break;
 case '纸签索引':
  add('large',rect(62.5,77.5,675,265,'none',8,`stroke="${paperInk}" stroke-opacity=".28" stroke-width="2"`)+`<path d="M68 79H731M64 84V336" stroke="#F9FAEE" stroke-opacity=".7" fill="none" stroke-width="1"/>`);
  add('medium',rect(155,164,490,119,'none',59,'stroke="url(#dt-edge)" stroke-width="4"')+rect(158,167,484,113,'none',56,'stroke="#203731" stroke-opacity=".35" stroke-width="1"'));
  add('medium',rect(677,151,42,172,'none',1,`stroke="${paperInk}" stroke-opacity=".4" stroke-width=".8"`)+`<path d="M681 185H689M681 219H689M681 253H689M681 287H713" stroke="${paperInk}" stroke-opacity=".4" fill="none"/>`);
  add('small',`<text x="139" y="304" font-family="Arial" font-size="6.8" letter-spacing="1" fill="${paperInk}">00 / A</text>`);
  add('small',`<path d="M704 135H712M708 131V139" stroke="${paperInk}" stroke-opacity=".6" stroke-width=".8"/>`);break;
 }
 if(parts.length!==5)throw Error('Detail budget exceeded');
 svg=svg.replace('</defs>','</defs>'+defs);
 let overlay='';for(const part of parts){
  if(!part.slot){overlay+=part.body;continue;}
  const side=part.slot.startsWith('left')?'left':'right';
  const open=new RegExp(`<g class="cassette-reel" data-reel="${side}"[^>]*>`).exec(svg);
  if(!open)throw Error('Missing reel for detail '+variant.id);
  const start=open.index+open[0].length,tags=/<g\b[^>]*>|<\/g>/g;tags.lastIndex=start;
  let depth=1,close;while(depth){const tag=tags.exec(svg);if(!tag)throw Error('Unbalanced reel groups');depth+=tag[0].startsWith('</')?-1:1;if(!depth)close=tag.index;}
  let position=close;if(part.slot.endsWith('before-hub')){const hubIndex=svg.slice(start,close).indexOf(`<circle cx="${side==='left'?268:532}" cy="220" r="43"`);if(hubIndex<0)throw Error('Missing ceramic hub');position=start+hubIndex;}
  svg=svg.slice(0,position)+part.body+svg.slice(position);
 }
 return svg.replace('</svg>',overlay+'</svg>');
}
