import http from 'node:http';import https from 'node:https';import {Readable} from 'node:stream';
const agents={ 'http:':new http.Agent({keepAlive:true}), 'https:':new https.Agent({keepAlive:true}) };
export const metadataRoutes={};
export function directMetadataFetch(input,options={}){
 const url=new URL(input);
 return new Promise((resolve,reject)=>{
  if(!['https:','http:'].includes(url.protocol))return reject(Error('不支持的音乐来源协议'));
  const req=(url.protocol==='https:'?https:http).request(url,{method:options.method||'GET',headers:options.headers,agent:agents[url.protocol],signal:options.signal},res=>{
   if(res.statusCode>=300&&res.statusCode<400&&options.redirect==='error'){res.resume();return reject(Object.assign(Error('音乐来源返回了未授权重定向'),{transient:false}));}
   const headers=new Headers();for(const [name,value]of Object.entries(res.headers))if(value!==undefined)headers.set(name,Array.isArray(value)?value.join(', '):value);
   try{resolve(new Response([204,205,304].includes(res.statusCode)||options.method==='HEAD'?null:Readable.toWeb(res),{status:res.statusCode,headers}));}catch(error){res.destroy();reject(error);}
  });req.on('error',reject);req.end();
 });
}
const proxy=()=>process.env.HTTPS_PROXY||process.env.https_proxy||process.env.HTTP_PROXY||process.env.http_proxy||'';
export async function metadataFetch(input,options={}){
 const host=new URL(input).hostname;
 const deadline=AbortSignal.timeout(10000);
 const signal=options.signal?AbortSignal.any([options.signal,deadline]):deadline;
 options={...options,signal};
 try{const response=await directMetadataFetch(input,options);metadataRoutes[host]='direct';return response;}
 catch(error){
  // Permanent failures (4xx / redirect / protocol) must not be retried through the proxy:
  // doing so doubles every rejected request and mislabels the route as a proxy problem.
  if(signal.aborted||error.transient===false||!proxy())throw error;
  const response=await fetch(input,{...options,signal});metadataRoutes[host]='system-proxy-fallback';return response;
 }
}
