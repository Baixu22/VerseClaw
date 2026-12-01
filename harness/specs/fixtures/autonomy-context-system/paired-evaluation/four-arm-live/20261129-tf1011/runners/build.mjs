import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const root=process.cwd(),dir='D:/tmp/c13-four-arm-live-20261129/'+process.argv[2];
const git=(...args)=>execFileSync('git.exe',args,{encoding:'utf8'}).trim();
const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),dirty:git('status','--porcelain').length>0};
assert(!candidate.dirty);mkdirSync(dir);
const startedAt=new Date().toISOString(),start=performance.now(),args=['scripts/build-openclaw-runtime.mjs'];
const r=spawnSync(process.execPath,args,{cwd:root,env:{...process.env,TEMP:'D:/tmp',TMP:'D:/tmp',OPENCLAW_BUILD_ALL_NO_PNPM:'1',
 OPENCLAW_TSDOWN_SERIAL:'1',OPENCLAW_TSDOWN_HEAP_MB:'3072',npm_config_verify_deps_before_run:'false',pnpm_config_verify_deps_before_run:'false'},
 windowsHide:true,encoding:'utf8',timeout:1800000,maxBuffer:32*1024*1024});
writeFileSync(dir+'/build.log',(r.stdout??'')+(r.stderr??''));
const sourceUnchanged=git('rev-parse','HEAD')===candidate.commit&&git('status','--porcelain')==='';
const passed=r.status===0&&sourceUnchanged;
writeFileSync(dir+'/result.json',JSON.stringify({driven_by:'agent',candidate,passed,sourceUnchanged,steps:[{name:'runtime-build',args,cwd:root,
 startedAt,endedAt:new Date().toISOString(),durationMs:performance.now()-start,exitCode:r.status,error:r.error?.message??null}]},null,2)+'\n');
console.log(JSON.stringify({passed,exitCode:r.status}));process.exitCode=passed?0:1;
