import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import {
  GROUP_COLORS,
  PLUGIN_ID,
  assignTabGroup,
  closeGroupTabs,
  closeOtherTabs,
  closeTab,
  createGroupForTab,
  emptyTabState,
  ensureTab,
  findActiveSessionId,
  groupColorHex,
  moveGroup,
  moveTab,
  moveTabToGroup,
  normalizeTabState,
  orderTabs,
  pruneTabState,
  tabTitle,
  toggleGroupCollapsed,
  togglePinTab,
  ungroup,
} from '../src/shared.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('tab state handles open, pinned tabs, colored groups, collapse, close, and prune', () => {
  let st = emptyTabState()
  st = ensureTab(st, 's1')
  st = ensureTab(st, 's2')
  st = ensureTab(st, 's3')
  assert.deepEqual(st.tabs, ['s1', 's2', 's3'])

  // Pinning s3 moves it to the left pinned section.
  st = togglePinTab(st, 's3')
  assert.deepEqual(st.pinned, ['s3'])
  assert.deepEqual(st.tabs, ['s3', 's1', 's2'])

  // Create group for s2 and move s1 into it.
  st = createGroupForTab(st, 's2', 'Work', 'blue')
  const gid = st.groups[0].id
  st = assignTabGroup(st, 's1', gid)
  assert.equal(st.tabGroup.s1, gid)
  assert.equal(st.tabGroup.s2, gid)

  // Collapsing group hides it until a tab inside is activated.
  st = toggleGroupCollapsed(st, gid)
  assert.equal(st.groups[0].collapsed, true)
  st = ensureTab(st, 's1')
  assert.equal(st.groups[0].collapsed, false)

  // Ungroup removes group metadata cleanly.
  st = ungroup(st, gid)
  assert.equal(st.groups.length, 0)
  assert.deepEqual(st.tabGroup, {})

  // Close other tabs keeps target + pinned tabs.
  assert.equal(closeOtherTabs(st, 'missing'), st)
  st = closeOtherTabs(st, 's1')
  assert.deepEqual(st.tabs, ['s3', 's1'])

  // Closing active s1 selects s3.
  const closed = closeTab(st, 's1', 's1')
  assert.deepEqual(closed.state.tabs, ['s3'])
  assert.equal(closed.nextActiveId, 's3')

  // Pruning removes archived/subagent sessions once ready.
  const list = {
    phase: 'ready',
    byId: {
      s3: { id: 's3', displayTitle: 'Pinned', retainedBy: { mainView: 1 } },
      s4: { id: 's4', displayTitle: 'Archived', archived: true },
    },
  }
  assert.equal(findActiveSessionId(list), 's3')
  assert.deepEqual(pruneTabState({ ...closed.state, tabs: ['s3', 's4'] }, list).tabs, ['s3'])
  assert.equal(tabTitle(list.byId.s3), 'Pinned')
  assert.equal(tabTitle({ id: 'abc12345', displayTitle: 'te', blank: true }), 'New chat')
  assert.equal(tabTitle({ id: 'abc12345', title: 'Custom', displayTitle: 'te', blank: true }), 'Custom')
  assert.equal(tabTitle({ id: 'abc12345', displayTitle: 'Project', blank: false }), 'Project')
})

test('moveTab and moveTabToGroup enforce reorder, pinned zone, and group invariants', () => {
  let st = emptyTabState()
  for (const id of ['s1', 's2', 's3', 's4']) st = ensureTab(st, id)

  // Normal unpinned reorder before/after and no-op cases.
  st = moveTab(st, 's1', 's3', 'after')
  assert.deepEqual(st.tabs, ['s2', 's3', 's1', 's4'])
  st = moveTab(st, 's4', 's2', 'before')
  assert.deepEqual(st.tabs, ['s4', 's2', 's3', 's1'])
  assert.equal(moveTab(st, 's4', 's4', 'before'), st)
  assert.equal(moveTab(st, 's4', 's2', 'before'), st)
  assert.equal(moveTab(st, 'missing', 's2', 'before'), st)

  // Pinned zone invariant: pinned tabs stay pinned and unpinned stay unpinned.
  st = togglePinTab(st, 's4')
  st = togglePinTab(st, 's2')
  assert.deepEqual(st.pinned, ['s4', 's2'])
  assert.deepEqual(st.tabs, ['s4', 's2', 's3', 's1'])

  // Reorder within pinned zone.
  st = moveTab(st, 's2', 's4', 'before')
  assert.deepEqual(st.pinned, ['s2', 's4'])
  assert.deepEqual(st.tabs, ['s2', 's4', 's3', 's1'])

  // Dragging pinned tab onto unpinned tab clamps to end of pinned zone.
  st = moveTab(st, 's2', 's1', 'after')
  assert.deepEqual(st.pinned, ['s4', 's2'])
  assert.deepEqual(st.tabs, ['s4', 's2', 's3', 's1'])
  // Already last pinned -> clean no-op.
  assert.equal(moveTab(st, 's2', 's1', 'after'), st)

  // Dragging unpinned tab onto pinned tab clamps to first unpinned slot.
  st = moveTab(st, 's1', 's4', 'before')
  assert.deepEqual(st.pinned, ['s4', 's2'])
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's3'])

  // Group drag: moving ungrouped tab next to grouped tab adopts its group.
  st = createGroupForTab(st, 's1', 'Work', 'blue')
  const g1 = st.groups[0].id
  st = ensureTab(st, 's5')
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's3', 's5'])

  st = moveTab(st, 's5', 's1', 'before')
  assert.equal(st.tabGroup.s5, g1)
  assert.deepEqual(st.tabs, ['s4', 's2', 's5', 's1', 's3'])

  // Reorder inside the same group keeps membership intact.
  st = moveTab(st, 's5', 's1', 'after')
  assert.equal(st.tabGroup.s5, g1)
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's5', 's3'])

  // Moving a grouped tab onto an ungrouped tab removes it from the group.
  st = moveTab(st, 's5', 's3', 'after')
  assert.equal(st.tabGroup.s5, undefined)
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's3', 's5'])
  assert.equal(st.groups.length, 1)

  // Moving the last tab of a group onto an ungrouped tab prunes the empty group.
  st = moveTab(st, 's1', 's3', 'before')
  assert.equal(st.tabGroup.s1, undefined)
  assert.equal(st.groups.length, 0)
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's3', 's5'])

  // moveTabToGroup adds unpinned tabs to target group and blocks pinned tabs.
  st = createGroupForTab(st, 's1', 'Alpha', 'green')
  const alphaId = st.groups[0].id
  st = createGroupForTab(st, 's3', 'Beta', 'orange')
  const betaId = st.groups[1].id
  assert.equal(moveTabToGroup(st, 's4', alphaId), st)

  st = moveTabToGroup(st, 's5', alphaId)
  assert.equal(st.tabGroup.s5, alphaId)
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's5', 's3'])

  // Moving only tab of Beta into Alpha prunes Beta cleanly.
  st = moveTabToGroup(st, 's3', alphaId)
  assert.equal(st.tabGroup.s3, alphaId)
  assert.equal(st.groups.length, 1)
  assert.deepEqual(st.tabs, ['s4', 's2', 's1', 's5', 's3'])
})

test('moveGroup reorders whole groups cleanly without splitting other groups or entering pinned zone', () => {
  let st = emptyTabState()
  for (const id of ['p1', 'p2', 'u1', 'g1a', 'g1b', 'u2', 'g2a', 'g2b', 'u3']) {
    st = ensureTab(st, id)
  }
  st = togglePinTab(st, 'p1')
  st = togglePinTab(st, 'p2')
  st = createGroupForTab(st, 'g1a', 'First', 'blue')
  const g1 = st.groups[0].id
  st = assignTabGroup(st, 'g1b', g1)
  st = createGroupForTab(st, 'g2a', 'Second', 'green')
  const g2 = st.groups[1].id
  st = assignTabGroup(st, 'g2b', g2)
  assert.deepEqual(st.tabs, ['p1', 'p2', 'u1', 'g1a', 'g1b', 'u2', 'g2a', 'g2b', 'u3'])
  assert.deepEqual(st.groups.map((g) => g.id), [g1, g2])

  // Move g2 from near end to start of unpinned zone (before u1).
  let next = moveGroup(st, g2, 'tab', 'u1', 'before')
  assert.deepEqual(next.tabs, ['p1', 'p2', 'g2a', 'g2b', 'u1', 'g1a', 'g1b', 'u2', 'u3'])
  assert.deepEqual(next.groups.map((g) => g.id), [g2, g1])

  // Move g1 after ungrouped tab u3.
  next = moveGroup(next, g1, 'tab', 'u3', 'after')
  assert.deepEqual(next.tabs, ['p1', 'p2', 'g2a', 'g2b', 'u1', 'u2', 'u3', 'g1a', 'g1b'])
  assert.deepEqual(next.groups.map((g) => g.id), [g2, g1])

  // Move g1 before g2 via targetKind 'group' (chip drop).
  next = moveGroup(next, g1, 'group', g2, 'before')
  assert.deepEqual(next.tabs, ['p1', 'p2', 'g1a', 'g1b', 'g2a', 'g2b', 'u1', 'u2', 'u3'])
  assert.deepEqual(next.groups.map((g) => g.id), [g1, g2])

  // Move g1 after g2 via targetKind 'group'.
  next = moveGroup(next, g1, 'group', g2, 'after')
  assert.deepEqual(next.tabs, ['p1', 'p2', 'g2a', 'g2b', 'g1a', 'g1b', 'u1', 'u2', 'u3'])
  assert.deepEqual(next.groups.map((g) => g.id), [g2, g1])

  // Dropping onto another group's first tab with 'after' snaps past the whole group (never splits).
  let splitCheck = moveGroup(st, g2, 'tab', 'g1a', 'after')
  assert.deepEqual(splitCheck.tabs, ['p1', 'p2', 'u1', 'g1a', 'g1b', 'g2a', 'g2b', 'u2', 'u3'])
  assert.deepEqual(splitCheck.groups.map((g) => g.id), [g1, g2])

  // Dropping onto another group's last tab with 'before' snaps before the whole group (never splits).
  splitCheck = moveGroup(st, g2, 'tab', 'g1b', 'before')
  assert.deepEqual(splitCheck.tabs, ['p1', 'p2', 'u1', 'g2a', 'g2b', 'g1a', 'g1b', 'u2', 'u3'])
  assert.deepEqual(splitCheck.groups.map((g) => g.id), [g2, g1])

  // Dropping onto a pinned tab clamps right after the pinned zone.
  const clamped = moveGroup(st, g2, 'tab', 'p1', 'before')
  assert.deepEqual(clamped.tabs, ['p1', 'p2', 'g2a', 'g2b', 'u1', 'g1a', 'g1b', 'u2', 'u3'])
  assert.deepEqual(clamped.groups.map((g) => g.id), [g2, g1])
  // Already right after pinned zone -> clean no-op.
  assert.equal(moveGroup(clamped, g2, 'tab', 'p2', 'after'), clamped)

  // Clean no-op cases: same group, tab inside same group, unchanged slot, missing/invalid inputs.
  assert.equal(moveGroup(st, g1, 'group', g1, 'before'), st)
  assert.equal(moveGroup(st, g1, 'tab', 'g1b', 'after'), st)
  assert.equal(moveGroup(st, g1, 'tab', 'u1', 'after'), st)
  assert.equal(moveGroup(st, g1, 'tab', 'u2', 'before'), st)
  assert.equal(moveGroup(st, 'missing', 'tab', 'u1', 'before'), st)
  assert.equal(moveGroup(st, g1, 'group', 'missing', 'before'), st)
  assert.equal(moveGroup(st, g1, 'tab', 'missing', 'before'), st)
  assert.equal(moveGroup(st, g1, 'invalid', 'u1', 'before'), st)
})

test('GROUP_COLORS, empty group names, and closeGroupTabs match Chrome semantics', () => {
  assert.deepEqual(
    GROUP_COLORS.map((c) => [c.id, c.hex]),
    [
      ['grey', '#5f6368'],
      ['blue', '#1a73e8'],
      ['red', '#d93025'],
      ['yellow', '#f9ab00'],
      ['green', '#188038'],
      ['pink', '#d01884'],
      ['purple', '#9334e6'],
      ['cyan', '#007b83'],
      ['orange', '#fa7b17'],
    ],
  )
  assert.equal(groupColorHex('pink'), '#d01884')
  assert.equal(groupColorHex('unknown'), '#5f6368')

  // Empty and whitespace names stay '' (no 'Group' fallback); non-empty trims and slices to 24.
  let st = emptyTabState()
  for (const id of ['s1', 's2', 's3', 's4']) st = ensureTab(st, id)
  st = createGroupForTab(st, 's2')
  assert.equal(st.groups[0].name, '')
  assert.equal(st.groups[0].color, 'grey')

  const g1 = st.groups[0].id
  st = assignTabGroup(st, 's3', g1)
  assert.deepEqual(st.tabs, ['s1', 's2', 's3', 's4'])

  const normalized = normalizeTabState({
    tabs: ['s1', 's2'],
    pinned: [],
    groups: [
      { id: 'ga', name: '   ', color: 'cyan', collapsed: false },
      { id: 'gb', name: '  abcdefghijklmnopqrstuvwxyz0123  ', color: 'legacy-bad', collapsed: true },
    ],
    tabGroup: { s1: 'ga', s2: 'gb' },
  })
  assert.equal(normalized.groups[0].name, '')
  assert.equal(normalized.groups[0].color, 'cyan')
  assert.equal(normalized.groups[1].name, 'abcdefghijklmnopqrstuvwx')
  assert.equal(normalized.groups[1].color, 'grey')

  // closeGroupTabs selects right neighbor when active tab was in the group.
  const res1 = closeGroupTabs(st, g1, 's3')
  assert.deepEqual(res1.state.tabs, ['s1', 's4'])
  assert.equal(res1.state.groups.length, 0)
  assert.deepEqual(res1.state.tabGroup, {})
  assert.equal(res1.nextActiveId, 's4')

  // Active tab outside group keeps nextActiveId null.
  const res2 = closeGroupTabs(st, g1, 's4')
  assert.deepEqual(res2.state.tabs, ['s1', 's4'])
  assert.equal(res2.nextActiveId, null)

  // Group at end selects left neighbor (pinned tab).
  let stEnd = emptyTabState()
  for (const id of ['p1', 'a', 'b']) stEnd = ensureTab(stEnd, id)
  stEnd = togglePinTab(stEnd, 'p1')
  stEnd = createGroupForTab(stEnd, 'a', 'End', 'purple')
  const gEnd = stEnd.groups[0].id
  stEnd = assignTabGroup(stEnd, 'b', gEnd)
  const resEnd = closeGroupTabs(stEnd, gEnd, 'b')
  assert.deepEqual(resEnd.state.tabs, ['p1'])
  assert.equal(resEnd.nextActiveId, 'p1')

  // Never empties tabs if all tabs belong to the group.
  let stAll = emptyTabState()
  stAll = ensureTab(stAll, 'only1')
  stAll = ensureTab(stAll, 'only2')
  stAll = createGroupForTab(stAll, 'only1', '', 'red')
  const gAll = stAll.groups[0].id
  stAll = assignTabGroup(stAll, 'only2', gAll)
  const resAll = closeGroupTabs(stAll, gAll, 'only1')
  assert.equal(resAll.state, stAll)
  assert.equal(resAll.nextActiveId, null)

  // Missing group is a clean no-op.
  const resMissing = closeGroupTabs(st, 'nope', 's1')
  assert.equal(resMissing.state, st)
  assert.equal(resMissing.nextActiveId, null)
})

test('ensureTab expandGroup flag and position-preserving orderTabs work cleanly', () => {
  let st = emptyTabState()
  for (const id of ['p1', 'u1', 'g1a', 'u2', 'g2a', 'u3', 'g1b']) st = ensureTab(st, id)
  st = togglePinTab(st, 'p1')
  st = createGroupForTab(st, 'g1a', 'First', 'blue')
  const g1 = st.groups[0].id
  st = createGroupForTab(st, 'g2a', 'Second', 'green')
  const g2 = st.groups[1].id

  // Grouping tabs keeps ungrouped tabs before/between/after groups in place.
  assert.deepEqual(st.tabs, ['p1', 'u1', 'g1a', 'u2', 'g2a', 'u3', 'g1b'])

  // Non-contiguous members in orderTabs anchor at the group's first tab in regular.
  const ordered = orderTabs({
    ...st,
    tabGroup: { ...st.tabGroup, g1b: g1 },
  })
  assert.deepEqual(ordered.tabs, ['p1', 'u1', 'g1a', 'g1b', 'u2', 'g2a', 'u3'])

  // Assigning an earlier ungrouped tab into a later group keeps the group anchored.
  const assigned = assignTabGroup(ordered, 'u1', g2)
  assert.deepEqual(assigned.tabs, ['p1', 'g1a', 'g1b', 'u2', 'g2a', 'u1', 'u3'])

  // Dragging ungrouped tab before a group preserves relative group positions.
  const moved = moveTab(ordered, 'u3', 'u1', 'before')
  assert.deepEqual(moved.tabs, ['p1', 'u3', 'u1', 'g1a', 'g1b', 'u2', 'g2a'])

  // ensureTab(..., expandGroup = false) leaves collapsed group collapsed; true expands it.
  let collapsed = toggleGroupCollapsed(ordered, g1)
  assert.equal(collapsed.groups.find((g) => g.id === g1).collapsed, true)
  assert.equal(ensureTab(collapsed, 'g1a', 24, false), collapsed)
  assert.equal(ensureTab(collapsed, 'g1a', 24, false).groups.find((g) => g.id === g1).collapsed, true)

  const expanded = ensureTab(collapsed, 'g1a', 24, true)
  assert.equal(expanded.groups.find((g) => g.id === g1).collapsed, false)

  // ensureTab maxTabs eviction cleans up tabGroup and prunes empty groups.
  let capped = emptyTabState()
  capped = ensureTab(capped, 'p1')
  capped = ensureTab(capped, 'g1')
  capped = ensureTab(capped, 'g2')
  capped = togglePinTab(capped, 'p1')
  capped = createGroupForTab(capped, 'g1', 'Solo', 'red')
  capped = createGroupForTab(capped, 'g2', 'Keep', 'blue')
  const keepGid = capped.groups[1].id
  capped = ensureTab(capped, 's4', 3)
  assert.deepEqual(capped.tabs, ['p1', 'g2', 's4'])
  assert.deepEqual(capped.tabGroup, { g2: keepGid })
  assert.deepEqual(capped.groups.map((g) => g.id), [keepGid])
})

test('built client bundle loads in DSH __ModuleLoader__ and registers overlay slot', () => {
  const code = readFileSync(resolve(root, 'lib/client.js'), 'utf8')
  let loaded = null
  vm.runInNewContext(code, { window: { __ModuleLoader__: { load(e) { loaded = e } } } })
  assert.equal(loaded.id, PLUGIN_ID)

  const slots = []
  const mockReact = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useCallback: (fn) => fn,
    useRef: (init) => ({ current: init }),
  }
  const req = (id) => {
    if (id === 'react') return mockReact
    if (id === 'react-dom') return { createPortal: (node) => node }
    return { Menu: () => null }
  }
  const mod = loaded.factory(req)

  mod.apply({
    effect: (fn) => fn(),
    inject(_deps, fn) {
      fn({
        effect: (ef) => ef(),
        slots: { inject: (_n, cb) => cb(), register: (meta, comp) => { slots.push({ meta, comp }); return () => {} } },
        get: () => null,
      })
    },
  }, {}, req)

  assert.deepEqual(slots.map((s) => s.meta.name).sort(), ['shell.overlay'])
  assert.equal(code.includes('window.prompt'), false)
})

test('all source and built files are strict 7-bit ASCII', () => {
  for (const rel of [
    'package.json', 'cordis.patch.yml', 'README.md', 'locale/en.json', 'meta/detail.md',
    'scripts/build.mjs', 'src/shared.js', 'src/index.js', 'src/client.js',
    'lib/index.js', 'lib/client.js', 'test/tabs.test.mjs',
  ]) {
    const text = readFileSync(resolve(root, rel), 'utf8')
    for (let i = 0; i < text.length; i += 1) {
      assert.ok(text.charCodeAt(i) <= 0x7f, `Non-ASCII byte in ${rel} at offset ${i}`)
    }
  }
})
