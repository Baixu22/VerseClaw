import { describe, expect, it } from 'vitest';
import { excerptFromSelection, unavailableQuestionTarget, validateQuestionTarget } from '../../electron/services/knowledge-question-target';

describe('knowledge question targets', () => {
  it('keeps project scope separate from supplied sources', () => {
    expect(() => validateQuestionTarget({ kind: 'project' }, [{ id: 'manual', kind: 'wiki' }])).toThrow('conflicts');
    expect(() => validateQuestionTarget({ kind: 'project' }, [])).not.toThrow();
  });

  it('requires material for source-set scope and bounds selected passages', () => {
    expect(() => validateQuestionTarget({ kind: 'source-set' }, [])).toThrow('The selected source set has no sources');
    expect(() => validateQuestionTarget({ kind: 'selection', text: '  ' }, [])).toThrow('Invalid selected passage');
    expect(() => validateQuestionTarget({ kind: 'selection', text: 'A valid passage' }, [])).not.toThrow();
  });

  it('returns the most relevant whole line with UTF-16 offsets', () => {
    expect(excerptFromSelection('retry interval', 'Opening note\nRetry interval is 701 ms\nClosing note'))
      .toEqual({ text: 'Retry interval is 701 ms', start: 13, end: 37 });
    expect(unavailableQuestionTarget('unavailable')).toMatchObject({ code: 'KNOWLEDGE_TARGET_UNAVAILABLE', status: 422 });
  });
});
