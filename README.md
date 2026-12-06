# Xtream TV

Player Xtream Codes para TVs Samsung Tizen, rodando como módulo do [TizenBrew](https://github.com/reisxd/TizenBrew).
Feito para TVs antigas (Tizen 4 / 2018 em diante): o código é ES5 puro e roda no Chromium 56.

## O que faz

- Login Xtream Codes (servidor, usuário, senha), salvo só na TV
- **Ao vivo**, **Filmes** e **Séries** (temporadas e episódios)
- Guia "agora / depois" no ao vivo
- Favoritos (botão amarelo)
- Player HTML5 nativo, com hls.js como reserva
- Tela de diagnóstico (formatos suportados, teste de login http/https)

## Instalar

1. Na TV, abra o **TizenBrew**
2. **Module Manager** → **Add GitHub Module**
3. Digite `danilocecilia/xtream-tv`
4. Abra o **Xtream TV** na lista de módulos

## Controle

| Tecla | Ação |
|---|---|
| Setas | navegar |
| OK | abrir / tocar |
| ▲ no topo da lista | ir às abas |
| CH+ / CH− | pular página (lista) · trocar canal (player) |
| Amarelo | favoritar canal |
| Voltar | voltar / sair |

## Privacidade

O app só fala com o servidor IPTV configurado. Se o campo **Computador** estiver preenchido,
ele também envia um diagnóstico para esse endereço, com usuário e senha mascarados.
Deixe o campo vazio para desligar.

## Licenças

Código sob MIT. Inclui [hls.js](https://github.com/video-dev/hls.js) 0.14.17 (Apache-2.0) em `app/vendor/`.
