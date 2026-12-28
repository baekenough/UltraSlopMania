# Third-party notices

Everything in this folder comes from the projects below. The full licence texts are in the `LICENSE.txt` next to each component.

| Component | Version | Files | Licence | Source |
|---|---|---|---|---|
| Pretendard | 1.3.9 | `pretendard/PretendardVariable.woff2` (unmodified), `pretendard/metrics.mjs` (widths read from it) | OFL-1.1, Reserved Font Name "Pretendard" | https://github.com/orioncactus/pretendard |
| Lucide (`lucide-static`) | 1.96.0 | `lucide/icons.mjs` (127 icons, converted) | ISC; icons derived from Feather: MIT | https://github.com/lucide-icons/lucide |
| PptxGenJS | 4.0.1 | `pptxgenjs/pptxgen.mjs` | MIT | https://github.com/gitbrent/PptxGenJS |

According to its README, Pretendard is based on Inter (https://github.com/rsms/inter), Source Han Sans (https://github.com/adobe-fonts/source-han-sans) and M PLUS 1p (https://github.com/coz-m/MPLUS_FONTS).

Bundled inside `pptxgenjs/pptxgen.mjs`:

| Component | Version | Licence | Source |
|---|---|---|---|
| JSZip | 3.10.2 | MIT (chosen from "MIT or GPL-3.0-or-later") | https://github.com/Stuk/jszip |
| pako | 1.0.11 | MIT, and Zlib for `lib/zlib` | https://github.com/nodeca/pako |
| lie | 3.3.0 | MIT | https://github.com/calvinmetcalf/lie |
| immediate | 3.0.6 | MIT | https://github.com/calvinmetcalf/immediate |
| setimmediate | 1.0.5 | MIT | https://github.com/YuzuJS/setImmediate |
| tslib helper functions (compiled into PptxGenJS) | not stated upstream | 0BSD | https://github.com/microsoft/tslib |
| esbuild runtime helpers | 0.28.2 | MIT | https://github.com/evanw/esbuild |

A deck exported as HTML embeds the unmodified Pretendard font file.

## How the files were generated

Generated on 2026-12-28 from the npm packages `pretendard@1.3.9`, `lucide-static@1.96.0`, `pptxgenjs@4.0.1` (with `jszip@3.10.2`), using `fontkit`, `svgpath` and `esbuild@0.28.2`. None of the tools is needed at run time.

**pretendard/PretendardVariable.woff2** is a byte copy of `dist/web/variable/woff2/PretendardVariable.woff2`.
SHA-256 `9599f12fd42fc0bce1cd50b47a0c022e108d7aa64dd0d1bb0ed44f3282d900b4`.
Do not subset or alter it under this name: the OFL reserves the font name.

**pretendard/metrics.mjs**: for each weight 500, 700 and 800, `fontkit.openSync(woff2).getVariation({ wght })`, then the rounded `glyphForCodePoint(c).advanceWidth` of every code point in the cmap except control characters. Neighbouring code points with equal width form one run. U+00AD is set to 0, because browsers do not draw it. `ascent` and `descent` come from `hhea`, `capHeight` from `OS/2`.

**lucide/icons.mjs**: the names in section 6 of the interface contract, sorted. In each `icons/<name>.svg`:

1. Turn `circle`, `ellipse`, `rect` (with corner radius), `line`, `polyline` and `polygon` into path data.
2. Run `svgpath(d).abs().unshort().unarc()`, then H and V to L, Q to C.
3. Round to 3 decimals and join all tokens with single spaces.
4. After each circle with `fill="currentColor"` (bike, palette) add `M cx cy L cx+0.01 cy`, so that the dot stays solid although icons are drawn without a fill.

**pptxgenjs/pptxgen.mjs**: not minified, made with

```js
await esbuild.build({
  entryPoints: ['pptxgenjs'], outfile: 'pptxgen.mjs', bundle: true, format: 'esm',
  platform: 'node', target: 'node20', legalComments: 'inline', charset: 'utf8',
  banner: { js: '// one-line origin comment' },
  plugins: [{ name: 'native-stream', setup(b) {
    b.onResolve({ filter: /^readable-stream$/ }, () => ({ path: 'readable-stream', namespace: 'ns' }));
    b.onLoad({ filter: /.*/, namespace: 'ns' }, () => ({ contents: "export { Readable } from 'node:stream';" }));
  } }]
});
```

The plugin replaces JSZip's `readable-stream` dependency by Node's own stream module. The only imports left are `node:stream`, `node:fs` and `node:https`.
`https` and `image-size`, which PptxGenJS lists as dependencies, are not used by its code and are not included.
