import test from 'node:test';
import assert from 'node:assert/strict';
import { nextVersion, parseCommit, releaseNotes } from '../scripts/release.js';

const commits = (...messages) => messages.map((message, i) => parseCommit({ hash: `abc${i}`, message }));

test('the version follows the commit types', () => {
  assert.equal(nextVersion('0.1.0', commits('fix(pet): a', 'docs: b')), '0.1.1');
  assert.equal(nextVersion('0.1.4', commits('fix: a', 'feat(site): b')), '0.2.0');
  assert.equal(nextVersion('0.1.4', commits('feat!: a')), '0.2.0');
  assert.equal(nextVersion('1.2.3', commits('refactor(ics)!: a')), '2.0.0');
  assert.equal(nextVersion('1.2.3', commits('fix: a\n\nBREAKING CHANGE: b')), '2.0.0');
  assert.equal(nextVersion('1.9.9', commits('Merge something odd')), '1.9.10');
});

test('the notes group changes and link the files', () => {
  const notes = releaseNotes('0.2.0', '0.1.0', commits('feat(pet): dance', 'fix: stop dancing', 'chore: tidy'));
  assert.match(notes, /## New\n\n- dance \(abc0\)/);
  assert.match(notes, /## Fixed\n\n- stop dancing \(abc1\)/);
  assert.doesNotMatch(notes, /tidy/);
  assert.match(notes, /releases\/download\/v0\.2\.0\/Desktchi-macos-universal\.dmg/);
  assert.match(notes, /compare\/v0\.1\.0\.\.\.v0\.2\.0/);
});

test('notes without visible changes still say something', () => {
  assert.match(releaseNotes('0.1.1', '0.1.0', commits('chore: tidy')), /Internal changes only/);
});
