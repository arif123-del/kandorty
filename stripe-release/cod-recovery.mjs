// Read-only recovery for an already committed COD order. The 256-bit checkout
// token and original request fingerprint are required; no inventory writes.
async function kdRecoverCod(input,cfg,store,secret){
  const normalized=normalizeCodRequest(input);
  const checkoutId=await hash(input.checkoutToken);
  const intent=(await store.get("cod_checkout_intents/"+checkoutId))?.data;
  if(!intent)return {registered:false};
  const fingerprint=await hash(JSON.stringify(normalized));
  if(intent.checkoutId!==checkoutId||intent.fingerprint!==fingerprint||intent.fulfilled!==true||!/^KD-\d{8}$/.test(intent.orderId||""))throw new Fault("checkout_conflict",409);
  const order=(await store.get("orders/"+intent.orderId))?.data;
  if(!order||order.id!==intent.orderId||order.payment!=="cod"||!/^[a-f0-9]{48}$/.test(order.editToken||""))throw new Fault("order_recovery_unavailable",503);
  return {registered:true,order:publicOrder(order),receipt:await issueReceipt(secret,cfg,{checkoutId,orderId:order.id}),manageToken:order.editToken,replay:true};
}