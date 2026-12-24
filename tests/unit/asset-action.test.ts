// The assets panel's plugin actions (#221): what an action returns is stored like an upload, or not at all.
// A made-up plugin kind, so none of it can depend on the jsartoolkitNFT plugin.
import { beforeAll, describe, expect, it } from 'vitest';
import { errorText, runAssetAction } from '../../src/app/asset-action';
import { AssetStore, memoryBackend } from '../../src/assets/asset-store';
import { registerAssetKinds } from '../../src/core/assets';
import { actionParamValue } from '../../src/core/plugins';
import type { AssetAction, AssetActionResult } from '../../src/plugin-api';

beforeAll(() => registerAssetKinds([{ id: 'acmeMarker', label: 'Acme marker', extensions: ['mk1', 'mk2'] }]));

const action = (run: AssetAction['run']): AssetAction => ({ label: 'Make', kind: 'acmeMarker', extensions: ['jpg'], run });
const both = (): AssetActionResult => ({ files: { mk1: new Blob(['one']), mk2: new Blob(['two']) }, report: 'fine' });
const image = (name = 'my poster.v2.jpg') => new File(['pixels'], name);
const setup = async () => ({ store: await AssetStore.open(memoryBackend()), abort: new AbortController(), progress: () => {} });

describe('runAssetAction', () => {
  it("stores the result as one asset of the kind, named after the image, and returns the plugin's report", async () => {
    const { store, abort, progress } = await setup();
    const result = await runAssetAction(store, action(async () => both()), image(), { params: {}, signal: abort.signal, progress });
    expect(result?.report).toBe('fine');
    expect(store.list()).toEqual([result!.asset]);
    expect(result!.asset).toMatchObject({ kind: 'acmeMarker', name: 'my poster.v2' });
    expect(await result!.asset.files.mk1.text()).toBe('one');
    expect(await result!.asset.files.mk2.text()).toBe('two');
  });

  it('never replaces an asset: the same image twice makes two', async () => {
    const { store, abort, progress } = await setup();
    for (let i = 0; i < 2; i++) await runAssetAction(store, action(async () => both()), image(), { params: {}, signal: abort.signal, progress });
    expect(new Set(store.list().map((a) => a.id)).size).toBe(2);
  });

  it('hands the params, the signal and the progress on', async () => {
    const { store, abort } = await setup();
    const seen: unknown[] = [];
    await runAssetAction(
      store,
      action(async (file, { params, signal, progress }) => {
        seen.push(file.name, params, signal === abort.signal);
        progress(0.5, 'half');
        return both();
      }),
      image(),
      { params: { dpi: 220 }, signal: abort.signal, progress: (...a) => seen.push(a) },
    );
    expect(seen).toEqual(['my poster.v2.jpg', { dpi: 220 }, true, [0.5, 'half']]);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['a missing file', { mk1: new Blob([]) }, /"Make" gave \.mk1, not the \.mk1, \.mk2 of its kind \(Acme marker\)/],
    ['an extra file', { mk1: new Blob([]), mk2: new Blob([]), jpg: new Blob([]) }, /"Make" gave \.mk1, \.mk2, \.jpg/],
    ['a file that is not a Blob', { mk1: new Blob([]), mk2: 'text' }, /"Make" gave a \.mk2 that is not a file/],
  ])('refuses %s, and stores nothing', async (_name, files, problem) => {
    const { store, abort, progress } = await setup();
    const run = runAssetAction(store, action(async () => ({ files }) as AssetActionResult), image(), { params: {}, signal: abort.signal, progress });
    await expect(run).rejects.toThrow(problem);
    expect(store.list()).toEqual([]);
  });

  it.each([undefined, null, {}, { files: null }])('an action that returns %j fails: it was not cancelled', async (result) => {
    const { store, abort, progress } = await setup();
    const run = runAssetAction(store, action(async () => result as unknown as AssetActionResult), image(), { params: {}, signal: abort.signal, progress });
    await expect(run).rejects.toThrow('"Make" gave no files');
    expect(store.list()).toEqual([]);
  });

  it('keeps the progress in 0 to 1, and drops one that is no number', async () => {
    const { store, abort } = await setup();
    const seen: number[] = [];
    const reports = [-1, 0.25, NaN, Infinity, 2];
    await runAssetAction(
      store,
      action(async (_file, { progress }) => {
        for (const f of reports) progress(f, 'x');
        return both();
      }),
      image(),
      { params: {}, signal: abort.signal, progress: (f) => seen.push(f) },
    );
    expect(seen).toEqual([0, 0.25, 1]);
  });

  it('stores nothing when the action fails, and gives its error', async () => {
    const { store, abort, progress } = await setup();
    const run = runAssetAction(store, action(() => Promise.reject(new Error('no memory'))), image(), { params: {}, signal: abort.signal, progress });
    await expect(run).rejects.toThrow('no memory');
    expect(store.list()).toEqual([]);
  });

  it('a cancel ends the run at once and stores nothing, even when the plugin ignores the signal', async () => {
    const { store, abort, progress } = await setup();
    let finish = (_: AssetActionResult) => {};
    const late = new Promise<AssetActionResult>((resolve) => (finish = resolve));
    const reported: number[] = [];
    let report: (f: number, s: string) => void = progress;
    const run = runAssetAction(
      store,
      action((_file, given) => {
        report = given.progress;
        return late;
      }),
      image(),
      { params: {}, signal: abort.signal, progress: (f) => reported.push(f) },
    );
    await Promise.resolve();
    abort.abort();
    expect(await run).toBeNull();
    report(0.9, 'still going');
    finish(both());
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(store.list()).toEqual([]);
    expect(reported).toEqual([]);
  });

  it('a cancel is not an error when the plugin rejects because of it', async () => {
    const { store, abort, progress } = await setup();
    const run = runAssetAction(
      store,
      action((_file, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))),
      image(),
      { params: {}, signal: abort.signal, progress },
    );
    await Promise.resolve();
    abort.abort();
    expect(await run).toBeNull();
  });

  it('a cancel while the result is being saved leaves nothing behind', async () => {
    const { abort, progress } = await setup();
    const backend = memoryBackend();
    const store = await AssetStore.open({
      ...backend,
      async write(change) {
        abort.abort();
        await backend.write(change);
      },
    });
    expect(await runAssetAction(store, action(async () => both()), image(), { params: {}, signal: abort.signal, progress })).toBeNull();
    expect(store.list()).toEqual([]);
  });
});

it('has text for anything a plugin throws', () => {
  expect(errorText(new Error('no memory'))).toBe('no memory');
  expect(errorText('plain')).toBe('plain');
  expect(errorText(undefined)).toBe('unknown error');
  expect(errorText(new Error(''))).toBe('unknown error');
});

describe('actionParamValue', () => {
  const dpi = { kind: 'number', label: 'dpi', default: 150, min: 1, max: 1000 } as const;
  const level = { kind: 'select', label: 'Level', default: '2', options: { Few: '0', Default: '2' } } as const;

  it('reads a number inside its range, and nothing else', () => {
    expect(actionParamValue(dpi, '220.5')).toBe(220.5);
    for (const text of ['', ' ', 'abc', '0', '1001', 'Infinity', 'NaN']) expect(actionParamValue(dpi, text), text).toBeNull();
  });

  it("takes only the steps of a number's step, counted from its min as the field does", () => {
    const whole = { ...dpi, step: 1 };
    expect(actionParamValue(whole, '96')).toBe(96);
    expect(actionParamValue(whole, '96.9')).toBeNull();
    const tenths = { kind: 'number', label: 'x', default: 0.3, min: 0, step: 0.1 } as const;
    expect(actionParamValue(tenths, '0.3')).toBe(0.3);
    expect(actionParamValue(tenths, '0.35')).toBeNull();
  });

  it('reads an option of a select, and nothing else', () => {
    expect(actionParamValue(level, '0')).toBe('0');
    for (const text of ['9', '__proto__', 'toString']) expect(actionParamValue(level, text), text).toBeNull();
  });
});
