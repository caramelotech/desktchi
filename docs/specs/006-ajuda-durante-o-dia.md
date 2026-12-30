# 006 - Ajuda durante o dia

- **Status:** Em andamento
- **Autor:** AndreLucasrs
- **Data:** 2026-12-30
- **RFC relacionada:** [RFC 001](../rfc/001-notas-e-memoria-de-reunioes.md), seção 6.4 ("antes da reunião seguinte"), adiantada sem a memória
- **Specs relacionadas:** [001](001-notas-do-microfone.md), [002](002-resumo-e-esboco.md)
- **BDD:** [006-ajuda-durante-o-dia.feature](006-ajuda-durante-o-dia.feature)

## 1. Contexto e problema

O pet já fala por conta própria em três momentos: pausa, aviso de reunião e "tomo notas?". Ele não usa o que já sabe: as notas, com tarefas abertas, e o calendário do dia. A fase 3 da RFC prevê mostrar "o que ficou aberto" antes da reunião seguinte, a partir da memória. Esta spec entrega isso antes, lendo direto as notas, e acrescenta um resumo do dia.

Os números 003 a 005 ficam para as specs que a RFC já reservou.

## 2. Objetivos e não-objetivos

### Objetivos

- Três níveis, escolhidos pela pessoa: só pausas e avisos; também o que ficou aberto antes da reunião (padrão); também o dia todo (resumo, intervalo, tarefa esquecida, fim do dia).
- Antes da reunião: tarefas `- [ ]` da última nota de uma reunião com o mesmo título.
- Horário de trabalho nas configurações (padrão das 8 h às 18 h).
- Resumo do dia: uma vez, no começo do horário de trabalho, com reuniões que faltam, primeira hora livre e, com o nome preenchido, tarefas abertas com o nome da pessoa.
- Intervalo entre reuniões: quando uma reunião acaba e a próxima começa em 3 a 15 minutos, "10 mins until Retro. Stretch, get some water?". Sem intervalo, o aviso de reunião já basta.
- Tarefa esquecida: uma vez por dia, a tarefa mais antiga com o nome da pessoa aberta há 7 dias ou mais.
- Fim do dia: na última hora do horário de trabalho, uma vez, quantas reuniões, notas, decisões e tarefas o dia teve. Dia sem reunião nem nota não gera mensagem.
- "Não mostrar mais isto" em cada tipo de ajuda.
- Nada sai do computador e nenhum modelo é chamado.

### Não-objetivos

- Busca na memória (fase 3); quando ela existir, `proactive.js` passa a ler dela.
- Dias da semana de trabalho: o horário vale para todos os dias.

## 3. Solução

```mermaid
flowchart LR
    ICS[ics.js<br/>+ duração] --> P[proactive.js]
    N[(Pasta das notas)] --> D[digest.rs<br/>notes_digest]
    D --> P
    P -->|meetingContext| A[Aviso de reunião<br/>e pergunta das notas]
    P -->|dailyBrief| B[Resumo do dia<br/>OK / Não mostrar mais]
```

- **`ics.js`** lê `DTEND` e `DURATION`. Sem fim, a reunião conta como 30 minutos. Cada ocorrência de uma reunião recorrente tem a duração da primeira.
- **`digest.rs`** lê as 200 notas mais novas da pasta (por nome, que começa com a data), ignora arquivos acima de 1 MB e as cópias `-resumo.md`, e devolve título, data e tarefas abertas com dono. Só lê, só da pasta das notas.
- **`proactive.js`** decide o que dizer, sem DOM nem Tauri. `pet.js` só mostra, com `textContent`.
- **Leitura das notas:** no máximo a cada 5 minutos, e de novo logo depois de salvar uma nota. Com o nível desligado, as notas nem são lidas.
- **`digest.rs`** também conta as tarefas (abertas e feitas) e as decisões de cada nota, para o fim do dia.
- **Limite:** resumo, tarefa esquecida e fim do dia saem no máximo um por hora. O intervalo entre reuniões não espera esse limite, porque o momento é curto.
- **Quando nada aparece:** gravando, andando pela tela, com aviso na tela, ainda ovo, ou com a pessoa ausente há mais de 1 minuto. Com o calendário com erro, só a tarefa esquecida pode aparecer.
- **Novo ovo** mantém as escolhas da pessoa: "sempre tomar notas" e "não mostrar mais isto".

## 4. Testes

- `tests/proactive.test.js`: contexto da última reunião, nada a dizer, desligar um tipo, hora livre, horário de trabalho, resumo uma vez por dia, tarefa esquecida, fim do dia, intervalo entre reuniões.
- `tests/pet.test.js`: contexto no aviso, nível desligado não lê notas, resumo com "não mostrar mais", novo ovo mantém as escolhas, intervalo entre reuniões.
- `tests/ics.test.js`: `DTEND`, `DURATION` e o padrão de 30 minutos.
- `src-tauri/src/digest.rs`: título, data, tarefas, data pelo nome do arquivo, pasta.
