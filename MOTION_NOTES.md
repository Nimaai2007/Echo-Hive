# Echo Hive — Motion Implementation Notes

Implementation log for the **GSAP 3.15.1 + React Bits ("Memory surfacing")** presentation layer across Echo Hive.

---

## 1. Architecture & Tokens Implemented

- **`src/motion/gsap.ts`**: Registers `ScrollTrigger`, `Flip`, `SplitText`, `DrawSVGPlugin`, `MotionPathPlugin`, `ScrollToPlugin`, `CustomEase`, and `useGSAP` once via a module guard. All GSAP plugins shipped directly in `gsap@3.15.1` (`node_modules/gsap/`), and `@gsap/react@2.1.2` declares `"react": ">=17"`, matching React `19.0.1` cleanly without peer conflict.
  - Tokens: `EASE.out` (`ehOut` = `0.22,1,0.36,1`), `EASE.inOut` (`power3.inOut`), `EASE.pop` (`back.out(1.6)`), `DUR` (`xs: .18`, `sm: .3`, `md: .5`, `lg: .8`), `STAGGER` (`list: .05`, `grid: .06`, `words: min(.03, .9/count)`).
- **`src/motion/motionOK.ts`**: Enforces reduced motion across `(prefers-reduced-motion: reduce)`, `?motion=off`, and `localStorage.ehMotion === 'off'`, provides `(hover: hover) and (pointer: fine)` + WebGL2 (`webgl2`) capability checks, and wraps GSAP scopes in `gsap.matchMedia()`.
- **`src/motion/TabStage.tsx`**: Animates `[data-anim]` blocks (`opacity: 0, y: 16`, `0.55s`, `stagger: 0.07`, `clearProps: 'opacity,transform'`) and splits each view's `<h1>` with `SplitText` (`words,lines`, `mask: 'lines'`, `yPercent: 110 -> 0`, reverted on `onComplete` and cleanup).
- **`src/motion/AuthCurtain.tsx`**: Fixed `inset-0 z-[60] bg-[#0C3320]` post-login curtain mounted before `LoginView` unmounts (bypassed on logout and under reduced motion), scaling the `"EH"` badge (`0.9 -> 1`), expanding two thin `#8CC1A1` rings (`scale: 0.6 -> 2.2`, `opacity: 0.5 -> 0`), and wiping open via `clipPath: 'inset(0 0 0% 0)' -> 'inset(0 0 100% 0)'`.
- **Hooks (`src/motion/hooks/`)**:
  - `useSlidingIndicator.ts`: Drives sidebar active indicators, horizontal pill groups, and tab underlines, using `ResizeObserver` + `gsap.set` for jitter-free resyncing when chat sub-tabs change height.
  - `useSeenIds.ts`: Seeds history on initial load / session switch silently so only newly arriving IDs animate (while still animating the first pair created from `New chat` submission).
  - `useStrike.ts`: Sweeps CSS `background-size` (`linear-gradient`) across `0% -> 100% 1.5px` while softening opacity to `0.55` (preserving `.sr-only` `"superseded"` cue).
  - `useBatchReveal.ts`: `ScrollTrigger.batch('[data-batch-row]', { start: 'top 90%', once: true })` stagger reveal.
  - `useSpotlight.ts`: Pointer-tracked radial CSS spotlight guarded by `(hover: hover) and (pointer: fine)` and `isMotionEnabled()`.

---

## 2. Files Added & Modified

### New Files
- `MOTION_PLAN.md`
- `MOTION_NOTES.md`
- `src/motion/gsap.ts`
- `src/motion/motionOK.ts`
- `src/motion/TabStage.tsx`
- `src/motion/AuthCurtain.tsx`
- `src/motion/hooks/useSlidingIndicator.ts`
- `src/motion/hooks/useSeenIds.ts`
- `src/motion/hooks/useStrike.ts`
- `src/motion/hooks/useBatchReveal.ts`
- `src/motion/hooks/useSpotlight.ts`
- `src/components/reactbits/{Aurora,DecryptedText,ShinyText,SpotlightCard,CountUp,ClickSpark,Magnet}.tsx` (clean re-export bridges to `src/component/*.tsx` installed by `jsrepo`)

### Modified Files
- `src/App.tsx` (A1 `AuthCurtain`, A2 sliding indicators in desktop/mobile navs, A3 first-mount nav stagger, A4 `Flip` session sub-tabs & count badge pop, A5 animate-then-unmount mobile drawer, A6 breadcrumb slide + `ScrollTrigger` header shadow toggle, A7 `<TabStage>`)
- `src/components/LoginView.tsx` (B1 lazy desktop WebGL2 `Aurora` below blur blobs paused offscreen/hidden, B2 `DecryptedText` eyebrow, B3 `SplitText` headline + hand-drawn amber `#E5C185` `DrawSVG` underline + paragraph fade, B4 form shake on error + `Magnet` submit button; existing `MotionConfig`, outer card motion, demo card stagger, and both `LogoLoop`s preserved)
- `src/components/ChatView.tsx` (C1 `useSeenIds` new-message bubble entrance only, C2 `SplitText` word surfacing <=150 words + `revert()` / block fade >150 words, C3 verification footer DrawSVG/pulse/shake/rotate, C4 `ShinyText` pending state, C5 staggered prompt cards with `useSpotlight`, C6 sliding mode indicator & `Send` icon launch; scroll RAF logic untouched)
- `src/components/ProjectHistoryView.tsx` (G1 project/mode sliding indicators & `[data-project-stage]` stagger, G3 `Radar` continuous probe spin settling to 360° + `ShinyText` + `ClickSpark` + notice pulse, G13 `useBatchReveal` + `useStrike` in list view)
- `src/components/ProjectHistoryHeadCard.tsx` (G2 `CountUp` metrics, warning pulse, animate-then-unmount height-auto details collapse, 180° chevron rotation, `useStrike`)
- `src/components/ProjectHistoryGraph.tsx` & `src/components/FlowArcNesting.tsx` (G4–G10 chronological SVG wrapper intro + `DrawSVG` + `clearProps`, `quickTo` hover, marching-dash lineage trace, conflict pulse rings, masked `DecryptedText` + jitter on restricted hover, paused offscreen echo dashed branches, `MotionPathPlugin` tracer dots + `ScrollToPlugin`, fullscreen `Flip`)
- `src/components/ProjectHistoryDrawer.tsx` (G11 slide-in drawer + staggered sections + DrawSVG resolve check & `"Merged"` pop)
- `src/components/DocumentDetailsModal.tsx` (G12 backdrop/panel entry + unified `requestClose()` reverse animation before unmount + chip stagger)
- `src/components/EchoView.tsx` (F1 skeleton -> cards stagger, F2 filter `Flip`, F3 `useSpotlight` + single viewport `ScrollTrigger` echo dot ping, F4 `ClickSpark` + vote icon pop + numeric snap roll)
- `src/components/KnowledgeGraphView.tsx` (H1 type-wave intro on `.kg-node-inner` + edge fade / whole-SVG fade >150 edges, H2 manual FLIP on `.kg-node-inner` + `killTweensOf` drag guard, H3 side panel slide + connection stagger + fullscreen `Flip`)
- `src/components/SourcesView.tsx` (D1 sliding Upload/Paste indicator + panel crossfade, D2 selected file chip pop + 2px scan bar, D3 status feedback slide + `CountUp` + row status flashes/check/shake, D4 `useSpotlight` on project cards)
- `src/components/DecisionsView.tsx` (E1 sliding underline + pill indicators, E2 `useBatchReveal`, E3 `useStrike` on superseded values, E4 `data-diff="add|del"` background-size highlight sweeps)
- `src/components/AdminView.tsx` (I1 quiet user row stagger, saved-row emerald flash, `CountUp` LLM telemetry, `Flip` newly arrived audit rows)

---

## 3. Deviations & Architectural Notes

1. **`src/component/` vs `src/components/reactbits/`**: `npx jsrepo` placed the 7 React Bits TS+Tailwind files in `src/component/`. Thin typed re-export modules were placed in `src/components/reactbits/` rather than duplicating component source across two directories.
2. **`SpotlightCard` (`CARD` class overrides)**: `src/component/SpotlightCard.tsx` hardcodes `rounded-3xl p-8` and `--spotlight-card-surface` backgrounds (`#111111` / `#ffffff`). Following spec fallback C5/D4/F3, `ChatView`, `EchoView`, and `SourcesView` use the local `useSpotlight` hook (`pointer-tracked radial-gradient`) so existing card borders, cream/green backgrounds, and padding remain unchanged.
3. **`FlowArcNesting` document-node mapping**: `FlowArcNesting` renders document trees (`FlowArcNode` with nested `memoryUnits`), whereas individual conflict/echo/locked items appear as `ProjectHistoryNode`s in List View / Drawer. `FlowArcNesting` cross-references accessible `historyNodes` by `sourceDocId` and visible `memoryUnits` to trigger conflict glow rings, masked locked flicker/hover jitter, dashed echo branches, and `MotionPathPlugin` arrival dots without altering backend data or leaking restricted strings.
4. **Conflict Resolution Post-Refresh SVG Position Transition**: On conflict resolution, `FlowArcNesting` animates the stroke shift (`#2B8A57`) + `MotionPathPlugin` tracer dot + arrival ripple on the active edge before tree layout changes, rather than running `Flip` across regenerated SVG `FlowArcNode` geometry.
5. **Hero Underline Separation**: In `LoginView`, the `"Every decision has a "` prefix and `"lineage."` word are split inside separate sibling `<span>`s outside the `<svg>` hand-drawn underline so `SplitText.revert()` never detaches the SVG `<path>` ref.
6. **Direct Node Drag Protection in `KnowledgeGraphView`**: `handleNodeMouseDown` calls `gsap.killTweensOf('.kg-node-inner')`, and `useGSAP` skips manual FLIP calculations while `nodeDragState` is active so dragging nodes stays 1:1 locked to the cursor.

---

## 4. Bundle Size & Verification Status

### Baseline Bundle (Observed Prior to Motion Edits)
From local `vite v8.4.1` production build (`npm run build`):
- `dist/index.html`: `1.60 kB │ gzip: 0.70 kB`
- `dist/assets/index-sHhUn3tI.css`: `55.32 kB │ gzip: 10.89 kB`
- `dist/assets/index-BUuU9NdY.js`: `883.78 kB │ gzip: 244.17 kB`

### Post-Edit Checks (Pending Local Execution)
Shell execution inside the Antigravity runtime remained blocked (`exec: "C:\\Users\\ritwi\\AppData\\Local\\Programs\\antigravity\\powershell": executable file not found in %PATH%`), so post-edit builds, TypeScript checks, tests, and browser walkthrough checks could not be executed by the agent. Run these locally in `c:\Users\ritwi\Desktop\Projects\Echo-Hive`:

```powershell
npm run lint
npm run build
npm test
npm run dev
```

Suggested runtime checks once `npm run dev` starts:
1. Verify `?autostart=1&motion=off` (and OS reduced motion) leaves zero `opacity: 0` or stale inline `transform` values across tabs.
2. Verify `DocumentDetailsModal`, `FlowArcNesting` Full Screen, and `KnowledgeGraphView` Full Screen align flush (`fixed inset-0`) after `TabStage` completes (`clearProps` verified).
3. Verify switching Chat sessions never animates historical messages, sending a message scrolls cleanly to the latest turn, and no `gsap.globalTimeline.getChildren()` loops remain after tab switches.
4. Walk through README demo steps 1–5 (ACL isolation, supersede, conflict resolve, echo branch, unsupported-question guard).
