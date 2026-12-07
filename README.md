# Xtream TV

**English** · [Português](#português)

An Xtream Codes IPTV player (live TV, movies, series) for Samsung Tizen TVs. It runs as a
[TizenBrew](https://github.com/reisxd/TizenBrew) module or as a standalone signed `.wgt`.
It's built for older TVs (Tizen 4 / 2018 and newer): the code is plain ES5 and runs on Chromium 56.
It was tested on a 2018 Samsung UN50NU7100. The app's interface is in Portuguese.

## Features

- Xtream Codes login (server, username, password), stored only on the TV
- **Live**, **Movies** and **Series** (seasons and episodes), with movie and series posters in a 5-per-row grid
- **Search by name** across live channels, movies and series, from *Buscar por nome* at the top of the categories (the index is cached on the TV for 12 h)
- **Continue watching**: resume where you left off, or start over from the beginning
- **Audio and subtitle selection** through Samsung's AVPlay player, which remembers your preferred languages
- Live TV "now / next" guide and favorites (yellow button)
- HTML5 player fallback with hls.js, and a diagnostics screen (supported formats, http/https login test)

## Install

**TizenBrew (easiest)**
1. On the TV, open **TizenBrew**
2. **Module Manager** → **Add GitHub Module**
3. Type `danilocecilia/xtream-tv`
4. Open **Xtream TV** from the module list

**Standalone `.wgt`** (its own icon on the TV, no TizenBrew needed): build it with `python3 tizen/build.py`, which
needs Tizen Studio and a signing certificate. Install it with `python3 tizen/install.py <TV IP>` while the TV's
Developer Mode Host PC IP points at your computer.

## Remote

| Key | Action |
|---|---|
| Arrows | navigate |
| OK | open / play · in the player (movies/series): audio, subtitles, restart |
| ▲ at the top of the list | go to the tabs · in *Buscar por nome*, open the search field |
| CH+ / CH− | page through the list · change channel (player) |
| ← / → in the player | rewind 10 s / forward 30 s |
| Yellow | favorite a channel |
| Back | back / exit |

## Extras in this repo

- `autostart/`: an on-boot service that opens the [Free My TV](https://github.com/danilocecilia/free-my-tv)
  launcher when the TV turns on, and brings it back after you close Netflix, YouTube, Prime Video and similar apps.
  It needs a Samsung Partner certificate, which `tools/samsung-cert.js` helps create.
- `netflix-shortcut/`: opens Netflix through the TV's DIAL server. On 2017–2018 TVs, launching Netflix from another
  app leaves it on a black screen, and DIAL avoids that.

## Privacy

The app only talks to the IPTV server you configure, plus a computer for diagnostics. That computer is the
**Computador** field in setup (`192.168.86.47:8080` by default, the author's development machine on their home
network). Diagnostics mask your username and password. Clear the field to turn diagnostics off.

## Licenses

The code is MIT-licensed. It includes [hls.js](https://github.com/video-dev/hls.js) 0.14.17 (Apache-2.0) in `app/vendor/`.

---

## Português

Player Xtream Codes (ao vivo, filmes e séries) para TVs Samsung Tizen. Roda como módulo do
[TizenBrew](https://github.com/reisxd/TizenBrew) ou como `.wgt` assinado e independente.
É feito para TVs antigas (Tizen 4 / 2018 em diante): o código é ES5 puro e roda no Chromium 56.
Testado numa Samsung UN50NU7100 de 2018.

### O que faz

- Login Xtream Codes (servidor, usuário, senha), salvo só na TV
- **Ao vivo**, **Filmes** e **Séries** (temporadas e episódios), com pôsteres de filmes e séries em grade de 5 por linha
- **Busca por nome** em canais, filmes e séries, em *Buscar por nome* no topo das categorias (o índice fica guardado na TV por 12 h)
- **Continuar assistindo**: retoma de onde parou ou começa do início
- **Escolha de áudio e legenda** pelo player AVPlay da Samsung, que lembra os idiomas preferidos
- Guia "agora / depois" no ao vivo e favoritos (botão amarelo)
- Player HTML5 com hls.js como reserva e tela de diagnóstico (formatos suportados, teste de login http/https)

### Instalar

**TizenBrew (mais fácil)**
1. Na TV, abra o **TizenBrew**
2. **Module Manager** → **Add GitHub Module**
3. Digite `danilocecilia/xtream-tv`
4. Abra o **Xtream TV** na lista de módulos

**`.wgt` independente** (ícone próprio na TV, sem TizenBrew): gere com `python3 tizen/build.py`, que precisa do
Tizen Studio e de um certificado de assinatura. Instale com `python3 tizen/install.py <IP da TV>`, com o Host PC IP
do Developer Mode da TV apontando para o seu computador.

### Controle

| Tecla | Ação |
|---|---|
| Setas | navegar |
| OK | abrir / tocar · no player (filmes/séries): áudio, legendas, recomeçar |
| ▲ no topo da lista | ir às abas · em *Buscar por nome*, abrir o campo de busca |
| CH+ / CH− | pular página (lista) · trocar canal (player) |
| ← / → no player | voltar 10 s / avançar 30 s |
| Amarelo | favoritar canal |
| Voltar | voltar / sair |

### Extras neste repositório

- `autostart/`: um serviço que roda quando a TV liga e abre o launcher
  [Free My TV](https://github.com/danilocecilia/free-my-tv). Ele também volta para o Free My TV quando você fecha
  Netflix, YouTube, Prime Video e apps parecidos. Precisa de um certificado Samsung Partner, que o
  `tools/samsung-cert.js` ajuda a gerar.
- `netflix-shortcut/`: abre a Netflix pelo servidor DIAL da TV. Em TVs de 2017–2018, abrir a Netflix a partir de
  outro app deixa a tela preta, e o DIAL evita isso.

### Privacidade

O app só fala com o servidor IPTV configurado e com um computador de diagnóstico. Esse computador é o campo
**Computador** da configuração (vem com `192.168.86.47:8080`, a máquina de desenvolvimento do autor na rede de casa).
O diagnóstico mascara usuário e senha. Deixe o campo vazio para desligar o diagnóstico.

### Licenças

O código é MIT. Inclui [hls.js](https://github.com/video-dev/hls.js) 0.14.17 (Apache-2.0) em `app/vendor/`.
