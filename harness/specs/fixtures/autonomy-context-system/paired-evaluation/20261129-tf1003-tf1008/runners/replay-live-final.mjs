import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const out='D:/tmp/tf1003-tf1008-20261129',root=process.cwd(),version=process.argv[2],dir=join(out,version);
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const git=(...args)=>execFileSync('git.exe',args,{encoding:'utf8'}).trim();
const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),dirty:git('status','--porcelain').length>0};
assert(!candidate.dirty);
const original=join(out,'live-final-r5'),previous=read(join(original,'result.json'));
assert.deepEqual(candidate,previous.candidate);
assert(previous.steps.find(step=>step.name==='live-capture')?.exitCode===0);
assert(previous.steps.find(step=>step.name==='live-verify')?.exitCode===0);
const receipt=read('D:/ClawX-acceptance/resource-queue/runs/tf1003-1008-20261129-live-final-r5/receipt.json');
assert(receipt.status==='failed'&&receipt.treeExited&&receipt.sourceUnchanged);
mkdirSync(dir);
writeFileSync(join(dir,'candidate.json'),JSON.stringify(candidate,null,2)+'\n');
cpSync(join(original,'capture'),join(dir,'capture'),{recursive:true,filter:path=>!/[\\/](?:owner|work)(?:[\\/]|$)/.test(path)&&!path.includes('.sqlite')});
const integrity=readFileSync(join(original,'capture/integrity.json'));
assert(readFileSync(join(dir,'capture/integrity.json')).equals(integrity));
writeFileSync(join(dir,'capture-provenance.json'),JSON.stringify({driven_by:'agent',candidate,originalDirectory:original,
 originalResult:previous,originalReceipt:receipt,originalIntegritySha256:createHash('sha256').update(integrity).digest('hex'),
 providerRequestsInThisJob:0,reason:'Replay retained successful provider capture after dependency-read failure in a tamper subprocess and missing supervisor receipt.'},null,2)+'\n');
const steps=[];
function run(name,args){const startedAt=new Date().toISOString(),start=performance.now();
 const r=spawnSync(process.execPath,args,{cwd:join(root,'openclaw_runtime'),env:{...process.env,TEMP:'D:/tmp',TMP:'D:/tmp'},
  encoding:'utf8',windowsHide:true,timeout:900000,maxBuffer:16*1024*1024});
 writeFileSync(join(dir,name+'.log'),(r.stdout??'')+(r.stderr??''));
 steps.push({name,args,cwd:join(root,'openclaw_runtime'),startedAt,endedAt:new Date().toISOString(),durationMs:performance.now()-start,exitCode:r.status,error:r.error?.message??null});
 console.log(JSON.stringify({name,exitCode:r.status}));return r.status===0;
}
const tsx=['--max-old-space-size=768','--import','./node_modules/tsx/dist/loader.mjs'];
if(run('live-original-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'capture'),'--export-dir',join(dir,'export')])){
 if(run('live-tamper-controls',[...tsx,join(out,'verify-live-controls.mts'),join(dir,'capture'),join(dir,'tamper-copies')]))
  writeFileSync(join(dir,'tamper-results.json'),readFileSync(join(dir,'tamper-copies/results.json')));
}
const sourceUnchanged=git('rev-parse','HEAD')===candidate.commit&&git('status','--porcelain')==='';
const passed=sourceUnchanged&&steps.length===2&&steps.every(step=>step.exitCode===0);
writeFileSync(join(dir,'result.json'),JSON.stringify({schema:'TF1003To1008Verification/v1',driven_by:'agent',candidate,passed,sourceUnchanged,steps},null,2)+'\n');
process.exitCode=passed?0:1;
