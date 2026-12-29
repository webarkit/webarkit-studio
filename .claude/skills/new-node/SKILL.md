---
name: new-node
description: Scaffold a new WebARKit Studio node across every place it must exist (catalog entry, runtime factory, registry entry, unit test, README node table). Use when adding a node type to the graph.
---

# New node

Follow the "Adding a node" steps in `AGENTS.md`. This skill adds the details.

## 1. Pin down the node

Before writing code, settle:

- **Type**, following the naming rules in `AGENTS.md`: `<library>.*` when it wraps a library, a functional namespace (`scene.*`, `geometry.*`, `filter.*`, `tracking.*`, `debug.*`, `helper.*`, `output.*`, `source.*`, `math.*`, `color.*`, `logic.*`, `action.*`, `page.*`, `ui.*`) otherwise. Never `webarkit.*` unless it wraps a webarkit/webarkit tracker. `macro` is reserved for the macro node (#140) and never used for another.
- **Ports:** socket types from `src/core/sockets.ts`. Mark inputs `optional` or `multiple` where it applies.
- **Params:** kind, default, range. Mark `live: true` only if the factory can apply the change in `onParamChange` without a restart. A param the graph can drive gets an optional input of the same name (`AGENTS.md`, "Inputs override params").

If the type already exists, or the request renames or removes an existing node, port or param, or changes a socket type, a param kind or what a value means, stop: that is a format change (see `docs/agents/checklists/graph-review.md`), not a new node.

## 2. Write it

A plugin's node goes into the plugin instead of steps 1 to 3 (`AGENTS.md`, "Adding a node").

1. **Catalog:** add a `NodeDefinition` to `defs` in `src/nodes/catalog.ts`, in the section of its category. Metadata only, no runtime imports. A `three.*` or `babylon.*` node sets `engine` to the engine it needs (#138: the engine rule reads it; `tests/unit/engine-rule.test.ts` checks it).
2. **Factory:** implement it in the matching file of `src/runtime/nodes/` (or a new file for a new area). Use the lifecycle in `src/runtime/types.ts`: `init`, `update`, `onParamChange`, `dispose`. Copy the style of a nearby node of the same category.
3. **Registry:** import the factory in `src/runtime/registry.ts` and add it to `NODE_REGISTRY` under the same type, next to its neighbours in the catalog order.
4. **Test:** add a test in `tests/unit/` for the logic that does not need a browser (see `tests/unit/nodes.test.ts`).
5. **README:** add a row to the node table in `README.md`: type, status ✅, `inputs → outputs`, ⚡ for live params. Remove the matching "planned" row if there was one.
6. **CHANGELOG:** a new node is user-visible: add a line under `## [Unreleased]` → `### Added`.

## 3. Check it

- `npm run typecheck` and `npm test`.
- Run the `graph-reviewer` agent on the diff.
- If the node changes what the preview shows or logs, add an e2e check in `tests/e2e/` and run `npm run test:e2e` in the background.
