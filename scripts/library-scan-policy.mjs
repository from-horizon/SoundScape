import path from 'node:path';
const base='E:/music/无损/';
const stereoAlbums=['欧美/EAGLES - hotel california','古典/Yo-Yo Ma, Kathryn Stott - La Belle Époque','古典/YO-YO MA - Obrigado Brazil','古典/Yo-Yo Ma & The Silk Road Ensemble - Silk Road Journeys - When Strangers Meet','古典/Yo-Yo Ma - Yo-Yo Ma Plays Ennio Morricone','古典/梁祝.黄河'];
const norm=p=>path.resolve(p).replaceAll('\\','/').normalize('NFC').toLowerCase().replace(/\/+$/,'');
const roots=stereoAlbums.map(p=>norm(base+p));
const legacy=norm(base+'古典/Yo-Yo Ma - Yo-Yo Ma Plays Ennio Marricone');
export function excludedFromScan(file){const target=norm(file);if(target===legacy||target.startsWith(legacy+'/'))return true;for(const root of roots){if(target.startsWith(root+'/'))return !(target===root+'/双声道'||target.startsWith(root+'/双声道/'));}return false;}
