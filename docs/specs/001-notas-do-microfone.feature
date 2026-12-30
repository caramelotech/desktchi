# language: pt
@spec-001
Funcionalidade: Notas do microfone
  Para a pessoa que usa o Desktchi
  Quero que o pet pergunte se toma notas antes de uma reunião
  Para guardar o que foi dito sem gravar ninguém sem querer

  Contexto:
    Dado o calendário com a reunião "Planejamento" daqui a 5 minutos

  @001-01
  Cenário: Notas desligadas não perguntam nada
    Dado as notas desligadas nas configurações
    Quando chega o aviso da reunião
    Então o pet não pergunta se toma notas

  @001-02
  Cenário: Pergunta uma vez por reunião
    Dado as notas ligadas
    Quando chega o aviso de 5 minutos antes
    Então o pet pergunta "tomo notas?"
    Quando chega o aviso do início da mesma reunião
    Então o pet não pergunta de novo

  @001-03
  Cenário: App aberto depois do aviso de antes
    Dado as notas ligadas
    E o app aberto só quando a reunião começa
    Quando chega o aviso do início
    Então o pet pergunta "tomo notas?"

  @001-04
  Cenário: Não pergunta enquanto já grava
    Dado as notas ligadas
    E uma gravação em andamento
    Quando chega o aviso de outra reunião
    Então o pet não pergunta se toma notas

  @001-05
  Cenário: "Sempre" só aparece em reunião recorrente
    Dado as notas ligadas
    E "Planejamento" é uma reunião avulsa
    Quando o pet pergunta "tomo notas?"
    Então as respostas são "sim" e "não"

  @001-06
  Cenário: Reunião recorrente marcada como "sempre" grava sozinha
    Dado as notas ligadas
    E "Planejamento" é semanal
    E a pessoa respondeu "sempre" na semana passada
    Quando chega o aviso desta semana
    Então o pet começa a gravar sem perguntar

  @001-07
  Cenário: "Sim" e "não" valem só para esta reunião
    Dado as notas ligadas
    E "Planejamento" é semanal
    E a pessoa respondeu "não" na semana passada
    Quando chega o aviso desta semana
    Então o pet pergunta "tomo notas?"

  @001-08
  Cenário: Convidados entram pelo nome, sem e-mail
    Dado o convite com "Silva, Ana" e "Bruno" com nome e um convidado só com e-mail
    Quando o Desktchi lê o calendário
    Então os convidados são "Silva, Ana" e "Bruno"
    E nenhum e-mail aparece no que o pet guarda

  @001-09
  Cenário: A nota tem propriedades, título e transcrição com horário
    Dado a transcrição "Bom dia." aos 5 segundos e "Fechado." a 1 hora, 2 minutos e 10 segundos
    Quando a nota é salva
    Então o arquivo é "2026-12-29-planejamento.md"
    E as propriedades têm data, início, participantes, aviso aos participantes, tag reuniao e origem desktchi
    E a transcrição tem "00:00:05 Bom dia." e "01:02:10 Fechado."

  @001-10
  Cenário: Duas reuniões com o mesmo título no mesmo dia
    Dado a nota "2026-12-29-daily.md" já salva
    Quando outra "Daily" do mesmo dia é salva
    Então o arquivo novo é "2026-12-29-daily-2.md"

  @001-11
  Cenário: Texto da reunião não quebra a nota
    Dado o título com quebra de linha e "---"
    E um convidado com aspas e quebra de linha no nome
    Quando a nota é salva
    Então a nota tem um só bloco de propriedades
    E título, nomes e falas ficam numa linha cada

  @001-12
  Cenário: Grava e transcreve depois do "sim"
    Dado as notas ligadas e o modelo baixado
    Quando a pessoa responde "sim"
    Então o pet e a bandeja mostram que está gravando
    E a transcrição sai em trechos de cerca de 30 segundos

  @001-13
  Cenário: Clicar no pet para a gravação
    Dado uma gravação em andamento
    Quando a pessoa clica no pet
    Então a gravação para
    E o pet diz "Nota salva. Abrir?"

  @001-14
  Cenário: Áudio apagado por padrão
    Dado a opção de guardar áudio desligada
    Quando a nota é salva
    Então o arquivo de áudio não existe mais

  @001-15
  Cenário: Modelo só baixa quando a pessoa liga as notas
    Dado as notas desligadas
    Então nenhum modelo de transcrição foi baixado
    Quando a pessoa liga as notas e escolhe o modelo
    Então o modelo escolhido é baixado
