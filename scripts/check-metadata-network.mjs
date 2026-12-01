import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {directMetadataFetch} from './metadata-network.mjs';
test('metadata direct transport preserves responses, aborts, and refuses redirects without proxy interference',async t=>{
 const server=http.createServer((req,res)=>{if(req.url==='/redirect'){res.writeHead(302,{Location:'http://example.invalid'});res.end();}else if(req.url==='/empty'){res.writeHead(204);res.end();}else{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true}));}});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});const root='http://127.0.0.1:'+server.address().port;
 assert.deepEqual(await(await directMetadataFetch(root)).json(),{ok:true});assert.equal((await directMetadataFetch(root+'/empty')).status,204);await assert.rejects(directMetadataFetch(root+'/redirect',{redirect:'error'}),/重定向/);const c=new AbortController();c.abort();await assert.rejects(directMetadataFetch(root,{signal:c.signal}),/abort/i);
});


test('cancelled metadata request never retries through proxy',async()=>{
 const {metadataFetch}=await import('./metadata-network.mjs');
 const originalFetch=globalThis.fetch,originalProxy=process.env.HTTPS_PROXY;
 let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected proxy retry')};
 process.env.HTTPS_PROXY='http://127.0.0.1:9';
 try {const c=new AbortController();c.abort();await assert.rejects(metadataFetch('http://127.0.0.1:9',{signal:c.signal}));assert.equal(calls,0);}
 finally {globalThis.fetch=originalFetch;if(originalProxy===undefined)delete process.env.HTTPS_PROXY;else process.env.HTTPS_PROXY=originalProxy;}
});
