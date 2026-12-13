# Design reference

The full mockups, in the dark theme, are in the design canvas: https://claude.ai/artifact/L68sFLGuz4UH17ze1mXou8 (pages: App, Onboarding, Admin, Components). Match the layout and copy. One theme only: dark.

## Tokens

| Token | Value | Use |
|---|---|---|
| bg | `#121314` | page |
| panel | `#1a1b1d` | cards, side panels, inputs |
| raise | `#232528` | secondary buttons, chips |
| line | `#2b2d30` | dividers |
| line2 | `#3a3d41` | input and button borders |
| text | `#ecece6` | primary text |
| text2 | `#c4c5bf` | secondary text |
| muted | `#a2a39c` | labels, captions |
| accent | `#c6f135` | primary buttons, citations, "good" values |
| accent tint | `#2a3312` / `#1d2310` | highlighted sentence, selected card |
| warn | `#ff9f4a` | degraded, regressed, newer version |
| error | `#ff6b5e` | failed, over limit, delete |
| neutral bar | `#5d6066` | "before" bars in charts |

- **Fonts:** Inter Tight (headings; 300 weight for the big page titles), Inter (body), JetBrains Mono (labels, numbers, IDs).
- **Corners:** square (no radius).
- **Shadows:** none.
- **Spacing:** 8 px base.
- **Hit targets:** 40–44 px minimum.
- **Page titles** are sentences that state the main finding, e.g. "The reranker moves the right clause from 6th to 1st".
- **Set `color-scheme: dark`** and give buttons a default `color: #ecece6`. Dark-on-dark text was a bug found in the mockups.
- **Logo:** a square outline in `#ecece6` with a lime check `#c6f135`, next to the word "Proofed".

## Shared components
- **Sidebar** (248 px):
  - logo, New question (Ctrl K)
  - nav: Chat, Library, Playground, Evals, Settings
  - Evals sub-nav: Golden set, Runs, Compare, Feedback inbox
  - Getting started (n of 4), storage bar, account avatar
- **Citation chip:**
  - solid lime for the active source, lime outline for the others, grey dashed for a replaced version
  - hover shows the document and date
- **Status text:** Ready (lime), Splitting · 62% (text), Queued (muted), Failed · reason (red).
- **Metric tile:** label, big number, change versus the previous run, and the gate value.

## Routes (canvas artboard → route)

| Canvas | Route | Phase |
|---|---|---|
| 1. Sign up | `/signup`, `/login` | 4 |
| 2. Verify email | `/verify` | 4 |
| 3. Name workspace | `/onboarding/collection` | 2 |
| 4. First upload | `/onboarding/upload` | 2 |
| 5. First question | `/onboarding/ask` | 3 |
| Chat | `/chat/[sessionId]` | 3 |
| Source viewer | `/documents/[id]/page/[n]` | 3 |
| Document library | `/library` | 2 |
| Upload (modal) | modal over `/library` | 2 |
| Document detail | `/documents/[id]` | 2 |
| Retrieval playground | `/playground` | 4 |
| Golden set | `/evals/golden` | 5 |
| Eval runs | `/evals/runs` | 5 |
| Run compare | `/evals/compare?a=&b=` | 5 |
| Settings | `/settings` | 4 |
| Account and usage | `/account` | 4 |
| Admin console | `/admin` | 6 |
