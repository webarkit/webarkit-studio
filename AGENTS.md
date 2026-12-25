# AGENTS.md — webarkit-studio

> Canonical instructions for AI coding agents. Every other agent file in this repository points here, and this file wins on conflict.

## What this project is

**WebARKit Studio** is a node-based WebAR authoring tool:

- a Rete.js editor writes a JSON graph;
- a runtime executes the graph with a tracker (JsartoolkitNFT today) and a renderer (Three.js or Babylon.js);
- the graph can be exported as a standalone app.

See the [README](./README.md) for the architecture, the node list and the known issues. Read it there rather than duplicating it here.

## Which tools read this file

| Tool | How it gets these instructions |
|---|---|
| Cursor | Reads `AGENTS.md`, and a nested one when working with files in its folder |
| Codex | Reads `AGENTS.md` from the project root down to the working directory, at startup: a session started at the root does not get the nested ones |
| Antigravity | Reads `AGENTS.md` in the workspace folder and above, not in subfolders |
| GitHub Copilot | The cloud agent, code review on github.com, VS Code chat and the CLI read `AGENTS.md`. On github.com the nearest one takes precedence; in VS Code nested ones are experimental and off by default. [`.github/copilot-instructions.md`](.github/copilot-instructions.md) inlines the critical rules for chat on github.com and code review in VS Code, which do not read `AGENTS.md`. [`.github/instructions/`](.github/instructions/) adds path-specific rules (cloud agent, code review, VS Code) |
| Gemini CLI | [`.gemini/settings.json`](.gemini/settings.json) sets `context.fileName` to `AGENTS.md`. It loads context files in a folder when a tool touches it; its documentation describes this for `GEMINI.md` only |
| Claude Code | [`CLAUDE.md`](CLAUDE.md) imports this file and adds Claude-specific notes. A nested `CLAUDE.md`, with the `AGENTS.md` it imports, loads when Claude reads, writes or edits a file in its folder. Reviewers live in [`.claude/agents/`](.claude/agents/), skills in [`.claude/skills/`](.claude/skills/), hooks in [`.claude/hooks/`](.claude/hooks/) |

Pointer files never duplicate a rule, except where a tool cannot follow links (Copilot on github.com). Inlined rules are a short subset of this file and the nested ones. `npm run check:agents` checks that the pointer files link here, that the commands and paths named here and in the nested files exist, and that this file lists every nested folder.

### Folders with their own file

- `plugins/jsartoolkit-nft/`: how `NftSession` maps the graph onto the facade, and the worker files.
- `src/mcp/`: the MCP server and its tools.
- `tests/e2e/`: ports, the lock's escape, the fake camera.

Each has an `AGENTS.md` and a one-line `CLAUDE.md` that imports it. Paths in a nested file are written from the repository root, so the check can find them. **Before changing a file in one of these folders, read its `AGENTS.md`:** not every tool loads it on its own (see the table). A nested file only refines this file for its folder and never contradicts it, because Cursor, Codex and Copilot favour the nearer file; if they ever disagree, this file wins.

In Claude Code, run `revise-claude-md` (from the `claude-md-management` plugin) at the end of a session. It proposes additions to `CLAUDE.md`; put what it finds in this file instead, unless it is specific to Claude Code.

## Commands

- Install: `npm install`, then `npm run assets` (camera parameters, NFT datasets, test photo; not committed).
- Dev server: `npm run dev` (builds the standalone player first, then Vite).
- Typecheck: `npm run typecheck`
- Unit + integration tests: `npm test`. Integration tests use the Node build of `@webarkit/jsartoolkit-nft` and read the assets with paths relative to the repository root, so run them from the root.
- Don't run `npm test` while an e2e run is going: each slows the other down (measured on #157), and the e2e checks that time a finding or wait for a frame are the ones load makes flaky (#91, #116, #127). The Node tests hold under that load: those that start a subprocess, build an export or run longest are in the `slow` vitest project (`SLOW_TEST_FILES` in `vitest.config.ts`, with the rule for adding one), which runs after the rest with 60 s a test (#157).
- Unit tests run in Node, with no DOM: a factory that needs one gets a minimal fake `document` and a mocked `WebGLRenderer` (as `tests/unit/render-script-node.test.ts` does).
- Babylon.js in unit tests: a `vi.mock` of a `@babylonjs/core` module replaces it where our code imports that path (the tests mock `@babylonjs/core/Engines/engine` to run on `NullEngine`), but not inside the package, which Vitest does not inline; to change what Babylon calls itself, spy on the class's prototype (#188: `HDRFiltering.prototype.prefilter`). `NullEngine` also turns some engine features off (`_features.allowTexturePrefiltering` is false), so code behind one never runs unless a subclass sets it (#188).
- A test of an effect counts only once it is seen to fail with the effect removed: an existing test may not read the effect at all (#194: the environment conformance cases still passed with prefiltering off).
- Build: `npm run build` (tsc, then the standalone player into `public/__player`, then the studio).
- E2e: `npm run test:e2e` (Playwright, Chromium with a fake camera generated from the test photo). Set `PW_CHROMIUM_PATH` to use a preinstalled Chromium. Runs from different worktrees queue on a lock shared by every checkout, because concurrent runs starve the machine and time out: use `npm run test:e2e -- <playwright args>`, not `npx playwright test`, which skips the lock.
- Benchmarks: `npm run bench` (tinybench through tsx).
- Plugin API package: `npm pack -w @webarkit/studio-plugin-api` generates the types in `packages/studio-plugin-api/` and packs them; `npm run build:plugin-api` only generates them. Not published (#29). A version bump of the package also updates its entry in `package-lock.json` (`npm install --package-lock-only`).
- Agent files: `npm run check:agents`.
- MCP server: `npm run mcp:studio` (stdio; see `src/mcp/AGENTS.md`).
- Trackability: `npm run trackability -- <dataset>` rates an NFT dataset from its `.fset3` and `.fset` (exit 0 good or fair, 1 poor, 2 error; `--json`). `npm run example:marker` and `npm run example:project -- <dataset>` run the creative pipeline example. See [`docs/agents/creative-tools.md`](docs/agents/creative-tools.md), which also sets up the Blender, ComfyUI and Krita MCP servers (never in the shared `.mcp.json`).
- Tracking traces: `npm run trace:record -- --out a.jsonl` records a deterministic trace in Node (`--filter`, `--settings`, `--replay <trace>`, `--golden`); `npm run trace:diff -- a.jsonl b.jsonl` compares two traces and exits non-zero above its thresholds. See "Tracking traces" below.

CI (`.github/workflows/ci.yml`, Node 22) runs the agent files check, typecheck, tests, build and e2e. Do not claim a change is verified without running them.

## Test assets

- `npm run assets` (`scripts/fetch-assets.mjs`) downloads from the jsartoolkitNFT repository:
  - the camera parameters and the pinball and kuva NFT datasets into `public/data/`;
  - a photo of the printed pinball marker into `tests/fixtures/pinball-demo.jpg`, and into `public/data/` for the no-camera demo (`pinball-image`, `source.image`).
- None of these files are committed. If a test cannot find them, run `npm run assets`.

## Tracking traces

- The format (JSONL: a header, then one `FrameResult`-shaped record per frame, plus live settings changes) is defined once, with its version, in `src/runtime/trackers/trace.ts`. Bump `TRACE_VERSION` when a field is renamed or removed, or changes meaning.
- Node: `tests/helpers/trace-recorder.ts` records over the golden run's frames (`tests/helpers/golden.ts`, `Date.now` pinned), so two runs of the same build are identical; it also replays a trace and converts the golden run of #5 (`tests/integration/golden/tracking.json`, kept as the reference).
- Browser: the Trace Recorder node (`debug.trace`) on the controller's `trace` output downloads a trace.
- `scripts/trace-diff.mjs` (logic in `tests/helpers/trace-diff.ts`) reports pose deltas, found / lost timing and jitter. Attach a before / after diff to PRs that change tracking behaviour.
- `.mcp.json` provides Playwright MCP (the studio with the e2e fake camera; `npm run mcp:setup` generates the video and its config from `.claude/mcp/playwright.json`) and Chrome DevTools MCP (`--isolated`, no usage statistics, Chrome's synthetic camera with the permission granted: the graph starts, but no marker is ever found), pinned to exact versions; `npm run check:agents` validates it. Playwright MCP needs its own Chromium revision, installed once per version (see the `tracking-debugger` skill).

In Claude Code, the `tracking-debugger` skill (`.claude/skills/tracking-debugger/`) reproduces, records, diffs and reports.

## Architecture rules

- **The JSON graph is the source of truth.** The editor and the runtime both depend on `src/core`, and never on each other.
- **The catalog holds metadata only.** Implementations live in `src/runtime/nodes/` (core nodes) or in a plugin's factories, and are mapped by the registry. A node type must exist in both, except `macro` (#140), which is flattened before anything runs and has no factory (a unit test checks both).
- **Read a node's ports through `effectiveDefinition()`** (`src/core/script.ts`), never `NODE_CATALOG[type].inputs` alone: a script node's ports and params come from its script's header, per node (#35). Validation, the runtime, the editor and the MCP server all do. A script runs in the page: the studio asks before running scripts from someone else, the player refuses them from a `?graph=` link, and the MCP server never runs them. A node runs code when its catalog definition says `runsCode: true` (`script.lite`, `three.script`, `three.renderScript`): those three refusals read that flag through `isScriptType()`, never a node's name.
- **Plugins** (#12, [docs/plugins.md](docs/plugins.md)) add nodes, sockets, factories and export files through a `StudioPlugin` manifest (`src/plugin-api/index.ts`, types only), listed in `webarkit-studio.config.ts`. jsartoolkitNFT is one (`plugins/jsartoolkit-nft/`).
  - The scene view (#217, `src/runtime/scene-mode.ts`) finds a plugin's tracker by a required `video` input and its `simulatedTrackers` key, never by a node's name.
  - A plugin's node and socket types start with its id; its code imports only the plugin API (as types), its own files and npm packages, never `src/`.
  - `src/` never imports a plugin: only `webarkit-studio.config.ts` does, lazily (and `webarkit-studio.node.config.ts`, the plugins' Node-only parts for the MCP server). A plugin's build-time part (a Vite plugin, Node side, such as `plugins/jsartoolkit-nft/vite.ts`) is imported by `vite.config.ts`. No jsartoolkitNFT node type or package import lives in `src/`, and neither does anything specific to its datasets, which it declares as an asset kind (`tests/unit/jsartoolkit-nft-plugin.test.ts` checks both). The exception is `src/core/migrations.ts`, whose steps are frozen history and name what a graph held at the time.
  - The core sockets (`CORE_SOCKET_TYPES` in `src/core/sockets.ts`) and their values are the plugin API's contract: changing one is a breaking change, which bumps `PLUGIN_API_VERSION` (`src/core/plugins.ts`) and the major version of the plugin API package (`packages/studio-plugin-api/`). The values of the `renderer`, `rendererInfo`, `scene`, `sceneObject`, `geometry`, `material`, `texture` and `meshData` sockets are the exception: they are studio internals, which plugins may only pass through.
  - A new studio-internal socket (the last was `meshData`, #220) is additive, with no `PLUGIN_API_VERSION` change, and is added to every list of them: the sentence above, the header of `src/plugin-api/index.ts`, `docs/plugins.md` and §2 of the graph-review checklist.
  - **An addition to the plugin API takes a minor version of `packages/studio-plugin-api/`,** in the same PR, while `PLUGIN_API_VERSION` stays (`docs/plugins.md`, "Versions"): a new optional field, core socket type (a studio-internal one too), node category or reserved namespace, or more that a plugin may return (#227, #233). Update its `package.json`, its entry in `package-lock.json`, the tarball names in `docs/plugins.md`, and name the version in the `CHANGELOG.md` line.
- **A node type, port or param renamed or removed, a changed socket type or param kind, or a change in what a value means is a format change**: bump `GRAPH_VERSION`, add its migration to `src/core/migrations.ts` with a test that an older document opens, update `public/graphs/` and add a `CHANGELOG.md` line. When the new version changes a default, the migration writes the old default into the document, so a migrated graph behaves as before, and a test checks it: a document of the previous version, migrated, behaves as it did (#132: a migrated primitive keeps spinning while a new mesh does not). A migration writes literal types and params, and never reads the catalog or the loaded plugins, because it must give the same result forever. A step that changes nodes also changes the nodes inside the document's macro definitions (`macros`, v6, #140), which are nodes like the others: a migrated graph must not keep an old node inside a macro. A document from outside enters through `loadGraphDocument()`, not `validateGraph()`; an autosave or a file on Import, which may be work in progress, through `loadUnfinishedGraphDocument()` (#86); Run and the app export stay strict.
- **Naming:**
  - Library-specific nodes are `<library>.*` (`jsartoolkitNFT.*`, `three.*`, `babylon.*`).
  - Generic nodes use a functional namespace: `scene.*`, `geometry.*`, `filter.*`, `tracking.*`, `debug.*`, `helper.*`, `output.*`, `source.*`, `math.*`, `color.*`, `logic.*`, `action.*`, `page.*`, `ui.*`.
  - `webarkit.*` is reserved for webarkit/webarkit trackers.
  - `macro` is the one node type without a dot: it is the macro node itself (#140), flattened before anything runs, not a namespace of nodes. It is reserved for that node, whose ports come from its definition.
  - A new reserved namespace updates every list of them: `RESERVED_NAMESPACES` (`src/core/plugins.ts`), the naming rules here, the graph-review checklist, `CONTRIBUTING.md`, the README, `docs/plugins.md` and the `new-node` skill (`.claude/skills/new-node/SKILL.md`) (#81, #90, #92, #216).
  - Do not name nodes after packages they do not wrap (for example "NFT Tracker" is `@webarkit/nft-tracker`).
- **Macros** (#140, `src/core/macros.ts`): a `macro` node's ports and promoted params come from its definition in the document's `macros`, through `effectiveDefinition(node, catalog, macros)`. `validateGraph()` checks the definitions, then runs every other check on the flat graph, where each macro node is replaced by its inner nodes, `<macro node>/<inner node>`; the runtime, the source export and `tracking_run` run that flat graph, while the `.json`, the autosave, the project and the app's `graph.json` keep the macros. Code that walks a document's nodes for what they need or run (scripts, assets, plugins) walks the definitions too (`everyNode()`, `scriptNodesIn()`), or the flat graph (`flattenGraph()`). A flat id that collides with another id is refused, naming both, never a `/` in an id. A definition no node uses is left out of what the editor writes, and stays with the editor for the session. The editor's pure operations (Create, Dissolve, Promote, what an edit inside leaves dangling) live in `src/core/macro-edit.ts`. Inside a macro (Enter), the outer history is set aside: undo and redo reach only the edits made inside, and Leave records them as one step that changes the definition; `toDocument()` is always the outer graph, `viewDocument()` the graph shown. The macro library (#141) is not part of the graph format: a document never refers to it, and adding a macro copies its definition in. A `.wmacro` file (`src/core/macro-file.ts`) records the `graphVersion` of its definition, and `readMacroFile()` puts it in the `macros` of a one-node document, migrates that through `migrateGraph()` and validates it as a document: a migration step that changes the nodes inside `macros`, as the format-change rule above requires, therefore also upgrades the files and the library (`src/core/macro-library.ts`, saved beside the autosave and as a project's `library.json`). A file is exported under its name's slug (`macroFileId()`), not the document's id. A preset (`src/core/macro-presets.ts`) is a fragment pasted expanded, never a definition.
- **The engine rule** (#138, `src/core/engine.ts`): a node that needs one engine declares it with `engine: 'three' | 'babylon'` in its definition, as every built-in `three.*` and `babylon.*` node does, renderers included (a unit test checks each declares the engine its prefix names). `validateGraph()` refuses such a node when it reaches a scene whose renderer is the other engine, through its own `scene` input, through the objects, materials, textures and geometries it feeds, or through those it is given from a scene upstream, transitively; plain data carries no engine. The rule reads the field, never the node's name; the prefix fallback for a node that declares none guards the built-ins only, since a plugin cannot use the `three` or `babylon` namespace. A renderer whose engine is unknown leaves its scenes unconcerned. Skipped for an unfinished graph, as the one-parent check (#136). A node's own init check of the renderer (`three.script`, `babylon.nodeMaterial`) stays, as a second guard.
- **Units and space:**
  - Marker space is in millimetres, with the marker on the XY plane and +Z up.
  - Matrices are column-major.
  - The camera looks down −Z.
- **Tracking is the jsartoolkitNFT tracker facade** (#5), in the facade's own worker (`createNFTTrackerWorker` from `@webarkit/jsartoolkit-nft/client`, #14). Do not reimplement in this repository what the facade does (found / lost, filters, lens, projection, the worker and its protocol).
- **Live params** (`live: true`) must be applied in `onParamChange` without a restart. Anything else restarts the graph.
- **Inputs override params:** a param the graph can drive gets an optional input with the same name and a matching socket type (`number` for a number param, `vector3` for a vector3 param, `color` for a color param). While a valid value arrives on it, the input wins; otherwise the param applies. The editor shows the param disabled while that input is wired. An optional input without a same-named param falls back to the node's documented behaviour when unwired (for example `math.expression`'s `t` is its own clock). An input that sets other params aside while wired names them in its `overrides` (`PortSpec`, #133: `scene.mesh`'s `material` sets its `color` aside), and the editor shows those disabled too; `validatePlugin()` checks they are params of the same node.
- **Both renderer adapters keep the same semantics.** `SceneHandle` (`src/runtime/renderers/adapter.ts`) means the same on Three.js and Babylon.js, on plain values with no engine types, down to the clip names and the pose a stopped clip holds. Where the engines differ, the adapter hides it, and a behaviour goes in the table of tests that runs on both (`tests/e2e/animations.spec.ts` for animations). Every other behaviour goes in the conformance suite (#130): `tests/e2e/conformance.spec.ts` in the browser, `tests/unit/conformance/` for what needs no WebGL. A new common scene node or `SceneHandle` method comes with at least one case there on both engines, within the tolerances of `docs/proposals/scene-nodes-equivalence.md`; a difference the adapters still have is a case marked `test.fail` with the issue that fixes it (how to add one: `tests/e2e/AGENTS.md`).
- Babylon.js's `VideoTexture` needs `@babylonjs/core/Engines/Extensions/engine.dynamicTexture` and `@babylonjs/core/Engines/Extensions/engine.videoTexture` imported for their side effects: with deep imports from `@babylonjs/core`, an engine method a texture calls exists only once its extension is imported, and a texture that stays blank usually means one is missing. A `ShadowGenerator` needs `@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent` the same way (#134): without the scene component it renders no shadow. An `HDRCubeTexture` needs `@babylonjs/core/Engines/Extensions/engine.rawTexture` (#135): the method it loads its faces with is defined only there.
- **Math and colour nodes** (`math.*`, `color.*`) compute on plain numbers and arrays (marker space; colours `[r, g, b, a]` 0–1 in sRGB), never on renderer types; only the renderer adapters convert. Each of them, and each `logic.*` node, decides and documents what a non-finite input (NaN, ±Infinity) gives, with a test (#81, #96, #97, #98; animations, #80).
- **Names that come from a graph** (a param value, a key, an operator, a select option) are looked up with `Object.hasOwn`, never `obj[name]`, which also finds `__proto__`, `constructor` and `toString` (#81: `Object.hasOwn(COMPARISONS, op)` after `op: '__proto__'` threw at init; `isScriptType()`, #101; `math.expression`). Keys that come from a graph are written with `Object.defineProperty`, never `obj[key] = …`, which sets the prototype for `"__proto__"` (#90). An unknown value gives the node's safe default, never a throw (#81, #99). `validateGraph()` refusing a select value outside its options agrees with this: it guards the document, while the safe default guards a node that still meets one (#110).
- **An array output is always a new array**, never one changed in place: `computed()` and the nodes reading it compare inputs by reference, so a change in place is never seen (#96, #98, #99; a script's outputs too, #100). Make a new array only when a value changes.
- **Nothing a script does may throw out of its node**: its compile, its hooks, an early return, and a render it drives (#100, #102). An error shows on the node and in the log, and the graph runs on. Generated code follows the same rule: a marker that is not loaded is logged, not thrown (#103).
- **An async `init` checks that the node was not disposed during its awaits** before it mounts or creates anything: a Stop during startup otherwise leaves a canvas, a renderer or a listener behind (#102). `dispose` releases everything `init` made (#90, #101).
- **Source code export** (#64, `src/export/codegen/`): a node is written only if an emitter exists for its type and target (`three`); otherwise it is refused by name, never dropped.
  - Graph text (ids, names, params) reaches the generated code only through `literal()`, or `commentText()` in comments (`src/export/codegen/text.ts`, #103): `JSON.stringify` leaves U+2028 / U+2029 as they are, and inside a `//` comment they end it, so what follows runs as code.
  - Variable names come from the context's `name()`; names an emitter's code declares itself (block locals, callback parameters) go in its `locals`, so no node is given them (#103).
  - Exact versions of the core's dependencies come from `__CODEGEN_VERSIONS__`, which `vite.config.ts` and `vitest.config.ts` define (`scripts/package-versions.mjs`): three does not export its `package.json`.
- **A focused list names its active option** (#209): an editor list that takes the focus focuses its `role="listbox"` element (`tabindex="-1"`), never a wrapper. That element carries an `aria-activedescendant` naming the active option, which has `aria-selected="true"`, and every redraw keeps it in step with the keys and the pointer. The attribute is removed when the list is empty. With a search field focused, the field is the combobox and names the option instead (`src/editor/context-menu.ts`).
- **Editor UI across a wait** (#229, #238, #241): what the user can do while something waits or runs is part of the change. Read the state a run needs together with its document, before the first `await`. Queue an edit (`serial()` in `src/editor/editor.ts`) at the gesture, not after a wait. Opening a project ends or closes what belongs to the old one.
- **A surface that captures the pointer leaves alone the presses on the links, buttons and fields inside it** (#229, `attachGestures()` in `src/app/scene-view.ts`): with the capture, a link never gets its click.
- **A control that is about to be disabled or hidden while it has the focus gives the focus to a neighbour first** (#229): otherwise it falls to the page body.

## Adding a node

1. Add the definition to `src/nodes/catalog.ts`: type, label, category, provider, ports, params. Mark the params that apply without a restart `live: true`. Follow the naming rules above. A `three.*` or `babylon.*` node declares its `engine` (the engine rule).
2. Implement the factory in `src/runtime/nodes/` (`init`, `update`, `onParamChange` for live params, `dispose` for anything to release; see `src/runtime/types.ts`).
3. Register it under the same type in `NODE_REGISTRY` (`src/runtime/registry.ts`).
4. Add a unit test in `tests/unit/` for any logic that does not need a browser; add an e2e check if the node changes what the preview shows or logs.
5. Add the node to the README node table (⚡ for live params).
6. Add a line under `## [Unreleased]` in `CHANGELOG.md`.
7. A new node is not a format change. Renaming or removing an existing one is (see above).

A plugin's node goes into the plugin instead of steps 1 to 3: its catalog (for jsartoolkitNFT, `plugins/jsartoolkit-nft/catalog.ts`) and the `factories` of its manifest (`plugins/jsartoolkit-nft/index.ts`). Steps 4 to 7 are the same.

In Claude Code, the `new-node` skill (`.claude/skills/new-node/`) walks through these steps.

## Review checklists

Before committing, review the diff against the matching checklist:

- [`docs/agents/checklists/graph-review.md`](docs/agents/checklists/graph-review.md): format changes, catalog / registry consistency, naming, live params, sockets, renderer adapters. For changes to `src/core/`, `src/nodes/`, `src/plugin-api/`, `src/plugins/`, `src/runtime/registry.ts`, `src/runtime/nodes/`, `src/runtime/renderers/`, `src/export/codegen/`, a plugin's catalog and manifest, and `public/graphs/`.
- [`docs/agents/checklists/tracking-review.md`](docs/agents/checklists/tracking-review.md): where tracking logic lives, found / lost semantics, lens and projection, units, use of the jsartoolkitNFT facade (#5). For changes to `src/runtime/trackers/`, `plugins/`, the tracker nodes, `src/runtime/filters/` and `tests/integration/`.

In Claude Code, the `graph-reviewer` and `tracking-reviewer` agents run them. In other tools, run `git fetch origin`, then ask for a review of `git diff origin/dev...HEAD` against the checklist. Never compare with the local `dev`, which can be many commits behind.

## Planning and tracking work

Work is tracked with GitHub issues and milestones. The roadmap is #1; each phase has its own issue.

- **One milestone per release**, named after its version and phase (for example `v0.1.0 — Foundation`). Every issue planned for a release is assigned to its milestone. An issue without a milestone is not planned yet.
- **Implementing an issue:**
  1. Read the issue, its comments, its sub-issues and its milestone. If the scope is unclear or the issue has no milestone, ask before starting.
  2. Branch from an up-to-date `dev`: `<type>/<issue number>-<slug>` (for example `feat/12-gltf-node`).
  3. Plan the work from the issue's task list. Keep the PR to that issue's scope; open new issues for what you find along the way.
  4. Implement, run the commands above and the matching review checklist.
  5. Open the PR against `dev`, with `Closes #<n>` in the body. The default branch is `master`, so **merging into `dev` does not close the issue**: the keyword only takes effect when the release reaches `master`.
  6. After the PR is merged into `dev`, tick the issue's task list and comment on the issue with the PR link and what is left, if anything. PRs are squash-merged, so `git branch -d` refuses the local branch: check that its tip is the head the PR merged (`gh pr view <n> --json state,headRefOid`: `MERGED`, and the same commit as `git rev-parse <branch>`), then delete it with `git branch -D` (#196).
- **A proposed issue** (one found along the way, drafted for the maintainer to open): its title and body are written as they will read on GitHub, with no notes for the maintainer in them; those go in your report (#179, #185, #188, #190 were edited after posting).
- **An issue that contradicts this file:** stop and report the conflict, with the file and line of each side, propose a reading, and wait for the maintainer's ruling. The issue may mean to change the rule (#81).
- **An issue is done** when a PR that references it is merged into `dev`, every task in its body is ticked (or struck out with a reason), its acceptance criteria are met and all its sub-issues are done.
- **Releases close milestones, nothing else.** Before a release, audit the milestone with [`docs/agents/checklists/milestone-audit.md`](docs/agents/checklists/milestone-audit.md). Release only when every issue is done or explicitly moved to another milestone. Close the milestone only after the release (`dev` merged into `master`, tag and GitHub release) exists. Never close a milestone, publish a release or move issues between milestones without the maintainer's confirmation.

In Claude Code, the `work-on-issue` skill follows these steps, the `milestone-auditor` agent runs the audit and the `release` skill walks through the release.

## Conventions

- Every repository artifact is in English.
- Conventional Commits; branch from `dev` and open PRs against `dev`, never `master`.
- **A commit that fails to sign** (the maintainer's checkouts sign with GPG): stop and ask the maintainer to unlock the key. Never turn signing off or change the identity. Push in a separate step, once `git log -1 --format=%G?` prints `G`.
- License: LGPL-3.0-or-later.
- Small, reviewable diffs that match the surrounding style.
- Write U+2028 and U+2029 in source and tests as the escapes `\u2028` / `\u2029`, never as the characters, which end a line in JavaScript; check a file with `grep -n $'\xe2\x80\xa8\|\xe2\x80\xa9'`. Look for other control characters with `grep -nP '[\x00-\x08\x0B\x0C\x0E-\x1F]'` (#225: a backspace typed for `\b` in a regex made a check that could not fail).
- A change a user can see adds a line under `## [Unreleased]` in `CHANGELOG.md`; documentation, test and tooling changes add none (`CONTRIBUTING.md`, "Changelog").
- Don't state facts about sibling repositories (jsartoolkitNFT, ARnft, webarkit/webarkit) from memory: check the repository, because they move fast. In Claude Code, the `check-upstream` skill does this for the jsartoolkitNFT facade.
