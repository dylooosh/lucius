import {linkRepaidCredit} from './repaid.mjs';
import{reminderWhen}from'./reminder-confirmation.mjs';
import{saveTransactionCategory}from'./transaction-categories.mjs';
import{saveCashFlow,deleteCashFlow,confirmCashFlowCoverage,confirmAvailableBalance,confirmCashFlowBasis}from'./cash-flow-schedules.mjs';
import{saveReminder}from'./reminders.mjs';
import { randomUUID } from 'node:crypto';
import { reconcile } from './finance.mjs';
import { validateIntent } from './planning.mjs';
const id = () => randomUUID();
export class Ledger {
  // db exposes query() and transaction(fn); PgDatabase supplies production SQL semantics.
  constructor(db) { this.db = db; }
  async sync(owner, item, source, observedAt) {
    // Fetch outside the DB transaction, then compare original cursor under row lock.
    const original = (await this.db.query('SELECT * FROM plaid_items WHERE owner_id=$1 AND id=$2',[owner,item])).rows[0];
    if (!original) throw new Error('unknown_item');
    let delta, cursor, historicalReady;
    for (let restart=0; ; restart++) {
      delta = { added:[], modified:[], removed:[] };
      cursor = original.cursor;
      historicalReady=false;
      let pages = 0;
      try {
        while (true) {
          const page = await source.sync(item, cursor);
          if (++pages > 1000) throw new Error('sync_page_cap');
          delta.added.push(...page.added); delta.modified.push(...page.modified); delta.removed.push(...page.removed);
          cursor = page.nextCursor;
          historicalReady=page.historicalReady===true;
          if (!page.hasMore) break;
        }
        break;
      } catch(error) {
        // Adapter maps only Plaid's documented pagination mutation to this code.
        if (error.code !== 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' || restart>=2) throw error;
      }
    }
    const providerUpdatedAt = await source.lastProviderUpdate(item);
    return this.db.transaction(async tx => {
      await tx.query('SELECT id FROM owners WHERE id=$1 FOR UPDATE',[owner]);
      const current = (await tx.query('SELECT * FROM plaid_items WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,item])).rows[0];
      if (current.cursor !== original.cursor) throw new Error('concurrent_sync_retry');
      const existing = (await tx.query('SELECT data FROM transactions WHERE owner_id=$1 AND item_id=$2',[owner,item])).rows.map(r=>r.data);
      const staged = reconcile(existing,delta,{baseline:!current.initialized, observedAt});
      const linked=new Map(staged.map(t=>[t.id,t]));
      const old = new Map(existing.map(t=>[t.id,JSON.stringify(t)]));
      for (const row of staged) {
        if (old.get(row.id) === JSON.stringify(row)) continue;
        const saved = await tx.query(`INSERT INTO transactions(owner_id,item_id,id,data) VALUES($1,$2,$3,$4)
          ON CONFLICT(owner_id,item_id,id) DO UPDATE SET data=excluded.data,revision=transactions.revision+1 RETURNING revision`,[owner,item,row.id,row]);
        const pending=linked.get(row.pendingId);
        if(!row.pending&&!row.removed&&pending?.pending&&pending.supersededBy===row.id&&pending.accountId===row.accountId&&Math.sign(pending.amountCents)===Math.sign(row.amountCents)){
          // Keep the owner's decision and original provenance, never overwrite a later edit.
          await tx.query(`INSERT INTO transaction_annotations(owner_id,transaction_id,purpose,source_message,version)
            SELECT owner_id,$3,purpose,source_message,version FROM transaction_annotations
            WHERE owner_id=$1 AND transaction_id=$2 AND NOT EXISTS(SELECT FROM transaction_annotations WHERE owner_id=$1 AND transaction_id=$3)
            ORDER BY version DESC LIMIT 1 ON CONFLICT DO NOTHING`,[owner,pending.id,row.id]);
          const note=(await tx.query("SELECT version,definition FROM rules WHERE owner_id=$1 AND id=$2 AND revoked_at IS NULL",[owner,'transaction-note:'+pending.id])).rows[0];
          if(note){
            const args=[owner,'transaction-note:'+row.id,note.version,{...note.definition,transactionId:row.id},row.date];
            const added=await tx.query('INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',args);
            if(added.rows.length)await tx.query('INSERT INTO rule_revisions(owner_id,rule_id,version,definition) VALUES($1,$2,$3,$4)',args.slice(0,4));
          }
        }
        await tx.query('INSERT INTO transaction_versions VALUES($1,$2,$3,$4,$5,$6)',[owner,item,row.id,saved.rows[0].revision,row,observedAt]);
      }
      await tx.query('UPDATE plaid_items SET cursor=$3, initialized=$6,ingested_at=$4,provider_updated_at=$5,error_class=NULL WHERE owner_id=$1 AND id=$2',[owner,item,cursor,observedAt,providerUpdatedAt,current.initialized||historicalReady]);
      await tx.query('UPDATE owners SET version=version+1 WHERE id=$1',[owner]);
      return staged;
    });
  }
  async applyStoredIntent({owner,messageId,expectedVersion,intent,ackPayload}) {
    const message=(await this.db.query("SELECT * FROM messages WHERE owner_id=$1 AND id=$2 AND direction='inbound'",[owner,messageId])).rows[0];
    if(!message)throw new Error('unknown_inbound_message');
    return this.applyIntent({owner,messageId,providerKey:message.provider_key,channel:message.channel,content:message.content,expectedVersion,intent,stored:true,ackPayload});
  }
  async applyIntent({ owner, messageId, providerKey, channel, content, expectedVersion, intent, stored=false, ackPayload, queueAcknowledgement=true, beforeApply=null }) {
    return this.db.transaction(async tx=>{
      const ownerRow = (await tx.query('SELECT * FROM owners WHERE id=$1 FOR UPDATE',[owner])).rows[0];
      if (!ownerRow) throw new Error('unknown_owner');
      if(stored){
        const existing=(await tx.query("SELECT id FROM messages WHERE owner_id=$1 AND id=$2 AND provider_key=$3 AND direction='inbound'",[owner,messageId,providerKey])).rows;
        if(!existing.length)throw new Error('unknown_inbound_message');
        if((await tx.query('SELECT id FROM outbox WHERE owner_id=$1 AND key=$2',[owner,`ack:${providerKey}`])).rows.length)return {duplicate:true};
      } else {
      const inserted = await tx.query(`INSERT INTO messages(owner_id,id,provider_key,channel,direction,content) VALUES($1,$2,$3,$4,'inbound',$5) ON CONFLICT(owner_id,provider_key) DO NOTHING RETURNING id`,[owner,messageId,providerKey,channel,content]);
      if (!inserted.rows.length) return {duplicate:true};
      }
      // Trusted adapter preconditions run under the same owner lock as the write.
      // They are never read from model output or user-supplied code.
      if(beforeApply)await beforeApply(tx,ownerRow);
      const questionIds = (await tx.query("SELECT id FROM questions WHERE owner_id=$1 AND state IN ('open','deferred')",[owner])).rows.map(r=>r.id);
      const transactionIds = (await tx.query('SELECT id FROM transactions WHERE owner_id=$1',[owner])).rows.map(r=>r.id);
      const eventIds = (await tx.query("SELECT id FROM events WHERE owner_id=$1 AND status='open'",[owner])).rows.map(r=>r.id);
      const merchants=(await tx.query("SELECT DISTINCT data->>'merchant' AS merchant FROM transactions WHERE owner_id=$1",[owner])).rows.map(r=>r.merchant);
      const ruleIds=(await tx.query('SELECT id FROM rules WHERE owner_id=$1 AND revoked_at IS NULL',[owner])).rows.map(r=>r.id);
      const guidelineIds=(await tx.query("SELECT id FROM rules WHERE owner_id=$1 AND revoked_at IS NULL AND definition->>'action'='owner_guideline'",[owner])).rows.map(r=>r.id);
      const reminderIds=(await tx.query("SELECT j.id FROM jobs j WHERE j.owner_id=$1 AND j.kind='reminder' AND (j.state IN ('queued','running') OR (j.state='done' AND EXISTS(SELECT 1 FROM outbox o WHERE o.owner_id=j.owner_id AND (o.payload->>'reminderId'=j.id OR o.payload->'group' @> jsonb_build_array(jsonb_build_object('id',j.id))) AND o.state='queued')))",[owner])).rows.map(r=>r.id);
      validateIntent(intent,{reminderIds,version:Number(ownerRow.version),expectedVersion,questionIds,transactionIds,eventIds,merchants,ruleIds,guidelineIds});
      if(['create_reminder','cancel_reminder'].includes(intent.type)&&ownerRow.settings.remindersEnabled!==true)throw Error('reminders_not_enabled');
      const saveGuideline=async intent=>{
        if(intent.ruleId===null&&guidelineIds.length>=50)throw Error('owner_guideline_capacity');
        const ruleId=intent.ruleId||id(),definition={action:'owner_guideline',scope:intent.scope,title:intent.title.trim(),text:intent.text.trim(),sourceMessage:messageId};
        await tx.query('INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES($1,$2,$3,$4,CURRENT_DATE) ON CONFLICT(owner_id,id) DO UPDATE SET version=excluded.version,definition=excluded.definition,effective_date=excluded.effective_date',[owner,ruleId,expectedVersion+1,definition]);
        await tx.query('INSERT INTO rule_revisions VALUES($1,$2,$3,$4)',[owner,ruleId,expectedVersion+1,definition]);
      };
      if(intent.type==='annotate_transactions'&&intent.guideline)await saveGuideline(intent.guideline);
      const repaid=new Map();
      function recordCredit(groupId,transactionId){
       if(groupId)repaid.set(groupId,[...(repaid.get(groupId)||[]),transactionId]);
      }
      if(intent.type==='confirm_available_balance'){
        await confirmAvailableBalance(tx,{owner,intent,sourceMessage:messageId});ackPayload={bubbles:['Saved your confirmed available balance, with its as-of time.']};
      }else if(intent.type==='confirm_cash_flow_basis'){
        await confirmCashFlowBasis(tx,{owner,intent,sourceMessage:messageId});ackPayload={bubbles:['Confirmed which scheduled entries that balance already includes.']};
      }else if(intent.type==='save_cash_flow'){
        await saveCashFlow(tx,{owner,intent,sourceMessage:messageId});
        ackPayload={bubbles:['Saved that expected '+(intent.entryType==='income'?'income':'payment')+' in your cash-flow plan.']};
      }else if(intent.type==='delete_cash_flow'){
        await deleteCashFlow(tx,{owner,intent,sourceMessage:messageId});ackPayload={bubbles:['Removed that entry from your cash-flow plan.']};
      }else if(intent.type==='confirm_cash_flow_coverage'){
        await confirmCashFlowCoverage(tx,{owner,intent,sourceMessage:messageId});ackPayload={bubbles:['Confirmed the schedule coverage for that date range.']};
      }else if(intent.type==='create_reminder'){
        const reminder=await saveReminder(tx,{owner,intent,sourceMessage:messageId,policy:ownerRow.settings.notificationPolicy});
        ackPayload={bubbles:[Date.parse(reminder.dueAt)!==Date.parse(intent.dueAt)?'I’ll remind you at '+reminderWhen(reminder.dueAt)+' to keep it outside quiet hours.':'Got it.']};
      }else if(intent.type==='cancel_reminder'){
        await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND id=$2 AND kind='reminder'",[owner,intent.reminderId]);
        const grouped=await tx.query("SELECT id,payload FROM outbox WHERE owner_id=$1 AND state='queued' AND payload->'group' @> jsonb_build_array(jsonb_build_object('id',$2::text)) FOR UPDATE",[owner,intent.reminderId]);
        for(const row of grouped.rows){
         const group=row.payload.group.filter(x=>x.id!==intent.reminderId);
         if(group.length)await tx.query("UPDATE outbox SET payload=$3 WHERE owner_id=$1 AND id=$2",[owner,row.id,{...row.payload,group,reminderId:group[0].id,bubbles:[group.map(x=>'• '+x.text).join('\n')]}]);
        }
        await tx.query("UPDATE outbox SET state='cancelled' WHERE owner_id=$1 AND payload->>'reminderId'=$2 AND state='queued'",[owner,intent.reminderId]);
        ackPayload={bubbles:['Reminder cancelled.']};
      }else if(intent.type==='close_purpose_question'){
        // This records the limit of the owner's knowledge, never a purpose or a fraud decision.
        const words=String(content).trim().toLowerCase().replace(/’/g,"'");
        const final=/\b(?:it (?:really )?doesn't matter|it does not matter|doesn't matter|leave it at that|let it go|drop (?:it|this)|(?:do not|don't|stop) ask(?:ing)?(?: me)? (?:about (?:it|this|that)|again)|no need to ask again|that's (?:all|everything) i (?:know|remember|can recall)|nothing (?:else|more) (?:i can add|to add)|forget about it)\b/.test(words);
        const finished=final||(/\b(?:move on|next question)\b/.test(words)&&/\b(?:probably|best guess|all i can remember|nothing else|all i can say)\b/.test(words));
        const temporary=/\b(?:later|tomorrow|for now|right now|at the moment|come back to|remind me|ask me (?:later|next)|busy|at work|not yet|don't drop|don't leave|don't forget)\b|\?|\[inaudible\]/.test(words);
        if(!finished||temporary||!['text','voice'].includes(channel))throw Error('invalid_question');
        const result=await tx.query(`UPDATE questions q SET state='answered',answer=$3
          FROM events e WHERE q.owner_id=$1 AND q.id=$2 AND q.state='open'
          AND q.owner_id=e.owner_id AND q.event_id=e.id AND e.status='open'
          AND e.evidence->>'kind'='classification_review' AND q.id='purpose:'||(e.evidence->>'transactionId')
          RETURNING q.event_id`,[owner,intent.questionId,'Owner finished answering. Purpose unconfirmed. '+content.slice(0,1800)]);
        if(result.rows.length!==1)throw Error('invalid_question');
        await tx.query("UPDATE events SET status='acknowledged' WHERE owner_id=$1 AND id=$2",[owner,result.rows[0].event_id]);
        await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND question_id=$2 AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,intent.questionId]);
      }else if (intent.type === 'answer_question') {
        if(intent.refundPolicy)await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{refundPolicy}',$2::jsonb) WHERE id=$1",[owner,JSON.stringify(intent.refundPolicy)]);
        if(intent.coverageComplete!==undefined)await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{accountCoverageConfirmed}',$2::jsonb) WHERE id=$1",[owner,JSON.stringify(intent.coverageComplete)]);
        if(intent.purpose){
          const evidence=(await tx.query('SELECT e.evidence FROM questions q JOIN events e ON e.owner_id=q.owner_id AND e.id=q.event_id WHERE q.owner_id=$1 AND q.id=$2',[owner,intent.questionId])).rows[0]?.evidence;
          const transactionId=evidence?.transactionId;
          if(!transactionId||(await tx.query('SELECT id FROM transactions WHERE owner_id=$1 AND id=$2',[owner,transactionId])).rows.length!==1)throw Error('question_has_no_transaction');
          const transaction=(await tx.query('SELECT data FROM transactions WHERE owner_id=$1 AND id=$2',[owner,transactionId])).rows[0].data;
          if((intent.purpose==='refund'||intent.purpose==='income')&&transaction.amountCents>=0)throw Error('purpose_sign_mismatch');
          if(intent.purpose==='spending'&&transaction.amountCents<0)throw Error('purpose_sign_mismatch');
          await tx.query('INSERT INTO transaction_annotations VALUES($1,$2,$3,$4,$5)',[owner,transactionId,intent.purpose,messageId,expectedVersion+1]);
          recordCredit(intent.reimbursementGroupId,transactionId);
        }
        await tx.query("UPDATE questions SET state='answered',answer=$3 WHERE owner_id=$1 AND id=$2",[owner,intent.questionId,intent.answer]);
        await tx.query("UPDATE events SET status='acknowledged' WHERE owner_id=$1 AND id=(SELECT event_id FROM questions WHERE owner_id=$1 AND id=$2) AND status='open'",[owner,intent.questionId]);
        await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND question_id=$2 AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,intent.questionId]);
      } else if (intent.type === 'defer_questions') {
        for (const q of intent.questionIds) {
          await tx.query("UPDATE questions SET state='deferred',due_at=$3 WHERE owner_id=$1 AND id=$2",[owner,q,intent.until]);
          await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND question_id=$2 AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,q]);
        }
      } else if (['annotate_transaction','annotate_transactions'].includes(intent.type)) {
       for(const entry of intent.type==='annotate_transactions'?intent.entries:[intent]){
        const annotation={type:'annotate_transaction',...entry};
        const matches=(await tx.query('SELECT id FROM transactions WHERE owner_id=$1 AND id=$2',[owner,annotation.transactionId])).rows;
        if (matches.length!==1) throw new Error('ambiguous_transaction');
        const transaction=(await tx.query('SELECT data FROM transactions WHERE owner_id=$1 AND id=$2',[owner,annotation.transactionId])).rows[0].data;
        if((annotation.purpose==='refund'||annotation.purpose==='income')&&transaction.amountCents>=0)throw Error('purpose_sign_mismatch');
        if(annotation.purpose==='spending'&&transaction.amountCents<0)throw Error('purpose_sign_mismatch');
        await tx.query('INSERT INTO transaction_annotations VALUES($1,$2,$3,$4,$5)',[owner,annotation.transactionId,annotation.purpose,messageId,expectedVersion+1]);
        recordCredit(annotation.reimbursementGroupId,annotation.transactionId);
        await tx.query("UPDATE questions SET state='answered',answer=$3 WHERE owner_id=$1 AND id=$2",[owner,'purpose:'+annotation.transactionId,content]);
        await tx.query("UPDATE events SET status='resolved' WHERE owner_id=$1 AND id=$2 AND status='open'",[owner,'classification:'+annotation.transactionId]);
        await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND question_id=$2 AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,'purpose:'+annotation.transactionId]);
        if(intent.type==='annotate_transactions')await saveTransactionCategory(tx,{owner,intent:annotation,sourceMessage:messageId,version:expectedVersion+1});
        if(annotation.note!==undefined){
          const ruleId='transaction-note:'+annotation.transactionId,definition={action:'transaction_note_override',transactionId:annotation.transactionId,note:annotation.note,sourceMessage:messageId};
          await tx.query('INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,id) DO UPDATE SET version=excluded.version,definition=excluded.definition,effective_date=excluded.effective_date,revoked_at=NULL',[owner,ruleId,expectedVersion+1,definition,transaction.date]);
          await tx.query('INSERT INTO rule_revisions(owner_id,rule_id,version,definition) VALUES($1,$2,$3,$4)',[owner,ruleId,expectedVersion+1,definition]);
        }
       }
      } else if (['acknowledge_event','acknowledge_events'].includes(intent.type)) {
       for(const eventId of intent.type==='acknowledge_events'?intent.eventIds:[intent.eventId]){
        await tx.query("UPDATE events SET status='acknowledged' WHERE owner_id=$1 AND id=$2",[owner,eventId]);
        const qs = (await tx.query('SELECT id FROM questions WHERE owner_id=$1 AND event_id=$2',[owner,eventId])).rows;
        const evidence=(await tx.query('SELECT evidence FROM events WHERE owner_id=$1 AND id=$2',[owner,eventId])).rows[0]?.evidence;
        if(evidence?.kind!=='classification_review')await tx.query("UPDATE questions SET state='answered',answer=$3 WHERE owner_id=$1 AND event_id=$2",[owner,eventId,content]);
        for (const q of qs) await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND question_id=$2 AND state IN ('queued','running') AND NOT (kind='event_call' AND state='running' AND payload ? 'connectedAt')",[owner,q.id]);
       }
      } else if (intent.type === 'propose_budget') {
        // Proposal requires owner reauthentication/confirmation before activation.
        await tx.query('INSERT INTO budget_versions VALUES($1,$2,$3,$4,false,$5)',[owner,id(),intent.budgetCents,intent.effectiveDate,expectedVersion+1]);
      } else if(intent.type==='save_owner_guideline'){
        await saveGuideline(intent);
      } else if(intent.type==='save_reimbursement_rule'){
        const ruleId=id(),definition={action:'reimbursement_rule',counterparty:intent.counterparty.trim(),paymentMethod:intent.paymentMethod,merchantTokens:intent.merchantTokens.map(x=>x.trim()),sourceMessage:messageId};
        await tx.query('INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES($1,$2,$3,$4,$5)',[owner,ruleId,expectedVersion+1,definition,intent.effectiveDate]);
        await tx.query('INSERT INTO rule_revisions VALUES($1,$2,$3,$4)',[owner,ruleId,expectedVersion+1,definition]);
      } else if(intent.type==='save_routine_rule'){
        const ruleId=id(),definition={merchant:intent.merchant,action:'suppress_routine_questions',criticalEventsUnaffected:true,sourceMessage:messageId};
        await tx.query('INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES($1,$2,$3,$4,$5)',[owner,ruleId,expectedVersion+1,definition,intent.effectiveDate]);
        await tx.query('INSERT INTO rule_revisions VALUES($1,$2,$3,$4)',[owner,ruleId,expectedVersion+1,definition]);
      } else if(intent.type==='revoke_rule'){
        await tx.query('UPDATE rules SET revoked_at=now(),version=$3 WHERE owner_id=$1 AND id=$2',[owner,intent.ruleId,expectedVersion+1]);
        const definition=(await tx.query('SELECT definition FROM rules WHERE owner_id=$1 AND id=$2',[owner,intent.ruleId])).rows[0].definition;
        await tx.query('INSERT INTO rule_revisions VALUES($1,$2,$3,$4)',[owner,intent.ruleId,expectedVersion+1,{...definition,revoked:true,sourceMessage:messageId}]);
      } else if(intent.type==='stop_calls'){
        await tx.query("UPDATE owners SET settings=jsonb_set(settings,'{callsOptOut}','true'::jsonb) WHERE id=$1",[owner]);
        await tx.query("UPDATE jobs SET state='cancelled' WHERE owner_id=$1 AND kind IN ('call','requested_call','event_call') AND state IN ('queued','running')",[owner]);
      }
      for(const [groupId,transactionIds] of repaid)await linkRepaidCredit(tx,{owner,transactionIds,groupId,version:expectedVersion+1});
      if(intent.category!==undefined)await saveTransactionCategory(tx,{owner,intent,sourceMessage:messageId,version:expectedVersion+1});
      // A newly confirmed exclusion withdraws the associated payment review
      // immediately, before the next background bank reconciliation runs.
      await tx.query("UPDATE events e SET status='resolved' WHERE e.owner_id=$1 AND e.status='open' AND e.evidence->>'kind'='payment_review' AND (SELECT a.purpose FROM transaction_annotations a WHERE a.owner_id=e.owner_id AND a.transaction_id=e.evidence->>'transactionId' ORDER BY a.version DESC LIMIT 1)=ANY($2::text[])",[owner,['spending','rent','credit_card_payment','car_payment','pass_through','internal_transfer','savings_transfer']]);
      await tx.query("UPDATE questions q SET state='suppressed' FROM events e WHERE q.owner_id=$1 AND e.owner_id=q.owner_id AND e.id=q.event_id AND e.status='resolved' AND e.evidence->>'kind'='payment_review' AND q.state IN ('open','deferred')",[owner]);
      await tx.query("UPDATE jobs j SET state='cancelled' FROM questions q WHERE j.owner_id=$1 AND q.owner_id=j.owner_id AND q.id=j.question_id AND q.state<>'open' AND j.kind IN ('event_text','event_call') AND j.state IN ('queued','running') AND NOT (j.kind='event_call' AND j.state='running' AND j.payload ? 'connectedAt')",[owner]);
      await tx.query("UPDATE outbox o SET state='cancelled' FROM questions q WHERE o.owner_id=$1 AND q.owner_id=o.owner_id AND q.id=o.payload->'alert'->>'questionId' AND q.state<>'open' AND o.state='queued'",[owner]);
      if(['save_cash_flow','delete_cash_flow','confirm_cash_flow_coverage','confirm_available_balance','confirm_cash_flow_basis'].includes(intent.type))await tx.query("INSERT INTO jobs(owner_id,id,key,kind,payload,due_at) VALUES($1,$2,$3,'cash_flow_reconcile',$4,now()) ON CONFLICT DO NOTHING",[owner,id(),'cash-flow-reconcile:'+messageId,{sourceMessage:messageId}]);
      await tx.query('UPDATE owners SET version=version+1 WHERE id=$1',[owner]);
      await tx.query('INSERT INTO audit_log(id,owner_id,action,source_id,detail) VALUES($1,$2,$3,$4,$5)',[id(),owner,intent.type,messageId,{version:expectedVersion+1}]);
      const outcome = {saved:true, version:expectedVersion+1, type:intent.type, requiresConfirmation:intent.type==='propose_budget'};
      if(queueAcknowledgement)await tx.query("INSERT INTO outbox(owner_id,id,key,channel,payload) VALUES($1,$2,$3,$4,$5)",[owner,id(),`ack:${providerKey}`,channel,ackPayload||outcome]);
      return outcome;
    });
  }
  async enqueue(owner,key,kind,payload,dueAt,questionId=null) {
    await this.db.query('INSERT INTO jobs(owner_id,id,key,kind,payload,due_at,question_id) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(owner_id,key) DO NOTHING',[owner,id(),key,kind,payload,dueAt,questionId]);
  }
  async lease(now, leaseUntil, {kinds=null}={}) {
    return this.db.transaction(async tx=>{
      const result = await tx.query(`SELECT * FROM jobs WHERE (state='queued' OR (state='running' AND lease_until<$1)) AND due_at<=$1 AND attempts<5 AND ($2::text[] IS NULL OR kind=ANY($2::text[])) ORDER BY CASE WHEN kind IN ('inbound_text','requested_call') THEN 0 WHEN kind IN ('reminder','event_text') THEN 1 ELSE 2 END,CASE WHEN kind IN ('event_call','event_text') THEN COALESCE((payload->>'priorityCents')::bigint,0) ELSE 0 END DESC,due_at,id FOR UPDATE SKIP LOCKED LIMIT 1`,[now,kinds]);
      const job = result.rows[0];
      if (!job) return null;
      const token = id();
      await tx.query("UPDATE jobs SET state='running',attempts=attempts+1,lease_until=$3,lease_token=$4 WHERE owner_id=$1 AND id=$2",[job.owner_id,job.id,leaseUntil,token]);
      return {...job, lease_token:token};
    });
  }
  async finish(job) {
    await this.db.query("UPDATE jobs SET state='done' WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND state='running'",[job.owner_id,job.id,job.lease_token]);
  }
}
export class PgDatabase {
  constructor(pool) { this.pool = pool; }
  query(sql,args) { return this.pool.query(sql,args); }
  async transaction(fn) {
    const client = await this.pool.connect();
    try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
    catch(error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
}
