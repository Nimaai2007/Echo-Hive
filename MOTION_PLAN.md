# Echo Hive — GSAP + React Bits Motion Plan

Pre-implementation architectural map for adding the **"Memory surfacing"** motion layer across Echo Hive (`React 19`, `Vite 8`, `Tailwind CSS v4`, `TypeScript`).

> **Scope & Invariants Guardrail**
> - **Do NOT modify**: `src/server/**`, `src/shared/**`, `src/lib/api.ts`, ACL/filtering logic, `ChatView` RAF scroll (`requestAnimationFrame` + `offsetTop` + `scrollTo`), or `LoginView`'s existing `MotionConfig`, outer `motion.div` card intro, demo account stagger, and both `LogoLoop` instances.
> - **Preserve all selectors/a11y**: `history-node-trigger-*`, `chat-subtabs`, `mobile-chat-subtabs`, `echo-cards-grid`, `project-history-graph`, `project-history-table`, `history-node-drawer`, `document-details-modal`, `knowledge-graph-canvas`, `?autostart=1`, `role`, `aria-*`.
> - **Single Owner Rule**: Never tween an element's property owned by React inline style or SVG `transform` attribute. Wrap SVG nodes/edges in dedicated inner `<g>` or outer wrappers (`className="fa-node-enter"`, `className="kg-node-inner"`, etc.) with `transformBox: 'fill-box'` and `transformOrigin: 'center'`.
> - **Clear Props**: Every entrance and Flip tween clears inline `transform` / `opacity` on complete (`clearProps`) so `position: fixed` descendants (`DocumentDetailsModal`, `FlowArcNesting` fullscreen, `KnowledgeGraphView` fullscreen) never inherit broken containing blocks.
> - **Reduced Motion**: Checked in `src/motion/motionOK.ts` and `gsap.matchMedia()` for `(prefers-reduced-motion: reduce)`, `?motion=off`, or `localStorage.ehMotion === 'off'`. No tweens, no loops, no WebGL; final state renders immediately. Pointer-follow effects guard with `(hover: hover) and (pointer: fine)`.
> - **Alias convention**: `tsconfig.json` and `vite.config.ts` map `@/*` to repo root (`./*`), so motion modules import cleanly from `@/src/motion/gsap`.

---

## 1. New Files to Create

### Motion Core & Utilities
| File | Purpose | Key Exports / Responsibilities |
|---|---|---|
| `src/motion/gsap.ts` | Single central GSAP registration & token module | Registers `ScrollTrigger`, `Flip`, `SplitText`, `DrawSVGPlugin`, `MotionPathPlugin`, `ScrollToPlugin`, `CustomEase`, `useGSAP` **once** (with safe availability detection + manual fallbacks if any plugin is absent in installed `gsap`). Defines `EASE` (`out: "0.22,1,0.36,1"`, `inOut: "power3.inOut"`, `pop: "back.out(1.6)"`), `DUR` (`xs: 0.18`, `sm: 0.3`, `md: 0.5`, `lg: 0.8`), `STAGGER` (`list: 0.05`, `grid: 0.06`, `words`). |
| `src/motion/motionOK.ts` | Motion gating & environment helpers | `isMotionEnabled()` checking OS `(prefers-reduced-motion: reduce)`, `new URLSearchParams(location.search).get('motion') === 'off'`, `localStorage.getItem('ehMotion') === 'off'`; `supportsFinePointer()` (`(hover: hover) and (pointer: fine)`); `hasWebGL()` check for Aurora backdrop. |
| `src/motion/TabStage.tsx` | Tab content entrance wrapper | Props: `{ tabKey: string; children: React.ReactNode }`. Animates all descendants marked `[data-anim]` (`opacity: 0, y: 16`, `DUR.md`, `stagger: 0.07`, `clearProps: 'opacity,transform'`). Runs SplitText word+line masked reveal on view `<h1>` (reverted via `.revert()` on complete and cleanup). Entrance only; instant unmount on tab switch. |
| `src/motion/AuthCurtain.tsx` | Post-login depth reveal curtain | Fixed `inset-0 z-[60] bg-[#0C3320]` overlay mounted synchronously during `handleAuthenticated`. Scales `"EH"` mark (`0.9 -> 1`, `0.35s`), expands two 1px mint rings (`#8CC1A1`, `scale: 0.6 -> 2.2`, `opacity: 0.5 -> 0`, stagger `0.12s`), wipes overlay via `clipPath: 'inset(0 0 0% 0)' -> 'inset(0 0 100% 0)'` (`0.7s`, `EASE.out`), unmounts via `onComplete`. Bypassed on logout or when motion is off. |

### Reusable Motion Hooks (`src/motion/hooks/`)
| File | Signature | Mechanism |
|---|---|---|
| `src/motion/hooks/useSlidingIndicator.ts` | `useSlidingIndicator(containerRef, activeKey, options?)` | Finds `[data-slide-active="true"]` (or selector) inside `containerRef`, moves `<span data-nav-indicator>` via `y/x` + `width/height` tween (`0.45s`, `EASE.out`). Uses `ResizeObserver` with `gsap.set` (no tween) to resync when sub-items shift geometry. |
| `src/motion/hooks/useSeenIds.ts` | `useSeenIds(resetKey, currentIds)` | Tracks previously rendered IDs in a `Set` per `resetKey` (e.g., `activeSessionId`). Seeds initial load or session switch without marking items as new; returns `newIds: Set<string>` only for incrementally appended items. |
| `src/motion/hooks/useStrike.ts` | `useStrike(ref, active, delay?)` | Animates a `linear-gradient(currentColor, currentColor) no-repeat 0 55% / 0% 1.5px` background-size line from `0%` to `100%` (`0.6s`) while dimming text opacity to `0.55` cleanly without changing DOM layout metrics. |
| `src/motion/hooks/useBatchReveal.ts` | `useBatchReveal(containerRef, selector, deps)` | Uses `ScrollTrigger.batch(selector, { start: 'top 90%', once: true })` to stagger rows/items (`y: 14 -> 0`, `opacity: 0 -> 1`, stagger `0.05`, `clearProps: 'opacity,transform'`). |
| `src/motion/hooks/useSpotlight.ts` | `useSpotlight(cardRef, glowRgba)` | Fallback/lightweight radial-gradient pointer spotlight driven by `--spot-x` / `--spot-y` CSS variables, guarded behind `supportsFinePointer()` and `isMotionEnabled()`. |

### React Bits Components (`src/components/reactbits/`)
To be installed via official CLI (`npx jsrepo` / `npx shadcn`) in **TypeScript + Tailwind** variant, then read & type-verified:
- `src/components/reactbits/Aurora.tsx` (`Threads.tsx` fallback if needed) — lazy-loaded via `React.lazy` in `LoginView`
- `src/components/reactbits/DecryptedText.tsx`
- `src/components/reactbits/ShinyText.tsx`
- `src/components/reactbits/SpotlightCard.tsx`
- `src/components/reactbits/CountUp.tsx`
- `src/components/reactbits/ClickSpark.tsx`
- `src/components/reactbits/Magnet.tsx`
*(Existing `src/components/LogoLoop.jsx` and `src/components/LogoLoop.css` remain untouched.)*

---

## 2. File-by-File Modifications, Wrappers & `data-*` Attributes

### Phase 0 — App Shell (`src/App.tsx`, `src/index.css`)
- **`src/App.tsx`**:
  - Render `<AuthCurtain active={showCurtain} onComplete={...} />` triggered only in `handleAuthenticated` (not `handleLogout`), covered before `LoginView` unmounts.
  - Attach `desktopNavRef` and `mobileNavRef` to both `<nav>` elements; remove per-button active background/shadow classes (`bg-[#FFF7E8] shadow-[...]`) and render `<span data-nav-indicator aria-hidden="true" className="pointer-events-none absolute left-0 right-0 rounded-lg bg-[#FFF7E8] shadow-[0_0_16px_rgba(255,245,220,0.3)]" />` driven by `useSlidingIndicator`. Add `relative z-10` + `data-nav-item={item.id}` + `data-slide-active={active}` on each nav `<button>`.
  - First shell mount: stagger `[data-nav-item]` (`x: -12, opacity: 0`, stagger `0.05`) sequenced after curtain completion (`clearProps: 'opacity,transform'`).
  - Inside `chat-subtabs` & `mobile-chat-subtabs`: add `data-chat-session={session.id}` on session buttons and `data-msg-count={session.messages.length}` on the count `<span>` for Flip session list updates (`0.4s`, `power2.out`, `onEnter`) and count badge pop (`scale: 1.25 -> 1`, `0.25s`).
  - Mobile drawer: refactor `{mobileMenuOpen && ...}` to an animate-then-unmount state (`drawerClosing` / `closeDrawer()`), sliding `[data-mobile-drawer-panel]` (`x: -256 -> 0`) and fading `[data-mobile-drawer-backdrop]` (`opacity: 0 -> 1`).
  - Sticky `<header>`: track `scrolled` state via `ScrollTrigger` toggle at `window.scrollY > 8` (`className` shadow toggle only); wrap `{currentNavLabel}` in `<span className="inline-block overflow-hidden"><span ref={breadcrumbRef} className="inline-block">{currentNavLabel}</span></span>` for `yPercent: 60 -> 0` + `opacity` swap.
  - Wrap `<main>` contents inside `<TabStage tabKey={activeTab}>`.
- **`src/index.css`**:
  - Add `.eh-strike` base background-gradient utility (if helpful alongside inline style) and ensure `[data-anim]` doesn't leave flash or override reduced motion.

### Phase 1 — Login Showcase (`src/components/LoginView.tsx`)
- Keep existing `<MotionConfig reducedMotion="user">`, outer `<motion.div>` entry, demo account cards stagger, and both `<LogoLoop>` showcases intact.
- **B1**: Add `LazyLoginAurora` (`React.lazy(() => import('./reactbits/Aurora'))`) mounted inside an `aria-hidden="true" pointer-events-none` container *below* the blur blobs (`z-0`) on desktop (`min-width: 1024px`) when WebGL & motion are enabled. Color stops `['#216E46', '#2B8A57', '#C47D41']`, opacity `~0.35`, DPR capped `<= 1.5`, paused via `IntersectionObserver` + `document.visibilityState`.
- **B2**: Replace/wrap eyebrow copy `"INSTITUTIONAL MEMORY • DECISION LINEAGE"` in `<DecryptedText>` (uppercase glyph set, ~40ms speed, animate once on mount).
- **B3**: Split `"Every decision has a lineage."` `<h1>` with `SplitText` (`words` + `lines`, `yPercent: 110 -> 0`, `0.7s`, stagger `0.05`, `.revert()` on complete); wrap `"lineage."` in `<span className="relative inline-block" data-lineage-word>` containing an absolute `<svg aria-hidden="true">` hand-drawn amber (`#E5C185`) `<path data-lineage-underline>` animated via DrawSVG `0% -> 100%` (`0.6s`) after words settle; fade paragraph below (`+0.3s`, `0.5s`).
- **B4**: Add `formRef` around credentials `<form>` to trigger horizontal error shake (`x: [-8, 8, -6, 6, -3, 3, 0]`, `0.4s`) when `error` becomes truthy. Wrap credentials submit `<motion.button>` in `<Magnet>` (low strength, desktop fine-pointer only).

### Phase 2 — Chat (`src/components/ChatView.tsx`)
- Preserve exact `useEffect` scroll logic (`scrollContainerRef`, `lastUserMsgRef`, `requestAnimationFrame`) untouched.
- **Header & Mode Toggle**: Add `data-anim` on outer chat `<section>`; add `<span data-mode-indicator>` inside the `role="group"` chat mode bar powered by `useSlidingIndicator`.
- **C1**: Track rendered message IDs per `activeSessionId` with `useSeenIds`. Add `data-chat-msg={msg.id}` and `data-role={msg.role}` wrappers; animate only newly arriving message IDs (`user`: `from {opacity: 0, y: 14, scale: 0.98, transformOrigin: '100% 100%'}`, `assistant`: `from {opacity: 0, y: 10, transformOrigin: '0% 100%'}`, `0.35s`, `EASE.out`, `clearProps`).
- **C2**: Add `data-assistant-body` ref to newly arrived assistant `.whitespace-pre-wrap` div. Run `SplitText` (`type: 'words'`, checking/preserving nested `<strong>` children or animating child nodes) if `wordCount <= 150` (`from {opacity: 0, y: 4}`, `stagger: min(0.012, 0.9 / wordCount)`), calling `.revert()` on complete/cleanup; fall back to block opacity fade when `> 150` words.
- **C3**: Add `data-verification-footer={msg.verificationStatus}` (~0.5s delay after new assistant bubble):
  - `verified`: DrawSVG stroke on `<CheckCircle2>` + 1 emerald pulse.
  - `partial`: 1 amber pulse.
  - `unverified` ("Not enough evidence"): `<ShieldAlert>` scale `0.7 -> 1` (`back.out`) + 1 small shake (`x: [-3, 3, -2, 2, 0]`, `0.35s`).
  - `general_llm`: `<Sparkles>` single `rotate: 0 -> 15 -> 0`.
- **C4**: Wrap pending status text (`"Searching authorized org memory..."` / `"Thinking..."`) inside `<ShinyText>`.
- **C5**: Add `data-chat-prompt` wrappers on suggested prompt cards staggered in (`y: 12`, `0.05s`) and apply `<SpotlightCard>` or `useSpotlight` (amber `rgba(196,125,65,0.18)` on cream `#FCF5E7` cards, emerald `rgba(43,138,87,0.2)` on green `#EAF4EE` cards) preserving inner `<button>` semantics.
- **C6**: Press feedback (`scale: 0.96`) on submit button + `<Send data-send-icon>` launch (`x: 14, y: -14, opacity: 0` then reset over `0.35s`) on submit.

### Phase 3 — Project History Centerpiece (`src/components/ProjectHistoryView.tsx`, `ProjectHistoryHeadCard.tsx`, `ProjectHistoryGraph.tsx`, `FlowArcNesting.tsx`, `ProjectHistoryDrawer.tsx`, `DocumentDetailsModal.tsx`)
> **Codebase Mapping Note (FlowArc vs History Nodes)**: In the current repo, `ProjectHistoryGraph` / `FlowArcNesting` renders `buildProjectDocumentTree(...)` (`nodes: FlowArcNode[]` representing chronological `SourceDocument`s with embedded `memoryUnits: MemoryUnit[]`, `aclLevel`, `childrenIds`), while individual conflict/echo/locked branch items render in `ProjectHistoryView` List View + `ProjectHistoryDrawer` (`history.nodes`: `ProjectHistoryNode[]`). Accordingly, for G4–G9 on `FlowArcNesting`, node-level conflict/echo/superseded/locked states will derive cleanly from `node.memoryUnits` / `historyNodes` matching `node.id` without fabricating or leaking restricted data!

- **`ProjectHistoryView.tsx`**:
  - Add `data-anim` on header row, `ProjectHistoryHeadCard` container, echo probe `<section data-probe-box>`, and list/graph workspace container; add `<span data-nav-indicator>` inside project tablist (`role="tablist"`) and Graph/List switcher via `useSlidingIndicator`.
  - Sequence `[data-project-stage]` children (`HeadCard`, probe box, graph/list) on `history.project.id` data readiness (`fromTo {opacity: 0, y: 12}`, stagger `0.08`, `clearProps`).
  - **G3 Probe Box**: Rotate `<Radar data-probe-radar>` smoothly (`1.6s linear`) while `probing === true`, settling cleanly to the nearest `360°` multiple on finish; wrap button label `"Probing Memory..."` in `<ShinyText>`; wrap probe submit button in `<ClickSpark sparkColor="#C47D41">`; animate `role="status"` `[data-probe-notice]` slide-down (`y: -8 -> 0`) + single amber border flash when `probeNotice.type === 'ok'`.
  - **G13 List View**: Attach `data-batch-row` on `filtered.nodes` table `<tr>` rows inside `[data-testid="project-history-table"]` driven by `useBatchReveal`; use `useStrike` on `node.status === 'superseded'` title with `<span className="sr-only">(superseded)</span>`.
- **`ProjectHistoryHeadCard.tsx`**:
  - **G2**: Render `head.recentDecisions.length` & `head.warnings.length` with `<CountUp>`; add single amber pulse on `[data-warnings-pill]` when `head.warnings.length > 0`. Replace CSS `line-through` on superseded `dec.validTo` titles with `useStrike` (retaining `sr-only` `"superseded"` label). Animate `[data-head-details]` height `0 <-> auto` + opacity (`0.45s`) using an animate-then-unmount state before toggling `showDetails` off, and rotate `<ChevronDown / ChevronUp>` smoothly (`0.25s`).
- **`FlowArcNesting.tsx`**:
  - Add `data-anim` inside `ProjectHistoryGraph` / container. Do NOT mutate React `style={{ opacity, transition }}` on `<g data-flow-node>` or `edges` outer `<g>`, and do NOT touch `transform="translate(midX, midY)"` on day-delta pill `<g>`!
  - **G4 Intro**: Wrap each edge's contents in `<g className="fa-edge-enter">` (adding classes `fa-edge-path`, `fa-edge-arrow`, `fa-edge-pill` on children) and each node's contents in `<g className="fa-node-enter">`. Timeline: grid `<rect>` opacity `0 -> 0.7`, root node (`scale: 0.6 -> 1`, `fill-box center`, `back.out(1.4)`), remaining nodes ordered by ascending `y` (`y: +10, opacity: 0`, stagger `0.05`), edge DrawSVG `0% -> 100%` (`0.6s`, `0.2s` after parent), arrowhead pop, day-delta pill scale `0 -> 1` (`back.out(2)`). Clear all inline props (`clearProps`) after completion; kill running intro tweens immediately on canvas `mousedown` (panning).
  - **G5 Hover & Lineage Trace**: Per-node `gsap.quickTo` on `.fa-node-enter` (`scale: 1.025`, `y: -2`, `0.2s`). When `selectedNodeId` or `focusedNodeId` is active, render overlay `<g aria-hidden="true" className="pointer-events-none">` cloning parent edges along root->selected with `strokeDasharray="6 6"` animating `strokeDashoffset` (`1.2s linear` loop, killed on deselect/unmount).
  - **G6 Conflict / G7 Locked / G8 Echo / G9 Superseded Markers**:
    - Mark locked/restricted doc nodes (`node.aclLevel === 'restricted'` or masked nodes) with `steps(4)` flicker entrance and hover `0.25s` jitter (`x ± 1.5`) + `<DecryptedText>` *only* on the already-visible/masked string (`rule 8`).
    - When `ProjectHistoryGraph` receives live probe / conflict resolution / supersede transitions (`prevEdgesRef`, `prevValidToRef`, `activeConflict` status), animate resolution stroke tween (`#2B8A57`) + `MotionPathPlugin` tracer dot + expanding rings on target nodes (and pause any repeating dashed-edge loop offscreen via `IntersectionObserver`).
  - **G10 Full-Screen**: Use `Flip.getState` -> toggle `isFullScreen` -> `Flip.from(..., { duration: 0.5, ease: 'power2.inOut', clearProps: 'all' })`.
- **`ProjectHistoryDrawer.tsx`**:
  - **G11**: Slide-in `[data-testid="history-node-drawer"]` (`x: 24 -> 0, opacity: 0 -> 1`, `0.35s`) with inner `[data-drawer-section]` children staggered `0.05s`. Track temporary resolve success state to DrawSVG-animate a check mark (`bg-[#195336]`) + `"Merged"` pill pop before parent refresh completes.
- **`DocumentDetailsModal.tsx`**:
  - **G12**: Replace immediate `onClose()` across Escape, `×` button, and backdrop click with one `requestClose()` handler reversing backdrop opacity (`0.25s`) and dialog (`y: 24, scale: 0.97, opacity: 0`, `0.25s`) cleanly before invoking `onClose()`. Stagger `[data-modal-chip]` lineage & child chips (`0.04s`).

### Phase 4 — Echo (`src/components/EchoView.tsx`)
- Add `data-anim` to header block and filter controls bar.
- Add `<span data-nav-indicator>` pill inside category filter group (`useSlidingIndicator`).
- Wrap every `<article>` inside `[data-testid="echo-cards-grid"]` with `data-echo-card={card.id}` and `<SpotlightCard>` / `useSpotlight` (amber `rgba(196,125,65,0.18)`).
- **F1**: Track `loading: true -> false` transition to stagger `[data-echo-card]` (`opacity: 0, y: 18, scale: 0.985`, `0.55s`, grid stagger capped `<= 0.7s`, `clearProps`).
- **F2**: Capture `Flip.getState('[data-echo-card]')` right before updating `categoryFilter` / `projectFilter`, then run `Flip.from(state, { duration: 0.5, ease: 'power2.inOut', absolute: true, onEnter, clearProps: 'all' })` in `useGSAP` / `useLayoutEffect`. (Removed cards unmount immediately by React as required.)
- **F3**: For `card.kind === 'echo'`, add `<span data-echo-ping aria-hidden="true" />` next to metadata line triggering one single `scale: 1 -> 2.4, opacity: 0.5 -> 0` ripple (`0.9s`) via `ScrollTrigger` (`once: true`).
- **F4**: Wrap Up / Down buttons in `<ClickSpark>` (`#2B8A57` / `#C47D41`), animate icon pop (`scale: 1.35 -> 1, back.out(3)`), and roll vote count `<span data-vote-count>` with numeric snap tween (`snap: { textContent: 1 }`).

### Phase 5 — Knowledge Graph (`src/components/KnowledgeGraphView.tsx`)
> Note: Preserve the existing React `transform="translate(node.x, node.y)"` and 3-layer SVG rendering (`edges` -> `nodes` -> `edge label pills`), plus live node dragging (`nodeDragState` + `customPositions`).

- Add `data-anim` to header & toolbar blocks.
- **H1 Wrapper Protection**: Wrap each `<g data-graph-node="true">` inner circle/icon/label elements in `<g className="kg-node-inner">` (`style={{ transformBox: 'fill-box', transformOrigin: 'center' }}`). On initial graph data load, reveal `.kg-node-inner` in waves ordered by `node.type` legend order (`scale: 0 -> 1`, `EASE.pop`, stagger `0.02`, `clearProps: 'transform'`). Wrap `<g data-graph-edge="true">` paths in `<g className="kg-edge-inner">` and fade opacity `0 -> 1` (capped `<= 0.6s`, NO DrawSVG on dense edges; if `edgeVisuals.length > 150`, fade the whole `<svg>` cleanly instead).
- **H2 Manual FLIP on Filter / Isolate / Drag Guard**: Store `prevCoordsRef = Map<string, {x, y}>` keyed by `node.id` across `positionedNodes` transitions; when not dragging, for persistent nodes compute `(prevX - newX, prevY - newY)` on `.kg-node-inner` and tween `(x, y) -> 0` (`0.55s`, `power3.inOut`, `clearProps`), scale in newly appearing nodes, and briefly dip `.kg-edge-inner` to `opacity: 0` (`0.12s`) before fading back (`0.3s`). Immediately call `gsap.killTweensOf('.kg-node-inner')` inside `handleNodeMouseDown` and skip FLIP while `nodeDragState` is active.
- **H3 Side Panel & Fullscreen**: Animate `<aside>` slide-in (`x: 16 -> 0`) + connection list items (`[data-kg-conn]`, stagger `0.03s`, `clearProps`). Use `Flip` on fullscreen toggle (`isFullscreen`), `clearProps` after. Bottom legend chips get no extra motion.

### Phase 6 — Sources, Decisions & Admin (`SourcesView.tsx`, `DecisionsView.tsx`, `AdminView.tsx`)
- **`SourcesView.tsx` (D1–D4)**:
  - Add `data-anim` on header and each `<section>`; add `<span data-nav-indicator>` inside `Upload File / Paste Text` toggle (`useSlidingIndicator`) + `.25s` crossfade/`x: 12` panel swap (`[data-upload-panel]`).
  - Pop selected file chip (`[data-selected-file-chip]`, `scale: 0.9 -> 1`, `0.25s`). Render `[data-upload-scanbar]` 2px indeterminate sweep below Add-to-Project submit while `addingToProject === true` (killed immediately on complete).
  - Animate `role="status"` `[data-sources-feedback]` slide-down (`y: -8 -> 0`).
  - Inside `folderSummary`: `<CountUp>` on ingested / unchanged / blocked counts; add `data-ingest-row={item.status}` to file rows (`stagger: 0.05` -> `ingested` emerald left border flash + check DrawSVG; `skipped_unchanged` settle to `opacity: 0.7`; `blocked_secret` `#B91C1C` flash + single shake + shield pop; `failed` red flash only).
  - Wrap workspace project cards (`[data-project-card]`) with `<SpotlightCard>` / `useSpotlight`.
- **`DecisionsView.tsx` (E1–E4)**:
  - Replace `border-b-2` active styling on accessible project tabs with one sliding `<span data-tab-underline>` (`useSlidingIndicator`, `y`/underline width); add `<span data-nav-indicator>` to filter pills (`All` / `Superseded` / `Conflicting` / `Extended` / `New`) and `Evolution Feed / Custom Compare`.
  - Add `data-batch-row` on `SideBySideDiffCard` and locked conflict `<article>` elements via `useBatchReveal` (`start: 'top 90%'`, `once: true`, stagger `0.05`).
  - Replace `line-through` on replaced metadata value / superseded text with `useStrike` (`linear-gradient` background-size `0% -> 100%`, `0.6s`, + subtle `<span className="sr-only">(superseded)</span>`).
  - Mark `<del data-diff="del">` and `<ins data-diff="add">` inside `renderHighlightedSegments` to sweep highlight `backgroundSize: 0% -> 100%` (`data-diff="del"` also draws strike line), staggered `0.03s` capped at `0.8s` total when diff cards reveal or Custom Compare swaps (`leftDecision.id !== rightDecision.id`).
- **`AdminView.tsx` (I1)**:
  - Keep quiet: `[data-admin-user-row]` table rows stagger `0.03s` once on data load; store `lastSavedUserIdRef` so once `savingId` clears with `notice`, that user's `<tr>` flashes `#EAF4EE -> transparent` (`0.8s`). Render `data.llmStatus.totalCalls` and `data.llmStatus.cacheHits` via `<CountUp>`. Track audit log `id`s via ref and slide-in newly prepended `[data-audit-row]` entries via `Flip`.

---

## 3. Execution Order & Verification Gates (Pending Environment Recovery)

Execution phases to run once terminal command execution is restored:
1. **Baseline & Package Setup (P0)**:
   - Measure baseline bundle size (`npm run build`).
   - Install `npm i gsap @gsap/react` and check React 19 peer compatibility (`--legacy-peer-deps` only if `@gsap/react` peer range rejects React 19, logging exact resolution in `MOTION_NOTES.md`).
   - Check which plugins (`SplitText`, `DrawSVGPlugin`, `MotionPathPlugin`, `Flip`, `ScrollTrigger`, `ScrollToPlugin`, `CustomEase`) ship in the installed `gsap` tarball and configure any fallback inside `src/motion/gsap.ts`.
   - Install React Bits TS+Tailwind components (`Aurora` / `Threads`, `DecryptedText`, `ShinyText`, `SpotlightCard`, `CountUp`, `ClickSpark`, `Magnet`) via CLI into `src/components/reactbits/`, then read each generated file to verify props and extra dependencies (e.g., `ogl` for WebGL).
2. **Iterative Phases (P0 -> P7)**:
   - Implement each phase cleanly, run `npm run lint` (`tsc --noEmit`) + `npm run build` + `npm test`, and commit per phase.
3. **Final Verification & Reporting (`MOTION_NOTES.md`)**:
   - Verify reduced motion / `?motion=off` computed styles, `clearProps` on fixed modals/fullscreens, Chat session switch & scroll behavior, zero orphan GSAP tweens (`gsap.globalTimeline.getChildren().length`), README walkthrough steps 1–5, and before/after `vite build` chunk sizes.
