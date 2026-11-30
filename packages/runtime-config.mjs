import {applyAutomaticLaunch} from './launch-coordinator.mjs';
import {readFile,lstat} from 'node:fs/promises';
import {validateAlertPolicy} from './alert-policy.mjs';
export async function runtimeConfig(path=process.env.LUCIUS_CONFIG_PATH||'/etc/lucius/owner.json',{callHoldPath='/etc/lucius/calls-disabled'}={}){
 let config=JSON.parse(await readFile(path,'utf8'));
 if(config.launchCoordinator?.ownerApproved===true){
  const {default:pg}=await import('pg');const pool=new pg.Pool({user:'lucius',database:'lucius',host:'/var/run/postgresql',max:1});
  try{const owners=(await pool.query('SELECT settings FROM owners')).rows;if(owners.length===1)config=applyAutomaticLaunch(config,owners[0].settings.automaticLaunch,owners[0].settings.reminderAcceptance);}finally{await pool.end();}
 }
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
 // An operator hold applies after launch grants, so a restart cannot restore
 // calling while a maintenance/security restriction is still in place.
 let held=false;try{await lstat(callHoldPath);held=true;}catch(error){held=error.code!=='ENOENT';}
 return held?{...config,liveCalls:false,ownerRequestedCalls:false,callsTemporarilyPaused:true}:config;
}
