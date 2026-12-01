import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

// Input identity only: owner records and raw receipts retain their existing digests.
export function learningInputDigest(input) {
  const canonical = value => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
      assert(Number.isFinite(value), 'LEARNING_INPUT_JSON_REQUIRED');
      return value;
    }
    assert(value && typeof value === 'object', 'LEARNING_INPUT_JSON_REQUIRED');
    if (Array.isArray(value)) return Array.from(value, canonical);
    assert([Object.prototype, null].includes(Object.getPrototypeOf(value)), 'LEARNING_INPUT_JSON_REQUIRED');
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  };
  return createHash('sha256').update(JSON.stringify(canonical(input))).digest('hex');
}
