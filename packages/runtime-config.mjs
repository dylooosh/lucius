import {readFile} from 'node:fs/promises';
import {validateAlertPolicy} from './alert-policy.mjs';
export async function runtimeConfig(path=process.env.LUCIUS_CONFIG_PATH||'/etc/lucius/owner.json'){
 const config=JSON.parse(await readFile(path,'utf8'));
 if(typeof config.chatId!=='string'||!config.chatId||!/^\+[1-9]\d{7,14}$/.test(config.phone||''))throw Error('owner_configuration');
 for(const key of ['liveReplies','scheduledReports','liveCalls'])if(typeof config[key]!=='boolean')throw Error('feature_configuration');
 if(config.ownerRequestedCalls===undefined)config.ownerRequestedCalls=false;
 if(typeof config.ownerRequestedCalls!=='boolean')throw Error('feature_configuration');
 if(config.streamSpeech===undefined)config.streamSpeech=false;
 if(typeof config.streamSpeech!=='boolean')throw Error('feature_configuration');
 if(config.piperVoice===undefined)config.piperVoice='en_US-norman-medium';
 if(!['en_US-norman-medium','en_US-joe-medium'].includes(config.piperVoice))throw Error('voice_configuration');
 if(config.alertPolicy){
  validateAlertPolicy(config.alertPolicy);
  if(typeof config.alertPolicy.enabled!=='boolean')throw Error('alert_configuration');
  if(config.alertPolicy.enabled&&!Number.isFinite(Date.parse(config.alertPolicy.activatedAt)))throw Error('alert_activation_required');
  if(config.liveCalls&&config.alertPolicy.enabled&&(!Number.isSafeInteger(config.alertPolicy.callCap)||config.alertPolicy.callCap<1||!Number.isSafeInteger(config.alertPolicy.callCooldownMs)||config.alertPolicy.callCooldownMs<0))throw Error('alert_call_limits_required');
 }
 return config;
}
