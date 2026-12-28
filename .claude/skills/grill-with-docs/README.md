# grill-with-docs

An interview that tests a plan before anyone builds it. The agent asks about one open decision per turn, says which answer it would pick, and reads the repository first when the answer is already there.

Terms that get settled go into `CONTEXT.md`. A decision gets its own ADR only if undoing it later would be expensive and the reasons are not obvious.

Use it when:

- a plan exists but nobody has argued with it yet
- people use the same word for different things
- a new idea may clash with an earlier decision

The skill needs no other skill. The two file formats are in `ADR-FORMAT.md` and `CONTEXT-FORMAT.md`.

## Source

The skill and its formats come from [mattpocock/skills](https://github.com/mattpocock/skills), MIT License. See `THIRD_PARTY_NOTICES.md` in the repository root.
