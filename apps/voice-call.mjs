import pg from'pg';import{readFile,mkdir,mkdtemp,rm}from'node:fs/promises';import{randomUUID}from'node:crypto';import{spawn}from'node:child_process';import{createInterface}from'node:readline';
import{runtimeConfig}from'../packages/runtime-config.mjs';import{EncryptedCredentialStore}from'../packages/credential-store.mjs';import{Ledger,PgDatabase}from'../packages/ledger.mjs';import{planReply,commitReply}from'../packages/conversation.mjs';import{deliverOne,recoverInterruptedSends}from'../packages/delivery.mjs';
import{nextCheckIn}from'../packages/call-state.mjs';
import{voiceOpening}from'../packages/voice-wording.mjs';
process.umask(0o077);
const cfg=await runtimeConfig();
const audioCheck=process.argv.includes('--audio-check');
if(!cfg.liveCalls&&!process.argv.includes('--approved-test'))throw Error('live_calls_disabled');
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:4}),db=new PgDatabase(pool),ledger=new Ledger(db),lock=await pool.connect();
let child,timer,sessionId,owner,feedbackQuestion,tempDirectory,closed=false,recognitionRetried=false,turn=0,outcome={connected:false};const pending=new Map(),events=[],readers=[],mediaDiagnostics=[];
function emit(event){const waiter=readers.shift();if(waiter)waiter(event);else events.push(event);}
const next=()=>events.length?Promise.resolve(events.shift()):new Promise(resolve=>readers.push(resolve));
function speak(text,listen=true){
 const id=randomUUID();return new Promise((resolve,reject)=>{
  if(closed||!child?.stdin.writable)return reject(Error('call_ended'));
  const timeout=setTimeout(()=>{pending.delete(id);reject(Error('speech_timeout'));},60000);
  pending.set(id,{resolve:event=>{clearTimeout(timeout);if(event.ended)reject(Error('call_ended'));else resolve({id:'voice:'+sessionId+':'+id});},reject:error=>{clearTimeout(timeout);reject(error);}});
  child.stdin.write(JSON.stringify({action:'speak',id,text,listen})+'\n');
 });
}
async function deliver(key,listen){
 return deliverOne(db,{send:async({payload})=>speak(payload.bubbles.join(' '),listen)},{enabled:true,channels:['voice'],key});
}
try{
 if(!(await lock.query('SELECT pg_try_advisory_lock(719343) AS locked')).rows[0].locked)throw Error('call_busy');
 owner=(await db.query('SELECT * FROM owners')).rows[0];if(!owner)throw Error('owner_configuration');
 if(owner.settings.callsOptOut&&!process.argv.includes('--approved-test'))throw Error('calls_opted_out');
 const speechHealth=await fetch('http://127.0.0.1:8642/health',{signal:AbortSignal.timeout(1500)});if(!speechHealth.ok)throw Error('recognition_unavailable_before_dial');
 await recoverInterruptedSends(db,{channels:['voice']});
 const key=await readFile('/etc/lucius/credential.key'),auth=new EncryptedCredentialStore('/var/lib/lucius/auth',key);
 const sipStore=new EncryptedCredentialStore('/var/lib/lucius/sip-auth',key),sip=await sipStore.withLock(()=>sipStore.read());
 if(sip.callee!==cfg.sipCallee)throw Error('unexpected_voice_destination');
 if(audioCheck){feedbackQuestion={id:'voice-check:'+randomUUID(),text:'How do I sound now?'};await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES($1,$2,'open',$3)",[owner.id,feedbackQuestion.id,feedbackQuestion.text]);}
 let opening=audioCheck?{reply:voiceOpening([feedbackQuestion]),intent:null,questions:[feedbackQuestion]}:await planReply({db,owner,auth,message:'Begin a brief voice check-in. Ask only the single highest-priority unresolved question. Do not list the allocation.',channel:'voice'});
 if(opening.intent||opening.reply.length>700)throw Error('invalid_opening');
 opening.reply=voiceOpening(opening.questions);
 sessionId=randomUUID();await db.query("INSERT INTO call_sessions(owner_id,id,state,question_ids) VALUES($1,$2,'preparing',$3)",[owner.id,sessionId,JSON.stringify(opening.questions.map(q=>q.id))]);
 await mkdir('/var/lib/lucius/voice-tmp',{recursive:true,mode:0o700});tempDirectory=await mkdtemp('/var/lib/lucius/voice-tmp/session-');
 child=spawn('/var/lib/lucius/voice-build/venv/bin/python',['/opt/lucius/voice/bridge.py'],{stdio:['pipe','pipe','ignore'],detached:true,env:{...process.env,TMPDIR:tempDirectory}});
 child.stdin.on('error',()=>{});
 timer=setTimeout(()=>{try{process.kill(-child.pid,'SIGTERM');}catch{}},240000);
 createInterface({input:child.stdout}).on('line',line=>{
  if(!line.startsWith('LUCIUS:')||line.length>25000)return;
  try{const event=JSON.parse(line.slice(7));if(event.event==='spoke'){mediaDiagnostics.push({interrupted:event.interrupted===true,media:event.media||{},timing:event.timing||{}});pending.get(event.id)?.resolve(event);pending.delete(event.id);}else emit(event);}catch{}
 });
 child.on('error',()=>emit({event:'ended',reason:'voice_unavailable'}));
 child.on('exit',()=>{closed=true;for(const p of pending.values())p.reject(Error('call_ended'));pending.clear();emit({event:'ended',reason:'disconnected'});});
 child.stdin.write(JSON.stringify({...sip,publicIp:cfg.publicIp,audioCheck})+'\n');
 for(;;){
  const event=await next();if(event.event==='dialing'){console.log(JSON.stringify({voiceDialing:true}));continue;}
  if(event.event==='ended'){outcome={...outcome,reason:event.reason,sipStatus:event.sipStatus||null,sipState:event.sipState??null,phase:event.phase||null,errorType:event.errorType||null};console.log(JSON.stringify({voiceOutcome:outcome}));break;}
  if(event.event==='connected'){
   outcome.connected=true;
   console.log(JSON.stringify({voiceConnected:true,codec:event.codec||'unknown',codecClockRate:event.codecClockRate||null}));
   const current=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
   if(!audioCheck&&Number(current.version)!==Number(owner.version)){owner=current;opening=await planReply({db,owner,auth,message:'Begin a brief voice check-in using the current open question only.',channel:'voice'});if(opening.intent)throw Error('invalid_opening');opening.reply=voiceOpening(opening.questions);}
   await db.query("UPDATE call_sessions SET state='connected' WHERE owner_id=$1 AND id=$2",[owner.id,sessionId]);
   const outKey='voice:'+sessionId+':opening';await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4)",[owner.id,randomUUID(),outKey,{bubbles:[opening.reply]}]);
   if((await deliver(outKey,true)).uncertain)break;
  }
  if(event.event!=='heard')continue;
  if(event.ended)break;
  if(!event.text?.trim()){
   if(['uncertain','unavailable'].includes(event.recognitionStatus)){
    const repeat=!recognitionRetried;recognitionRetried=true;
    const key='voice:'+sessionId+':recognition-'+(repeat?'retry':'held');
    const text=repeat?"I didn't catch that, could you say it once more?":"I couldn't make that out, so let's leave it there.";
    await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4) ON CONFLICT DO NOTHING",[owner.id,randomUUID(),key,{bubbles:[text]}]);
    if((await deliver(key,repeat)).uncertain||!repeat)break;
    continue;
   }
   break;
  }
  turn++;const messageId=randomUUID(),providerKey='voice:'+sessionId+':'+turn;
  await db.query("INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES($1,$2,$3,'voice','inbound',$4)",[owner.id,messageId,providerKey,event.text.slice(0,2000)]);
  owner=(await db.query('SELECT * FROM owners WHERE id=$1',[owner.id])).rows[0];
  if(/\b(?:stop calling|do not call|don['’]t call|no more calls)\b/i.test(event.text)){
   await ledger.applyStoredIntent({owner:owner.id,messageId,expectedVersion:Number(owner.version),intent:{type:'stop_calls'},ackPayload:{bubbles:['Calls are off. Goodbye.']}});
   await deliver('ack:'+providerKey,false);break;
  }
  if(audioCheck){
   await ledger.applyStoredIntent({owner:owner.id,messageId,expectedVersion:Number(owner.version),intent:{type:'answer_question',questionId:feedbackQuestion.id,answer:event.text.slice(0,2000)},ackPayload:{bubbles:['Thanks for checking that with me.']}});
   await deliver('ack:'+providerKey,false);break;
  }
  const busy=/\b(?:busy|not now|later|stop|hang up|goodbye)\b/i.test(event.text);
  if(busy){
   const questions=(await db.query("SELECT id FROM questions WHERE owner_id=$1 AND state='open'",[owner.id])).rows;
   if(questions.length)await ledger.applyStoredIntent({owner:owner.id,messageId,expectedVersion:Number(owner.version),intent:{type:'defer_questions',questionIds:questions.map(q=>q.id),until:nextCheckIn(new Date())},ackPayload:{bubbles:['Understood. The unresolved questions can wait for your next check-in.']}});
   else await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,'voice',$4)",[owner.id,randomUUID(),'ack:'+providerKey,{bubbles:['Understood. Goodbye.']}]);
   await deliver('ack:'+providerKey,false);break;
  }
  const plan=await planReply({db,owner,auth,message:event.text,channel:'voice'});
  if(plan.reply.length>700)throw Error('voice_reply_too_long');
  await commitReply({db,ledger,owner,messageId,key:'reply:'+providerKey,...plan,channel:'voice'});
  const keyToSend=plan.intent?'ack:'+providerKey:'reply:'+providerKey;
  const remaining=(await db.query("SELECT count(*)::integer AS n FROM questions WHERE owner_id=$1 AND state='open'",[owner.id])).rows[0].n;
  if((await deliver(keyToSend,turn<3&&remaining>0)).uncertain||turn>=3||!remaining)break;
 }
}catch(error){console.log(JSON.stringify({voiceHeld:true,error:error.code||'conversation_unavailable'}));process.exitCode=1;}
finally{
 if(child&&!closed){if(outcome.connected)await new Promise(resolve=>setTimeout(resolve,800));child.stdin.end(JSON.stringify({action:'end'})+'\n');await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{try{process.kill(-child.pid,'SIGTERM');}catch{}resolve();},5000).unref();});}
 clearTimeout(timer);
 if(tempDirectory)await rm(tempDirectory,{recursive:true,force:true});
 if(feedbackQuestion)await db.query("UPDATE questions SET state='suppressed' WHERE owner_id=$1 AND id=$2 AND state='open'",[owner.id,feedbackQuestion.id]);
 if(sessionId)await db.query("UPDATE call_sessions SET state='ended' WHERE owner_id=$1 AND id=$2",[owner.id,sessionId]);
 if(sessionId&&mediaDiagnostics.length)await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'voice_media_diagnostics',$3,$4)",[randomUUID(),owner.id,sessionId,{turns:mediaDiagnostics}]);
 if(sessionId)await db.query("INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,'voice_call_outcome',$3,$4)",[randomUUID(),owner.id,sessionId,outcome]);
 await lock.query('SELECT pg_advisory_unlock(719343)');lock.release();await pool.end();
 console.log(JSON.stringify({voiceSessionEnded:true,receivedTurns:turn}));
}
