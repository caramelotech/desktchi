// Reads a Desktchi meeting note (Markdown) into the parts the notes window shows, with no DOM.
// The note is untrusted text (the person and the model wrote it): nothing here is turned into
// HTML; notes.js shows every piece with textContent.

const TRANSCRIPT = 'Transcrição';
const MARK = /^<!-- \/?desktchi:resumo -->$/;
const TIME = /^(\d{2}):(\d{2}):(\d{2})$/;

const seconds = (t) => {
  const m = TIME.exec(t);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};
const unquote = (v) => v.trim().replace(/^"|"$/g, '').replace(/\\"/g, '"');
// Obsidian marks shown as plain text: [[Ana]] → Ana, [[a|b]] → b, **x** → x.
export const plain = (s) => s
  .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
  .replace(/\*\*(.+?)\*\*/g, '$1')
  .trim();

function properties(lines) {
  const props = {};
  if (lines[0] !== '---') return [props, 0];
  let i = 1;
  for (; i < lines.length && lines[i] !== '---'; i++) {
    const at = lines[i].indexOf(':');
    if (at > 0) props[lines[i].slice(0, at).trim()] = lines[i].slice(at + 1).trim();
  }
  const people = (props.participantes ?? '').replace(/^\[|\]$/g, '');
  props.participantes = people ? people.split('", "').map((p) => plain(unquote(p).replace(/^"|"$/g, ''))).filter(Boolean) : [];
  for (const k of ['data', 'inicio', 'resumo_por', 'resumo_formato']) if (props[k]) props[k] = unquote(props[k]);
  return [props, i + 1];
}

function item(text) {
  const task = /^\[( |x|X)\] (.*)$/.exec(text);
  const out = { text, done: null, owner: '', at: null };
  if (task) {
    out.done = task[1] !== ' ';
    out.text = task[2];
    const owner = /^(.*) \(\[\[([^\]]+)\]\]\)$/.exec(out.text);
    if (owner) [out.text, out.owner] = [owner[1], owner[2]];
  }
  const at = /^(.*) \((\d{2}:\d{2}:\d{2})\)$/.exec(out.text);
  if (at && seconds(at[2]) !== null) [out.text, out.at] = [at[1], seconds(at[2])];
  out.text = plain(out.text);
  return out;
}

// Our own Mermaid (see summary.rs): n1["label"] and n1 -->|"label"| n2.
export function diagram(code) {
  const label = (s) => s.replace(/#quot;/g, '"').replace(/#lt;/g, '<').replace(/#gt;/g, '>');
  const nodes = new Map();
  const edges = [];
  for (const line of code.split('\n').map((l) => l.trim())) {
    let m = /^(n\d+)\["(.*)"\]$/.exec(line);
    if (m) { nodes.set(m[1], label(m[2])); continue; }
    m = /^(n\d+) -->(?:\|"(.*)"\|)? (n\d+)$/.exec(line);
    if (m) edges.push({ from: m[1], to: m[3], label: label(m[2] ?? '') });
  }
  return {
    edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)).map((e) => ({ from: nodes.get(e.from), to: nodes.get(e.to), label: e.label })),
    loose: [...nodes].filter(([id]) => !edges.some((e) => e.from === id || e.to === id)).map(([, l]) => l),
  };
}

export function parseNote(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const [props, start] = properties(lines);
  const note = { props, title: '', sections: [], transcript: [] };
  let section = { title: '', blocks: [] };
  let code = null;
  const block = (b) => {
    const last = section.blocks.at(-1);
    if (b.type === 'list' && last?.type === 'list') last.items.push(...b.items);
    else section.blocks.push(b);
  };
  for (const line of lines.slice(start)) {
    if (code) {
      if (line.startsWith('```')) { block(code); code = null; } else code.text += `${line}\n`;
      continue;
    }
    if (!note.title && line.startsWith('# ')) { note.title = plain(line.slice(2)); continue; }
    if (line.startsWith('## ')) {
      if (section.title || section.blocks.length) note.sections.push(section);
      section = { title: plain(line.slice(3)), blocks: [] };
      continue;
    }
    if (section.title === TRANSCRIPT) {
      const m = /^- \*\*(\d{2}:\d{2}:\d{2})\*\* (.*)$/.exec(line);
      if (m) note.transcript.push({ at: seconds(m[1]), time: m[1], text: m[2] });
      continue;
    }
    const t = line.trim();
    // Lines that are for Obsidian, not for reading here.
    if (!t || MARK.test(t) || /^Dia: \[\[[\d-]+\]\]$/.test(t) || t.startsWith('> Resumo feito por modelo') || t.includes('![[')) continue;
    if (t.startsWith('```')) { code = { type: 'code', lang: t.slice(3).trim(), text: '' }; continue; }
    if (t.startsWith('- ') || t.startsWith('* ')) block({ type: 'list', items: [item(t.slice(2))] });
    else if (/^_.*_$/.test(t)) block({ type: 'empty', text: t.slice(1, -1) });
    else block({ type: 'p', text: plain(t.replace(/^> ?/, '')) });
  }
  if (section.title || section.blocks.length) note.sections.push(section);
  note.sections = note.sections.filter((s) => s.title !== TRANSCRIPT);
  return note;
}

// The summary as plain Markdown, to paste in a chat or an e-mail: sections only, no transcript.
export function summaryText(note) {
  const out = [`# ${note.title}`];
  for (const s of note.sections) {
    if (s.title) out.push('', `## ${s.title}`);
    for (const b of s.blocks) {
      if (b.type === 'p') out.push('', b.text);
      if (b.type === 'list') {
        out.push('');
        for (const i of b.items) out.push(`- ${i.done === null ? '' : i.done ? '[x] ' : '[ ] '}${i.text}${i.owner ? ` (${i.owner})` : ''}`);
      }
    }
  }
  return `${out.join('\n')}\n`;
}

// "2027-01-15" → today, yesterday, this week or earlier, for the list.
export function dayGroup(ymd, now = new Date()) {
  const [y, m, d] = ymd.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((today - day) / 86_400_000);
  if (diff <= 0) return 'today';
  if (diff === 1) return 'yesterday';
  if (diff < 7) return 'week';
  return 'older';
}

// Meetings to suggest as context for Improve: the same title first, then the most people in
// common, newest first. `me` (the person's own name) does not count as someone in common.
export function relatedNotes(current, notes, me = '', max = 6) {
  const norm = (s) => s.trim().toLowerCase();
  const people = new Set(current.attendees.map(norm).filter((p) => p && p !== norm(me)));
  return notes
    .filter((n) => n.file !== current.file)
    .map((n) => ({ n, same: norm(n.title) === norm(current.title), shared: n.attendees.filter((p) => people.has(norm(p))).length }))
    .filter((x) => x.same || x.shared > 0)
    .sort((a, b) => b.same - a.same || b.shared - a.shared || b.n.date.localeCompare(a.n.date))
    .slice(0, max)
    .map((x) => x.n);
}
