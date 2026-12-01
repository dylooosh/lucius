import{readFile}from'node:fs/promises';import pg from'pg';
import{GoogleSheets}from'../packages/google-sheets.mjs';
import{syncLedgerSheet}from'../packages/sheet-sync.mjs';
import{Ledger,PgDatabase}from'../packages/ledger.mjs';
import{EncryptedCredentialStore}from'../packages/credential-store.mjs';
const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:2}),db=new PgDatabase(pool),lock=await pool.connect();
let owner;
try{
 if(!(await lock.query('SELECT pg_try_advisory_lock(719349) AS locked')).rows[0].locked)process.exitCode=0;
 else{
  const config=JSON.parse(await readFile('/etc/lucius/sheets.json','utf8'));
  if(config.enabled!==true)throw Error('sheets_not_enabled');
  owner=(await db.query('SELECT * FROM owners WHERE id=$1',[config.ownerId])).rows[0];if(!owner)throw Error('unknown_owner');
  const credentials=JSON.parse(await readFile('/etc/lucius/sheets-service-account.json','utf8'));
  const client=new GoogleSheets({credentials,spreadsheetId:config.spreadsheetId});
  const stateStore=new EncryptedCredentialStore('/var/lib/lucius/sheets-sync',await readFile('/etc/lucius/credential.key'));
  const result=await syncLedgerSheet({db,ledger:new Ledger(db),owner,client,stateStore,expectedSheetIds:config.sheetIds});
  await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,'google_sheets','healthy',now(),NULL) ON CONFLICT(owner_id,provider) DO UPDATE SET status='healthy',checked_at=now(),error_class=NULL",[owner.id]);
  console.log(JSON.stringify({sheetsSync:true,...result}));
 }
}catch{
 if(owner)await db.query("INSERT INTO provider_health(owner_id,provider,status,checked_at,error_class) VALUES($1,'google_sheets','error',now(),'sync_incomplete') ON CONFLICT(owner_id,provider) DO UPDATE SET status='error',checked_at=now(),error_class='sync_incomplete'",[owner.id]).catch(()=>{});
 console.log(JSON.stringify({sheetsSync:false,error:'sync_incomplete'}));process.exitCode=1;
}finally{await lock.query('SELECT pg_advisory_unlock(719349)');lock.release();await pool.end();}
