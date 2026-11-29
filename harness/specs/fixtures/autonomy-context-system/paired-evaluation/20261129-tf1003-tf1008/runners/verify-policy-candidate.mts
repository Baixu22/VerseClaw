import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const [capture,output]=process.argv.slice(2);
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const read=(file:string)=>JSON.parse(readFileSync(file,'utf8'));
const save=(file:string,value:unknown)=>writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const files=(dir:string,prefix=''):Record<string,string>=>Object.fromEntries(readdirSync(join(dir,prefix),{withFileTypes:true}).flatMap(entry=>{
 const path=prefix?prefix+'/'+entry.name:entry.name;
 if(path==='integrity.json'||path.startsWith('state/')||entry.name.includes('.sqlite'))return [];
 assert(!entry.isSymbolicLink());return entry.isDirectory()?Object.entries(files(dir,path)):[[path,sha(readFileSync(join(dir,path)))]];
}));
mkdirSync(output);const results=[];
for(const mutation of ['report','candidate','source']){
 const dir=join(output,mutation);cpSync(capture,dir,{recursive:true,filter:path=>!/[\\/]state(?:[\\/]|$)/.test(path)&&!path.includes('.sqlite')});
 const path=join(dir,(mutation==='source'?'candidate':mutation)+'.json'),value=read(path);
 if(mutation==='report')value.candidateDigest='0'.repeat(64);
 else if(mutation==='candidate')value.digest='0'.repeat(64);
 else { value.files['scripts/run-autonomy-live-adapter.mts']='0'.repeat(64);const {digest:_digest,...body}=value;
  value.digest=sha(Buffer.from(JSON.stringify(body)));const report=read(join(dir,'report.json'));report.candidateDigest=value.digest;save(join(dir,'report.json'),report); }
 save(path,value);save(join(dir,'integrity.json'),{files:files(dir)});
 const result=spawnSync(process.execPath,['--max-old-space-size=512','--import','./node_modules/tsx/dist/loader.mjs',
  '../scripts/capture-autonomy-policy-acceptance.mts','--verify',dir],{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:4*1024*1024});
 const log=(result.stdout??'')+(result.stderr??'');writeFileSync(join(output,mutation+'.log'),log);
 const expected=mutation==='report'?'policy-report-candidate-drift':mutation==='candidate'?'policy-candidate-digest-drift':'policy-candidate-source-drift';
 assert(result.status!==0&&log.includes(expected),'Unexpected candidate control: '+log);
 results.push({mutation,rejected:true,error:expected});
}
save(join(output,'results.json'),{driven_by:'agent',results});console.log(JSON.stringify({passed:true,controls:results.length}));
