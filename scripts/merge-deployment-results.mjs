import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isOfficialResult } from '../backend/history/officialResults.js';

function indexResults(results, source) {
  if (!Array.isArray(results)) {
    throw new Error(`${source} must contain a JSON array`);
  }

  const indexes = new Map();
  for (const [index, result] of results.entries()) {
    const matchId = result?.matchId || result?.fixtureId;
    if (typeof matchId !== 'string' || !matchId.trim() || indexes.has(matchId)) {
      throw new Error(`${source} contains a missing or duplicate match ID`);
    }
    indexes.set(matchId, index);
  }
  return indexes;
}

export function mergeDeploymentResults(repositoryResults, productionResults) {
  indexResults(repositoryResults, 'Repository results');
  const productionIndexes = indexResults(productionResults, 'Production results');
  const merged = [...productionResults];

  for (const repositoryResult of repositoryResults) {
    const matchId = repositoryResult.matchId || repositoryResult.fixtureId;
    const productionIndex = productionIndexes.get(matchId);
    if (productionIndex === undefined) {
      productionIndexes.set(matchId, merged.length);
      merged.push(repositoryResult);
    } else if (isOfficialResult(repositoryResult)) {
      merged[productionIndex] = repositoryResult;
    }
  }

  return merged;
}

async function main(args) {
  if (args.length !== 3) {
    throw new Error('Usage: merge-deployment-results.mjs <repository-results> <production-results> <output>');
  }

  const [repositoryPath, productionPath, outputPath] = args;
  const repositoryResults = JSON.parse(await readFile(repositoryPath, 'utf8'));
  const productionResults = JSON.parse(await readFile(productionPath, 'utf8'));
  const merged = mergeDeploymentResults(repositoryResults, productionResults);
  await writeFile(outputPath, `${JSON.stringify(merged, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
