export function voiceOpening(questions,{greeting="Hey, it's Lucius."}={}){
 const question=questions[0];
 if(!question)throw Error('no_open_question');
 return greeting+' '+question.text.replace(/\bLucius\b/g,'me');
}
export function validateVoiceWording(reply,{opening=false}={}){
 if(reply.length>2000||(!opening&&/\bLucius(?:['’]s)?\s+(?:needs|will|has|wants|can|would|is|thinks|recommends|suggests)\b/i.test(reply)))throw Error('invalid_voice_wording');
 return reply;
}
