// Picks the next version and writes the release notes from the Conventional Commits since the last tag.
// Used by .github/workflows/release.yml. Try it locally with: node scripts/release.js
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REPO = 'https://github.com/caramelotech/desktchi';
const SECTIONS = { feat: 'New', fix: 'Fixed', perf: 'Faster' };

export function parseCommit({ hash, message }) {
  const [subject] = message.split('\n');
  const m = /^(\w+)(?:\([^)]*\))?(!)?: (.+)$/.exec(subject);
  return {
    hash,
    type: m?.[1] ?? 'other',
    text: m?.[3] ?? subject,
    breaking: !!m?.[2] || /^BREAKING[ -]CHANGE: /m.test(message),
  };
}

// Before 1.0, a breaking change raises the middle number, as semver allows.
export function nextVersion(last, commits) {
  const [major, minor, patch] = last.split('.').map(Number);
  if (commits.some((c) => c.breaking) && major > 0) return `${major + 1}.0.0`;
  if (commits.some((c) => c.breaking || c.type === 'feat')) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function releaseNotes(version, last, commits) {
  const line = (c) => `- ${c.text} (${c.hash})`;
  const section = (title, list) => (list.length ? `## ${title}\n\n${list.map(line).join('\n')}\n` : '');
  const file = (name) => `[${name}](${REPO}/releases/download/v${version}/${name})`;
  const listed = [
    section('Breaking changes', commits.filter((c) => c.breaking)),
    ...Object.entries(SECTIONS).map(([type, title]) => section(title, commits.filter((c) => c.type === type && !c.breaking))),
  ].filter(Boolean);
  return [
    `## Download

| System | File |
| --- | --- |
| Windows (recommended) | ${file('Desktchi-windows-x64-setup.exe')} |
| Windows (MSI) | ${file('Desktchi-windows-x64.msi')} |
| macOS (Apple Silicon and Intel) | ${file('Desktchi-macos-universal.dmg')} |

The installers are not signed yet, so the system shows a warning the first time. On Windows, choose **More info → Run anyway**. On macOS, choose **Open Anyway** in System Settings → Privacy & Security.
`,
    ...(listed.length ? listed : ['Internal changes only.\n']),
    `**Full changelog**: ${last ? `${REPO}/compare/v${last}...v${version}` : `${REPO}/commits/v${version}`}\n`,
  ].join('\n');
}

function main() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const last = git('tag', '--list', 'v*.*.*', '--merged', 'HEAD', '--sort=-v:refname').split('\n')[0].slice(1);
  const log = git('log', '--no-merges', '--format=%h%x00%B%x01', last ? `v${last}..HEAD` : 'HEAD');
  const commits = log.split('\x01').map((c) => c.trim()).filter(Boolean).map((c) => {
    const [hash, message] = c.split('\0');
    return parseCommit({ hash, message });
  });
  if (!commits.length) throw new Error(`Nothing new since v${last}`);
  // The first release uses the version written in the app's config.
  const version = last ? nextVersion(last, commits) : JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).version;
  const notes = releaseNotes(version, last, commits);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
    writeFileSync('release-notes.md', notes);
  } else console.log(`v${version}\n\n${notes}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
