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
}catch(e){console.error(e);process.exitCode=1;}finally{proc.kill();}})();
