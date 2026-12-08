// Invoked only by the generated, unpublished storefront candidate.
import {stripeCheckoutClient} from './browser-client.mjs?v=cod-recovery-20261208';
export function createStorefrontStripe({storage,net=fetch,redirect,confirmed,confirmResume,getTurnstileToken,onProgress=()=>{},wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),endpoint='https://kandorty-stripe-release.aliyajan200011.workers.dev'}){
 const client=stripeCheckoutClient({endpoint,storage,net});
 async function submit(method,order){
  const report=(phase,attempt)=>{try{onProgress(phase,attempt);}catch(_){}};
  const recoverable=error=>{
   const message=String(error?.message||'');
   // Explicit transient failures only. Do not retry validation, disabled checkout,
   // declined resume, cancelled verification, or permanent widget configuration.
   if(['110100','110110','110200','200100'].some(code=>message.endsWith(':'+code)))return false;
   return ['anti_bot_failed','anti_bot_unavailable','anti_bot_expired','anti_bot_timeout',
    'checkout_transport_error','checkout_response_unavailable','service_unavailable',
    'stripe_unavailable','database_busy','database_unavailable','database_auth_failed',
    'write_conflict','invalid_checkout_response','invalid_cod_response'].includes(message)
    ||message.startsWith('anti_bot_failed:')||message.startsWith('database_token_')
    ||message==='database_firestore_fetch'||message==='database_firestore_parse';
  };
  const send=async request=>{
   // Reuse the same persisted checkout token through every network retry.
   // Obtain a fresh single-use Turnstile proof for each request.
   for(let attempt=1;attempt<=3;attempt++){
    try{
     if(method==='startCod'&&attempt===1&&typeof client.recoverCod==='function'){
      // Resume a matching pending attempt before creating anything.
      // A missing intent is not a failure; continue through normal verification.
      let recovered;
      try{recovered=await client.recoverCod(request);}catch(error){if(error.message==='checkout_conflict')throw error;}
      if(recovered)return recovered;
     }
     report('verifying',attempt);
     const turnstileToken=await getTurnstileToken();
     if(!turnstileToken)throw new Error('anti_bot_required');
     report('submitting',attempt);
     return await client[method]({...request,turnstileToken});
    }catch(error){
     if(method==='startCod'&&recoverable(error)&&typeof client.recoverCod==='function'){
      let recovered;
      try{report('recovering',attempt);recovered=await client.recoverCod(request);}catch(recoveryError){if(recoveryError.message==='checkout_conflict')throw recoveryError;}
      if(recovered)return recovered;
     }
     if(attempt===3||!recoverable(error))throw error;
     report('retrying',attempt+1);
     await wait(attempt===1?900:1800);
    }
   }
  };
  try{return await send({customer:order.customer,items:order.items,note:order.notes||'',expectedDeliveryFils:Math.round(order.deliveryFee*100)});}
  catch(error){
   if(error.message!=='checkout_conflict')throw error;
   if(!confirmResume?.())return null;
   // A confirmed conflict means this token is already bound on the server.
   // Replaying a matching request recovers that checkout, including its receipt.
   for(const saved of client.savedRequests(method==='start'?'card':'cod')){
    try{return await send({...saved,expectedDeliveryFils:Math.round(order.deliveryFee*100)});}catch(retryError){
     if(retryError.message!=='checkout_conflict')throw retryError;
    }
   }
   throw error;
  }
 }
 return {
  async start(order){
   const result=await submit('start',order);
   if(!result)return;
   if(result.url){const u=new URL(result.url);if(u.protocol!=='https:'||u.hostname!=='checkout.stripe.com')throw new Error('invalid_checkout_url');redirect(u.href);return {redirecting:true};}
   return this.finish();
  },
  async startCod(order){
   const r=await submit('startCod',order);
   if(r)confirmed(r.order);
   return r;
  },
  async cancel(id){return client.cancel(id);},
  async finish(){
   const result=await client.status();
   if(!result.paid)return {paid:false};
   // Fulfillment and inventory already happened on the server. UI callback must only render/save local state.
   // Persist the server-issued receipt only after validating the paid order.
   // Never clear the cart or show a success message for an inconsistent response.
   client.archiveConfirmed(result.order);confirmed(result.order);return result;
  },
  ownsReceipt:id=>client.hasReceipt(id),
  async track(id){const result=await client.track(id);if((!result.paid&&!result.registered)||result.order.id!==id)throw new Error('order_not_confirmed');return result.order;}
 };
}
let turnstileLoader;
export async function prepareCheckoutVerification(document=globalThis.document){return loadTurnstile(document);}
async function loadTurnstile(document){
 if(turnstileLoader)return turnstileLoader;
 turnstileLoader=new Promise((resolve,reject)=>{
  let settled=false,script,created=false,timer,poll;
  const finish=(error)=>{
   if(settled)return;settled=true;
   clearTimeout(timer);clearInterval(poll);
   if(error){if(created)script?.remove();reject(new Error(error));}
   else resolve();
  };
  // An async script can expose its API before ready() accepts callbacks.
  // Wait for the explicit renderer and retry readiness rather than allowing
  // a browser-specific exception to escape as an unknown checkout failure.
  let waiting=false;
  const check=()=>{
   if(settled||waiting)return;
   const api=globalThis.turnstile;
   if(typeof api?.render!=='function')return;
   if(typeof api.ready!=='function'){finish();return;}
   waiting=true;
   try{api.ready(()=>finish());}
   catch(_){waiting=false;}
  };
  timer=setTimeout(()=>finish('anti_bot_unavailable'),20000);
  poll=setInterval(check,200);
  try{
   if(typeof globalThis.turnstile?.render!=='function'){
    script=document.querySelector('script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]');
    if(!script){
     script=document.createElement('script');
     script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
     script.async=true;created=true;
     script.addEventListener('error',()=>finish('anti_bot_unavailable'),{once:true});
     document.head.append(script);
    }
   }
   check();
  }catch(_){finish('anti_bot_unavailable');}
 }).catch(error=>{turnstileLoader=null;throw error;});
 return turnstileLoader;
}
export async function turnstileToken(sitekey,document=globalThis.document){
 if(typeof sitekey!=='string'||!sitekey||sitekey==='NOT_CONFIGURED')throw new Error('anti_bot_not_configured');
 await loadTurnstile(document);
 return new Promise((resolve,reject)=>{
  const api=globalThis.turnstile;
  const ar=document.documentElement.lang!=='en';
  const container=document.createElement('div');
  container.setAttribute('role','dialog');
  container.setAttribute('aria-modal','true');
  container.style.cssText='position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:#0008;padding:12px;box-sizing:border-box';
  const panel=document.createElement('div');
  panel.style.cssText='box-sizing:border-box;width:min(100%,380px);background:#fff;color:#222;border-radius:16px;padding:18px 12px;text-align:center;box-shadow:0 8px 40px #0003';
  const title=document.createElement('strong');
  title.textContent=ar?'التحقق الأمني':'Security verification';
  const status=document.createElement('p');
  status.setAttribute('role','status');
  status.style.cssText='font-size:13px;line-height:1.5;margin:12px 0;color:#555';
  status.textContent=ar?'يرجى إكمال التحقق لتأكيد طلبك.':'Please complete verification to confirm your order.';
  const slot=document.createElement('div');
  slot.style.cssText='width:100%;min-height:65px;display:flex;justify-content:center';
  const cancel=document.createElement('button');
  cancel.type='button';cancel.textContent=ar?'إلغاء':'Cancel';
  cancel.style.cssText='margin-top:12px;border:1px solid #ddd;border-radius:8px;background:#fff;color:#333;padding:8px 18px;cursor:pointer';
  panel.append(title,status,slot,cancel);container.append(panel);document.body.append(container);
  let widget,settled=false,retries=0,timer;
  const cleanup=()=>{clearTimeout(timer);try{if(widget!==undefined)api.remove(widget);}catch(_){}container.remove();};
  const done=(token,error)=>{
   if(settled)return;settled=true;cleanup();
   if(error)reject(new Error(error));else resolve(token);
  };
  const onError=code=>{
   if(settled)return true;
   const detail=String(code||'unknown').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,30);
   console.warn('Turnstile verification error:',detail);
   if(['110100','110110','110200','200100'].includes(detail)){done(null,'anti_bot_failed:'+detail);return true;}
   if(++retries<=2){
    status.textContent=ar?'تعذر التحقق مؤقتاً، جارٍ إعادة المحاولة…':'Temporary verification error. Retrying…';
    return false; // Allow Turnstile's own bounded automatic retry.
   }
   done(null,'anti_bot_failed:'+detail);return true;
  };
  cancel.onclick=()=>done(null,'anti_bot_cancelled');
  timer=setTimeout(()=>done(null,'anti_bot_timeout'),120000);
  try{
   widget=api.render(slot,{sitekey,action:'checkout',size:'flexible',language:ar?'ar':'en',retry:'auto','retry-interval':3000,'refresh-expired':'auto','refresh-timeout':'auto',
    callback:token=>{if(typeof token==='string'&&token)done(token);else done(null,'anti_bot_required');},
    'error-callback':onError,
    'unsupported-callback':()=>done(null,'anti_bot_unsupported'),
    'timeout-callback':()=>{status.textContent=ar?'انتهت مهلة التحقق، يرجى المحاولة مجدداً.':'Verification timed out. Please try again.';},
    'expired-callback':()=>{status.textContent=ar?'جارٍ تحديث التحقق…':'Refreshing verification…';}
   });
   if(settled&&widget!==undefined){try{api.remove(widget);}catch(_){}}
  }catch(error){console.warn('Turnstile render error:',error);done(null,'anti_bot_unavailable');}
 });
}
