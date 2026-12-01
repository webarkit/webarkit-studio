/**
 * The palette (#180): one `<details>` per category, in `CATEGORY_ORDER`, after the Macros group the macro library
 * fills. Which groups are open is remembered in this browser; only a user's click changes it. A search opens the
 * groups with a match and hides the others for the view only, and clearing it gives the remembered state back.
 * The category bar above the list jumps to a group.
 *
 * Inside a group, the nodes with a `subcategory` sit in a nested `<details>` per label (#197), after the group's loose
 * nodes. A subgroup's open state is remembered too, under `<category>/<label>`; a search opens the subgroups with a
 * match and hides the others. The bar keeps one button per group.
 */
import type { NodeCategory, NodeDefinition } from '../nodes/catalog';
import { addable, CATEGORY_ORDER, searchNodes, SUBCATEGORY_ORDER } from '../editor/node-search';

export const PALETTE_GROUPS_KEY = 'webarkit-studio:palette-groups';

/** The stored open / closed state: own keys with a boolean value only; anything else is an empty state (the default). */
export function readGroupState(raw: string | null): Map<string, boolean> {
  const state = new Map<string, boolean>();
  if (raw === null) return state;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return state;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return state;
  // JSON.parse makes a "__proto__" key an own property, and Object.entries reads it as data.
  for (const [key, value] of Object.entries(parsed)) if (typeof value === 'boolean') state.set(key, value);
  return state;
}

/**
 * Object.fromEntries defines its keys, so "__proto__" is written as data too. With `keep`, only those keys are
 * written: a stored key no group has (a removed plugin's category) is not carried on.
 */
export function writeGroupState(state: Map<string, boolean>, keep?: ReadonlySet<string>): string {
  return JSON.stringify(Object.fromEntries([...state].filter(([key]) => !keep || keep.has(key))));
}

/** The category bar wraps up to this many lines, then becomes one row that scrolls. */
const BAR_MAX_LINES = 5;

/** Math is the longest group: it starts closed. A subgroup (a `<category>/<label>` key, #197) starts closed too. */
export function groupOpenByDefault(key: string): boolean {
  return key !== 'math' && !key.includes('/');
}

/** A subgroup of a palette group (#197): the nodes of one `subcategory` label, in catalog order. */
export interface PaletteSubgroup {
  label: string;
  /** Its key in the stored state: `<category>/<label>`. */
  key: string;
  defs: NodeDefinition[];
}

/** A palette group: the addable nodes of one category, the loose ones (no `subcategory`) first, then its subgroups. */
export interface PaletteGroup {
  category: NodeCategory;
  loose: NodeDefinition[];
  subgroups: PaletteSubgroup[];
}

/**
 * The palette's groups, in `CATEGORY_ORDER`, with only the addable nodes and no empty group. Subgroups come in
 * `SUBCATEGORY_ORDER`, then the others (a plugin's own) in the order their first node appears. Labels come from
 * definitions: they are kept in a `Map`, never as object keys, so `__proto__` is a label like any other.
 */
export function paletteGroups(defs: NodeDefinition[]): PaletteGroup[] {
  const groups: PaletteGroup[] = [];
  for (const category of CATEGORY_ORDER) {
    const inGroup = defs.filter((d) => d.category === category && addable(d));
    if (!inGroup.length) continue;
    const loose: NodeDefinition[] = [];
    const byLabel = new Map<string, NodeDefinition[]>();
    for (const def of inGroup) {
      const label = def.subcategory;
      if (typeof label !== 'string' || label.trim() === '') {
        loose.push(def);
        continue;
      }
      const members = byLabel.get(label);
      if (members) members.push(def);
      else byLabel.set(label, [def]);
    }
    const order = (Object.hasOwn(SUBCATEGORY_ORDER, category) ? SUBCATEGORY_ORDER[category] : undefined) ?? [];
    const labels = [...order.filter((label) => byLabel.has(label)), ...[...byLabel.keys()].filter((label) => !order.includes(label))];
    groups.push({ category, loose, subgroups: labels.map((label) => ({ label, key: `${category}/${label}`, defs: byLabel.get(label)! })) });
  }
  return groups;
}

/**
 * Which groups and subgroups a search shows, by key: those with a node in `shown`. A group with subgroups shows when
 * any of its nodes does, loose or not; a subgroup with no match is hidden, even when its group shows.
 */
export function searchVisibility(groups: PaletteGroup[], shown: ReadonlySet<string>): Map<string, boolean> {
  const visible = new Map<string, boolean>();
  for (const group of groups) {
    let any = group.loose.some((d) => shown.has(d.type));
    for (const sub of group.subgroups) {
      const match = sub.defs.some((d) => shown.has(d.type));
      visible.set(sub.key, match);
      any ||= match;
    }
    visible.set(group.category, any);
  }
  return visible;
}

export interface PaletteElements {
  search: HTMLInputElement;
  bar: HTMLElement;
  list: HTMLElement;
}

export interface PaletteUi {
  /** The Macros group, with its summary and an empty body, for the macro library to fill. */
  macroGroup: HTMLDetailsElement;
  /** The macro library's filter, run on each search before the groups' open state is applied. */
  attachMacros(filter: (query: string) => void): void;
  /** Disables the bar buttons of hidden groups: the macro library hides its group on its own, after an import too. */
  refresh(): void;
}

export function mountPalette(els: PaletteElements, defs: NodeDefinition[], addNode: (type: string) => void): PaletteUi {
  const { search, bar, list } = els;
  let state = new Map<string, boolean>();
  try {
    state = readGroupState(localStorage.getItem(PALETTE_GROUPS_KEY));
  } catch {
    // Storage blocked: the default state.
  }
  const save = () => {
    try {
      localStorage.setItem(PALETTE_GROUPS_KEY, writeGroupState(state, new Set([...groups.keys(), ...subgroups.keys()])));
    } catch {
      // A view preference: the state in memory still applies until reload.
    }
  };
  const remembered = (key: string) => state.get(key) ?? groupOpenByDefault(key);
  const searching = () => search.value.trim() !== '';

  const groups = new Map<string, HTMLDetailsElement>();
  const barButtons = new Map<string, HTMLButtonElement>();
  const makeGroup = (key: string, title: string, count?: number) => {
    const details = document.createElement('details');
    details.className = 'palette-group';
    details.dataset.group = key;
    const summary = document.createElement('summary');
    const heading = document.createElement('h3');
    heading.textContent = title;
    // The keys are the category names and `macros`: safe in an id. The heading names the group (#190).
    heading.id = `palette-heading-${key}`;
    details.setAttribute('aria-labelledby', heading.id);
    summary.append(heading);
    if (count !== undefined) {
      const small = document.createElement('span');
      small.className = 'palette-count';
      small.textContent = `(${count})`;
      summary.append(small);
    }
    details.append(summary);
    details.open = remembered(key);
    // Only a click saves (mouse, or Enter / Space): a search's own toggle events arrive later, maybe after it is cleared.
    summary.addEventListener('click', () => {
      if (searching()) return;
      state.set(key, !details.open);
      save();
    });
    groups.set(key, details);
    list.append(details);
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.textContent = title;
    jump.dataset.group = key;
    jump.onclick = () => {
      details.open = true;
      if (!searching()) {
        state.set(key, true);
        save();
      }
      // Not scrollIntoView: the sticky summary of a group above the view sits at the bottom of its <details>.
      list.scrollTop += details.getBoundingClientRect().top - list.getBoundingClientRect().top;
    };
    barButtons.set(key, jump);
    bar.append(jump);
    return details;
  };

  // A subgroup (#197): a `<details>` inside its group's, with an `<h4>` heading and its own remembered state. Its
  // label comes from a definition: it reaches the page only as text and attribute values, and the heading's id uses
  // an index, never the label.
  const subgroups = new Map<string, HTMLDetailsElement>();
  const makeSubgroup = (parent: HTMLDetailsElement, category: string, index: number, sub: PaletteSubgroup) => {
    const details = document.createElement('details');
    details.className = 'palette-subgroup';
    details.dataset.subgroup = sub.label;
    const summary = document.createElement('summary');
    const heading = document.createElement('h4');
    heading.textContent = sub.label;
    heading.id = `palette-heading-${category}-${index}`;
    details.setAttribute('aria-labelledby', heading.id);
    const small = document.createElement('span');
    small.className = 'palette-count';
    small.textContent = `(${sub.defs.length})`;
    summary.append(heading, small);
    details.append(summary);
    details.open = remembered(sub.key);
    // As a group's: only a user's click outside a search saves.
    summary.addEventListener('click', () => {
      if (searching()) return;
      state.set(sub.key, !details.open);
      save();
    });
    subgroups.set(sub.key, details);
    parent.append(details);
    return details;
  };

  const macroGroup = makeGroup('macros', 'Macros');
  const buttons = new Map<string, HTMLButtonElement>();
  const addButton = (parent: HTMLElement, category: string, def: NodeDefinition) => {
    const btn = document.createElement('button');
    btn.innerHTML = `${def.label}${def.provider !== 'core' ? `<small>${def.provider}</small>` : ''}`;
    btn.title = def.description;
    btn.className = `cat-${category}`;
    btn.onclick = () => addNode(def.type);
    parent.appendChild(btn);
    buttons.set(def.type, btn);
  };
  const layoutGroups = paletteGroups(defs);
  for (const { category, loose, subgroups: subs } of layoutGroups) {
    const count = loose.length + subs.reduce((n, sub) => n + sub.defs.length, 0);
    const details = makeGroup(category, category, count);
    for (const def of loose) addButton(details, category, def);
    for (const [index, sub] of subs.entries()) {
      const inner = makeSubgroup(details, category, index, sub);
      for (const def of sub.defs) addButton(inner, category, def);
    }
  }

  // Room after the last group, so that its heading too can be scrolled to the top (layoutTail()).
  const tail = document.createElement('div');
  tail.className = 'palette-tail';
  list.append(tail);

  const refresh = () => {
    for (const [key, jump] of barButtons) jump.disabled = Boolean(groups.get(key)!.hidden);
  };

  let macroFilter: ((query: string) => void) | undefined;
  // Filter: same ranking as the context menu search; groups with no match are hidden.
  search.oninput = () => {
    const shown = new Set(searchNodes(search.value, defs).map((d) => d.type));
    for (const [type, btn] of buttons) btn.hidden = !shown.has(type);
    const visible = searchVisibility(layoutGroups, shown);
    for (const [key, details] of groups) {
      if (key !== 'macros') details.hidden = !visible.get(key);
    }
    for (const [key, details] of subgroups) details.hidden = !visible.get(key);
    macroFilter?.(search.value);
    const query = searching();
    // The Macros group stays open during a search: the library hides or shows it on its own, after an import too.
    for (const [key, details] of groups) details.open = query ? key === 'macros' || !details.hidden : remembered(key);
    for (const [key, details] of subgroups) details.open = query ? !details.hidden : remembered(key);
    refresh();
  };

  // Wrapped up to five lines, so today's groups are all in view; beyond that (plugins add groups), one row that
  // scrolls. Measured, since plugins and the column's width change it.
  const layoutBar = () => {
    bar.classList.remove('scroll');
    const lines = new Set([...barButtons.values()].map((b) => b.offsetTop)).size;
    bar.classList.toggle('scroll', lines > BAR_MAX_LINES);
  };
  // A group heading's height: a subgroup's heading sticks just below it (#197), through --palette-heading.
  const groupHeading = () => Math.max(0, ...[...groups.values()].map((d) => d.querySelector<HTMLElement>(':scope > summary')!.offsetHeight));
  // The palette's height minus one heading: enough for any heading to reach the top, sized from the palette itself.
  // A subgroup's heading stops below its group's, so with both headings counted it needs less room than that.
  const layoutTail = (heading: number) => {
    tail.style.height = `${Math.max(0, list.clientHeight - heading)}px`;
  };
  let heading = 0;
  const layout = () => {
    layoutBar();
    // A search with no match hides every group, which then measures 0: keep the last height measured instead.
    heading = groupHeading() || heading;
    list.style.setProperty('--palette-heading', `${heading}px`);
    layoutTail(heading);
  };
  layout();
  // The column (a narrower layout), the list itself (the assets panel below it grows) and the bar change the sizes.
  // Observing the bar does not loop: layoutBar() ends in the same size whenever the width is the same.
  const resized = new ResizeObserver(layout);
  resized.observe(list.parentElement ?? list);
  resized.observe(list);
  resized.observe(bar);

  return {
    macroGroup,
    attachMacros(filter) {
      macroFilter = filter;
    },
    refresh,
  };
}
