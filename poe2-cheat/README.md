# poe2-overlay

Auto-flask + HUD de zona para Path of Exile 2. Leitura por fora: sem memoria, sem injecao, sem DLL — funciona com o jogo original e sobrevive a patch.

## O que faz

| Recurso | Como |
|---|---|
| Auto-flask de vida/mana | Amostra a cor dos globos via captura de tela e aperta `1`/`2` abaixo do limiar |
| HUD de zona | Le `Client.txt` e mostra zona, tempo na zona, mortes, vida minima |
| Price-check | Copia o item sob o mouse e abre a busca no trade oficial |

## Instalar

```
pip install mss pynput
```

Jogo em **Janela / Janela sem borda** (fullscreen exclusivo quebra a captura e os atalhos).

## Usar

```
python poe2_overlay.py
```

1. Entre no jogo e va para uma area com o chao neutro.
2. Com o mouse **no centro do globo de vida**, aperte `F7`. Para calibrar a mana: mouse no globo azul, `Shift+F7`.
3. Confira a leitura: `python poe2_overlay.py --teste` mostra a porcentagem detectada sob o mouse (globo cheio ≈ 100%, vazio ≈ 0%).
4. Ajuste o gatilho: `--hp 45` (padrao 55), `--mana 20` (padrao 25); ou edite `poe2_config.json`.

## Atalhos

| Tecla | Acao |
|---|---|
| `F7` | calibra globo de vida |
| `Shift+F7` | calibra globo de mana |
| `F8` | liga/desliga auto-flask |
| `F9` | fecha (panic) |
| `F10` | price-check do item sob o mouse |

## Opcoes

```
--hp 55           limiar de vida em %
--mana 25         limiar de mana em %
--sem-mana        nao mexe no globo de mana
--sem-overlay     so auto-flask, sem HUD
--log CAMINHO     Client.txt manual
--calibrar hp|mana  grava o ponto sob o mouse e sai
--teste           imprime a leitura por 6s
```

## Limites reais

- Nao le memoria: sem wallhack, sem mostrar mods do waystone, sem mapa.
- Area muito vermelha atras do globo suja a leitura de vida; calibre com o painel de status aberto e o HUD deslocado, ou baixe `hp_raio` no config.
- Recalibre ao trocar resolucao, escala do Windows ou posicao do HUD.
- GGG nao tem anti-cheat que barre isso (nao e kernel AC como Vanguard); auto-flask continua sendo automacao, uso por conta e risco.

## Extra (nao incluido)

Auto-aim nao se aplica (o jogo e clique-para-mover). O ganho extra viria de macro de `Ctrl+clique` para stash, que e um script separado.
