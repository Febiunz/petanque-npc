import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const repository = 'Febiunz/petanque-npc';
const allowedDataFile = /^backend\/data\/(matches|schedule)-(1001|2001|2002)\.json$/;
const scheduleFile = /^backend\/data\/schedule-(1001|2001|2002)\.json$/;
const provenance = 'backend/history/provenance.json';

function isCandidate(pr) {
  return pr.state === 'open' && !pr.draft && pr.base?.ref === 'main'
    && pr.head?.repo?.full_name === repository
    && pr.head.ref.startsWith('npc-official-refresh-')
    && pr.title.startsWith('[NPC data] ');
}

function validateFiles(pr, files) {
  if (files.length !== pr.changed_files || files.length < 2 || files.length > 7
      || !files.some(file => file.filename === provenance)
      || !files.every(file => file.status === 'modified'
        && (file.filename === provenance || allowedDataFile.test(file.filename)))) {
    throw new Error(`PR #${pr.number} has unexpected changed files`);
  }
}

function validateSchedule(before, after, filename) {
  if (!Array.isArray(before) || !Array.isArray(after)
      || !after.every(item => item && typeof item.date === 'string'
        && /^\d{4}-\d{2}-\d{2}$/.test(item.date))) {
    throw new Error(`Invalid schedule in ${filename}`);
  }
  const withoutDates = items => items.map(({ date, ...rest }) => rest);
  if (!isDeepStrictEqual(withoutDates(before), withoutDates(after))) {
    throw new Error(`Schedule identity changed in ${filename}`);
  }
}

export function processPullRequest(client, number, actorId) {
  const pr = client.pull(number);
  if (!isCandidate(pr)) return 'skipped';
  if (pr.user.id !== actorId) throw new Error(`PR #${number} was not created by the refresh token owner`);
  const head = pr.head.sha;
  const base = pr.base.sha;
  const files = client.files(number);
  validateFiles(pr, files);
  for (const { filename } of files.filter(file => scheduleFile.test(file.filename))) {
    validateSchedule(client.content(filename, base), client.content(filename, head), filename);
  }

  if (client.aheadOfHead(head, base)) {
    client.update(number, head);
    return 'updating';
  }
  const current = client.mergeInfo(number);
  if (current.headRefOid !== head) throw new Error(`PR #${number} changed during validation`);
  if (!current.autoMergeRequest) client.enableAutoMerge(number, head);
  return 'auto-merge enabled';
}

function createClient() {
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });
  const api = (...args) => JSON.parse(gh('api', ...args));
  const paginated = path => api(path, '--paginate', '--slurp').flat();
  const root = `repos/${repository}`;
  return {
    actorId: () => api('user').id,
    openPulls: () => paginated(`${root}/pulls?state=open&base=main&per_page=100`),
    pull: number => api(`${root}/pulls/${number}`),
    files: number => paginated(`${root}/pulls/${number}/files?per_page=100`),
    content: (path, sha) => {
      const file = api(`${root}/contents/${path}?ref=${sha}`);
      if (file.encoding !== 'base64' || typeof file.content !== 'string') {
        throw new Error(`Cannot read ${path} at ${sha}`);
      }
      return JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    },
    aheadOfHead: (head, base) => api(`${root}/compare/${head}...${base}`).ahead_by > 0,
    update: (number, head) => api('--method', 'PUT', `${root}/pulls/${number}/update-branch`, '-f', `expected_head_sha=${head}`),
    mergeInfo: number => JSON.parse(gh('pr', 'view', String(number), '--repo', repository, '--json', 'headRefOid,autoMergeRequest')),
    enableAutoMerge: (number, head) => gh('pr', 'merge', String(number), '--repo', repository, '--auto', '--squash', '--match-head-commit', head),
  };
}

function main() {
  if (!process.env.GH_TOKEN) throw new Error('Set the NPC_REFRESH_PR_TOKEN repository secret');
  if (process.env.GITHUB_REPOSITORY !== repository) throw new Error('Unexpected repository');
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const client = createClient();
  const actorId = client.actorId();
  const pulls = event.pull_request ? [event.pull_request] : client.openPulls();
  let failed = false;
  for (const pr of pulls.filter(isCandidate)) {
    try {
      console.log(`PR #${pr.number}: ${processPullRequest(client, pr.number, actorId)}`);
    } catch (error) {
      console.error(`PR #${pr.number}: ${error.message}`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
