from pathlib import Path
import zipfile, hashlib
root=Path.cwd();out=root.parent/'Release-1.7.6';tools=root.parent/'DevTools-1.7.6'
def addtree(z,src,prefix,exclude=set()):
 for p in src.rglob('*'):
  if p.is_file() and not any(x in exclude for x in p.relative_to(src).parts):z.write(p,str(Path(prefix)/p.relative_to(src)))
sourcezip=out/'SOUNDSCAPE-Source-1.7.6.zip'
with zipfile.ZipFile(sourcezip,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
 addtree(z,root,'source',{'node_modules','vendor','sdk','work','dist','validation','.git','outputs','__pycache__'})
with zipfile.ZipFile(out/'SOUNDSCAPE-DevTools-1.7.6.zip','w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
 addtree(z,tools,'DevTools-1.7.6')
 for d in ['node_modules','sdk','vendor']:addtree(z,root/d,'DevTools-1.7.6/dependencies/'+d)
 addtree(z,root/'work/ui-v11/tools/node_modules','DevTools-1.7.6/dependencies/browser_modules')
 addtree(z,Path('C:/Program Files/nodejs/node_modules'),'DevTools-1.7.6/runtime/node_modules')
 for name in ['npm','npm.cmd','npm.ps1','npx','npx.cmd','npx.ps1']:z.write(Path('C:/Program Files/nodejs')/name,'DevTools-1.7.6/runtime/'+name)
 for name in ['node.exe','LICENSE']:z.write(root/'vendor/node'/name,'DevTools-1.7.6/runtime/'+name)
 z.write(root/'work/ui-v1/audio/First Light.wav','DevTools-1.7.6/fixtures/First Light.wav')
 for name in ['LICENSE','NOTICE.md','THIRD-PARTY-NOTICES.md']:z.write(root/name,'DevTools-1.7.6/'+name)
for p in out.glob('*.zip'):
 with zipfile.ZipFile(p) as z:
  bad=z.testzip()
  if bad:raise RuntimeError(bad)
 print(p.name,p.stat().st_size,'CRC PASS')
