/**
 * The regression guard of #220 (Task 2, plan test 10): babylonVertexData() split into babylonVertexDataFrom(), which
 * custom geometry goes through too, must give every core shape and the shadow catcher's plane exactly what it gave
 * before the split. The fixture was recorded from dev (01fe17c) before the change, by babylon-vertex-data-digest.ts.
 */
import { describe, expect, test } from 'vitest';
import { babylonVertexData } from '../../../src/runtime/renderers/babylon-adapter';
import { digestVertexData, regressionSpecs } from './babylon-vertex-data-digest';
import fixture from './fixtures/babylon-vertex-data.json';

const recorded = fixture as Record<string, { spec: unknown; digest: unknown }>;

describe('babylonVertexData: every core shape and the catcher plane, as recorded before babylonVertexDataFrom', () => {
  test('the fixture covers the same cases with the same specs', () => {
    expect(Object.fromEntries(regressionSpecs().map(([name, spec]) => [name, spec]))).toEqual(
      Object.fromEntries(Object.entries(recorded).map(([name, { spec }]) => [name, spec])),
    );
  });
  test.each(regressionSpecs())('%s: positions, normals, uvs and indices equal the recorded ones, bit for bit', (name, spec) => {
    expect(digestVertexData(babylonVertexData(spec))).toEqual(recorded[name].digest);
  });
});
