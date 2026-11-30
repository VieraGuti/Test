'use strict';
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const rooms=new Map(),streams=new Map(),MAX=32,MAX_BODY=220000;
function push(id,r){const list=streams.get(id);if(!list||!r.frame)return;const h=Buffer.alloc(4);h.writeUInt32BE(r.frame.length);for(const v of list){if(v.reader!==r.reader){v.res.end();continue;}if(v.res.destroyed||v.res.writableLength>MAX_BODY*2)continue;v.res.write(Buffer.concat([h,r.frame]));}}
function endStreams(id){const list=streams.get(id);if(list)for(const v of list)v.res.end();}
setInterval(()=>{for(const list of streams.values())for(const v of list)if(!v.res.destroyed&&v.res.writableLength<1024)v.res.write(Buffer.alloc(4));},5000).unref();
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const valid=(s,n)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/.test(s);
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function send(res,code,body='',headers={}){res.writeHead(code,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(body)}
function clean(){const now=Date.now();for(const [id,r] of rooms){if(now-r.t>86400000)rooms.delete(id);else if(now-r.t>30000)r.frame=null;}}
setInterval(clean,15000).unref();
let pairingWindow=null;
const pendingPairs=new Map();
const TTL=120000;
function pairJson(res,code,body){return send(res,code,JSON.stringify(body),{'Content-Type':'application/json'});}
function expirePairs(){let now=Date.now();if(pairingWindow&&pairingWindow.expires<now)pairingWindow=null;for(const [id,p] of pendingPairs)if(p.expires<now)pendingPairs.delete(id);}
function pairApi(req,res,p){
 if(req.method!=='POST')return pairJson(res,405,{error:'Método no permitido'});
 const declared=Number(req.headers['content-length']);if(!Number.isInteger(declared)||declared<2||declared>4096)return pairJson(res,413,{error:'Solicitud inválida'});
 let length=0,parts=[];req.on('data',c=>{length+=c.length;if(length>4096)req.destroy();else parts.push(c);});req.on('end',()=>{try{
 expirePairs();const b=JSON.parse(Buffer.concat(parts).toString('utf8'));const now=Date.now();const writer=(req.headers.authorization||'').replace(/^Bearer /,'');
 const owner=valid(writer,64)&&pairingWindow&&eq(hash(writer),pairingWindow.owner);
 if(p==='/v1/pair/open'){
  if(!valid(writer,64))return pairJson(res,401,{error:'No autorizado'});
  if(pairingWindow&&!owner)return pairJson(res,409,{error:'Otra vinculación está activa'});
  if(!pairingWindow)pairingWindow={owner:hash(writer),expires:now+TTL};
  return pairJson(res,200,{ok:true,expires:pairingWindow.expires});
 }
 if(p==='/v1/pair/request'){
  if(b.alias!=='VIERAGUTI'||!pairingWindow)return pairJson(res,403,{error:'Abre Vincular controlador en la cámara'});
  if(!valid(b.token,64)||typeof b.publicKey!=='string'||b.publicKey.length>600)return pairJson(res,400,{error:'Dispositivo inválido'});
  const key=crypto.createPublicKey({key:Buffer.from(b.publicKey,'base64'),format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength!==2048)return pairJson(res,400,{error:'Clave inválida'});
  const id=hash(b.token);const old=pendingPairs.get(id);
  if(old){if(old.owner!==pairingWindow.owner||old.publicKey!==b.publicKey)return pairJson(res,403,{error:'Solicitud inválida'});return pairJson(res,200,{ok:true,code:id.slice(0,6).toUpperCase()});}
  if(pendingPairs.size>=24||[...pendingPairs.values()].filter(x=>x.owner===pairingWindow.owner&&x.state==='pending').length>=6)return pairJson(res,429,{error:'Demasiadas solicitudes'});
  pendingPairs.set(id,{owner:pairingWindow.owner,publicKey:b.publicKey,expires:pairingWindow.expires,state:'pending'});
  return pairJson(res,200,{ok:true,code:id.slice(0,6).toUpperCase()});
 }
 if(p==='/v1/pair/result'){
  if(!valid(b.token,64))return pairJson(res,400,{error:'Solicitud inválida'});
  const item=pendingPairs.get(hash(b.token));if(!item)return pairJson(res,404,{error:'Solicitud caducada'});
  return pairJson(res,200,{state:item.state,cipher:item.state==='approved'?item.cipher:undefined});
 }
 if(!owner)return pairJson(res,403,{error:'Vinculación cerrada'});
 if(p==='/v1/pair/pending')return pairJson(res,200,{requests:[...pendingPairs.entries()].filter(([id,x])=>x.owner===pairingWindow.owner&&x.state==='pending').map(([id,x])=>({id,code:id.slice(0,6).toUpperCase(),publicKey:x.publicKey}))});
 if(p==='/v1/pair/close'){for(const x of pendingPairs.values())if(x.owner===pairingWindow.owner&&x.state==='pending')x.state='rejected';pairingWindow=null;return pairJson(res,200,{ok:true});}
 if(p==='/v1/pair/approve'){
  const item=pendingPairs.get(b.id);if(!item||item.owner!==pairingWindow.owner||item.state!=='pending'||typeof b.cipher!=='string'||Buffer.from(b.cipher,'base64').length!==256)return pairJson(res,400,{error:'Solicitud inválida'});
  item.state='approved';item.cipher=b.cipher;item.expires=now+TTL;for(const x of pendingPairs.values())if(x.owner===item.owner&&x.state==='pending')x.state='rejected';pairingWindow=null;return pairJson(res,200,{ok:true});
 }
 return pairJson(res,404,{error:'No encontrado'});
 }catch(e){return pairJson(res,400,{error:'Solicitud inválida'});}});req.on('error',()=>{if(!res.headersSent)pairJson(res,400,{error:'Solicitud inválida'});});
}
const arrivals=new Map();
const arrivalPage='<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>Vision · Llegada</title><style>body{background:#101114;color:#eee;font:16px system-ui;margin:0}main{max-width:380px;margin:12vh auto;padding:24px}button{width:100%;padding:16px;border:0;border-radius:12px;background:#c8f76a;color:#101114;font:600 16px system-ui}p{line-height:1.6;color:#aaa}</style><main><h1>Vision</h1><h2>Registrar mi llegada</h2><p>Al confirmar, enviarás un aviso voluntario al controlador que te compartió este enlace. No se activa tu cámara, ubicación ni seguimiento.</p><button id="send">Confirmar llegada</button><p id="status" role="status"></p></main><script>const token=location.hash.slice(1);const b=document.getElementById("send"),s=document.getElementById("status");b.onclick=async()=>{if(!/^[a-f0-9]{64}$/.test(token)){s.textContent="Enlace inválido";return;}b.disabled=true;try{const r=await fetch("/v1/arrival/submit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})});if(!r.ok)throw Error();s.textContent="Llegada enviada";}catch(e){s.textContent="Enlace revocado, monitor desconectado o error de conexión. Inténtalo más tarde.";b.disabled=false;}};</script></html>';
function arrivalApi(req,res,p){
 if(req.method!=='POST')return pairJson(res,405,{error:'Método no permitido'});
 const declared=Number(req.headers['content-length']);if(!Number.isInteger(declared)||declared<2||declared>8192)return pairJson(res,413,{error:'Solicitud inválida'});
 let length=0,parts=[];req.on('data',c=>{length+=c.length;if(length>8192)req.destroy();else parts.push(c);});req.on('end',()=>{try{const b=JSON.parse(Buffer.concat(parts).toString('utf8')),now=Date.now();
 for(const [id,a] of arrivals)if(a.expires<now)arrivals.delete(id);
 if(p==='/v1/arrival/sync'){
 const auth=(req.headers.authorization||'').replace(/^Bearer /,''),r=rooms.get(b.room);
 if(!valid(auth,64)||!r||!eq(hash(auth),r.reader)||now-r.t>30000)return pairJson(res,403,{error:'Cámara no disponible'});
 if(!Array.isArray(b.tokens)||b.tokens.length>50||!b.tokens.every(x=>valid(x,64)))return pairJson(res,400,{error:'Perfiles inválidos'});
 const prev=arrivals.get(b.room)||{tokens:new Set(),events:[],last:new Map(),expires:0};
 prev.tokens=new Set(b.tokens);prev.expires=now+20000;
 const ack=new Set(Array.isArray(b.ack)?b.ack.filter(x=>valid(x,32)):[]);
 prev.events=prev.events.filter(x=>now-x.time<60000&&!ack.has(x.id)&&prev.tokens.has(x.token));
 for(const k of prev.last.keys())if(!prev.tokens.has(k))prev.last.delete(k);
 arrivals.set(b.room,prev);return pairJson(res,200,{events:prev.events});
 }
 if(p==='/v1/arrival/submit'){
 if(!valid(b.token,64))return pairJson(res,403,{error:'Enlace inválido'});
 const h=hash(b.token);
 for(const a of arrivals.values())if(a.tokens.has(h)){
 if(now-(a.last.get(h)||0)<15000)return pairJson(res,200,{ok:true});
 if(a.events.length>=50)return pairJson(res,429,{error:'Demasiadas llegadas'});
 a.last.set(h,now);a.events.push({id:crypto.randomBytes(16).toString('hex'),token:h,time:now});return pairJson(res,200,{ok:true});
 }return pairJson(res,403,{error:'Enlace no disponible'});
 }
 return pairJson(res,404,{error:'No encontrado'});
 }catch(e){return pairJson(res,400,{error:'Solicitud inválida'});}});req.on('error',()=>{if(!res.headersSent)pairJson(res,400,{error:'Solicitud inválida'});});
}
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');const p=url.pathname;
 if(req.method==='GET'&&p==='/arrival')return send(res,200,arrivalPage,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
 if(p.startsWith('/v1/arrival/'))return arrivalApi(req,res,p);
 if(p.startsWith('/v1/pair/'))return pairApi(req,res,p);
 if(req.method==='GET'&&(p==='/'||p==='/Vision.apk'||p==='/Vision-0.8.apk'||p==='/Vision.zip'||p==='/SHA256SUMS.txt')){
 const file=p==='/'?'index.html':p.slice(1);const full=path.join(__dirname,'output',file);
 fs.stat(full,(e,s)=>{if(e)return send(res,404,'Not found');res.writeHead(200,{'Content-Type':file.endsWith('.apk')?'application/vnd.android.package-archive':file.endsWith('.zip')?'application/zip':file.endsWith('.html')?'text/html; charset=utf-8':'text/plain','Content-Length':s.size,'Cache-Control':'no-store',...((file.endsWith('.apk')||file.endsWith('.zip'))?{'Content-Disposition':'attachment; filename="'+file+'"'}:{})});fs.createReadStream(full).pipe(res);});return;
 }
 if(req.method==='GET'&&p==='/health')return send(res,200,JSON.stringify({ok:true,version:'0.8'}),{'Content-Type':'application/json'});
 const streamMatch=/^\/v1\/room\/([a-f0-9]{32})\/stream$/.exec(p);
 if(req.method==='GET'&&streamMatch){const id=streamMatch[1],auth=(req.headers.authorization||'').replace(/^Bearer /,'');const r=rooms.get(id);if(!valid(auth,64)||!r||!eq(hash(auth),r.reader))return send(res,404);let list=streams.get(id);if(!list){list=new Set();streams.set(id,list);}if(list.size>=1)return send(res,429);res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});res.flushHeaders();const v={res,reader:r.reader,mode:req.headers['x-vision-mode']==='monitor'?'monitor':'live'};list.add(v);res.on('close',()=>{list.delete(v);if(!list.size)streams.delete(id);});if(r.frame&&Date.now()-r.t<15000){const h=Buffer.alloc(4);h.writeUInt32BE(r.frame.length);res.write(Buffer.concat([h,r.frame]));}return;}
 const match=/^\/v1\/room\/([a-f0-9]{32})\/frame$/.exec(p);if(!match)return send(res,404);
 const id=match[1],auth=(req.headers.authorization||'').replace(/^Bearer /,'');if(!valid(auth,64))return send(res,401);
 let room=rooms.get(id);
 if(req.method==='POST'){
  const reader=req.headers['x-reader-hash'];if(!valid(reader,64)||!eq(hash(auth).slice(0,32),id))return send(res,403);
  if(room&&!eq(room.reader,reader))return send(res,403);
  if(!room&&rooms.size>=MAX){clean();if(rooms.size>=MAX)return send(res,503);}
  if(room&&Date.now()-room.t<60)return send(res,429);
  const declared=Number(req.headers['content-length']);if(!Number.isInteger(declared)||declared<30||declared>MAX_BODY)return send(res,413);
  let size=0;const chunks=[];req.on('data',c=>{size+=c.length;if(size>MAX_BODY){req.destroy();return;}chunks.push(c);});req.on('end',()=>{if(size!==declared)return send(res,400);let current=rooms.get(id);if(current&&!eq(current.reader,reader))return send(res,403);if(!current&&rooms.size>=MAX)return send(res,503);rooms.set(id,{reader,frame:Buffer.concat(chunks),t:Date.now(),seq:crypto.randomBytes(8).toString('hex')});push(id,rooms.get(id));const viewers=streams.get(id);const rate=viewers&&viewers.size?[...viewers].some(x=>x.mode==='live')?13:3:1;send(res,204,'',{'X-Vision-Rate':String(rate)});});req.on('error',()=>{if(!res.headersSent)send(res,400);});return;
 }
 if(req.method==='DELETE'){if(!eq(hash(auth).slice(0,32),id))return send(res,403);rooms.delete(id);arrivals.delete(id);endStreams(id);return send(res,204)}
 if(req.method==='GET'){
  if(!room||!eq(hash(auth),room.reader))return send(res,404);
  if(!room.frame||Date.now()-room.t>15000)return send(res,204);
  if(req.headers['x-last-frame']===room.seq)return send(res,204);
  return send(res,200,room.frame,{'Content-Type':'application/octet-stream','Content-Length':room.frame.length,'X-Frame-Id':room.seq});
 }
 send(res,405);
});server.requestTimeout=10000;server.headersTimeout=8000;server.listen(process.env.PORT||3000,'0.0.0.0');
