# Third-party notices

This repository is under the MIT licence in [LICENSE](./LICENSE), Copyright (c) 2026 baekenough.
That licence does not cover the parts named in this file. They come from other projects and keep their own terms.
Each licence below covers only the files named with it.

## Development harness: oh-my-customcode

- **Project:** https://github.com/baekenough/oh-my-customcode
- **Author:** baekenough
- **Licence:** PolyForm Noncommercial License 1.0.0, https://polyformproject.org/licenses/noncommercial/1.0.0
- **Files:** `.claude/`, `guides/`, `CLAUDE.md`, `.omcustomrc.json` and `.omcustom.lock.json`, except the files named in the sections below

> Required Notice: Copyright (c) 2026 baekenough (https://github.com/baekenough)

## Files under the MIT licence of other authors

The licence text is the same for all of them and stands once at the end of this section.

### mattpocock/skills

- **Project:** https://github.com/mattpocock/skills
- **Author:** Matt Pocock
- **Copyright line:** Copyright (c) 2026 Matt Pocock
- **Files:**
  - `.claude/skills/grill-with-docs/ADR-FORMAT.md` (unchanged text)
  - `.claude/skills/grill-with-docs/CONTEXT-FORMAT.md` (unchanged text)
  - `.claude/skills/grill-with-docs/SKILL.md` (partly; frontmatter and cross-references are different)

The files were taken over through https://github.com/w00ing/skills.

### obra/superpowers

- **Project:** https://github.com/obra/superpowers
- **Author:** Jesse Vincent
- **Copyright line:** Copyright (c) 2025 Jesse Vincent
- **Files:**
  - `.claude/skills/systematic-debugging/root-cause-tracing.md` (shortened)
  - `.claude/skills/systematic-debugging/SKILL.md` (only the first sentence of the `description`)

The files were taken over through https://github.com/tmdgusya/engineering-disciplines. The body of `SKILL.md` was rewritten; the order of its phases and the second sentence of its `description` still go back to that project.

### affaan-m/everything-claude-code

- **Project:** https://github.com/affaan-m/everything-claude-code
- **Author:** Affaan Mustafa
- **Copyright line:** Copyright (c) 2026 Affaan Mustafa
- **Files:**
  - `.claude/contexts/dev.md` (unchanged text)
  - `.claude/contexts/research.md` and `.claude/contexts/review.md` (reworded)

### treesoop/claude-native-plugin

- **Project:** https://github.com/treesoop/claude-native-plugin
- **Author:** Potenlab
- **Copyright line:** Copyright (c) 2026 Potenlab
- **Files:** `.claude/hooks/scripts/playwright-compress.sh` and `.claude/skills/playwright-compress/SKILL.md` (adapted from its `playwright-optimizer` plugin)

### supabase/agent-skills

- **Project:** https://github.com/supabase/agent-skills
- **Author:** Supabase
- **Copyright line:** Copyright (c) 2026 Supabase
- **Files:** `.claude/skills/supabase-postgres-best-practices/SKILL.md` (only the table of rule categories)

### Text of the MIT licence

```text
MIT License

Copyright (c) 2026 Matt Pocock
Copyright (c) 2025 Jesse Vincent
Copyright (c) 2026 Affaan Mustafa
Copyright (c) 2026 Potenlab
Copyright (c) 2026 Supabase

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Effective Go

- **Source:** https://go.dev/doc/effective_go, repository https://github.com/golang/website
- **Author:** The Go Authors
- **Licence:** text under Creative Commons Attribution 4.0, https://creativecommons.org/licenses/by/4.0/, code under the BSD licence below, as stated on https://go.dev/copyright
- **Files:** `guides/golang/effective-go.md` (a shortened and changed summary with code examples from the original)

```text
Copyright 2009 The Go Authors.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * Neither the name of Google LLC nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

## Code and font shipped with UltraAISlide

The skill folder `projects/UltraAISlide/skills/ultra-ai-slide/` contains Pretendard, Lucide icons and PptxGenJS with its bundled libraries.
Versions, sources and licences are listed in [vendor/THIRD_PARTY_NOTICES.md](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/THIRD_PARTY_NOTICES.md). The full licence texts are next to the components:

- [vendor/pretendard/LICENSE.txt](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/pretendard/LICENSE.txt)
- [vendor/lucide/LICENSE.txt](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/lucide/LICENSE.txt)
- [vendor/pptxgenjs/LICENSE.txt](./projects/UltraAISlide/skills/ultra-ai-slide/vendor/pptxgenjs/LICENSE.txt)
