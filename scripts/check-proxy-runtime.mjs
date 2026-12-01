import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import {spawn} from 'node:child_process';
test('bundled Node routes metadata fetch through env proxy and bypasses loopback',async t=>{
 let proxied=0,direct=0;const server=http.createServer((req,res)=>{direct++;res.end('DIRECT')});
 server.on('connect',(req,socket)=>{proxied++;socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');socket.once('data',()=>socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK'));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});const port=server.address().port;
 const output=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--use-env-proxy','--input-type=module','-e',`console.log(await(await fetch('http://proxy-test.invalid/')).text());console.log(await(await fetch('http://127.0.0.1:${port}/health')).text());`],{env:{...process.env,HTTP_PROXY:'http://127.0.0.1:'+port,HTTPS_PROXY:'http://127.0.0.1:'+port,NO_PROXY:'localhost,127.0.0.1,::1',NODE_USE_ENV_PROXY:'1'},windowsHide:true});let text='',error='';child.stdout.on('data',b=>text+=b);child.stderr.on('data',b=>error+=b);child.on('error',reject);child.on('close',code=>code?reject(Error(error)):resolve(text));});
 assert.match(output,/OK/);assert.match(output,/DIRECT/);assert.equal(proxied,1);assert.equal(direct,1);
});
