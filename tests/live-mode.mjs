import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {StripeClient,validateStripeKey,normalizeTransaction} from '../server/crm/stripe.ts';
import {PaymentLinkClient,verifyWebhook} from '../server/crm/payment-links.ts';
const keys={test:'rk_test_'+'a'.repeat(24),live:'rk_live_'+'b'.repeat(24)};
for(const testing of [true,false]){
  const mode=testing?'test':'live',other=testing?'live':'test';let calls=0;
  const remote=async()=>{calls++;return Response.json({livemode:testing});};
  assert.throws(()=>validateStripeKey(keys[other],testing));
  assert.throws(()=>new PaymentLinkClient(keys[other],remote,testing));
  await assert.rejects(new StripeClient(keys[mode],remote,testing).verify());
  const links=new PaymentLinkClient(keys[mode],remote,testing);
  await assert.rejects(links.request('GET','/v1/balance'));
  const count=calls;
  await assert.rejects(links.request('GET','/v1/checkout/sessions/cs_'+other+'_abc'));
  await assert.rejects(links.request('POST','/v1/refunds'));
  assert.equal(calls,count,'Wrong-mode sessions and refund mutations must not reach Stripe');
  assert.throws(()=>normalizeTransaction({id:'txn_wrong',amount:100,fee:3,net:97,currency:'eur',type:'charge',created:1700000000,source:{object:'charge',livemode:testing,paid:true,status:'succeeded'}},testing));
  const secret='whsec_fixture',now=Date.now(),t=Math.floor(now/1000);
  for(const eventMode of [true,false]){
    const bytes=Buffer.from(JSON.stringify({id:'evt_fixture',livemode:eventMode}));
    const signature='t='+t+',v1='+createHmac('sha256',secret).update(t+'.').update(bytes).digest('hex');
    if(eventMode===!testing)assert.equal(verifyWebhook(bytes,signature,secret,now,testing).livemode,eventMode);
    else assert.throws(()=>verifyWebhook(bytes,signature,secret,now,testing));
    assert.throws(()=>verifyWebhook(bytes,signature,secret,now+301000,testing));
  }
}
assert.throws(()=>validateStripeKey('sk_live_'+'c'.repeat(24),false),'Unrestricted Live keys must be rejected');
console.log('PASS: isolated Live/Sandbox keys, response modes, signed event modes, stale signatures, denied sessions/refunds and unrestricted Live keys');
