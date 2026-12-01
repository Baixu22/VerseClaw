import assert from 'node:assert/strict';
import { execFileSync,spawnSync } from 'node:child_process';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root=process.cwd(),out='D:/tmp/tf1002-cooldown-20261128-01a21c8d';
const [phase,revision]=process.argv.slice(2),dir=join(out,revision);
mkdirSync(dir);
const git=(...args)=>execFileSync('git.exe',args,{encoding:'utf8'}).trim();
const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),dirty:git('status','--porcelain').length>0};
assert(!candidate.dirty,'Candidate must be clean');
writeFileSync(join(dir,'candidate.json'),JSON.stringify(candidate,null,2)+'\n');
const env={...process.env,TEMP:'D:/tmp',TMP:'D:/tmp',TMPDIR:'D:/tmp',GOMAXPROCS:'1',GOMEMLIMIT:'1800MiB',GOGC:'20',
 npm_config_verify_deps_before_run:'false',pnpm_config_verify_deps_before_run:'false',OPENCLAW_BUILD_ALL_NO_PNPM:'1',OPENCLAW_TSDOWN_SERIAL:'1',OPENCLAW_TSDOWN_HEAP_MB:'3072'};
const steps=[];
function run(name,args,cwd=root){const startedAt=new Date().toISOString(),started=performance.now();
 const r=spawnSync(process.execPath,args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:1500000,maxBuffer:32*1024*1024});
 writeFileSync(join(dir,name+'.log'),(r.stdout??'')+(r.stderr??''),{flag:'wx'});
 steps.push({name,args,cwd,startedAt,endedAt:new Date().toISOString(),durationMs:performance.now()-started,exitCode:r.status,error:r.error?String(r.error):null});}
if(phase==='mechanism'){
 run('unit',['--max-old-space-size=768','node_modules/vitest/vitest.mjs','run','tests/unit/autonomy-context-cooldown.test.ts','tests/unit/autonomy-context-experience-catalog-runtime.test.ts',
  'tests/unit/autonomy-context-experience-selection.test.ts','tests/unit/rsi-adoption-attribution.test.ts','tests/unit/project-rag-sekb-attribution.test.ts','tests/unit/sekb-trajectory-redaction-p3-001.test.ts',
  '--maxWorkers=1','--no-file-parallelism','--reporter=json','--outputFile='+join(dir,'unit.json')]);
 run('capture',['--max-old-space-size=192','--import','./openclaw_runtime/node_modules/tsx/dist/loader.mjs','scripts/run-experience-cooldown.mts','--output-dir',join(dir,'capture')]);
 run('controls',['--max-old-space-size=192','--import','./openclaw_runtime/node_modules/tsx/dist/loader.mjs',join(out,'controls.mts'),join(dir,'capture'),join(dir,'controls')]);
 run('prior-matrix',['--max-old-space-size=128','scripts/run-experience-request-matrix.mjs','--output-dir',join(dir,'prior-matrix')]);
 run('selection-replay',['--max-old-space-size=192','scripts/replay-experience-selection.mjs']);
 run('selection-outputs',['--max-old-space-size=192','scripts/replay-experience-selection.mjs','--task-outputs','harness/specs/fixtures/autonomy-context-system/experience-selection/task-outputs']);
 run('catalog-replay',['--max-old-space-size=384','--import','./node_modules/tsx/dist/loader.mjs','../scripts/replay-experience-catalog-arms.ts','--output-dir',join(dir,'catalog-replay')],join(root,'openclaw_runtime'));
 run('runtime',['scripts/run-vitest.mjs','src/knowledge/sekb/experience-block-bridge.test.ts','src/agents/embedded-agent-runner/sekb-runtime.test.ts','src/knowledge/sekb/session-cascade-delete.test.ts','--maxWorkers=1','--no-file-parallelism','--reporter=json','--outputFile='+join(dir,'runtime.json')],join(root,'openclaw_runtime'));
 run('checks',[join(out,'checks.mjs'),revision]);
}else if(phase==='types')run('types',['node_modules/@typescript/native-preview/bin/tsgo.js','--project',join(out,'tsconfig.json')]);
else if(phase==='build')run('runtime-build',['scripts/build-openclaw-runtime.mjs']);
else throw Error('Unknown final gate');
const sourceUnchanged=git('rev-parse','HEAD')===candidate.commit&&git('status','--porcelain')==='';
const passed=sourceUnchanged&&steps.every(row=>row.exitCode===0);
writeFileSync(join(dir,'result.json'),JSON.stringify({schema:'TF1002FinalVerification/v1',driven_by:'agent',candidate,passed,sourceUnchanged,steps},null,2)+'\n');
console.log(JSON.stringify({passed,candidate,steps:steps.map(({name,exitCode})=>({name,exitCode}))}));
process.exitCode=passed?0:1;
