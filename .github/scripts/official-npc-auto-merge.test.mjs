import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processPullRequest } from './official-npc-auto-merge.mjs';

function fixture() {
  const pr = {
    number: 172, state: 'open', draft: false, title: '[NPC data] Refresh',
    base: { ref: 'main', sha: 'base' },
    head: { ref: 'npc-official-refresh-1', sha: 'head', repo: { full_name: 'Febiunz/petanque-npc' } },
    user: { id: 1 }, changed_files: 2,
  };
  const files = [
    { filename: 'backend/history/provenance.json', status: 'modified' },
    { filename: 'backend/data/schedule-1001.json', status: 'modified' },
  ];
  const before = [{ id: 42, home: 'A', away: 'B', date: '2026-01-01' }];
  const after = [{ id: 42, home: 'A', away: 'B', date: '2026-01-02' }];
  const calls = [];
  const client = {
    pull: () => pr, files: () => files,
    content: (_path, sha) => sha === 'base' ? before : after,
    aheadOfHead: () => false,
    mergeInfo: () => ({ headRefOid: 'head', autoMergeRequest: null }),
    update: (...args) => calls.push(['update', ...args]),
    enableAutoMerge: (...args) => calls.push(['merge', ...args]),
  };
  return { pr, files, before, after, calls, client };
}

test('updates a validated behind branch with an expected head', () => {
  const { client, calls } = fixture();
  client.aheadOfHead = () => true;
  assert.equal(processPullRequest(client, 172, 1), 'updating');
  assert.deepEqual(calls, [['update', 172, 'head']]);
});

test('enables squash auto-merge only for the validated head', () => {
  const { client, calls } = fixture();
  assert.equal(processPullRequest(client, 172, 1), 'auto-merge enabled');
  assert.deepEqual(calls, [['merge', 172, 'head']]);
  client.mergeInfo = () => ({ headRefOid: 'other', autoMergeRequest: null });
  assert.throws(() => processPullRequest(client, 172, 1), /changed during validation/);
});

test('leaves existing auto-merge enabled without issuing another merge', () => {
  const { client, calls } = fixture();
  client.mergeInfo = () => ({ headRefOid: 'head', autoMergeRequest: {} });
  processPullRequest(client, 172, 1);
  assert.deepEqual(calls, []);
});

test('rejects other authors, unexpected files and schedule identity changes before updating', () => {
  const { client, pr, files, after, calls } = fixture();
  client.aheadOfHead = () => true;
  pr.user.id = 2;
  assert.throws(() => processPullRequest(client, 172, 1), /token owner/);
  pr.user.id = 1;
  files[1].filename = 'package.json';
  assert.throws(() => processPullRequest(client, 172, 1), /unexpected changed files/);
  files[1].filename = 'backend/data/schedule-1001.json';
  after[0].home = 'C';
  assert.throws(() => processPullRequest(client, 172, 1), /Schedule identity changed/);
  assert.deepEqual(calls, []);
});

test('ignores non-refresh PRs and rejects missing or invalid schedule dates', () => {
  const { client, pr, after, calls } = fixture();
  pr.head.ref = 'other';
  assert.equal(processPullRequest(client, 172, 1), 'skipped');
  pr.head.ref = 'npc-official-refresh-1';
  after[0].date = 'invalid';
  assert.throws(() => processPullRequest(client, 172, 1), /Invalid schedule/);
  assert.deepEqual(calls, []);
});
