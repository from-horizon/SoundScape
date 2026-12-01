import type { ShelfQuad } from "./prerender-motion";

/** Offline projected coordinates. This module never creates a renderer or GL context. */
export async function loadPrerenderProjection(cell: () => {lane:number;row:number}) {
  const response = await fetch('/prerender/shelf-projection.json');
  if (!response.ok) throw Error('缺少预渲染命中坐标');
  const data = await response.json() as {version:number;modelVersion:string;width:number;height:number;cell:{lane:number;row:number};quads:ShelfQuad[]};
  if (data.version !== 1 || data.modelVersion !== 'optical-disc-v3' || !data.quads?.length || !(data.width > 0 && data.height > 0) || data.quads.some(q=>q.quad.length!==4||![q.lane,q.row,q.depth,...q.center,...q.quad.flat()].every(Number.isFinite))) throw Error('预渲染命中坐标格式错误');
  let cachedKey = '', cached: ShelfQuad[] = [];
  return (viewport = {width:data.width,height:data.height}): ShelfQuad[] => {
    const current = cell(), key = `${viewport.width}/${viewport.height}/${current.lane}/${current.row}`;
    if(key===cachedKey)return cached;
    const sx = viewport.width/data.width, sy = viewport.height/data.height;
    const scale = (p:[number,number]):[number,number] => [p[0]*sx,p[1]*sy];
    cached = data.quads.map(q=>({...q,lane:current.lane+q.lane-data.cell.lane,row:current.row+q.row-data.cell.row,center:scale(q.center),quad:q.quad.map(scale)}));
    cachedKey=key;return cached;
  };
}
