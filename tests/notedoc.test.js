import test from 'node:test';
import assert from 'node:assert/strict';
import { dayGroup, diagram, parseNote, summaryText } from '../src/notedoc.js';

const NOTE = `---
data: 2027-01-15
inicio: "14:00"
participantes: ["[[Ana]]", "[[Silva, Bruno]]"]
avisei_participantes: true
tags: [reuniao]
origem: desktchi
resumo_por: "ollama/llama3.1:8b"
resumo_formato: prd
---

# Planejamento

Dia: [[2027-01-15]]

Minhas anotações com **negrito**.

<!-- desktchi:resumo -->
> Resumo feito por modelo (ollama/llama3.1:8b). Confira com a transcrição.

## Resumo

Fechamos a data.

## Problema

- Clientes esperam demais
_Não foi discutido._

## Decisões

- Lançar dia 3 (00:04:12)
- Sem pagamentos

## Tarefas

- [ ] Enviar para revisão ([[Bruno]])
- [x] Avisar o suporte

## Diagrama

\`\`\`mermaid
flowchart LR
    n1["Revisão #quot;loja#quot;"]
    n2["Lançamento"]
    n3["Solto"]
    n1 -->|"libera"| n2
\`\`\`

Para editar à mão: ![[2027-01-15-planejamento.excalidraw]]

<!-- /desktchi:resumo -->

## Transcrição

- **00:00:05** Bom dia.
- **00:04:12** Fechado: dia 3. <b>oi</b>
`;

test('reads properties, title, sections and transcript', () => {
  const n = parseNote(NOTE);
  assert.equal(n.title, 'Planejamento');
  assert.deepEqual(n.props.participantes, ['Ana', 'Silva, Bruno']);
  assert.equal(n.props.resumo_formato, 'prd');
  assert.equal(n.props.inicio, '14:00');
  assert.deepEqual(n.sections.map((s) => s.title), ['', 'Resumo', 'Problema', 'Decisões', 'Tarefas', 'Diagrama']);
  assert.deepEqual(n.sections[0].blocks, [{ type: 'p', text: 'Minhas anotações com negrito.' }]);
  assert.deepEqual(n.transcript, [
    { at: 5, time: '00:00:05', text: 'Bom dia.' },
    { at: 252, time: '00:04:12', text: 'Fechado: dia 3. <b>oi</b>' },
  ]);
});

test('decisions keep their moment and tasks their owner', () => {
  const n = parseNote(NOTE);
  const [decisions] = n.sections.find((s) => s.title === 'Decisões').blocks;
  assert.deepEqual(decisions.items.map((i) => [i.text, i.at]), [['Lançar dia 3', 252], ['Sem pagamentos', null]]);
  const [tasks] = n.sections.find((s) => s.title === 'Tarefas').blocks;
  assert.deepEqual(tasks.items.map((i) => [i.text, i.done, i.owner]), [['Enviar para revisão', false, 'Bruno'], ['Avisar o suporte', true, '']]);
  assert.deepEqual(n.sections.find((s) => s.title === 'Problema').blocks.map((b) => b.type), ['list', 'empty']);
});

test('the diagram comes back as arrows between labels', () => {
  const { blocks } = parseNote(NOTE).sections.find((s) => s.title === 'Diagrama');
  assert.equal(blocks.length, 1, 'the Excalidraw embed line is for Obsidian only');
  assert.deepEqual(diagram(blocks[0].text), { edges: [{ from: 'Revisão "loja"', to: 'Lançamento', label: 'libera' }], loose: ['Solto'] });
});

test('copies the summary without the transcript', () => {
  const text = summaryText(parseNote(NOTE));
  assert.match(text, /^# Planejamento\n/);
  assert.match(text, /- \[ \] Enviar para revisão \(Bruno\)/);
  assert.doesNotMatch(text, /Bom dia/);
});

test('groups notes by day', () => {
  const now = new Date(2027, 0, 15, 10);
  assert.deepEqual(['2027-01-15', '2027-01-14', '2027-01-10', '2026-12-01'].map((d) => dayGroup(d, now)), ['today', 'yesterday', 'week', 'older']);
});

test('suggests meetings with the same title or the same people', async () => {
  const { relatedNotes } = await import('../src/notedoc.js');
  const cur = { file: 'c.md', title: 'Daily', attendees: ['Ana', 'André'] };
  const notes = [
    cur,
    { file: 'a.md', title: 'Daily', date: '2027-01-10', attendees: [] },
    { file: 'b.md', title: 'Revisão', date: '2027-01-12', attendees: ['ana'] },
    { file: 'd.md', title: 'Outra', date: '2027-01-13', attendees: ['André'] },
    { file: 'e.md', title: 'Daily', date: '2027-01-11', attendees: [] },
  ];
  assert.deepEqual(relatedNotes(cur, notes, 'André').map((n) => n.file), ['e.md', 'a.md', 'b.md']);
});
