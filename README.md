# GDP Info Editor

Editor visual para revisar y modificar los archivos de ayuda multidioma de juegos Pixi. Los cambios se guardan directamente en los JSON del juego.

## Requisitos

- Node.js 18 o posterior.
- Un juego Pixi con Vite instalado y archivos de idioma en `public/assets/languages`.

## Instalación

Desde la carpeta de este proyecto, crea el comando global:

```bash
npm link
```

En macOS, si al ejecutar `info-editor` aparece `zsh: permission denied: info-editor`, da permiso de ejecución al script y vuelve a crear el enlace:

```bash
chmod +x bin/info-editor.js
npm link
```

## Uso

Desde la carpeta del juego, ejecuta:

```bash
info-editor
```

También puedes indicar la ruta del juego y, opcionalmente, el idioma o puerto:

```bash
info-editor ../pixi/g### --lang esp --port 8090
```

El editor abre el navegador automáticamente. Usa `--no-open` para evitarlo y `info-editor --help` para ver las opciones. Al guardar, se actualizan los archivos existentes bajo `public/assets/languages/<idioma>/`, como `info/info.json` y `info/jackpotpages.json`.

Las rutas se toman de `public/assets/gameassets.json` del juego, con las keys `game_helppage_json` y `jackpot_helppage_json` (las mismas que usa el engine). Si el juego no define una key, ese archivo no aparece en el editor. Si no hay `gameassets.json`, se usan `info/info.json` e `info/jackpotpages.json`.
