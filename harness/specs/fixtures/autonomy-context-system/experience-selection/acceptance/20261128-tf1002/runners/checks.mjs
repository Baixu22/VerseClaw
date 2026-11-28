import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const out='D:/tmp/tf1002-cooldown-20261128-01a21c8d',version=process.argv[2]??'r1',steps=[];
const env={...process.env,TEMP:'D:/tmp',TMP:'D:/tmp',TMPDIR:'D:/tmp',GOMEMLIMIT:'1800MiB',GOMAXPROCS:'1',GOGC:'20'};
const runs=[
 ['lint',['--max-old-space-size=512','node_modules/eslint/bin/eslint.js','openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts','openclaw_runtime/src/knowledge/sekb/knowledge-store.ts','openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.ts','openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts','openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts','tests/unit/autonomy-context-cooldown.test.ts','tests/unit/autonomy-context-experience-catalog-runtime.test.ts','tests/unit/autonomy-context-experience-request.test.ts','scripts/run-experience-cooldown.mts','--config',out+'/eslint.config.mjs','--format=json','--output-file='+out+'/lint-'+version+'.json']],
 ['harness',['harness/src/cli.mjs','validate','--spec','harness/specs/tasks/autonomy-context-c09.md','--since','3919cf5b867a7bc8bf4c087f927deb97f6e827b0']],
 ['harness-plan',['harness/src/cli.mjs','run','--dry-run','--spec','harness/specs/tasks/autonomy-context-c09.md','--since','3919cf5b867a7bc8bf4c087f927deb97f6e827b0']],
 ['comms-replay',['scripts/comms/replay.mjs']],['comms-compare',['scripts/comms/compare.mjs']]
];
for(const [name,args] of runs){const r=spawnSync(process.execPath,args,{env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:8*1024*1024});
 writeFileSync(out+'/'+name+'-'+version+'.log',(r.stdout??'')+(r.stderr??''),{flag:'wx'});steps.push({name,exitCode:r.status,error:r.error?String(r.error):null});}
writeFileSync(out+'/checks-'+version+'.json',JSON.stringify({driven_by:'agent',passed:steps.every(r=>r.exitCode===0),steps},null,2)+'\n',{flag:'wx'});
process.exitCode=steps.every(r=>r.exitCode===0)?0:1;
