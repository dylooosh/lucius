import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {ownerRequestedHangup,voiceInputAction} from '../packages/voice-policy.mjs';import {planReply} from '../packages/conversation.mjs';import {refreshCommittedVoiceReply} from '../packages/voice-commit.mjs';import {Ledger} from '../packages/ledger.mjs';

test('Only an explicit current sign-off authorizes hanging up; silence and an ordinary thanks keep listening',()=>{
 for(const input of ["That's all",'Bye','Thanks, Lucius','Thank you Lucius','Please hang up',"That should be everything, Lewis.","That's all. Bye.",'Could you hang up?','All right, that is all.'])assert.equal(ownerRequestedHangup(input),true,input);
 for(const input of ['', 'No', 'Thanks', 'I am thinking',"Don't hang up",'What happens when I say bye?',"Thanks Lucius, but what about rent?",'I can pay that later',"That's all rent"] )assert.equal(ownerRequestedHangup(input),false,input);
 for(let i=0;i<20;i++)assert.equal(voiceInputAction({text:'',recognitionStatus:'silence',ended:false}),'listen');
 assert.equal(voiceInputAction({text:'',recognitionStatus:'uncertain'}),'clarify');
 assert.equal(voiceInputAction({ended:true}),'ended');
});

async function fixture(){
 const db=new PGlite();for(const file of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+file,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);return db;
}
test('Voice permits GPT conversational follow-ups while a model end flag cannot grant itself hang-up permission',async()=>{
 const db=await fixture();try{
 const owner=(await db.query('SELECT * FROM owners')).rows[0];
 let captured;
 const infer=async(_auth,request)=>{captured=JSON.parse(request.input[1].content);return {output:[{content:[{type:'output_text',text:JSON.stringify({reply:'Does that answer your question?',intent_json:null,end_call:true})}]}]};};
 const plan=await planReply({db,owner,message:'Explain that again',channel:'voice',voiceSession:{mayEndCall:false},infer});
 assert.equal(plan.reply,'Does that answer your question?');assert.equal(plan.shouldEndCall,false);
 assert.ok(plan.questions.length);assert.ok(plan.questions.every(q=>typeof q.text==='string'));
 assert.equal(captured.data.questions[0].text,undefined);assert.equal(captured.renderFacts['question.'+plan.questions[0].id],plan.questions[0].text);
 assert.equal(captured.data.facts.transactionIds,undefined);assert.equal(captured.data.facts.transactionCount,plan.facts.transactionIds.length);
 await assert.rejects(planReply({db,owner,message:'Explain that again',channel:'text',infer}),/untracked_question/);
 }finally{await db.close();}
});
test('A GPT acknowledgement reads the committed version and cannot execute a second mutation',async()=>{
 const db=await fixture();try{
 await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES('owner','onboarding:account-coverage','open','Are your accounts connected?')");
 const ledger=new Ledger(db);await ledger.applyIntent({owner:'owner',messageId:'answer',providerKey:'answer',channel:'voice',content:'All connected',expectedVersion:0,intent:{type:'answer_question',questionId:'onboarding:account-coverage',answer:'All connected',coverageComplete:true},ackPayload:{bubbles:['Backend receipt']}});
 const intent={type:'answer_question'};
 const planner=async args=>{
  assert.equal(Number(args.owner.version),1);assert.equal(args.voiceSession.phase,'after_commit');
  assert.equal((await db.query("SELECT state FROM questions WHERE id='onboarding:account-coverage'")).rows[0].state,'answered');
  return {reply:'Great, that gives me the account picture. Is there a particular account you want to discuss?',intent:null};
 };
 await refreshCommittedVoiceReply({db,ownerId:'owner',key:'ack:answer',message:'All connected',intent,voiceSession:{mayEndCall:false},planner});
 const payload=(await db.query("SELECT payload FROM outbox WHERE key='ack:answer'")).rows[0].payload;
 assert.match(payload.bubbles[0],/particular account/);assert.equal((await db.query('SELECT version FROM owners')).rows[0].version,1);
 await assert.rejects(refreshCommittedVoiceReply({db,ownerId:'owner',key:'ack:answer',message:'All connected',intent,voiceSession:{},planner:async()=>({reply:'No',intent:{type:'stop_calls'}})}),/unexpected_voice_mutation/);
 }finally{await db.close();}
});

test('uncertain speech and interrupted or stale confirmations cannot classify a pair',async()=>{
 const {reviewSpeech}=await import('../packages/voice-turn.mjs');
 const {formatSpeechText}=await import('../packages/voice-speech.mjs');
 const pair=[{id:'out',amountCents:24000,merchant:'Apple Cash payment'},{id:'in',amountCents:-24000,merchant:'Zelle from Example'}];
 const pendingPair={ids:['out','in'],version:5};
 for(const session of [{pendingPair,interrupted:true},{pendingPair,recognitionStatus:'uncertain'},{pendingPair:{...pendingPair,version:4}}]){
  assert(!reviewSpeech({small:{pair},message:'Yes.',intent:{type:'record_pass_through'},session,version:5}).intent);
 }
 assert.equal(voiceInputAction({text:'yes',recognitionStatus:'uncertain'}),'clarify');
 assert.equal(formatSpeechText('Was that a Apple Cash payment?'),'Was that an Apple Cash payment?');
 assert.equal(reviewSpeech({small:{pair},message:'I just passed it along.',intent:null,session:{},version:5}).intent,null);
});

test('simple receipt skips a second inference and only interrupted playback needs text recovery',async()=>{
 const db=await fixture();try{
  const {simpleReceipt,recoverVoiceReceipts,voiceReceipt}=await import('../packages/voice-receipts.mjs');
  const {deliverOne}=await import('../packages/delivery.mjs');
  const intent={type:'annotate_transaction',purpose:'spending'};
  assert(simpleReceipt(intent));assert(!simpleReceipt({type:'save_owner_guideline'}));
  await db.exec("INSERT INTO call_sessions VALUES('owner','abc','connected','[]')");
  for(const n of [1,2]){
   const key='ack:voice:abc:'+n;
   await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('owner',$1,$2,'voice',$3)",['receipt'+n,key,voiceReceipt(intent,'reply:voice:abc:'+n,n)]);
   await deliverOne(db,{send:async()=>({id:'audio'+n,interrupted:n===2})},{enabled:true,channels:['voice'],key});
  }
  await db.exec("UPDATE call_sessions SET state='ended'");
  assert.equal(await recoverVoiceReceipts(db,'owner'),1);assert.equal(await recoverVoiceReceipts(db,'owner'),0);
  assert.deepEqual((await db.query("select key from outbox where channel='text'")).rows,[{key:'operational:voice-receipt:receipt2'}]);
 }finally{await db.close();}
});
