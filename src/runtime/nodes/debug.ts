/**
 * Debug nodes:
 *  - debug.inspector formats whatever flows into it and reports it to the
 *    studio, which shows it inside the node. In the player, reports go nowhere;
 *  - debug.stats shows frame rates and tracker timings (optionally on the AR view);
 *  - debug.trace records a tracker's trace and downloads it (studio only).
 */
import type { GeometryValue, NodeFactory, RendererInfoValue, TrackingStatsValue, TrackingTraceValue } from '../types';
import { serializeTrace, type TraceHeader, type TraceRecord } from '../trackers/trace';
import { rgbaToHex } from '../../core/color';
import type { MaterialSpec, TextureSpec } from '../../core/material';
import type { MeshData } from '../../core/mesh-data';

const REPORT_INTERVAL_MS = 200;
const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(3));

function isMatrix4(v: unknown): v is ArrayLike<number> {
  return !!v && typeof v === 'object' && 'length' in v && (v as ArrayLike<unknown>).length === 16 && typeof (v as ArrayLike<unknown>)[0] === 'number';
}

/** A geometry socket value (#132): a handle with its spec and bounds. */
function isGeometryValue(o: Record<string, unknown>): o is Record<string, unknown> & GeometryValue {
  const handle = o.handle as { kind?: unknown } | null | undefined;
  const bounds = o.bounds as { min?: unknown; max?: unknown } | null | undefined;
  const spec = o.spec as { shape?: unknown } | null | undefined;
  return handle?.kind === 'geometry' && typeof spec?.shape === 'string' && Array.isArray(bounds?.min) && Array.isArray(bounds?.max);
}

/**
 * A meshData value (#220) as script.lite sends it (read by the core's readMeshData): positions and normals always, as
 * arrays of the same length. Recognised by those fields, without walking the arrays.
 */
function isMeshDataValue(o: Record<string, unknown>): o is Record<string, unknown> & MeshData {
  return !('handle' in o) && Array.isArray(o.positions) && Array.isArray(o.normals) && o.positions.length === o.normals.length;
}

/** `meshData n vertices, m triangles`, then `colours RGB|RGBA` and `uvs` when it has them. */
function formatMeshData(o: MeshData): string {
  const n = o.positions.length / 3;
  const triangles = (Array.isArray(o.indices) ? o.indices.length : n) / 3;
  const extras = [Array.isArray(o.colors) ? `colours ${o.colors.length === 4 * n ? 'RGBA' : 'RGB'}` : '', Array.isArray(o.uvs) ? 'uvs' : ''];
  return [`meshData ${n} vertices, ${Math.floor(triangles)} triangles`, ...extras.filter(Boolean)].join(', ');
}

/** A rendererInfo value (#137): plain data, recognised by its fields. */
function isRendererInfo(o: Record<string, unknown>): o is Record<string, unknown> & RendererInfoValue {
  // Every field formatRendererInfo reads, with its type, so an object that only looks like one falls through to the
  // generic formatter (Qodo on #170).
  const c = o.context as Record<string, unknown> | null | undefined;
  const context = c === null || (typeof c === 'object' && typeof c?.antialias === 'boolean' && typeof c.stencil === 'boolean' && typeof c.powerPreference === 'string');
  return (
    typeof o.engine === 'string' &&
    typeof o.webgl === 'number' &&
    typeof o.gpuVendor === 'string' &&
    typeof o.gpuRenderer === 'string' &&
    typeof o.maxTextureSize === 'number' &&
    Array.isArray(o.extensions) &&
    typeof o.drawCalls === 'number' &&
    typeof o.triangles === 'number' &&
    context
  );
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no');

/** The renderer's info as lines: what the author checks first (the GPU, antialias granted), the extensions as a count. */
function formatRendererInfo(i: RendererInfoValue): string {
  const c = i.context;
  return [
    `${i.engine} · ${i.webgl ? `WebGL ${i.webgl}` : 'no WebGL context'}`,
    i.gpuVendor || i.gpuRenderer ? `GPU: ${[i.gpuVendor, i.gpuRenderer].filter(Boolean).join(' · ')}` : 'GPU: not given by the browser',
    ...(c ? [`antialias: ${yesNo(c.antialias)} · stencil: ${yesNo(c.stencil)} · power: ${c.powerPreference}`] : i.webgl ? ['context: lost'] : []),
    `max texture ${i.maxTextureSize} · ${i.extensions.length} extensions`,
    `${i.drawCalls} draw calls · ${i.triangles} triangles`,
  ].join('\n');
}

/** Readable text for any socket value. */
export function formatValue(value: unknown): string {
  if (value === undefined) return '— (no value)';
  if (value === null) return 'null';
  if (typeof value === 'number') return num(value);
  if (typeof value === 'boolean' || typeof value === 'string') return String(value);
  if (isMatrix4(value)) {
    // Column-major storage, shown as rows.
    const rows: string[] = [];
    for (let r = 0; r < 4; r++) {
      rows.push([0, 1, 2, 3].map((c) => num(value[c * 4 + r]).padStart(9)).join(' '));
    }
    return rows.join('\n');
  }
  if (Array.isArray(value)) {
    // Vectors and rotations (vector2, vector3, quaternion, color): the numbers themselves.
    if (value.length && value.length <= 4 && value.every((v) => typeof v === 'number')) return `[${value.map(num).join(', ')}]`;
    // Tracking result: one line per marker.
    if (value.length && value.every((m) => m && typeof m === 'object' && 'found' in m && 'name' in m)) {
      return (value as Array<{ index: number; name: string; found: boolean; onFound: { count: number } }>)
        .map((m) => `${m.index} ${m.name.padEnd(10)} ${m.found ? '● tracked' : '○ lost   '}  found ${m.onFound.count}×`)
        .join('\n');
    }
    return `[${value.length} items]`;
  }
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    // Event values.
    if (typeof o.count === 'number' && typeof o.time === 'number') {
      return o.count === 0 ? 'event: not fired yet' : `event fired ${o.count}× · last ${new Date(o.time).toLocaleTimeString()}`;
    }
    if (isRendererInfo(o)) return formatRendererInfo(o);
    // A meshData value (#220): its counts, never its arrays (up to 300 000 numbers each, every report).
    if (isMeshDataValue(o)) return formatMeshData(o);
    // Engine handles (renderer, scene, objects) are not data: show their kind.
    if ('renderer' in o && typeof (o.renderer as { kind?: string })?.kind === 'string') {
      return `${(o.renderer as { kind: string }).kind} scene`;
    }
    if (typeof o.kind === 'string' && 'canvas' in o) return `${o.kind} renderer`;
    // A geometry (#132): its shape and its bounds' extents, never its handle (Babylon.js's geometry and scene are
    // circular, so JSON.stringify would throw).
    if (isGeometryValue(o)) {
      const { min, max } = o.bounds;
      return `${o.spec.shape} ${[0, 1, 2].map((k) => num(max[k] - min[k])).join(' × ')} mm`;
    }
    // A material or a texture (#133): their values as text, never their handles (engine objects, circular on Babylon.js).
    const kind = (o.handle as { kind?: unknown } | null | undefined)?.kind;
    // A Node Material (#138) has no spec: what it is, never a colour it does not have.
    const nodeMaterial = o.nodeMaterial as { file?: unknown; blocks?: unknown } | null | undefined;
    if (kind === 'material' && typeof nodeMaterial?.file === 'string' && typeof nodeMaterial.blocks === 'number') {
      return `node material ${nodeMaterial.file} · ${nodeMaterial.blocks} blocks`;
    }
    if (kind === 'material' && o.spec && typeof o.spec === 'object') {
      const s = o.spec as MaterialSpec;
      const extras = [s.unlit ? 'unlit' : `metal ${num(s.metalness)} rough ${num(s.roughness)}`, s.opacity < 1 ? `opacity ${num(s.opacity)}` : '', s.side !== 'front' ? s.side : ''];
      return `material ${rgbaToHex(s.color)} ${extras.filter(Boolean).join(' ')}`;
    }
    if (kind === 'texture' && o.spec && typeof o.spec === 'object') {
      const s = o.spec as TextureSpec;
      return `${o.video ? 'video' : 'image'} texture ${o.width}×${o.height} · ${s.wrap} ${num(s.repeatU)}×${num(s.repeatV)}`;
    }
    if ('scene' in o && 'native' in o) return 'scene object';
    // Video values: by tag name, not instanceof, so this also runs outside a browser.
    const tag = (o.element as { tagName?: unknown } | null | undefined)?.tagName;
    if (tag === 'VIDEO' || tag === 'IMG') return `${tag === 'IMG' ? 'image' : 'video'} ${o.width}×${o.height}`;
    return Object.entries(o)
      .map(([k, v]) => `${k}: ${typeof v === 'number' ? num(v) : isMatrix4(v) ? '4x4 matrix' : JSON.stringify(v)}`)
      .join('\n');
  }
  return String(value);
}

export const inspector: NodeFactory = (_params, ctx) => {
  let lastReport = -Infinity;
  let lastText = '';
  const report = (value: unknown, time: number, force = false) => {
    if (!force && time - lastReport < REPORT_INTERVAL_MS) return;
    lastReport = time;
    const text = formatValue(value);
    if (text !== lastText) {
      lastText = text;
      ctx.report(text);
    }
  };
  return {
    init(inputs) {
      report(inputs.value, performance.now(), true);
    },
    update(inputs, frame) {
      report(inputs.value, frame.time);
    },
  };
};

/** debug.stats — graph frame rate, plus tracker timings when connected. */
export const statsNode: NodeFactory = (params, ctx) => {
  let frames = 0;
  let windowStart = 0;
  let fps = 0;
  let overlay: HTMLDivElement | null = null;

  const text = (stats: TrackingStatsValue | undefined) =>
    [
      `render  ${fps.toFixed(0)} fps`,
      ...(stats
        ? [
            `track   ${stats.trackingFps.toFixed(1)} fps`,
            `process ${stats.processMs.toFixed(1)} ms`,
            `latency ${stats.latencyMs.toFixed(1)} ms`,
            `frames  ${stats.frames}`,
          ]
        : []),
    ].join('\n');

  const showOverlay = (content: string) => {
    if (!params.overlay) {
      overlay?.remove();
      overlay = null;
      return;
    }
    // Attach to the AR view once it exists (AR View may init after this node).
    const host = ctx.stage.querySelector<HTMLElement>('.ar-view');
    if (!host) return;
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'stats-overlay'; // kept clear of by ui.* panels
      overlay.style.cssText =
        'position:absolute;left:8px;bottom:8px;padding:4px 6px;background:rgb(0 0 0 / .55);color:#7fffd4;font:11px/1.35 monospace;white-space:pre;border-radius:4px;pointer-events:none';
      host.appendChild(overlay);
    }
    overlay.textContent = content;
  };

  return {
    init() {
      windowStart = performance.now();
    },
    update(inputs, frame) {
      frames++;
      if (frame.time - windowStart < 500) return;
      fps = (frames * 1000) / (frame.time - windowStart);
      frames = 0;
      windowStart = frame.time;
      const content = text(inputs.stats as TrackingStatsValue | undefined);
      ctx.report(content);
      showOverlay(content);
    },
    onParamChange() {
      if (!params.overlay) showOverlay('');
    },
    dispose() {
      overlay?.remove();
    },
  };
};

/**
 * The recording side of debug.trace, without the DOM: sees every trackingTrace
 * value, keeps the records while recording, up to `maxFrames` frames.
 */
export class TraceRecorder {
  private seen: TrackingTraceValue | null = null;
  /** Settings in force now: the header's, then the last live change. */
  private settings: object | null = null;
  private header: TraceHeader | null = null;
  private records: TraceRecord[] = [];
  private frameCount = 0;

  constructor(private readonly maxFrames: number) {}

  get recording() {
    return this.header !== null;
  }

  get frames() {
    return this.frameCount;
  }

  /** Feeds the input value of a graph frame; returns true when Max frames has just been reached. */
  observe(value: TrackingTraceValue | null | undefined): boolean {
    if (!value || value === this.seen) return false;
    if (value.header !== this.seen?.header) this.settings = value.header.settings;
    this.seen = value;
    for (const r of value.records) {
      if (r.type === 'settings') this.settings = r.settings;
      if (!this.header) continue;
      if (r.type === 'frame' && this.frameCount >= this.maxFrames) continue;
      this.records.push(r);
      if (r.type === 'frame') this.frameCount++;
    }
    return this.recording && this.frameCount >= this.maxFrames;
  }

  /** Starts recording from the next records; false while no tracker has sent a header yet. */
  start(): boolean {
    if (!this.seen) return false;
    this.header = { ...this.seen.header, settings: this.settings };
    this.records = [];
    this.frameCount = 0;
    return true;
  }

  /** Stops recording; returns the JSONL trace, or null if no frame was recorded. */
  stop(): string | null {
    const header = this.header;
    const records = this.records;
    this.header = null;
    this.records = [];
    const frames = this.frameCount;
    this.frameCount = 0;
    return header && frames ? serializeTrace({ header, records }) : null;
  }
}

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-ndjson' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.jsonl') ? filename : `${filename}.jsonl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * debug.trace — records a tracker's trace while Recording is on and downloads it as JSONL.
 * Studio only: an exported app must not download files on its own, so in the player it does nothing.
 */
export const traceNode: NodeFactory = (params, ctx) => {
  if (!ctx.studio) return {};
  const recorder = new TraceRecorder(Math.max(1, Math.round(Number(params.maxFrames) || 1)));
  const filename = String(params.filename || '').trim() || 'tracking-trace';
  let lastReport = -Infinity;
  // Cleared when Max frames ends a recording: the next one needs Recording turned off and on.
  let armed = true;

  const finish = (why: string) => {
    const frames = recorder.frames;
    const text = recorder.stop();
    if (!text) {
      ctx.report(`stopped (${why}): no frame recorded`);
      return;
    }
    download(text, filename);
    ctx.log(`${ctx.nodeId}: trace of ${frames} frames downloaded (${why})`);
    ctx.report(`downloaded ${frames} frames (${why})${why === 'max frames' ? '; turn Recording off and on to record again' : ''}`);
  };
  const tryStart = () => {
    if (params.recording && armed && !recorder.recording && recorder.start()) ctx.report('recording…');
  };

  return {
    init(inputs) {
      recorder.observe(inputs.trace as TrackingTraceValue | null | undefined);
      tryStart();
      if (!recorder.recording) ctx.report(params.recording ? 'waiting for the tracker' : 'idle');
    },
    update(inputs, frame) {
      // Recording may be on before the tracker's first value: start as soon as it arrives.
      if (params.recording && armed && !recorder.recording) {
        recorder.observe(inputs.trace as TrackingTraceValue | null | undefined);
        tryStart();
        return;
      }
      if (recorder.observe(inputs.trace as TrackingTraceValue | null | undefined)) {
        armed = false;
        finish('max frames');
        return;
      }
      if (recorder.recording && frame.time - lastReport >= REPORT_INTERVAL_MS) {
        lastReport = frame.time;
        ctx.report(`recording… ${recorder.frames} frames`);
      }
    },
    onParamChange(key) {
      if (key !== 'recording') return;
      armed = true;
      if (params.recording) tryStart();
      else if (recorder.recording) finish('recording off');
    },
    dispose() {
      if (recorder.recording) finish('preview stopped');
    },
  };
};
