# 001 - Notas do microfone

- **Status:** Em andamento (falta testar a gravação no Windows)
- **Autor:** AndreLucasrs
- **Data:** 2026-12-30
- **RFC relacionada:** [RFC 001](../rfc/001-notas-e-memoria-de-reunioes.md) ([PR #5](https://github.com/caramelotech/desktchi/pull/5)), fase 1
- **BDD:** [001-notas-do-microfone.feature](001-notas-do-microfone.feature)

## 1. Contexto e problema

O Desktchi já avisa antes da reunião. A fase 1 da RFC 001 usa esse aviso para perguntar "tomo notas?", gravar o microfone, transcrever no computador e salvar uma nota em Markdown.

A RFC ainda está em revisão. Esta spec separa o que não depende das perguntas em aberto e pode andar em paralelo:

| Parte | Depende de pergunta em aberto? | Nesta entrega |
| --- | --- | --- |
| Quando perguntar e o que lembrar da resposta (`reminders.js`) | Não | Sim |
| Nomes dos convidados no `.ics` | Não | Sim |
| Nome e texto da nota (`notes.rs`) | Não | Sim |
| Medir o Whisper em português | É a pergunta 2 | Spike à parte, `docs/spikes/001-transcricao-local.md` |
| Gravar, transcrever, indicador, configuração, demo | Pergunta 1 (Desktchi ou app irmão) e 2 (modelo) | Sim, dentro do Desktchi, com o `small` como padrão; o código fica em `recording.rs` para virar app irmão sem reescrita |

## 2. Objetivos e não-objetivos

### Objetivos

- Perguntar uma vez por reunião, só com as notas ligadas.
- Oferecer "sempre" só para reunião recorrente, e nunca assumir.
- Ler os nomes dos convidados do `.ics`, sem os e-mails.
- Montar a nota com propriedades, título e transcrição com horário.
- Não sobrescrever nota de reunião com o mesmo título no mesmo dia.
- Impedir que título, nome ou fala quebrem a estrutura da nota.
- Gravar o microfone e transcrever no computador, com o modelo baixado só quando a pessoa liga as notas.
- Mostrar que está gravando, parar com um clique e apagar o áudio por padrão.

### Não-objetivos

- Formato do vault do Obsidian (fase 2). A pasta já pode ser apontada para dentro do vault.
- Áudio do sistema, prints, resumo (fase 2).
- Memória (fase 3).

## 3. Solução

```mermaid
flowchart LR
    ICS[ics.js<br/>+ convidados] --> AL[meetingAlerts<br/>+ uid, título, recorrente]
    AL --> OF{notesOffer}
    OF -- ask --> P[Pet pergunta]
    OF -- record --> R[Grava sozinho<br/>'sempre' escolhido antes]
    OF -- null --> X[Nada]
    P --> AN[answerNotes<br/>yes / no / always]
    R --> REC[start_recording<br/>próxima entrega]
    AN --> REC
    REC --> N[notes.rs<br/>note_path + render]
```

- **`ics.js`:** lê `ATTENDEE;CN=...` e guarda só o nome. Convidado sem `CN` fica de fora.
- **`reminders.js`:**
  - `meetingAlerts` passa a devolver `uid`, `title`, `start`, `recurring` e `attendees` em cada aviso;
  - `notesOffer` devolve `null`, `'ask'` ou `'record'`;
  - `notesAnswers` lista as respostas possíveis;
  - `answerNotes` guarda "sempre";
  - `stopAlwaysNotes` desfaz o "sempre".
- **`notes.rs`:** `slug`, `note_path` e `render`, sem microfone nem rede. Chamado pelo `stop_recording`.

## 4. Regras

| Situação | Resultado |
| --- | --- |
| Notas desligadas (`settings.notes` falso) | Não pergunta |
| Já gravando | Não pergunta |
| Aviso antes e aviso no início da mesma reunião | Pergunta só no primeiro |
| App aberto depois do aviso de antes | Pergunta no aviso do início |
| Reunião recorrente marcada como "sempre" | Grava sem perguntar |
| "Sempre" para reunião avulsa | Recusado |
| "Sim" ou "não" | Vale só para esta reunião |

A escolha "sempre" fica no `state` do pet (`state.notesAlways`, lista de `uid`), no `localStorage`, como o resto do estado.

## 5. Formato da nota

Caminho: `<pasta>/<AAAA-MM-DD>-<slug>.md`. Na colisão: `-2`, `-3`.

```markdown
---
data: 2026-12-29
inicio: "10:00"
participantes: ["[[Ana]]", "[[Silva, Bruno]]"]
avisei_participantes: true
tags: [reuniao]
origem: desktchi
---

# Planejamento

Dia: [[2026-12-29]]

## Transcrição

- **00:00:05** Bom dia.
- **01:02:10** Fechado.
```

- O slug tira acento e símbolo e corta em 60 caracteres numa palavra. Título vazio vira `reuniao`.
- Título, nomes e falas viram uma linha só. Nomes vão entre aspas, com `"` e `\` escapados.
- Trecho vazio é ignorado. Sem nenhum trecho, a nota diz "_Nada foi transcrito._".
- As chaves seguem a seção 6.3 da RFC, que o Obsidian mostra como propriedades.
- Participantes saem como `[[wikilinks]]` e a nota liga para a nota do dia (`[[AAAA-MM-DD]]`), então no Obsidian a reunião aparece no grafo junto das pessoas e do dia. Os caracteres que quebram um link (`[ ] | # ^ \`) são removidos do nome.

## 6. Testes

- `tests/reminders.test.js`: regras da seção 4.
- `tests/ics.test.js`: convidados com e sem `CN`, sem e-mail no resultado.
- `src-tauri/src/notes.rs`: slug, colisão, texto da nota, texto não confiável, transcrição vazia.

## 7. Gravação e transcrição

```mermaid
sequenceDiagram
    participant P as Pet (webview)
    participant R as recording.rs
    participant C as Thread de captura (cpal)
    participant T as Thread de transcrição (whisper-rs)
    P->>R: start_recording(reunião, modelo, guardar áudio)
    R->>C: abre o microfone padrão
    C-->>R: pronto (ou erro, mostrado na hora)
    loop enquanto grava
        C->>T: amostras pelo canal
        T->>T: 16 kHz mono, corta ~30 s no trecho mais quieto, transcreve
    end
    P->>R: stop_recording
    R->>C: para
    T-->>R: trechos com horário
    R->>R: notes.rs grava a nota
    R-->>P: nome da nota
```

- **Modelos oferecidos:** `base`, `small` (padrão) e `medium`, pelo [spike de transcrição](../spikes/001-transcricao-local.md). Baixados do Hugging Face só quando a pessoa liga as notas e salva, para `<app data>/models/`. O arquivo só ganha o nome final quando chega inteiro.
- **Transcrição:** 2 threads, português, sem contexto entre pedaços, `suppress_nst` contra "[MÚSICA DE FUNDO]". Pedaço quase em silêncio é pulado, porque o Whisper inventa texto no silêncio.
- **Áudio:** não vai para o disco. Só vira `.wav` ao lado da nota se a pessoa marcou "guardar o áudio".
- **Indicador:** bolinha vermelha no pet; na bandeja, a dica muda e, no macOS, aparece "● REC". Clicar no pet para e oferece abrir a nota.
- **macOS:** `src-tauri/Info.plist` explica o uso do microfone; o sistema pergunta na primeira gravação.
- **Demo:** `site/demo.js` responde que a demo não grava.
- **Teste com modelo de verdade:** `recording::tests::transcribes_a_wav_with_a_real_model`, ignorado por padrão (veja o comentário no teste).

## 8. Proteções

| Risco | Como fica |
| --- | --- |
| A transcrição pesar na call | 2 threads e prioridade baixa: QoS `utility` no macOS, `THREAD_PRIORITY_BELOW_NORMAL` no Windows |
| A transcrição ficar para trás e o áudio encher a memória | Fila de 40 pedaços (20 min, ~77 MB). Cheia, o pedaço novo é descartado e a nota diz "[00:12:00 a 00:14:30 não transcrito: a transcrição ficou para trás]" |
| Modelo corrompido ou trocado no caminho | Tamanho e SHA-256 conferidos com os valores do Hugging Face fixados no código; se não bater, o arquivo é apagado |
| Pasta das notas fixa | A pessoa escolhe a pasta numa janela do sistema aberta pelo Rust; o caminho fica na pasta de configuração do app, e o webview nunca manda caminho para o Rust |
| Microfone negado (o sistema entrega só zeros) | Depois de 5 s só de zeros, o pet avisa onde liberar o microfone; ao parar, a nota é salva e a mensagem repete o aviso |
| Áudio guardado ocupar memória | Com "guardar o áudio", o `.wav` é escrito aos poucos e renomeado junto da nota no fim |
