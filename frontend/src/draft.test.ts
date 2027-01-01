import assert from 'node:assert/strict';
import test from 'node:test';
import { DRAFT_MAX_LEN, DRAFT_PREFIX, DRAFT_TTL_DAYS, draftKey, pruneStaleDrafts, truncateDraft } from './draft.ts';

test('draftKey uses the murre.draft.<sid> rule', () => {
  assert.equal(draftKey('sid_abc'), 'murre.draft.sid_abc');
  assert.ok(draftKey('x').startsWith(DRAFT_PREFIX));
  assert.equal(DRAFT_PREFIX, 'murre.draft.');
});

test('truncateDraft keeps short text and truncates long text', () => {
  const short = 'hello';
  assert.equal(truncateDraft(short), short);

  const long = 'a'.repeat(DRAFT_MAX_LEN + 100);
  const truncated = truncateDraft(long);
  assert.equal(truncated.length, DRAFT_MAX_LEN);
  assert.equal(truncated, 'a'.repeat(DRAFT_MAX_LEN));
});

test('truncateDraft boundary: exactly at limit is not truncated', () => {
  const exact = 'b'.repeat(DRAFT_MAX_LEN);
  assert.equal(truncateDraft(exact), exact);
});

// ---- pruneStaleDrafts with a fake Storage ----

function makeFakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  } as Storage;
}

test('pruneStaleDrafts removes expired draft keys only', () => {
  const now = 1_000_000_000_000;
  const stale = now - (DRAFT_TTL_DAYS + 1) * 24 * 60 * 60 * 1000; // 31 days ago
  const fresh = now - 24 * 60 * 60 * 1000; // 1 day ago

  const storage = makeFakeStorage({
    'murre.draft.s1': JSON.stringify({ at: stale, text: 'old' }),
    'murre.draft.s2': JSON.stringify({ at: fresh, text: 'new' }),
    'other.key': 'untouched',
  });

  const removed = pruneStaleDrafts(now, storage);
  assert.equal(removed, 1);
  assert.equal(storage.getItem('murre.draft.s1'), null);
  assert.notEqual(storage.getItem('murre.draft.s2'), null);
  assert.equal(storage.getItem('other.key'), 'untouched');
});

test('pruneStaleDrafts keeps unparseable values (no false deletion)', () => {
  const now = 1_000_000_000_000;
  const storage = makeFakeStorage({
    'murre.draft.bad': 'not-json',
  });
  const removed = pruneStaleDrafts(now, storage);
  assert.equal(removed, 0);
  assert.equal(storage.getItem('murre.draft.bad'), 'not-json');
});

test('pruneStaleDrafts ignores non-draft keys', () => {
  const now = 1_000_000_000_000;
  const storage = makeFakeStorage({
    'pimate.other': JSON.stringify({ at: 0 }),
    'murre.draft.ok': JSON.stringify({ at: now, text: 'keep' }),
  });
  const removed = pruneStaleDrafts(now, storage);
  assert.equal(removed, 0);
  assert.equal(storage.getItem('murre.draft.ok'), JSON.stringify({ at: now, text: 'keep' }));
});

test('pruneStaleDrafts returns 0 when storage is undefined', () => {
  assert.equal(pruneStaleDrafts(Date.now(), undefined), 0);
});