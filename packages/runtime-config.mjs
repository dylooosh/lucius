import {readFile} from 'node:fs/promises';
export async function runtimeConfig(path=process.env.LUCIUS_CONFIG_PATH||'/etc/lucius/owner.json'){
 const config=JSON.parse(await readFile(path,'utf8'));
 if(typeof config.chatId!=='string'||!config.chatId||!/^\+[1-9]\d{7,14}$/.test(config.phone||''))throw Error('owner_configuration');
 for(const key of ['liveReplies','scheduledReports','liveCalls'])if(typeof config[key]!=='boolean')throw Error('feature_configuration');
 if(config.ownerRequestedCalls===undefined)config.ownerRequestedCalls=false;
 if(typeof config.ownerRequestedCalls!=='boolean')throw Error('feature_configuration');
 if(config.streamSpeech===undefined)config.streamSpeech=false;
 if(typeof config.streamSpeech!=='boolean')throw Error('feature_configuration');
 return config;
}
