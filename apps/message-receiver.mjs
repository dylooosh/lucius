import{readFile}from'node:fs/promises';import pg from'pg';
import{PgDatabase}from'../packages/ledger.mjs';import{runtimeConfig}from'../packages/runtime-config.mjs';import{EncryptedCredentialStore}from'../packages/credential-store.mjs';import{createMessageReceiver}from'../packages/message-ingress.mjs';
await runtimeConfig();
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:2}),db=new PgDatabase(pool);
const auth=new EncryptedCredentialStore('/var/lib/lucius/relay-auth',await readFile('/etc/lucius/credential.key'));
import {spawn} from 'node:child_process';
let running=false,queued=false;
function wake(){
 if(running){queued=true;return;}
 running=true;
 const worker=spawn(process.execPath,['/opt/lucius/apps/worker.mjs'],{cwd:'/opt/lucius',stdio:['ignore','inherit','inherit']});
 worker.on('error',()=>console.error('worker_start_failed'));
 worker.once('close',()=>{running=false;if(queued){queued=false;wake();}});
}
const server=createMessageReceiver({db,onSaved:wake,config:runtimeConfig,signingState:()=>auth.withLock(()=>auth.read())});
server.listen(4320,'127.0.0.1');
server.on('error',()=>{console.error(JSON.stringify({messageReceiverUnavailable:true}));process.exitCode=1;});
process.on('SIGTERM',()=>{server.close(()=>pool.end());setTimeout(()=>process.exit(0),5000).unref();});
