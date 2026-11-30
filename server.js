'use strict';
const http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const rooms=new Map(),MAX=32,MAX_BODY=220000;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const valid=(s,n)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/.test(s);
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function send(res,code,body='',headers={}){res.writeHead(code,{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(body)}
function clean(){const now=Date.now();for(const [id,r] of rooms){if(now-r.t>86400000)rooms.delete(id);else if(now-r.t>30000)r.frame=null;}}
setInterval(clean,15000).unref();
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');const p=url.pathname;
 if(req.method==='GET'&&(p==='/'||p==='/Vision.apk'||p==='/Vision.zip'||p==='/SHA256SUMS.txt')){
 const file=p==='/'?'index.html':p.slice(1);const full=path.join(__dirname,'output',file);
 fs.stat(full,(e,s)=>{if(e)return send(res,404,'Not found');res.writeHead(200,{'Content-Type':file.endsWith('.apk')?'application/vnd.android.package-archive':file.endsWith('.zip')?'application/zip':file.endsWith('.html')?'text/html; charset=utf-8':'text/plain','Content-Length':s.size,'Cache-Control':'no-store',...((file.endsWith('.apk')||file.endsWith('.zip'))?{'Content-Disposition':'attachment; filename="'+file+'"'}:{})});fs.createReadStream(full).pipe(res);});return;
 }
 if(req.method==='GET'&&p==='/health')return send(res,200,JSON.stringify({ok:true,version:'0.1'}),{'Content-Type':'application/json'});
 const match=/^\/v1\/room\/([a-f0-9]{32})\/frame$/.exec(p);if(!match)return send(res,404);
 const id=match[1],auth=(req.headers.authorization||'').replace(/^Bearer /,'');if(!valid(auth,64))return send(res,401);
 let room=rooms.get(id);
 if(req.method==='POST'){
  const reader=req.headers['x-reader-hash'];if(!valid(reader,64)||!eq(hash(auth).slice(0,32),id))return send(res,403);
  if(room&&!eq(room.reader,reader))return send(res,403);
  if(!room&&rooms.size>=MAX){clean();if(rooms.size>=MAX)return send(res,503);}
  if(room&&Date.now()-room.t<90)return send(res,429);
  const declared=Number(req.headers['content-length']);if(!Number.isInteger(declared)||declared<30||declared>MAX_BODY)return send(res,413);
  let size=0;const chunks=[];req.on('data',c=>{size+=c.length;if(size>MAX_BODY){req.destroy();return;}chunks.push(c);});req.on('end',()=>{if(size!==declared)return send(res,400);let current=rooms.get(id);if(current&&!eq(current.reader,reader))return send(res,403);if(!current&&rooms.size>=MAX)return send(res,503);rooms.set(id,{reader,frame:Buffer.concat(chunks),t:Date.now(),seq:crypto.randomBytes(8).toString('hex')});send(res,204);});req.on('error',()=>{if(!res.headersSent)send(res,400);});return;
 }
 if(req.method==='DELETE'){if(!eq(hash(auth).slice(0,32),id))return send(res,403);rooms.delete(id);return send(res,204)}
 if(req.method==='GET'){
  if(!room||!eq(hash(auth),room.reader))return send(res,404);
  if(!room.frame||Date.now()-room.t>15000)return send(res,204);
  if(req.headers['x-last-frame']===room.seq)return send(res,204);
  return send(res,200,room.frame,{'Content-Type':'application/octet-stream','Content-Length':room.frame.length,'X-Frame-Id':room.seq});
 }
 send(res,405);
});server.requestTimeout=10000;server.headersTimeout=8000;server.listen(process.env.PORT||3000,'0.0.0.0');
