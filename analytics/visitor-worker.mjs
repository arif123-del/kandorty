const PROJECT='kandorty-9378a';
const ORIGINS=new Set(['https://kandorty.online','https://www.kandorty.online']);
const KEYS_URL='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let keyCache=null,keyExpires=0;
function decode(s){const b=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(b,c=>c.charCodeAt(0));}
async function getKeys(force=false){if(!force&&keyCache&&Date.now()<keyExpires)return keyCache;const r=await fetch(KEYS_URL);if(!r.ok)throw Error('key_fetch_failed');const j=await r.json();if(!Array.isArray(j.keys))throw Error('invalid_keys');keyCache=j.keys;keyExpires=Date.now()+3600000;return keyCache;}
async function adminAllowed(req){
 try{
 const raw=req.headers.get('Authorization')||'';if(!raw.startsWith('Bearer ')||raw.length>16000)return false;
 const parts=raw.slice(7).split('.');if(parts.length!==3)return false;
 const head=JSON.parse(new TextDecoder().decode(decode(parts[0]))),claims=JSON.parse(new TextDecoder().decode(decode(parts[1])));
 const now=Math.floor(Date.now()/1000);
 if(head.alg!=='RS256'||typeof head.kid!=='string'||claims.aud!==PROJECT||claims.iss!=='https://securetoken.google.com/'+PROJECT||typeof claims.sub!=='string'||!claims.sub||claims.admin!==true||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+60||!Number.isFinite(claims.auth_time)||claims.auth_time>now+60)return false;
 let keys=await getKeys(),jwk=keys.find(k=>k.kid===head.kid);if(!jwk){keys=await getKeys(true);jwk=keys.find(k=>k.kid===head.kid);}if(!jwk)return false;
 const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(parts[2]),new TextEncoder().encode(parts[0]+'.'+parts[1]));
 }catch{return false;}
}
const dayAt=(offset=0)=>new Date(Date.now()+4*3600000+offset*86400000).toISOString().slice(0,10);
export default {async fetch(req,env){
 const origin=req.headers.get('Origin')||'';
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
 if(ORIGINS.has(origin)){headers['Access-Control-Allow-Origin']=origin;headers['Access-Control-Allow-Methods']='GET, POST, OPTIONS';headers['Access-Control-Allow-Headers']='Content-Type, Authorization';}
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
 const path=new URL(req.url).pathname;
 if(path==='/health'&&req.method==='GET')return json({ok:true});
 if(!ORIGINS.has(origin))return json({error:'origin_not_allowed'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 try{
 if(path==='/visit'&&req.method==='POST'){
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''))return json({error:'invalid_type'},415);
  const raw=await req.text();if(raw.length>200)return json({error:'invalid_body'},400);
  const {visitor}=JSON.parse(raw);
  if(typeof visitor!=='string'||!/^[a-f0-9]{32}$/.test(visitor))return json({error:'invalid_visitor'},400);
  const ua=req.headers.get('User-Agent')||'';if(/bot|spider|crawler|headless|preview/i.test(ua))return json({ok:true,ignored:true});
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(visitor))),x=>x.toString(16).padStart(2,'0')).join('');
  const day=dayAt();
  await env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO visitors(visitor,first_day) VALUES (?,?)').bind(hash,day),env.DB.prepare('INSERT OR IGNORE INTO visitor_daily(day,visitor) VALUES (?,?)').bind(day,hash)]);
  return json({ok:true});
 }
 if(path==='/stats'&&req.method==='GET'){
  if(!await adminAllowed(req))return json({error:'unauthorized'},401);
  const [today,week,total]=await env.DB.batch([env.DB.prepare('SELECT COUNT(*) AS n FROM visitor_daily WHERE day=?').bind(dayAt()),env.DB.prepare('SELECT COUNT(DISTINCT visitor) AS n FROM visitor_daily WHERE day>=?').bind(dayAt(-6)),env.DB.prepare('SELECT COUNT(*) AS n FROM visitors')]);
  return json({today:today.results[0].n,week:week.results[0].n,total:total.results[0].n,day:dayAt()});
 }
 return json({error:'not_found'},404);
 }catch{return json({error:'analytics_unavailable'},503);}
}};