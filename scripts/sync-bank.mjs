import{queueCashFlowAlerts}from'../packages/cash-flow-alerts.mjs';
import{scheduleCorrections}from'../packages/reports.mjs';
import{queuePaymentAlerts}from'../packages/alert-queue.mjs';
import{buildFinancialContext}from'../packages/conversation.mjs';
import {runtimeConfig} from '../packages/runtime-config.mjs';
import {readFile} from 'node:fs/promises';import pg from 'pg';
import {EncryptedCredentialStore} from '../packages/credential-store.mjs';
import {Plaid} from '../packages/plaid.mjs';import {Ledger,PgDatabase} from '../packages/ledger.mjs';
import {syncBankItems} from '../packages/bank-sync.mjs';
const config=await runtimeConfig();
const key=await readFile('/etc/lucius/credential.key'),credentials=JSON.parse(await readFile('/etc/lucius/plaid.json','utf8'));
const store=new EncryptedCredentialStore('/var/lib/lucius/bank-auth',key),saved=await store.withLock(()=>store.read());
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:2}),db=new PgDatabase(pool),ledger=new Ledger(db);
const plaid=new Plaid({environment:'production',productionApproved:true,...credentials});
const lock=await pool.connect();
try{
 await lock.query('SELECT pg_advisory_lock(719344)');
 await db.query('INSERT INTO owners(id) VALUES($1) ON CONFLICT DO NOTHING',[saved.ownerId]);
 const result=await syncBankItems({db,ledger,plaid,owner:saved.ownerId,items:saved.items});
 if(result.outcomes.some(o=>o.syncCompleted)&&config.alertPolicy?.enabled===true){
  const owner=(await db.query('SELECT * FROM owners WHERE id=$1',[saved.ownerId])).rows[0];
  const {facts,transactions}=await buildFinancialContext({db,owner});
  const sourceFresh=facts.coverage.length>0&&facts.coverage.every(source=>source.initialized&&!source.error&&!source.stale);
  const queued=await queuePaymentAlerts({db,owner:owner.id,transactions,policy:config.alertPolicy,sourceFresh});
  console.log(JSON.stringify({paymentAlertsQueued:queued,delayedSources:facts.coverage.filter(c=>c.stale||c.error||!c.initialized).length,heldPayments:transactions.filter(t=>!t.removed&&!t.pending&&!t.paymentSourceFresh&&t.amountCents>config.alertPolicy.textThresholdCents&&!t.knownAtBaseline).length}));
  if(result.complete){
  const riskOwner=(await db.query('SELECT * FROM owners WHERE id=$1',[saved.ownerId])).rows[0];
  const risk=await buildFinancialContext({db,owner:riskOwner});
  const riskQueued=await queueCashFlowAlerts({db,owner:riskOwner,forecasts:risk.context.cashFlow.accounts,policy:config.alertPolicy,sourceFresh:risk.facts.coverage.length>0&&risk.facts.coverage.every(c=>c.initialized&&!c.error&&!c.stale)});
  if(riskQueued.held)await ledger.enqueue(riskOwner.id,'cash-flow-reconcile:bank:'+riskOwner.version,'cash_flow_reconcile',{},new Date().toISOString());
 }
 }
 if(result.complete&&config.scheduledReports){try{
  const owner=(await db.query('SELECT * FROM owners WHERE id=$1',[saved.ownerId])).rows[0];
  await scheduleCorrections({db,ledger,owner:owner.id,enabled:true,thresholdCents:config.reportCorrectionThresholdCents,factsForDate:async date=>(await buildFinancialContext({db,owner,reportDate:date})).facts});
 }catch{console.log(JSON.stringify({reportCorrectionHeld:true}));}}
 console.log(JSON.stringify(result));if(!result.complete)process.exitCode=1;
}catch{console.log(JSON.stringify({error:'bank_sync_unavailable'}));process.exitCode=1;}
finally{await lock.query('SELECT pg_advisory_unlock(719344)');lock.release();await pool.end();}
