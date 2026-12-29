# AGENTS.md — plugins/jsartoolkit-nft

Refines the root [`AGENTS.md`](../../AGENTS.md) for this folder and never contradicts it. The root has the rule on the tracker facade, and what a plugin may import.

- `NftSession` (`plugins/jsartoolkit-nft/nft-session.ts`) only maps the graph's values onto the facade and its target ids onto dataset indices; it depends only on the facade's public API, so the browser (over the worker) and the Node tests (`createNFTTracker`) share it.
- The worker files are served unchanged from `jsartoolkit-nft/<version>/` next to the page (`plugins/jsartoolkit-nft/worker-files.ts`, `plugins/jsartoolkit-nft/vite.ts`); the only code of ours in the worker is `plugins/jsartoolkit-nft/virtual-fetch.ts`, which serves uploaded datasets.
- `plugins/jsartoolkit-nft/codegen.ts` (the source code export, #64) restates the runtime as code: the letterbox, the settings' ranges and the dataset's name. `tests/unit/codegen.test.ts` compares the settings and the dataset name with the runtime nodes, but not the letterbox. Change both sides together; a new controller param needs its emitter too.
- `plugins/jsartoolkit-nft/simulated.ts` (the scene view's simulated controller, #217) restates the facade's marker size rule (pixels / dpi × 25.4) and its default planes (0.1 and 1000 mm); `tests/integration/simulated-tracker.test.ts` compares them with `NftSession`. Change both sides together.
- **Dataset generation** (#221) is an asset action (`plugins/jsartoolkit-nft/dataset-action.ts`), whose work is in `plugins/jsartoolkit-nft/dataset-generator.ts` and its worker, `plugins/jsartoolkit-nft/dataset-worker.ts`:
  - One instance of the generator per run: it keeps its settings in static variables and never resets them. One worker per run: terminating it is the only way to cancel.
  - The worker is served with its types stripped and no bundling, so it imports types only. The generator's build is served unchanged from `nft-marker-creator/<version>/` with its licence and notice (`plugins/jsartoolkit-nft/generator-files.ts`), and nothing bundled may import it.
  - Its log, which gives the progress, comes through `console.warn` and `console.error`, not Emscripten's print hook.
  - `MAX_PIXELS` is the largest size measured on a tablet and a phone. When the package is bumped, measure again, and read the WebARKitLib commit again for the notice.
