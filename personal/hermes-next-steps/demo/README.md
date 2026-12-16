# Showcase

`showcase.html` is generated from the real `desktop/plugin.js`, not drawn by hand.

```bash
node demo/render.mjs
```

The shared stub in `tests/plugin-stub.mjs` writes tiny SDK and React stand-ins into a
temp directory and copies the renderer there as ESM. The renderer harness uses the
same stub. The script expands component trees for five states: plain
chips, the complete kit (heading, tags, subtitles, free-text row), multi-select,
answer fields and Proceed. The composer log under the frames comes from the stub's
`submit` calls, so it shows what a click would send.

No app, bundler or network is needed. Regenerate after a renderer change and use
the page for visual checks or captured frames. The generated HTML is disposable.
