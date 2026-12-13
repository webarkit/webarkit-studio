// Source code export (#64): the walk, the file assembly and the refusals, on pinball-three.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'acorn';
import type { GraphDocument } from '../../src/core/graph';
import { generateSource, CodegenError, codeEmittersFor } from '../../src/export/codegen';
import { literal } from '../../src/export/codegen/text';
import { withPlanes } from '../../src/core/projection';

const graph = (name: string): GraphDocument => JSON.parse(readFileSync(`public/graphs/${name}.json`, 'utf8'));
const lf = (text: string) => text.replace(/\r\n/g, '\n');
const pkg = (name: string) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version as string;

describe('source code export, Three.js (#64)', () => {
  it("pinball-three's main.js, top to bottom (golden)", async () => {
    const { files } = generateSource(graph('pinball-three'), 'three', codeEmittersFor('three'));
    await expect(lf(files['src/main.js'])).toMatchFileSnapshot('golden/pinball-three.main.js');
  });

  it('main.js is a valid module, and names every node of the graph', () => {
    const doc = graph('pinball-three');
    const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    for (const node of doc.nodes) expect(main, node.id).toContain(`// ${node.id} (${node.type})`);
  });

  it('the project: exact versions of what the studio uses, no file of the studio, a README with the commands', () => {
    const { files } = generateSource(graph('pinball-three'), 'three', codeEmittersFor('three'));
    const json = JSON.parse(files['package.json']);
    expect({ ...json.dependencies, ...json.devDependencies }).toEqual({
      three: pkg('three'),
      '@webarkit/jsartoolkit-nft': pkg('@webarkit/jsartoolkit-nft'),
      '@webarkit/camera-view': pkg('@webarkit/camera-view'),
      vite: pkg('vite'),
    });
    expect(Object.keys(files).sort()).toEqual(['README.md', 'index.html', 'package.json', 'scripts/copy-jsartoolkit-nft.mjs', 'src/main.js', 'vite.config.js']);
    expect(files['README.md']).toContain('npm install');
    expect(files['README.md']).toContain('npm run dev');
    // Nothing of the studio: every import is one of the four packages above, or Node's own.
    const imports = Object.values(files).join('\n').match(/from '[^']+'/g) ?? [];
    for (const line of imports) expect(line).toMatch(/^from '(three(\/.*)?|vite|@webarkit\/jsartoolkit-nft\/client|@webarkit\/camera-view|node:[a-z]+)'$/);
  });

  it.each([
    ['script.lite', { script: '/*\n*/\n' }],
    ['three.script', {}],
    ['three.renderScript', {}],
    ['page.event', {}],
    ['ui.button', {}],
    ['ui.slider', {}],
    ['math.add', {}],
    ['babylon.renderer', {}],
  ])('refuses a graph with a %s node, by name, and points to the standalone app', (type, params) => {
    const doc = graph('pinball-three');
    doc.nodes.push({ id: 'extra', type, params, position: { x: 0, y: 0 } } as GraphDocument['nodes'][number]);
    let error: unknown;
    try {
      generateSource(doc, 'three', codeEmittersFor('three'));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(CodegenError);
    expect((error as Error).message).toContain(`extra (${type})`);
    expect((error as Error).message).toContain('Standalone app');
  });

  it('lists every node it cannot write, not only the first', () => {
    const doc = graph('pinball-three');
    for (const [id, type] of [['a', 'ui.toggle'], ['b', 'logic.and']]) doc.nodes.push({ id, type, params: {}, position: { x: 0, y: 0 } } as GraphDocument['nodes'][number]);
    expect(() => generateSource(doc, 'three', codeEmittersFor('three'))).toThrow(/a \(ui\.toggle\)[\s\S]*b \(logic\.and\)/);
  });

  it.each(['td', 'auto'])("refuses the controller's %s build by name: it needs a cross-origin isolated page", (build) => {
    const doc = graph('pinball-three');
    doc.nodes.find((n) => n.id === 'controller')!.params.build = build;
    expect(() => generateSource(doc, 'three', codeEmittersFor('three'))).toThrow(/controller \(jsartoolkitNFT\.controller\): .*(Threaded|cross-origin)/);
  });

  it('refuses a hemisphere light on an anchor by name: its sky is its world position, which the anchor would move', () => {
    const doc = graph('pinball-three');
    doc.nodes.find((n) => n.id === 'keylight')!.params.kind = 'hemisphere';
    expect(() => generateSource(doc, 'three', codeEmittersFor('three'))).toThrow(/anchor_pinball \(scene\.anchor\): .*hemisphere.*keylight/);
    // In the scene root, it is written.
    doc.edges = doc.edges.filter((e) => !(e.from.node === 'keylight' && e.to.node === 'anchor_pinball'));
    expect(generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js']).toContain('new THREE.HemisphereLight');
  });

  it.each([
    ['prim_pinball', 'position'],
    ['keylight', 'color'],
  ])("refuses %s with its %s input wired: the first version writes the params only", (id, port) => {
    // A stand-in for a node that would drive the input (math.*, color.* have no emitter yet).
    const emitters = { ...codeEmittersFor('three'), 'math.vector3': () => ({ outputs: { vector: '[0, 0, 0]' } }) };
    const doc = graph('pinball-three');
    doc.nodes.push({ id: 'driver', type: 'math.vector3', params: {}, position: { x: 0, y: 0 } } as GraphDocument['nodes'][number]);
    doc.edges.push({ id: 'drive', from: { node: 'driver', port: 'vector' }, to: { node: id, port } });
    expect(() => generateSource(doc, 'three', emitters)).toThrow(new RegExp(`${id} \\(scene\\.[a-z]+\\): its ${port} input`));
  });

  describe('scene helpers (#216)', () => {
    const withHelper = (type: string, params: Record<string, unknown>) => {
      const doc = graph('pinball-three');
      doc.nodes.push({ id: 'helper_a', type, params, position: { x: 0, y: 0 } } as GraphDocument['nodes'][number]);
      doc.edges.push({ id: 'h_scene', from: { node: 'scene', port: 'scene' }, to: { node: 'helper_a', port: 'scene' } });
      doc.edges.push({ id: 'h_child', from: { node: 'helper_a', port: 'object' }, to: { node: 'anchor_pinball', port: 'children' } });
      return doc;
    };
    const anchorAdds = (main: string) => main.split('\n').filter((l) => /^\w+\.add\(/.test(l));

    it.each([
      ['helper.axes', 'Axes'],
      ['helper.grid', 'Grid'],
      ['helper.markerOutline', 'Marker Outline'],
      ['helper.bounds', 'Bounds'],
    ])('%s with Show in exported apps off is one comment, and no child of its parent', (type, label) => {
      const base = anchorAdds(generateSource(graph('pinball-three'), 'three', codeEmittersFor('three')).files['src/main.js']);
      const doc = withHelper(type, {});
      // The bounds measures an object: wired from the mesh the emitter writes.
      if (type === 'helper.bounds')
        doc.edges.push({ id: 'h_measure', from: { node: 'prim_pinball', port: 'object' }, to: { node: 'helper_a', port: 'object' } });
      const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
      expect(main).toContain(`// ${label} helper: shown in the studio only.`);
      expect(main).not.toMatch(/\.add\([^)]*helper_a/);
      expect(anchorAdds(main)).toEqual(base);
      expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    });

    it('a helper beside other children leaves them in the list, with no stray comma', () => {
      const doc = withHelper('helper.axes', { inExport: false });
      const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
      for (const line of anchorAdds(main)) expect(line).not.toMatch(/,\s*\)|\(\s*,|,\s*,/);
      expect(main).toContain('// Axes helper: shown in the studio only.');
    });

    it('a single input wired to a studio-only helper is refused, naming both nodes', () => {
      // A stand-in for a consumer of one object (action.playAnimation has no emitter yet).
      const emitters = { ...codeEmittersFor('three'), 'action.playAnimation': (ctx: { inputs: Record<string, unknown> }) => ({ setup: `// ${String(ctx.inputs.target)}` }) };
      const doc = withHelper('helper.axes', {});
      doc.edges = doc.edges.filter((e) => e.id !== 'h_child');
      doc.nodes.push({ id: 'player', type: 'action.playAnimation', params: {}, position: { x: 0, y: 0 } } as GraphDocument['nodes'][number]);
      doc.edges.push({ id: 'h_target', from: { node: 'helper_a', port: 'object' }, to: { node: 'player', port: 'target' } });
      expect(() => generateSource(doc, 'three', emitters as never)).toThrow(/player \(action\.playAnimation\): it takes helper_a's object/);
    });

    it.each(['helper.axes', 'helper.grid', 'helper.markerOutline', 'helper.bounds'])('%s with Show in exported apps on is refused by name, with the way out', (type) => {
      let error: unknown;
      try {
        generateSource(withHelper(type, { inExport: true }), 'three', codeEmittersFor('three'));
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(CodegenError);
      const message = (error as Error).message;
      expect(message).toContain(`helper_a (${type}): `);
      expect(message).toContain('Show in exported apps');
      expect(message).toContain('inExport');
      expect(message).toContain('Standalone app (.zip)');
    });
  });

  it('the first frame has a delta of 0, as the renderer adapters do', () => {
    const main = generateSource(graph('pinball-three'), 'three', codeEmittersFor('three')).files['src/main.js'];
    expect(main).toContain('const delta = last === null ? 0 : time - last;');
  });

  it('literal() escapes U+2028 and U+2029, which JSON leaves as they are and JavaScript reads as line breaks', () => {
    const text = `a${String.fromCharCode(0x2028)}b${String.fromCharCode(0x2029)}c`;
    const out = literal(text);
    expect(out).toBe('"a\\u2028b\\u2029c"');
    expect(out).not.toMatch(/[\u2028\u2029]/);
    expect(new Function(`return ${out};`)()).toBe(text);
  });

  it('a Select Marker key cannot end a comment and run as code (U+2028 / U+2029)', () => {
    const doc = graph('pinball-three');
    for (const sep of [0x2028, 0x2029]) {
      const key = `x${String.fromCharCode(sep)}globalThis.ran = true;//`;
      doc.nodes.find((n) => n.id === 'select_pinball')!.params.marker = key;
      const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
      expect(main).not.toMatch(/[\u2028\u2029]/);
      // Every line that is a comment stays one: the key's text is never a statement.
      const program = parse(main, { ecmaVersion: 'latest', sourceType: 'module' }) as unknown as { body: Array<{ type: string; start: number; end: number }> };
      const statements = program.body.map((s) => main.slice(s.start, s.end));
      expect(statements.some((s) => /^globalThis\.ran/.test(s.trim())), statements.join('\n---\n')).toBe(false);
    }
  });

  it('no line terminator but \\n reaches any generated file, whatever the graph holds', () => {
    const doc = graph('pinball-three');
    const ls = String.fromCharCode(0x2028);
    doc.name = `name${ls}x`;
    doc.nodes.find((n) => n.id === 'select_pinball')!.params.marker = `m${ls}`;
    doc.nodes.find((n) => n.id === 'dataset')!.params.name = `d${ls}`;
    doc.nodes.find((n) => n.id === 'prim_pinball')!.params.color = `#ff0055${ls}`;
    const { files } = generateSource(doc, 'three', codeEmittersFor('three'));
    for (const [path, text] of Object.entries(files)) expect(text, path).not.toMatch(/[\u2028\u2029\r]/);
  });

  it('a Select Marker whose marker is not loaded logs it once and gives no pose, as the studio does: the app still starts', () => {
    const doc = graph('pinball-three');
    doc.nodes.find((n) => n.id === 'select_pinball')!.params.marker = 'kuva';
    const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
    const setup = main.slice(main.indexOf('// select_pinball (tracking.selectMarker)'), main.indexOf('// keylight (scene.light)'));
    expect(setup).not.toMatch(/\bthrow\b/);
    expect(setup).toMatch(/console\.(warn|error)\(/);
    // The anchor reads no pose and stays hidden; its centre needs the marker's size, which it does not have.
    expect(main).toContain('select_pinball?.pose ?? null');
    expect(main).toMatch(/if \(select_pinball\?\.info\) anchor_pinball_content\.position\.set/);
  });

  it.each(['cameraMatrix', 'onFound', 'onLost', 'trace'])(
    'an Inspector on the controller output %s, which no emitter writes, is not refused: the Inspector reads nothing',
    (port) => {
      const doc = graph('pinball-three');
      const edge = doc.edges.find((e) => e.to.node === 'markers')!;
      edge.from.port = port;
      expect(() => generateSource(doc, 'three', codeEmittersFor('three'))).not.toThrow();
    },
  );

  it("node ids never take a name the generated code uses itself: the controller's locals, the derived names", () => {
    const doc = graph('pinball-three');
    const rename = (from: string, to: string) => {
      doc.nodes.find((n) => n.id === from)!.id = to;
      for (const e of doc.edges) {
        if (e.from.node === from) e.from.node = to;
        if (e.to.node === from) e.to.node = to;
      }
    };
    rename('camera', 'width'); // the controller's frame code destructures `width`
    rename('camparams', 'image');
    rename('dataset', 'info');
    rename('filter', 'index');
    rename('settings', 'x');
    rename('keylight', 'stats_frames'); // the stats overlay's counter
    rename('filllight', 'view_fps_time'); // the AR view's
    const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    // The camera's video is never a name the frame code declares again: drawImage gets the video, not a width.
    const video = /const (\w+) = document\.createElement\('video'\)/.exec(main)![1];
    expect(video).not.toBe('width');
    expect(main).toContain(`.drawImage(${video}, 0, 0`);
    for (const id of ['image', 'info', 'index', 'x']) expect(main, id).not.toMatch(new RegExp(`^const ${id} = `, 'm'));
    for (const id of ['stats_frames', 'view_fps_time']) expect(main.match(new RegExp(`^(const|let) ${id} = `, 'gm')) ?? [], id).toHaveLength(1);
  });

  it('node ids become distinct, valid variable names', () => {
    const doc = graph('pinball-three');
    const rename = (from: string, to: string) => {
      doc.nodes.find((n) => n.id === from)!.id = to;
      for (const e of doc.edges) {
        if (e.from.node === from) e.from.node = to;
        if (e.to.node === from) e.to.node = to;
      }
    };
    rename('keylight', 'key-light');
    rename('filllight', 'key_light');
    rename('scene', 'class');
    rename('renderer', '3d');
    rename('controller', 'createNFTTrackerWorker'); // the name of an import
    rename('arcamera', 'THREE');
    const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it("the plugin's emitters give the values its runtime nodes give: settings (clamped) and the dataset's name", async () => {
    const { artkSettings, artkNftDataset } = await import('../../plugins/jsartoolkit-nft/nodes');
    const { NODE_CATALOG } = await import('../../src/nodes/catalog');
    const { resolveParams } = await import('../../src/core/graph');
    const emit = codeEmittersFor('three');
    const valueOf = (type: string, params: Record<string, unknown>) => {
      const node = { id: 'n', type, params, position: { x: 0, y: 0 } } as GraphDocument['nodes'][number];
      const out = emit[type]({ node, params: resolveParams(NODE_CATALOG[type], params as never), inputs: {}, from: () => undefined, fromEach: () => [], name: () => 'n', literal: JSON.stringify });
      return JSON.parse(out.setup!.split('const n = ')[1].replace(/;$/, ''));
    };
    const settingsParams = { searchFeatureNum: 99, simThresh: 3, lostTimeout: -5, logLevel: '1' };
    const runtime = (artkSettings(resolveParams(NODE_CATALOG['jsartoolkitNFT.settings'], settingsParams as never), {} as never).init!({}) as { settings: { ar2: object } }).settings;
    expect(valueOf('jsartoolkitNFT.settings', settingsParams)).toEqual(runtime);
    const ctx = { baseUrl: 'http://x/' } as never;
    for (const params of [{ url: 'data/DataNFT/my%20marker', name: '' }, { url: 'data/DataNFT/pinball', name: 'p' }]) {
      const ran = (artkNftDataset(resolveParams(NODE_CATALOG['jsartoolkitNFT.dataset'], params as never), ctx).init!({}) as { dataset: { name: string } }).dataset;
      expect(valueOf('jsartoolkitNFT.dataset', params).name).toBe(ran.name);
    }
  });

  it('the jsartoolkitNFT plugin brings the emitters of its own nodes, keyed by target', async () => {
    const { default: plugin } = await import('../../plugins/jsartoolkit-nft/index');
    expect(Object.keys(plugin.codeEmitters?.three ?? {}).sort()).toEqual([
      'jsartoolkitNFT.cameraParams',
      'jsartoolkitNFT.controller',
      'jsartoolkitNFT.dataset',
      'jsartoolkitNFT.settings',
    ]);
  });
});

describe('source code export, AR Camera near / far (#218)', () => {
  const golden = lf(readFileSync('tests/unit/golden/pinball-three.main.js', 'utf8'));
  const mainWith = (params: Record<string, unknown>) => {
    const doc = graph('pinball-three');
    const node = doc.nodes.find((n) => n.id === 'arcamera')!;
    (node as { params: Record<string, unknown> }).params = params;
    return lf(generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js']);
  };
  const elementLines = (main: string) => main.split('\n').filter((l) => l.includes('projectionMatrix.elements['));
  const ignoreComment = (main: string) => main.split('\n').filter((l) => l.includes('ignored (near must be above 0 and below far)'));

  it('override off writes the same text as before, byte for byte', () => {
    expect(mainWith({})).toBe(golden);
    expect(mainWith({ override: false, near: 20, far: 500 })).toBe(golden);
    expect(mainWith({ override: false, near: 'nonsense', far: -1 })).toBe(golden);
  });

  it('override on with a valid pair sets the two elements as number literals, after fromArray and before the inverse', () => {
    const main = mainWith({ override: true, near: 10, far: 50 });
    const expected = withPlanes(new Array(16).fill(0), 10, 50);
    const lines = elementLines(main);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/\.projectionMatrix\.elements\[10\] = [^;]+;$/);
    expect(lines[1]).toMatch(/\.projectionMatrix\.elements\[14\] = [^;]+;$/);
    expect(Number(lines[0].match(/= ([^;]+);/)![1])).toBe(expected[10]);
    expect(Number(lines[1].match(/= ([^;]+);/)![1])).toBe(expected[14]);
    expect(main).toContain('// Its own near / far planes (override): 10 / 50 mm.');
    const at = (s: string) => main.indexOf(s);
    expect(at('.projectionMatrix.fromArray(')).toBeLessThan(at('.projectionMatrix.elements[10]'));
    expect(at('.projectionMatrix.elements[14]')).toBeLessThan(at('.projectionMatrixInverse.copy('));
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    // The planes the literals give: z = -10 maps to NDC -1, z = -50 to +1.
    const ndc = (z: number) => (expected[10] * z + expected[14]) / -z;
    expect(ndc(-10)).toBeCloseTo(-1, 9);
    expect(ndc(-50)).toBeCloseTo(1, 9);
  });

  it.each([
    [500, 50],
    [0, 50],
    [-5, 50],
    [10, 10],
    [Number.NaN, 50],
    [10, Number.POSITIVE_INFINITY],
    ['nonsense', 50],
    [null, null],
  ])('override on with an invalid pair (%s / %s) keeps the tracker planes and says so in a comment', (near, far) => {
    const main = mainWith({ override: true, near, far });
    expect(elementLines(main)).toEqual([]);
    const comment = ignoreComment(main);
    expect(comment).toHaveLength(1);
    expect(comment[0]).toMatch(/^\/\/ near .* \/ far .* ignored \(near must be above 0 and below far\): the tracker's planes are kept\.$/);
    expect(main.replace(`${comment[0]}\n`, '')).toBe(golden);
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it('a pair whose terms overflow is ignored like an invalid one', () => {
    const main = mainWith({ override: true, near: 1e308, far: 1.7e308 });
    expect(elementLines(main)).toEqual([]);
    expect(ignoreComment(main)).toHaveLength(1);
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it('a near that is not a number never throws: override off writes the golden, override on the fallback comment naming its type', () => {
    const odd = { toString: 1 };
    expect(mainWith({ near: odd })).toBe(golden);
    expect(mainWith({ override: false, near: odd, far: [1] })).toBe(golden);
    const main = mainWith({ override: true, near: odd, far: 50 });
    expect(elementLines(main)).toEqual([]);
    expect(ignoreComment(main)).toEqual(["// near an object / far 50 ignored (near must be above 0 and below far): the tracker's planes are kept."]);
    expect(ignoreComment(mainWith({ override: true, near: 10, far: [1] }))[0]).toContain('far an array ignored');
    // Only numbers are planes: a number written as text is refused, named as written.
    const text = mainWith({ override: true, near: '10', far: 50 });
    expect(elementLines(text)).toEqual([]);
    expect(ignoreComment(text)[0]).toContain('// near 10 / far 50 ignored');
  });

  it('a near / far that is text stays on one comment line', () => {
    const main = mainWith({ override: true, near: 'a\nb\u2028c', far: 50 });
    expect(ignoreComment(main)).toHaveLength(1);
    expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it("the fov output is the projection's vertical field of view, read from element 5", () => {
    const emit = codeEmittersFor('three')['scene.arCamera'];
    const result = emit({
      name: () => 'cam',
      params: { override: false, near: 10, far: 10000 },
      inputs: { projection: 'proj' },
      literal,
    } as never);
    const fov = (result as { outputs: Record<string, string> }).outputs.fov;
    expect(fov).toContain('projectionMatrix.elements[5]');
    expect(fov).toContain('cam');
    // Evaluated on a 45 degree projection, it gives 45.
    const f = 1 / Math.tan((45 * Math.PI) / 360);
    const value = new Function('cam', `return ${fov};`)({ projectionMatrix: { elements: [0, 0, 0, 0, 0, f] } });
    expect(value).toBeCloseTo(45, 9);
    // A y scale that is not finite or not above 0 gives null, never NaN or a negative angle.
    const at = (s: number) => new Function('cam', `return ${fov};`)({ projectionMatrix: { elements: [0, 0, 0, 0, 0, s] } });
    for (const s of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) expect(at(s as number)).toBeNull();
  });
});

describe('source code export, scene.fog (#219)', () => {
  /** pinball-three with a fog on its scene. */
  const withFog = (params: Record<string, unknown>, extraEdges: GraphDocument['edges'] = []) => {
    const doc = graph('pinball-three');
    doc.nodes.push({ id: 'fog', type: 'scene.fog', position: { x: 0, y: 0 }, params } as never);
    doc.edges.push({ id: 'fog_scene', from: { node: 'scene', port: 'scene' }, to: { node: 'fog', port: 'scene' } }, ...extraEdges);
    return doc;
  };
  const main = (doc: GraphDocument) => lf(generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js']);

  it('linear: scene.fog = new THREE.Fog(colour, start, end), with the colour a literal', () => {
    const code = main(withFog({ mode: 'linear', color: '#3060c0', start: 150, end: 900 }));
    expect(() => parse(code, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    expect(code).toContain('// fog (scene.fog)');
    expect(code).toContain('scene.fog = new THREE.Fog("#3060c0", 150, 900);');
  });

  it('exp2: new THREE.FogExp2(colour, density)', () => {
    const code = main(withFog({ mode: 'exp2', color: '#ffffff', density: 0.004 }));
    expect(code).toContain('scene.fog = new THREE.FogExp2("#ffffff", 0.004);');
    expect(code).not.toContain('new THREE.Fog(');
  });

  it('writes the normalised values: end at or below start becomes start + 1, a negative start 0', () => {
    expect(main(withFog({ start: 300, end: 200 }))).toContain('new THREE.Fog("#ffffff", 300, 301);');
    expect(main(withFog({ start: -5, end: 50 }))).toContain('new THREE.Fog("#ffffff", 0, 50);');
  });

  it('writes the fog\'s numbers as round-trip literals: a small density, and close edges, stay as the runtime uses them', () => {
    expect(main(withFog({ mode: 'exp2', density: 1e-7 }))).toContain('scene.fog = new THREE.FogExp2("#ffffff", 1e-7);');
    // Distinct in float32, equal at six decimals.
    expect(Math.fround(1e-7)).toBeLessThan(Math.fround(2e-7));
    expect(main(withFog({ start: 1e-7, end: 2e-7 }))).toContain('scene.fog = new THREE.Fog("#ffffff", 1e-7, 2e-7);');
    expect(Math.fround(1.0000001)).toBeLessThan(Math.fround(1.0000003));
    expect(main(withFog({ start: 1.0000001, end: 1.0000003 }))).toContain('new THREE.Fog("#ffffff", 1.0000001, 1.0000003);');
  });

  it('a param that is not what it should be gives the defaults, never a throw', () => {
    const code = main(withFog({ mode: '__proto__', color: 'nope', start: 'x', end: NaN, density: {} }));
    expect(code).toContain('scene.fog = new THREE.Fog("#ffffff", 100, 1000);');
  });

  it('a colour that is not a #rrggbb string becomes white in the export, and the output still parses', () => {
    const code = main(withFog({ color: '"; throw 1; //\u2028' }));
    expect(code).not.toContain('throw 1');
    expect(code).toContain('scene.fog = new THREE.Fog("#ffffff", 100, 1000);');
    expect(() => parse(code, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it('refuses by name a fog with an input wired, which the export does not write yet', () => {
    const doc = withFog({}, [{ id: 'fog_start', from: { node: 'arcamera', port: 'fov' }, to: { node: 'fog', port: 'start' } }]);
    expect(() => generateSource(doc, 'three', codeEmittersFor('three'))).toThrow(/fog.*start input is wired/s);
  });

  it('a graph without a fog is the golden file, byte for byte', () => {
    const golden = lf(readFileSync('tests/unit/golden/pinball-three.main.js', 'utf8'));
    expect(main(graph('pinball-three'))).toBe(golden);
    expect(golden).not.toContain('fog');
  });
});
