import test from 'node:test';import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';import {readFile} from 'node:fs/promises';
import {deliverOne,recoverInterruptedSends} from '../packages/delivery.mjs';import {bubbleProgress} from '../packages/bubble-delivery.mjs';import {planReply,commitReply} from '../packages/conversation.mjs';import {Ledger} from '../packages/ledger.mjs';
async function fixture(bubbles=['First synthetic bubble.','Second synthetic bubble.','Third synthetic bubble.']){
 const db=new PGlite();for(const name of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);
 await db.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES('owner','message','reply:synthetic','text',$1)",[{bubbles}]);return db;
}
test('Several actionable persisted questions can share a reply without a question-count cap',async()=>{
 const db=await fixture();try{
 const owner=(await db.query('SELECT * FROM owners')).rows[0];let schema;
 const ids=['onboarding:account-coverage','onboarding:refund-policy'];
 const plan=await planReply({db,owner,message:'What information is missing?',infer:async(_auth,request)=>{schema=request.text.format.schema;return{output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['{{question.'+ids[0]+'}} {{question.'+ids[1]+'}}'],question_ids:ids,intent_json:null})}]}]};}});
 assert.equal(schema.properties.question_ids.maxItems,undefined);assert.deepEqual(plan.questionIds,ids);assert.match(plan.reply,/month/);
 }finally{await db.close();}
});
test('Model-written bubbles are sent individually in order, each with durable history and delivery identity',async()=>{
 const db=await fixture();try{
  const sent=[];const transport={send:async envelope=>{assert.equal(envelope.payload.bubbles.length,1);sent.push(envelope.payload.bubbles[0]);return{id:'synthetic-'+sent.length};}};
  assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{sent:true});
  assert.deepEqual(sent,['First synthetic bubble.','Second synthetic bubble.','Third synthetic bubble.']);
  assert.equal((await db.query('SELECT count(*) FROM messages')).rows[0].count,3);
  const row=(await db.query('SELECT * FROM outbox')).rows[0];assert.equal(row.state,'sent');assert.equal(row.provider_id,'synthetic-3');assert.ok(row.payload.bubbleDelivery.parts.every(p=>p.state==='sent'));
  await deliverOne(db,transport,{enabled:true});assert.equal(sent.length,3);
 }finally{await db.close();}
});
test('An uncertain middle bubble stops the sequence and is never blindly resent',async()=>{
 const db=await fixture();try{
  let count=0;const transport={send:async()=>{if(++count===2)throw Error('provider_timeout');return{id:'accepted-first'};}};
  assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{uncertain:true});
  await recoverInterruptedSends(db);assert.deepEqual(await deliverOne(db,transport,{enabled:true}),{empty:true});
  assert.equal(count,2);assert.equal((await db.query('SELECT count(*) FROM messages')).rows[0].count,1);
  assert.equal((await db.query('SELECT state FROM outbox')).rows[0].state,'uncertain');
 }finally{await db.close();}
});
test('Restart between accepted bubbles resumes only unsent bubbles; an in-flight unknown outcome is held',async()=>{
 for(const inFlight of [false,true]){
  const db=await fixture();try{
   const payload=(await db.query('SELECT payload FROM outbox')).rows[0].payload,progress=bubbleProgress(payload);
   progress.parts[0]={state:'sent',providerId:'previously-accepted'};
   if(inFlight)progress.parts[1].state='sending';
   await db.query("UPDATE outbox SET state='sending',payload=$1",[{...payload,bubbleDelivery:progress}]);
   await recoverInterruptedSends(db);
   const sent=[];await deliverOne(db,{send:async envelope=>{sent.push(envelope.payload.bubbles[0]);return{id:'new-'+sent.length};}},{enabled:true});
   assert.deepEqual(sent,inFlight?[]:['Second synthetic bubble.','Third synthetic bubble.']);
   assert.equal((await db.query('SELECT state FROM outbox')).rows[0].state,inFlight?'uncertain':'sent');
  }finally{await db.close();}
 }
});
test('Text guidance leaves model wording and soft bubble lengths intact; voice schema stays unchanged',async()=>{
 const db=await fixture();try{
  await db.query('DELETE FROM outbox');const owner=(await db.query('SELECT * FROM owners')).rows[0];let schema;
  const bubbles=['Here is the complete explanation.', 'This related explanation stays together even when a natural paragraph runs a little longer than the ordinary bubble guideline. Nothing is truncated.'];
  const infer=async(_auth,request)=>{schema=request.text.format.schema;return {output:[{content:[{type:'output_text',text:JSON.stringify({bubbles,intent_json:null})}]}]};};
  const plan=await planReply({db,owner,infer,message:'Explain the policy'});assert.deepEqual(plan.bubbles,bubbles);assert.ok(plan.bubbles[1].length>100);assert.equal(schema.properties.bubbles.type,'array');assert.equal(schema.properties.reply,undefined);
  await commitReply({db,ledger:new Ledger(db),owner,key:'reply:generated',...plan});assert.deepEqual((await db.query('SELECT payload FROM outbox')).rows[0].payload.bubbles,bubbles);
  await planReply({db,owner,channel:'voice',message:'Explain the policy',infer:async(_auth,request)=>{assert.equal(request.text.format.schema.properties.reply.type,'string');assert.equal(request.text.format.schema.properties.bubbles,undefined);return {output:[{content:[{type:'output_text',text:JSON.stringify({reply:'A synthetic spoken reply.',intent_json:null})}]}]};}});
 }finally{await db.close();}
});

test('Paragraph breaks create independent bubbles with no two-bubble cap or character splitting',async()=>{
 const db=await fixture();try{
  const owner=(await db.query('SELECT * FROM owners')).rows[0];const infer=async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({bubbles:['First thought.\n\nSecond thought.\n\nThird thought.','Fourth thought.'],question_ids:[],intent_json:null})}]}]});
  const plan=await planReply({db,owner,infer,message:'Explain the connected features'});assert.deepEqual(plan.bubbles,['First thought.','Second thought.','Third thought.','Fourth thought.']);
 }finally{await db.close();}
});
