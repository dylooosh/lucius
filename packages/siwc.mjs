// Independently authored implementation of the published SIWC protocol.
// No code from the noncommercial SIWC development kit is included.
import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { jwtVerify, createRemoteJWKSet } from 'jose';
import OpenAI from 'openai';
const ISSUER='https://auth.openai.com';
const RESOURCE='https://api.openai.com/v1';
const SCOPE='openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const keys=createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));
const opaque=()=>randomBytes(32).toString('base64url');
const fail=code=>Object.assign(new Error(code),{code});
export const newHostId=()=>`urn:uuid:${randomUUID()}`;
export function beginSignIn({hostId,clientId,subject,redirectUri}) {
  const redirect=new URL(redirectUri);
  if (redirect.protocol!=='http:' || redirect.hostname!=='127.0.0.1' || redirect.pathname!=='/auth/callback' || redirect.search || redirect.hash) throw fail('invalid_callback');
  if (!/^urn:uuid:[0-9a-f-]{36}$/i.test(hostId)) throw fail('invalid_host');
  const state=opaque(),nonce=opaque(),verifier=opaque();
  const params=new URLSearchParams({client_id:clientId||'dynamic_agent_client',ext_agent_host_id:hostId,response_type:'code',redirect_uri:redirectUri,scope:SCOPE,resource:RESOURCE,state,nonce,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  if (!clientId) params.set('agent_name_hint','Lucius');
  // Deliberately omit ID-token hints so opening the system browser never puts tokens in process arguments.
  return {url:`${ISSUER}/api/accounts/authorize?${params}`,pending:{state,nonce,verifier,clientId,subject,redirectUri,expiresAt:Date.now()+600000,consumed:false}};
}
export function consumeCallback(pending, callback) {
  if (pending.consumed || Date.now()>=pending.expiresAt) throw fail('expired_callback');
  const url=new URL(callback),expected=new URL(pending.redirectUri);
  if (url.origin!==expected.origin || url.pathname!==expected.pathname || url.searchParams.getAll('state').length!==1 || url.searchParams.get('state')!==pending.state) throw fail('invalid_callback');
  pending.consumed=true;
  if (url.searchParams.has('error')) throw fail('authorization_declined');
  const clientId=url.searchParams.get('client_id')||pending.clientId;
  if (!clientId || clientId==='dynamic_agent_client' || (pending.clientId && clientId!==pending.clientId)) throw fail('client_mismatch');
  const code=url.searchParams.get('code');
  if (!code || url.searchParams.getAll('code').length!==1) throw fail('missing_code');
  return {clientId,code};
}
export async function verifyIdentity(idToken,{clientId,nonce,subject,receivedAt},keySet=keys) {
  const {payload}=await jwtVerify(idToken,keySet,{issuer:ISSUER,audience:clientId,requiredClaims:['sub','iat','exp'],clockTolerance:5,...(receivedAt?{currentDate:new Date(receivedAt)}:{})});
  if ((nonce!==undefined && payload.nonce!==nonce) || (subject!==undefined && payload.sub!==subject) || typeof payload.sub!=='string' || !payload.sub) throw fail('identity_mismatch');
  return payload.sub;
}
async function requestTokens(body,request=fetch) {
  const result=await request(`${ISSUER}/api/accounts/oauth/token`,{method:'POST',body:new URLSearchParams(body),headers:{'content-type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(60000)});
  if (!result.ok) throw fail(`oauth_http_${result.status}`);
  const data=await result.json();
  if (typeof data.access_token!=='string' || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in<=0 || (data.refresh_token!==undefined && typeof data.refresh_token!=='string')) throw fail('invalid_token_response');
  return data;
}
function assertScope(scopes) {
  if (!scopes.includes('chatgpt.tokens.use.direct')) throw fail('inference_scope_missing');
}
export async function completeSignIn({pending,callback,store,request=fetch,keySet=keys}) {
  const {code,clientId}=consumeCallback(pending,callback);
  // Persist registration before code exchange so an expired code does not cause a second registration.
  return store.withLock(async()=>{
    const old=await store.read();
    if (old?.clientId && old.clientId!==clientId) throw fail('stored_client_mismatch');
    await store.write({...old,clientId});
    const data=await requestTokens({grant_type:'authorization_code',client_id:clientId,code,code_verifier:pending.verifier,redirect_uri:pending.redirectUri,resource:RESOURCE},request);
    const subject=await verifyIdentity(data.id_token,{clientId,nonce:pending.nonce,subject:pending.subject||old?.subject},keySet);
    const scopes=String(data.scope||'').split(' ');assertScope(scopes);
    await store.write({clientId,subject,scopes,credentials:{...data,expiresAt:Date.now()+data.expires_in*1000}});
    return {connected:true,sharing:true};
  });
}
export async function accessToken(store,{request=fetch,keySet=keys,now=Date.now()}={}) {
  // Store must supply an interprocess lock and encrypted atomic writes. No plaintext fallback.
  return store.withLock(async()=>{
    let saved=await store.read();
    if (!saved?.subject || !saved?.credentials) throw fail('sign_in_required');
    if (saved.pendingRotation) {
      const rotation=saved.pendingRotation;
      if (!Number.isSafeInteger(rotation.receivedAt) || rotation.receivedAt>now+5000) throw fail('invalid_rotation');
      await verifyIdentity(rotation.data.id_token,{clientId:saved.clientId,subject:saved.subject,receivedAt:rotation.receivedAt},keySet);
      saved={clientId:saved.clientId,subject:saved.subject,scopes:rotation.scopes,credentials:rotation.data};
      await store.write(saved);
    }
    assertScope(saved.scopes);
    if (saved.credentials.expiresAt<=now+60000) {
      if (!saved.credentials.refresh_token) throw fail('reauthentication_required');
      const data=await requestTokens({grant_type:'refresh_token',client_id:saved.clientId,refresh_token:saved.credentials.refresh_token,resource:RESOURCE},request);
      const scopes=data.scope===undefined?saved.scopes:String(data.scope).split(' ');
      const rotation={data:{...data,refresh_token:data.refresh_token||saved.credentials.refresh_token,expiresAt:now+data.expires_in*1000},scopes,receivedAt:now};
      if (data.id_token) {
        // Checkpoint the sole replacement before attempting online signature verification.
        await store.write({...saved,pendingRotation:rotation});
        await verifyIdentity(data.id_token,{clientId:saved.clientId,subject:saved.subject,receivedAt:now},keySet);
      }
      saved={clientId:saved.clientId,subject:saved.subject,scopes,credentials:rotation.data};
      await store.write(saved);assertScope(saved.scopes);
    }
    if (saved.credentials.expiresAt<=Date.now()) throw fail('token_expired');
    return saved.credentials.access_token;
  });
}
export async function generate(store,{model,input,tools,text,reasoning,onMetrics}) {
  const token=await accessToken(store);
  // Only record bounded usage metadata. Never log prompts, responses or credentials.
  const name=text?.format?.name;
  const task=/^[a-z_]{1,48}$/.test(name||'')?name:'other';
  const usage=async(status,counts={})=>{
   console.error(JSON.stringify({luciusInference:task,status,...counts}));
   try{await store.onUsage?.(task,{status,...counts});}catch{}
  };
  const client=new OpenAI({apiKey:token,baseURL:RESOURCE,organization:null,project:null,maxRetries:0,logLevel:'off',fetchOptions:{redirect:'error'},defaultHeaders:{authorization:`Bearer ${token}`,'openai-organization':null,'openai-project':null}});
  let completed,firstTextSeconds=null;const started=performance.now();
  try {
    const stream=await client.responses.create({model,input:typeof input==='string'?[{role:'user',content:input}]:input,store:false,stream:true,...(tools?{tools}:{}),...(text?{text}:{}),...(reasoning?{reasoning}:{})},{signal:AbortSignal.timeout(180000)});
    for await(const event of stream) {
      if (['response.failed','response.incomplete','error'].includes(event.type)){const failure=fail('inference_failed');const code=event.error?.code||event.response?.error?.code||event.code;if(/^[a-z_]{1,80}$/.test(code||''))failure.providerCode=code;throw failure;}
      if(event.type==='response.output_text.delta'&&event.delta?.length&&firstTextSeconds===null)firstTextSeconds=(performance.now()-started)/1000;
      if (event.type==='response.completed') completed=event.response;
    }
  } catch(error) {
    const sanitized=fail('inference_unavailable');
    if (Number.isInteger(error.status)) sanitized.status=error.status;
    const providerCode=error.providerCode||error.code;if(/^[a-z_]{1,80}$/.test(providerCode||''))sanitized.providerCode=providerCode;
    await usage('failed',{httpStatus:sanitized.status??null});
    throw sanitized;
  }
  if (!completed){await usage('interrupted');throw fail('stream_interrupted');}
  await usage('completed',{inputTokens:completed.usage?.input_tokens??null,cachedInputTokens:completed.usage?.input_tokens_details?.cached_tokens??null,outputTokens:completed.usage?.output_tokens??null});
  if(typeof onMetrics==='function')onMetrics({firstTextSeconds,totalSeconds:(performance.now()-started)/1000,inputTokens:completed.usage?.input_tokens??null,outputTokens:completed.usage?.output_tokens??null,reasoningTokens:completed.usage?.output_tokens_details?.reasoning_tokens??null,cachedInputTokens:completed.usage?.input_tokens_details?.cached_tokens??null});
  return completed;
}
