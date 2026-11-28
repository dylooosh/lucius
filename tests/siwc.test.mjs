import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { beginSignIn, consumeCallback, newHostId, verifyIdentity, accessToken } from '../packages/siwc.mjs';
test('own app registration, stable host, PKCE, state and one-use callback',()=>{
  const hostId=newHostId(),redirectUri='http://127.0.0.1:4319/auth/callback';
  const {url,pending}=beginSignIn({hostId,redirectUri});const auth=new URL(url);
  assert.equal(auth.searchParams.get('agent_name_hint'),'Lucius');assert.equal(auth.searchParams.get('ext_agent_host_id'),hostId);
  assert.ok(auth.searchParams.get('code_challenge'));assert.ok(!url.includes(pending.verifier));
  const callback=`${redirectUri}?state=${pending.state}&code=synthetic&client_id=oaiapp_synthetic`;
  assert.throws(()=>consumeCallback(pending,callback.replace(pending.state,'invalid')));
  assert.equal(consumeCallback(pending,callback).clientId,'oaiapp_synthetic');
  assert.throws(()=>consumeCallback(pending,callback));
  const returning=beginSignIn({hostId,redirectUri,clientId:'oaiapp_synthetic'});
  assert.equal(new URL(returning.url).searchParams.has('agent_name_hint'),false);
  assert.throws(()=>consumeCallback(returning.pending,`${redirectUri}?state=${returning.pending.state}&code=x&client_id=wrong`));
});
test('signed identity rejects wrong nonce, client, subject and expiration',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const token=await new SignJWT({nonce:'n'}).setProtectedHeader({alg:'RS256'}).setIssuer('https://auth.openai.com').setAudience('client').setSubject('subject').setIssuedAt().setExpirationTime('5m').sign(privateKey);
  assert.equal(await verifyIdentity(token,{clientId:'client',nonce:'n'},publicKey),'subject');
  for(const options of [{clientId:'wrong',nonce:'n'},{clientId:'client',nonce:'wrong'},{clientId:'client',subject:'wrong'},{clientId:'client',receivedAt:Date.now()+86400000}]) await assert.rejects(()=>verifyIdentity(token,options,publicKey));
});
test('refresh checkpoints replacement on verification outage, never reuses consumed token',async()=>{
  let saved={clientId:'client',subject:'subject',scopes:['chatgpt.tokens.use.direct'],credentials:{access_token:'old',refresh_token:'refresh',expiresAt:0}};
  let requests=0;
  const store={withLock:fn=>fn(),read:async()=>saved,write:async value=>{saved=structuredClone(value);}};
  const request=async()=>{requests++;return new Response(JSON.stringify({access_token:'new',refresh_token:'replacement',id_token:'invalid',expires_in:3600}),{status:200});};
  await assert.rejects(()=>accessToken(store,{request}));assert.equal(saved.pendingRotation.data.refresh_token,'replacement');
  await assert.rejects(()=>accessToken(store,{request}));assert.equal(requests,1);
});
