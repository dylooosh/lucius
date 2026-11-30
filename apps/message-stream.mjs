import{spawn}from'node:child_process';import{readFile}from'node:fs/promises';import{EncryptedCredentialStore}from'../packages/credential-store.mjs';import{relayStartupState}from'../packages/webhook-auth.mjs';
// Capture the official CLI's signing material privately, never in logs or argv.
const store=new EncryptedCredentialStore('/var/lib/lucius/relay-auth',await readFile('/etc/lucius/credential.key'));
const child=spawn('/usr/local/bin/linq',['webhooks','listen','--events','message.received,message.sent,message.delivered,message.read,message.failed','--forward-to','http://127.0.0.1:4320/linq'],{stdio:['ignore','pipe','pipe'],env:{HOME:'/var/lib/lucius',PATH:'/usr/local/bin:/usr/bin:/bin',NODE_ENV:'production',NO_COLOR:'1'}});
let buffer='',state={},persisted=false,stopping=false,writing=Promise.resolve(),notedError=false;
child.stdout.on('data',chunk=>{
 buffer+=chunk.toString('utf8');if(buffer.length>8192&&!buffer.includes('\n')){buffer='';return;}
 let at;while((at=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,at);buffer=buffer.slice(at+1);if(line.length>4096)continue;
  try{state=relayStartupState(line,state);}catch{continue;}
  if(state.secret&&state.subscriptionId&&!persisted){persisted=true;const saved={...state,createdAt:new Date().toISOString()};writing=store.withLock(()=>store.write(saved)).then(()=>console.log(JSON.stringify({authenticatedRelayReady:true}))).catch(()=>{console.error(JSON.stringify({relaySigningStateUnavailable:true}));child.kill('SIGTERM');});}
 }
});
child.stderr.on('data',()=>{if(!notedError){notedError=true;console.error(JSON.stringify({relayCliDiagnostic:true}));}});
child.on('error',()=>{console.error(JSON.stringify({relayProcessUnavailable:true}));process.exitCode=1;});
child.on('close',async code=>{
 await writing;
 if(state.subscriptionId)await store.withLock(async()=>{const current=await store.read();if(current?.subscriptionId===state.subscriptionId)await store.write({closedAt:new Date().toISOString()});}).catch(()=>{});
 if(!stopping){console.error(JSON.stringify({relayStreamStopped:true}));process.exitCode=code||1;}
});
function stop(){if(stopping)return;stopping=true;child.kill('SIGTERM');setTimeout(()=>child.kill('SIGKILL'),10000).unref();}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
