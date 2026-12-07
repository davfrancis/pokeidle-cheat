# Pokéidle.io — AutoCatch / Idle Cheat

User script para o [pokeidle.io](https://pokeidle.io) que **libera o auto-catch de graça** (recurso pago/VIP do jogo), devolve sozinho pra hunt, liga poção/revive automáticos e mostra estatísticas da sessão.

Tudo roda **no seu navegador**. O script não manda nada pra servidor nenhum e não pede a sua senha: ele lê o WebSocket da própria aba e repete o pacote que o botão "arremessar" mandaria.

> O jogo continua decidindo tudo no servidor (queda, captura, shiny, drop, ouro). O script só acerta a **mira e o clique** — é automação, não duplicação de item.

---

## O que ele faz

| Recurso | Detalhe |
|---|---|
| **Auto-catch** | Arremessa sozinho nos pokémon caídos, em milissegundos |
| **Bola econômica / máxima** | Escolhe a bola pelo menor custo por captura (econômica) ou pela maior chance (máxima); shiny sempre leva a mais forte |
| **Chance real** | Mostra a chance de captura por arremesso que o servidor devolveu, e quanto falta para a próxima captura |
| **Auto-compra** | Compra bolas sozinho quando o estoque acaba, respeitando um mínimo de ouro |
| **Reserva de bolas** | Para de arremessar quando sobra só N da bola escolhida |
| **Shiny primeiro** | Prioriza qualquer shiny no chão e toca um alarme |
| **Só shiny** | Modo econômico: só gasta bola em shiny |
| **Respeitar teto de captura** | Ignora bichos acima do seu teto (aqueles com o aviso "captura até Nv X"), que sempre escapam |
| **Nível mínimo** | Ignora corpos abaixo do nível definido |
| **Bike auto** | Equipa sozinho a bike mais rápida que você tiver — velocidade de caminhada é buff do servidor, e a lendária dá **2,5x** |
| **Voltar à hunt** | Se você morrer ou a hunt ficar vazia, reentra sozinho |
| **Hunt auto** | Troca de hunt sozinho para o alvo que você digitar (ou para a mais forte que seu nível libera), na janela sem combate |
| **Centro auto** | Vai ao Centro organizar o time/curar quando precisa, pelo caminho grátis; desiste do combate (10% do XP do nível) só se ficar 9 s sem conseguir sair |
| **Passe diário** | Resgata a recompensa grátis do passe uma vez por dia (a partir do nível 10) |
| **Prey diário** | Usa a roletada grátis do dia e trava a espécie da sua hunt atual (bônus de dano/defesa/captura/spawn sorteado pelo servidor) |
| **Boss auto** | Liga a repetição de boss do servidor no boss mais acessível que você tiver entrada |
| **Poção / revive auto** | Liga as automações nativas do servidor |
| **Captura agressiva** | Arremessa em **todo** corpo caído, ignora o teto de corpos e usa sempre a bola mais forte, repondo o estoque sozinho |
| **Vender capturas** | Liga a venda automática no Depot (recurso do jogo) |
| **Trajetória auto** | Mantém os **5 mais fortes** no time, manda o resto pra venda, evolui quem já tem nível + pedra e repõe poção/revive |
| **Estatísticas** | Abates, capturas, falhas, shinies, bolas gastas, tamanho do time e tempo |
| **Log** | Histórico de arremessos, capturas e drops raros |

### O mapa do jogo (e onde o script entra)

Não existem "várias trilhas": há **uma trilha principal** e sistemas laterais que só servem para acelerá-la ou dar status.

**Trilha principal (PvE):**
1. Escolhe o inicial (fica travado na conta, não dá pra vender).
2. Mata na hunt mais forte que seu nível libera. XP do abate cresce **com o quadrado do nível** e ouro com a potência 0,6 — subir de hunt é sempre muito melhor que farmar embaixo.
3. Captura os caídos, fica com os 5 de maior **poder** (`nível × 10 × stats`) e vende o resto. A partir do **nível 50** dá pra vender Pokémon no Market (nota ≥ 3,5). Capturar é lento no começo: o servidor aceita **um arremesso por corpo** e a chance cai no piso (~0,3% com Poke Ball, ~1,2% com Ultra numa espécie comum de Nv10). Por isso o script, enquanto o time tem menos de 5, prioriza a **hunt mais fácil** (preço de NPC baixo) e só depois sobe pra mais forte.
4. Evolui quando chega no nível da espécie **e** tem a pedra certa (Caterpie→Metapod Nv10 com Cocoon Stone; Charmander→Charmeleon Nv40 com Fire Stone; etc.).
5. **Nível 150** libera Ginásio e PvP. Ginásio dá buff passivo de +5/+10/+25% (3º/2º/1º lugar) e PvP dá diamante. É o endgame.

**Sistemas laterais:** Passe e Prey (recompensa diária), Boss (drop rotativo de TM/mega/ticket), Torre (100 andares, token por 10; chefe a cada 10 dropa fragmento de TM AoE/mega, Safari e Mystic Ticket; ranking semanal até 50 diamantes), Safari (ticket), Guild, Market/RMT, breeding, shiny/colecionismo, refino e mega.

**"Qual Pokémon comprar?"** Antes do nível 50 você **não compra** — captura. Depois do 50 o Market abre e aí dá pra comprar espécie/IV bons em vez de depender de sorte; o critério continua **poder e nota**, nunca o nome.

**O que o script automatiza dessa trilha:** arremesso, troca pra hunt mais forte, revive/poção, cura no Centro, venda do excesso, montagem do time e evolução. Os marcos (50/100/150) aparecem no log.

### Por que o bicho desmaia (e o que o script faz)

O jogo funciona assim, e está no manual dele (Wiki → *Desmaiar e curar*):

- **Só um luta por vez, o ativo.** Quando ele cai, o próximo de pé entra sozinho — e é por isso que um time com quatro nível 10 "desmaia toda hora": o ativo cai, os quatro seguintes caem em dois golpes cada.
- **Se o time inteiro cai**, a hunt é suspensa, você vai parar na praça do Centro e perde **10% do XP do nível atual**. Não é só o tempo perdido: é XP queimado.
- **Revive comum levanta com 10% do HP** e o bicho cai de novo; **Max Revive levanta cheio**.
- **Poção cura valor fixo** (Golden é a única por porcentagem). Com vida alta, poção pequena enche pouco.

O que o script faz contra isso:

- mantém as automações de poção e revive **ligadas**, com limiar **90%** (o manual recomenda 50–100% em hunt acima do seu nível);
- compra **Max Revive** em vez de Revive quando o time passa de 250 de vida;
- **põe o mais forte na frente** (`team.active`) no Centro sempre que o ativo está abaixo de 85% do poder do melhor — sem isso o jogo deixa o último capturado na frente e ele morre em dois golpes;
- **troca o peso morto do time**: quem está abaixo de metade do 2º melhor vai pro Depot, mesmo sendo potência 4, e quem chega ocupa a vaga. Um Metapod de poder 6 não fica mais na equipe só por ter potência alta;
- **não volta pra hunt com o time no chão** (a onda nasce vazia e o retorno vira loop) — espera a cura do Centro;
- se cai o time inteiro, conta como duas mortes e **desce um degrau de hunt** por 3 minutos, em vez de insistir na parede. Desistir pra ir ao Centro **não** conta: o jogo manda o mesmo evento de equipe derrotada, e o script separa os dois casos pelo horário.

Medido depois da correção, no nível 22–25, hunt de grama: **17 minutos seguidos sem uma única queda de time**, com o HP do ativo sempre acima de 80% e o ouro ainda no positivo. Antes disso eram ~4 quedas a cada 8 minutos, quase todas provocadas pela própria ida ao Centro.

### Vale a pena evoluir?

Sim, quando a espécie presta: a evolução garante **no mínimo +0,1 de nota** (piso aplicado no jogo) e troca a base por uma melhor, mantendo nível, qualidade e potência. O custo é 1 pedra do tipo da espécie — drop raro, mas a **Oferenda** resolve.

### Como conseguir pedra de graça (Oferenda)

A Oferenda fica na **mochila → Oferenda**: você entrega até 5 pokémon do Depot e concorre a uma pedra **do tipo deles**. A conta é direta:

- 5 do mesmo tipo = **100%** daquela pedra;
- 3 de fogo + 2 de água = 60% fogo / 40% água;
- 4 ofertados = 20% de sair vazio.

`FIRE → Fire Stone`, `FLYING → Feather Stone`, `NORMAL → Sun Stone`, `BUG → Cocoon Stone` etc. Pokémon **do time não podem ser ofertados** (só do Depot). Shiny, potência 5, com item ou refinado ficam fora da oferta automática.

O script faz isso sozinho: guarda a sobra de fogo (para o Charmander), junta 5, vai ao Centro e gira. Ele só gasta sobra descartável — nunca inicial, shiny, potência ≥4 ou nota alta.

### Pedra é mais barata no mercado do que caçando

O jogo **não vende pedra no NPC** (nem a Fire Stone): pedra só cai de drop, Oferenda ou mercado de jogadores. No mercado de itens, Fire Stone gira em torno de **90.000** — caro, mas menos que as ~400 bolas necessárias para juntar 5 de fogo na Oferenda.

Por isso a ordem é: **ouro primeiro, Oferenda depois**. O script só compra com 25.000 de reserva e a ≤ 6 níveis da evolução, então não trava a conta. O farm de uma hunt de vantagem de tipo paga as bolas e ainda sobra ouro; em ~20 minutos no nível 20–25 dá para bancar a pedra.

### Potência e nota: onde está o prêmio

- **Potência 5 = +100% de stats** (`POTENCIA_MAX`), potência 4 = +25%. É o único multiplicador grande fora de evolução e é sorteado na captura.
- **Nota** vem dos IVs; nota ≥ 3,5 é o mínimo para vender no mercado (que exige nível 50).
- Captura em volume é o único jeito de achar potência alta e nota boa: é por isso que o farm usa Ultra e não respeita teto.

### O que ele **não** faz

- Não dá ouro, gema ou pokémon infinito (o progresso é do servidor).
- Não altera a chance de captura nem força shiny.
- **Não acelera o passo do herói por conta própria**: o passo vem do servidor (heroi `ms` no pacote `campo`). Quem acelera é a **bike**, que é buff do servidor — o script só equipa a melhor que você tiver.
- **Não escolhe a hunt ignorando o servidor**: a troca usa o mesmo `hunt.select` do mapa e precisa da janela sem combate.
- Não funciona com a aba fechada (o jogo também não funciona assim).

---

## Instalação

### Opção A — Tampermonkey / Violentmonkey (recomendado)

1. Instale o **Tampermonkey** (Chrome, Edge, Firefox, Opera) ou o **Violentmonkey**.
   - No celular, use um navegador com suporte a extensões (ex.: Kiwi Browser).
2. Clique no ícone da extensão → **Criar novo script**.
3. Apague o conteúdo de exemplo e cole **todo** o conteúdo de `pokeidle-autocatch.user.js`.
4. `Ctrl+S` para salvar.
5. Abra `https://pokeidle.io/app` e faça login. O painel aparece no canto inferior direito.

Confira se a extensão está com permissão para rodar em `pokeidle.io` (alguns modos de "acesso ao site" precisam estar em *Site* ou *Todos os sites*).

### Opção B — console do navegador (sem extensão)

1. Abra `https://pokeidle.io/app` e faça login.
2. Abra o DevTools (`F12`) → aba **Console**.
3. Abra `pokeidle-autocatch.user.js`, selecione tudo (`Ctrl+A`), copie e cole no console, `Enter`.

Nesse modo o script não pega o WebSocket (ele já estava aberto) e cai no **modo DOM**: ele clica nas linhas de pokémon caído a cada ~260 ms. Ele arremessa, mas sem o estado do jogo não tem poção, troca de time, Centro nem venda automática — então, se puder, recarregue a página e cole **antes** de entrar na conta (é o login que abre o WebSocket, e é aí que o script consegue se pendurar nele).

### O painel sumiu ou ficou em "aguardando login"

Duas coisas diferentes, as duas com conserto:

- **Painel sumiu da tela**: se o jogo limpar a página ou você diminuir a janela, o painel volta sozinho (o script confere a cada 1,5 s e reposiciona pra dentro da tela). Se ele estiver **minimizado**, é só clicar no `—` do topo — o estado minimizado fica salvo entre sessões.
- **Ficou "aguardando login" / "modo DOM"**: o script foi injetado depois do login e perdeu o WebSocket. Recarregue a página e cole/reinjete o script **na tela de login**, antes de clicar em entrar. Depois disso o log mostra "No jogo" e o painel passa a comandar poção, time e Centro.

Toda recarga da página (update do jogo, queda de conexão, `F5`) mata o script. Com Tampermonkey (Opção A) isso deixa de existir: ele reinjeta sozinho em toda carga.

---

## Uso

- **Auto-catch** já vem ligado. Desligue no interruptor grande quando quiser jogar na mão.
- **Bola econômica** (padrão) escolhe a bola com melhor relação preço/chance — normalmente a Poke Ball. **Bola máxima** gasta a bola mais forte que você tem (Great/Super/Ultra) e captura mais rápido porém mais caro. Clique numa bola específica para fixar. Shiny sempre leva a mais forte que couber na reserva. Com **Captura agressiva** ligada, a regra é outra: usa a bola mais forte enquanto o ouro estiver em **≥ 25.000** ou enquanto o estoque dela passar de 4× a reserva (bola já comprada tem que ser usada); abaixo disso cai para a de menor custo por captura — assim a pedra de 90k não vira fumaça.
- **Auto-compra** (padrão ligado) compra a bola mais barata quando o estoque acaba, até 40 unidades e sem descer do mínimo de ouro. Desligue se quiser controlar o gasto na mão.
- **Chance real**: o servidor manda a chance exata em cada arremesso (ex.: `0,37%`). O painel calibra por espécie e mostra a estimativa na bola e no alvo — a maioria das capturas comuns fica no piso de **0,3%**, então 1 captura a cada ~270 corpos é normal, não é bug.
- **Cada corpo aceita só UM arremesso.** Depois do arremesso o bicho foge (ou você captura), mesmo que o corpo continue desenhado por 30 s. O cheat marca o corpo como usado e nunca desperdiça bola re-arremessando no mesmo.
- **Reserva**: com 5, o script para quando restam 5 da bola escolhida — útil pra não ficar sem Ultra Ball no meio da hunt.
- **Ritmo**: 220–260 ms é bom. Abaixo de 180 ms consome bola à toa, porque o arremesso só sai quando existe corpo novo.
- **Só shiny / Nível mín.**: filtros pra farmar evento ou poupar bola.
- **Respeitar teto** (ligado): pula pokémon acima do seu limite de captura, que o jogo marca com "captura até Nv X". Sem isso você queima bola em bicho que nunca entra. Desligue se estiver caçando em hunt com teto alto liberado.
- **Bike auto** (ligado) equipa a bike de maior velocidade que você possuir. Comum/Incomum/Rara/Mítica/Lendária dão 1x/1,2x/1,6x/2x/2,5x. Se a conta ainda não tem bike, o botão não faz nada até você fabricar uma (Bicicleta na bancada de TM).
- **Som**: alarme de shiny e de drop raro (Boss Token, pedra, disco de TM, fragmento etc.).
- **Hunt auto**: digite o slug da hunt (ex.: `weedle`) ou clique em **Melhor** pra pegar a hunt mais forte que seu nível libera. O servidor só aceita a troca no intervalo sem combate por alguns segundos; fora disso ele ignora em silêncio, então o script tenta de novo a cada ~0,5 s até a troca entrar. Depois de trocar ele espera 15 s antes de tentar outra.
- **Centro auto** (ligado): vai ao Centro quando há vaga/troca/lote pra resolver e cura de graça quando precisa. Usa `centro.ir` (grátis) e só desiste do combate se ficar 9 s bloqueado — porque o jogo demora ~3 s sem dano pra liberar a porta.
- **Passe diário**: tenta resgatar a recompensa grátis assim que você loga — só vale do nível 10 em diante.
- **Prey diário**: assim que loga, usa a roletada grátis do dia e trava a espécie da hunt atual. O bônus (dano/defesa/captura/spawn) e as estrelas são sorteados pelo servidor; o script só escolhe a espécie. O dia do prey vira às 18h (horário de Brasília).
- **Boss auto**: liga o `boss.auto` do servidor no boss de menor nível que você já tem a entrada (token). Desligar o chip manda `boss.auto: false` de volta. Se você não tem token de nenhum boss liberado, ele não faz nada.
- **Alt+K** esconde/mostra o painel. O cabeçalho arrasta o painel; o `—` minimiza.

Configuração e posição do painel ficam no `localStorage` (`pokeidle-cheat:cfg:v1` e `pokeidle-cheat:pos:v1`). Para resetar, remova essas chaves.

### Se você é VIP

O script detecta a loja VIP e **desliga o auto-bola nativo** ao entrar, senão os dois arremessariam juntos e você gastaria bola em dobro. Se desligar o cheat, o auto-bola nativo continua desligado — religue no painel do jogo (ícone de raio) se quiser.

### Vender capturas

Com a trajetória ligada, **quem vende é o script**: ele manda o pokémon para o Depot e usa `shop.sellPokemon`, mantendo uma reserva (`manterReserva`, padrão 3) e sem tocar no que serve de pedra. A venda nativa do servidor (`shop.autoVendaDepot`) fica **desligada** nesse modo, porque ela atropelaria a sobra que vira Oferenda. As regras de proteção são as mesmas da trajetória: inicial, shiny, potência ≥4, item equipado e nota alta não saem.

### Trajetória auto

Liga o pacote inteiro: farm agressivo, time automático, evolução, venda da sucata e reposição de consumíveis. Regras:

- **Nunca** vende inicial, shiny, potência 4/5 ou nota ≥ 6 (ajuste em `protegerNota`).
- Troca de time tem regra própria, mais frouxa que a da venda: quem está abaixo de **metade do 2º melhor** do time sai — inclusive potência 4, que é protegido da venda mas pode ir pro Depot. Potência 5, inicial, shiny e item equipado nunca saem.
- Fora isso, só troca alguém do time se o reserva for **30% mais forte**, pra não ficar em loop de troca.
- **"Time ruim" compara com o 2º melhor, não com o melhor.** O inicial é 3× o resto; medindo pelo melhor, o time inteiro ficaria "ruim" pra sempre (caça fácil eterna e troca sem fim).
- Evolui só quem está no time/conta com **nível e pedra** na mochila.
- Guarda a sobra do tipo da pedra e gira a **Oferenda** de 5 em 5 até conseguir a pedra da evolução pendente.
- **Pedra por ouro**: se alguém do time está a ≤ 6 níveis de evoluir e a pedra falta, ele compra a mais barata no mercado de itens (guardando 25.000). A Oferenda fica como plano B para quando não há listagem barata.
- Poção: escolhe a **mais barata que cobre o buraco do limiar** (ou 1,2× a maior porrada vista) e sobe o limiar do servidor para **90%** quando a porrada passa de 4% da vida, 82% quando é leve. Encher 456 de vida com frasco de 60 desperdiça; frasco menor que o buraco faz curar no golpe seguinte e vira esteira de poção. Revive fica com Revive simples e vira **Max Revive** quando a vida do time passa de 250 — Revive comum levanta com 10% do HP, cai no golpe seguinte e queima o estoque inteiro.
- Compra poção e revive mantendo uma reserva de **20.000** de ouro (`ouroMinimo`) — poção vale mais que bola, porque sem ela o charmander desmaia e o farm para.
- Bola: com **40.000** de ouro ou mais usa a Ultra; abaixo disso volta pra melhor preço por ponto de `catchRate` (Ultra custa 32,5 de ouro por ponto, Poke custa 5).
- **O mais forte fica na frente.** O jogo coloca quem chega na primeira vaga livre (slot 0) e é ele que leva as porradas, mesmo sendo nível 10. O script manda `team.active` no Centro sempre que o ativo está abaixo de 85% do poder do melhor do time, antes de sair.
- Liga a **captura agressiva**: todo corpo levado, sem teto, sempre na bola mais forte, com estoque reposto.
- **Hunt por tipo**: prefere a hunt em que o time bate 2x (fogo → grama/bug), porque metade do HP efetivo é o que mais rende corpo por minuto — e corpo é arremesso. `bulbasaur` (grama, nível 20) é o ponto doce perto do nível 20.
- **Time fraco mede o time, não o espaço**: com pena abaixo de metade do 2º melhor, ele continua capturando e trocando, mesmo com o time cheio.
- Se mesmo assim não houver troca possível, ele **não fica preso no Centro**: depois de 25 s com nada mudando, volta pra hunt e segue capturando.
- Sucata: **acumula no Depot** (que não tem limite) e vende em bloco quando passa da reserva com folga (+3). Cada ida ao Centro pode custar 10% do XP do nível, então não vale ir só pra vender um bicho.
- **Centro pelo caminho grátis**: tenta `centro.ir` (grátis, libera ~3 s depois do último dano) e só usa `centro.desistir` (cobra 10% do XP) se ficar 9 s sem conseguir sair. O desistir não conta como morte e não derruba a hunt.

---

## É pay-to-win?

**Parcialmente — é "pay-to-go-faster", não "pay-to-win" duro.** Tudo que é mecânico dá pra alcançar de graça, mas algumas coisas são só com diamante:

| Item | Preço | Peso real |
|---|---|---|
| VIP (auto-catch + **+50% XP** + outfit/emoji) | 10 diamantes/30d (~R$ 4,40) | Conforto + velocidade; o +50% empilha com boost |
| Capture Boost (2x chance) | 6 diamantes/h (~R$ 2,64/h) | Alto — dobra captura |
| Beast Ball (8x a Poke) | 10 diamantes/500 (~R$ 4,40) | Alto no early, vira troco depois |
| Exp. Share | 50 diamantes (~R$ 22) | Alto — divide XP com o time |
| Boost dos Atrasados (500x XP até Nv 3000) | até 1.000 diamantes (~R$ 440) | **O mais pay-to-win**: pula a curva inteira |

Diamante é 44 centavos na pior faixa e cai para 34 no pacote de 2.000. O jogo também tem diamante grátis em PvP/eventos, mas só depois do nível 150. Ou seja: quem paga sobe **muito** mais rápido no começo; quem não paga chega no mesmo lugar, só demora. As vantagens "de graça" que este script devolve (auto-catch, revive, poção, retorno, venda) valem ~R$ 4,40/mês de VIP mais o auto-catch nativo.

---

## Como funciona por dentro

1. No `document-start`, o script embrulha `window.WebSocket` e guarda a instância do jogo.
2. Ele lê (sem modificar) as mensagens `welcome`, `estado`, `campo` e `batalha`.
3. Dos pacotes `campo` ele monta a lista de corpos no chão: `{slot, nome, nível, shiny}`.
4. A cada 450 ms, se houver corpo novo (ainda não arremessado) e bola acima da reserva, envia:

```json
{ "t": "ball.throw", "ballId": 4, "slot": 7 }
```

5. O resultado vem em `batalha` (`k: "bola"`). Sucesso remove o corpo; falha também (`fugiu`), então cada corpo rende **um** arremesso.

Extras usam os mesmos pacotes da interface:

```json
{ "t": "hunt.select", "slug": "weedle" }
{ "t": "centro.ir" } / { "t": "centro.curar" }
{ "t": "passe.resgatar" }
{ "t": "prey.roletar", "cartela": 0, "categoria": "tudo", "dia": "AAAA-MM-DD", "n": 1 }
{ "t": "prey.escolher", "cartela": 0, "dia": "AAAA-MM-DD", "pk": 16 }
{ "t": "boss.auto", "ativo": true, "key": "..." }
{ "t": "team.move", "pokemonId": 123, "slot": 0 }   // slot null tira do time
{ "t": "pokemon.evoluir", "pokemonId": 123, "alvoId": 11 }
{ "t": "shop.sellPokemon", "pokemonId": 456 }       // só com o Pokémon fora do time
{ "t": "shop.buy", "kind": "item", "id": 205, "qty": 5 }
{ "t": "market.item", "itemId": 53, "moeda": "gold" }              // listagens de pedra
{ "t": "market.comprar", "id": 2770410, "qtd": 1, "preco": 90000, "moeda": "gold" }
```

É o mesmo pacote do clique manual em `#caidos-lista`, por isso o servidor aceita sem diferença.

---

## Aviso

Automação é permitida pelos Termos do Pokéidle (seção 5), desde que respeite os limites normais do jogo. O script só acelera o clique e não sobrecarrega o servidor. Ainda assim, use por sua conta e risco: o jogo não é oficial e pode mudar o protocolo a qualquer atualização.

Se o jogo atualizar e algo parar de funcionar, o lugar de ajustar é a função `lerCampo` (formato dos mobs) e `lerEvento` (eventos de bola/captura).

Licença: MIT. Faça o que quiser, menos vender como seu.
