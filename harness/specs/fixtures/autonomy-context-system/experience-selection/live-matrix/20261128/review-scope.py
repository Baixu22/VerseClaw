import importlib.machinery
import importlib.util
import sys
from pathlib import Path

sys.dont_write_bytecode = True

root = Path('D:/ClawX-work/autoresearch-catalog-20261127-01a21c8d')
helper = root / 'openclaw_runtime/.agents/skills/autoreview/scripts/autoreview'
loader = importlib.machinery.SourceFileLoader('live_autoreview', str(helper))
spec = importlib.util.spec_from_loader(loader.name, loader)
module = importlib.util.module_from_spec(spec)
loader.exec_module(module)
paths = [
    'scripts/run-experience-live-matrix.mjs', 'scripts/experience-live-case.mts',
    'scripts/lib/experience-live-evidence.mjs', 'tests/unit/experience-live-evidence.test.ts',
    'openclaw_runtime/src/agents/usage.ts', 'tests/unit/deepseek-prompt-cache-runtime.test.ts',
    'harness/specs/tasks/autonomy-context-c09.md', 'harness/specs/tasks/autonomy-context-review-fixes.md',
    'README.md', 'README.zh-CN.md', 'README.ja-JP.md', 'README.ru-RU.md',
]

def incremental_bundle(repo):
    sections = ['# Incremental source review', 'Source root: ' + str(root),
                'Earlier C09/C10/C13 changes retain their prior review. These paths contain every change in the current live-provider increment.',
                module.git(repo, 'diff', 'HEAD', '--', *paths)]
    for path in paths:
        sections.append('## Current source: ' + path + '\n' + module.read_text(repo / path, limit=60000))
    return '\n\n'.join(sections)

module.local_bundle = incremental_bundle
module.review_paths = lambda *_args, **_kwargs: set(paths)
raise SystemExit(module.main())
