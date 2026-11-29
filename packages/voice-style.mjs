import {randomInt} from 'node:crypto';
const phrases={
 greeting:["Hey, it's Lucius.","Hi, it's Lucius.","Hey there, Lucius here.","Hey, Lucius here."],
 concerns:['Before I go, do you have any questions or concerns?','Anything on your mind before we wrap up?','What else would you like to talk through?','Before we finish, is there anything you want to ask me?'],
 detail:["What's on your mind?","Sure, what would you like to talk about?","Go ahead, I'm listening."],
 more:['Anything else you want to talk through?','What else is on your mind?','Any other questions before we finish?'],
 goodbye:['Sounds good, talk soon.','All right, take care.','Thanks for talking with me. Talk soon.',"Okay, I'll let you get back to your day."],
 acknowledgement:["Got it.","All right, I've got that.","Thanks, I've got it.","Okay, got it."],
 busy:["No problem, I'll let you go.","Of course. We can pick this up another time.","All right, I'll leave you to it."],
};
export function chooseVoicePhrase(kind,previous,pick=randomInt){
 if(!Object.hasOwn(phrases,kind))throw Error('unknown_voice_phrase');
 const options=phrases[kind].filter(value=>value!==previous);
 return options[pick(options.length)];
}
export function chooseVoiceStyle(previous={},pick=randomInt){
 return Object.fromEntries(Object.keys(phrases).map(kind=>[kind,chooseVoicePhrase(kind,previous[kind],pick)]));
}
export function styleWarmup(style){return [...new Set([style.concerns,style.detail,style.more,style.goodbye,style.busy,...phrases.acknowledgement])];}
