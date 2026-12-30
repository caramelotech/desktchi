# language: pt
@spec-006
Funcionalidade: Ajuda durante o dia
  Para a pessoa que usa o Desktchi
  Quero que o pet lembre o que ficou aberto e como está o meu dia
  Para chegar nas reuniões sabendo o que falta

  @006-01
  Cenário: O que ficou aberto antes da reunião
    Dado o nível "também o que ficou aberto"
    E a nota de "Planejamento" de 22/12 com "preparar o roteiro" para Carlos em aberto
    Quando chega o aviso do "Planejamento" de hoje
    Então o pet mostra "Still open from Dec 22: Carlos: roteiro"

  @006-02
  Cenário: Nível desligado não lê as notas
    Dado o nível "só pausas e avisos"
    Quando chega o aviso de uma reunião
    Então as notas não são lidas

  @006-03
  Cenário: Resumo do dia uma vez
    Dado o nível "também um resumo do dia" e o nome "Carlos"
    Quando a pessoa usa o computador pela primeira vez depois das 7 h
    Então o pet mostra as reuniões que faltam, a primeira hora livre e as tarefas de Carlos
    E não mostra de novo no mesmo dia

  @006-04
  Cenário: Não mostrar mais
    Dado o resumo do dia na tela
    Quando a pessoa escolhe "Don't show this again"
    Então o resumo do dia não aparece nos dias seguintes
    E um novo ovo não desfaz essa escolha

  @006-05
  Cenário: Intervalo curto entre reuniões
    Dado o nível "também o dia todo"
    E "Alpha" termina às 10:50 e "Retro" começa às 11:00
    Quando "Alpha" termina
    Então o pet diz "10 mins until Retro. Stretch, get some water?"

  @006-06
  Cenário: Tarefa esquecida
    Dado o nome "Ana" e a tarefa "roteiro" da Ana aberta desde 01/12
    Quando a pessoa usa o computador em 30/12 no horário de trabalho
    Então o pet diz "Open for 29 days: roteiro"
    E não repete no mesmo dia

  @006-07
  Cenário: Fim do dia
    Dado o horário de trabalho até as 18 h e uma nota de hoje com 2 decisões e 3 tarefas
    Quando são 17:15
    Então o pet resume as reuniões, as notas, as decisões e as tarefas do dia

  @006-08
  Cenário: Horário de trabalho
    Dado o horário das 10 h às 19 h
    Quando são 9:30
    Então o resumo do dia ainda não aparece
