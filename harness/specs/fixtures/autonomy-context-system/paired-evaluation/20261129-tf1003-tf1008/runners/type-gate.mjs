import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const out='D:/tmp/tf1003-tf1008-20261129',revision=process.argv[2],final=process.argv[3],dir=join(out,revision);
mkdirSync(dir);
const git=(...args)=>execFileSync('git.exe',args,{encoding:'utf8'}).trim();
const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),dirty:git('status','--porcelain').length>0};
if(final==='final')assert(!candidate.dirty);
writeFileSync(join(dir,'candidate.json'),JSON.stringify(candidate,null,2)+'\n');
const args=['node_modules/@typescript/native-preview/bin/tsgo.js','--project',join(out,'tsconfig.json')];
const startedAt=new Date().toISOString(),start=performance.now();
const result=spawnSync(process.execPath,args,{cwd:process.cwd(),env:{...process.env,TEMP:'D:/tmp',TMP:'D:/tmp',GOMAXPROCS:'1',GOMEMLIMIT:'800MiB',GOGC:'10'},
 encoding:'utf8',windowsHide:true,timeout:1500000,maxBuffer:8*1024*1024});
writeFileSync(join(dir,'types.log'),(result.stdout??'')+(result.stderr??''));
const sourceUnchanged=git('rev-parse','HEAD')===candidate.commit&&(final!=='final'||git('status','--porcelain')==='');
const passed=result.status===0&&sourceUnchanged;
writeFileSync(join(dir,'result.json'),JSON.stringify({schema:'TF1003To1008Verification/v1',driven_by:'agent',candidate,passed,sourceUnchanged,
 steps:[{name:'types',args,cwd:process.cwd(),startedAt,endedAt:new Date().toISOString(),durationMs:performance.now()-start,exitCode:result.status,error:result.error?String(result.error):null}],
 memoryConfiguration:{GOMEMLIMIT:'800MiB',GOGC:'10',GOMAXPROCS:'1'}},null,2)+'\n');
console.log(JSON.stringify({passed,exitCode:result.status,candidate}));process.exitCode=passed?0:1;
