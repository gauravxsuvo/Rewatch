import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addSection,
  compareVersions,
  nextVersion,
  parseCommit,
  renderSection,
  sectionOf,
  setLink,
} from './release.mjs';

describe('nextVersion', () => {
  it('bumps by kind and accepts an exact version', () => {
    assert.equal(nextVersion('1.4.7', 'patch'), '1.4.8');
    assert.equal(nextVersion('1.4.7', 'minor'), '1.5.0');
    assert.equal(nextVersion('1.4.7', 'major'), '2.0.0');
    assert.equal(nextVersion('0.1.0', '1.0.0'), '1.0.0');
  });
  it('refuses anything else', () => {
    assert.throws(() => nextVersion('1.0.0', 'bigger'), /patch, minor, major/);
    assert.throws(() => nextVersion('1.0', 'patch'), /not x\.y\.z/);
    assert.throws(() => nextVersion('1.0.0', '1.0'), /patch, minor, major/);
  });
});

describe('compareVersions', () => {
  it('orders numerically, not as text', () => {
    assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
    assert.ok(compareVersions('1.0.0', '2.0.0') < 0);
    assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  });
});

describe('parseCommit', () => {
  it('reads Conventional Commits', () => {
    assert.deepEqual(parseCommit('feat(taste): add Taste DNA'), {
      type: 'feat',
      scope: 'taste',
      breaking: false,
      subject: 'add Taste DNA',
    });
    assert.equal(parseCommit('fix!: drop the old route').breaking, true);
    assert.equal(parseCommit('fix: x', 'BREAKING CHANGE: the field is gone').breaking, true);
    assert.equal(parseCommit('Merge pull request #4 from a/b'), null);
    assert.equal(parseCommit('just words'), null);
  });
});

describe('renderSection', () => {
  const commits = [
    { hash: 'a'.repeat(40), subject: 'feat(web): a new page', body: '' },
    { hash: 'b'.repeat(40), subject: 'fix(api): stop a crash', body: '' },
    { hash: 'c'.repeat(40), subject: 'chore: tidy', body: '' },
    { hash: 'd'.repeat(40), subject: 'feat!: new session format', body: '' },
  ];
  it('groups what matters to people, leaves the housekeeping out', () => {
    const text = renderSection('1.1.0', '2026-11-01', commits);
    assert.match(text, /^## \[1\.1\.0\] - 2026-11-01/);
    assert.match(text, /### Breaking changes\n\n- new session format/);
    assert.match(text, /### Added\n\n- \*\*web:\*\* a new page \(\[aaaaaaa\]/);
    assert.match(text, /### Fixed\n\n- \*\*api:\*\* stop a crash/);
    assert.doesNotMatch(text, /tidy/);
  });
  it('says so when there is nothing user-facing', () => {
    const text = renderSection('1.0.1', '2026-11-01', [
      { hash: 'e'.repeat(40), subject: 'chore: deps', body: '' },
    ]);
    assert.match(text, /Maintenance and internal changes only/);
  });
});

describe('CHANGELOG.md editing', () => {
  const base = `# Changelog\n\nIntro.\n\n## [1.0.0] - 2026-10-04\n\n### Added\n\n- The first release.\n\n[1.0.0]: https://example.test/releases/tag/v1.0.0\n`;

  it('finds one version’s notes', () => {
    assert.equal(sectionOf(base, '1.0.0'), '### Added\n\n- The first release.');
    assert.equal(sectionOf(base, '2.0.0'), null);
  });

  it('adds a new section above the old one and links it', () => {
    const section = '## [1.1.0] - 2026-11-01\n\n### Added\n\n- More.\n';
    const next = setLink(addSection(base, section), '1.1.0', 'v1.0.0');
    assert.ok(next.indexOf('## [1.1.0]') < next.indexOf('## [1.0.0]'));
    assert.match(next, /\[1\.1\.0\]: .*\/compare\/v1\.0\.0\.\.\.v1\.1\.0\n\[1\.0\.0\]: /);
    assert.equal(sectionOf(next, '1.0.0'), '### Added\n\n- The first release.');
    assert.equal(sectionOf(next, '1.1.0'), '### Added\n\n- More.');
  });

  it('does not duplicate the link when run again', () => {
    const once = setLink(base, '1.0.0', null);
    assert.equal((once.match(/^\[1\.0\.0\]: /gm) ?? []).length, 1);
    assert.equal(setLink(once, '1.0.0', null), once);
  });

  it('works on a changelog that has no releases yet', () => {
    const empty = '# Changelog\n\nIntro.\n';
    const next = setLink(addSection(empty, '## [1.0.0] - 2026-10-04\n\n- First.\n'), '1.0.0', null);
    assert.equal(sectionOf(next, '1.0.0'), '- First.');
  });
});
