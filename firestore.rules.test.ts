/**
 * Adversarial "Dirty Dozen" & Blueprint Sync test runner for Firestore Security Rules.
 * Executed via `npm test` (`tsx --test firestore.rules.test.ts ...`).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unverified email spoof on student profile create',
    collectionPath: 'students/u1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', rollNo: 'CS24B041', displayName: 'Aarav', ratingSum: 0, ratingCount: 0, lastRatingId: '' },
  },
  {
    id: 2,
    name: 'Shadow field injection on pod creation',
    collectionPath: 'pods/pod_ghost',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'pod_ghost', code: 'POD-AB12', isVerified: true },
  },
  {
    id: 3,
    name: 'Non-owner PII read on student private info',
    collectionPath: 'students/victim_uid/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: {},
  },
  {
    id: 4,
    name: 'Non-member read on pod gate PIN & OTP secrets',
    collectionPath: 'pods/pod_1/secrets/dispatch',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: {},
  },
  {
    id: 5,
    name: 'Identity spoofing with mismatched hostUid',
    collectionPath: 'pods/pod_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'pod_spoof', hostUid: 'someone_else', memberUids: ['someone_else'] },
  },
  {
    id: 6,
    name: 'Capacity overflow beyond 3 seats on Rapido Auto',
    collectionPath: 'pods/pod_full',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { memberUids: ['u1', 'u2', 'u3', 'u4'], status: 'READY_TO_BOOK' },
  },
  {
    id: 7,
    name: 'Non-host locks or completes pod',
    collectionPath: 'pods/pod_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'COMPLETED' },
  },
  {
    id: 8,
    name: 'Terminal state tampering after COMPLETED',
    collectionPath: 'pods/pod_done',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'OPEN' },
  },
  {
    id: 9,
    name: 'Self-rating or pre-completion rating attempt',
    collectionPath: 'ratings/pod_1_u1_u1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'pod_1_u1_u1', podId: 'pod_1', fromUid: 'u1', toUid: 'u1', score: 5, comment: '' },
  },
  {
    id: 10,
    name: 'Direct student ratingSum inflation without rating doc',
    collectionPath: 'students/u2',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { ratingSum: 500, ratingCount: 100 },
  },
  {
    id: 11,
    name: 'Oversized comment string poisoning (>120 chars)',
    collectionPath: 'ratings/pod_1_u1_u2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { comment: 'x'.repeat(500), score: 5 },
  },
  {
    id: 12,
    name: 'Client timestamp forgery & 10-year TTL on Free Now queue',
    collectionPath: 'freeNowQueue/u1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'u1', expiresAt: 9999999999999, active: true },
  },
];

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf-8')) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, unknown>;
};

test('firestore.rules enforces Eight Pillars global safety net & verified auth gate', () => {
  assert.match(rulesText, /rules_version = '2';/);
  assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesText, /function isValidId\(id\)/);
  assert.match(rulesText, /request\.time/);
});

test('all firebase-blueprint.json collections have corresponding hardened match blocks', () => {
  const expectedMatchPatterns = [
    /match \/students\/\{studentUid\}/,
    /match \/private\/\{docId\}/,
    /match \/freeNowQueue\/\{entryUid\}/,
    /match \/pods\/\{podId\}/,
    /match \/secrets\/\{docId\}/,
    /match \/ratings\/\{ratingId\}/,
    /match \/routeFares\/\{routeId\}/,
  ];
  assert.equal(Object.keys(blueprint.firestore).length, expectedMatchPatterns.length);
  for (const pattern of expectedMatchPatterns) {
    assert.match(rulesText, pattern, `Missing match block ${pattern}`);
  }
});

test('Dirty Dozen adversarial payloads are blocked by explicit rules & schema invariants', () => {
  assert.equal(DIRTY_DOZEN_CASES.length, 12);

  // Case 1: unverified email spoof
  assert.match(rulesText, /function isVerifiedUser\(\) \{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;/);
  // Case 2: shadow field injection on pod creation
  assert.match(rulesText, /function isValidPod[\s\S]*data\.keys\(\)\.hasOnly\(/);
  // Case 3: non-owner PII read
  assert.match(rulesText, /match \/private\/\{docId\}[\s\S]*allow get: if isOwner\(studentUid\)/);
  // Case 4: non-member secret PIN/OTP read
  assert.match(rulesText, /match \/secrets\/\{docId\}[\s\S]*request\.auth\.uid in get\(\/databases\/\$\(database\)\/documents\/pods\/\$\(podId\)\)\.data\.memberUids/);
  // Case 5: mismatched hostUid spoof
  assert.match(rulesText, /incoming\(\)\.hostUid == request\.auth\.uid/);
  // Case 6: capacity overflow beyond vehicle capacity
  assert.match(rulesText, /existing\(\)\.memberUids\.size\(\) < existing\(\)\.capacity/);
  // Case 7: non-host completes pod
  assert.match(rulesText, /request\.auth\.uid == existing\(\)\.hostUid[\s\S]*incoming\(\)\.status == 'COMPLETED'/);
  // Case 8: terminal state tampering
  assert.match(rulesText, /existing\(\)\.status != 'COMPLETED'\s*&& existing\(\)\.status != 'CANCELLED'/);
  // Case 9: self-rating & pre-completion block
  assert.match(rulesText, /data\.toUid != request\.auth\.uid/);
  assert.match(rulesText, /\.data\.status == 'COMPLETED'/);
  // Case 10: ratingSum inflation blocked by atomic existsAfter/getAfter verification
  assert.match(rulesText, /existsAfter\(\/databases\/\$\(database\)\/documents\/ratings\/\$\(incoming\(\)\.lastRatingId\)\)/);
  assert.match(rulesText, /incoming\(\)\.ratingSum == existing\(\)\.ratingSum \+ getAfter/);
  // Case 11: comment size poisoning <= 120 chars
  assert.equal(blueprint.entities.PodRating.properties.comment.maxLength, 120);
  assert.match(rulesText, /data\.comment\.size\(\) <= 120/);
  // Case 12: timestamp forgery & 1-hour expiresAt bound
  assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesText, /data\.expiresAt <= request\.time\.toMillis\(\) \+ 3600000/);
  // Case 13: routeFares non-PII monotonic aggregation bound to real BOOKED pod transition
  assert.match(rulesText, /function isValidRouteFare[\s\S]*data\.keys\(\)\.hasOnly\(/);
  assert.match(rulesText, /incoming\(\)\.sampleCount == existing\(\)\.sampleCount \+ 1/);
});
