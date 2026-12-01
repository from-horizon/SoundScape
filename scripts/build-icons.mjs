// All project brand assets derive from the user-supplied transparent PNG.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const {default:sharp}=await import(process.env.SHARP_MODULE?pathToFileURL(resolve(process.env.SHARP_MODULE)).href:'sharp');
const original=await readFile(resolve(root,'assets/brand/project-icon-original.png'));
const brand=resolve(root,'public-soundscape/assets/brand'),icons=resolve(root,'public-soundscape/icons');
await mkdir(brand,{recursive:true});await mkdir(icons,{recursive:true});
const png512=await sharp(original).resize(512,512,{fit:'contain',background:'#00000000'}).png().toBuffer();
const wrap=(png,size=512)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><image width="${size}" height="${size}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`;
const svg=wrap(png512);
for(const name of ['soundscape-app-icon','soundscape-mark','soundscape-app-icon-final-mountain']){await writeFile(resolve(brand,name+'.png'),png512);if(!name.endsWith('final-mountain'))await writeFile(resolve(brand,name+'.svg'),svg)}
await writeFile(resolve(root,'public-soundscape/favicon.svg'),svg);
await writeFile(resolve(root,'src/soundscape/brand-icon.svg'),wrap(await sharp(original).resize(128,128,{fit:'contain',background:'#00000000'}).png().toBuffer(),128));
const wordmark=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="512" viewBox="0 0 1200 512"><image width="512" height="512" href="data:image/png;base64,${png512.toString('base64')}"/><text x="540" y="285" fill="#777" font-family="Arial,sans-serif" font-size="66" letter-spacing="4">SOUNDSCAPE</text></svg>`;
await writeFile(resolve(brand,'soundscape-wordmark.svg'),wordmark);await sharp(Buffer.from(wordmark)).png().toFile(resolve(brand,'soundscape-wordmark.png'));
for(const [name,size] of [['icon-192',192],['icon-512',512],['apple-touch-icon',180]])await sharp(original).resize(size,size,{fit:'contain',background:'#00000000'}).png().toFile(resolve(icons,name+'.png'));
const sizes=[16,24,32,48,64,128,256];const images=await Promise.all(sizes.map(n=>sharp(original).resize(n,n,{fit:'contain',background:'#00000000'}).png().toBuffer()));const header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);let off=header.length;
sizes.forEach((size,i)=>{const p=6+i*16;header[p]=size===256?0:size;header[p+1]=header[p];header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);header.writeUInt32LE(images[i].length,p+8);header.writeUInt32LE(off,p+12);off+=images[i].length});const ico=Buffer.concat([header,...images]);await writeFile(resolve(icons,'app.ico'),ico);await writeFile(resolve(brand,'soundscape-app-icon.ico'),ico);
// Night source is independent: no exposure conversion from the daylight asset.
const night=await readFile(resolve(root,'assets/brand/project-icon-night.png'));
await writeFile(resolve(root,'src/soundscape/brand-icon-night.svg'),wrap(await sharp(night).resize(128,128,{fit:'contain',background:'#00000000'}).png().toBuffer(),128));
const night512=await sharp(night).resize(512,512,{fit:'contain',background:'#00000000'}).png().toBuffer();
await writeFile(resolve(brand,'soundscape-night-icon.png'),night512);
await writeFile(resolve(brand,'soundscape-night-icon.svg'),wrap(night512));
console.log('Updated all brand assets from project-icon-original.png; transparency preserved.');
