export function validateCategory(category){if(typeof category!=='string'||!category.trim()||category.length>80||/[\x00-\x1f]/.test(category))throw Error('invalid_transaction_category');}
export async function saveTransactionCategory(tx,{owner,intent,sourceMessage,version}){
 if(intent.category===undefined)return;
 validateCategory(intent.category);
 const transactionId=intent.type==='annotate_transaction'?intent.transactionId:(await tx.query('SELECT e.evidence FROM questions q JOIN events e ON e.owner_id=q.owner_id AND e.id=q.event_id WHERE q.owner_id=$1 AND q.id=$2',[owner,intent.questionId])).rows[0]?.evidence.transactionId;
 const rows=(await tx.query('SELECT data FROM transactions WHERE owner_id=$1 AND id=$2',[owner,transactionId])).rows;if(rows.length!==1)throw Error('unowned_transaction_category');
 const ruleId='transaction-category:'+transactionId,definition={action:'transaction_category_override',transactionId,category:intent.category.trim(),sourceMessage};
 await tx.query('INSERT INTO rules(owner_id,id,version,definition,effective_date) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,id) DO UPDATE SET version=excluded.version,definition=excluded.definition,effective_date=excluded.effective_date,revoked_at=NULL',[owner,ruleId,version,definition,rows[0].data.date]);
 await tx.query('INSERT INTO rule_revisions(owner_id,rule_id,version,definition) VALUES($1,$2,$3,$4)',[owner,ruleId,version,definition]);
}
