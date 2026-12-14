// Shared by the two first-use walks. Follow the browser's tab order. Never focus,
// scroll or expand the requested control from page JavaScript.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { redactString } from '../packages/24pa/scripts/secrets/redact.mjs';

// Normalize only the random selectors in the keyboard trace. Keep the event
// names and the separate plan/run identifiers available for cross-checks.
export function reportJson(report, clean) {
  const json = JSON.stringify(report, (_key, value) => {
    if (typeof value !== 'string') return value;
    const normalized = value.replace(/^(task-(?:plan|run|pause|resume|stop(?:-confirm)?))-(?:plan-)?[0-9a-f-]{36}$/i,'$1');
    return clean(normalized);
  }, 2);
  // A value alone lacks the surrounding credential field name.
  return redactString(json);
}

export async function buildIdentity() {
  const files = ['client.js', 'cordis.patch.yml', ...(await readdir('packages/24pa/lib', { recursive: true }))
    .filter(file => file.endsWith('.js')).sort().map(file => 'lib/' + file)];
  const hash = createHash('sha256');
  for (const file of files) hash.update(file + '\0').update(await readFile('packages/24pa/' + file)).update('\0');
  return { head: process.env.PA24_UI_HEAD || null, buildSha256: hash.digest('hex') };
}

export const byId = id => 'document.querySelector(' + JSON.stringify('[data-testid="' + id + '"]') + ')';
const keys = { Tab:9, Enter:13, Escape:27, Space:32, Backspace:8, PageDown:34, ArrowUp:38 };
export function firstUseBrowser(ui, report) {
  const { send, evaluate, waitFor, sleep, shot, viewport } = ui;
  report.keyboard ??= [];
  report.visualFailures ??= [];
  const press = async (code, shift = false) => {
    const text = code === 'Enter' ? '\r' : code === 'Space' ? ' ' : '';
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', {
      type, key: code === 'Space' ? ' ' : code, code, windowsVirtualKeyCode: keys[code],
      modifiers: shift ? 8 : 0, ...(text && type === 'keyDown' ? { text } : {}),
    });
  };
  const visible = id => '!!' + byId(id) + '?.getClientRects().length';
  const wait = id => waitFor(visible(id), id, 12000);
  const reach = async (id, node = byId(id)) => {
    await waitFor(node + '?.getClientRects().length && !' + node + '.disabled', id, 12000);
    const order = [];
    for (let i = 0; i < 120; i++) {
      const active = await evaluate(`(() => {
        const el = document.activeElement, target = ${node};
        if (!target?.getClientRects().length || target.disabled) return null;
        return { hit: el === target, id: el.dataset.testid || el.id || el.tagName,
          before: !!(el.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING) };
      })()`);
      if (!active) {
        await waitFor(node + '?.getClientRects().length && !' + node + '.disabled', id, 12000);
        continue;
      }
      order.push(active.id);
      if (active.hit) {
        // A control can briefly disable during a refresh. Waiting emits no Tab.
        report.keyboard.push({ id, tabs: order.length - 1, order });
        return;
      }
      await press('Tab', active.before);
    }
    throw new Error('Tab did not reach ' + id + ' via ' + order.slice(-10).join(', '));
  };
  const activate = async (id, node) => {
    await reach(id, node);
    await press('Enter');
  };
  const typeText = async (id, text) => {
    await reach(id);
    await send('Input.dispatchKeyEvent', { type:'rawKeyDown', key:'a', code:'KeyA', commands:['selectAll'] });
    await send('Input.dispatchKeyEvent', { type:'keyUp', key:'a', code:'KeyA' });
    if (text) await send('Input.insertText', { text });
    else await press('Backspace');
    assert.equal(await evaluate(byId(id) + '.value'), text, 'editable field ' + id);
  };
  const choose = async (id, value) => {
    const node = byId(id);
    await waitFor(`Array.from(${node}?.options ?? []).some(o => o.value === ${JSON.stringify(value)} && !o.disabled)`, 'option for ' + id);
    await reach(id);
    // Headless Chrome on macOS does not render native option popups.
    // Use native type-ahead rather than changing a value from the page.
    const label = await evaluate(`[...${node}.options].find(o => o.value === ${JSON.stringify(value)}).text.trim()`);
    for (const key of label) {
      if (await evaluate(node + '.value') === value) break;
      assert.ok(await evaluate('document.activeElement === ' + node), 'select focus ' + id);
      await send('Input.dispatchKeyEvent', { type:'keyDown',key,text:key });
      await send('Input.dispatchKeyEvent', { type:'keyUp',key });
    }
    await waitFor(node + '.value === ' + JSON.stringify(value), 'select ' + id, 3000);
  };
  const matrix = async (step, lang, required = []) => {
    for (const [w,h] of [[1280,800],[1440,900],[1920,1080]]) for (const theme of ['light','dark']) {
      await viewport(w,h,theme);
      await send('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' },
      ] });
      await sleep(200);
      const key = [step, lang, w, theme].join('-');
      const view = await evaluate(`(() => {
        const panel = document.querySelector('.pa24'), content = document.querySelector('#pa24-content');
        const rect = panel.getBoundingClientRect();
        const targets = ${JSON.stringify(required)}.map(id => {
          const el = document.querySelector('[data-testid="' + id + '"]');
          if (!el) return { id, missing: true };
          const { x,y,width,height,right,bottom } = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          const hit = (a,b) => el.contains(document.elementFromPoint(a,b));
          return { id, x,y,width,height, color: style.backgroundColor, font: style.fontSize,
            visible: width > 0 && height > 0 && x >= rect.left - 1 && y >= Math.max(rect.top, 0) - 1 &&
              right <= Math.min(rect.right, innerWidth) + 1 && bottom <= Math.min(rect.bottom, innerHeight) + 1 &&
              hit(x + width/2, y + 3) && hit(x + width/2,bottom - 3) };
        });
        return { targets, left: rect.x, scroll: [panel.scrollTop, content.scrollTop],
          overflow: Math.max(document.documentElement.scrollWidth - innerWidth, panel.scrollWidth - panel.clientWidth,
            content.scrollWidth - content.clientWidth), svg: panel.querySelectorAll('svg').length,
          background: getComputedStyle(panel).backgroundColor, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches };
      })()`);
      report.screens.push({ key, ...view });
      await shot(key);
      assert.ok(view.reduced && view.overflow <= 1 && view.svg > 0, key + ' ' + JSON.stringify(view));
      if (['install','create','desk'].includes(step)) assert.deepEqual(view.scroll,[0,0],key);
      for (const target of view.targets) {
        if (!target.visible) report.visualFailures.push({ key, target });
        if (['install-open','quick-create','desktop-send'].includes(target.id)) {
          assert.equal(target.color, theme === 'dark' ? 'rgb(118, 216, 179)' : 'rgb(18, 109, 89)', key);
        }
      }
    }
    await viewport(1440,900,'light');
  };
  return { press, visible, wait, reach, activate, typeText, choose, matrix };
}
