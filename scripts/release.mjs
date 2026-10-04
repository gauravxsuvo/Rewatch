#!/usr/bin/env node
/**
 * Cuts a release: bumps every package to one version, writes CHANGELOG.md, commits and
 * tags. Used by the "Release" workflow on GitHub, and runnable by hand.
 *
 *   node scripts/release.mjs <patch|minor|major|x.y.z> [--dry-run] [--no-git]
 *   node scripts/release.mjs notes <x.y.z>        # print one version's notes (for the release page)
 *
 * The notes come from the commit messages since the previous tag (Conventional Commits:
 * feat, fix, perf, revert, and anything marked "!" or BREAKING CHANGE), unless CHANGELOG.md
 * already has a hand-written section for that version, which is then used as it is.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const changelogPath = join(root, 'CHANGELOG.md');
export const REPO_URL = 'https://github.com/gauravxsuvo/Rewatch';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function nextVersion(current, bump) {
  if (SEMVER.test(bump)) return bump;
  const match = SEMVER.exec(current);
  if (!match) throw new Error(`The current version "${current}" is not x.y.z`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Say patch, minor, major or an exact version like 1.2.0 (got "${bump}")`);
}

/** Negative when a < b, so a release can be refused if it would go backwards. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => SEMVER.exec(v).slice(1).map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

const SECTIONS = [
  ['feat', 'Added'],
  ['fix', 'Fixed'],
  ['perf', 'Faster'],
  ['revert', 'Reverted'],
];

/** `feat(scope)!: subject` → { type, scope, breaking, subject }, or null when it is not one. */
export function parseCommit(subject, body = '') {
  const match = /^(\w+)(?:\(([^)]+)\))?(!)?: (.+)$/.exec(subject);
  if (!match) return null;
  const [, type, scope, bang, text] = match;
  return {
    type,
    scope: scope ?? null,
    breaking: Boolean(bang) || /^BREAKING[ -]CHANGE:/m.test(body),
    subject: text,
  };
}

/** The Markdown for one version, from its commits `{ hash, subject, body }`. */
export function renderSection(version, date, commits) {
  const lines = [`## [${version}] - ${date}`, ''];
  const parsed = commits
    .map((commit) => ({ ...commit, parsed: parseCommit(commit.subject, commit.body) }))
    .filter((commit) => commit.parsed);
  const entry = ({ parsed: p, hash }) =>
    `- ${p.scope ? `**${p.scope}:** ` : ''}${p.subject} ([${hash.slice(0, 7)}](${REPO_URL}/commit/${hash}))`;

  const breaking = parsed.filter((commit) => commit.parsed.breaking);
  if (breaking.length > 0) lines.push('### Breaking changes', '', ...breaking.map(entry), '');
  let any = breaking.length > 0;
  for (const [type, title] of SECTIONS) {
    const group = parsed.filter((commit) => commit.parsed.type === type && !commit.parsed.breaking);
    if (group.length === 0) continue;
    any = true;
    lines.push(`### ${title}`, '', ...group.map(entry), '');
  }
  if (!any) lines.push('Maintenance and internal changes only.', '');
  return lines.join('\n');
}

/** The body of `## [version]` in CHANGELOG.md, without its heading; null when there is none. */
export function sectionOf(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) return null;
  let end = lines.findIndex((line, i) => i > start && /^(## \[|\[[^\]]+\]: )/.test(line));
  if (end === -1) end = lines.length;
  return lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
}

/** Puts a new section above the newest one. */
export function addSection(changelog, section) {
  const at = changelog.search(/^## \[/m);
  if (at === -1) {
    const links = changelog.search(/^\[[^\]]+\]: /m);
    const cut = links === -1 ? changelog.length : links;
    return (
      `${changelog.slice(0, cut).trimEnd()}\n\n${section.trimEnd()}\n\n${changelog.slice(cut)}`.trimEnd() +
      '\n'
    );
  }
  return `${changelog.slice(0, at)}${section.trimEnd()}\n\n${changelog.slice(at)}`;
}

/** Sets the link at the foot of the file that the `## [version]` heading points to. */
export function setLink(changelog, version, previousTag) {
  const link = `[${version}]: ${
    previousTag
      ? `${REPO_URL}/compare/${previousTag}...v${version}`
      : `${REPO_URL}/releases/tag/v${version}`
  }`;
  const others = (changelog.match(/^\[[^\]]+\]: .*$/gm) ?? []).filter(
    (line) => !line.startsWith(`[${version}]: `),
  );
  const body = changelog.replace(/^\[[^\]]+\]: .*\n?/gm, '').trimEnd();
  return `${body}\n\n${[link, ...others].join('\n')}\n`;
}

// ── Doing it ─────────────────────────────────────────────────────────────────

// With stdio 'inherit' nothing is captured and execFileSync returns null.
const run = (command, args, options = {}) =>
  (execFileSync(command, args, { cwd: root, encoding: 'utf8', ...options }) ?? '').trim();
const git = (...args) => run('git', args);

function previousTag() {
  try {
    return run('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function commitsSince(tag) {
  const raw = git(
    'log',
    tag ? `${tag}..HEAD` : 'HEAD',
    '--no-merges',
    '--pretty=format:%H%x1f%s%x1f%b%x1e',
  );
  return raw
    .split('\x1e')
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash, subject, body = ''] = record.split('\x1f');
      return { hash, subject, body };
    });
}

function main(argv) {
  const [first, second] = argv.filter((arg) => !arg.startsWith('--'));
  const dryRun = argv.includes('--dry-run');
  const noGit = argv.includes('--no-git');

  if (first === 'notes') {
    const notes = sectionOf(readFileSync(changelogPath, 'utf8'), second);
    if (!notes) throw new Error(`CHANGELOG.md has no section for ${second}`);
    console.log(notes);
    return;
  }
  if (!first) {
    throw new Error(
      'Usage: node scripts/release.mjs <patch|minor|major|x.y.z> [--dry-run] [--no-git]',
    );
  }

  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const version = nextVersion(pkg.version, first);
  if (compareVersions(version, pkg.version) < 0) {
    throw new Error(`${version} is older than the current version ${pkg.version}`);
  }
  if (!noGit && !dryRun) {
    if (git('status', '--porcelain')) throw new Error('The working tree has uncommitted changes');
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    if (branch !== 'main') throw new Error(`Releases are cut from main (you are on ${branch})`);
  }
  if (git('tag', '--list', `v${version}`)) throw new Error(`Tag v${version} already exists`);

  const previous = previousTag();
  let changelog = readFileSync(changelogPath, 'utf8');
  const written = sectionOf(changelog, version);
  const generated = written
    ? null
    : renderSection(version, new Date().toISOString().slice(0, 10), commitsSince(previous));
  const notes = written ?? generated.split('\n').slice(2).join('\n').trim();

  console.log(
    `${pkg.version} → ${version}${previous ? ` (since ${previous})` : ' (the first release)'}`,
  );
  console.log(written ? 'From the hand-written section of CHANGELOG.md:' : 'Release notes:');
  console.log(`\n${notes}\n`);
  if (dryRun) {
    console.log('Dry run: nothing was changed.');
    return;
  }

  run(
    'npm',
    [
      'version',
      version,
      '--workspaces',
      '--include-workspace-root',
      '--no-git-tag-version',
      '--allow-same-version',
    ],
    { stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (generated) changelog = addSection(changelog, generated);
  writeFileSync(changelogPath, setLink(changelog, version, previous));

  if (noGit) {
    console.log(`Versions and CHANGELOG.md are now ${version} (no commit, no tag).`);
    return;
  }
  git('add', '-A');
  git('commit', '-m', `chore(release): v${version}`);
  git('tag', '-a', `v${version}`, '-m', `Rewatch ${version}\n\n${notes}`);
  console.log(`Committed and tagged v${version}. Publish with: git push origin main --follow-tags`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
