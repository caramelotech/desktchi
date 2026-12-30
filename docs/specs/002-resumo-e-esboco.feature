# language: pt
@spec-002
Funcionalidade: Resumo, decisões, tarefas e esboço
  Para a pessoa que gravou uma reunião
  Quero que a nota traga o que foi decidido, quem ficou com o quê e um desenho
  Para não precisar reler a transcrição inteira

  Contexto:
    Dado a nota "2026-12-29-planejamento.md" salva com a transcrição

  @002-01
  Cenário: Sem provedor, nada sai do computador
    Dado o resumo desligado nas configurações
    Quando a gravação termina
    Então nenhum modelo é chamado
    E a nota tem só a transcrição

  @002-02
  Cenário: Resumo com o Ollama
    Dado o resumo pelo Ollama com o modelo "llama3.1:8b"
    Quando a gravação termina
    Então a nota ganha resumo, decisões, tarefas e diagrama antes da transcrição
    E a propriedade resumo_por é "ollama/llama3.1:8b"

  @002-03
  Cenário: Tarefa com dono vira tarefa com link para a pessoa
    Dado o modelo devolve a tarefa "preparar o roteiro" com dono "Carlos"
    Quando a nota é reescrita
    Então a nota tem "- [ ] preparar o roteiro ([[Carlos]])"

  @002-04
  Cenário: O diagrama ganha uma cópia editável
    Dado o modelo devolve nós e ligações
    Quando a nota é reescrita
    Então existe "2026-12-29-planejamento.excalidraw" ao lado da nota
    E as setas estão presas às caixas
    E a nota tem "![[2026-12-29-planejamento.excalidraw]]"

  @002-05
  Cenário: Texto do modelo não quebra a nota nem o diagrama
    Dado o modelo devolve um rótulo com aspas, crases e "<script>"
    Quando a nota é reescrita
    Então o bloco mermaid continua fechado e com um nó por linha

  @002-06
  Cenário: Nota editada antes do resumo
    Dado a pessoa editou a nota antes do resumo chegar
    Quando o resumo chega
    Então a nota da pessoa fica como está
    E o resumo vai para "2026-12-29-planejamento-resumo.md"

  @002-07
  Cenário: Ollama fechado
    Dado o resumo pelo Ollama e o Ollama fechado
    Quando a gravação termina
    Então a nota fica salva com a transcrição
    E o pet diz que o Ollama não está rodando

  @002-08
  Cenário: Chave do Claude
    Dado o resumo pelo Claude
    Quando a pessoa cola uma chave que não começa com "sk-ant-"
    Então a chave é recusada
    E nenhuma chave aparece de volta na tela
