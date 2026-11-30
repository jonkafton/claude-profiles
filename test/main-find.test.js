'use strict';
const { fe, loadMain, settle } = require('./helpers/main-fixture');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const WORK = { id: 'work', name: 'Work', account: 'alice@example.com', configDir: '~/.claude-work' };
const HOME = { id: 'home', name: 'Home', account: 'alice@home.example', configDir: '~/.claude-home' };

async function open(t, profiles = [WORK, HOME]) {
  const h = await loadMain(t, { profiles });
  const w = h.win();
  w.focus();
  h.menuItem('Edit', 'Find', 'Find…').click();
  await settle();
  const bar = h.findBarOf(w);
  assert.ok(bar, 'the find bar view exists');
  const search = (text, opts) => { fe.state.listeners.get('find')({ sender: bar.webContents }, text, opts); };
  const close = () => fe.state.listeners.get('find-close')({ sender: bar.webContents });
  return { h, w, bar, search, close, page: () => h.activeView(w).webContents };
}

describe('the find bar', () => {
  test('⌘F is in the Edit menu, with next and previous', async (t) => {
    const h = await loadMain(t, { profiles: [WORK] });
    assert.equal(h.menuItem('Edit', 'Find', 'Find…').accelerator, 'CmdOrCtrl+F');
    assert.equal(h.menuItem('Edit', 'Find', 'Find Next').accelerator, 'CmdOrCtrl+G');
    assert.equal(h.menuItem('Edit', 'Find', 'Find Previous').accelerator, 'CmdOrCtrl+Shift+G');
    // The stock Edit items are still there.
    for (const role of ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']) assert.ok(h.menuItem('Edit', role), role);
    assert.equal(h.findBarOf(h.win()), null, 'no bar until it is asked for');
  });

  test('opens over the top right of the page, above every view, and takes the keyboard', async (t) => {
    const { h, w, bar } = await open(t);
    assert.equal(bar.visible, true);
    assert.equal(bar.backgroundColor, '#00000000');
    assert.equal(w.contentView.children.at(-1), bar, 'the bar is the topmost view');
    const { width } = w.getContentBounds();
    assert.deepEqual(bar.bounds, { x: width - 360, y: 0, width: 360, height: 44 });
    assert.deepEqual(bar.webContents.sentOn('find-show'), [[]]);
    assert.equal(bar.webContents.focused, 1);
    // Opening a new profile view later still leaves the bar on top.
    await h.select(w, '__servers');
    assert.equal(w.contentView.children.at(-1), bar);
    // And it follows the window when resized.
    w.resize(1000, 700);
    assert.equal(bar.bounds.x, 1000 - 360);
  });

  test('searches the active page: a new text starts a session, Enter steps through it', async (t) => {
    const { search, page, bar } = await open(t);
    search('hello', { forward: true, again: false });
    search('hello', { forward: true, again: true });
    search('hello', { forward: false, again: true });
    assert.deepEqual(page().finds, [
      ['hello', { forward: true, findNext: true }],
      ['hello', { forward: true, findNext: false }],
      ['hello', { forward: false, findNext: false }],
    ]);
    // Changing the text is a new session even when asked to step.
    search('help', { forward: true, again: true });
    assert.deepEqual(page().finds.at(-1), ['help', { forward: true, findNext: true }]);
    // Match counts reach the bar.
    page().foundInPage({ activeMatchOrdinal: 2, matches: 7 });
    assert.deepEqual(bar.webContents.sentOn('find-result').at(-1), [{ activeMatchOrdinal: 2, matches: 7 }]);
    // Clearing the text clears the highlights and the count.
    search('', {});
    assert.deepEqual(page().findStops, ['clearSelection']);
    assert.deepEqual(bar.webContents.sentOn('find-result').at(-1), [{ activeMatchOrdinal: 0, matches: 0 }]);
  });

  test('a page that navigated starts a fresh session on the next step', async (t) => {
    const { search, page } = await open(t);
    search('hello', {});
    page().navigate('https://claude.ai/new');
    search('hello', { again: true });
    assert.deepEqual(page().finds.at(-1), ['hello', { forward: true, findNext: true }]);
  });

  test('⌘G and ⇧⌘G step through the current search, and open the bar when it is closed', async (t) => {
    const { h, w, search, page, close } = await open(t);
    search('hello', {});
    h.menuItem('Edit', 'Find', 'Find Next').click();
    h.menuItem('Edit', 'Find', 'Find Previous').click();
    assert.deepEqual(page().finds.slice(1), [['hello', { forward: true, findNext: false }], ['hello', { forward: false, findNext: false }]]);
    close();
    assert.equal(h.findBarOf(w).visible, false);
    h.menuItem('Edit', 'Find', 'Find Next').click();
    await settle();
    assert.equal(h.findBarOf(w).visible, true);
    // The page's session ended with the bar: the bar is told to show, and searches its text again from the top.
    assert.equal(h.findBarOf(w).webContents.sentOn('find-show').length, 2);
    assert.equal(page().finds.length, 3, 'no step is sent to a page with no session');
    search('hello', { again: true });
    assert.deepEqual(page().finds.at(-1), ['hello', { forward: true, findNext: true }]);
  });

  test('closing keeps the selection and hands focus back to the page', async (t) => {
    const { h, w, search, page, close, bar } = await open(t);
    search('hello', {});
    const before = page().focused;
    close();
    assert.equal(bar.visible, false);
    assert.deepEqual(page().findStops, ['keepSelection']);
    assert.equal(page().focused, before + 1);
    // Reopening brings the bar back without a second view.
    h.menuItem('Edit', 'Find', 'Find…').click();
    await settle();
    assert.equal(h.findBarOf(w), bar);
    assert.equal(bar.visible, true);
    assert.equal(bar.webContents.sentOn('find-show').length, 2);
  });

  test('switching profile closes the bar, and a search from the old page is ignored', async (t) => {
    const { h, w, search, page, bar } = await open(t);
    search('hello', {});
    const work = page();
    await h.select(w, 'home');
    assert.equal(bar.visible, false);
    assert.deepEqual(work.findStops, ['keepSelection']);
    // A late match count from the old page, or a message while closed, changes nothing.
    work.foundInPage({ activeMatchOrdinal: 1, matches: 1 });
    search('hello', {});
    assert.equal(bar.webContents.sentOn('find-result').length, 0);
    assert.equal(page().finds.length, 0);
  });

  test('only the window\'s own find bar may search its pages', async (t) => {
    const { h, w, page } = await open(t);
    fe.state.listeners.get('find')({ sender: h.sidebarOf(w).webContents }, 'hello', {});
    fe.state.listeners.get('find')({ sender: page() }, 'hello', {});
    fe.state.listeners.get('find')({ sender: new fe.FakeWebContents() }, 'hello', {});
    assert.equal(page().finds.length, 0);
    fe.state.listeners.get('find-close')({ sender: page() });
    assert.equal(h.findBarOf(w).visible, true);
  });

  test('each window has its own bar, and closing the window closes it', async (t) => {
    const { h, w, bar } = await open(t);
    h.menuItem('File', 'New Window').click();
    await settle();
    const w2 = h.win(1);
    w2.focus();
    h.menuItem('Edit', 'Find', 'Find…').click();
    await settle();
    const bar2 = h.findBarOf(w2);
    assert.ok(bar2 && bar2 !== bar);
    w2.close();
    assert.equal(bar2.webContents.isDestroyed(), true);
    assert.equal(bar.webContents.isDestroyed(), false);
  });
});

describe('the find bar page', () => {
  test('its preload exposes only search, close and the two listeners', () => {
    fe.reset();
    delete require.cache[require.resolve('../find-preload.js')];
    require('../find-preload.js');
    const api = fe.state.exposed.findBar;
    assert.deepEqual(Object.keys(api).sort(), ['close', 'onResult', 'onShow', 'search']);
    api.search('hello', { forward: false, again: true });
    api.search(42);
    api.close();
    assert.deepEqual(fe.state.rendererSends, [['find', 'hello', { forward: false, again: true }], ['find', '42', { forward: true, again: false }], ['find-close']]);
  });
});
