import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeDeploymentResults } from '../../scripts/merge-deployment-results.mjs';

test('repository official results replace matching production results, including audited provenance', () => {
  const production = [
    { matchId: '100117', divisieId: '1001', homeScore: 10, awayScore: 21, submittedBy: 'live user' },
  ];
  const official = {
    matchId: '100117', divisieId: '1001', homeScore: 12, awayScore: 19,
  };

  assert.deepEqual(mergeDeploymentResults([official], production), [official]);
});

test('keeps production results when the repository has no matching official result', () => {
  const liveResult = { matchId: 'live-only', homeScore: 16, awayScore: 15 };
  const liveMatch = { matchId: '100199', divisieId: '1001', homeScore: 10, awayScore: 21 };
  const repositoryMatch = { matchId: '100199', divisieId: '1001', homeScore: 11, awayScore: 20 };
  const repositoryOnly = { matchId: 'unseeded-live', homeScore: 17, awayScore: 14 };

  assert.deepEqual(
    mergeDeploymentResults([repositoryMatch, repositoryOnly], [liveResult, liveMatch]),
    [liveResult, liveMatch, repositoryOnly],
  );
});

test('retains a production official result when repository data for it is unofficial', () => {
  const productionOfficial = {
    matchId: '200199', divisieId: '2001', officialSource: 'nlpetanque', homeScore: 13, awayScore: 18,
  };
  const repositoryUnofficial = {
    matchId: '200199', divisieId: '2001', homeScore: 19, awayScore: 12,
  };

  assert.deepEqual(
    mergeDeploymentResults([repositoryUnofficial], [productionOfficial]),
    [productionOfficial],
  );
});

test('rejects result arrays with missing or duplicate match IDs', () => {
  assert.throws(() => mergeDeploymentResults([{}], []), /missing or duplicate match ID/);
  assert.throws(
    () => mergeDeploymentResults([], [{ matchId: 'duplicate' }, { matchId: 'duplicate' }]),
    /missing or duplicate match ID/,
  );
});
