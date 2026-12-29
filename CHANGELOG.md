# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The project is in its prototype stage: versions follow SemVer, and 0.x releases may change the graph format.

## [Unreleased]

## [0.5.0] - 2026-12-26

### Added

- Scene helpers (#216): `helper.axes`, `helper.grid`, `helper.markerOutline` and `helper.bounds` draw the marker axes, a grid, the
  marker's rectangle and the box of an object as 1 px lines, the same on Three.js and Babylon.js. They show in the studio only,
  unless "Show in exported apps" is on. `helper` is a reserved namespace. The source code export writes them as a comment, and
  refuses one with that on: export a Standalone app for it. For plugin authors, a code emitter may now leave an output out: a port that takes several skips it (`@webarkit/studio-plugin-api` 1.11.0). A new demo, "Helpers", shows the marker outline, its axes and the bounds of a box.
- Scene view (#217): an AR / Scene switch above the preview runs the graph with no camera and no printed marker, seen
  from a camera that orbits the marker: drag or one finger orbits, the wheel or a pinch zooms. A marker menu picks the
  marker, a Found switch fires its found and lost events by hand, and Reset view goes back to the first view. The frame is
  4:3, as the AR view's camera frame. For plugin authors, `simulatedTrackers` gives a controller node a simulated tracker
  for the scene view; a node with a required `video` input and none is refused there (`@webarkit/studio-plugin-api` 1.12.0).
- AR Camera's near / far (#218): with Override planes on, its own near and far planes replace the tracker's in the projection
  it gives the renderer, live; an invalid pair is ignored and named on the node. A new `fov` output, also shown on the node,
  gives the camera's vertical field of view in degrees. Graphs saved before open with the override off and draw as before.
  The source code export writes the override's planes.
- Fog (#219): `scene.fog` fades a scene's content toward the fog's colour with the distance from the camera, linear or exp2,
  the same picture on Three.js and Babylon.js with tone mapping off, glTF models with OpenPBR materials included. One per scene; the Shadow Catcher and the helpers are not fogged. A new Fog demo
  shows a sphere that turns whiter as the camera moves away. The source code export writes it (a fog with an input wired is
  refused by name).
- Custom geometry (#220): `geometry.custom` draws a triangle mesh from a `meshData` value (positions, and optional indices,
  normals, uvs and RGB or RGBA vertex colours, linear 0–1) on its input, or from its live `json` param, the same on
  Three.js and Babylon.js; missing normals are computed, the mesh rests on the marker by its bounds, and an invalid value
  is reported on the node. A Script may output one (`out shape meshData`). The source code export writes the `json`
  shape (a wired input is refused by name). A new Custom Geometry demo draws a ribbon a script computes, in vertex colours.
  For plugin authors, Mesh Data is a new core socket type, a studio internal (`@webarkit/studio-plugin-api` 1.13.0).
- NFT dataset generation (#221): "Generate NFT dataset…" in the assets panel makes a dataset from a JPEG or a PNG of up to
  6.7 megapixels, in the browser, with progress and Cancel, then rates how well it will track. It runs the
  NFT-Marker-Creator-App's build, unchanged and beside its licence; exported apps do not carry it. For plugin authors,
  `assetActions` adds such an action to the panel (`@webarkit/studio-plugin-api` 1.14.0).
- Wiring highlight (#222): while a wire is picked, by a drag or by a tap, the sockets it can reach stand out with a ring and
  a larger dot and the others fade; the tooltip of an input that has a wire says the drop replaces it.

### Changed

- Wiring (#222): Escape cancels a picked wire, and no longer unselects then; a wire from a node to itself is refused in the
  editor (a graph with one could not be opened again); each wire made is an undo step of its own.

### Fixed

- A wire dropped on an input that takes one wire and already has one deleted that wire and made none (#222); now it replaces
  it, as one undo step.

### Security

- The dev server (`npm run dev`) no longer lets others on the same network run code on the machine: Vite goes from 8.3.5 to
  8.3.8 (CVE-2026-140097, #223). Run `npm install` to get it. Exported apps were not affected.

## [0.4.2] - 2026-12-03

### Added

- A wire dropped on the empty canvas, with a mouse, a finger or a pen, opens a menu of the node types it can connect
  to, one entry per compatible port ("Lerp · A"), with a search bar that finds a node or a port by name; picking one
  adds that node there, wired, as one undo step (#193).
- A node definition may set `subcategory`, a label that puts it in a subgroup of its category's palette group
  (`@webarkit/studio-plugin-api` 1.10.0, #197).

### Changed

- The palette's math group is split into five subgroups (values and time, arithmetic, powers and trigonometry,
  vectors, matrices), closed until opened, and two new groups gather the page and UI nodes (`ui`) and the nodes that
  run a script (`script`) (#197).

### Fixed

- On a touch screen, a socket can be hit from an area around its dot (36 × 24 px), not only from the 16 px dot, so
  two nodes can be wired with a finger; nothing changes with a mouse (#193).
- Below 900 px, each panel behind the tabs is named by its tab for screen readers, and the Preview tab no longer lists
  the log as one of its panels; at 900 px and above the panels are no longer announced as tab panels (#198).
- Below 900 px, after a node, a preset or a macro is added from the Nodes panel, the focus is on the Graph tab instead
  of the page (#199).

## [0.4.1] - 2026-11-26

### Changed

- The demos are in a Demos ▾ menu, like the Export menu, with a short title and a line on each; the demo select and
  its Load demo button are gone (#179).
- The palette's groups open and close, and keep their state across reloads (math starts closed); a group's heading
  stays in view while its nodes scroll, a bar under the search field jumps to any group, and the node buttons are
  more compact (#180).

### Fixed

- The toolbar's buttons stay on one line inside the bar: when the row ran short of room, their labels wrapped and
  stuck out of it (#179).
- The Demos and Export menus stay inside the window: one near its right edge opens toward the left, and one taller
  than the window scrolls (#179).
- On a narrow screen (below 900 px) the graph editor had no width: the panels are now tabs, Nodes, Graph, Properties
  and Preview, the toolbar scrolls sideways and the code panel fits the window (#182).
- Babylon.js: a texture or an environment that fails to load is freed at once. A live change of the environment to an
  .hdr file that does not parse kept the failed texture in the scene until Stop, one more for each try (#185).
- On Babylon.js, an environment whose prefiltering fails now reports the error and leaves no texture behind, instead
  of never finishing; an `.hdr` that cannot be read says why rather than "unknown error" (#188).
- Escape closes the Demos and Export menus, and after a pick or Escape the focus returns to the menu's button; the
  arrow keys move through an open menu and, below 900 px, between the panel tabs, of which only the selected one is a
  tab stop; screen readers name each palette group after its heading (#190).

## [0.4.0] - 2026-11-19

### Added

- Macro nodes in the graph format (#140, first part): a graph may hold macro definitions, and a `macro` node's ports
  and params are those its definition exposes and promotes. The studio, the player, the exports and the MCP server
  run the graph flat, and an inner node's status or error shows on its macro node; a promoted param applies live.
  The `.json`, the autosave, the project, the app's graph and copy and paste keep the definitions, and a script
  inside a macro asks before it runs as one outside does.
- Macros in the editor (#140): Create macro folds a selection into a macro node, whose ports are the wires that
  crossed its border; Dissolve puts the nodes back, and dissolving a macro just made gives the same graph back. Enter
  macro shows its inside, editable, with a bar to go back: an edit there changes every instance, and a live param
  applies in each while the preview runs. Inside, Promote sets an inner param on the macro node, and Unpromote takes
  it back. Rename macro, in its menu or in the bar inside it, renames every instance. Each is one undo step; the edits
  made inside are one step once back in the graph.
- The macro library (#141): Export macro… saves a macro's definition as a `.wmacro` file (format `webarkit-macro`,
  version 1), with a description, and lists the project assets it uses, kept as references. Import macro… adds one to
  the project's library, the palette's new Macros section, checked as a graph is: an unknown node type or a missing
  plugin refuses it by name. A library macro is added like any node, its definition copied into the graph; an id the
  graph already uses for another content asks whether to replace it or keep both. The library is kept beside the
  autosave and in project files (`library.json`). Presets ship with it: Box, Sphere, Cylinder, Plane, Torus, Torus knot
  and Capsule, each a geometry node wired into a Mesh, added expanded, so a cube is one palette entry away again.
- Selection in the editor (#139): Shift+drag on the canvas draws a box that selects the nodes it touches (with Ctrl,
  adds them); Ctrl+A selects every node; Shift+click adds or removes a node, and Ctrl+click now removes a selected
  one too; Escape clears. Delete or Backspace removes the selection and its wires, Delete in a selected node's menu
  too, and Ctrl+X cuts it, each as one undo step. Keys typed in a field, a select or the log stay theirs.
- Geometry nodes and the Mesh node (#132): Box, Sphere, Cylinder (a cone with a top radius of 0), Plane, Torus,
  Torus Knot and Capsule, each with its own sizes in mm, every one live, in a new Geometry category; and Mesh, which
  shows a geometry on the marker with its position, rotation, scale per axis, colour, spin and Rest on the marker
  (inputs override the params, so a graph can drive an object's size). The same shape has the same size and
  orientation on Three.js and Babylon.js. The source code export writes them.
- Material and Texture nodes (#133). Material gives meshes (through the Mesh node's new Material input) a physically
  based surface: colour, metalness, roughness, emissive glow, opacity, front, back or both sides, and Unlit; one
  material can dress several meshes, and every param changes live. Texture puts an image, or a playing video, on a
  material's map, with wrap (clamp, repeat, mirror) and repeat live. A material and a texture look the same on
  Three.js and Babylon.js, on every shape (#162). The source code export writes them (an image texture; a video one is
  refused by name).
  A new demo, "pinball · a textured poster and a chrome knot", shows both.
- A Group node (#136): moves, turns, scales and hides its children together, inside a Marker Anchor, another Group
  or AR View. Its position, rotation and scale (per axis) change live, and math nodes can drive them. Hiding a group
  hides its children and turns off the lights in it. The source code export writes it, and a new demo, "pinball · a
  group of shapes turning on the marker", shows it.
- An object has one parent: a graph that wires the same object into two parents (two anchors, a group and AR View, or
  twice into one) is refused at Run, naming the object; a work in progress still opens (#136).
- An Environment node (#135): image-based lighting that gives metallic and glossy surfaces something to reflect,
  never drawn over the camera video. Neutral is a soft room made offline on each renderer (alike, not the same); HDR
  uses an uploaded equirectangular `.hdr`, which the upload button now offers and which project files and exported apps
  carry. Intensity and rotation change live. Left unconnected it stays with the camera; wired into a Marker Anchor it
  follows the marker. The source code export writes it, and the "materials and a texture" demo uses one.
- Point and spot lights, shadows and a Shadow Catcher (#134). The Light node gains Point and Spot, with a position,
  a target, a distance, and a spot's angle and penumbra; point and spot intensities are in candela at 1 m. Directional
  and spot lights can cast shadows (map size and bias), on meshes and glTF models that receive them and on the new
  Shadow Catcher, a plane on the marker that shows only shadows, sized from the marker. Every new param changes live.
  Both renderers draw the same light and the same shadows; a spot's penumbra fades differently on each (the cone's edge
  is the same). The source code export writes them. A new demo, "pinball · a model standing on the poster, with its
  shadow", shows it. Saved graphs keep their lights as they were.
- A Babylon.js Node Material node (#138): a material from a `.json` file saved by Babylon.js's Node Material Editor,
  for meshes, as a Material's. A graph that puts a node of one engine in a scene of the other (a Babylon.js node in
  a Three.js scene, a Three.js Script in a Babylon.js scene, directly or through what it feeds) is now refused before
  it runs, naming the node, in the studio, the exports and the MCP server; a work in progress still opens.
- Plugin API: a node definition can say which engine it needs (`engine: 'three' | 'babylon'`), which that check reads
  (plugin API types package 1.9.0).
- The renderer nodes expose their engine's options (#137), each with its engine's names and defaults, so a saved graph
  renders as before: antialias, power preference, preserve drawing buffer and stencil; a max pixel ratio that caps the
  device pixel ratio the AR view is drawn at (on a phone, a cap of 1 draws fewer pixels), live; tone mapping and
  exposure, live; and Three.js's output colour space, live. A new Info output shows in an Inspector what the browser
  granted (WebGL version, GPU where the browser tells it, antialias, the maximum texture size, the extensions) and the
  last frame's draw calls and triangles, once a second. The source code export writes the Three.js renderer's options.
- Plugin API: the Renderer info socket is a studio internal (plugin API types package 1.8.0).
- Plugin API: a node's input can name the params it sets aside while wired (`overrides` on `PortSpec`), which the
  editor shows disabled; the Material and Texture sockets are studio internals (plugin API types package 1.7.0).
- Plugin API: the Geometry socket is a studio internal (plugin API types package 1.6.0).

### Changed

- Babylon.js builds every geometry node's shape from Three.js's own generators (#162), so both renderers draw the same
  mesh: the same size and outline as before, and now the same texture coordinates, so a texture lies the same way on
  a box, sphere, cylinder, torus, torus knot or capsule. The Babylon.js renderer downloads about 16 KB more (gzipped).
- **Graph format v6** (#132): the Primitive node is replaced by a geometry node wired into a Mesh. Older graphs
  upgrade when they are opened: each Primitive becomes a Mesh with the same id, wires and params, and a Box, Sphere
  or Torus Knot of the same size. A new Mesh does not spin unless Spin is on; an upgraded one keeps its spin. A
  torus knot now rests on the marker: it floated 18.78 mm above it (at size 80), and comes down by that much. A box
  or sphere does not move. On every geometry node, height is out of the marker: the Plane's sizes are width (X) and
  depth (Y).
- Babylon.js scenes look different (#131): the Babylon.js renderer now draws primitives with a physically based
  material, as Three.js does, and maps lights and colours as Three.js reads them, so the same graph looks
  alike on both. Lights no longer need lower intensities on Babylon.js, and a hemisphere light no longer
  adds a highlight. glTF models change too: under a directional light they are about 2.5 times brighter
  than before on Babylon.js, as on Three.js, so intensities tuned for a model on Babylon.js may need
  retuning. The Babylon.js renderer's default lights (Default lights on the Scene node) are now Three.js's: a hemisphere
  at 2.5 and a directional light at 1.5.

### Fixed

- The MCP server's `export_bundle` reads `baseDir` from the disk, with no local server (#157): on a busy machine its
  export could fail after 10 s with "fetch failed".
- When the standalone app export cannot fetch a file, its error names the file and why the fetch failed, not only
  "fetch failed" (#157): a failed fetch of the player's manifest is no longer reported as a player that is not built,
  and a dataset that cannot be found says why its fetches failed.
- A shadow-casting directional light reaches ±250 mm from its axis on Babylon.js, as on Three.js (#169): it reached
  ±300 mm, so an object between 250 and 300 mm from the light's axis cast a shadow on Babylon.js only.
- Two half-transparent objects that overlap let as much of the camera through on Babylon.js as on Three.js (#155):
  where they overlapped, Babylon.js hid the camera completely (two objects at 0.5 showed none of it, against a
  quarter on Three.js). This holds for meshes and for glTF models.
- A hemisphere light in a group, or under the marker's anchor, follows its parent on the same frame on
  Three.js (#145): it lagged one frame behind, so on a moving marker its sky pointed where the marker had
  been. Babylon.js was not affected.
- A half-transparent object on Babylon.js looks as it does on Three.js over the camera (#144): its colour
  was multiplied by its opacity twice, so it looked darker (80, 96, 112 instead of 128, 128, 128 for an
  orange at 0.5 over a blue).
- A half-transparent glTF model on Babylon.js no longer grows more opaque where a light's highlight falls
  on it (#153): its alpha there was 168 instead of 128, as on Three.js.

## [0.3.0] - 2026-11-12

### Added

- The graph's name can be edited in the toolbar (#118), as one undo step, and every export is named after
  it. In Chromium browsers an export asks where to save it and under which name; elsewhere it downloads
  as before.
- MCP server: `trackability_check` (#44) rates an NFT dataset and returns the report of
  `npm run trackability -- <dataset> --json`. Plugins can provide such a check with a `DatasetCheck`
  (plugin API, optional), listed in `webarkit-studio.node.config.ts`.
- Plugins can declare asset kinds (#30): `assetKinds` in `StudioPlugin` (optional), a URL prefix with
  several files, which uploads, project files, the runtime and the app export handle. The
  jsartoolkitNFT plugin declares `nftDataset` this way, with the same id and behaviour for its
  datasets.
- The plugin API's types as a package (#29), `@webarkit/studio-plugin-api` in
  `packages/studio-plugin-api/`, so a plugin outside this repository can typecheck: `npm pack` it and
  install the tarball. Not published yet.
- Older graphs upgrade when they are opened (#61): a graph or autosave of format v4, the format of
  v0.1.0, now opens, runs and exports, and saves as v5, where it was refused and an autosave was
  replaced by the demo. The file you opened is not touched, and the log says
  `↑ upgraded from v4 to v5`. v2 and v3 stay refused, and a newer document says it needs a newer studio.
- glTF animations on both renderers (#58): Autoplay on the glTF Model node (`autoplay`, live, off by
  default) plays the model's first clip in a loop. Its log and status list the clips and show the time
  of the one playing. Exported apps play it too.
- Logic nodes (#59), in their own palette category: And, Or, Not, Toggle, Timer, Compare, Edge, Branch and
  Switch, to work with booleans and route events: Compare → Edge fires an event when a number crosses a
  threshold. `docs/plugins.md` documents the event model. A plugin can no longer use the id `logic` or
  `action`.
- Action nodes (#60), in their own palette category: Play Animation, Set Visible, Play Sound and Open URL
  make a graph act on an event, in the preview and in exported apps. A new demo, "pinball · animated
  model", plays a clip on `onFound` and pauses it on `onLost`. Sounds can be uploaded as assets.
- **Export → GitHub Pages project (.zip)** (#62): the standalone app with a GitHub Actions workflow and the
  steps to publish it. You push it to a repository of your own: the studio holds no credential and makes
  no request to GitHub. The standalone app now has a `.nojekyll`, which keeps paths starting with `_` on a
  Pages site built from a branch.
- **Threaded** and **Auto** builds on the jsartoolkitNFT controller (#63); SIMD stays the default. An
  exported app that uses them gets a service worker that makes the page cross-origin isolated where the
  host cannot send the headers (GitHub Pages; the page reloads once on the first visit), and `_headers`
  for Netlify and Cloudflare Pages. In the studio, whose page is not isolated, Threaded stops at once
  with a message and Auto runs SIMD. Plugins ask for this with `crossOriginIsolation` (plugin API,
  optional).
- Page events (#82): **Dispatch Event** tells the page that holds the graph, and **Page Event** listens
  to it, with a named `CustomEvent` in the same page or `postMessage` across an iframe, to and from one
  origin only. Names need a colon, and only plain values cross. `page` is a reserved namespace for
  plugins. See "Talking to the page" in the README.
- UI controls (#83): **Button**, **Switch**, **Slider**, **Colour Picker** and **Choice** drive a graph from
  a control, drawn in a panel on the AR view or bound by id to an element of the page that holds the app.
  Only those kinds of element are taken: a text field or a textarea is refused by name. `ui` is a reserved
  namespace for plugins. See "UI controls" in the README.
- A position for drawn controls (#93): *Position* on the five UI control nodes puts their panel at the top
  right (as before), top left, bottom left, bottom right or bottom centre, live. Each position has its own
  panel, kept clear of the AR view's badge, FPS label, Debug Stats' overlay and Open URL's link.
- Core sockets `vector2` (`[x, y]`) and `quaternion` (`[x, y, z, w]`) for plugin ports (#65), shown by the
  Inspector; the plugin API's types package goes to 1.2.0. Math, colour and logic nodes are now computed
  only when an input or a live param changes.
- Math nodes (#66): Subtract, Divide, Negate, Absolute, Minimum, Maximum, Clamp, Lerp, Remap, Cosine, Tangent,
  Atan2, Power, Square Root, Logarithm, Exponential, Round, Floor, Ceiling, Modulo, Degrees to Radians and
  Radians to Degrees, each with inputs that override its params. Angles are in degrees, like Sine's. Time
  has a new output, **Delta**: the seconds since the last frame, at its Speed.
- Colour nodes (#67): Hex Color, HSV Color (hue in degrees: drive it with a time for a rainbow), Mix Colors,
  Brightness and Invert Color, on `[r, g, b, a]` values in sRGB. An Expression whose whole formula is
  `rgba(r, g, b, a)` or `vec3(x, y, z)` now gives a colour or a vector, on its new **Color** and **Vector**
  outputs; a numeric formula works as before.
- Vector and matrix nodes (#68): Vector2 and Split Vector2; Length, Normalize, Dot Product, Cross Product and
  Distance; Matrix4, Decompose Matrix4, Matrix from Pose, Multiply Matrices, Invert Matrix and Transform Point,
  on plain column-major matrices. The glTF Model takes **Position** and **Rotation** inputs, so math nodes
  move and turn a model. A new demo, "pinball · math on a model", bobs and turns a cube that way.
- **Script** node (#35, `script.lite`): JavaScript whose header comment declares its inputs, outputs and
  dropdowns (`in`, `out`, `enum`, `run on-change`), on value sockets only. The node shows the script's name,
  ports and params; **Edit** opens a code panel (Ctrl+Enter applies), **Import** reads a `.js` file or an example.
  Changing the ports rebuilds the node and drops the wires that no longer fit, in one undo step. Errors show on
  the node with their line and never stop the graph. A script runs in the page: the studio asks before running or
  exporting scripts from someone else (an opened graph or project, a restored autosave), the player refuses a graph with
  scripts named by a `?graph=` link, and the MCP server never runs one. A new demo, "pinball · one script". `script`
  is a reserved namespace for plugins. See "Scripts" in the README.
- **three.js Script** node (#36, `three.script`): a three.js script builds part of the scene, wired into a Marker
  Anchor like a Primitive. Its code defines `onInit({ THREE, group, inputs })`, `onFrame(…)` and `onDispose()`; its
  header declares value inputs and dropdowns. A live code change rebuilds its group; errors show on the node, in the
  code panel and the log. Three.js only: with Babylon.js it fails at start and says so. A new demo, "pinball · a
  three.js script builds the scene". A node runs code when its definition says `runsCode: true` (plugin API types
  package 1.3.0): the trust prompt, the player's `?graph=` refusal and the MCP server's refusal read that flag.
- **three.js Render Script** node (#37, `three.renderScript`): a three.js script with its own renderer, scene and
  camera over the camera video, in place of Scene, Renderer, AR Camera, Anchor and AR View. Each frame it puts the
  tracker's projection on the camera; `helpers.placeOnMarker()` places content as a Marker Anchor does. A new demo,
  "pinball · one three.js script renders it all".
- **Export → Source code (.zip)** (#64): the graph as a small Vite project with one readable `src/main.js` (Three.js),
  each node a commented part of it, the assets in `public/`, and exact versions of three.js and jsartoolkitNFT. It
  needs nothing of the studio: `npm install`, `npm run dev`. The first version writes the nodes of "pinball ·
  Three.js" and glTF models, and refuses a graph with any other node, by name. Plugins write their nodes' code with
  `codeEmitters`, keyed by target (plugin API types package 1.4.0).

### Changed

- Graphs saved by v0.2.0 are already format v5 and open unchanged; graphs of v0.1.0 (format v4) upgrade when
  they are opened (#61).
- The colour nodes have a palette group of their own, **color**, after **math** (#104): a new node category,
  `color`, with its own colour in the palette, the node header and Properties. The MCP server's `catalog_list`
  filters by it. Plugin API types package 1.5.0 (`NodeCategory` gains `color`).
- An exported app ships three.js only when its graph has a Three.js node; since #36 a Babylon.js export carried it too.
- A plugin's param can use only the built-in asset kinds and those the plugin declares (#30).
  `nftDataset` is no longer built in: a plugin that reads those files declares the same kind.
- An exported app's `README.txt` no longer names jsartoolkitNFT (#30): it says trackers probe for
  optional files, without the `.zft` example, and `data/` holds the graph's data files.

### Removed

- The disabled "jsartoolkitNFT source code" entry of the Export menu (#30). The source code export
  will be a core exporter (#64).

### Fixed

- A graph with an empty or blank name exports an app titled `WebAR app` (#120), with a `WebAR app` README
  heading, where its page had an empty title. The app, the GitHub Pages project and the source code now give
  the same title: the name on one line, without `<>&"`, its runs of spaces as one.
- Asset files in an exported app or source code project are always served (#88): a name with `#` or
  accents is written in ASCII (`café#1.glb` is `cafe_1.glb`), two remote files of the same name no
  longer overwrite each other (`model-2.glb`), and a query string or fragment (`model.glb?v=1`) stays
  out of the file name. Paths of uploaded files with such names change; graphs do not. The Pages
  project's README says an update replaces `.github/` as well as `site/`.
- An unfinished graph saved to a file opens again (#86): **Import…** takes a `.json` or a project whose
  required inputs are not all connected, as an autosave reopens. **Run** and the standalone app export
  still report what it lacks.
- A graph is checked for what it names (#110): a node of type `constructor`, `toString` or `__proto__`
  is reported as an unknown type instead of an error, and a select param must hold one of its options
  (a `scene.light` of kind `laser` was a different light on Three.js and Babylon.js), in the studio,
  on import and in the MCP server's `graph_validate`. A saved file holding such a value is now refused
  on open, with the node and the param named. A light of an unknown kind that reaches a renderer anyway
  is a directional light on both.
- A demo or file opened while another graph is still loading is no longer replaced by it (#77), such
  as a demo chosen while a slow startup demo is arriving: the graph opened last is the one shown.
- An autosave the studio cannot open is no longer lost when the demo opens (#61): it is kept in
  localStorage as `webarkit-studio:autosave-set-aside`, and the log says so.
- An unfinished graph reopens after a reload (#78), with every node and wire, instead of the demo.
  **Run** and the standalone app export still report the required input that is not connected. A load
  now autosaves once, when the graph is whole, so a reload during one cannot reopen a piece of it.
- Project files keep each uploaded file's MIME type (#49). An SVG used by `source.image` failed
  to load after **Import…**; project files saved earlier now get the type from the file's extension.

## [0.2.0] - 2026-11-03

### Changed

- **Graph format v5** (#12): `plugins: [{ id, version }]` lists the plugins a graph's nodes
  come from, with the minimum version. Version 4 graphs are rejected; add
  `"plugins": [{ "id": "jsartoolkitNFT", "version": "0.1.0" }]` to those with `jsartoolkitNFT.*` nodes
  and set `"version": 5`. A missing plugin is reported by name.
- The jsartoolkitNFT nodes are now a plugin (`plugins/jsartoolkit-nft/`), with unchanged node
  types, ports, params and tracking (same trace before and after). Its socket types are
  `jsartoolkitNFT.cameraParams`, `jsartoolkitNFT.dataset` and `jsartoolkitNFT.settings` (were `artk*`).
- The controller runs the tracker in the facade's own worker, `createNFTTrackerWorker` from the
  light client of `@webarkit/jsartoolkit-nft` 1.16.0 (#14), instead of a worker of ours. Its
  worker files are served from `jsartoolkit-nft/<version>/` next to the page; exported apps get only the
  worker of their build. A worker that does not start within 30 s fails the controller with a
  clear error (the dataset loads that follow have no limit; stopping the graph ends them). Requires `@webarkit/jsartoolkit-nft` ≥ 1.16.0, whose One Euro filter keeps poses
  rigid: One Euro-filtered poses differ slightly from 1.15.0 (no other tracking change).

### Added

- MCP server (#8, `npm run mcp:studio`, declared in `.mcp.json`): `catalog_list`, `graph_validate`,
  `graph_create`, `graph_edit`, `tracking_run` (the graph's tracker on JPEG images in Node, as trace
  records) and `export_bundle` (the standalone app, from the studio build in `dist/`). Plugins can run their trackers in Node with a
  `HeadlessTracker` (plugin API), listed in `webarkit-studio.node.config.ts`. Traces gain an `images`
  source (several still images, not replayable; additive, `TRACE_VERSION` unchanged).
- Trackability check for NFT datasets (#10): `npm run trackability -- <dataset>` rates the
  feature points the NFT generator wrote (detection points, coverage, repetition, tracking
  points), with hints; the logic is `plugins/jsartoolkit-nft/trackability.ts`, ready for the MCP
  server (#8). `npm run example:marker` and `npm run example:project` take a generated marker to
  a project file with a glTF model, and [Creative tools](docs/agents/creative-tools.md) sets up
  Blender, ComfyUI and Krita.
- Plugin API (#12): a typed `StudioPlugin` manifest (`src/plugin-api`, types only) that adds
  nodes, sockets, factories and export files; plugins listed in `webarkit-studio.config.ts` are
  checked when loaded and become lazy chunks. See [Writing a plugin](docs/plugins.md).

- Image and Video File sources (`source.image`, `source.videoFile`): a still
  image or a recorded video instead of the camera, and the
  "pinball · image, no camera" demo (#2).
- Assets: upload images, videos, NFT datasets and glTF models into the project
  (saved in IndexedDB) and use them from asset params as `asset://<id>/<name>`
  references. A graph using them needs its project's assets to run.
- **Export → Project (.zip)**: the graph with its uploaded assets; **Import…**
  opens it. The standalone app export bundles uploads under `data/assets/`.
- `scene.gltf` (glTF Model) on Three.js and Babylon.js, with live scale,
  rotation and position; `models/cube.glb` as its default model.
- Editor: a right-click menu with node search (name, category, library) and a palette filter;
  undo / redo, including param edits; a minimap and **Arrange**; copy, paste and duplicate of
  node selections, keeping the wires between them; a Properties panel for the selected node (#2).
- Param kinds `vector3` and `matrix4` (values are number arrays; the graph version is unchanged).
- Primitive: live **Position** (mm) and **Rotation** (degrees); Spin turns it about its own Z axis.
  glTF Model uses the same Position / Rotation vectors.
- Math nodes (#25): `math.number`, `math.vector3`, `math.splitVector3`, `math.add`, `math.multiply`, `math.addVector3`, `math.scaleVector3`,
  `math.sin` (degrees) and `math.time`, on new `number` and `vector3` sockets, renderer-independent.
  An input with the same name as a param overrides it while connected; Primitive gets a `position`
  input. Demo: *pinball · math nodes*, a cube bobbing on the marker.
- Colour nodes (#33): a `color` socket (`[r, g, b, a]`, 0–1, sRGB), `color.rgba` and `color.split`.
  Primitive and Light take a `color` input that overrides their Color param; alpha below 1 makes a
  Primitive transparent on both renderers. Light's Color applies live. The math demo also fades the cube. The `color` namespace is
  reserved for built-in nodes (a plugin cannot use `color` as its id).
- `math.expression` (#34), a formula node and the first step of the script nodes: `40 + 30 * sin(t * 180)`
  with variables a–d (params or inputs) and t (its own seconds, or an input), operators, comparisons,
  `? :`, and functions (trigonometry in degrees). Parsed by the studio itself, without `eval`; the editor
  shows a formula error under its field; formulas are limited to 500 characters and 64 nesting levels.
  `ParamSpec` (plugin API) gains an optional `syntax: 'expression'` for such fields. Demo: *pinball · one formula*.

## [0.1.0] - 2026-10-31

### Added

- Node-based editor (Rete.js v2) with typed sockets, validation of the graph
  before running, live preview, and **Reload**.
- Standalone player, and **Export → Standalone app**: a static bundle containing
  only the engines and tracker builds the graph uses.
- JsartoolkitNFT nodes:
  - Camera Params, NFT Dataset, Controller Settings (live), Native Filter;
  - the controller: the jsartoolkitNFT tracker in a Web Worker (SIMD or
    standard build), tracking several datasets with per-marker pose, found /
    lost events and pose filters.
- Near / far planes in Controller Settings, applied live.
- Renderers: Three.js and Babylon.js, behind one adapter interface.
- Scene nodes: Scene, AR Camera, Light, Primitive, Marker Anchor, AR View.
- Other nodes: Select Marker, One Euro Filter, Inspector, Stats, Trace Recorder.
- Graph format `webarkit-studio/graph` v4. Graphs and the autosave from the
  former name (`webar-studio/graph`) still load.
- Unit, integration (Node build of jsartoolkit-nft), e2e (Playwright, fake
  camera) tests, benchmarks and CI.
- Controller Settings: *Lost after ms* and the AR2 tracking parameters
  (tracking threshold, similarity threshold, features per frame, template
  size, search window), all live. Their defaults are the tracker's, so existing
  graphs keep their behaviour.
- Tracking traces (#9): a JSONL trace format (`webarkit-studio/trace` v1), the
  controller's `trace` output and the **Trace Recorder** node (`debug.trace`),
  a deterministic Node recorder and replay (`npm run trace:record`) and
  `npm run trace:diff` (pose deltas, found / lost timing, jitter, non-zero exit
  above thresholds).
- Agent tooling: `.mcp.json` with Playwright MCP and Chrome DevTools MCP (pinned,
  isolated), checked by `npm run check:agents`, and a `tracking-debugger` skill.

### Changed

- The controller node runs the jsartoolkitNFT tracker facade (`createNFTTracker`,
  requires `@webarkit/jsartoolkit-nft` ≥ 1.15.0) instead of ARControllerNFT and
  hand-written found / lost, filter and lens code. Found / lost events are
  unchanged; poses differ by tracking noise (the tracker computes the luma in WASM).
- The `projection` output comes from the tracker's `projectionFor()`.
- A dataset that fails to load is reported on the node, one line per dataset.
- One Euro Filter: the warm-up poses are now fed to the filter (still passed
  through unfiltered), as in the tracker facade.
- `@webarkit/oneeurofilter-ts` is no longer a direct dependency (the tracker
  bundles it).
- The processing frame's geometry comes from `@webarkit/camera-view` (ARnft's
  rule, also used by the jsartoolkitNFT tracker example). The video's offset in the frame
  is now rounded down to a whole pixel.

### Fixed

- Demo graphs: nodes no longer overlap (Controller Settings grew with near / far
  and the AR2 params).
- Videos whose size does not letterbox to whole pixels: the processing frame,
  the canvas and its `ImageData` now have the same integer size.
