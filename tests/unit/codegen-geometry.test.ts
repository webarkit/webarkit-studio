// The source code export's geometry (#132): each shape's three.js expression, as the exported app writes it, is
// evaluated against three and its vertices' bounds compared with the core's, within the report's 1e-4 mm. The
// Three.js adapter builds the same shapes (tests/unit/conformance/geometry-shapes.test.ts): this keeps the two mappings equal.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { parse } from 'acorn';
import type { GraphDocument } from '../../src/core/graph';
import { codeEmittersFor, generateSource } from '../../src/export/codegen';
import { THREE_EMITTERS, threeGeometryCode } from '../../src/export/codegen/three';
import { geometryBounds, type GeometrySpec } from '../../src/core/geometry';
import { meshNormals } from '../../src/core/mesh-data';

const SHAPES: GeometrySpec[] = [
  { shape: 'box', width: 30, depth: 20, height: 10 },
  { shape: 'sphere', radius: 15, detail: 13 },
  { shape: 'cylinder', radiusTop: 0, radiusBottom: 10, height: 30, detail: 32 },
  { shape: 'cylinder', radiusTop: 12, radiusBottom: 4, height: 8, detail: 17 },
  { shape: 'plane', width: 30, depth: 20 },
  { shape: 'torus', radius: 20, tube: 5, detail: 9 },
  { shape: 'torusKnot', radius: 80 / 3, tube: 8, p: 2, q: 3, detail: 100 },
  { shape: 'capsule', radius: 5, height: 30, detail: 10 },
  { shape: 'capsule', radius: 5, height: 4, detail: 16 },
];

describe('the exported geometry statement', () => {
  it.each(['box', 'sphere', 'cylinder', 'plane', 'torus', 'capsule'] as const)(
    "%s: the statement ends with its semicolon, the note after it (no reliance on automatic semicolon insertion)",
    (shape) => {
      const doc = JSON.parse(readFileSync('public/graphs/pinball-three.json', 'utf8')) as GraphDocument;
      doc.nodes.find((n) => n.id === 'prim_pinball_geometry')!.type = `geometry.${shape}`;
      doc.nodes.find((n) => n.id === 'prim_pinball_geometry')!.params = {};
      const main = generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
      const line = main.split('\n').find((l) => l.startsWith('const prim_pinball_geometry = '))!;
      expect(line).toMatch(/\); \/\/ [^;]+$/);
      expect(() => parse(main, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    },
  );
});

describe('threeGeometryCode: the exported geometry has the core bounds', () => {
  it.each(SHAPES.map((s) => [JSON.stringify(s), s] as const))('%s', (_, spec) => {
    const { code } = threeGeometryCode(spec);
    const geometry = new Function('THREE', `return ${code}\n;`)(THREE) as THREE.BufferGeometry;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const want = geometryBounds(spec);
    const got = { min: box.min.toArray(), max: box.max.toArray() };
    // The code writes sizes with 6 decimals: within the report's 1e-4 mm.
    for (let k = 0; k < 3; k++) {
      expect(Math.abs(got.min[k] - want.min[k]), `${code} min[${k}]`).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(got.max[k] - want.max[k]), `${code} max[${k}]`).toBeLessThanOrEqual(1e-4);
    }
  });
});

// geometry.custom (#220): the mesh data of the json param, written as a BufferGeometry.
describe('the exported geometry.custom', () => {
  const TRI = { positions: [0, 0, 0, 10, 0, 5, 0, 10, 20.123456789] };
  const QUAD = { positions: [-20, -20, 0, 20, -20, 0, 20, 20, 8, -20, 20, 0], indices: [0, 1, 2, 0, 2, 3] };

  /** pinball-three with its geometry replaced by a geometry.custom (and a scene.material on its mesh, when asked). */
  function custom(json: unknown, opts: { material?: boolean } = {}): GraphDocument {
    const doc = JSON.parse(readFileSync('public/graphs/pinball-three.json', 'utf8')) as GraphDocument;
    const node = doc.nodes.find((n) => n.id === 'prim_pinball_geometry')!;
    node.type = 'geometry.custom';
    node.params = { json: typeof json === 'string' ? json : JSON.stringify(json) };
    if (opts.material) {
      doc.nodes.push({ id: 'shared', type: 'scene.material', params: { opacity: 0.5 }, position: { x: 0, y: 0 } });
      doc.edges.push({ id: 'em1', from: { node: 'scene', port: 'scene' }, to: { node: 'shared', port: 'scene' } });
      doc.edges.push({ id: 'em2', from: { node: 'shared', port: 'material' }, to: { node: 'prim_pinball', port: 'material' } });
    }
    return doc;
  }
  const main = (doc: GraphDocument) => generateSource(doc, 'three', codeEmittersFor('three')).files['src/main.js'];
  const parses = (code: string) => expect(() => parse(code, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  const line = (code: string, start: string) => code.split('\n').find((l) => l.startsWith(start))!;

  it('an unindexed mesh: the attributes, with the core normals and round-trip numbers, and bottom / top from the bounds', () => {
    const code = main(custom(TRI));
    parses(code);
    const g = line(code, 'const prim_pinball_geometry = ');
    expect(g).toContain("setAttribute('position', new THREE.Float32BufferAttribute([0,0,0,10,0,5,0,10,20.123456789], 3))");
    // The core's normals, written as numbers that read back the same.
    expect(g).toContain(`setAttribute('normal', new THREE.Float32BufferAttribute([${meshNormals(TRI.positions).join(',')}], 3))`);
    expect(g).not.toContain('setIndex');
    expect(g).not.toContain("'uv'");
    expect(g).not.toContain("'color'");
    // resting: the bottom is 0, so no lift (the bounds are checked by the lift test below)
    expect(code).not.toContain('vertexColors');
  });

  it('an indexed mesh with uvs and RGB colours: the index, and the mesh draws coloured on its own material', () => {
    const code = main(custom({ ...QUAD, uvs: [0, 0, 1, 0, 1, 1, 0, 1], colors: [1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0] }));
    parses(code);
    const g = line(code, 'const prim_pinball_geometry = ');
    expect(g).toContain('.setIndex([0,1,2,0,2,3])');
    expect(g).toContain("setAttribute('uv', new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1], 2))");
    expect(g).toContain("setAttribute('color', new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,1,1,0], 3))");
    const m = line(code, 'const prim_pinball = ');
    expect(m).toContain('vertexColors: true');
    expect(m).not.toContain('transparent');
  });

  it('RGBA colours: the own material blends, with no depth writes', () => {
    const code = main(custom({ ...TRI, colors: [1, 0, 0, 0.5, 0, 1, 0, 1, 0, 0, 1, 0.25] }));
    parses(code);
    expect(line(code, 'const prim_pinball_geometry = ')).toContain("setAttribute('color', new THREE.Float32BufferAttribute([1,0,0,0.5,0,1,0,1,0,0,1,0.25], 4))");
    expect(line(code, 'const prim_pinball = ')).toContain('vertexColors: true, transparent: true, depthWrite: false');
  });

  it('a shared scene.material is not changed: the coloured mesh takes a copy of it, with the flags', () => {
    const code = main(custom({ ...TRI, colors: [1, 0, 0, 0.5, 0, 1, 0, 1, 0, 0, 1, 0.25] }, { material: true }));
    parses(code);
    expect(code).toContain('new THREE.Mesh(prim_pinball_geometry, shared.clone());');
    expect(code).toContain('prim_pinball.material.vertexColors = true;');
    expect(code).toContain('prim_pinball.material.transparent = true;');
    expect(code).toContain('prim_pinball.material.depthWrite = false;');
    const plain = main(custom({ ...TRI }, { material: true }));
    expect(plain).toContain('new THREE.Mesh(prim_pinball_geometry, shared);');
    expect(plain).not.toContain('vertexColors');
  });

  it('bottom and top are the bounds of the vertices: a resting mesh is lifted by the bottom', () => {
    const code = main(custom({ positions: [0, 0, -4, 10, 0, 6, 0, 10, 12] }));
    expect(code).toContain('resting on the marker: lifted by 4 mm');
  });

  it('the evaluated geometry has the attributes, the index and the core bounds', () => {
    const spec = { shape: 'custom' as const, positions: QUAD.positions, indices: QUAD.indices, normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], colors: [1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0] };
    const geometry = new Function('THREE', `return ${threeGeometryCode(spec).code}\n;`)(THREE) as THREE.BufferGeometry;
    expect(Array.from(geometry.getAttribute('position').array)).toEqual(QUAD.positions);
    expect(geometry.getAttribute('color').itemSize).toBe(3);
    expect(Array.from(geometry.getIndex()!.array)).toEqual(QUAD.indices);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.max.z).toBe(geometryBounds(spec).max[2]);
  });

  it("the emitter refuses a wired meshData input", () => {
    // No node with an emitter gives a meshData value (only a script does, which has none), so no graph reaches this
    // through generateSource(): the emitter is given a wired input directly.
    const emit = THREE_EMITTERS['geometry.custom'];
    const ctx = { node: { id: 'g' }, params: { json: JSON.stringify(QUAD) }, inputs: { scene: 's', meshData: 'md' }, from: () => undefined, fromEach: () => [], name: () => 'g', literal: JSON.stringify };
    expect(() => emit(ctx as never)).toThrow('its meshData input is wired');
  });

  it('a script feeding the meshData input: the export refuses it, naming the script node', () => {
    const demo = JSON.parse(readFileSync('public/graphs/pinball-custom.json', 'utf8')) as GraphDocument;
    const script = demo.nodes.find((n) => n.type === 'script.lite')!;
    const doc = custom(QUAD);
    doc.nodes.push({ ...script, id: 'ribbon' });
    doc.edges.push({ id: 'em3', from: { node: 'ribbon', port: 'shape' }, to: { node: 'prim_pinball_geometry', port: 'meshData' } });
    expect(() => main(doc)).toThrow(/- ribbon \(script\.lite\): no three source code for this node yet/);
  });

  it('a malformed json is refused, naming the node and the problem', () => {
    expect(() => main(custom('{not json'))).toThrow(/prim_pinball_geometry.*not valid JSON/s);
    expect(() => main(custom({ positions: [0, 0] }))).toThrow(/prim_pinball_geometry/);
  });
});
