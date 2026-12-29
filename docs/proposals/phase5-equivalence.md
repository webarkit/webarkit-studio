# Phase 5 on Three.js and Babylon.js: what is equivalent (#215)

Phase 5 adds helpers drawn with lines and a bounding box query (#216), fog (#219), custom geometry (#220) and the NFT
dataset generator in the browser (#221). Each of these issues names an API on each engine and assumes they behave
alike. This report checks, by running code, whether they do and what each adapter must translate, as
[#129's report](scene-nodes-equivalence.md) did for Phase 4. Nothing in `src/` changed.

- **Versions:** `three` 0.186.1, `@babylonjs/core` 9.30.0, `@babylonjs/loaders` 9.30.0, `@playwright/test` 1.64.1, read
  from `node_modules` on `test/215-phase5-equivalence` (branched from `dev` at `b6f391b`). Node v24.21.0.
  `@webarkit/nft-marker-creator-app` 0.4.0 was installed outside the repository, in a throwaway probe folder (item 5).
- **Browser:** Playwright's Chromium revision **1248**, as in #129's header, installed by the locked Playwright, with
  no `PW_CHROMIUM_PATH`, rendering with ANGLE on SwiftShader. **Every pixel value below was measured on this revision.**
- **Output colour space:** every pixel claim holds with the renderers' default sRGB output. `three.renderer` can also
  output `srgb-linear` (`src/nodes/catalog.ts:637`), which skips Three.js's encode; with it, nothing was measured.
- **Machine:** a Windows 11 desktop. No phone or tablet was used.
- **Sources:** "run" is a test in this repository, or for item 5 a measured run of the probe; "source" is a package's
  own code in `node_modules`, with its path and line.

**Verdicts and tolerances** are #129's: see its sections "Verdicts" and "Tolerances (Chromium 1248, SwiftShader)". The
words used below (equivalent; equivalent with a translation; not equivalent; missing) mean what they mean there. The
geometry tolerance of 1e-4 mm also applies to bounds and line vertices; **same** (≤ 3/255 per channel) applies to every
pixel comparison across engines. Tolerances that are new here, each with its reason:

| Name | Value | Why |
|---|---|---|
| Against the fog model | ≤ 1/255 per channel | The model is a formula in float, compared with an 8-bit read: one level covers the rounding. It is a model, not a residual between engines |
| Line edges | exactly 1 px wide; each edge ±1 px of the expected one and of the other engine's, at 128 px | #129's ±2 px at 256 px for the spot cone, at half the size |
| Normals | each component within 5e-5 (`toBeCloseTo(x, 4)`) on a unit normal; an angle within 0.01° | Float32 normals from Three.js move the angle by about 1e-5° |

## Item 1: lines (for #216)

Tests: `tests/unit/conformance/lines.test.ts` (Node, Babylon.js on a right-handed `NullEngine`), and the describe
"conformance: lines" of `tests/e2e/conformance.spec.ts` (browser, 128 × 128, the scene at 1 px per mm). Three.js draws
`LineSegments` with `LineBasicMaterial`; Babylon.js draws `CreateLineSystem`.

| Behaviour | Verdict | Translation | Test | Source |
|---|---|---|---|---|
| The same segments' vertices | Equivalent | None: the same 18 numbers, in order, with no axis flip in right-handed mode | "three: the position attribute holds each segment's two ends, in order"; "babylon: getVerticesData(PositionKind) holds the same 18 numbers as the input and as Three.js" | run |
| Which Babylon.js call | Equivalent with a translation | `CreateLineSystem`: its indices are one pair per line (`[0,1,2,3,4,5]`). `CreateLines` on the same points strings them into a strip (`[0,1,1,2,2,3,…]`) | "babylon: CreateLineSystem draws segments, not a strip: indices are one pair per line; CreateLines strings the points" | run |
| An update, same segment count | Equivalent | `CreateLineSystem` with `instance` returns the same mesh, positions replaced, bounding box refreshed | "babylon: an update through instance keeps the mesh when the point count is the same" | run |
| An update, more segments | Equivalent with a translation | Through `instance`, Babylon.js returns the same mesh with the old vertex count (6, not 8) and the old indices: the extra segment is **dropped silently**. `setLines` must build a new `LinesMesh` when the count changes | "babylon: a different point count needs a new LinesMesh: instance leaves the vertex count and the indices as they were" | run |
| A 1 px line, antialias off | Equivalent | None: both draw the same pixels, edges [84, 85] on a row and [43, 44] on a column, alpha 255 on the line and 0 beside it | "a horizontal and a vertical 1 px line, antialias off on both: …" | run |
| A width above 1 px | **Missing** on Babylon.js; ignored by Three.js | Three.js `linewidth: 3` draws the same 1 px line as 1 on WebGL2. Babylon.js's `LinesMesh` and `CreateLineSystem` take no width. A helper cannot offer one | "Three.js, antialias off: linewidth 3 draws the same 1 px line as linewidth 1, so a helper cannot offer a width" | run; no `width` in `@babylonjs/core/Meshes/linesMesh.pure.js` or `Meshes/Builders/linesBuilder.pure.js` |
| Antialias on (the studio's default, granted on both) | Equivalent, on a pixel-centred axis-aligned line | None: the same edges, alpha 255 | "antialias on on both (the studio default), granted: a pixel-centred line keeps the same edges and alpha 255" | run |
| A colour `#rrggbb` | Equivalent with a translation | Three.js converts the hex to linear and encodes it back at output. Babylon.js's line shader writes the colour as given (`gl_FragColor=color`, no conversion), so it must get the **sRGB** values raw: `Color3.FromHexString(hex)`, with **no** `toLinearSpace`. This is the opposite of the PBR materials. `#8040c0` gives (128, 64, 192) on both, Δ 0; given the linear colour, Babylon.js draws (55, 13, 134) | "#8040c0, antialias off: Three.js converts the hex to linear and encodes it back; Babylon.js given the hex as is draws the same pixels"; "control, antialias off: Babylon.js given the linear colour draws it unencoded, darker than Three.js by more than same"; Node "colour: Three.js LineBasicMaterial.color.set('#8040c0') is converted to linear; Babylon.js LinesMesh.color is a Color3 used as given" | run; `Shaders/color.fragment.js:23`, `Meshes/linesMesh.pure.js:170` |
| The colour changed live | Equivalent | None: the geometry and the vertex buffer are untouched on both; each engine changes from its first frame, then Δ 0 | "colour changed live (#20a040 to #8040c0), antialias off: …"; Node "a colour change leaves the geometry and the vertex buffer untouched on both" | run |
| Alpha over a transparent clear | Equivalent | None at `mesh.alpha` 1: alpha 255 on the line with Babylon.js's `useVertexAlpha` on or off | "alpha over a transparent clear, antialias off: the line's pixels at alpha 255 on both (Babylon.js useVertexAlpha true / false)" | run |
| Draw order (Babylon.js `useVertexAlpha`) | Equivalent with a translation | From source only, not drawn: `useVertexAlpha` on (the default) sets `needAlphaBlending`, so Babylon.js draws the lines in the transparent pass. For an opaque helper, `useVertexAlpha: false` keeps them opaque. Read from source; the order against transparent meshes was not drawn | — | source, `Meshes/linesMesh.pure.js:67-73` |
| Fog on lines | Not equivalent, with the same params | From source only, the pixels not drawn: Babylon.js's line shader includes the fog without `PBR` (no decode, mixed before any encode), and the fog translation of item 3 does not reach it (`LinesMesh` draws with a `ShaderMaterial`) | Node "the line shader (color.fragment) includes fogFragment without PBR, so lines are not decoded" (`fog.test.ts`) | source, `Shaders/color.fragment.js:25`, `Meshes/linesMesh.pure.js:103` |

**Note on the colour.** The Node tests (`lines.test.ts`) could only pin the stored values, and left the colour
translation open. The pixels (e2e "conformance: lines") decided it: Babylon.js lines take the sRGB values unconverted.

## Item 2: bounding boxes (for #216)

Test: `tests/unit/conformance/bounds.test.ts` (Node, the real adapters, a fake Three.js renderer and Babylon.js
`NullEngine`). The seven core shapes sit in a group that is moved, turned 45° about X then 30° about Z, and scaled
(1, 2, 1); each mesh has its own matrix as well. The reference box is the eight corners of the core's
`geometryBounds()`, taken through the studio's matrices with no engine. Three.js gives `Box3.setFromObject`;
Babylon.js gives `getHierarchyBoundingVectors(true)`.

| Behaviour | Verdict | Translation | Test | Source |
|---|---|---|---|---|
| The world box (loose: the eight corners of the local box) | Equivalent | None. The engines agree within 1.35e-6 mm (torus knot, the largest); Three.js is within 2.2e-6 mm of the reference, Babylon.js within 3.0e-6 mm | "world box: Box3.setFromObject (precise false) and getHierarchyBoundingVectors agree within 1e-4 mm: <shape>" (7 tests) | run |
| A tight box (from the vertices) | **Missing** on Babylon.js | Three.js's `Box3.setFromObject(o, true)` is tighter on a turned shape: sphere by 23.8 / 26.6 / 19.4 mm, torus by 28.9 / 26.8 / 10.0 mm on X / Y / Z. Babylon.js's `getHierarchyBoundingVectors` has no precise mode. **This is an observation of the API, not a test of every Babylon.js call.** A tight box would have to be computed from the vertices, in the core | "world box, precise: Box3.setFromObject(o, true) is tighter on a turned sphere and torus, by more than 1 mm on an axis"; control "world box, precise: on a box, precise and loose agree within 1e-4 mm (its corners are vertices)" | run |
| The box in the parent's frame (#216's `bounds()`) | Equivalent with a translation | No engine call gives it. Computed from the local box through the object's own matrix, it is the same on both (Δ 0, within 8.3e-7 mm of the reference). The world box seen from a turned parent is **not** it: it is larger by 17.0 to 118.1 mm on an axis on the shapes reported (box +38.5 / 17.0 / 38.5 mm, sphere +63.5 / 26.6 / 55.8 mm, torus knot +118.1 / 36.7 / 115.7 mm). The core must define the box from the local box and the own matrix. For a group, from every descendant mesh's local corners through the matrices down to the parent's frame: the group's own box through its matrix is larger on a turned group (33.2 / 12.1 / 24.2 mm in the case measured) | "parent frame: the box of the eight local corners through the object's own matrix is the same on both: <shape>"; "parent frame: the world box seen from a turned parent is not the parent-frame box, it is larger by more than 1 mm: <shape>" (7 tests each); "a turned group in its parent's frame: each descendant's local corners through the matrices down to the parent are tighter than the group's own box through the group's matrix, by more than 1 mm on an axis" (plain maths on the core's boxes) | run |
| After `setGeometry` | Equivalent | None. Both follow the new geometry with no refresh call: the Babylon.js adapter's `setAllVerticesData(…, true)` rebuilds the bounding info; Three.js gets a new geometry with no cached box. (Babylon.js might have been expected to need `refreshBoundingInfo()`: it does not.) | "after setGeometry, <engine> reports the new world box with no refresh call (Babylon.js: no refreshBoundingInfo())" | run; `src/runtime/renderers/babylon-adapter.ts:595`, `three-adapter.ts:365-376` |
| A group with two meshes | Equivalent | None: the union of both children, within 1.7e-6 mm | "a group with two meshes: the <engine> hierarchy box includes both children" | run |
| An empty group | Equivalent with a translation | Three.js gives min +Infinity / max −Infinity; Babylon.js ±`Number.MAX_VALUE`. `bounds()` must turn both into one core value | "an empty group: Three.js gives an empty box (min +Infinity, max -Infinity), Babylon.js ±Number.MAX_VALUE" | run |
| A glTF model through `loadModel` | Equivalent | None. Two nodes sharing a square, under the group: the engines agree within 2.1e-6 mm. The box includes the adapters' upright turn, so it is in marker space (Z up) | "<engine>: the model's hierarchy box is the two squares' corners through upright, own and group matrices, within 1e-4 mm"; "Three.js and Babylon.js give the same model box within 1e-4 mm" | run |

In Node, Three.js's `GLTFLoader` needs a `ProgressEvent` global (its `FileLoader` reports progress with one, at
`three/build/three.core.js:45169`): the glTF describe defines a minimal one for its tests and removes it afterwards.
Babylon.js's loader runs under `NullEngine` with no help.

## Item 3: fog (for #219)

Tests: `tests/unit/conformance/fog.test.ts` with the model in `tests/unit/conformance/fog-model.ts` (Node), and the
describes "conformance: fog in the browser (centre of the view)", "conformance: fog, three distances", "conformance:
fog translated by a Babylon.js material plugin, tone mapping off (#215)", "… ACES on (#215)" and "conformance: fog
translated, what the plugin reaches (#215)" of `tests/e2e/conformance.spec.ts`. The plugin is
`tests/e2e/harness/three-fog-plugin.ts`. #129's rows on the formulas (linear, exp2 off-axis, exp, where the fog is
blended) stand as they are.

**Since #219.** The plugin moved into the adapter as `StudioFog` (`src/runtime/renderers/babylon-fog.ts`), with the
same key, replacement and mix, and the harness's copy is gone. The tables below stay as #215 measured them; their
tests went here, all in `tests/e2e/conformance.spec.ts`:

- "conformance: fog in the browser (centre of the view)" and "conformance: fog, three distances" keep their titles. They
  open Babylon.js with `fogTranslation: false`, so they still show Babylon.js's own fog.
- The "tone mapping off (#215)" describe's cases became entries of the "conformance: SceneHandle" table, named
  "fog (setFog), …": the six black-in-white cases, the coloured one, the three off-axis ones and the half-transparent
  plane. The table adds the shadow catcher and the lines left unfogged, a lit, coloured `scene.material` and a textured
  one, all `same` on both engines.
- "… ACES on (#215)" is now "conformance: fog through the adapter, ACES on (#219)", with the same assertions, through
  `SceneHandle.setFog`. Its ACES control without fog moved there from "what the plugin reaches".
- "conformance: fog translated, what the plugin reaches (#215)" is now "conformance: fog, what the StudioFog plugin
  reaches (#219)". It probes the adapter's primitive, the glTF square and a harness `PBRMaterial` in the adapter's
  scene, and adds a `PBRMaterial` in a scene the adapter did not make, which the plugin leaves alone. The control runs
  of each three-page test use an adapter made with `fogTranslation: false`.

### The cause of Babylon.js's extra fog: established

#129 measured more fog on Babylon.js than its own formula predicts, and could not say why. The cause is in
`@babylonjs/core/Shaders/ShadersInclude/fogFragment.js:4-9`: under `PBR`, the fog factor (the share of the object
kept) is decoded, `fog=toLinearSpace(fog)` (`:7`), before the mix. Under `USE_EXACT_SRGB_CONVERSIONS` (the adapter's
setting since #131), `toLinearSpace(float)` is the exact sRGB decode. The model is `pixel = encode(mix(fogL, objL,
decode(keep)))`, before Babylon.js's image processing encodes it; Three.js mixes in sRGB, after its encode.

The model reproduces #129's four measures within 1 level. As ruled, #129's measured constants are kept here beside the
model's values (black unlit plane in white fog, 8-bit sRGB, R = G = B):

| Case | #129's constant (Babylon.js) | Model (Babylon.js) | Measured (Babylon.js) | Three.js measured / model |
|---|---|---|---|---|
| linear 100–1000, 200 mm | 133 | 133.0 | 133 | 9 / 8.7 |
| linear 100–1000, 500 mm | 222 | 222.1 | 222 | 106 / 106.3 |
| exp2 0.002, 200 mm | 150 | 149.8 | 150 | 38 / 37.7 |
| exp2 0.002, 500 mm | 242 | 242.1 | 242 | 161 / 161.2 |

The other readings fail: without the decode the model gives 93.7, 177.9, 107.3 and 208.2; with a 2.2 power for the
decode and the encode, 130.3, 220.4, 146.8 and 241.7, which misses the 1-level bound by up to 3 levels.

**The fog colour** is given to Babylon.js in sRGB: PBR binds the fog with `linearSpace = true`
(`Materials/PBR/pbrBaseMaterial.pure.js:1763`), and `BindFogParameters` then converts `scene.fogColor` itself
(`Materials/materialHelper.functions.js:44`). The harness used to give it in linear, so it was decoded twice; with a
coloured fog this showed (69 / 73 / 133 before, 80 / 106 / 178 after, model 79.7 / 105.8 / 177.7).

| Behaviour | Verdict | Translation | Test | Source |
|---|---|---|---|---|
| Babylon.js PBR decodes the fog factor | Not equivalent, with the same params | The cause of the rows below: Babylon.js mixes with the factor decoded, Three.js with it as computed | "Babylon.js PBR decodes the fog factor: fogFragment has \"#ifdef PBR / fog=toLinearSpace(fog)\""; "toLinearSpace(float) is the exact sRGB decode under USE_EXACT_SRGB_CONVERSIONS"; "Babylon.js PBR: encode(1 − decode(keep)) gives 133, 222, 150, 242 within 1 level"; e2e "<case>: each engine follows its model (Three.js after the encode, Babylon.js with the factor decoded); not equivalent" (4 cases) | source, `Shaders/ShadersInclude/fogFragment.js:4-9`, `Shaders/ShadersInclude/helperFunctions.js:44-51` |
| The fog colour is given in sRGB | Equivalent with a translation | An input rule: `scene.fogColor = Color3.FromHexString(hex)`, no `toLinearSpace` | "Babylon.js PBR binds the fog colour in linear: scene.fogColor is given in sRGB" | source, as above |
| The same params, three distances (200, 500, 800 mm) | **Not equivalent, with the same params** | Each engine within 1 level of its own model: linear 9 / 106 / 223 on Three.js against 133 / 222 / 250 on Babylon.js; exp2 38 / 161 / 235 against 150 / 242 / 254. More than `LOOK` (8/255) apart at every distance, the smallest gap at 800 mm (27 linear, 19 exp2) | e2e "<mode>, <d> mm, black in white fog: each engine within 1 level of its model; not equivalent" (6 tests) | run |
| A coloured object in a coloured fog | **Not equivalent, with the same params** | `#808080` in `#3060c0`, linear 100–1000, 500 mm: Three.js 95 / 115 / 155, Babylon.js 80 / 106 / 178 (−15 / −9 / +23, more than `LOOK`). At the same fog amount, 0.417 at 500 mm, the two models differ by 21.3/255. The best single fog amount on Babylon.js, searched on the models, still misses by 6.6/255 at 500 mm, above `same`; at 200 mm it fits within 0.9/255. So a change of the params alone brings them together at 200 mm, not at 500 mm, on the models (computed in Node, not drawn) | e2e "#808080 in #3060c0 fog (linear 100–1000), 500 mm: each engine within 1 level of its model; not equivalent, the difference across engines reported"; Node "the two models differ by more than 3/255 at the same fog amount (21.3/255 at 0.417, the amount at 500 mm)"; "the best single Babylon.js fog amount, linear 100–1000 at <d> mm: …" (200 and 500 mm) | run |
| The transparent clear colour | Equivalent | None: where nothing is drawn alpha stays 0 on both; fog is mixed into drawn fragments only. A plane at opacity 0.5 gives alpha 128 on both (asserted within `same`), with half of each engine's opaque fogged colour (47 / 57 / 77 on Three.js, 40 / 53 / 89 on Babylon.js, logged) | e2e "the transparent clear colour stays transparent under fog" | run |
| With the plugin below, tone mapping off | **Equivalent with a translation (a Babylon.js material plugin)** | See "The translation". Δ 0 in every case: black in white at three distances, both modes; coloured; off-axis (centre, edge, corner); opacity 0.5 (RGBA). Measured on unlit surfaces and on a black lit box only | e2e "fog <case>, centre: Babylon.js with the plugin the same as Three.js, without it not"; "fog <case>, off-axis (AR projection: centre, edge, corner): Babylon.js with the plugin the same as Three.js, without it not"; "fog on a half-transparent plane (#808080, opacity 0.5) in #3060c0 linear fog at 500 mm: colour and alpha the same with the plugin, without it not" | run |
| With the plugin, ACES on both | Equivalent with a translation for a black object (Δ 0); a residual of 22 levels on a coloured one, from the tone curves (#137) | See "ACES" | e2e "fog <case>, centre / off-axis …: with the plugin, Babylon.js is Three.js less (1 − amount) of the ACES gap (#137), without it not"; "fog control for ACES: the #808080 plane without fog, Three.js against Babylon.js (the tone curves alone)" | run |
| Exp (`1 − exp(−ρd)`) | **Missing** on Three.js (as #129) | Babylon.js `FOGMODE_EXP` only; the plugin leaves it to Babylon.js's own mix | "exp: Babylon.js only (FOGMODE_EXP); Three.js has no plain exponential fog" | source |

### The translation: a material plugin

The approach that ran: **mix after the image processing, with Babylon.js's own mix removed by a regex key**. #129
defines a translation as a fixed mapping (a rotation, a renamed option, a constant factor, a changed default); a shader
plugin goes beyond that, since it changes the shader Babylon.js compiles, and the verdict below uses the word in that
wider sense.

- Babylon.js's `FOG` define stays on, so its fog varying and uniforms (`vFogDistance`, `vFogInfos`, `vFogColor`) stay
  declared and bound.
- A `!`-regex key, `'!(\\w+)\\.rgb=mix\\(vFogColor,\\1\\.rgb,fog\\);'`, neutralises Babylon.js's own mix for linear and
  exp2 (it is kept for `FOGMODE_EXP` only). The plugin's code runs as the effect's `processCodeAfterIncludes`
  (`Materials/PBR/pbrBaseMaterial.pure.js:1194`, `Engines/Processors/shaderProcessor.js:33`), so the key sees the
  expanded include, `finalColor.rgb=mix(vFogColor,finalColor.rgb,fog);` (`Shaders/pbr.fragment.js:623`).
- At `CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR`, after the image processing (tone mapping, then the sRGB encode), as in
  Three.js, the plugin mixes with Three.js's formula: the view depth `-vFogDistance.z`, `smoothstep(start, end, depth)`
  for linear, `1 − exp(−ρ²d²)` for exp2, and the fog colour encoded back with `toGammaSpace`.
- It is registered for every `PBRBaseMaterial` with `RegisterMaterialPlugin`; nothing is attached per material.

**Verdict:** equivalent with a translation (a Babylon.js material plugin), measured on unlit surfaces and on a black
lit box; with ACES on, a residual of 22 levels on a coloured object; the materials it does not reach are named below.

The harness's `fogProbe()` reads each drawn mesh's compiled fragment shader: with the plugin, Babylon.js's mix is gone
and the plugin's code is there; without it, the mix is there once. Three cases run it (the harness's material, the
adapter's primitive, the glTF model). Every other case would also catch a missed key in its pixels, since a missed key
fogs twice.

**Failing first:** with the plugin forced off, 21 cases failed and 3 passed (the two ACES coloured cases, then
written as `test.fail`, and the no-fog control). The ACES cases now assert the residual (see "ACES"); 37 fog cases
pass and no `test.fail` remains in the fog describes.

### Every material a fogged scene can hold

| In a scene | Three.js | Babylon.js | Reached by the plugin? | Status |
|---|---|---|---|---|
| `scene.material` / `scene.primitive` | `MeshStandardMaterial` / physical | `PBRMaterial` (`threeLikePbr`, `src/runtime/renderers/babylon-adapter.ts:150`) | yes, by the global registration | Tested: "fog through the adapter: a black scene.primitive box (the adapter's own PBRMaterial) in white linear fog at 500 mm", Δ 0 (222 without the plugin) |
| `scene.gltf` | the loader's materials | `PBRMaterial` from the loader (`@babylonjs/loaders/glTF/2.0/glTFLoader.pure.js:354`), unless `useOpenPBR` or `KHR_materials_openpbr` (`:323`) | yes for `PBRMaterial`; yes for `OpenPBRMaterial`, by its class name (a `PushMaterial`, not a `PBRBaseMaterial`: `babylon-fog.ts` does not import it) | Tested: "fog through the adapter: a black unlit glTF square (the loader's materials) in white linear fog at 500 mm", Δ 0. OpenPBR: `openpbr.fragment.js:290-292` has PBR's three lines (`#include<fogFragment>(color,finalColor)`, `pbrBlockImageProcessing`, `CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR`), the material passes the plugins' code as `processCodeAfterIncludes` and binds the fog in linear (`openpbrMaterial.pure.js:2696`); it does not define `PBR`, which only changes the mix the plugin keeps for `FOGMODE_EXP`. Tested on an `OpenPBRMaterial` the harness makes (Three.js `MeshStandardMaterial`): "fog through the adapter: a black OpenPBR plane … in white linear fog at 500 mm", Δ 0 (178 without the plugin, 106 on Three.js), and the SceneHandle cases "fog (setFog) on an OpenPBR plane", black in white linear, white exp2 and #3060c0 linear at 500 mm, `same`. A glTF with `KHR_materials_openpbr` was not loaded |
| `scene.shadowCatcher` | `ShadowMaterial` | `BackgroundMaterial` `shadowOnly` (`babylon-adapter.ts:840`) | **no**: its effect is created with no `processCodeAfterIncludes` (`Materials/Background/backgroundMaterial.pure.js:778`) | Excluded. It keeps Babylon.js's own fog (`Shaders/background.fragment.js:216`) |
| Lines (#216) | `LineBasicMaterial` | `LinesMesh` (`ShaderMaterial`, `Meshes/linesMesh.pure.js:103`) | **no** | Excluded: lines need their own translation, or no fog |
| `babylon.nodeMaterial` | — | `NodeMaterial` | no | Excluded: its graph decides |
| `three.script` | what the script makes, in the studio's Three.js scene | — | n/a | Fogged as Three.js fogs it, unless the script's materials set `fog: false` or the script sets its own scene fog |
| `three.renderScript` | its own renderer and scene | — | n/a | Not reached |

### ACES

With ACES on both engines, a black object in white fog is Δ 0 with the plugin. A `#808080` object in `#3060c0` fog
gives 102 / 122 / 162 on Three.js and 80 / 100 / 140 on Babylon.js with the plugin, at the centre and off-axis. Without
fog the same plane is 141 on Three.js and 104 on Babylon.js: the two ACES curves differ before any fog (#137 does not
promise them equal). Both engines mix after the encode, so Babylon.js = Three.js − (1 − amount) × (T − B), where T and B
are each engine's tone-mapped object without fog; at 500 mm the amount is 0.417, which predicts 80.4 / 100.4 / 140.4.
The tests assert that prediction. None of the 22 levels comes from the fog.

### What "exponential" means

Exp2 on both: Three.js `FogExp2(color, density)` is `1 − exp(−ρ²d²)` on the view depth; Babylon.js `FOGMODE_EXP2` with
`fogDensity` = ρ is the same formula on the radial distance, and with the plugin on the view depth. The density is in
1/mm, the scene's unit. Linear is Three.js's `smoothstep(near, far, depth)`, which Babylon.js computes only with the
plugin.

## Item 4: custom geometry (for #220)

Tests: `tests/unit/conformance/custom-geometry.test.ts` (Node) and the describe "conformance: custom geometry shown" of
`tests/e2e/conformance.spec.ts` (browser, unlit materials, tone mapping and antialias off). #129's rows (winding,
unindexed geometry, RGB colours) stand; the harness's triangle and quad give Babylon.js each triangle's last two corners
swapped, as the adapter does.

| Behaviour | Verdict | Translation | Test | Source |
|---|---|---|---|---|
| Normals computed when missing | **Not equivalent** | Three.js weights by area: (0.20187, 0.04659, 0.97830) at a fan's shared vertex. Babylon.js does not: (0.47863, 0.21514, 0.85125), 20.044° apart. On the adapter's reversed indices, Babylon.js's normal points **inward** with `useRightHandedSystem: true`, and `mesh.createNormals` in the studio's right-handed scene does the same. Only copying works: the core (or Three.js's `computeVertexNormals`) computes, and the Babylon.js adapter copies, as `babylonVertexData` already does for the core shapes. Babylon.js must not compute them | "normals: Three.js weights by area, Babylon.js does not (20.04° apart on this fan); on the adapter's reversed indices Babylon.js points outward without useRightHandedSystem and inward with it, as mesh.createNormals does in the studio's scene" | run; `@babylonjs/core/Meshes/abstractMesh.pure.js:2309` |
| Normals of an unindexed geometry | Equivalent with a translation | Copy the normals (computed by the core or Three.js): flat on both (each vertex its face's normal); Babylon.js on the generated 0..n−1 reversed, with `useRightHandedSystem`, gives them negated | "normals, unindexed: both give each vertex its face's normal; Babylon.js's, on the adapter's 0..n−1 indices reversed with useRightHandedSystem, is negated" | run |
| Vertex colours, RGB | Equivalent (as #129) | None: Babylon.js infers stride 3 from the count. No padding to RGBA is needed: the e2e triangle gives Babylon.js its 9 colour values as they are (3 a vertex), and draws 188 / 137 / 225, alpha 255, the same as Three.js | #129's "vertex colours given as RGB to Babylon.js: it infers stride 3 from the count, and keeps them as given"; e2e "vertex colours on an unlit triangle, (0.5, 0.25, 0.75) at every vertex: …" | run |
| Vertex colours as shown | Equivalent | None between the engines: both read the values as **linear**. (0.5, 0.25, 0.75) gives 188 / 137 / 225 on both (as sRGB it would be 128 / 64 / 191). A studio colour, which is sRGB, must be converted to linear for **both** engines, or the value documented as linear | e2e "vertex colours on an unlit triangle, (0.5, 0.25, 0.75) at every vertex: both engines read them as linear, the same pixels with no translation" | run |
| Vertex colours RGBA, alpha | Equivalent with a translation | Flags only: Three.js `vertexColors` and `transparent`; Babylon.js `mesh.hasVertexAlpha = true` (stride 4 is kept, but `hasVertexAlpha` stays false, so `VERTEXALPHA` and blending stay off). With the flags, alpha 0.5 gives 94 / 68 / 112 / 128 on both; without them both draw opaque (alpha 255). On Babylon.js, a material's transparency mode wins over `hasVertexAlpha`: the adapter's `PBRMATERIAL_OPAQUE` (opacity 1, `babylon-adapter.ts:556-557`) keeps the mesh opaque, so the material needs `PBRMATERIAL_ALPHABLEND` | Node "colours RGBA: Three.js keeps itemSize 4, with vertexColors and transparent off by default; Babylon.js keeps stride 4 but hasVertexAlpha stays false, so VERTEXALPHA and blending are off until it is set"; Node "colours RGBA with a transparency mode: Babylon.js's PBRMATERIAL_OPAQUE, as the adapter sets at opacity 1, does not blend even with hasVertexAlpha; PBRMATERIAL_ALPHABLEND does"; e2e "RGBA vertex colours, alpha 0.5, with the flags (Three.js transparent, Babylon.js hasVertexAlpha): framebuffer alpha 128 and the same RGBA on both"; "control: RGBA vertex colours, alpha 0.5, without the flags: both draw opaque (alpha 255), the alpha dropped" | run; `three/src/renderers/webgl/WebGLPrograms.js:311`, `@babylonjs/core/Materials/material.pure.js:933-943` |
| UVs as given, with a data texture | Equivalent | None: Three.js `DataTexture` (`flipY` false) and Babylon.js `RawTexture` (`invertY` false) put each of four texels in the same quadrant, the data's first row at v = 0. `invertY: true` swaps the rows. The Three.js texture's colour space must be set explicitly (the test sets `SRGBColorSpace`; Babylon.js's `RawTexture` reads sRGB by default) | e2e "uvs: a quad with a 2 × 2 data texture (four texels): each quadrant shows the texel its uvs name, the same on both with the uvs as given"; "control: Babylon.js RawTexture with invertY swaps the top and bottom rows of texels" | run |
| The custom data through `babylonVertexData` | Equivalent with a translation | Run since #220. `babylonVertexData(spec)` now calls `babylonVertexDataFrom(geometry: BufferGeometry)` on `threeShape(spec)`, and the custom shape goes through it too: positions, normals, uvs and colours (stride 3 or 4) copied as given, 0..n−1 generated when there is no index, each triangle's last two corners swapped. No axis turn applies to custom data. Through the adapters (`createGeometry` / `setGeometry` with a custom spec read by the core), the browser gives the same pixels on both engines, Δ 0 in every region measured: a counter-clockwise triangle drawn and a clockwise one culled; an unindexed one drawn, the same edges; RGB (0.5, 0.25, 0.75) unlit 188 / 137 / 225; the core's normals on #215's fan, lit, 101 / 100 / 98 at three places; given normals 97 → 67 when turned from the light; RGBA 0.5 on the mesh's own material 51 / 37 / 61 / 128 beside the RGB one at 102 / 74 / 123 / 255; under a shared material 94 / 68 / 112 / 128, then 46 / 68 / 56 / 128 after a live `setMaterial`, still blended; a box sharing the material with an RGB mesh unchanged at 204 / 153 / 102 while the mesh draws 149 / 80 / 89; uvs with the quadrants image, each quadrant its colour; a live `setGeometry` from RGB to none gives the material's own 204 / 153 / 102; an empty geometry draws nothing beside a box; one RGBA mesh overlapping itself, far quad after near, blends both on both engines, 64 / 0 / 127 / 192; an RGBA quad at vertex alpha 0.75 under a shared material at opacity 1 whose map has a transparent centre: the map's alpha counts on both, 141 / 103 / 168 / 191 beside the cutout and 0 / 0 / 0 / 0 in it (Babylon.js reads a map's alpha only with `useAlphaFromAlbedoTexture`, which the adapter sets on the mesh's copy with RGBA colours; Three.js multiplies it in whatever the transparency) | Node "custom geometry through the adapter's conversion, babylonVertexDataFrom (#220, the reuse precondition)" (`tests/unit/conformance/custom-geometry.test.ts`), the regression guard `tests/unit/conformance/babylon-vertex-data.test.ts`, `tests/unit/conformance/custom-geometry-adapters.test.ts`; e2e, the "custom geometry, …" cases of "conformance: SceneHandle" | run; `src/runtime/renderers/babylon-adapter.ts:188-214` |

**Not measured yet:** a custom mesh without uvs under a textured `scene.material`. Three.js samples the texture at
uv (0, 0) for every vertex, while Babylon.js may drop the texture: no case covers it on either engine.

## Item 5: the NFT generator in the browser (for #221)

This item is a **run**, not a test: the probe lives outside the repository and was never committed (as ruled
before the runs). Its files are a CLI wrapper (`hook.cjs`, `run-cli.sh`), a module worker (`worker.mjs`), a page and a static
server, and a Playwright driver (`drive.mjs`) on Chromium 1248.

**The image:** `src/pinball.jpg` of webarkit/NFT-Marker-Creator-App at tag `0.4.0`, commit
`f7f2d7c7f5ef8aa1e8aa4ec4c74769f16b3be799` (the installed package's version), 782 578 bytes, SHA-256
`0cabc118e4a844230cfe741aa70f2df6cda1e2cd05bbfe37848d1595a410b5df`. 1637 × 2048 px, 3 channels, density 220.

**What ran:**

| Run | Build | Input | `createNftDataSet` time | Memory | Files |
|---|---|---|---|---|---|
| CLI, `--max-old-space-size=4096` | `build/NftMarkerCreator_wasm.js` (Node) | decoded by sharp | 227.8 s (228.6 s in all) | Node maxRSS 487 MB; JS heap peak 139 MB | A |
| CLI, `--max-old-space-size=256` | the same | the same | 214.9 s (215.5 s in all) | Node maxRSS 447 MB; JS heap peak 102 MB | A |
| Browser, raw | `build/NftMarkerCreator_ES6_wasm.js` in a module worker | the exact pixels, dpi, size, channels and params the CLI passed | 224.0 s | not valid for this run (see below) | A |
| Browser, decode ×3 | the same | `pinball.jpg` decoded in the worker (`createImageBitmap`, `OffscreenCanvas`, RGBA to RGB), dpi 220 passed in | 237.5 / 214.8 / 220.7 s; decode 240 / 98 / 63 ms; module init 138 / 84 / 44 ms | wasm heap 256 MB each; largest Chromium process's peak working set 372.9 / 371.3 / 371.3 MB | A |

**A**, the same three files in every run: `pinball.iset` 316 222 bytes (SHA-256 `13a832944e40c55d92cd9ce3f5c9475d9cfbdace958c5da7af89dac85d315a58`),
`pinball.fset` 26 408 bytes (`245933aa9b3a86c143bc1559ade7afbc2ccf0250916e5cf622f83c15198191ef`), `pinball.fset3`
931 636 bytes (`53634a9ad64ec63cfcc76f2fdf95456441d1b48dbf9a8979d42916b729428239`). The builds write them as
`tempFilename.iset`, `.fset` and `.fset3` in their Emscripten file system (`src/NFTMarkerCreator.js:183-185`); the probe
renamed them.

**What each memory figure measures:**

- **Node maxRSS:** `process.resourceUsage().maxRSS`, the peak resident set of the Node process.
- **JS heap peak:** `process.memoryUsage().heapUsed`, sampled every 20 ms. V8's heap only; the wasm memory is outside
  it (the CLI's `external` was 273 MB at the end).
- **wasm heap:** the size of the module's `WebAssembly.Memory` after the run, captured from the instance as it is
  created (the ES6 build exports neither `HEAPU8` nor its memory). Emscripten's heap only grows, so this is its peak.
- **Peak working set:** `PeakWorkingSet64` of each Chromium process the driver launched, read with PowerShell before
  the browser closes. The worker runs in the renderer process, so the largest process's peak bounds the worker's, with
  the page and the renderer's own overhead in it.
- **Not measured:** the worker's JS heap. The browser figures are the wasm heap and the peak working set only.
- **The raw run's memory is not valid:** in that run the wasm memory was not captured yet, and the process list included
  other Chromium processes. The probe was fixed before the decode runs.
- **The machine** is a Windows 11 desktop. Some runs shared it with other work: the 256 MB CLI run ran while other tests
  were running, and decode runs 2 and 3 may have overlapped an e2e run. The times are a desktop's, under some load.

**Findings:**

| Behaviour | Result | Run or source |
|---|---|---|
| The ES6 build in a Web Worker in Chromium | Works: a module worker imports it, generates and reads the three files from its file system | run |
| The same output as the CLI | Byte for byte, from the CLI's own pixels (raw) and from Chromium's own decode of the JPEG | run |
| The same pixels as sharp | Compared directly, with no generation: the RGB array decoded in the worker (`createImageBitmap`, `OffscreenCanvas`, RGBA reduced to RGB) and the array the CLI passed to `createNftDataSet` are both 10 057 728 bytes, SHA-256 `448cc3eeb909994365108b079cc8adbf2fd7a663c25d574c6539c09fb9ba48dc`, with no byte different | run |
| Deterministic | Yes: the CLI at two heap limits and the three browser decode runs give the same three SHA-256 | run |
| Time | About 215 to 238 s on this desktop, in Node and in the browser alike | run |
| Where the CLI raises Node's memory limit, and what for | `src/NFTMarkerCreator.js:1-10`: when `NODE_OPTIONS` is unset, it sets `--max-old-space-size=4096` and respawns itself (the comment says "Set memory limit to 4GB"; no other reason is given). That limit is V8's old space, the JS heap, not the wasm memory | source |
| Is the 4 GB needed for this image | No. With `NODE_OPTIONS` unset, Node v24.21.0's own heap limit on this machine is 4288 MB (`v8.getHeapStatistics().heap_size_limit`, measured with no flag), so the CLI's 4096 does not raise it here. With `--max-old-space-size=256` (V8 reported a heap limit of 448 MB) the run succeeds with the same files, and the JS heap peaked at 102 MB (139 MB with 4096). Larger images were not tried | run |
| The browser build's heap limit | Growable up to 2 GiB (`getHeapMax=()=>2147483648` in `build/NftMarkerCreator_ES6_wasm.js`); 256 MB was enough here | source, run |
| Where the dpi comes from | The CLI reads `metadata.density` from sharp (220 for this image), or uses 150 with a warning (`src/NFTMarkerCreator.js:311-315`, and `:365-369`). A canvas gives no density: the probe passed 220 in | source |
| The `-NoConf` flag | Inverted, and spelt differently from its documentation. The parser matches `-NoConf` exactly (`src/cli/parseArgs.js:33-34`), which sets `noConf = true`, and the CLI then **asks** for confirmation (`src/NFTMarkerCreator.js:164-165`). The package's README documents `-noConf`, "Skip the confidence confirmation prompt" (`README.md:90`). The parser does not match that spelling, and pushes every argument it does not recognise into `params` (`src/cli/parseArgs.js:60-61`), which the CLI joins into `paramStr`, the last argument of `createNftDataSet` (`src/NFTMarkerCreator.js:168`): `-noConf` reaches the generator as an unknown option. What the generator does with it was not checked (the runs here passed none: `paramStr` was empty). Without either flag, the CLI does not ask | source |
| A module worker and a top-level `await` | The first decode attempt hung: a top-level `await` before `onmessage` was set lost the posted message. The worker imports the build without awaiting at the top level | run |
| The trackability check reads them | Yes. `npm run trackability -- <dataset>` (`scripts/trackability.mjs`, which calls `checkTrackability` on the `.fset3` and `.fset` through `checkDatasetFiles`) | run |

**Trackability** (exit 0 for each):

| Dataset | Rating | Size | Detection points | Coverage | Repetition | Tracking points | Tracking coverage |
|---|---|---|---|---|---|---|---|
| Generated by the CLI (4096) | good | 189 × 236.5 mm at 220 dpi | 647 | 1 | 0.167 | 271 | 0.516 |
| Generated in the browser (decode run 1) | identical to the CLI's | | | | | | |
| The demo's `public/data/DataNFT/pinball` (from `npm run assets`) | good | 893 × 1117 px, 189 × 236.4 mm at 120 dpi | 636 | 1 | 0.168 | 165 | 0.719 |

The demo's dataset is smaller (`.fset` 12 288, `.fset3` 640 324, `.iset` 125 925 bytes) and was made at 120 dpi, so it
is not byte-comparable; it may come from another source image.

## What each Phase 5 issue must do

### #216, helpers and bounds

- **Lines:** `createLines` with Babylon.js's `CreateLineSystem`, never `CreateLines`. `setLines` updates in place
  through `instance` only when the segment count is the same; otherwise it builds a new `LinesMesh`, because Babylon.js
  drops added segments silently.
- **Colour:** Three.js takes the hex string; Babylon.js takes `Color3.FromHexString(hex)` **raw**, with no
  `toLinearSpace`, unlike the PBR materials. Live on both.
- **No width param:** both draw 1 px, and neither engine can draw wider through these APIs.
- **Opaque helpers:** `useVertexAlpha: false` on Babylon.js keeps them out of the transparent pass (from source; the
  draw order was not measured).
- **`bounds()`:** the loose box (the local box's eight corners) is the one both engines give. The box "in the parent's
  frame" must be computed by the core from the local box and the object's own matrix (or the parent's inverse world
  times the object's world, on the local corners), never from the engine's world box. That recipe is for a mesh. For
  a group, the core takes every descendant mesh's local corners through the matrices down to the parent's frame, never
  the group's own box through the group's matrix: on a turned group the second is larger (by 33.2 / 12.1 / 24.2 mm on
  X / Y / Z in the case measured). #216 decides which of the two `bounds()` shows; they differ. An empty object gets
  one core value (null, or an empty box). No refresh is needed after `setGeometry`. A model's box from `loadModel` is already in
  marker space.
- **Fog:** lines are not reached by #219's translation. Helpers are not fogged on either engine (decided 2026-12-09,
  in the maintainer's comment on #219); the pixels of fogged lines were not measured.

### #219, fog

- **The cause of Babylon.js's extra fog is known** (the decoded factor), and so is the colour rule (`scene.fogColor` in
  sRGB). With the same params, the engines are not equivalent.
- **A common `scene.fog` is possible only with the translation:** a Babylon.js material plugin, as above, which
  gives Δ 0 with tone mapping off (the studio's default), measured on unlit surfaces and on a black lit box only. Without it, #129's proposal
  stands: `three.fog` / `babylon.fog`. Decided 2026-12-09: #219 takes the common `scene.fog`, with the plugin.
- **The plugin is page-global:** `RegisterMaterialPlugin` reaches every PBR material created afterwards, including a
  user's own Babylon.js code and a second scene. The adapter should register it once and act only for its own scenes.
- **Register again on each engine:** Babylon.js drops every registered plugin when the last engine is disposed
  (`Materials/materialPluginManager.pure.js:379-381`), so a graph restart loses it.
- **The regex key is tied to @babylonjs/core 9.30.0's include text** (`fogFragment.js`). A test that reads the
  compiled shader, as the harness's `fogProbe()` does, must stay with it, so that an update which brings Babylon.js's
  mix back fails a test.
- **Not reached:** `BackgroundMaterial` (`scene.shadowCatcher` keeps Babylon.js's fog), lines, `NodeMaterial` and three.js Render Script;
  OpenPBR glTF materials are reached by class name and translated as PBR (Δ 0 measured). A three.js Script is
  in the studio's Three.js scene and is fogged as Three.js fogs it. The node's description says so. Decided
  2026-12-09, in the maintainer's comment on #219: `scene.shadowCatcher` and #216's helpers are not fogged on either
  engine.
- **"Exponential" is exp2**, density in 1/mm, on both. Three.js has no plain exponential fog; `FOGMODE_EXP` can only be
  a `babylon.*` option.
- **ACES:** with tone mapping on, a coloured object keeps the two tone curves' difference (22 levels in the coloured
  case); that is #137's, not the fog's.

### #220, custom geometry

- **Winding and indices** as #129 said: reverse each triangle for Babylon.js; generate 0..n−1 (reversed) when there
  are no indices.
- **Normals:** computed by the core, or by Three.js's `computeVertexNormals` (area-weighted), and copied to Babylon.js.
  Never `VertexData.ComputeNormals` or `createNormals` on Babylon.js: unweighted, and inward with the studio's
  right-handed flag.
- **RGB colours need no padding.** RGBA needs the flags: Three.js `vertexColors` and `transparent`; Babylon.js
  `mesh.hasVertexAlpha = true`. That flag is enough only when the material sets no transparency mode. The adapter's
  `scene.material` sets `PBRMATERIAL_OPAQUE` at opacity 1, which wins over `hasVertexAlpha`, so #220 must set
  `PBRMATERIAL_ALPHABLEND` when the geometry carries alpha.
- **Colours are read as linear on both:** a `meshData` colour given in sRGB, as the studio's other colours are, is
  converted to linear for both engines; otherwise the value's documentation says linear.
- **UVs as given** match on both with a data texture; set the Three.js texture's colour space explicitly.
- **The adapter:** extract `babylonVertexData`'s inline conversion (`babylon-adapter.ts:176-189`) into a function that
  takes a `BufferGeometry`, add the colours, and have the core shapes use it too. No axis turn applies to custom data.

### #221, the generator

- **The build:** `build/NftMarkerCreator_ES6_wasm.js`, imported in a module worker, gives the CLI's files byte for
  byte. The worker must set `onmessage` before awaiting anything at the top level.
- **The decode in the worker:** `createImageBitmap` and an `OffscreenCanvas`, RGBA reduced to RGB, gave the same RGB
  array as sharp for this image, compared byte for byte.
- **The dpi:** a canvas does not give it. The worker must read the image's density from the file itself (JPEG or PNG
  header), or ask the author, and fall back to 150 as the CLI does. The dpi sets the marker's size in mm.
- **The 4 GB:** it is the CLI's setting of V8's JS heap limit (`--max-old-space-size=4096`, with a respawn; Node
  v24.21.0's own limit on this desktop, measured with no flag, is already 4288 MB), not a need
  of the generator for this image: 256 MB worked. In the browser the limit that matters is the wasm heap (256 MB here,
  growable to 2 GiB).
- **The time:** almost four minutes on a desktop, so progress and a way to cancel matter. A phone is likely slower;
  the tablet and phone measures remain #221's.
- **The rating:** `checkTrackability()` reads the generated `.fset3` and `.fset`; the browser's dataset rates the same
  as the CLI's.
- **`-NoConf`** is inverted in the CLI: the flag makes it ask. The README's `-noConf` is not matched; it reaches the
  generator as an unknown option in `paramStr`, and what the generator does with it was not checked. Any text that
  describes the CLI step should not tell users to pass either to skip a prompt. `docs/agents/creative-tools.md:106`
  tells users to pass `-noConf`: #221 drops it there.

## What this report could not tell

- **Real GPUs:** every pixel value holds for SwiftShader on Chromium 1248. A phone GPU may differ.
- **Output colour space:** Three.js with `outputColorSpace` `srgb-linear`; every case ran with the default sRGB output.
- **Lines:**
  - diagonal lines, and lines off pixel centres or on a pixel boundary, where antialias and the engines'
    rasterisation may differ;
  - lines below full opacity;
  - the draw order of Babylon.js lines in the transparent pass against transparent meshes;
  - fewer segments through `instance` (stale vertices past the new count, not asserted);
  - fogged lines.
- **Bounds:** skinned or animated models; vertices changed in place outside `setGeometry`.
- **Fog:**
  - the adapter's own blending (`ALPHA_LAYER_ACCUMULATE`) and premultiplied alpha under fog with the plugin (the plugin
    handles `PREMULTIPLYALPHA` in code, untested);
  - the plugin with `useExactSrgbConversions` off (only the exact sRGB curve was measured);
  - the WGSL (WebGPU) path: the source assertions pin the GLSL shaders;
  - off-axis on a real 640 × 480 canvas: the 640 × 480 projection's rays were read on a 128 × 128 canvas;
  - Babylon.js's `FOGMODE_EXP` against anything;
  - lit, coloured or textured PBR surfaces under the plugin (only unlit surfaces and a black lit box were fogged with it);
  - the materials the plugin does not reach.
- **Custom geometry:**
  - Three.js's `DataTexture` with its default colour space (`NoColorSpace`);
  - the quad's raw winding (only the translated quad ran);
  - uvs with an image texture;
  - colours given in sRGB with an inexact curve.
- **The generator:**
  - any image other than `pinball.jpg`, including larger ones, PNG, an image with an alpha channel, a grey image, an
    EXIF-rotated image, or one with a colour profile;
  - the threaded build and the minified one;
  - the worker's JS heap;
  - any device other than this desktop.
- **Performance** of any of these.
