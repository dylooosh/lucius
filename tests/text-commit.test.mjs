import test from 'node:test';import assert from 'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{readFile}from'node:fs/promises';
import{Ledger}from'../packages/ledger.mjs';import{planReply}from'../packages/conversation.mjs';import{refreshCommittedTextReply}from'../packages/text-commit.mjs';
async function fixture(){
 const db=new PGlite();for(const name of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);
 await db.query("INSERT INTO questions(owner_id,id,state,text) VALUES('owner','onboarding:account-coverage','open','Account coverage')");
 await new Ledger(db).applyIntent({owner:'owner',messageId:'answer',providerKey:'provider-answer',channel:'text',content:'All connected',expectedVersion:0,intent:{type:'answer_question',questionId:'onboarding:account-coverage',answer:'All connected',coverageComplete:true},ackPayload:{bubbles:['Saved your answer.']}});
 return db;
}
test('Text acknowledgements use refreshed committed facts, retain natural bubbles and cannot perform another mutation',async()=>{
 const db=await fixture();try{
  const args={db,ownerId:'owner',messageId:'answer',message:'All connected',intent:{type:'answer_question'}};
  const planner=async request=>{
   assert.equal(Number(request.owner.version),1);assert.equal(request.conversationPhase,'after_commit');assert.equal(request.committedChange.type,'answer_question');
   assert.equal((await db.query("SELECT state FROM questions WHERE id='onboarding:account-coverage'")).rows[0].state,'answered');
   return {intent:null,bubbles:['Good, that gives me the account picture.','Anything else you wanted me to look at?'],questionIds:[]};
  };
  await refreshCommittedTextReply({...args,planner});
  const payload=async()=>(await db.query("SELECT payload FROM outbox WHERE key='ack:provider-answer'")).rows[0].payload;
  assert.equal((await payload()).bubbles.length,2);assert.equal((await db.query('SELECT version FROM owners')).rows[0].version,1);
  const before=await payload();
  await assert.rejects(refreshCommittedTextReply({...args,planner:async()=>({intent:{type:'stop_calls'},bubbles:['Done']})}),/unexpected_text_mutation/);assert.deepEqual(await payload(),before);
  await assert.rejects(refreshCommittedTextReply({...args,planner:async()=>{await db.query("UPDATE owners SET version=version+1");return {intent:null,bubbles:['Stale response']};}}),/stale_version/);assert.deepEqual(await payload(),before);
 }finally{await db.close();}
});
test('Planner permits a truthful committed text receipt and rejects a second mutation before producing text',async()=>{
 const db=await fixture();try{
  const owner=(await db.query('SELECT * FROM owners')).rows[0],base={db,owner,message:'All connected',conversationPhase:'after_commit',committedChange:{type:'answer_question',acknowledgement:'Saved your answer.'}};
  const infer=async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:["I've recorded that. Anything else you want to cover?"],question_ids:[],intent_json:null})}]}]});
  assert.match((await planReply({...base,infer})).reply,/recorded/);
  await assert.rejects(planReply({...base,infer:async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:[],question_ids:[],intent_json:JSON.stringify({type:'stop_calls'})})}]}]})}),/unexpected_text_mutation/);
 }finally{await db.close();}
});
