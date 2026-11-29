import {readdir,stat,rm} from 'node:fs/promises';import {join} from 'node:path';
export async function cleanVoiceTemps(root,{now=Date.now(),olderThanMs=3600000}={}){
 let entries;try{entries=await readdir(root,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return 0;throw error;}
 let removed=0;
 for(const entry of entries){
  if(!entry.isDirectory()||!/^session-[a-zA-Z0-9_-]+$/.test(entry.name))continue;
  const path=join(root,entry.name);let info;try{info=await stat(path);}catch(error){if(error.code==='ENOENT')continue;throw error;}
  if(now-info.mtimeMs<olderThanMs)continue;
  await rm(path,{recursive:true,force:true});removed++;
 }
 return removed;
}
