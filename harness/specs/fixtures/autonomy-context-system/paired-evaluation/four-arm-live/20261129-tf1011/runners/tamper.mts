import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const [source,output]=process.argv.slice(2);
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'));
const save=(path:string,value:unknown)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n');
const hash=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
function files(root:string,prefix=''):Record<string,string>{return Object.fromEntries(readdirSync(join(root,prefix),{withFileTypes:true}).flatMap(entry=>{
 const path=prefix?prefix+'/'+entry.name:entry.name;
 if(entry.name==='work'||entry.name==='owner'||entry.name.includes('.sqlite')||path==='integrity.json')return [];
 assert(!entry.isSymbolicLink());return entry.isDirectory()?Object.entries(files(root,path)):[[path,hash(readFileSync(join(root,path)))]];
}));}
mkdirSync(output);
const results=[];
for(const [name,expected] of [['omitted-arm','LIVE_EXECUTION_COVERAGE'],['history-mode','LIVE_HISTORY_MODE_DRIFT'],
 ['history-text','LIVE_HISTORY_PROJECTION_DRIFT'],['history-source','LIVE_HISTORY_OBSERVATION_BYTES'],['history-owner','LIVE_HISTORY_ORIGINAL_OWNER_DRIFT']]){
 const dir=join(output,name);cpSync(source,dir,{recursive:true,filter:path=>!/[\\/](?:owner|work)(?:[\\/]|$)/.test(path)&&!path.includes('.sqlite')});
 if(name==='omitted-arm'){const rows=read(join(dir,'observations.json'));rows.pop();save(join(dir,'observations.json'),rows);}
 else {const path=join(dir,'current/prepared.json'),prepared=read(path);
  if(name==='history-mode')prepared.arm.historyMode='simple-masking';
  if(name==='history-text')prepared.history.projection.history+=' ';
  if(name==='history-source')prepared.history.checkpoint.observationBytes=JSON.stringify({changed:true});
  if(name==='history-owner')prepared.history.ownerSnapshot.events[0].at+=1;
  save(path,prepared);
 }
 save(join(dir,'integrity.json'),{files:files(dir)});
 const result=spawnSync(process.execPath,['--max-old-space-size=768','--import','./node_modules/tsx/dist/loader.mjs',
  '../scripts/run-autonomy-live-adapter.mts','--verify',dir],{env:{...process.env,TEMP:'D:/tmp',TMP:'D:/tmp'},encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:4*1024*1024});
 const log=(result.stdout??'')+(result.stderr??'');writeFileSync(join(output,name+'.log'),log);
 assert(result.status!==0&&log.includes(expected),'Unexpected rejection '+name+': '+log.slice(-2000));
 results.push({name,expected,exitCode:result.status,rejected:true});
}
save(join(output,'results.json'),{driven_by:'agent',sourceIntegrity:hash(readFileSync(join(source,'integrity.json'))),results});
console.log(JSON.stringify({passed:true,controls:results.length}));
