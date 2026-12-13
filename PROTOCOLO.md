# Protocolo — o que já foi provado

Análise do `app.js` v1.528.7 e sondagem no socket real em 06/12/2026.

## Formato

WebSocket em `wss://pokeidle.io`, JSON puro, campo `t` = pacote. Autenticação:

```json
{ "t": "hello", "nick": "...", "token": "<jwt do localStorage.sessao>", "delta": 1, "dispositivo": "<id>" }
```

Erro sempre vem como `{ "t": "erro", "chave": "ev.xxx", "params": {...} }`.
**Silêncio não é sucesso:** pacote inválido é descartado sem resposta.

## Provado

| Teste | Resultado |
| --- | --- |
| `chat.send` no socket duplicado | entregue no chat |
| `centro.desistir` | tirou do campo, `campo.init` virou `centro` |
| `hunt.select { slug }` válido | trocou de hunt, `campo.init` com o slug novo |
| `hunt.select` nível 60 (conta nível 42) | recusado, sem frame de erro |

## Limite de arquitetura

Um segundo socket recebe handshake e respostas diretas, mas **não** recebe os ticks
de mundo (`campo`, `batalha`) nem `estado` de forma confiável. Para sondar serve;
para rodar bot, tem que ser no socket do próprio jogo.

## Mercado — validações (todas fechadas)

| Teste | Resposta do servidor |
| --- | --- |
| `market.comprar qtd` acima do estoque (999 num anúncio de 2) | entregou 2, cobrou 2× o preço exato — clampa, não inventa |
| `market.comprar` 3× o mesmo anúncio no mesmo tique | 1 item, "esse anúncio já saiu" |
| `qtd` -1 / -5 / 1.5 | sempre 1, cobrado normal |
| `market.criar` acima do estoque | "dá para anunciar até N" |
| `market.criar preco: 0` | "preço inválido" |
| anunciar 14 e cancelar (dupe de estoque) | 22 → 8 → 22, exato |
| `market.cancelar` / `market.editar` em anúncio alheio | ignorado em silêncio |
| `shop.buy` com `kind` cruzado (ball↔item) | sem fallback entre tabelas, nada acontece |

Saldo insuficiente com `qtd` acima do estoque não faz compra parcial: recalcula o total
inteiro e recusa com "Ouro insuficiente".

## Pendente

- `auto.set` sem VIP (o auto-catch do servidor é o recurso pago).
- `loja.comprar` com `precoVisto` divergente.
- `ball.throw` com `ballId` não possuído.
- Replay de `ball.throw` (duplo catch no mesmo slot).
- `pokemon.evoluir` sem pedra.
- `prey.roletar` fora do cooldown.

## Farm de dinheiro (medido)

Ball por captura (preço/chance real), valor da espécie, e a regra de escolha:

| bola | preço | chance em Nv10 | custo/captura |
| --- | --- | --- | --- |
| Poke | 5 | 0,30% | 1.666 |
| Great | 20 | 0,60% | 3.333 |
| Super | 50 | ~0,90% | 5.555 |
| Ultra | 130 | 1,20% | 10.833 |

Caçar bicho de 250 (Metapod) com Ultra é prejuízo; bicho de 30–45k (Porygon, Eevee) é lucro.
`huntOuro()` escolhe por sellValue/HP dentro da faixa que o nível aguenta, e a captura
agressiva agora limita a bola a 50% do valor da espécie (cai pra mais barata quando não cabe).

Melhor hunt por ouro com nível 43: Eevee (45.000, HP 55) > Kabuto/Omanyte (20.000, HP 30)
> Porygon (30.000, HP 65). Metapod/Caterpie só servem pra subir time.

Medições (conta nível 43, time 5 com 1 Charmeleon 45 e 4 sucatas):

| hunt | abates/45s | ouro/45s | observação |
| --- | --- | --- | --- |
| Caterpie | 16 | ~+1.500 (100k/h) | time não cai, paga 80/abate |
| Eevee | 2–4 | negativo (bola + poção) | time todo desmaia, farm cai de volta |

## Bug de injeção tardia corrigido

`campo.init` nunca chega numa injeção pós-load. `mesmaCena()` comparava `m.sl` e
descartava **todo** delta de campo: o bot ficava sem lista de caídos e arremessava
~1 bola/minuto em vez de ~1/s. Agora frame sem `sl` conta como cena atual.
Também: `autoSuprimentos` estava desligado e as poções zeraram — ligado.


## Bicicleta — o preço real e o caminho

Bicicleta só existe no Mercado da Comunidade (não tem no NPC, não vende por ouro razoável):

| raridade | velocidade | piso em gemas | piso em ouro |
| --- | --- | --- | --- |
| Comum | 1,0× | 874 | 5.050.000.000 |
| Incomum | 1,2× | 1.487 | — |
| Rara | 1,6× | 6.600 | — |
| Mítica | 2,0× | 35.900 | — |
| Lendária | 2,5× | sem anúncio | — |

Fragmento de Bicicleta (70013) dropa **só na Outland**, 0,0004% por derrota (1 em 250 mil),
e custa 119–120 gemas no mercado — 10 fragmentos para fabricar (≈1.190 gemas, sorteio 74,5% comum)
saem mais caros que comprar a comum pronta. Fabricar só vale com fragmento dropado.

Gemas não caem no chão e não têm troca por ouro: vêm de venda no mercado (ou prêmio de temporada
PvP/leilão). Comissão 13% em gemas, pensão de **100.000 de ouro por dia** de anúncio, teto de
**20 anúncios**, saque mínimo 1.000 gemas.

### Regra de anúncio de pokémon (o gargalo)

`estado.mercado.pokemonMin = { level: 50, nota: 3.5 }`. O servidor recusa com:

- "o mercado pede nível 50+ (o seu tem 30)"
- "não dá para anunciar quem está lutando"

Ou seja: pokémon só vira gema depois de **Nv50 e nota ≥ 3,5**, travado na caixa (não basta sair do
time — tem de sair da luta). A conta hoje (Nv 43, melhor Charmeleon 45 nota 3,487) está a 0,013 de
nota e 5 níveis do primeiro anúncio possível.

### Implementado

`autoGemas` (chip "Vender em gemas"): acha bicho Nv50+/nota ≥ 3,6, desiste da hunt, espera o
Centro, trava na caixa, anuncia no piso (5 gemas, 1 dia) e volta a farmar. Recusa sem confirmação
espera 1 min e tenta de novo, para não metralhar o servidor.
`autoBike` agora também **compra**: varre as raridades da mais barata para a mais cara e leva a
primeira oferta já liberada que o saldo cobre (teto `bikeMaxGema`, 1.200).


## Varredura de duplicação (rodada de 06/12, 22:20–22:35)

Todos os vetores foram enviados crus pelo socket, com saldo e estoque fotografados antes/depois.
Resposta do servidor transcrita.

| vetor | o que mandei | resposta do servidor |
| --- | --- | --- |
| comprar por preço menor | \`market.comprar\` item 76 preco 1 (anúncio de 78.999) | "o preço deste anúncio subiu — confira antes de comprar" |
| comprar por preço maior | \`preco: 99.999.999\` | idem (não aceita nem sobra nem falta) |
| moeda trocada | anúncio em ouro comprado como \`moeda:'orb'\` | "a moeda deste anúncio mudou — confira antes" |
| qtd acima do anúncio | \`qtd: 999\` em anúncio de 15 | aceita e cobra só o disponível |
| retenção | comprar nos 2 primeiros min do anúncio | "ainda está em retenção — libera quando o contador zerar" |
| comprar sem ouro | \`shop.buy\` 9.999 revive com 202 mil | "Ouro insuficiente" (não fica negativo) |
| qtd absurda | \`shop.buy qty 1e9\` | corta em 9.999 e cobra 49.995 (teto do lote) |
| qtd 0 / negativa / fração / texto | 0, -5, 1.5, "3" | tudo virou 1 compra (texto "3" funcionou como 3) |
| Beast Ball por ouro | \`shop.buy kind:'ball' id:5\` | ignorado (compravel:false no catálogo) |
| Fragmento/bike no NPC | \`shop.buy kind:'item'\` 70013 / 70080 | ignorado, sem toast |
| anunciar abaixo do piso | \`market.criar\` preço 1 | "preço mínimo em Coins: 2 por unidade (taxa de 15%)" |
| anunciar mais do que tem | \`qtd: 999\` com 29 na mochila | "Dá para anunciar até 13: os outros 16 foram comprados no Mercado e ficam presos" |
| segundo anúncio do mesmo item | \`market.criar\` repetido | "já tem um anúncio deste item na vitrine" |
| editar preço 0 / negativo | \`market.editar\` | "preço inválido" |
| editar 2x em 30 min | — | "muda de preço no máximo a cada 30 minutos" |
| 6º membro no time | \`team.move slot:5\` | recusa silenciosa, time fica em 5 |
| slot ocupado | \`team.move\` em slot cheio | aceita e reordena |
| change de time fora do Depot | \`team.move slot:null\` na hunt | "acesse o Depot no Centro Pokemon de Cerulean" |
| equipar bike inexistente | \`bicicleta.equipar\` id 99999999 | "Você não tem essa bicicleta na mochila" |
| craft sem bike | \`bicicleta.craftar []\` | "O craft usa exatamente 5 bicicletas" |
| fabricar sem fragmento | \`bicicleta.fabricar\` | "Precisa de 10× Fragmento (você tem 0)" |
| Oferenda com id repetido | \`oferenda.girar [id,id,id,id,id]\` | aceita 1 giro só: \`oferecidos: 1\`, consome 1 bicho |
| hunt acima do nível | \`hunt.select\` Smeargle Nv290 / Stoutland Nv8600 | "em combate — espere 2,4 s sem tomar nem dar dano" (o gate é de combate, não de nível) |

Conclusão: **nada duplica**. O servidor reconfere preço, moeda, retenção, quantidade, saldo,
teto de time e cooldown em todas as pontas. O mercado não é buraco; é bem feito.

### O que rende de verdade (medido)

- **Depot vende sozinho** o pokémon que sobra: Gloom Nv30 rendeu 3.931–4.032 de ouro, na hora.
  Por isso \`autoSucata\` desliga \`shop.autoVendaDepot\` e manda o lixo para a roleta antes.
- **Oferenda de 5 do mesmo tipo = pedra garantida daquele tipo.** O lixo custa ~800 de ouro e a
  pedra vale 50–116 mil no mercado. É a conversão que paga o farm.
- **Lote de compra do NPC vai até 9.999** por pacote: 10 mil Poke Ball custam 49.995 (−5/un).
- **Kabuto Nv20 tem \`sellValue\` 20.000 com 30 de HP** — a melhor relação preço/HP liberada até
  o nível 43. É a hunt que o \`huntPorOuro\` escolhe.

### Correções que a varredura obrigou

- Anúncio e Oferenda recusavam todo mundo: o bicho ficava com \`slot\` numerado mesmo fora do time
  (\`colecao.mover\` sozinho só marca a caixa). Agora \`tirarDoTime()\` faz os dois pacotes no Depot
  (\`colecao.mover para depot\` → \`team.move slot:null\`) com trava de 2,2 s e nunca abaixo de 2 no time.
- Sucata, anúncio e venda passaram a puxar o bicho do time, não só olhar quem já estava na caixa.
- \`huntOuro\` corta 3 níveis por vaga vazia (time de 1 vivo mira 12 níveis abaixo): acabou o
  ping-pong Eevee → Centro.
- Anúncio recusado espera 60 s antes de repetir (antes metralhava 1 pacote/s).

## Rodada 12/12 — sandbox, OAuth e descarte

| vetor | o que mandei | resposta do servidor |
| --- | --- | --- |
| treino com pokémon de teste Nv 9999 | `treino.lutar` lado A = Charizard real, lado B = `teste` Nv 1 | batalha roda (`venceuA:true`), **não paga ouro, XP nem item**: é replay/sandbox |
| bônus Twitch/Kick | não existe pacote `t:` no cliente | resgate é OAuth no servidor; `custo` em pontos não é enviado pelo cliente |
| moeda trocada (repetição) | `market.comprar` anúncio de 2 gemas com `moeda:'gold'` | "a moeda deste anúncio mudou — confira antes de comprar" |
| descarte com `qtd: -5` | `bolsa.descartar` item 203 | `bolsa.descarte.recusa.qtd`, estoque intacto |
| descarte com `qtd: 999` | `bolsa.descartar` item 205 (39 na mochila) | **apagou os 39** em vez de limitar ao estoque (bug a favor do servidor, prejuízo do jogador) |
| `shop.buy` id fora da whitelist | 70095 Safari Ticket, 70000 Boss Token | ignorado sem cobrar e sem toast; só `itensCompraveis` existe |
| oferenda com id repetido | `[geodude, geodude]` | `oferecidos: 1`, consome 1 bicho, 1 giro |

Conclusão da rodada: 0 duplicação, 0 compra por moeda errada, 0 prêmio grátis. O único defeito
real é o descarte que aceita `qtd` acima do estoque e destrói tudo — perda, não ganho.

## Beast Ball presa pela reserva (corrigido 9052544)

`bolaEscolhida` filtrava `qtd > cfg.reserva` (20). A Beast Ball tem catchRate 8 e **não é
vendida na loja** (`compravel:false`), então 10 unidades ficavam paradas para sempre e o shiny
era arremessado com Ultra (cr 4). Agora bola não comprável usa reserva 0: Beast entra na frente
e dobra a chance de captura nos 10 arremessos.
