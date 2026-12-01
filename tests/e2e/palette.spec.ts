import { expect, test, type Locator, type Page } from '@playwright/test';
import { NODE_CATALOG } from '../../src/nodes/catalog';
import { openStudio, startupDone } from './helpers';

const KEY = 'webarkit-studio:palette-groups';
const group = (page: Page, key: string) => page.locator(`#palette details[data-group="${key}"]`);
const isOpen = (page: Page, key: string) => group(page, key).evaluate((el) => (el as HTMLDetailsElement).open);
const subgroup = (page: Page, key: string, label: string) => group(page, key).locator(`details.palette-subgroup[data-subgroup="${label}"]`);
const isSubOpen = (page: Page, key: string, label: string) => subgroup(page, key, label).evaluate((el) => (el as HTMLDetailsElement).open);

test.describe('palette groups (#180)', () => {
  test('at startup the math group is closed and its buttons are hidden (#180)', async ({ page }) => {
    await openStudio(page);
    expect(await isOpen(page, 'math')).toBe(false);
    await expect(page.locator('#palette .cat-math').first()).toBeHidden();
    expect(await isOpen(page, 'color')).toBe(true);
    expect(await isOpen(page, 'macros')).toBe(true);
    await expect(page.locator('#palette .cat-color').first()).toBeVisible();
    // The heading holds the name alone; the count, read from the group's buttons (its subgroups' too, #197), sits next to it.
    const math = group(page, 'math');
    await expect(math.locator(':scope > summary h3')).toHaveText('math');
    const count = await math.locator('button').count();
    expect(count).toBeGreaterThan(0);
    await expect(math.locator(':scope > summary .palette-count')).toHaveText(`(${count})`);
    await expect(group(page, 'macros').locator(':scope > summary h3')).toHaveText('Macros');
    await expect(group(page, 'macros').locator('.palette-count')).toHaveCount(0);
  });

  test('each palette group is named by its heading (#190)', async ({ page }) => {
    await openStudio(page);
    // The names are the text each h3 holds ('math', 'Macros', 'color').
    for (const name of ['math', 'Macros', 'color']) {
      await expect(page.getByRole('group', { name, exact: true })).toBeVisible();
    }
    const refs = await page.locator('#palette details.palette-group').evaluateAll((els) =>
      els.map((el) => {
        const id = el.getAttribute('aria-labelledby');
        const target = id ? document.getElementById(id) : null;
        return {
          group: (el as HTMLElement).dataset.group,
          id,
          tag: target?.tagName,
          inOwnSummary: !!target && target.parentElement === el.querySelector(':scope > summary'),
        };
      }),
    );
    expect(refs.length).toBeGreaterThan(2);
    for (const ref of refs) {
      expect(ref, `group ${ref.group}`).toMatchObject({ tag: 'H3', inOwnSummary: true });
    }
  });

  test('closing and opening a group survives a reload (#180)', async ({ page }) => {
    await openStudio(page);
    await group(page, 'color').locator(':scope > summary').click();
    await group(page, 'math').locator(':scope > summary').click();
    expect(await isOpen(page, 'color')).toBe(false);
    expect(await isOpen(page, 'math')).toBe(true);
    await page.reload();
    await startupDone(page);
    expect(await isOpen(page, 'color')).toBe(false);
    expect(await isOpen(page, 'math')).toBe(true);
    // Math's buttons sit in subgroups, closed by default (#197): open math shows their headings.
    await expect(group(page, 'math').locator('details.palette-subgroup > summary').first()).toBeVisible();
  });

  test('a search for lerp opens math with Lerp visible, and clearing it closes math again (#180)', async ({ page }) => {
    await openStudio(page);
    await page.fill('#palette-search', 'lerp');
    await expect.poll(() => isOpen(page, 'math')).toBe(true);
    await expect(page.locator('#palette button:visible', { hasText: /^Lerp/ }).first()).toBeVisible();
    // A group with no match is hidden.
    await expect(group(page, 'source')).toBeHidden();
    await expect(group(page, 'logic')).toBeHidden();
    await page.fill('#palette-search', '');
    await expect.poll(() => isOpen(page, 'math')).toBe(false);
    for (const details of await page.locator('#palette details[data-group]').all()) await expect(details).toBeVisible();
  });

  test('a search never changes the remembered state (#180)', async ({ page }) => {
    await openStudio(page);
    await group(page, 'color').locator(':scope > summary').click();
    expect(await isOpen(page, 'color')).toBe(false);
    const stored = () => page.evaluate((key) => localStorage.getItem(key), KEY);
    const frames = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const before = await stored();
    expect(before).not.toBeNull();
    // Typed and cleared in one task, so the toggle events of math (opened, then closed again) arrive after the
    // query is already empty: they must save nothing.
    await page.evaluate(() => {
      const search = document.getElementById('palette-search') as HTMLInputElement;
      for (const value of ['lerp', '']) {
        search.value = value;
        search.dispatchEvent(new Event('input'));
      }
    });
    await frames();
    expect(await stored()).toBe(before);
    await page.fill('#palette-search', 'mix');
    await expect.poll(() => isOpen(page, 'color')).toBe(true);
    await frames();
    expect(await stored()).toBe(before);
    // A click on a summary during a search changes the view only: math has no stored entry, so a save would show.
    await page.fill('#palette-search', 'lerp');
    await expect.poll(() => isOpen(page, 'math')).toBe(true);
    await group(page, 'math').locator(':scope > summary').click();
    expect(await isOpen(page, 'math')).toBe(false);
    await frames();
    expect(await stored()).toBe(before);
    await page.fill('#palette-search', '');
    await expect.poll(() => isOpen(page, 'color')).toBe(false);
    await page.reload();
    await startupDone(page);
    expect(await isOpen(page, 'color')).toBe(false);
    expect(await isOpen(page, 'math')).toBe(false);
  });

  for (const [name, script] of [
    ['an unreadable stored state', `localStorage.setItem(${JSON.stringify(KEY)}, '{')`],
    [
      'a stored state whose read throws',
      `{ const get = Storage.prototype.getItem;
         Storage.prototype.getItem = function (k) { if (k === ${JSON.stringify(KEY)}) throw new Error('blocked'); return get.call(this, k); }; }`,
    ],
  ] as const) {
    test(`${name} gives the default (#180)`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(script);
      await openStudio(page);
      expect(await isOpen(page, 'math')).toBe(false);
      expect(await isOpen(page, 'color')).toBe(true);
      expect(errors).toEqual([]);
    });
  }

  test('a save writes only the groups the palette has (#180)', async ({ page }) => {
    // A stored "__proto__" and a category no group has (a removed plugin's) are read, then left out of the next save.
    await page.addInitScript(`localStorage.setItem(${JSON.stringify(KEY)}, '{"__proto__":true,"acme":false,"math":true}')`);
    await openStudio(page);
    expect(await isOpen(page, 'math')).toBe(true);
    await group(page, 'color').locator(':scope > summary').click();
    expect(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), KEY))!)).toEqual({ math: true, color: false });
  });

  test('the heading of an open group stays at the top while its buttons scroll (#180)', async ({ page }) => {
    await openStudio(page);
    await group(page, 'math').locator(':scope > summary').click();
    // Math's buttons sit in subgroups, closed by default (#197): Arithmetic, the longest, is opened for ten of them.
    const arithmetic = subgroup(page, 'math', 'Arithmetic');
    await expect(arithmetic).toHaveCount(1);
    await arithmetic.locator(':scope > summary').click();
    const tenth = arithmetic.locator('button').nth(9);
    await tenth.evaluate((btn) => {
      const list = document.getElementById('palette')!;
      list.scrollTop += btn.getBoundingClientRect().top - list.getBoundingClientRect().top;
    });
    const summary = group(page, 'math').locator(':scope > summary');
    const [listTop, summaryBox] = await Promise.all([page.locator('#palette').evaluate((el) => el.getBoundingClientRect().top), summary.boundingBox()]);
    expect(Math.abs(summaryBox!.y - listTop)).toBeLessThanOrEqual(1);
    // Drawn above the buttons scrolling under it, not through them.
    const onTop = await summary.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && el.contains(hit));
    });
    expect(onTop).toBe(true);
    // Opaque, so a button under it is hidden rather than drawn through.
    expect(await summary.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
    // Control: the tenth button really is under the heading, so the check above can fail.
    const tenthTop = await tenth.evaluate((el) => el.getBoundingClientRect().top);
    expect(tenthTop).toBeLessThan(summaryBox!.y + summaryBox!.height);
  });

  test('a macro imported during a search that matches it shows in the Macros group (#180)', async ({ page }) => {
    await openStudio(page);
    // A query no node and no preset matches: every group, Macros included, is hidden.
    await page.fill('#palette-search', 'zebrafoo');
    await expect(group(page, 'macros')).toBeHidden();
    const macro = {
      format: 'webarkit-macro',
      version: 1,
      graphVersion: 6,
      id: 'zebra',
      name: 'Zebrafoo',
      description: '',
      plugins: [],
      definition: {
        name: 'Zebrafoo',
        nodes: [{ id: 'n', type: 'math.negate', params: { x: 1 }, position: { x: 0, y: 0 } }],
        edges: [],
        outputs: { value: { node: 'n', port: 'value' } },
      },
    };
    await page.setInputFiles('#macro-file-import', { name: 'zebra.wmacro', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(macro)) });
    // The library shows the group again; the palette must not have left it closed.
    await expect(group(page, 'macros')).toBeVisible();
    await expect(page.locator('.macro-entry[data-macro="zebra"] .macro-add')).toBeVisible();
  });
});

const barButton = (page: Page, key: string) => page.locator(`#palette-bar button[data-group="${key}"]`);
/** How far a group's heading sits below the top of `#palette`, in px. */
const headingOffset = (page: Page, key: string) =>
  group(page, key)
    .locator(':scope > summary')
    .evaluate((el) => el.getBoundingClientRect().top - document.getElementById('palette')!.getBoundingClientRect().top);
const ZEBRA_MACRO = {
  format: 'webarkit-macro',
  version: 1,
  graphVersion: 6,
  id: 'zebra',
  name: 'Zebrafoo',
  description: '',
  plugins: [],
  definition: {
    name: 'Zebrafoo',
    nodes: [{ id: 'n', type: 'math.negate', params: { x: 1 }, position: { x: 0, y: 0 } }],
    edges: [],
    outputs: { value: { node: 'n', port: 'value' } },
  },
};

test.describe('palette category bar (#180)', () => {
  test('the bar has one button per group, in palette order (#180)', async ({ page }) => {
    await openStudio(page);
    const groups = await page.locator('#palette details[data-group]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.group));
    const buttons = await page.locator('#palette-bar button').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.group));
    expect(buttons).toEqual(groups);
    await expect(barButton(page, 'macros')).toHaveText('Macros');
    await expect(barButton(page, 'logic')).toHaveText('logic');
  });

  test('a click on logic in the category bar brings its heading to the top of the palette (#180)', async ({ page }) => {
    await openStudio(page);
    // Control: logic does not start at the top.
    expect(await headingOffset(page, 'logic')).toBeGreaterThan(1);
    await barButton(page, 'logic').click();
    await expect.poll(() => headingOffset(page, 'logic').then(Math.abs)).toBeLessThanOrEqual(1);
  });

  test('a click on a closed group opens it, scrolls to it and remembers it (#180)', async ({ page }) => {
    await openStudio(page);
    expect(await isOpen(page, 'math')).toBe(false);
    await barButton(page, 'math').click();
    expect(await isOpen(page, 'math')).toBe(true);
    await expect.poll(() => headingOffset(page, 'math').then(Math.abs)).toBeLessThanOrEqual(1);
    await page.reload();
    await startupDone(page);
    expect(await isOpen(page, 'math')).toBe(true);
  });

  test('the last group heading can reach the top too (#180)', async ({ page }) => {
    await openStudio(page);
    const last = (await page.locator('#palette-bar button').last().getAttribute('data-group'))!;
    expect(await headingOffset(page, last)).toBeGreaterThan(1);
    await barButton(page, last).click();
    await expect.poll(() => headingOffset(page, last).then(Math.abs)).toBeLessThanOrEqual(1);
  });

  test('during a search the bar buttons of hidden groups are disabled (#180)', async ({ page }) => {
    await openStudio(page);
    await page.fill('#palette-search', 'lerp');
    await expect(barButton(page, 'logic')).toBeDisabled();
    await expect(barButton(page, 'math')).toBeEnabled();
    await page.fill('#palette-search', '');
    for (const button of await page.locator('#palette-bar button').all()) await expect(button).toBeEnabled();
  });

  test('after a matching macro is imported during a search, the Macros bar button is enabled (#180)', async ({ page }) => {
    await openStudio(page);
    await page.fill('#palette-search', 'zebrafoo');
    // Control: nothing matches yet, so the Macros group is hidden and its bar button disabled.
    await expect(group(page, 'macros')).toBeHidden();
    await expect(barButton(page, 'macros')).toBeDisabled();
    await page.setInputFiles('#macro-file-import', { name: 'zebra.wmacro', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(ZEBRA_MACRO)) });
    await expect(group(page, 'macros')).toBeVisible();
    await expect(barButton(page, 'macros')).toBeEnabled();
  });

  test('from the top of the palette, the logic and color buttons are in view without scrolling the bar (#180)', async ({ page }) => {
    await openStudio(page);
    await expect(barButton(page, 'color')).toBeVisible();
    // Boxes, not a click: Playwright scrolls an element into view before it clicks it.
    const m = await page.locator('#palette-bar').evaluate((bar) => {
      const box = bar.getBoundingClientRect();
      const inside = (key: string) => {
        const b = bar.querySelector(`button[data-group="${key}"]`)!.getBoundingClientRect();
        return b.left >= box.left - 0.5 && b.right <= box.right + 0.5 && b.top >= box.top - 0.5 && b.bottom <= box.bottom + 0.5;
      };
      return { scrollLeft: bar.scrollLeft, logic: inside('logic'), color: inside('color') };
    });
    expect(m.scrollLeft).toBe(0);
    expect(m.logic).toBe(true);
    expect(m.color).toBe(true);
  });

  // Measures the bar as it is, and as it would wrap without the scroll class.
  const measureBar = (page: Page) =>
    page.locator('#palette-bar').evaluate((bar) => {
      const tops = () => new Set([...bar.querySelectorAll('button')].map((b) => b.offsetTop)).size;
      const had = bar.classList.contains('scroll');
      bar.classList.remove('scroll');
      const wrapped = tops();
      bar.classList.toggle('scroll', had);
      const style = getComputedStyle(bar);
      const button = bar.querySelector('button')!;
      return {
        wrapped,
        scroll: had,
        rows: tops(),
        scrollWidth: bar.scrollWidth,
        clientWidth: bar.clientWidth,
        height: bar.getBoundingClientRect().height,
        oneRow: button.getBoundingClientRect().height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth),
      };
    });

  test('the bar wraps when it fits in five lines (#180)', async ({ page }) => {
    await openStudio(page);
    await expect(page.locator('#palette-bar button').first()).toBeVisible();
    const m = await measureBar(page);
    // Control: today's groups do not fit on one line, so the bar really wraps.
    expect(m.wrapped).toBeGreaterThan(1);
    expect(m.wrapped).toBeLessThanOrEqual(5);
    expect(m.scroll).toBe(false);
    expect(m.rows).toBe(m.wrapped);
    expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth);
  });

  test('beyond five lines the bar becomes one row that scrolls, measured again when the bar narrows (#180)', async ({ page }) => {
    await openStudio(page);
    await expect(page.locator('#palette-bar button').first()).toBeVisible();
    expect((await measureBar(page)).scroll).toBe(false);
    // Only the bar narrows, not its column: the bar's own size must be observed.
    await page.locator('#palette-bar').evaluate((bar) => {
      bar.style.width = '70px';
    });
    await expect(page.locator('#palette-bar')).toHaveClass(/\bscroll\b/);
    const m = await measureBar(page);
    expect(m.wrapped).toBeGreaterThan(5);
    expect(m.rows).toBe(1);
    expect(m.scrollWidth).toBeGreaterThan(m.clientWidth);
    // A horizontal scrollbar, if the platform draws one inside the box, may add to it.
    expect(m.height).toBeGreaterThanOrEqual(m.oneRow - 1);
    expect(m.height).toBeLessThanOrEqual(m.oneRow + 20);
    await page.locator('#palette-bar').evaluate((bar) => {
      bar.style.width = '';
    });
    await expect(page.locator('#palette-bar')).not.toHaveClass(/\bscroll\b/);
  });

  test('the bar and the search field stay in place while the palette scrolls (#180)', async ({ page }) => {
    await openStudio(page);
    const tops = () =>
      page.evaluate(() => ['palette-bar', 'palette-search'].map((id) => document.getElementById(id)!.getBoundingClientRect().top));
    const before = await tops();
    const scrolled = await page.locator('#palette').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop;
    });
    // Control: the palette really scrolled.
    expect(scrolled).toBeGreaterThan(0);
    expect(await tops()).toEqual(before);
  });
});

/** The issue's subgroups of math, in order, with their counts (#197). */
const MATH_SUBGROUPS: [string, number][] = [
  ['Values and time', 3],
  ['Arithmetic', 15],
  ['Powers and trigonometry', 10],
  ['Vectors', 11],
  ['Matrices', 6],
];
const UI_TYPES = ['page.event', 'ui.button', 'ui.toggle', 'ui.slider', 'ui.colorPicker', 'ui.select'];
const SCRIPT_TYPES = ['script.lite', 'three.script', 'three.renderScript'];
const storedState = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);
const twoFrames = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
/** A palette button's label: its own text, without the provider's `<small>`. */
const buttonLabels = (buttons: Locator) =>
  buttons.evaluateAll((items) => items.map((el) => [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim()));

test.describe('palette subgroups and the ui and script groups (#197)', () => {
  test('opening math shows its five subgroups, closed by default (#197)', async ({ page }) => {
    await openStudio(page);
    const math = group(page, 'math');
    await expect(math.locator('details.palette-subgroup')).toHaveCount(5);
    expect(await math.locator('details.palette-subgroup').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.subgroup))).toEqual(
      MATH_SUBGROUPS.map(([label]) => label),
    );
    await math.locator(':scope > summary').click();
    expect(await isOpen(page, 'math')).toBe(true);
    await expect(math.locator(':scope > summary .palette-count')).toHaveText('(45)');
    for (const [label, count] of MATH_SUBGROUPS) {
      const sub = subgroup(page, 'math', label);
      await expect(sub).toBeVisible();
      expect(await isSubOpen(page, 'math', label), label).toBe(false);
      await expect(sub.locator(':scope > summary h4')).toHaveText(label);
      await expect(sub.locator(':scope > summary .palette-count')).toHaveText(`(${count})`);
      // Named by its heading, as a group is (#190): an id per index, so a label with spaces stays one IDREF.
      await expect(page.getByRole('group', { name: label, exact: true })).toBeVisible();
    }
    // Closed: their buttons are hidden.
    await expect(page.locator('#palette .cat-math', { hasText: /^Lerp/ })).toBeHidden();
  });

  test('the heading of an open subgroup sticks just below its group\'s heading (#197)', async ({ page }) => {
    await openStudio(page);
    await group(page, 'math').locator(':scope > summary').click();
    const arithmetic = subgroup(page, 'math', 'Arithmetic');
    await arithmetic.locator(':scope > summary').click();
    const tenth = arithmetic.locator('button').nth(9);
    await tenth.evaluate((btn) => {
      const list = document.getElementById('palette')!;
      list.scrollTop += btn.getBoundingClientRect().top - list.getBoundingClientRect().top;
    });
    const mathSummary = group(page, 'math').locator(':scope > summary');
    const subSummary = arithmetic.locator(':scope > summary');
    const [mathBox, subBox] = await Promise.all([mathSummary.boundingBox(), subSummary.boundingBox()]);
    expect(Math.abs(subBox!.y - (mathBox!.y + mathBox!.height))).toBeLessThanOrEqual(1);
    // Drawn above the buttons scrolling under it, and not hidden under the group's heading.
    const onTop = await subSummary.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && el.contains(hit));
    });
    expect(onTop).toBe(true);
    // Control: the tenth button really is under the subgroup's heading, so the checks above can fail.
    const tenthTop = await tenth.evaluate((el) => el.getBoundingClientRect().top);
    expect(tenthTop).toBeLessThan(subBox!.y + subBox!.height);
  });

  test('a v0.4.1 state opens math with its subgroups at their default (#197)', async ({ page }) => {
    await page.addInitScript(`localStorage.setItem(${JSON.stringify(KEY)}, '{"math":true}')`);
    await openStudio(page);
    expect(await isOpen(page, 'math')).toBe(true);
    await expect(group(page, 'math').locator('details.palette-subgroup')).toHaveCount(5);
    for (const [label] of MATH_SUBGROUPS) {
      await expect(subgroup(page, 'math', label)).toBeVisible();
      expect(await isSubOpen(page, 'math', label), label).toBe(false);
    }
    await expect(page.locator('#palette .cat-math', { hasText: /^Lerp/ })).toBeHidden();
  });

  test('a search for lerp opens math and only its subgroups with a match, and clearing it gives the remembered state back (#197)', async ({ page }) => {
    await openStudio(page);
    await expect(group(page, 'math').locator('details.palette-subgroup')).toHaveCount(5);
    // A remembered state to come back to: math and Vectors open.
    await group(page, 'math').locator(':scope > summary').click();
    await subgroup(page, 'math', 'Vectors').locator(':scope > summary').click();
    expect(await isSubOpen(page, 'math', 'Vectors')).toBe(true);
    await page.fill('#palette-search', 'lerp');
    await expect.poll(() => isSubOpen(page, 'math', 'Arithmetic')).toBe(true);
    await expect(page.locator('#palette button:visible', { hasText: /^Lerp/ })).toHaveCount(1);
    // "lerp" is also in Expression's description, so Values and time has a match too; the others have none.
    expect(await isSubOpen(page, 'math', 'Values and time')).toBe(true);
    for (const label of ['Powers and trigonometry', 'Vectors', 'Matrices']) await expect(subgroup(page, 'math', label)).toBeHidden();
    await page.fill('#palette-search', '');
    await expect.poll(() => isSubOpen(page, 'math', 'Arithmetic')).toBe(false);
    expect(await isOpen(page, 'math')).toBe(true);
    expect(await isSubOpen(page, 'math', 'Vectors')).toBe(true);
    expect(await isSubOpen(page, 'math', 'Values and time')).toBe(false);
    for (const [label] of MATH_SUBGROUPS) await expect(subgroup(page, 'math', label)).toBeVisible();
  });

  test('closing a subgroup survives a reload (#197)', async ({ page }) => {
    await openStudio(page);
    await expect(group(page, 'math').locator('details.palette-subgroup')).toHaveCount(5);
    await group(page, 'math').locator(':scope > summary').click();
    await subgroup(page, 'math', 'Vectors').locator(':scope > summary').click();
    await subgroup(page, 'math', 'Arithmetic').locator(':scope > summary').click();
    expect(await isSubOpen(page, 'math', 'Vectors')).toBe(true);
    await subgroup(page, 'math', 'Vectors').locator(':scope > summary').click();
    expect(await isSubOpen(page, 'math', 'Vectors')).toBe(false);
    expect(JSON.parse((await storedState(page))!)).toMatchObject({ math: true, 'math/Vectors': false, 'math/Arithmetic': true });
    await page.reload();
    await startupDone(page);
    expect(await isOpen(page, 'math')).toBe(true);
    expect(await isSubOpen(page, 'math', 'Vectors')).toBe(false);
    // Control: a subgroup left open is open again, so the reload really reads the subgroups' state.
    expect(await isSubOpen(page, 'math', 'Arithmetic')).toBe(true);
  });

  test('a click on a subgroup summary during a search saves nothing (#197)', async ({ page }) => {
    await openStudio(page);
    await expect(group(page, 'math').locator('details.palette-subgroup')).toHaveCount(5);
    // A stored state first, so a save would show as a change.
    await group(page, 'color').locator(':scope > summary').click();
    const before = await storedState(page);
    expect(before).not.toBeNull();
    await page.fill('#palette-search', 'lerp');
    await expect.poll(() => isSubOpen(page, 'math', 'Arithmetic')).toBe(true);
    await subgroup(page, 'math', 'Arithmetic').locator(':scope > summary').click();
    // The view changed...
    expect(await isSubOpen(page, 'math', 'Arithmetic')).toBe(false);
    await twoFrames(page);
    // ...the stored state did not.
    expect(await storedState(page)).toBe(before);
    await page.fill('#palette-search', '');
    await expect.poll(() => isOpen(page, 'math')).toBe(false);
    await twoFrames(page);
    expect(await storedState(page)).toBe(before);
    await page.reload();
    await startupDone(page);
    expect(await isSubOpen(page, 'math', 'Arithmetic')).toBe(false);
  });

  test('the ui and script groups list their nodes, and source, logic, scene and output no longer do (#197)', async ({ page }) => {
    await openStudio(page);
    const label = (type: string) => NODE_CATALOG[type].label;
    await expect(page.locator('#palette .cat-ui')).toHaveCount(UI_TYPES.length);
    expect((await buttonLabels(page.locator('#palette .cat-ui'))).sort()).toEqual(UI_TYPES.map(label).sort());
    await expect(page.locator('#palette .cat-script')).toHaveCount(SCRIPT_TYPES.length);
    expect((await buttonLabels(page.locator('#palette .cat-script'))).sort()).toEqual(SCRIPT_TYPES.map(label).sort());
    expect((await buttonLabels(group(page, 'ui').locator('button'))).sort()).toEqual(UI_TYPES.map(label).sort());
    expect((await buttonLabels(group(page, 'script').locator('button'))).sort()).toEqual(SCRIPT_TYPES.map(label).sort());
    // By description (the button's title), not by label: logic keeps a Switch of its own, as ui.toggle's label.
    const moved = new Set([...UI_TYPES, ...SCRIPT_TYPES].map((type) => NODE_CATALOG[type].description));
    for (const key of ['source', 'logic', 'scene', 'output']) {
      const titles = await group(page, key).locator('button').evaluateAll((els) => els.map((el) => el.getAttribute('title') ?? ''));
      expect(titles.length, key).toBeGreaterThan(0);
      expect(titles.filter((t) => moved.has(t)), key).toEqual([]);
    }
  });

  test('the category bar has one button per group and none per subgroup (#197)', async ({ page }) => {
    await openStudio(page);
    // Control: the subgroups exist, so a bar button per subgroup would show.
    await expect(group(page, 'math').locator('details.palette-subgroup')).toHaveCount(5);
    const groups = await page.locator('#palette details.palette-group').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.group));
    const buttons = await page.locator('#palette-bar button').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.group));
    expect(buttons).toEqual(groups);
    expect(buttons).toContain('ui');
    expect(buttons).toContain('script');
    await expect(page.locator('#palette-bar [data-subgroup]')).toHaveCount(0);
    const texts = await page.locator('#palette-bar button').allTextContents();
    for (const [label] of MATH_SUBGROUPS) expect(texts).not.toContain(label);
  });
});
