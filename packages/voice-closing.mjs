export const concernsPrompt='Before I go, do you have any questions or concerns?';
export const concernsDetailPrompt="What's on your mind?";
export const moreConcernsPrompt='Anything else you want to talk through?';
export const callGoodbye='Sounds good, talk soon.';
export const boundedGoodbye='You can text me if anything else comes up. Talk soon.';
export function concernResponse(text){
 const value=text.trim().replace(/[.!]+$/,'').trim();
 if(/^(?:no|nope|no thanks|no thank you|nah|all good|i['’]?m good|nothing else(?:,? thank you)?|sounds good|all set|i['’]?m all set|that['’]?s (?:all|it|everything)|no(?:,)? (?:i['’]?m good|that covers it|that['’]?s all))$/i.test(value))return 'done';
 if(/^(?:yes|yeah|yep|i do|yes(?:,)? i (?:do|have a question))$/i.test(value))return 'detail';
 return 'question';
}
