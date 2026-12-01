import test from'node:test';import assert from'node:assert/strict';import{editParagraphs,needsParagraphEdit}from'../packages/paragraph-editor.mjs';
const infer=paragraphs=>async()=>({output:[{content:[{type:'output_text',text:JSON.stringify({paragraphs})}]}]});
test('GPT paragraph editing preserves every word, fact reference, punctuation and order; it changes only whitespace',async()=>{
 const bubbles=['Evening. Your spending is {{spending}}. That is {{consumed}} used. I need the purpose of that transfer.'];
 const paragraphs=['Evening. Your spending is {{spending}}.','That is {{consumed}} used.','I need the purpose of that transfer.'];
 assert.equal(needsParagraphEdit(bubbles),true);assert.deepEqual(await editParagraphs({bubbles,infer:infer(paragraphs)}),paragraphs);
 await assert.rejects(editParagraphs({bubbles,infer:infer(['Evening. Your spending is {{budget}}.'])}),/changed_content/);
 assert.equal(needsParagraphEdit(['A short connected thought.']),false);assert.equal(needsParagraphEdit(['{{postedSubtotal}} of {{budget}}. {{postedConsumed}} used, with {{calendar}} elapsed.']),true);assert.equal(needsParagraphEdit(['{{postedSubtotal}} of {{budget}}.','{{postedConsumed}} used, with {{calendar}} elapsed.']),false);
});
