import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';import {Ledger} from '../packages/ledger.mjs';import {appendVoiceFollowup} from '../packages/voice-turn.mjs';
test('After a committed voice answer, the next spoken question comes from fresh unresolved state rather than the pre-commit reply',async()=>{
 const db=new PGlite();try{
 for(const f of ['001_core.sql','002_liabilities.sql'])await db.exec(await readFile(new URL('../migrations/'+f,import.meta.url),'utf8'));
 await db.query("INSERT INTO owners(id,settings) VALUES('owner',$1)",[{spendingBudgetCents:100000}]);
 await db.exec("INSERT INTO questions(owner_id,id,state,text) VALUES('owner','onboarding:account-coverage','open','Are all desired accounts connected?')");
 const ledger=new Ledger(db);await ledger.applyIntent({owner:'owner',messageId:'answer',providerKey:'answer',channel:'voice',content:'Yes',expectedVersion:0,intent:{type:'answer_question',questionId:'onboarding:account-coverage',answer:'Yes',coverageComplete:true},ackPayload:{bubbles:["All right, I've got that."]}});
 assert.equal(await appendVoiceFollowup(db,{ownerId:'owner',key:'ack:answer'}),true);
 assert.equal(await appendVoiceFollowup(db,{ownerId:'owner',key:'ack:answer'}),true);
 const payload=(await db.query('SELECT payload FROM outbox')).rows[0].payload;
 assert.equal(payload.bubbles.length,2);assert.ok(!payload.bubbles[1].includes('all desired accounts'));assert.equal(payload.questionIds.length,1);
 await db.query("UPDATE owners SET settings=jsonb_set(settings,'{callsOptOut}','true')");
 assert.equal(await appendVoiceFollowup(db,{ownerId:'owner',key:'ack:answer'}),false);
 }finally{await db.close();}
});
