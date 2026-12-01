import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const root=process.cwd(),out='D:/tmp/tf1003-tf1008-20261129';
const [phase,revision,final,mechanism]=process.argv.slice(2),dir=join(out,revision);
mkdirSync(dir);
const git=(...args)=>execFileSync('git.exe',args,{encoding:'utf8'}).trim();
const candidate={commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),dirty:git('status','--porcelain').length>0};
if(final==='final')assert(!candidate.dirty,'Candidate must be clean');
writeFileSync(join(dir,'candidate.json'),JSON.stringify(candidate,null,2)+'\n');
const env={...process.env,TEMP:'D:/tmp',TMP:'D:/tmp',TMPDIR:'D:/tmp',GOMAXPROCS:'1',GOMEMLIMIT:'1800MiB',GOGC:'20',CLAWX_C01_OUTPUT:join(dir,'baseline-replay'),
 npm_config_verify_deps_before_run:'false',pnpm_config_verify_deps_before_run:'false',OPENCLAW_BUILD_ALL_NO_PNPM:'1',OPENCLAW_TSDOWN_SERIAL:'1',OPENCLAW_TSDOWN_HEAP_MB:'3072'};
const steps=[];
function run(name,args,cwd=root,input){const startedAt=new Date().toISOString(),started=performance.now();
 const r=spawnSync(process.execPath,args,{cwd,env,input,encoding:'utf8',windowsHide:true,timeout:1500000,maxBuffer:32*1024*1024});
 writeFileSync(join(dir,name+'.log'),(r.stdout??'')+(r.stderr??''),{flag:'wx'});
 steps.push({name,args,cwd,startedAt,endedAt:new Date().toISOString(),durationMs:performance.now()-started,exitCode:r.status,error:r.error?String(r.error):null});
 console.log(JSON.stringify({name,exitCode:r.status,error:r.error?.message??null}));
 return r.status===0;
}
const tsx=['--max-old-space-size=768','--import','./node_modules/tsx/dist/loader.mjs'];
const runtime=join(root,'openclaw_runtime');
if(phase==='mechanism'){
 run('unit',['--max-old-space-size=768','node_modules/vitest/vitest.mjs','run','tests/unit/autonomy-context-policy-learning.test.ts','tests/unit/autonomy-context-paired-behavior.test.ts',
  'tests/unit/rsi-candidate-evolution.test.ts','tests/unit/rsi-adoption-export.test.ts','tests/unit/autonomy-context-baseline.test.ts','tests/unit/long-session-paired-evaluation.test.ts',
  '--maxWorkers=1','--no-file-parallelism','--reporter=json','--outputFile='+join(dir,'unit.json')]);
 if(run('policy-capture',[...tsx,'../scripts/capture-autonomy-policy-acceptance.mts','--output-dir',join(dir,'policy')],runtime)){
  run('policy-verify',[...tsx,'../scripts/capture-autonomy-policy-acceptance.mts','--verify',join(dir,'policy')],runtime);
  if(run('policy-candidate-controls',[...tsx,join(out,'verify-policy-candidate.mts'),join(dir,'policy'),join(dir,'policy-tamper-copies')],runtime))
   writeFileSync(join(dir,'policy-tamper-results.json'),readFileSync(join(dir,'policy-tamper-copies/results.json')));
 }
 if(run('adapter-scripted',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--output-dir',join(dir,'scripted')],runtime)) {
  run('adapter-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'scripted'),'--export-dir',join(dir,'cost-export')],runtime);
  if(run('adapter-tamper-controls',[...tsx,join(out,'verify-live-controls.mts'),join(dir,'scripted'),join(dir,'tamper-copies')],runtime))
   writeFileSync(join(dir,'tamper-results.json'),readFileSync(join(dir,'tamper-copies/results.json')));
  run('standalone-analysis',[...tsx,'../scripts/autonomy-context-experiment.mts','--mode','analyze','--plan',join(dir,'scripted/plan.json'),
   '--input',join(dir,'scripted/observations.json'),'--capture',join(dir,'scripted'),'--output',join(dir,'standalone-analysis.json')],runtime);
 }
 if(run('adapter-missing-wire',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--scripted-missing-wire','--output-dir',join(dir,'missing-wire')],runtime))
  run('adapter-missing-wire-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'missing-wire')],runtime);
 if(run('adapter-incomplete-sse',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--scripted-incomplete-sse','--output-dir',join(dir,'incomplete-sse')],runtime))
  run('adapter-incomplete-sse-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'incomplete-sse')],runtime);
 if(run('adapter-incomplete-tool',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--scripted-incomplete-sse','--scripted-incomplete-tool','--output-dir',join(dir,'incomplete-tool')],runtime))
  run('adapter-incomplete-tool-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'incomplete-tool')],runtime);
 for(const usage of ['missing','conflicting'])if(run('adapter-usage-'+usage,[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--scripted-usage',usage,'--output-dir',join(dir,'usage-'+usage)],runtime))
  run('adapter-usage-'+usage+'-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'usage-'+usage)],runtime);
 for(const response of ['empty','truncated'])if(run('adapter-sse-'+response,[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--scripted-incomplete-sse','--scripted-empty-sse',response,'--output-dir',join(dir,'sse-'+response)],runtime))
  run('adapter-sse-'+response+'-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'sse-'+response)],runtime);
 run('baseline',['scripts/verify-autonomy-context-baseline.mjs','--frozen-source']);
 run('baseline-candidate',['scripts/verify-autonomy-context-baseline.mjs','--frozen-source','--candidate-report',join(dir,'baseline-replay/offline-run.json')]);
 run('evolution',['scripts/rsi-candidate-evolution-integration.mjs','--out',join(dir,'evolution')]);
}else if(phase==='delayed'){
 if(run('adapter-delayed',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--scripted','--scripted-delayed','--output-dir',join(dir,'capture')],runtime))
  run('adapter-delayed-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'capture')],runtime);
}else if(phase==='tamper'){
 assert(mechanism,'Scripted capture revision required');
 if(run('adapter-tamper-controls',[...tsx,join(out,'verify-live-controls.mts'),join(out,mechanism,'scripted'),join(dir,'tamper-copies')],runtime))
  writeFileSync(join(dir,'tamper-results.json'),readFileSync(join(dir,'tamper-copies/results.json')));
}else if(phase==='controls'){
 assert(mechanism,'Policy capture revision required');
 if(run('experiment-controls',[...tsx,'../scripts/capture-autonomy-experiment-controls.mts','--output-dir',join(dir,'capture'),'--transfer',join(out,mechanism,'policy')],runtime)) {
  run('experiment-verify',[...tsx,'../scripts/capture-autonomy-experiment-controls.mts','--verify',join(dir,'capture')],runtime);
  if(run('experiment-tamper',[...tsx,'../scripts/capture-autonomy-experiment-controls.mts','--verify',join(dir,'capture'),'--tamper-output',join(dir,'tamper-copies')],runtime))
   writeFileSync(join(dir,'tamper-results.json'),readFileSync(join(dir,'tamper-copies/tamper-results.json')));
 }
}else if(phase==='live'){
 assert(final==='final'&&!candidate.dirty,'Live calls require frozen source');
 assert(process.env.LOCAL3065_API_KEY,'Configured loopback credential unavailable');
 if(run('live-capture',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--output-dir',join(dir,'capture')],runtime,
  JSON.stringify({endpoint:'http://127.0.0.1:3065/v1',model:'space-bunny',key:process.env.LOCAL3065_API_KEY}))) {
  run('live-verify',[...tsx,'../scripts/run-autonomy-live-adapter.mts','--verify',join(dir,'capture'),'--export-dir',join(dir,'export')],runtime);
  if(run('live-tamper-controls',[...tsx,join(out,'verify-live-controls.mts'),join(dir,'capture'),join(dir,'tamper-copies')],runtime))
   writeFileSync(join(dir,'tamper-results.json'),readFileSync(join(dir,'tamper-copies/results.json')));
 }
}else if(phase==='types')run('types',['node_modules/@typescript/native-preview/bin/tsgo.js','--project',join(out,'tsconfig.json')]);
else if(phase==='build')run('runtime-build',['scripts/build-openclaw-runtime.mjs']);
else if(phase==='checks'){
 const lintPaths=[...new Set([...git('diff','406b62a406fec4b5785a252479253ba817e48dff','--name-only','-z').split('\0'),...git('ls-files','--others','--exclude-standard','-z').split('\0')])].filter(p=>/\.(m?ts|mjs)$/.test(p));
 run('lint',['--max-old-space-size=512','node_modules/eslint/bin/eslint.js',...lintPaths,'--config',out+'/eslint.config.mjs','--format=json','--output-file='+join(dir,'lint.json')]);
 for(const c of ['c10-c13-closeout']){
  run('harness-'+c,['harness/src/cli.mjs','validate','--spec','harness/specs/tasks/autonomy-context-'+c+'.md','--since','406b62a406fec4b5785a252479253ba817e48dff']);
  run('harness-plan-'+c,['harness/src/cli.mjs','run','--dry-run','--spec','harness/specs/tasks/autonomy-context-'+c+'.md','--since','406b62a406fec4b5785a252479253ba817e48dff']);
 }
 run('comms-replay',['scripts/comms/replay.mjs']);run('comms-compare',['scripts/comms/compare.mjs']);
}else throw Error('Unknown gate');
const sourceUnchanged=git('rev-parse','HEAD')===candidate.commit&&(final!=='final'||git('status','--porcelain')==='');
const passed=sourceUnchanged&&steps.every(row=>row.exitCode===0);
writeFileSync(join(dir,'result.json'),JSON.stringify({schema:'TF1003To1008Verification/v1',driven_by:'agent',candidate,passed,sourceUnchanged,steps},null,2)+'\n');
console.log(JSON.stringify({passed,candidate,steps:steps.map(({name,exitCode})=>({name,exitCode}))}));process.exitCode=passed?0:1;
