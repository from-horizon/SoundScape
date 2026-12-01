import fs from 'node:fs/promises';import path from 'node:path';import{execFileSync}from'node:child_process';import{fileURLToPath}from'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let files;try{files=execFileSync('git',['ls-files','-z'],{cwd:root,maxBuffer:8*1024*1024}).toString().split('\0').filter(Boolean)}catch{
 files=[];async function walk(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){if(['.git','node_modules','dist','work','outputs'].includes(e.name))continue;const p=path.join(dir,e.name);if(e.isDirectory())await walk(p);else if(e.isFile())files.push(path.relative(root,p).replaceAll('\\','/'))}}await walk(root);
}
const problems=[],large=[];
const patterns=[/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,/\bgh[pousr]_[A-Za-z0-9]{30,}\b/,/\bgithub_pat_[A-Za-z0-9_]{30,}\b/,/\bAKIA[A-Z0-9]{16}\b/];
for(const file of files){
 if(/(^|\/)(?:music-data-v3|qq-cache-v1|audio-cache-v1|\.rhine-music|\.soundscapemusic)(?:\/|$)/.test(file)||/(^|\/)\.env(?:\.|$)/.test(file)&&!file.endsWith('.env.example'))problems.push({file,reason:'user data or credentials path'});
 const stat=await fs.stat(path.join(root,file));if(stat.size>100*1024*1024)large.push({file,bytes:stat.size});
 if(stat.size<2*1024*1024&&/\.(?:ts|js|mjs|json|yml|yaml|md|cs|ps1|txt)$/.test(file)){
  const text=await fs.readFile(path.join(root,file),'utf8');if(patterns.some(pattern=>pattern.test(text)))problems.push({file,reason:'possible credential; value suppressed'});
 }
}
console.log(JSON.stringify({status:problems.length?'FAIL':'PASS',scope:'tracked working-tree files; credential signatures and excluded user-data paths, not a comprehensive secret or malware scan',files:files.length,problems,largeGitFiles:large,largeFileNote:'Files above 100 MiB require release assets, external restore or Git LFS before pushing. No Git history was rewritten.'},null,2));
if(problems.length||process.argv.includes('--strict-git-size')&&large.length)process.exitCode=1;

