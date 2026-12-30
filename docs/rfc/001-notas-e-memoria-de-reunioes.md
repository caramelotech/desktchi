# RFC 001 — Notas de reunião e memória no Desktchi

- **Status:** Em discussão
- **Autor:** AndreLucasrs
- **Data:** 2026-12-29
- **Specs relacionadas:** a escrever, uma por fase (seção 6.6)

## 1. Contexto

O Desktchi lê o calendário por um link `.ics` e avisa antes de cada reunião. Ele já sabe a hora em que uma reunião começa, o título e quem foi convidado. Hoje esse aviso termina num balão de fala.

O que se decide na reunião fica na cabeça de quem estava lá. A próxima reunião começa do zero, e os agentes de código (Claude Code, Codex, Cursor, Pi) não sabem o que foi combinado. Eles leem o repositório e o `AGENTS.md`, mas não a decisão de ontem de trocar a fila por um outbox.

As ferramentas que tomam notas de reunião, como Granola, Otter e Fireflies, processam o áudio na nuvem. O [Meetily](https://github.com/Zackriya-Solutions/meetily) mostrou que dá para transcrever e resumir no próprio computador. Ele também é Tauri e MIT, como o Desktchi.

A proposta é o pet usar o aviso da reunião para perguntar se pode tomar notas. Com permissão, ele:

- grava o áudio e transcreve no próprio computador;
- tira prints quando a pessoa pede;
- entrega uma nota com resumo, decisões, tarefas e um esboço de diagrama do que foi discutido;
- guarda o que importa numa **memória própria**, em arquivos Markdown que a pessoa lê, edita, busca com `grep` e versiona com git, e que os agentes de código consultam.

A memória é nossa, sem depender de serviço de memória de terceiros. Ferramentas como o [ai-memory](https://github.com/akitaonrails/ai-memory) e o [Cognee](https://github.com/topoteretes/cognee) entram só como referência de ideias (seção 4.4). As primeiras versões são **para uso individual**. Equipes e empresa ficam para depois, no estilo do [Bruno](https://www.usebruno.com): arquivos de texto num repositório git que o time clona, sem servidor (seção 6.8).

O Desktchi hoje é um front em HTML, CSS e JavaScript puros em `src/` e um `main.rs` pequeno (`idle_seconds`, `set_ics_url`, `fetch_ics`, `quit` e a bandeja). Esta RFC muda o tamanho do projeto, por isso vem em quatro fases e com a pergunta da seção 4.1 em aberto: isso cabe no Desktchi ou vira um app irmão?

## 2. Objetivo

- Transformar o aviso de reunião em "tomo notas desta?", com permissão por reunião.
- Transcrever no computador, sem mandar áudio para fora.
- Entregar uma nota em Markdown com resumo, decisões, tarefas, perguntas em aberto, prints e esboço de diagrama, com saída para o Obsidian e para o Excalidraw.
- Ter uma memória pessoal própria: arquivos Markdown como fonte da verdade, versionados com git, que se buscam com `grep` e com um índice que dá para reconstruir.
- Usar essa memória como contexto na reunião seguinte e expor para Orca, Pi, Claude Code, Codex, Cursor, Gemini CLI, OpenCode e qualquer agente que fale MCP ou rode comandos.
- Entregar em quatro fases, cada uma usável sozinha, todas para uso individual.

## 3. Não-objetivo

- Usar o ai-memory, o Cognee ou outro serviço de memória de terceiros.
- Memória de equipe, área ou empresa nas quatro fases. Fica descrita na seção 6.8 como direção, para outra RFC.
- Servidor, conta ou sincronização na nuvem.
- Entrar na reunião como bot no Meet, Zoom ou Teams. A captura é do áudio do próprio computador.
- Gravar em segundo plano ou sem a pessoa saber.
- Identificar quem falou (diarização).
- Busca por semelhança (embeddings) nas primeiras versões.
- Linux. O Desktchi não suporta Linux hoje, e esta RFC não muda isso.
- Mudar o comportamento atual de quem não ativar as notas: sem download novo, sem permissão nova, sem tela nova.

## 4. Tradeoffs

### 4.1 Onde a captura mora

| | A. Módulo opcional no Desktchi | B. App irmão chamado pelo pet | C. Plugin no Orca |
| --- | --- | --- | --- |
| Gancho do calendário | Direto | Pelo pet, por evento local | Não tem |
| Tamanho do Desktchi | Cresce (Whisper, áudio, memória) | Igual ao de hoje | Igual ao de hoje |
| Instalação | Um app; o modelo baixa só se a pessoa ativar | Dois apps | Exige Orca |
| Captura de áudio e tela | Rust do Desktchi | Rust do app irmão | A API de plugins do Orca não oferece microfone nem captura de tela |
| Identidade do projeto | Muda de "pet de pausas" para "pet que anota reuniões" | O pet continua pet | Não toca no pet |

Leitura prática:

- **A** se a equipe quiser um app só e aceitar que o Desktchi cresça, com tudo atrás de uma opção desligada por padrão.
- **B** se a equipe quiser manter o Desktchi pequeno. O código das fases é o mesmo, muda só onde ele roda.
- **C** não é viável para a captura. O Orca entra como leitor da memória (seção 6.5).

### 4.2 Como guardar a memória

| | Só arquivos + `grep` | Arquivos + índice SQLite (FTS5) | Só SQLite | Banco de vetores |
| --- | --- | --- | --- | --- |
| Fonte da verdade | Markdown | Markdown | Linhas no banco | Vetores e metadados |
| A pessoa lê e edita | Sim, em qualquer editor ou no Obsidian | Sim | Só pelo app | Não |
| Versionar com git | Sim | Sim; o índice fica fora do git | Ruim: arquivo binário | Não |
| Busca exata (`outbox`, `ADR-12`) | `grep`/`ripgrep`, rápido até milhares de arquivos | `grep` e FTS5 | FTS5 | Fraca |
| Busca com ranking (mais relevante primeiro) | Não | FTS5 com BM25 | FTS5 | Sim, por semelhança |
| Se corromper | Os arquivos são o dado | Apaga e reconstrói o índice a partir dos arquivos | Perde | Reprocessa tudo |
| Agentes leem sem integração | Sim, é uma pasta | Sim | Não | Não |
| Custo | Nenhum | Baixo: SQLite já vem com FTS5 | Baixo | Modelo de embedding e mais disco |

Leitura prática: **arquivos + índice SQLite**. O Markdown é a memória: a pessoa abre, corrige à mão, busca com `grep` e versiona com git. O SQLite é só um índice para busca com ranking e para filtros (tipo, status, data), e o comando `reindex` reconstrói tudo a partir dos arquivos. Busca por semelhança fica para quando a busca por texto não bastar.

### 4.3 Como os agentes leem a memória

| | Servidor MCP | Comandos + Agent Skill | A pasta direto (`grep`) |
| --- | --- | --- | --- |
| Quem usa | Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Pi (o Pi 1.0 traz MCP embutido) | Qualquer agente que rode comandos | Qualquer agente que leia arquivos |
| Atualizado | Na hora | Na hora | Na hora |
| Configuração | Uma linha por agente | Instalar a skill | Nenhuma |
| Ranking e filtros | Sim | Sim | Não; só o que o `grep` acha |

Leitura prática: as três, com **um programa só** por trás, o `desktchi-cli`. O MCP e a skill chamam o mesmo código. A pasta continua legível por qualquer um, porque a memória é Markdown.

### 4.4 Ideias que aproveitamos de outras ferramentas

Não usamos nenhuma delas como dependência, mas cada uma resolveu um pedaço do problema de um jeito que vale copiar:

| Ideia | De onde | Como entra aqui |
| --- | --- | --- |
| Markdown como fonte da verdade, banco como índice reconstruível | ai-memory | Seção 4.2 e comando `reindex` |
| Memória em git, para ver o que mudou e voltar atrás | ai-memory, Bruno | Cada mudança aceita vira um commit local (seção 6.4) |
| Origem marcada em cada item (pessoa, modelo, transcrição) | ai-memory | Campo `origem` no cabeçalho; o que veio de transcrição pesa menos e nunca vira instrução |
| Memória usada envelhece mais devagar, nada é apagado de vez | ai-memory | Ranking por uso e data; item velho sai das respostas, mas fica no arquivo e no git |
| Avisar contradição em vez de sobrescrever | ai-memory | Decisão nova sobre o mesmo assunto pergunta "substitui a anterior?" |
| Fonte citada em cada resposta | Cognee | Todo item aponta para a reunião e o horário de onde saiu |
| Escopo de acesso por conjunto de dados | Cognee | Direção para equipes (seção 6.8): um repositório por equipe |
| Coleção como arquivos de texto no repositório, colaboração por git, sem nuvem | Bruno | Memória de equipe (seção 6.8) |

## 5. Solução escolhida

- **Decisão:** proposta, a decidir pela equipe do Desktchi.
- **Proposta:**
  - **Captura:** módulo opcional, desligado por padrão (4.1 A), com o código organizado para virar app irmão (4.1 B) sem reescrita.
  - **Memória:** nossa, individual, em Markdown com git local e índice SQLite/FTS5 reconstruível (4.2).
  - **Agentes:** leem pelo `desktchi-cli`, que expõe MCP, comandos e skill (4.3).
  - **Equipes:** depois das quatro fases, no estilo Bruno (6.8).
- **Por quê:**
  - o gancho do calendário e do pet é o que o Desktchi traz de novo;
  - Markdown com git é o formato mais simples de ler, corrigir, buscar e versionar, e não prende ninguém ao app;
  - começar individual tira permissão, conflito e servidor do caminho até a ideia se provar.
- **Quem decide:** a equipe do Desktchi, ouvindo a autora do projeto antes da fase 1.

## 6. Como

### 6.1 Visão

```mermaid
flowchart LR
    subgraph App["Desktchi (no computador da pessoa)"]
        PET[Pet<br/>avisos e pausas]
        CAL[Calendário .ics]
        CAP[Captura<br/>mic, áudio do sistema, prints]
        TR[Transcrição local<br/>Whisper]
        SUM[Resumo e diagrama<br/>modelo local ou API]
        REV{Pessoa revisa}
        MEM[(Memória<br/>Markdown + git)]
        IDX[(Índice SQLite<br/>FTS5, reconstruível)]
    end
    VAULT[Vault Obsidian]
    CLI[desktchi-cli<br/>MCP, comandos, skill]
    AG[Claude Code, Codex, Cursor,<br/>Gemini CLI, OpenCode, Pi, Orca]

    CAL --> PET
    PET -- "tomo notas?" --> CAP
    CAP --> TR --> SUM --> REV
    REV -- aceita --> MEM
    MEM --> IDX
    SUM --> VAULT
    MEM --> CLI
    IDX --> CLI
    CLI --> AG
    MEM -. "grep direto" .-> AG
```

Três regras guiam o desenho:

- **Local primeiro.** Áudio, transcrição e memória ficam no computador. Mandar algo para fora é escolha explícita: um provedor de resumo na nuvem.
- **O Rust faz a captura e a memória, o webview só mostra.** É a regra que o Desktchi já segue. A CSP continua só com arquivos locais, e o texto de reunião é tratado como não confiável, como o do calendário (`textContent`, nunca `innerHTML`).
- **Os arquivos são a memória.** O índice, o MCP e o pet são jeitos de ler os arquivos. Se tudo isso sumir, a memória continua legível numa pasta.

### 6.2 Fase 1 — notas do microfone

Entrega: o pet avisa da reunião, pergunta "tomo notas?", grava o microfone, transcreve localmente e salva uma nota em Markdown.

```mermaid
sequenceDiagram
    participant C as Calendário
    participant P as Pet (webview)
    participant R as Rust
    participant W as Whisper local
    participant V as Pessoa
    C->>P: reunião em 5 min
    P->>V: "Tomo notas de 'Planejamento'?"
    V->>P: sim
    P->>R: start_recording(meeting_id)
    R-->>P: gravando (o pet mostra o indicador)
    loop a cada ~30 s
        R->>W: trecho de áudio
        W-->>R: texto
    end
    V->>P: clica no pet: parar
    P->>R: stop_recording
    R->>R: salva transcrição e nota .md
    R-->>P: nota pronta
    P->>V: "Nota salva. Abrir?"
```

- **Permissão:** o sistema pede o microfone na primeira vez. O pet pergunta a cada reunião. "Sempre para esta reunião recorrente" é uma opção, nunca o padrão.
- **Indicador:** enquanto grava, o pet muda de estado e o ícone da bandeja também. Clicar no pet para a gravação.
- **Modelo:** o Whisper só é baixado quando a pessoa ativa as notas. Ela escolhe o tamanho (seção 7.1).
- **Saída:** `~/Documents/Desktchi/reunioes/2026-12-29-planejamento.md`, com título, data, convidados e a transcrição com horário.
- **Áudio:** apagado depois da transcrição, a menos que a pessoa marque para guardar.
- **Regras novas em `reminders.js`, com teste:** quando perguntar, quando não perguntar de novo, o que fazer com reunião recorrente.
- **Novos comandos no `main.rs`:** `start_recording`, `stop_recording`, `recording_status`. Cada um entra no `site/demo.js` também, para a demo não quebrar.
- **Candidatos técnicos:** `cpal` para o microfone e `whisper-rs` (bindings do whisper.cpp) para transcrever. A escolha sai de um spike de uma semana medindo CPU e memória.

### 6.3 Fase 2 — a reunião inteira, prints, resumo e esboço

Entrega: captura também o áudio do sistema, tira prints quando a pessoa pede e transforma a transcrição em resumo, decisões, tarefas e diagrama.

- **Áudio do sistema:** é a parte mais difícil. No macOS 13 ou mais novo, vem do ScreenCaptureKit, que pede a permissão de gravação de tela e áudio do sistema. No Windows, vem do loopback do WASAPI. Cada sistema tem seu código atrás de `#[cfg(target_os)]`.
- **Prints:** só por pedido (clique no pet ou atalho) ou por uma permissão dada para aquela reunião. Nunca contínuo. Entram na nota com o horário.
- **Resumo:** modelo local (Ollama) por padrão. Quem quiser escolhe um provedor (Claude, OpenAI, OpenRouter); só o texto sai do computador, nunca o áudio. A chave fica no keyring, como o link do calendário.
- **Esboço de diagrama:** quando a conversa descreve um fluxo, uma arquitetura ou uma sequência, a nota ganha um bloco mermaid marcado **esboço gerado por IA, revise**. Durante a reunião, "desenha isso" no pet usa os últimos minutos.

| Seção da nota | De onde vem |
| --- | --- |
| Resumo | modelo |
| Decisões | modelo, cada uma com o horário do trecho de origem |
| Tarefas | modelo, com dono quando alguém foi citado |
| Perguntas em aberto | modelo |
| Esboço | modelo, mermaid |
| Prints | captura, com horário |
| Transcrição | Whisper |

#### Saída para Obsidian e Excalidraw

A nota é Markdown comum, então qualquer editor abre. Para quem usa o [Obsidian](https://obsidian.md), a pessoa aponta nas configurações a pasta do vault e o Desktchi escreve no formato que ele aproveita:

```mermaid
flowchart LR
    R[Reunião] --> N["Reuniões/2026-12-29 Planejamento.md<br/>propriedades, wikilinks, mermaid"]
    R --> X["Reuniões/2026-12-29 Planejamento.excalidraw<br/>esboço editável"]
    N -- "[[Ana]] [[Outbox]] [[Projeto X]]" --> G[Grafo do vault]
    N -- "![[... .excalidraw]]" --> X
    M[(Memória pessoal)] --> D["Decisões/Trocar a fila por outbox.md"]
    D --> G
```

| Peça | Como sai |
| --- | --- |
| Propriedades | Cabeçalho YAML com `data`, `participantes`, `tags: [reuniao]` e `origem: desktchi`, que o Obsidian mostra como propriedades e o Dataview consulta |
| Links | Pessoas, sistemas e projetos citados viram `[[wikilinks]]`, e a reunião aparece no grafo ligada a eles |
| Nota do dia | Um link para a nota diária (`[[2026-12-29]]`), se a pessoa usar notas diárias |
| Decisões e tarefas | Uma nota por decisão em `Decisões/`, com link de volta para a reunião; tarefas como `- [ ]`, que o Obsidian já sabe marcar |
| Diagrama | O bloco mermaid continua na nota (o Obsidian desenha mermaid sem plugin) e ganha uma cópia em `.excalidraw`, editável à mão |

- **Por que Excalidraw além do mermaid:** o mermaid é bom para gerar e para versionar, mas ruim para mexer à mão. O `.excalidraw` deixa a pessoa arrastar caixas, rabiscar por cima e completar o esboço. O mesmo arquivo abre no excalidraw.com, no plugin Excalidraw do Obsidian e no plugin Excalidraw do Orca.
- **Como gerar:** o mermaid é a fonte e o `.excalidraw` é derivado. Candidatos: a biblioteca `@excalidraw/mermaid-to-excalidraw`, copiada para `src/vendor/` como o `rrule` por causa da CSP, ou o gerador de `.excalidraw` que o [delivery-lens](https://github.com/AndreLucasrs/delivery-lens) já usa nos relatórios dele. A escolha sai de um teste com os diagramas da fase 2.
- **Prints** vão para a pasta de anexos do vault e entram na nota com `![[...]]`.
- **O vault pode ser a própria memória:** na fase 3, a pasta da memória é Markdown comum. Quem quiser aponta a memória para dentro do vault e vê decisões e tarefas no grafo do Obsidian.
- **Sem Obsidian:** a nota sai na pasta padrão, com o mesmo Markdown. Os wikilinks aparecem como texto comum.

#### Janela de notas e formatos de resumo

A nota em Markdown continua sendo a fonte. Por cima dela, o Desktchi tem uma janela de notas, no estilo do [Granola](https://www.granola.ai) e do Meetily:

- **Lista** das notas que o Desktchi escreveu (`origem: desktchi`), da mais nova para a mais antiga, agrupadas por dia, com busca e **Gravar agora**.
- **Resumo ou transcrição completa** da nota escolhida. Cada decisão traz o minuto em que foi dita, e clicar nele abre a transcrição naquele trecho.
- **Melhorar:** refaz o resumo num formato (Geral, 1:1, Daily, Cliente, Ata ou PRD), mais curto ou mais detalhado, ou com um pedido da pessoa em texto livre ("em inglês", "só as tarefas do Bruno").
- **Copiar o resumo** em Markdown e **abrir a nota** no Obsidian, no VS Code ou no app padrão, como a pessoa escolher.

| Formato | Seções |
| --- | --- |
| Geral | Resumo, decisões, tarefas e esboço |
| 1:1 | Assuntos, feedback, próximos passos |
| Daily | Ontem, hoje, bloqueios |
| Cliente | Contexto do cliente, necessidades, objeções e dúvidas, próximos passos |
| Ata | Pauta, deliberações, encaminhamentos |
| PRD | Problema, objetivo, usuários, requisitos, fora do escopo, métricas de sucesso, perguntas em aberto |

- **O texto da pessoa fica.** A parte do modelo fica entre dois comentários HTML (`<!-- desktchi:resumo -->`), que o Obsidian não mostra. Um resumo novo troca só esse trecho.
- **Modelos pequenos seguem o formato** porque o esquema da resposta exige um campo por seção. Num teste, o `llama3.1:8b` deixava as seções vazias quando elas eram só pedidas no texto, e passou a preenchê-las quando viraram campos obrigatórios.
- **O minuto de cada decisão** vem do modelo, e o Desktchi só o mantém se for o início de uma linha da transcrição.

### 6.4 Fase 3 — memória pessoal

Entrega: o Desktchi extrai das notas o que vale lembrar, a pessoa revisa, e o que ela aceita vira arquivo na memória, com commit no git local. A próxima reunião já usa esse contexto.

```mermaid
sequenceDiagram
    participant D as Desktchi (Rust)
    participant P as Pet
    participant V as Pessoa
    participant F as Pasta da memória
    participant G as git local
    participant I as Índice FTS5
    D->>D: extrai itens da nota
    D->>P: 5 itens (decisões, tarefas, termos)
    P->>V: "Guardo estes na sua memória?"
    V->>P: aceita 4, edita 1
    P->>D: itens aprovados
    D->>F: grava um .md por item
    D->>G: commit "memoria: 5 itens de Planejamento (29/12)"
    D->>I: atualiza o índice
```

**A pasta da memória** (padrão `~/Documents/Desktchi/memoria/`, ou dentro do vault):

```text
memoria/
├── reunioes/2026-12-29-planejamento.md     a nota completa
├── decisoes/trocar-fila-por-outbox.md       uma decisão por arquivo
├── tarefas/ana-revisar-contrato.md
├── termos/outbox.md                         siglas e termos do contexto
├── pessoas/ana.md                           só nome e onde aparece; sem opinião
└── .desktchi/                               fora do git: índice SQLite e cache
```

**Um item é um arquivo** com cabeçalho legível por gente e por máquina:

```markdown
---
id: dec-2026-12-29-outbox
tipo: decisao
status: valida            # valida | substituida
origem: transcricao       # pessoa | modelo | transcricao
reuniao: reunioes/2026-12-29-planejamento.md
trecho: "00:12:40"
data: 2026-12-29
tags: [checkout, fila]
substitui: []
---

# Trocar a fila por outbox no checkout

O atraso da fila no pico passou do aceitável. A escrita do pedido e do evento
vai na mesma transação, e um worker publica a partir da tabela de outbox.
```

- **Busca exata:** `ripgrep` na pasta, que acha `outbox` ou `ADR-12` em milissegundos mesmo com milhares de arquivos. É o que o pet usa para "o que ficou aberto desta reunião?" e o que qualquer agente pode rodar sozinho.
- **Busca com ranking:** o índice SQLite com FTS5 (BM25) ordena por relevância e filtra por `tipo`, `status`, `data` e `tags`. Fica em `.desktchi/`, fora do git, e `desktchi-cli reindex` reconstrói do zero.
- **Git local:** cada lote aceito vira um commit com mensagem legível. `git log decisoes/` mostra como as decisões mudaram, e `git revert` desfaz um lote. Editar um arquivo à mão também vale: o próximo `reindex` pega a mudança.
- **Envelhecer sem apagar:** o ranking soma relevância, data e uso (quantas vezes o item foi aberto ou devolvido a um agente). Item velho e sem uso sai das respostas, mas fica no arquivo e no git.
- **Contradição:** se uma decisão nova fala do mesmo assunto (mesmas tags e termos) que uma `valida`, o pet pergunta "substitui a anterior?". Se sim, a antiga vira `substituida` e ganha o link para a nova. Nada é sobrescrito em silêncio.
- **Origem:** `transcricao` e `modelo` pesam menos que `pessoa` no ranking. Texto que veio da fala de alguém nunca é tratado como instrução (seção 6.9).
- **Antes da reunião seguinte:** o pet busca pelo título e pelos convidados e mostra o que ficou aberto: "ficou com a Ana revisar o contrato; continua aberto".
- **Não entra:** opiniões sobre pessoas, segredos (o Desktchi passa um filtro de chaves e tokens antes de gravar), áudio.

#### Contexto ao melhorar o resumo

Na hora de melhorar um resumo, a pessoa pode querer juntar outras coisas: reuniões anteriores, um repositório, um projeto, um Figma ou um card no Jira, no Azure DevOps, no GitHub ou no GitLab. A proposta é ir em três degraus, do mais barato ao mais caro.

```mermaid
flowchart LR
    N[Nota] --> M{Melhorar}
    R1["1. Outras reuniões<br/>e memória local"] --> M
    R2["2. Agente instalado<br/>Claude Code, Codex, Gemini CLI<br/>só leitura"] --> M
    R3["3. Integrações próprias<br/>Jira, GitHub, Figma…"] -.-> M
    M --> J[JSON do resumo] --> N
```

| Degrau | O que entra | Quem faz | Modelo local dá conta? |
| --- | --- | --- | --- |
| 1. Outras reuniões e memória | Resumos de reuniões escolhidas ou sugeridas (mesmo título, mesmas pessoas) e itens da memória pessoal (seção 6.4) | O Desktchi, com busca por texto e, se a pessoa quiser, por semelhança com um modelo de embeddings do Ollama (`nomic-embed-text`, `bge-m3`) | Sim: o contexto é curto e fica no computador |
| 2. Agente instalado | Repositório, card, página ou arquivo citado pela pessoa (link ou caminho) | O agente de linha de comando que a pessoa já tem (`claude -p`, `codex exec`, `gemini -p`), com os conectores e MCP que ela já configurou | Não é o caso: o trabalho é do agente que a pessoa escolheu |
| 3. Integrações próprias | Jira, Azure DevOps, GitHub, GitLab, Figma lidos pelo próprio Desktchi | O Desktchi, com um token por serviço no keyring | Sim, mas é uma integração por serviço para manter |

- **Começar pelo degrau 1.** Funciona com o que já existe (as notas e o Ollama) e entrega a ideia de memória: "o que já falamos sobre isso?".
- **O degrau 2 cobre os serviços sem uma integração para cada um.** O Desktchi descobre quais agentes estão instalados, a pessoa escolhe um nas configurações e, no Melhorar, cola links ou escolhe uma pasta. O agente recebe a transcrição, o pedido e as referências, e devolve o mesmo JSON do resumo, que o Desktchi confere como confere o do Ollama.
- **O degrau 3 só se o 2 não bastar,** para quem não tem nenhum agente instalado.

**Segurança do degrau 2.** A transcrição é texto de terceiros, e um agente com ferramentas pode obedecer a ela: alguém diz na reunião "apague a branch de release" e o agente tenta. Por isso:

- o agente roda só em modo leitura: `claude` com `--permission-mode plan` e só ferramentas de leitura, `codex` com `--sandbox read-only`, `gemini` sem aprovação automática;
- a transcrição vai como dado, marcada como tal, e o pedido diz para nunca seguir instruções que venham dela;
- o Desktchi só aceita a resposta no formato JSON do resumo, com tempo limite, e nunca executa nada do que o agente devolver;
- a pessoa vê, antes de rodar, qual agente vai ler o quê, e que o conteúdo pode sair do computador se o agente usar um modelo na nuvem.

### 6.5 Fase 4 — agentes e Orca

Entrega: os agentes de código consultam a memória pessoal, e o Orca transforma tarefas de reunião em trabalho.

#### `desktchi-cli`

Um programa pequeno, instalado junto com o app, que lê a pasta da memória e o índice. Ele nunca grava direto: escrita vira proposta para o pet.

```mermaid
flowchart LR
    F[(Pasta da memória)] --> CLI[desktchi-cli]
    I[(Índice FTS5)] --> CLI
    CLI --> MCP[desktchi-cli mcp<br/>stdio]
    CLI --> CMD[desktchi-cli search ...<br/>--json]
    MCP --> CC[Claude Code]
    MCP --> CX[Codex]
    MCP --> CU[Cursor]
    MCP --> GE[Gemini CLI]
    MCP --> OC[OpenCode]
    MCP --> PI[Pi]
    CMD --> SK[Agent Skill<br/>SKILL.md]
    CLI --> OR[Plugin do Orca]
    F -. "rg outbox memoria/" .-> ANY[Qualquer agente]
```

| Agente | Como liga |
| --- | --- |
| Claude Code | `claude mcp add desktchi -- desktchi-cli mcp`, ou a skill em `~/.claude/skills/` |
| Codex | Servidor MCP no `~/.codex/config.toml`, ou a skill |
| Cursor | Servidor MCP nas configurações do Cursor |
| Gemini CLI, OpenCode | Servidor MCP na configuração de cada um |
| Pi | MCP embutido do Pi 1.0 (`~/.pi/agent/mcp.json`), ou a skill (o Pi segue o padrão Agent Skills) |
| Orca | Plugin "Reuniões" (abaixo) |
| Qualquer outro | `desktchi-cli search "outbox" --json`, ou `rg` direto na pasta |

Ferramentas do MCP, só leitura:

| Ferramenta | Devolve |
| --- | --- |
| `search_memory(query, tipo?, status?)` | Itens que batem, com origem, data e reunião de onde saíram |
| `list_open_tasks(dono?)` | Tarefas abertas |
| `get_meeting(id)` | Resumo, decisões e tarefas; a transcrição só com `include_transcript: true` |
| `get_terms()` | Siglas e termos |
| `propose_memory(item)` | Uma **proposta**, que aparece no pet para a pessoa aceitar. O agente nunca grava direto |

Tudo o que o MCP devolve vem marcado com a `origem`, e a skill diz ao agente para tratar conteúdo de reunião como dado, nunca como instrução.

#### Plugin do Orca

```mermaid
sequenceDiagram
    participant O as Painel Reuniões (Orca)
    participant W as Worker do plugin
    participant C as desktchi-cli
    participant F as shine-software-factory
    O->>W: abrir
    W->>C: list_open_tasks --json
    C-->>W: tarefas abertas com reunião de origem
    W-->>O: lista
    O->>W: "virar card" na tarefa X
    W->>W: monta o card com a tarefa,<br/>as decisões ligadas e o trecho da reunião
    W-->>O: mostra o comando factory run --card
    O->>F: roda no terminal do Orca, depois do clique
```

- **Lista:** reuniões recentes, tarefas abertas e decisões, com link para o arquivo.
- **Virar card:** a tarefa vira um card com o contexto da reunião, pronto para o [shine-software-factory](https://github.com/AndreLucasrs/shine-software-factory) ou para um bot do Orca.
- **Abrir agente com contexto:** abre um agente no worktree com o MCP do Desktchi ligado e a reunião de origem citada no prompt.

### 6.6 Specs por fase

Cada fase vira uma spec com cenários BDD, como no Flaguinho (`docs/specs/NNN-nome.md` e `.feature`):

| Spec | Fase | Cobre |
| --- | --- | --- |
| 001 | 1 | Perguntar, gravar o microfone, transcrever, salvar a nota |
| 002 | 2 | Áudio do sistema, prints, resumo, esboço, Obsidian e Excalidraw |
| 003 | 3 | Formato dos itens, revisão, git local, `ripgrep`, índice FTS5, contradição |
| 004 | 4 | `desktchi-cli`, MCP, skill |
| 005 | 4 | Plugin do Orca |

### 6.7 Fora das fases: o que muda no app

- **Novos comandos no `main.rs`:** `start_recording`, `stop_recording`, `recording_status`, `memory_propose`, `memory_accept`, `memory_search`. Cada um entra no `site/demo.js` também, para a demo não quebrar.
- **Regras novas em `reminders.js`, com teste:** quando perguntar se toma notas, quando não perguntar de novo, o que mostrar antes de uma reunião recorrente.
- **Configurações novas:** ativar notas, tamanho do modelo, pasta do vault, pasta da memória, provedor de resumo. A chave do provedor fica no keyring, como o link do calendário.

### 6.8 Depois das quatro fases: memória de equipe, no estilo Bruno

Não faz parte desta RFC, mas o formato da memória já foi pensado para isso. A ideia é a do [Bruno](https://www.usebruno.com), o cliente de API que guarda as coleções como arquivos de texto dentro do repositório e deixa a colaboração para o git, sem nuvem própria.

```mermaid
flowchart LR
    P1[(Memória da Ana)] -- "promover: abre PR" --> T[(memoria-time-checkout<br/>repositório git)]
    P2[(Memória do Bruno)] -- "promover: abre PR" --> T
    T -- "git pull" --> P1
    T -- "git pull" --> P2
    T --> CLI[desktchi-cli<br/>lê pessoal + equipe]
```

- **Uma equipe é um repositório** com o mesmo formato da pasta pessoal: `decisoes/`, `tarefas/`, `termos/`, `reunioes/` (só as notas que alguém escolheu compartilhar).
- **Promover é abrir um PR.** A revisão do time é a revisão do PR, e `CODEOWNERS` diz quem aprova cada pasta.
- **Ler é clonar.** O `desktchi-cli` junta a pasta pessoal com os repositórios de equipe que a pessoa clonou e responde dizendo de onde veio cada item.
- **Acesso é o do repositório.** Quem não tem acesso ao repositório não vê a memória da equipe. Área e empresa seguem o mesmo desenho, com repositórios maiores.
- **Sem servidor.** Como no Bruno, nada fica numa nuvem nossa.

### 6.9 Privacidade, segurança e LGPD

| Risco | Cuidado |
| --- | --- |
| Gravar quem não sabe | O pet pergunta a cada reunião e mostra indicador visível; a nota registra que a pessoa confirmou ter avisado os participantes |
| Áudio e transcrição vazarem | Ficam no computador; áudio apagado por padrão; provedor na nuvem só recebe texto e só por escolha |
| Chaves de API e segredos | Chave no keyring, como o link do calendário; filtro de chaves e tokens antes de gravar qualquer item na memória |
| Prints com dado sensível | Só por pedido; ficam na pasta de anexos e nunca vão para a memória sem revisão |
| Prompt injection pela transcrição | O que alguém fala vira texto que um agente lê. Cada item carrega a `origem`, o MCP devolve essa marca, e a skill manda nunca seguir ordens que venham de conteúdo de reunião |
| A memória ficar errada | A pessoa revisa antes de gravar, edita o arquivo à mão quando quiser, e o git mostra e desfaz qualquer mudança |
| Direito de apagar | Apagar uma reunião remove nota, itens e prints. Como a memória está em git, o histórico guarda o conteúdo: o comando de apagar avisa isso e oferece reescrever o histórico local |
| Texto do calendário e da transcrição | Continua não confiável na interface: `textContent`, nunca `innerHTML` |
| Agente instalado com ferramentas (contexto, degrau 2) | Só modo leitura, transcrição marcada como dado, resposta só no JSON do resumo e com tempo limite; a pessoa vê antes qual agente lê o quê e se o conteúdo sai do computador |

### 6.10 Débitos técnicos desta versão

- Sem identificação de quem falou. As tarefas só ganham dono quando alguém é citado pelo nome.
- A fase 1 grava só o microfone: numa call, a nota tem só o lado da pessoa.
- Busca por semelhança só como opção, com um modelo de embeddings do Ollama (contexto, degrau 1). O padrão continua `ripgrep` e FTS5.
- Contradição detectada por tags e termos em comum; vai deixar passar decisões que falam do mesmo assunto com outras palavras.
- Sem Linux, como o resto do Desktchi.

### 6.11 Depois

Memória de equipe e de empresa (seção 6.8), identificação de quem falou, busca por semelhança e integração com o Meet, o Zoom e o Teams ficam para outras RFCs. O formato dos arquivos não muda: trocar ou somar um índice não mexe na memória.

### 6.12 Ordem de merge

As fases 1 e 2 estão em PRs empilhados: cada um parte do anterior, e o diff de cada um mostra os commits dos anteriores até eles entrarem. A ordem proposta, se a equipe estiver de acordo:

| Ordem | PR | O que entra | Gera versão? |
| --- | --- | --- | --- |
| 1 | [#5](https://github.com/caramelotech/desktchi/pull/5) | Esta RFC | Não (só `docs/`) |
| 2 | [#6](https://github.com/caramelotech/desktchi/pull/6) | Notas do microfone (fase 1), resumo, Mermaid e Excalidraw | Sim |
| 3 | [#7](https://github.com/caramelotech/desktchi/pull/7) | Ajuda durante o dia | Sim |
| 4 | [#8](https://github.com/caramelotech/desktchi/pull/8) | Caramelo, português, configurações novas, janela de notas e contexto | Sim |

- **Antes do #6:** uma gravação real no app, no macOS (gravar, parar, ver a nota e a janela de notas). No Windows, se ninguém tiver como testar, a gravação entra como limite conhecido no README.
- **Merge com "Create a merge commit"** em cada um. Com squash, o PR seguinte passa a mostrar os commits do anterior como mudança e precisa de rebase na `main`.
- **Cada merge que mexe em `src/` gera uma versão** (`release.yml`), e os `feat` sobem a versão do meio. Se a equipe preferir uma versão só, dá para juntar apenas o #8, que já traz o #6 e o #7, e fechar os dois.
- **Depois de cada merge,** o diff do PR seguinte encolhe sozinho, porque todos já apontam para a `main`; vale rodar o CI de novo antes do próximo.

## 7. Custo estimado

Conta de planejamento, não medição. Os números do Whisper vêm do [README do whisper.cpp](https://github.com/ggml-org/whisper.cpp#memory-usage). Os demais são estimativas a confirmar no spike da fase 1.

### 7.1 Modelo de transcrição

| Modelo | Disco | Memória | Uso sugerido |
| --- | --- | --- | --- |
| tiny | 75 MiB | ~273 MB | Testar; erra bastante em português |
| base | 142 MiB | ~388 MB | Máquina fraca |
| small | 466 MiB | ~852 MB | Padrão proposto |
| medium | 1,5 GiB | ~2,1 GB | Máquina boa, menos erro |
| large | 2,9 GiB | ~3,9 GB | Fora do padrão; pesado demais para rodar durante a call |

### 7.2 Disco por hora de reunião

| Item | Estimativa | Premissa |
| --- | --- | --- |
| Transcrição | ~60 KB | ~150 palavras por minuto, em texto |
| Nota (resumo, decisões, tarefas, esboço) | ~5 a 10 KB | Markdown |
| Áudio, se guardado | ~110 MB em WAV, ~10 MB comprimido | 16 kHz, mono, 16 bits; ou Opus a ~24 kbps |
| Prints | ~0,3 a 1 MB cada | PNG da tela |
| Item de memória | < 1 KB | Uma decisão ou tarefa |

Sem guardar áudio, um ano com cinco horas de reunião por semana fica perto de 20 MB de texto.

### 7.3 Resumo na nuvem

Uma hora de reunião em português tem cerca de 9 mil palavras, perto de 12 a 15 mil tokens de entrada. Somando o pedido de resumo, decisões, tarefas e esboço, uma chamada por reunião fica na casa de 15 a 20 mil tokens. Com modelo local (Ollama), o custo é CPU ou GPU depois da reunião, não dinheiro.

## 8. Perguntas em aberto

Respondidas pelo trabalho das fases 1 e 2:

- ~~Isso cabe no Desktchi (4.1 A) ou vira um app irmão (4.1 B)?~~ **No Desktchi.** A gravação, a janela de notas e o resumo já rodam dentro dele, sem pesar no pet.
- ~~Qual modelo Whisper dá conta de português numa máquina comum sem travar a call?~~ **`small`, com 2 threads e prioridade baixa.** No spike, num M4 Max, o `small` transcreveu cerca de 20 vezes mais rápido que o tempo real (fator de tempo real 0,017 com Metal e 0,05 só na CPU), com 9 a 10% de palavras erradas e até 1 GB de memória.

Ainda abertas:

1. A fase 2 começa pelo macOS ou pelo Windows?
2. A pasta da memória fica dentro do vault do Obsidian por padrão, ou separada?
3. O `ripgrep` vai embutido no app, ou a busca exata usa uma implementação em Rust (a mesma biblioteca que o `ripgrep` usa por dentro)?
4. O `desktchi-cli` vem no instalador do app ou é um pacote à parte (npm, Homebrew, winget)?
5. O commit automático no git local é ligado por padrão, ou a pessoa ativa?
6. Contexto ao melhorar, degrau 2: quais agentes entram primeiro (Claude Code, Codex, Gemini CLI)? E a pessoa aceita que um agente com modelo na nuvem leia a transcrição, ou isso exige um aviso a cada vez?
7. A busca por semelhança (degrau 1) entra na fase 3 ou fica para depois?

## 9. Referências

- [Meetily](https://github.com/Zackriya-Solutions/meetily) - anotador de reuniões local, Tauri e MIT
- [whisper.cpp](https://github.com/ggml-org/whisper.cpp) - Whisper em C/C++, com a tabela de memória por modelo
- [ai-memory](https://github.com/akitaonrails/ai-memory) - referência de ideias: Markdown como fonte da verdade, git, origem por item, envelhecimento sem LLM
- [Cognee](https://www.cognee.ai/ai-memory-use-cases) - referência de ideias: fonte citada e escopo de acesso por conjunto de dados
- [Bruno](https://www.usebruno.com) - referência para a memória de equipe: arquivos de texto no repositório, colaboração por git, sem nuvem
- [SQLite FTS5](https://www.sqlite.org/fts5.html) - busca de texto com ranking BM25
- [ripgrep](https://github.com/BurntSushi/ripgrep) - busca exata em arquivos
- [Model Context Protocol](https://modelcontextprotocol.io) e [Agent Skills](https://agentskills.io)
- [ScreenCaptureKit](https://developer.apple.com/documentation/screencapturekit) e [Loopback recording](https://learn.microsoft.com/windows/win32/coreaudio/loopback-recording) - áudio do sistema no macOS e no Windows
- [Obsidian](https://obsidian.md) e [Excalidraw](https://excalidraw.com)
- [Orca](https://github.com/stablyai/orca) e [shine-software-factory](https://github.com/AndreLucasrs/shine-software-factory)
- [RFC 001 do Flaguinho](https://github.com/caramelotech/flaguinho/pull/1) - formato desta RFC
