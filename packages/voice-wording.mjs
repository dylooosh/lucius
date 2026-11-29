export function voiceOpening(questions){
 const question=questions[0];
 if(!question)throw Error('no_open_question');
 return "Hey, it's Lucius. "+question.text.replace(/\bLucius\b/g,'me');
}
export function validateVoiceWording(reply){
 if(reply.length>700||/\bLucius(?:['’]s)?\b/i.test(reply))throw Error('invalid_voice_wording');
 return reply;
}
