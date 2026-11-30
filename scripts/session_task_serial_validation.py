"""Validate serial test receipts before reusing or accepting their results."""
import argparse
import hashlib
import json
import re
from pathlib import Path
try:
    import psutil
except ImportError:
    psutil = None

COUNT_FIELDS = ('numTotalTests', 'numPassedTests', 'numFailedTests', 'numPendingTests', 'numTodoTests')
SHA256_RE = re.compile(r'^[0-9a-f]{64}$')


def require_all_passed(result):
    counts = {key: result.get(key) for key in COUNT_FIELDS}
    if (result.get('success') is not True
            or any(type(value) is not int or value < 0 for value in counts.values())
            or counts['numTotalTests'] <= 0
            or counts['numPassedTests'] != counts['numTotalTests']
            or any(counts[key] != 0 for key in COUNT_FIELDS[2:])):
        raise ValueError('Incomplete or inconsistent test counts')
    return counts


def require_step_files(steps, expected_files, *, complete):
    files = [step['file'] for step in steps]
    if (not expected_files or len(set(expected_files)) != len(expected_files)
            or len(set(files)) != len(files) or not set(files) <= set(expected_files)
            or complete and set(files) != set(expected_files)):
        raise ValueError('Missing, duplicate or unexpected test files')


def require_step_result(step, result, root):
    counts = require_all_passed(result)
    argv = step['argv']
    if 'run' not in argv or argv[argv.index('run') + 1:argv.index('run') + 2] != [step['file']]:
        raise ValueError('Command does not match the test file')
    suites = result.get('testResults', [])
    if len(suites) != 1 or Path(suites[0]['name']).resolve() != (Path(root) / step['file']).resolve():
        raise ValueError('Result does not match the test file')
    assertions = suites[0].get('assertionResults', [])
    if (suites[0].get('status') != 'passed' or len(assertions) != counts['numTotalTests']
            or any(item.get('status') != 'passed' for item in assertions)):
        raise ValueError('Assertions do not match the passing counts')
    return counts


def require_sources(report, plan):
    has_plan_sources = 'sources' in plan and plan['sources'] is not None
    has_report_sources = 'sources' in report and report['sources'] is not None
    if not has_plan_sources and not has_report_sources:
        return
    sources = report.get('sources')
    if not isinstance(sources, list) or not sources:
        raise ValueError('Missing or invalid source hashes in report')
    seen = set()
    normalized_report = []
    root = Path(plan['root'])
    for entry in sources:
        if not isinstance(entry, dict):
            raise ValueError('Invalid source entry')
        rel = entry.get('path')
        expected = entry.get('sha256')
        if not isinstance(rel, str) or not rel.strip() or rel in seen:
            raise ValueError('Missing or duplicate source path')
        if not isinstance(expected, str) or not SHA256_RE.fullmatch(expected):
            raise ValueError('Invalid source sha256: ' + rel)
        source_path = root / rel
        if not source_path.is_file():
            raise ValueError('Missing source file: ' + rel)
        actual = hashlib.sha256(source_path.read_bytes()).hexdigest()
        if actual != expected:
            raise ValueError('Source hash differs: ' + rel)
        seen.add(rel)
        normalized_report.append((rel, expected))
    if has_plan_sources:
        plan_sources = plan.get('sources')
        if not isinstance(plan_sources, list) or not plan_sources:
            raise ValueError('Invalid source hashes in plan')
        normalized_plan = []
        for entry in plan_sources:
            if not isinstance(entry, dict) or not isinstance(entry.get('path'), str) or not isinstance(entry.get('sha256'), str):
                raise ValueError('Invalid plan source entry')
            normalized_plan.append((entry['path'], entry['sha256']))
        if normalized_report != normalized_plan:
            raise ValueError('Report sources differ from verification plan')


def require_processes_exited(report):
    retained = report.get('retainedReport')
    if retained is not None:
        if not isinstance(retained, dict) or retained.get('observedProcessesNowExited') is not True:
            raise ValueError('Retained report processes have not exited')
        if retained.get('originalStatus') != 'passed':
            raise ValueError('Retained report did not pass')
        if 'sha256' in retained:
            expected = retained.get('sha256')
            if not isinstance(expected, str) or not SHA256_RE.fullmatch(expected):
                raise ValueError('Invalid retained report sha256')
            retained_path = retained.get('path')
            if not isinstance(retained_path, str) or not retained_path.strip() or not Path(retained_path).is_file():
                raise ValueError('Missing retained report file')
            if hashlib.sha256(Path(retained_path).read_bytes()).hexdigest() != expected:
                raise ValueError('Retained report hash differs')
    for step in report['steps']:
        if 'liveProcessIdsAfter' not in step:
            raise ValueError('Missing liveProcessIdsAfter')
        live = step['liveProcessIdsAfter']
        if not isinstance(live, list) or len(live) != 0:
            raise ValueError('Step left live processes')
        if 'observedProcesses' not in step:
            raise ValueError('Missing observedProcesses')
        observed = step['observedProcesses']
        if not isinstance(observed, list):
            raise ValueError('Invalid observedProcesses')
        if observed and psutil is None:
            raise ValueError('Cannot verify observedProcesses without psutil')
        for item in observed:
            if (not isinstance(item, dict) or type(item.get('pid')) is not int or item['pid'] <= 0
                    or not isinstance(item.get('createdAt'), (int, float))
                    or isinstance(item.get('createdAt'), bool)):
                raise ValueError('Invalid observed process entry')
            try:
                proc = psutil.Process(item['pid'])
                if proc.is_running() and abs(proc.create_time() - item['createdAt']) < 0.001:
                    raise ValueError('Observed process is still running')
            except psutil.NoSuchProcess:
                pass


def verify_report(report, plan):
    if report['candidate'] != plan['candidate']:
        raise ValueError('Candidate differs from the verification plan')
    require_sources(report, plan)
    require_step_files(report['steps'], plan['files'], complete=True)
    require_processes_exited(report)
    counts = dict.fromkeys(COUNT_FIELDS, 0)
    for step in report['steps']:
        if step['exitCode'] != 0 or step.get('resourceStop'):
            raise ValueError('Test execution failed')
        for key in ('stdout', 'stderr', 'result'):
            if hashlib.sha256(Path(step[key + 'Path']).read_bytes()).hexdigest() != step[key + 'Sha256']:
                raise ValueError('Receipt hash differs: ' + key)
        result = json.loads(Path(step['resultPath']).read_text(encoding='utf-8'))
        actual = require_step_result(step, result, plan['root'])
        if step['tests'] != actual:
            raise ValueError('Recorded counts differ from the original result')
        for key in COUNT_FIELDS:
            counts[key] += actual[key]
    require_all_passed({'success': True, **counts})
    if counts['numTotalTests'] != plan['expectedTests']:
        raise ValueError('Total differs from the verification plan')
    return counts


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--plan', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = json.loads(args.report.read_text(encoding='utf-8'))
    plan = json.loads(args.plan.read_text(encoding='utf-8'))
    counts = verify_report(report, plan)
    output = {'driven_by': 'agent', 'actor': 'session-task-serial-validator', 'status': 'passed',
              'testCandidate': report['candidate'], 'counts': counts, 'files': len(report['steps']),
              'reportSha256': hashlib.sha256(args.report.read_bytes()).hexdigest(),
              'planSha256': hashlib.sha256(args.plan.read_bytes()).hexdigest(),
              'validatorSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), 'testsRerun': 0}
    with args.output.open('x', encoding='utf-8') as stream:
        json.dump(output, stream, indent=2)
        stream.write('\n')
    print(json.dumps(output))
