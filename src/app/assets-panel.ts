/**
 * Assets panel: uploads files into the project's AssetStore, lists them, and
 * keeps one <datalist id="assets-<kind>"> per asset kind up to date, which the
 * node editor attaches to the params marked `asset` (suggestions of matching
 * uploads, as asset://<id>/<name> references). The plugins' asset actions (#221)
 * have their buttons under Upload, and one form, progress bar and report.
 */
import { assetKindIds, assetKindLabel, assetRef, MODEL_EXTENSIONS, pluginAssetKinds } from '../core/assets';
import { assetSize, type AssetStore } from '../assets/asset-store';
import type { ParamValue } from '../core/graph';
import { actionParamValue } from '../core/plugins';
import type { AssetAction, AssetActionForm } from '../plugin-api';
import { errorText, runAssetAction } from './asset-action';

/** What the upload picker offers: the plugins' files, then the built-in ones. */
export const uploadAccept = () =>
  // .hdr: an environment's equirectangular image (#135), a `file` asset.
  [...pluginAssetKinds().flatMap((k) => k.extensions), ...MODEL_EXTENSIONS].map((ext) => `.${ext}`).concat('image/*', 'video/*', 'audio/*', '.dat', '.hdr').join(',');

/** ".a", ".a and .b", ".a, .b and .c" */
const extensionList = (extensions: readonly string[]) => {
  const dotted = extensions.map((ext) => `.${ext}`);
  return dotted.length < 2 ? dotted.join('') : `${dotted.slice(0, -1).join(', ')} and ${dotted.at(-1)}`;
};

/** The upload button's tooltip. */
export const uploadHint = () =>
  `Images, videos, sounds, .hdr environments, glTF / GLB models${pluginAssetKinds()
    .map((k) => ` and ${k.label}s (select the ${extensionList(k.extensions)} files together)`)
    .join('')}`;

const formatSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Where an uploaded asset is used: the current graph, the macro library (#141). */
export interface AssetUse {
  graph: boolean;
  library: boolean;
}

/** The question asked before removing an asset in use, naming where it is used; null when it is used nowhere. */
export function assetInUseQuestion(name: string, use: AssetUse): string | null {
  const where = use.graph && use.library ? 'The graph and the macro library use' : use.graph ? 'The graph uses' : use.library ? 'The macro library uses' : null;
  return where && `${where} "${name}". Remove it from the project anyway?`;
}

/** Seconds as m:ss. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

/**
 * The plugins' asset actions (#221): a button each, and one job at a time in `job`, from the file's form to the report.
 * Every text comes from a plugin or a file name, so all of it is set as text, never as markup.
 * `status` is announced by screen readers, so it outlives what `job` shows.
 * Returns what ends whatever `job` shows: a file being read, a form, a run or a result.
 */
function mountAssetActions(
  { buttons, job, status }: { buttons: HTMLElement; job: HTMLElement; status: HTMLElement },
  actions: readonly AssetAction[],
  store: AssetStore,
  log: (msg: string) => void,
): () => void {
  const input = element('input', { className: 'asset-action-input', type: 'file', hidden: true });
  let picked: AssetAction | undefined;
  /** Counts the files picked: a form still being prepared for an earlier one is dropped. */
  let turn = 0;
  /** The running job's. */
  let running: AbortController | undefined;

  /** Replaces what the job shows. A focus that was in it goes to `focus`, or it would fall back to the page. */
  const show = (content: Array<Node | string>, focus?: HTMLElement) => {
    const focused = job.contains(document.activeElement);
    job.replaceChildren(...content);
    job.hidden = content.length === 0;
    if (focused) focus?.focus();
  };
  const hide = () => {
    status.textContent = '';
    show([], actionButtons[Math.max(0, actions.indexOf(picked!))]);
  };
  const closeButton = () => element('button', { textContent: 'Close', onclick: hide });
  const title = (file: File) => element('div', { className: 'asset-job-name', textContent: file.name, title: file.name });
  const failure = (err: unknown) => element('p', { className: 'asset-error', role: 'alert', textContent: errorText(err) });
  const setBusy = (busy: boolean) => [...actionButtons, input].forEach((el) => (el.disabled = busy));

  const actionButtons = actions.map((action) =>
    element('button', {
      className: 'asset-action',
      textContent: action.label,
      onclick() {
        picked = action;
        input.accept = action.extensions.map((ext) => `.${ext}`).join(',');
        input.click();
      },
    }),
  );
  if (!actions.length) return () => {};
  buttons.append(...actionButtons, input);

  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again
    // Before any click, a file set on the input is for the only action there may be.
    const action = picked ?? actions[0];
    if (!file || running) return;
    const mine = ++turn;
    status.textContent = '';
    show([title(file), 'Reading…']);
    try {
      const form = (await action.prepare?.(file)) ?? {};
      if (mine === turn) showForm(action, file, form);
    } catch (err) {
      if (mine === turn) show([failure(err), closeButton()]);
    }
  };

  function showForm(action: AssetAction, file: File, form: AssetActionForm): void {
    const fields = Object.entries(action.params ?? {}).map(([key, spec]) => {
      const value = String(form.params?.[key] ?? spec.default);
      const control =
        spec.kind === 'select'
          ? element('select', {}, ...Object.entries(spec.options).map(([label, option]) => element('option', { value: option, textContent: label })))
          : element('input', { type: 'number', required: true, min: String(spec.min ?? ''), max: String(spec.max ?? ''), step: String(spec.step ?? 'any') });
      control.value = value;
      control.dataset.param = key;
      return { key, spec, control, label: element('label', {}, spec.label, control) };
    });
    const about = element('p', { className: 'asset-job-about' });
    const start = element('button', { className: 'asset-job-start', textContent: 'Generate' });
    /** The values, or null while a field has none. */
    const values = (): Record<string, ParamValue> | null => {
      const entries = fields.map(({ key, spec, control }) => [key, actionParamValue(spec, control.value)] as const);
      return entries.some(([, value]) => value === null) ? null : (Object.fromEntries(entries) as Record<string, ParamValue>);
    };
    const refresh = () => {
      const params = values();
      start.disabled = params === null;
      // A value the field refuses: the browser's own reason, in the user's language.
      about.textContent = params ? (form.describe?.(params) ?? '') : fields.map((f) => f.control.validationMessage).filter(Boolean).join(' ');
    };
    for (const { control } of fields) control.oninput = refresh;
    refresh();
    start.onclick = () => {
      const params = values();
      if (params) void runJob(action, file, params);
    };
    show([title(file), ...fields.map((f) => f.label), about, element('div', { className: 'asset-job-buttons' }, start, element('button', { textContent: 'Cancel', onclick: hide }))]);
  }

  async function runJob(action: AssetAction, file: File, params: Record<string, ParamValue>): Promise<void> {
    const abort = (running = new AbortController());
    const bar = element('progress', { max: 1, value: 0, ariaLabel: action.label });
    // The stage is also in `status`; the clock, which changes every second, is not.
    const stage = element('span', { textContent: 'Starting' });
    const elapsed = element('span', { className: 'asset-job-clock', textContent: clock(0) });
    const from = performance.now();
    const timer = setInterval(() => (elapsed.textContent = clock((performance.now() - from) / 1000)), 1000);
    const cancel = element('button', { textContent: 'Cancel', onclick: () => abort.abort() });
    show([title(file), bar, element('div', { className: 'asset-job-stage' }, stage, elapsed), cancel], cancel);
    setBusy(true);
    // A run takes minutes, and a reload or a closed tab loses it. A mobile browser may not ask.
    const askToStay = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', askToStay);
    /** Ends the job before its last view shows: a disabled button cannot take the focus. */
    const end = () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', askToStay);
      running = undefined;
      setBusy(false);
    };
    try {
      const outcome = await runAssetAction(store, action, file, {
        params,
        signal: abort.signal,
        progress(fraction, text) {
          bar.value = fraction;
          stage.textContent = status.textContent = text;
        },
      });
      end();
      if (!outcome) {
        log(`${file.name}: cancelled`);
        hide();
        return;
      }
      const { asset, report } = outcome;
      log(`+ asset ${asset.name} (${assetKindLabel(asset.kind)}), made from ${file.name}`);
      status.textContent = `${file.name}: done`;
      const close = closeButton();
      // It can be scrolled, so it takes the focus, and a name.
      const result = report ? [element('pre', { className: 'asset-report', role: 'region', ariaLabel: `Result for ${file.name}`, tabIndex: 0, textContent: report })] : [];
      show([title(file), ...result, close], result[0] ?? close);
    } catch (err) {
      end();
      log(`✗ ${file.name}: ${errorText(err)}`);
      status.textContent = '';
      const close = closeButton();
      show([title(file), failure(err), close], close);
    }
  }

  return () => {
    turn++; // a file still being read shows no form
    if (running) running.abort(); // runJob() closes its view
    else hide();
  };
}

/**
 * `inUse(id)`: where the asset is used (asked before removing it). `actions`: the plugins' asset actions (#221).
 * `cancelJob()` ends an action at any stage, from the file being read to its result on display: a file picked, and what
 * an action makes from it, belong to the project they were picked in.
 */
export function mountAssetsPanel(
  container: HTMLElement,
  store: AssetStore,
  log: (msg: string) => void,
  inUse: (id: string) => AssetUse = () => ({ graph: false, library: false }),
  actions: readonly AssetAction[] = [],
): { cancelJob(): void } {
  container.innerHTML = `
    <h3>assets</h3>
    <button class="asset-upload">Upload…</button>
    <input class="asset-input" type="file" multiple hidden />
    <div class="asset-actions"></div>
    <div class="asset-job" hidden></div>
    <div class="asset-status" role="status"></div>
    <ul class="asset-list"></ul>`;
  const input = container.querySelector<HTMLInputElement>('.asset-input')!;
  const list = container.querySelector<HTMLUListElement>('.asset-list')!;
  const upload = container.querySelector<HTMLButtonElement>('.asset-upload')!;
  // Properties, not markup: these strings come from the plugins.
  upload.title = uploadHint();
  input.accept = uploadAccept();
  upload.onclick = () => input.click();
  input.onchange = async () => {
    try {
      for (const a of await store.add([...(input.files ?? [])])) log(`+ asset ${a.name} (${assetKindLabel(a.kind)})`);
    } catch (err) {
      log(`✗ ${(err as Error).message}`);
    }
    input.value = '';
  };

  const part = (name: string) => container.querySelector<HTMLElement>(`.asset-${name}`)!;
  const cancelJob = mountAssetActions({ buttons: part('actions'), job: part('job'), status: part('status') }, actions, store, log);

  const datalists = Object.fromEntries(
    assetKindIds().map((kind) => {
      const dl = document.getElementById(`assets-${kind}`) ?? document.body.appendChild(Object.assign(document.createElement('datalist'), { id: `assets-${kind}` }));
      return [kind, dl];
    }),
  );

  const render = () => {
    list.replaceChildren(
      ...store.list().map((asset) => {
        const ref = assetRef(asset.id, asset.name);
        const li = document.createElement('li');
        li.className = 'asset';
        li.dataset.ref = ref;
        li.dataset.kind = asset.kind;
        li.title = `${ref}\nSet it on a param (the field suggests uploads of its kind).`;
        li.innerHTML = `<span class="asset-name"></span><small></small>`;
        li.querySelector('.asset-name')!.textContent = asset.name;
        li.querySelector('small')!.textContent = `${assetKindLabel(asset.kind)} · ${formatSize(assetSize(asset))}`;
        const remove = Object.assign(document.createElement('button'), { className: 'asset-remove', textContent: '×', title: 'Remove from the project' });
        remove.onclick = () => {
          const question = assetInUseQuestion(asset.name, inUse(asset.id));
          if (question && !confirm(question)) return;
          store.remove(asset.id).then(
            () => log(`- asset ${asset.name}`),
            (err: Error) => log(`✗ cannot remove ${asset.name}: ${err.message}`),
          );
        };
        li.appendChild(remove);
        return li;
      }),
    );
    for (const [kind, dl] of Object.entries(datalists)) {
      dl.replaceChildren(
        ...store.list(kind).map((a) => Object.assign(document.createElement('option'), { value: assetRef(a.id, a.name), label: a.name })),
      );
    }
  };
  store.onChange(render);
  render();
  return { cancelJob };
}
