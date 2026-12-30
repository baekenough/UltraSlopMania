# Third-party notices

This repository is under the MIT licence in [LICENSE](./LICENSE), Copyright (c) 2026 baekenough.
That licence does not cover the parts named in this file. They come from other projects and keep their own terms.

Commits up to and including 9ca934b still contain the development harness (oh-my-customcode, PolyForm Noncommercial License 1.0.0) and other third-party files, and the terms for all of those commits are in the [THIRD_PARTY_NOTICES.md of commit 9ca934b](https://github.com/baekenough/UltraSlopMania/blob/9ca934b4f5978acb1356b05927a918bdbfbbc10b/THIRD_PARTY_NOTICES.md).
Commits from 1777ee8 up to and including 21c6f29 also contain copies or translations of official Claude Code documentation by Anthropic in `guides/claude-code/`; the rights to these texts remain with Anthropic, and the MIT licence does not cover them.

## Code and font shipped with UltraAISlide

The skill folder `projects/UltraAISlide/skills/ultra-ai-slide/` contains Pretendard, Lucide icons and PptxGenJS with its bundled libraries.
Versions, sources and licences are listed in [vendor/THIRD_PARTY_NOTICES.md](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/THIRD_PARTY_NOTICES.md). The full licence texts are next to the components:

- [vendor/pretendard/LICENSE.txt](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/pretendard/LICENSE.txt)
- [vendor/lucide/LICENSE.txt](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/lucide/LICENSE.txt)
- [vendor/pptxgenjs/LICENSE.txt](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/pptxgenjs/LICENSE.txt)

## Packages, forms, definitions and font of UltraAIDocMaker

The skill `projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/` does not carry these packages.
Its `setup` command downloads them from the npm registry after the user agrees, without optional packages:

- [kordoc](https://github.com/chrisryugj/kordoc) 4.26.30, MIT. It contains parts under Apache-2.0, named in its `NOTICE` and `THIRD_PARTY` files.
- [@rhwp/core](https://github.com/edwardkim/rhwp) 0.9.3, MIT
- [docx](https://github.com/dolanmiu/docx) 9.22.0, MIT
- [jszip](https://github.com/Stuk/jszip) 3.10.2, used under MIT (offered under MIT or GPL-3.0)
- [@xmldom/xmldom](https://github.com/xmldom/xmldom) 0.9.12, MIT

Further packages that these need are listed with their licences in [package-lock.json](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/runtime/package-lock.json).

The published forms in `data/files/` of the skill are statutory annexes under Article 7 of the Korean Copyright Act.
In the 26 shipped forms we emptied the author and last-saved-by properties and leftover paths of user folders; the text and look of the forms are unchanged.
The hash of each published original is kept as `originalSha256` in [forms.ndjson](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/data/forms.ndjson).
Institution, source, basis and date of each are in the notices:

- [part-a.md](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/data/files/notices/part-a.md)
- [part-b.md](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/data/files/notices/part-b.md)
- [part-c.md](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/data/files/notices/part-c.md)

Some test fixtures are statutory forms of the same kind, or such forms filled with fictional entries.
Their official addresses are in [tests/forms/fixtures/SOURCES.md](./projects/UltraAIDocMaker/tests/forms/fixtures/SOURCES.md) and [tests/docx/fixtures/SOURCES.md](./projects/UltraAIDocMaker/tests/docx/fixtures/SOURCES.md).
We converted the four `licbyl-*` forms from HWP to HWPX with rhwp.

The definitions in `data/exchange/` are extracts from government notices and W3C entity sets with their own notices, as described in [NOTICE.md](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/data/exchange/NOTICE.md).

`ui/fonts/PretendardVariable.woff2` of the skill is Pretendard under the SIL Open Font License 1.1, with the licence text in [ui/fonts/LICENSE.txt](./projects/UltraAIDocMaker/skills/ultra-ai-doc-maker/ui/fonts/LICENSE.txt).

Two parts of the project are our own work under the MIT licence.
The style rules are a selection from [humanizer-ko](https://github.com/choconyam/humanizer-ko) (MIT), written in our own words.
The sound of the intro film is computed by `video/sound.mjs` and uses no recording or sample.

## Font on the web pages

`site/fonts/sans-subset.woff2`, `projects/UltraAISlide/site/fonts/sans-subset.woff2` and `projects/UltraAIDocMaker/site/fonts/sans-subset.woff2` are modified versions (subsets, renamed `Site Sans`) of Pretendard (https://github.com/orioncactus/pretendard), under the SIL Open Font License 1.1.
Copyright (c) 2021, Kil Hyung-jin, with Reserved Font Name Pretendard.
The licence text stands next to each file:

- [site/fonts/LICENSE.txt](./site/fonts/LICENSE.txt)
- [projects/UltraAISlide/site/fonts/LICENSE.txt](./projects/UltraAISlide/site/fonts/LICENSE.txt)
- [projects/UltraAIDocMaker/site/fonts/LICENSE.txt](./projects/UltraAIDocMaker/site/fonts/LICENSE.txt)
