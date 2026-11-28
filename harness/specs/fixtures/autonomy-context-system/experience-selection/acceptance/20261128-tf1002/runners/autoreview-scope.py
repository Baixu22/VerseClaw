import importlib.machinery
import importlib.util
from pathlib import Path
root=Path('C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX')
loader=importlib.machinery.SourceFileLoader('cooldown_review',str(root/'openclaw_runtime/.agents/skills/autoreview/scripts/autoreview'))
spec=importlib.util.spec_from_loader(loader.name,loader)
module=importlib.util.module_from_spec(spec)
loader.exec_module(module)
paths=['openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts','openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts',
 'scripts/run-experience-cooldown.mts','tests/unit/autonomy-context-cooldown.test.ts','tests/unit/autonomy-context-experience-catalog-runtime.test.ts',
 'tests/unit/autonomy-context-experience-request.test.ts','harness/specs/fixtures/autonomy-context-system/experience-selection/cooldown-matrix.v1.json',
 'openclaw_runtime/src/knowledge/sekb/knowledge-store.ts','openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.ts','openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts']
def bundle(repo):
 sections=['# TF-1002 cooldown and recovery',module.git(repo,'diff','c245a1092','--',*paths)]
 for path in [paths[0],paths[1],paths[2],paths[3],paths[6]]:
  sections.append('## '+path+'\n'+'\n'.join(f'{i+1}: {line}' for i,line in enumerate((repo/path).read_text(encoding='utf-8').splitlines())))
 return '\n\n'.join(sections)
module.local_bundle=bundle
module.review_paths=lambda *_args,**_kwargs:set(paths)
raise SystemExit(module.main())
