const assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const port=18764,base='http://127.0.0.1:'+port,proc=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port)},stdio:'ignore'});
const secret=()=>crypto.randomBytes(32).toString('hex');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
async function post(path,body,writer){const payload=JSON.stringify(body);const r=await fetch(base+'/v1/pair/'+path,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(payload)),...(writer?{Authorization:'Bearer '+writer}:{})},body:payload});return {status:r.status,...await r.json()};}
(async()=>{try{for(let i=0;i<50;i++){try{await fetch(base+'/health');break}catch(e){await new Promise(r=>setTimeout(r,100))}}
const w=secret(),token=secret(),intruder=secret();const keys=crypto.generateKeyPairSync('rsa',{modulusLength:2048});const publicKey=keys.publicKey.export({format:'der',type:'spki'}).toString('base64');
assert.equal((await post('request',{alias:'VIERAGUTI',token,publicKey})).status,403);
assert.equal((await post('open',{},w)).status,200);
assert.equal((await post('open',{},secret())).status,409);
assert.equal((await post('request',{alias:'VIERAGUTI',token,publicKey})).status,200);
assert.equal((await post('request',{alias:'VIERAGUTI',token:intruder,publicKey})).status,200);
assert.equal((await post('pending',{},secret())).status,403);
const reqs=await post('pending',{},w);assert.equal(reqs.requests.length,2);
const value='VV1:'+secret().slice(0,32)+':'+secret()+':'+secret();const cipher=crypto.publicEncrypt({key:keys.publicKey,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(value)).toString('base64');
assert.equal((await post('approve',{id:hash(token),cipher},w)).status,200);
assert.equal((await post('result',{token:intruder})).state,'rejected');const result=await post('result',{token});assert.equal(result.state,'approved');assert.equal(crypto.privateDecrypt({key:keys.privateKey,oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},Buffer.from(result.cipher,'base64')).toString(),value);
assert.equal((await post('request',{alias:'VIERAGUTI',token:secret(),publicKey})).status,403);
console.log('Pairing integration: approval, rejection, one-time window, encrypted delivery OK');
const writer=secret(),reader=secret(),id=hash(writer).slice(0,32),url=base+'/v1/room/'+id,frame=crypto.randomBytes(128);
async function upload(){return fetch(url+'/frame',{method:'POST',headers:{Authorization:'Bearer '+writer,'X-Reader-Hash':hash(reader),'Content-Type':'application/octet-stream'},body:frame});}
let first=await upload();assert.equal(first.status,204);assert.equal(first.headers.get('x-vision-rate'),'1');
const invalid=await fetch(url+'/stream',{headers:{Authorization:'Bearer '+secret()}});assert.equal(invalid.status,404);
let stream=await fetch(url+'/stream',{headers:{Authorization:'Bearer '+reader,'X-Vision-Mode':'monitor'}});assert.equal(stream.status,200);
const client=stream.body.getReader();const packet=await client.read();assert.equal(Buffer.from(packet.value).readUInt32BE(0),frame.length);assert.equal(Buffer.from(packet.value).subarray(4).compare(frame),0);
await new Promise(r=>setTimeout(r,100));const monitor=await upload();assert.equal(monitor.status,204);assert.equal(monitor.headers.get('x-vision-rate'),'3');
assert.equal((await fetch(url+'/stream',{headers:{Authorization:'Bearer '+reader}})).status,429);
await client.cancel();await new Promise(r=>setTimeout(r,200));
stream=await fetch(url+'/stream',{headers:{Authorization:'Bearer '+reader,'X-Vision-Mode':'live'}});assert.equal(stream.status,200);
await new Promise(r=>setTimeout(r,100));const live=await upload();assert.equal(live.status,204);assert.equal(live.headers.get('x-vision-rate'),'13');await stream.body.cancel();
console.log('Stream integration: authorization, 1/3/13 FPS feedback, single viewer, frame delivery OK');
const guest=secret(),guestHash=hash(guest);async function arrival(action,body,auth){const payload=JSON.stringify(body);const r=await fetch(base+'/v1/arrival/'+action,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(payload)),...(auth?{Authorization:'Bearer '+auth}:{})},body:payload});return {status:r.status,...await r.json()};}
assert.equal((await arrival('submit',{token:guest})).status,403);
assert.equal((await arrival('sync',{room:id,tokens:[guestHash],ack:[]},secret())).status,403);
assert.equal((await arrival('sync',{room:id,tokens:[guestHash],ack:[]},reader)).status,200);
assert.equal((await arrival('submit',{token:guest})).status,200);
assert.equal((await arrival('submit',{token:guest})).status,200);
const ev=await arrival('sync',{room:id,tokens:[guestHash],ack:[]},reader);assert.equal(ev.events.length,1);assert.equal(ev.events[0].token,guestHash);
assert.equal((await arrival('sync',{room:id,tokens:[],ack:[ev.events[0].id]},reader)).events.length,0);
assert.equal((await arrival('submit',{token:guest})).status,403);
console.log('Arrival links: authorized setup, explicit check-in, deduplication, revocation OK');
}catch(e){console.error(e);process.exitCode=1;}finally{proc.kill();}})();
