// Read-only, phone-authenticated order lookup. No payment or inventory writes.
function kdLookupPhone(value) {
  let s=String(value??'').trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660)).replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).replace(/[\u200e\u200f\u061c]/g,'');
  if(!/^[+0-9(). \-]+$/.test(s)||s.length>40)return '';
  const d=s.replace(/\D/g,'');
  if(s.startsWith('+'))s='+'+d;
  else if(d.startsWith('00'))s='+'+d.slice(2);
  else if(/^05\d{8}$/.test(d))s='+971'+d.slice(1);
  else s='+'+d;
  return /^\+[1-9]\d{6,14}$/.test(s)?s:'';
}
function kdLookupPhoneVariants(phone,raw) {
  const d=phone.slice(1);
  const values=[phone,d,'00'+d];
  if(/^9715\d{8}$/.test(d)){
    const local='0'+d.slice(3);
    values.push(local,local.slice(0,3)+' '+local.slice(3,6)+' '+local.slice(6),'+971 '+d.slice(3),'+971 '+d.slice(3,5)+' '+d.slice(5,8)+' '+d.slice(8));
  }
  if(typeof raw==='string'&&raw.length<=40&&kdLookupPhone(raw)===phone)values.push(raw.trim());
  return [...new Set(values)].slice(0,10);
}
async function kdVerifyCustomerPhone(token,cfg,net=fetch,now=Math.floor(Date.now()/1000)) {
  try {
    if(typeof token!=='string'||token.length>12000)throw Error();
    const p=token.split('.');if(p.length!==3)throw Error();
    const h=JSON.parse(new TextDecoder().decode(decode(p[0]))),c=JSON.parse(new TextDecoder().decode(decode(p[1])));
    const phone=kdLookupPhone(c.phone_number);
    if(h.alg!=='RS256'||typeof h.kid!=='string'||h.kid.length>200||c.aud!==cfg.projectId||c.iss!=='https://securetoken.google.com/'+cfg.projectId||typeof c.sub!=='string'||!c.sub||c.sub.length>128||c.firebase?.tenant||c.firebase?.sign_in_provider!=='phone'||!phone||!Number.isFinite(c.exp)||c.exp<=now||!Number.isFinite(c.iat)||c.iat>now+60||!Number.isFinite(c.auth_time)||c.auth_time>now+60||c.auth_time<now-3600)throw Error();
    const r=await net(jwksURL,{redirect:'manual',signal:AbortSignal.timeout(10000)});
    if(!r.ok)throw Error();
    const jwk=(await r.json()).keys?.find(k=>k.kid===h.kid&&k.kty==='RSA'&&k.alg==='RS256');
    if(!jwk)throw Error();
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(p[2]),new TextEncoder().encode(p[0]+'.'+p[1])))throw Error();
    return phone;
  } catch {throw new Fault('phone_verification_required',401);}
}
function kdLookupOwnsOrder(order,phone) {
  // Prefer the primary stored phone, never a secondary conflicting field.
  return !!order&&kdLookupPhone(order.customer?.phone||order.customerPhone||'')===phone;
}
function kdLookupPublicOrder(order,id) {
  return {id,createdAt:String(order.createdAt||''),status:String(order.status||'new'),payment:String(order.payment||''),paymentStatus:String(order.paymentStatus||''),refundStatus:String(order.refundStatus||''),inventoryStatus:String(order.inventoryStatus||''),total:Number(order.total)||0,deliveryFee:Number(order.deliveryFee)||0,
    items:(Array.isArray(order.items)?order.items:[]).slice(0,99).map(i=>({id:String(i.id||i.productId||''),code:String(i.code||''),name:String(i.name||i.nameAr||''),qty:Number(i.qty||i.quantity)||1,price:Number(i.price)||0,imageIndex:Math.max(0,Number(i.imageIndex)||0),imageUrl:/^https:\/\//i.test(String(i.imageUrl||''))?String(i.imageUrl).slice(0,1200):''}))};
}
async function kdCustomerLookup(request,body,cfg,store,net) {
  if(!body||Array.isArray(body)||Object.keys(body).some(k=>!['orderId','phone'].includes(k))||typeof body.phone!=='string'||body.phone.length>40||typeof body.orderId!=='string'||(body.orderId&&!/^KD-\d{4,12}$/.test(body.orderId)))throw new Fault('invalid_request',400);
  const token=request.headers.get('Authorization')?.replace(/^Bearer /,'');
  const phone=await kdVerifyCustomerPhone(token,cfg,net);
  if(body.phone&&kdLookupPhone(body.phone)!==phone)throw new Fault('phone_verification_required',401);
  if(body.orderId){
    const order=(await store.get('orders/'+body.orderId))?.data;
    return {orders:kdLookupOwnsOrder(order,phone)?[kdLookupPublicOrder(order,body.orderId)]:[],limited:false};
  }
  const rows=await store.kdOrdersByPhone(kdLookupPhoneVariants(phone,body.phone));
  const found=new Map();
  for(const row of rows){
    if(/^KD-\d{4,12}$/.test(row.id)&&kdLookupOwnsOrder(row.data,phone))found.set(row.id,kdLookupPublicOrder(row.data,row.id));
  }
  const sorted=[...found.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  return {orders:sorted.slice(0,100),limited:rows.length>=200||sorted.length>100};
}

// Store adapter (insert inside the existing createStore closure).
  async function kdOrdersByPhone(values) {
    const queries=await Promise.all(["customer.phone","customerPhone"].map(fieldPath=>call(":runQuery","POST",{structuredQuery:{from:[{collectionId:"orders"}],where:{fieldFilter:{field:{fieldPath},op:"IN",value:{arrayValue:{values:values.map(stringValue=>({stringValue}))}}}},limit:100}})));
    return queries.flat().filter(r=>r.document).map(r=>({id:r.document.name.split("/").pop(),data:unpack({mapValue:{fields:r.document.fields||{}}})}));
  }
