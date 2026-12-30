# 002 - Resumo, decisões, tarefas e esboço

- **Status:** Em andamento (falta o áudio do sistema e os prints da fase 2)
- **Autor:** AndreLucasrs
- **Data:** 2026-12-30
- **RFC relacionada:** [RFC 001](../rfc/001-notas-e-memoria-de-reunioes.md) ([PR #5](https://github.com/caramelotech/desktchi/pull/5)), fase 2
- **Specs relacionadas:** [001](001-notas-do-microfone.md)
- **BDD:** [002-resumo-e-esboco.feature](002-resumo-e-esboco.feature)

## 1. Contexto e problema

A spec 001 entrega a transcrição. A fase 2 da RFC pede que a nota também traga resumo, decisões, tarefas e um esboço, em formato que o Obsidian aproveita, com uma cópia `.excalidraw` editável. Esta spec cobre essa parte. Áudio do sistema e prints ficam para uma próxima.

## 2. Objetivos e não-objetivos

### Objetivos

- A pessoa escolhe quem resume: ninguém (padrão), Ollama no computador ou a API do Claude.
- Resumo, decisões, tarefas com dono e diagrama entram na nota antes da transcrição.
- O diagrama sai em mermaid, na nota, e em `.excalidraw`, ao lado dela.
- Nada que o modelo escreva muda a estrutura da nota ou do desenho.
- A chave da API do Claude fica só no keyring.

### Não-objetivos

- Áudio do sistema e prints.
- Memória (fase 3).
- Resumo enquanto a reunião acontece.

## 3. Solução

```mermaid
sequenceDiagram
    participant P as Pet
    participant R as recording.rs
    participant S as summary.rs
    participant M as Ollama ou Claude
    P->>R: stop_recording
    R-->>P: nota salva (só transcrição)
    P->>R: summarize_last_note(provedor, modelo do Ollama)
    R->>S: prompt com reunião e transcrição
    S->>M: pede JSON no formato fixo
    M-->>S: resumo, decisões, tarefas, nós e ligações
    S->>S: corta, limita, confere ligações
    S-->>R: Summary
    R->>R: .excalidraw + nota reescrita
    R-->>P: pronto
    P->>P: "Note saved. Open it?"
```

- **O modelo só devolve JSON**, num esquema fixo (`output_config.format` no Claude, `format` no Ollama). Markdown, mermaid e Excalidraw são montados pelo `summary.rs` e pelo `notes.rs`.
- **Limites:** até 20 decisões, 30 tarefas, 15 nós e 30 ligações; textos numa linha só e cortados. Ligação para nó que não existe é descartada; modelos pequenos que ligam pelo rótulo em vez do id são aceitos.
- **Mermaid:** ids nossos (`n1`, `n2`…), rótulos com `"`, `<`, `>` trocados por entidades e crase trocada, para não fechar o bloco.
- **Excalidraw:** caixas com texto preso e setas presas às caixas (arrastar uma caixa leva as setas). Colunas pela maior distância a partir de quem não recebe seta; nós soltos numa linha embaixo.
- **Nota editada:** se a pessoa mexeu no arquivo antes do resumo chegar, o resumo vai para `<nota>-resumo.md` e nada é sobrescrito.
- **Claude:** `claude-opus-5-5`, esforço `medium`, `fallbacks: "default"` para o caso de recusa. Erros nunca levam a chave.
- **Ollama:** `http://127.0.0.1:11434`, padrão `llama3.1:8b`. Nome do modelo só com letras, números e `._:-/`.

## 4. Formato

Entre o link do dia e a transcrição:

```markdown
> Resumo feito por modelo (ollama/llama3.1:8b). Confira com a transcrição.

## Resumo
## Decisões
## Tarefas
- [ ] preparar o roteiro de migração ([[Carlos]])
## Diagrama
(bloco mermaid)
Para editar à mão: ![[2026-12-29-planejamento.excalidraw]]
```

E a propriedade `resumo_por: "ollama/llama3.1:8b"`.

## 5. Medido

Com a reunião fictícia do spike (`docs/spikes/001-transcricao-local.md`), neste Mac (M4 Max):

| Modelo (Ollama) | Tempo | Resultado |
| --- | --- | --- |
| `llama3.1:8b` | 14 a 30 s | 3 decisões e 3 tarefas com o dono certo; ligou nós pelo rótulo |
| `gemma4:12b` | 337 s | Mesmo conteúdo, rótulos melhores; lento demais como padrão |

O `.excalidraw` gerado abre com `loadFromBlob` do `@excalidraw/excalidraw` 0.17.6 (o mesmo caminho do app), com as setas presas. O Claude não foi chamado nos testes: as respostas são lidas a partir de exemplos.

## 6. Testes

- `src-tauri/src/summary.rs`: limites, formato errado, ligação por rótulo, mermaid com texto hostil, estrutura do `.excalidraw`, ciclo no diagrama, nós soltos, leitura das respostas do Claude e do Ollama, nome de modelo, prompt.
- `src-tauri/src/notes.rs`: ordem das seções e propriedade `resumo_por`.
- `tests/pet.test.js`: resume quando há provedor; não manda nada quando não há.
- Ignorado por padrão: `summary::tests::summarizes_with_ollama`, com um Ollama de verdade.

## 7. Débitos

- O resumo só roda depois da reunião, e o pet espera; uma reunião longa num modelo local lento demora minutos.
- Sem identificação de quem falou: o dono da tarefa só aparece quando o nome foi dito.
- O layout do `.excalidraw` é simples: setas que pulam colunas podem cruzar caixas.
