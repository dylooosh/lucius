import{createHmac,timingSafeEqual}from'node:crypto';
// Standard Webhooks authenticates original bytes, never re-serialized JSON.
export function signingKey(secret){
 if(typeof secret!=='string'||secret.length>512)throw Error('invalid_webhook_secret');
 const raw=secret.startsWith('whsec_')?secret.slice(6):secret,body=raw.replace(/=+$/,'');
 const key=body.length&&/^[A-Za-z0-9+/]+$/.test(body)?Buffer.from(raw,'base64'):body.length&&/^[A-Za-z0-9_-]+$/.test(body)?Buffer.from(raw,'base64url'):Buffer.from(raw,'utf8');
 if(key.length<16)throw Error('invalid_webhook_secret');return key;
}
export function verifyForwardedWebhook({body,headers,state,now=Date.now()}){
 if(!Buffer.isBuffer(body)||body.length>65536||!state?.secret||!state.subscriptionId)return false;
 const id=headers['webhook-id'],timestamp=headers['webhook-timestamp'],signatures=headers['webhook-signature'];
 if(typeof id!=='string'||!id||id.length>128||typeof timestamp!=='string'||!/^\d{1,12}$/.test(timestamp)||typeof signatures!=='string'||signatures.length>1024||headers['x-webhook-subscription-id']!==state.subscriptionId||Math.abs(now/1000-Number(timestamp))>300)return false;
 let expected;try{expected=createHmac('sha256',signingKey(state.secret)).update(id+'.'+timestamp+'.').update(body).digest();}catch{return false;}
 return signatures.split(' ').some(signature=>{
  if(!/^v1,[A-Za-z0-9+/]+={0,2}$/.test(signature))return false;
  const actual=Buffer.from(signature.slice(3),'base64');return actual.length===expected.length&&timingSafeEqual(actual,expected);
 });
}
export function relayStartupState(line,previous={}){
 const clean=line.replace(/\x1b\[[0-9;]*m/g,'').trim();
 const id=/^Webhook created: ([A-Za-z0-9_-]{1,128})$/.exec(clean),secret=/^Signing secret: (\S+)(?:\s|$)/.exec(clean);
 const next={...previous};if(id)next.subscriptionId=id[1];if(secret){signingKey(secret[1]);next.secret=secret[1];}return next;
}
