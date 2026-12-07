window.__ModuleLoader__.load({ id: "dsh-tabs", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
const PLUGIN_ID = 'dsh-tabs'
const STORAGE_KEY = 'dsh-tabs:state:v2'

const GROUP_COLORS = Object.freeze([
  { id: 'grey', hex: '#5f6368', label: 'Grey' },
  { id: 'blue', hex: '#1a73e8', label: 'Blue' },
  { id: 'red', hex: '#d93025', label: 'Red' },
  { id: 'yellow', hex: '#f9ab00', label: 'Yellow' },
  { id: 'green', hex: '#188038', label: 'Green' },
  { id: 'pink', hex: '#d01884', label: 'Pink' },
  { id: 'purple', hex: '#9334e6', label: 'Purple' },
  { id: 'cyan', hex: '#007b83', label: 'Cyan' },
  { id: 'orange', hex: '#fa7b17', label: 'Orange' },
])

function emptyTabState() {
  return { tabs: [], pinned: [], groups: [], tabGroup: {} }
}

function normalizeTabState(raw) {
  if (!raw || typeof raw !== 'object') return emptyTabState()
  const tabs = Array.isArray(raw.tabs)
    ? [...new Set(raw.tabs.filter((id) => typeof id === 'string' && id))]
    : []
  const tabSet = new Set(tabs)
  const pinned = Array.isArray(raw.pinned)
    ? [...new Set(raw.pinned.filter((id) => typeof id === 'string' && tabSet.has(id)))]
    : []
  const colorIds = new Set(GROUP_COLORS.map((c) => c.id))
  const groups = Array.isArray(raw.groups)
    ? raw.groups
      .filter((g) => g && typeof g.id === 'string' && g.id)
      .map((g) => ({
        id: g.id,
        name: typeof g.name === 'string' ? g.name.trim().slice(0, 24) : '',
        color: colorIds.has(g.color) ? g.color : GROUP_COLORS[0].id,
        collapsed: Boolean(g.collapsed),
      }))
    : []
  const groupIds = new Set(groups.map((g) => g.id))
  const pinnedSet = new Set(pinned)
  const tabGroup = {}
  if (raw.tabGroup && typeof raw.tabGroup === 'object') {
    for (const [sid, gid] of Object.entries(raw.tabGroup)) {
      if (tabSet.has(sid) && !pinnedSet.has(sid) && groupIds.has(gid)) {
        tabGroup[sid] = gid
      }
    }
  }
  return orderTabs({ tabs, pinned, groups, tabGroup })
}

function orderTabs(state) {
  const pinnedSet = new Set(state.pinned)
  const pinnedTabs = state.tabs.filter((id) => pinnedSet.has(id))
  const regular = state.tabs.filter((id) => !pinnedSet.has(id))
  // Keep each group's tabs contiguous, anchored at its first tab's position in regular.
  const membersByGroup = new Map()
  for (const id of regular) {
    const gid = state.tabGroup[id]
    if (!gid) continue
    let list = membersByGroup.get(gid)
    if (!list) {
      list = []
      membersByGroup.set(gid, list)
    }
    list.push(id)
  }
  const ordered = []
  const emittedGroups = new Set()
  for (const id of regular) {
    const gid = state.tabGroup[id]
    if (!gid) {
      ordered.push(id)
    } else if (!emittedGroups.has(gid)) {
      emittedGroups.add(gid)
      ordered.push(...membersByGroup.get(gid))
    }
  }
  return { ...state, tabs: [...pinnedTabs, ...ordered] }
}

function findActiveSessionId(listState) {
  const byId = listState?.byId
  if (!byId || typeof byId !== 'object') return null
  for (const item of Object.values(byId)) {
    if (item && (item.retainedBy?.mainView || 0) > 0) return item.id
  }
  return null
}

function isTabbableSession(summary) {
  if (!summary || typeof summary.id !== 'string' || !summary.id) return false
  return !(summary.origin === 'subagent' || summary.subagent)
}

function ensureTab(state, sessionId, maxTabs = 24, expandGroup = true) {
  if (typeof sessionId !== 'string' || !sessionId) return state
  if (state.tabs.includes(sessionId)) {
    if (!expandGroup) return state
    // Expand collapsed group automatically if user activates a tab inside it.
    const gid = state.tabGroup[sessionId]
    if (!gid) return state
    const grp = state.groups.find((g) => g.id === gid)
    if (!grp || !grp.collapsed) return state
    return {
      ...state,
      groups: state.groups.map((g) => (g.id === gid ? { ...g, collapsed: false } : g)),
    }
  }
  const tabs = [...state.tabs, sessionId]
  let tabGroup = state.tabGroup
  let groups = state.groups
  if (tabs.length > maxTabs) {
    const pinnedSet = new Set(state.pinned)
    const dropIdx = tabs.findIndex((id) => !pinnedSet.has(id) && id !== sessionId)
    if (dropIdx !== -1) {
      const [droppedId] = tabs.splice(dropIdx, 1)
      if (tabGroup[droppedId]) {
        tabGroup = { ...tabGroup }
        delete tabGroup[droppedId]
        const used = new Set(Object.values(tabGroup))
        groups = groups.filter((g) => used.has(g.id))
      }
    }
  }
  return orderTabs({ ...state, tabs, groups, tabGroup })
}

function closeTab(state, targetId, activeId) {
  const idx = state.tabs.indexOf(targetId)
  if (idx === -1) return { state, nextActiveId: null }
  const tabs = state.tabs.filter((id) => id !== targetId)
  const pinned = state.pinned.filter((id) => id !== targetId)
  const tabGroup = { ...state.tabGroup }
  delete tabGroup[targetId]
  const usedGroups = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => usedGroups.has(g.id))
  const nextActiveId = targetId === activeId ? (tabs[idx] || tabs[idx - 1] || null) : null
  return { state: orderTabs({ tabs, pinned, groups, tabGroup }), nextActiveId }
}

function closeOtherTabs(state, keepId) {
  if (!state.tabs.includes(keepId)) return state
  const keepSet = new Set([keepId, ...state.pinned])
  const tabs = state.tabs.filter((id) => keepSet.has(id))
  const tabGroup = {}
  for (const [sid, gid] of Object.entries(state.tabGroup)) {
    if (keepSet.has(sid)) tabGroup[sid] = gid
  }
  const used = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => used.has(g.id))
  return orderTabs({ tabs, pinned: state.pinned.filter((id) => tabs.includes(id)), groups, tabGroup })
}

function togglePinTab(state, targetId) {
  if (!state.tabs.includes(targetId)) return state
  const isPinned = state.pinned.includes(targetId)
  const pinned = isPinned
    ? state.pinned.filter((id) => id !== targetId)
    : [...state.pinned, targetId]
  const tabGroup = { ...state.tabGroup }
  if (!isPinned) delete tabGroup[targetId]
  const used = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => used.has(g.id))
  return orderTabs({ ...state, pinned, groups, tabGroup })
}

function assignTabGroup(state, targetId, groupId) {
  if (!state.tabs.includes(targetId)) return state
  const pinned = state.pinned.filter((id) => id !== targetId)
  const tabGroup = { ...state.tabGroup }
  let tabs = state.tabs
  if (!groupId) {
    delete tabGroup[targetId]
  } else {
    const hasExisting = state.tabs.some((id) => id !== targetId && state.tabGroup[id] === groupId)
    if (hasExisting && state.tabGroup[targetId] !== groupId) {
      // Append to end so orderTabs places the tab at the existing group's tail without shifting the group.
      tabs = [...state.tabs.filter((id) => id !== targetId), targetId]
    }
    tabGroup[targetId] = groupId
  }
  const used = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => used.has(g.id) || g.id === groupId)
  return orderTabs({ ...state, tabs, pinned, groups, tabGroup })
}

function createGroupForTab(state, targetId, name = '', color) {
  if (!state.tabs.includes(targetId)) return state
  const idx = state.groups.length
  const pickedColor = (color && GROUP_COLORS.some((c) => c.id === color))
    ? color
    : GROUP_COLORS[idx % GROUP_COLORS.length].id
  const id = `g-${Date.now().toString(36)}-${idx}`
  const group = {
    id,
    name: typeof name === 'string' ? name.trim().slice(0, 24) : '',
    color: pickedColor,
    collapsed: false,
  }
  return assignTabGroup({ ...state, groups: [...state.groups, group] }, targetId, id)
}

function toggleGroupCollapsed(state, groupId) {
  return {
    ...state,
    groups: state.groups.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g)),
  }
}

function updateGroup(state, groupId, patch) {
  return {
    ...state,
    groups: state.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
  }
}

function ungroup(state, groupId) {
  const tabGroup = {}
  for (const [sid, gid] of Object.entries(state.tabGroup)) {
    if (gid !== groupId) tabGroup[sid] = gid
  }
  const groups = state.groups.filter((g) => g.id !== groupId)
  return orderTabs({ ...state, groups, tabGroup })
}

function closeGroupTabs(state, groupId, activeId) {
  if (!groupId || !state.groups.some((g) => g.id === groupId)) {
    return { state, nextActiveId: null }
  }
  const inGroup = new Set(state.tabs.filter((id) => state.tabGroup[id] === groupId))
  if (inGroup.size === 0) return { state, nextActiveId: null }
  const tabs = state.tabs.filter((id) => !inGroup.has(id))
  if (tabs.length === 0) return { state, nextActiveId: null }
  const firstIdx = state.tabs.findIndex((id) => inGroup.has(id))
  const pinned = state.pinned.filter((id) => !inGroup.has(id))
  const tabGroup = {}
  for (const [sid, gid] of Object.entries(state.tabGroup)) {
    if (!inGroup.has(sid) && gid !== groupId) tabGroup[sid] = gid
  }
  const used = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => g.id !== groupId && used.has(g.id))
  const nextState = orderTabs({ tabs, pinned, groups, tabGroup })
  const nextActiveId = inGroup.has(activeId)
    ? (nextState.tabs[firstIdx] || nextState.tabs[firstIdx - 1] || nextState.tabs[0] || null)
    : null
  return { state: nextState, nextActiveId }
}

function moveTab(state, sourceId, targetId, position = 'before') {
  if (!sourceId || !targetId || sourceId === targetId) return state
  if (!state.tabs.includes(sourceId) || !state.tabs.includes(targetId)) return state

  const pos = position === 'after' ? 'after' : 'before'
  const pinnedSet = new Set(state.pinned)
  const srcPinned = pinnedSet.has(sourceId)
  const tgtPinned = pinnedSet.has(targetId)

  const without = state.tabs.filter((id) => id !== sourceId)
  const pinnedCount = without.filter((id) => pinnedSet.has(id)).length
  const tabGroup = { ...state.tabGroup }
  let insertIdx

  if (srcPinned && !tgtPinned) {
    // Keep pinned tabs inside the pinned zone.
    insertIdx = pinnedCount
  } else if (!srcPinned && tgtPinned) {
    // Clamp unpinned tabs to the start of the unpinned zone.
    insertIdx = pinnedCount
  } else {
    const tgtIdx = without.indexOf(targetId)
    insertIdx = pos === 'after' ? tgtIdx + 1 : tgtIdx
    if (!srcPinned) {
      // Adopt target's group (or ungroup) so groups remain contiguous.
      const tgtGroup = state.tabGroup[targetId]
      if (tgtGroup) tabGroup[sourceId] = tgtGroup
      else delete tabGroup[sourceId]
    }
  }

  without.splice(insertIdx, 0, sourceId)
  const used = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => used.has(g.id))
  const pinned = without.filter((id) => pinnedSet.has(id))
  const next = orderTabs({ ...state, tabs: without, pinned, groups, tabGroup })

  const sameTabs = next.tabs.length === state.tabs.length && next.tabs.every((id, i) => id === state.tabs[i])
  const sameGroup = next.tabGroup[sourceId] === state.tabGroup[sourceId]
  if (sameTabs && sameGroup && next.groups.length === state.groups.length) return state
  return next
}

function moveTabToGroup(state, sourceId, groupId) {
  if (!sourceId || !state.tabs.includes(sourceId)) return state
  if (state.pinned.includes(sourceId)) return state
  const targetGid = groupId || null
  if (targetGid && !state.groups.some((g) => g.id === targetGid)) return state
  if ((state.tabGroup[sourceId] || null) === targetGid) return state
  if (targetGid) return assignTabGroup(state, sourceId, targetGid)
  const tabs = [...state.tabs.filter((id) => id !== sourceId), sourceId]
  return assignTabGroup({ ...state, tabs }, sourceId, null)
}

function moveGroup(state, groupId, targetKind, targetId, position = 'before') {
  if (!groupId || !targetId) return state
  if (targetKind !== 'tab' && targetKind !== 'group') return state
  if (!state.groups.some((g) => g.id === groupId)) return state

  const moving = []
  const rest = []
  for (const id of state.tabs) {
    if (state.tabGroup[id] === groupId) moving.push(id)
    else rest.push(id)
  }
  if (moving.length === 0) return state

  const pos = position === 'after' ? 'after' : 'before'
  const findGroupBounds = (gid) => {
    let first = -1
    let last = -1
    for (let i = 0; i < rest.length; i += 1) {
      if (state.tabGroup[rest[i]] === gid) {
        if (first === -1) first = i
        last = i
      }
    }
    return { first, last }
  }

  let insertIdx
  if (targetKind === 'group') {
    if (targetId === groupId) return state
    const { first, last } = findGroupBounds(targetId)
    if (first === -1) return state
    insertIdx = pos === 'after' ? last + 1 : first
  } else {
    if (state.tabGroup[targetId] === groupId) return state
    const tgtIdx = rest.indexOf(targetId)
    if (tgtIdx === -1) return state
    const pinnedSet = new Set(state.pinned)
    if (pinnedSet.has(targetId)) {
      // Groups stay in the unpinned zone, right after pinned tabs.
      insertIdx = rest.filter((id) => pinnedSet.has(id)).length
    } else {
      const otherGid = state.tabGroup[targetId]
      if (otherGid) {
        // Snap around the target group so dragging never splits another group.
        const { first, last } = findGroupBounds(otherGid)
        insertIdx = pos === 'after' ? last + 1 : first
      } else {
        insertIdx = pos === 'after' ? tgtIdx + 1 : tgtIdx
      }
    }
  }

  rest.splice(insertIdx, 0, ...moving)
  const ordered = orderTabs({ ...state, tabs: rest })
  const sameTabs = ordered.tabs.length === state.tabs.length
    && ordered.tabs.every((id, i) => id === state.tabs[i])
  if (sameTabs) return state

  const groupById = new Map(state.groups.map((g) => [g.id, g]))
  const groups = []
  const seen = new Set()
  for (const id of ordered.tabs) {
    const gid = ordered.tabGroup[id]
    if (gid && !seen.has(gid) && groupById.has(gid)) {
      seen.add(gid)
      groups.push(groupById.get(gid))
    }
  }
  for (const g of state.groups) {
    if (!seen.has(g.id)) groups.push(g)
  }
  return { ...ordered, groups }
}

function pruneTabState(state, listState) {
  if (!listState || listState.phase !== 'ready' || !listState.byId) return state
  const byId = listState.byId
  const alive = state.tabs.filter((id) => {
    const s = byId[id]
    return Boolean(s && !s.archived && isTabbableSession(s))
  })
  if (alive.length === state.tabs.length) return state
  const aliveSet = new Set(alive)
  const pinned = state.pinned.filter((id) => aliveSet.has(id))
  const tabGroup = {}
  for (const [sid, gid] of Object.entries(state.tabGroup)) {
    if (aliveSet.has(sid)) tabGroup[sid] = gid
  }
  const used = new Set(Object.values(tabGroup))
  const groups = state.groups.filter((g) => used.has(g.id))
  return orderTabs({ tabs: alive, pinned, groups, tabGroup })
}

function groupColorHex(colorId) {
  return (GROUP_COLORS.find((c) => c.id === colorId) || GROUP_COLORS[0]).hex
}

function tabTitle(summary) {
  if (!summary) return 'New chat'
  const title = typeof summary.title === 'string' ? summary.title.trim() : ''
  if (title) return title
  if (summary.blank) return 'New chat'
  const raw = typeof summary.displayTitle === 'string' ? summary.displayTitle.trim() : ''
  if (raw) return raw
  return typeof summary.id === 'string' && summary.id ? summary.id.slice(0, 8) : 'New chat'
}

const name = PLUGIN_ID

const STYLE_ID = 'dsh-tabs-ui-style'
const HOST_ATTR = 'data-dsh-tabs-host'

// Curved browser-style tab strip on a recessed rail with concave active-tab ears.
const UI_CSS = `
:has(> [${HOST_ATTR}="1"]) { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
[${HOST_ATTR}="1"] { --dsh-tab-border: var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.1)); --dsh-tab-rail: color-mix(in srgb, var(--dsw-alias-bg-base) 45%, #000); flex: none; z-index: 2; min-width: 0; width: 100%; background: var(--dsh-tab-rail); box-shadow: inset 0 -1px 0 var(--dsh-tab-border); }
@media (prefers-color-scheme: light) { :root:not([data-theme="dark"]):not(.dark) [${HOST_ATTR}="1"] { --dsh-tab-rail: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, #000); } }
[data-theme="light"] [${HOST_ATTR}="1"], .light [${HOST_ATTR}="1"] { --dsh-tab-rail: color-mix(in srgb, var(--dsw-alias-bg-base) 92%, #000); }
[${HOST_ATTR}="1"] ~ [data-slot="root"] > * { flex: 1 1 0%; min-height: 0; height: auto; }
.dsh-tabs-bar { display: flex; align-items: flex-end; gap: 4px; height: 36px; padding: 0 12px 0 6px; box-sizing: border-box; user-select: none; min-width: 0; }
.dsh-tabs-strip { display: flex; align-items: flex-end; gap: 4px; flex: 0 1 auto; min-width: 0; height: 36px; padding: 0 16px; overflow-x: auto; overflow-y: hidden; scroll-behavior: smooth; scrollbar-width: none; }
.dsh-tabs-strip::-webkit-scrollbar { display: none; }
.dsh-tab { position: relative; display: flex; flex: 0 1 180px; width: 180px; min-width: 96px; max-width: 192px; align-items: center; gap: 6px; height: 28px; margin-bottom: 4px; padding: 0 13px; border: none; border-radius: 11px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1; white-space: nowrap; cursor: pointer; box-sizing: border-box; }
.dsh-tab.has-close { padding-right: 30px; }
.dsh-tab.is-pinned { flex: 0 0 40px; width: 40px; min-width: 40px; max-width: 40px; justify-content: center; padding: 0; }
.dsh-tab + .dsh-tab::after { content: ""; position: absolute; left: -2.5px; top: 50%; transform: translateY(-50%); width: 1px; height: 14px; background: var(--dsh-tab-border); pointer-events: none; transition: opacity 0.14s ease; }
.dsh-tab.is-active + .dsh-tab::after, .dsh-tab:hover + .dsh-tab::after, .dsh-tab.is-active::after, .dsh-tab:hover::after { opacity: 0; }
@media (hover: hover) { .dsh-tab:not(.is-active) { transition: background 0.12s ease, color 0.12s ease; } .dsh-tab:not(.is-active):hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08)); color: var(--dsw-alias-label-primary); } }
.dsh-tab.is-active { z-index: 2; height: 32px; margin-bottom: 0; padding: 0 12px 5px; border: 1px solid var(--dsh-tab-border); border-bottom: none; border-radius: 15px 15px 0 0; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-weight: 500; }
.dsh-tab.is-pinned.is-active { padding: 0 0 5px; }
.dsh-tab.is-active.has-close { padding-right: 29px; }
.dsh-tab.is-dragging { opacity: 0.45; }
.dsh-tabs-strip .dsh-tab.is-drop-before::after, .dsh-tabs-strip .dsh-tab.is-drop-after::after { content: ""; position: absolute; top: 5px; bottom: 5px; width: 2px; height: auto; transform: none; border-radius: 2px; background: var(--dsw-alias-state-business-primary, #4d88ff); opacity: 1; pointer-events: none; z-index: 4; }
.dsh-tabs-strip .dsh-tab.is-drop-before::after { left: -3px; right: auto; }
.dsh-tabs-strip .dsh-tab.is-drop-after::after { right: -3px; left: auto; }
.dsh-tab-ear { position: absolute; bottom: -1px; z-index: 1; display: block; width: 17px; height: 16px; pointer-events: none; overflow: visible; }
.dsh-tab-ear.is-left { left: -15px; }
.dsh-tab-ear.is-right { right: -15px; }
.dsh-tab.in-group:not(.is-active)::before { content: ""; position: absolute; left: -2px; right: -2px; bottom: -4px; height: 2px; background: var(--dsh-tab-grp); pointer-events: none; }
.dsh-tab.in-group.is-group-end:not(.is-active)::before { right: 0; border-radius: 0 1px 1px 0; }
.dsh-tab.is-active.in-group { padding: 0 11px 6px; border: 2px solid var(--dsh-tab-grp); border-bottom: none; }
.dsh-tab.is-active.in-group.has-close { padding-right: 28px; }
.dsh-tab.is-active.in-group .dsh-tab-close { top: 2px; right: 5px; }
.dsh-tab-pin-icon { flex: none; display: block; }
.dsh-tab-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-business-primary, #4d88ff); animation: dsh-tab-pulse 1.4s ease-in-out infinite; }
.dsh-tab.is-pinned .dsh-tab-dot { position: absolute; top: 5px; right: 7px; }
.dsh-tab.is-pinned.is-active .dsh-tab-dot { top: 4px; right: 6px; }
@keyframes dsh-tab-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
.dsh-tab-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; line-height: 1.4; text-align: left; }
.dsh-tab-close { position: absolute; top: 4px; right: 7px; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: none; border-radius: var(--dsw-radius-sm, 6px); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; opacity: 0; pointer-events: none; transition: opacity 0.12s ease, background 0.12s ease, color 0.12s ease; }
.dsh-tab.is-active .dsh-tab-close { top: 3px; right: 6px; }
.dsh-tab.is-active .dsh-tab-close, .dsh-tab:focus-within .dsh-tab-close { opacity: 1; pointer-events: auto; }
@media (hover: hover) { .dsh-tab:hover .dsh-tab-close { opacity: 1; pointer-events: auto; } .dsh-tab-close:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
.dsh-tab-grp { position: relative; z-index: 3; flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 20px; margin: 0 8px 8px 4px; padding: 0 8px; border: none; border-radius: 6px; background: var(--dsh-tab-grp); color: var(--dsh-tab-grp-fg, #fff); font: inherit; font-size: 11px; font-weight: 500; line-height: 1; cursor: pointer; max-width: 120px; box-sizing: border-box; transition: box-shadow 0.12s ease; }
.dsh-tab-grp.is-unnamed { width: 20px; padding: 0; }
.dsh-tab + .dsh-tab-grp { margin-left: 10px; }
.dsh-tab-grp + .dsh-tab-grp { margin-left: 6px; }
.dsh-tab-grp:not(.is-collapsed)::after { content: ""; position: absolute; left: 0; right: -14px; bottom: -8px; height: 2px; border-radius: 1px 0 0 1px; background: var(--dsh-tab-grp); pointer-events: none; }
.dsh-tab-grp:not(.is-collapsed):has(+ .dsh-tab.is-active)::after { right: 0; }
@media (hover: hover) { .dsh-tab-grp:hover { box-shadow: inset 0 0 0 999px rgba(255, 255, 255, 0.14); } }
.dsh-tab-grp.is-dragging { opacity: 0.45; }
.dsh-tab-grp.is-drop-target { box-shadow: 0 0 0 2px var(--dsw-alias-bg-base), 0 0 0 3.5px var(--dsh-tab-grp); }
.dsh-tab-grp.is-drop-before::before, .dsh-tab-grp.is-drop-after::before { content: ""; position: absolute; top: 1px; bottom: 1px; width: 2px; border-radius: 2px; background: var(--dsw-alias-state-business-primary, #4d88ff); pointer-events: none; z-index: 4; }
.dsh-tab-grp.is-drop-before::before { left: -6px; }
.dsh-tab-grp.is-drop-after::before { right: -6px; }
.dsh-tab-grp-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-tab-grp-count { font-size: 10px; font-weight: 600; line-height: 1; }
.dsh-tab-menu-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; flex: none; }
.dsh-grp-pop { position: fixed; z-index: 1000; width: 244px; box-sizing: border-box; padding: 4px 0 6px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.25)); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22), 0 2px 6px rgba(0, 0, 0, 0.1); font-family: inherit; user-select: none; }
.dsh-grp-pop-head { display: flex; flex-direction: column; gap: 12px; padding: 10px 14px 12px; }
.dsh-grp-pop-input { width: 100%; height: 34px; box-sizing: border-box; padding: 0 11px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.3)); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; outline: none; transition: border-color 0.12s ease, box-shadow 0.12s ease; }
.dsh-grp-pop-input::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-grp-pop-input:focus { border-color: var(--dsh-tab-grp, var(--dsw-alias-state-business-primary, #1a73e8)); box-shadow: 0 0 0 1px var(--dsh-tab-grp, var(--dsw-alias-state-business-primary, #1a73e8)); }
.dsh-grp-pop-colors { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
.dsh-grp-pop-swatch { width: 20px; height: 20px; padding: 0; border: none; border-radius: 50%; background: var(--dsh-swatch); cursor: pointer; flex: none; transition: transform 0.1s ease; }
@media (hover: hover) { .dsh-grp-pop-swatch:hover { transform: scale(1.1); } }
.dsh-grp-pop-swatch.is-active { box-shadow: inset 0 0 0 2px var(--dsh-swatch), inset 0 0 0 4.5px var(--dsw-alias-bg-base); }
.dsh-grp-pop-sep { height: 1px; margin: 4px 0; background: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.2)); }
.dsh-grp-pop-item { display: flex; align-items: center; gap: 10px; width: 100%; height: 32px; padding: 0 14px; border: none; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; text-align: left; cursor: pointer; box-sizing: border-box; transition: background 0.1s ease; }
.dsh-grp-pop-item:disabled { opacity: 0.4; cursor: default; }
@media (hover: hover) { .dsh-grp-pop-item:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12)); } }
.dsh-grp-pop-icon { flex: none; width: 15px; height: 15px; display: block; opacity: 0.78; }
.dsh-tabs-sep { flex: none; width: 1px; height: 14px; margin: 0 4px 11px; background: var(--dsh-tab-border); }
.dsh-tabs-add { position: relative; z-index: 3; flex: none; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; margin-bottom: 4px; padding: 0; border: none; border-radius: 11px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; transition: background 0.12s ease, color 0.12s ease; }
@media (hover: hover) { .dsh-tabs-add:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08)); color: var(--dsw-alias-label-primary); } }
`.trim()

function renderTabEar(h, side, grouped = false) {
  const isLeft = side === 'left'
  // Extend 2px inward and 1px downward so fractional DPI never leaves a vertical or bottom seam.
  const fillPath = grouped
    ? (isLeft
      ? 'M 14 0 A 14 14 0 0 1 0 14 L 0 16 L 17 16 L 17 0 Z'
      : 'M 1 0 A 14 14 0 0 0 15 14 L 15 16 L -2 16 L -2 0 Z')
    : (isLeft
      ? 'M 14.5 0 A 14.5 14.5 0 0 1 0 14.5 L 0 16 L 17 16 L 17 0 Z'
      : 'M 0.5 0 A 14.5 14.5 0 0 0 15 14.5 L 15 16 L -2 16 L -2 0 Z')
  const strokePath = grouped
    ? (isLeft
      ? 'M 14 0 A 14 14 0 0 1 0 14'
      : 'M 1 0 A 14 14 0 0 0 15 14')
    : (isLeft
      ? 'M 14.5 0 A 14.5 14.5 0 0 1 0 14.5'
      : 'M 0.5 0 A 14.5 14.5 0 0 0 15 14.5')
  return h('svg', {
    className: `dsh-tab-ear is-${side}`,
    viewBox: isLeft ? '0 0 17 16' : '-2 0 17 16',
    width: 17,
    height: 16,
    'aria-hidden': 'true',
  },
    h('path', { d: fillPath, fill: 'var(--dsw-alias-bg-base)' }),
    h('path', {
      d: strokePath,
      fill: 'none',
      stroke: grouped ? 'var(--dsh-tab-grp)' : 'var(--dsh-tab-border)',
      strokeWidth: grouped ? 2 : 1,
    }),
  )
}

function renderColorDot(h, hex) {
  return h('span', {
    className: 'dsh-tab-menu-dot',
    style: { background: hex },
    'aria-hidden': 'true',
  })
}

function renderPinnedIcon(h) {
  return h('svg', {
    className: 'dsh-tab-pin-icon',
    viewBox: '0 0 16 16',
    width: 14,
    height: 14,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  },
    h('path', { d: 'M3.25 2.75H12.75A1.5 1.5 0 0 1 14.25 4.25V9.25A1.5 1.5 0 0 1 12.75 10.75H7.25L4 13.25V10.75H3.25A1.5 1.5 0 0 1 1.75 9.25V4.25A1.5 1.5 0 0 1 3.25 2.75Z' }),
  )
}

function renderPopIcon(h, kind) {
  const svgProps = {
    className: 'dsh-grp-pop-icon',
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  }
  if (kind === 'new-tab') {
    return h('svg', svgProps,
      h('rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 2 }),
      h('path', { d: 'M8 5.5v5M5.5 8h5' }),
    )
  }
  if (kind === 'collapse') {
    return h('svg', svgProps,
      h('path', { d: 'M5 4v8M11 5l-3 3 3 3' }),
    )
  }
  if (kind === 'expand') {
    return h('svg', svgProps,
      h('path', { d: 'M11 4v8M5 5l3 3-3 3' }),
    )
  }
  if (kind === 'ungroup') {
    return h('svg', svgProps,
      h('path', { d: 'M8.5 3H4a1.5 1.5 0 0 0-1.5 1.5v7.5A1.5 1.5 0 0 0 4 13.5h7.5A1.5 1.5 0 0 0 13 12V7.5' }),
      h('path', { d: 'M8 8l5-5M9.5 3H13v3.5' }),
    )
  }
  return h('svg', svgProps,
    h('rect', { x: 2.5, y: 2.5, width: 11, height: 11, rx: 2 }),
    h('path', { d: 'M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5' }),
  )
}

function groupChipFg(colorId) {
  return colorId === 'yellow' ? '#202124' : '#fff'
}

function loadMod(req, id) {
  try {
    const m = typeof req === 'function' ? req(id) : null
    return m?.default || m || null
  } catch {
    return null
  }
}

function readStoredState() {
  try {
    if (typeof localStorage === 'undefined') return emptyTabState()
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return normalizeTabState(JSON.parse(raw))
  } catch { /* ignore corrupted storage */ }
  return emptyTabState()
}

function writeStoredState(state) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch { /* ignore quota errors */ }
}

function ensureStyleNode(doc) {
  if (!doc?.head) return
  let el = doc.getElementById(STYLE_ID)
  if (!el) {
    el = doc.createElement('style')
    el.id = STYLE_ID
    el.setAttribute('data-plugin', PLUGIN_ID)
    doc.head.appendChild(el)
  }
  if (el.textContent !== UI_CSS) el.textContent = UI_CSS
}

function ensureHostNode(doc) {
  const rootSlot = doc.querySelector('[data-slot="root"]')
  const shellRoot = rootSlot?.parentElement || doc.getElementById('root')
  if (!shellRoot) return null
  let host = shellRoot.querySelector(`:scope > [${HOST_ATTR}="1"]`)
  if (!host) {
    host = doc.createElement('div')
    host.setAttribute(HOST_ATTR, '1')
    shellRoot.insertBefore(host, shellRoot.firstChild)
  }
  return { host, shellRoot, hasRootSlot: Boolean(rootSlot) }
}

function removeHostNodes(doc) {
  for (const el of doc.querySelectorAll(`[${HOST_ATTR}="1"]`)) {
    el.parentNode?.removeChild(el)
  }
}

function apply(ctx, _initialConfig, runtimeRequire) {
  const req = runtimeRequire || (typeof require === 'function' ? require : null)
  const React = loadMod(req, 'react')
  const ReactDOM = loadMod(req, 'react-dom')
  const ui = loadMod(req, '@deepseek-ai/dsh-client-ui-primitives')
  if (!React?.createElement || !ui || typeof ctx.inject !== 'function') return

  const h = React.createElement
  const useIsoLayoutEffect = React.useLayoutEffect || React.useEffect

  ctx.effect(() => {
    const doc = typeof document !== 'undefined' ? document : null
    if (doc) ensureStyleNode(doc)
    return () => {
      if (doc) {
        removeHostNodes(doc)
        doc.getElementById(STYLE_ID)?.remove()
      }
    }
  })

  ctx.inject(['slots'], (scope) => {
    const { slots } = scope
    if (!slots?.inject) return

    function GroupPopover(props) {
      const {
        group,
        getAnchor,
        getStrip,
        canClose,
        onRename,
        onColor,
        onNewTab,
        onToggleCollapse,
        onUngroup,
        onCloseGroup,
        onAnchorDismiss,
        onClose,
      } = props
      const popRef = React.useRef(null)
      const inputRef = React.useRef(null)
      const focusedGroupRef = React.useRef(null)
      const callbacksRef = React.useRef({ getAnchor, onAnchorDismiss, onClose })
      callbacksRef.current = { getAnchor, onAnchorDismiss, onClose }
      const [pos, setPos] = React.useState(null)

      useIsoLayoutEffect(() => {
        const updatePos = () => {
          const anchor = getAnchor?.()
          if (!anchor) return
          const rect = anchor.getBoundingClientRect()
          const stripRect = getStrip?.()?.getBoundingClientRect()
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1024
          const vh = typeof window !== 'undefined' ? window.innerHeight : 768
          const popRect = popRef.current?.getBoundingClientRect()
          const popW = popRect?.width || 244
          const popH = popRect?.height || 236
          const left = Math.round(Math.max(8, Math.min(rect.left, vw - popW - 8)))
          const rawTop = (stripRect ? stripRect.bottom : rect.bottom + 8) + 2
          const top = Math.round(Math.max(8, Math.min(rawTop, vh - popH - 8)))
          setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }))
        }
        updatePos()
        const strip = getStrip?.()
        if (typeof window !== 'undefined') window.addEventListener('resize', updatePos)
        strip?.addEventListener?.('scroll', updatePos, { passive: true })
        return () => {
          if (typeof window !== 'undefined') window.removeEventListener('resize', updatePos)
          strip?.removeEventListener?.('scroll', updatePos)
        }
      }, [group.id])

      React.useEffect(() => {
        if (!pos || focusedGroupRef.current === group.id) return
        const input = inputRef.current
        if (!input) return
        focusedGroupRef.current = group.id
        input.focus()
        if (input.value) input.select()
      }, [group.id, pos])

      React.useEffect(() => {
        if (typeof document === 'undefined') return undefined
        const evName = typeof window !== 'undefined' && 'onpointerdown' in window ? 'pointerdown' : 'mousedown'
        const onOutside = (e) => {
          const cb = callbacksRef.current
          if (typeof Node !== 'undefined' && e.target instanceof Node) {
            if (popRef.current?.contains(e.target)) return
            const anchor = cb.getAnchor?.()
            if (anchor?.contains(e.target)) {
              if (e.button === 2 || (e.button === 0 && e.ctrlKey)) return
              cb.onAnchorDismiss?.()
              return
            }
          }
          cb.onClose()
        }
        const onKey = (e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            callbacksRef.current.onClose()
          }
        }
        document.addEventListener(evName, onOutside, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener(evName, onOutside, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [])

      if (typeof document === 'undefined' || !document.body || typeof ReactDOM?.createPortal !== 'function') {
        return null
      }

      const card = h('div', {
        ref: popRef,
        className: 'dsh-grp-pop',
        role: 'dialog',
        'aria-label': 'Edit tab group',
        style: {
          '--dsh-tab-grp': groupColorHex(group.color),
          left: pos ? `${pos.left}px` : '-9999px',
          top: pos ? `${pos.top}px` : '-9999px',
          visibility: pos ? 'visible' : 'hidden',
        },
        onContextMenu: (e) => e.stopPropagation(),
      },
        h('div', { className: 'dsh-grp-pop-head' },
          h('input', {
            ref: inputRef,
            type: 'text',
            className: 'dsh-grp-pop-input',
            placeholder: 'Name this group',
            maxLength: 24,
            value: group.name,
            onChange: (e) => onRename(e.target.value.slice(0, 24)),
            onBlur: (e) => {
              const trimmed = e.target.value.trim().slice(0, 24)
              if (trimmed !== e.target.value) onRename(trimmed)
            },
            onKeyDown: (e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onClose()
              }
            },
          }),
          h('div', { className: 'dsh-grp-pop-colors', role: 'radiogroup', 'aria-label': 'Group color' },
            ...GROUP_COLORS.map((c) => h('button', {
              key: c.id,
              type: 'button',
              role: 'radio',
              'aria-checked': group.color === c.id,
              'aria-label': c.label,
              title: c.label,
              className: group.color === c.id ? 'dsh-grp-pop-swatch is-active' : 'dsh-grp-pop-swatch',
              style: { '--dsh-swatch': c.hex },
              onClick: () => onColor(c.id),
            })),
          ),
        ),
        h('div', { className: 'dsh-grp-pop-sep', role: 'separator' }),
        h('button', { type: 'button', className: 'dsh-grp-pop-item', onClick: onNewTab },
          renderPopIcon(h, 'new-tab'),
          h('span', null, 'New tab in group'),
        ),
        h('button', { type: 'button', className: 'dsh-grp-pop-item', onClick: onToggleCollapse },
          renderPopIcon(h, group.collapsed ? 'expand' : 'collapse'),
          h('span', null, group.collapsed ? 'Expand group' : 'Collapse group'),
        ),
        h('div', { className: 'dsh-grp-pop-sep', role: 'separator' }),
        h('button', { type: 'button', className: 'dsh-grp-pop-item', onClick: onUngroup },
          renderPopIcon(h, 'ungroup'),
          h('span', null, 'Ungroup'),
        ),
        h('button', {
          type: 'button',
          className: 'dsh-grp-pop-item',
          disabled: !canClose,
          onClick: onCloseGroup,
        },
          renderPopIcon(h, 'close'),
          h('span', null, 'Close group'),
        ),
      )

      return ReactDOM.createPortal(card, document.body)
    }

    function TabsOverlay(props) {
      const sessionsState = props.useSessions ? props.useSessions((s) => s) : null
      const statusMap = props.useSessionStatus ? props.useSessionStatus((s) => s) : null
      const activePanel = props.usePanelInfo ? props.usePanelInfo((i) => i?.activePanelId ?? null) : null
      const [tabState, setTabState] = React.useState(readStoredState)
      const [host, setHost] = React.useState(null)
      const [hydrated, setHydrated] = React.useState(false)
      const [menu, setMenu] = React.useState(null)
      const [popoverGroupId, setPopoverGroupId] = React.useState(null)
      const [dragSource, setDragSource] = React.useState(null)
      const [dropTarget, setDropTarget] = React.useState(null)
      const closingRef = React.useRef(null)
      const prevActiveIdRef = React.useRef(undefined)
      const suppressChipClickRef = React.useRef(null)
      const dragSourceRef = React.useRef(null)
      const stripRef = React.useRef(null)
      const hostRef = React.useRef(null)
      const mountedRef = React.useRef(true)
      const popoverRafRef = React.useRef(null)
      const anchorDismissRef = React.useRef({ cleanup: null, timer: null })
      const popoverGroupIdRef = React.useRef(null)
      popoverGroupIdRef.current = popoverGroupId

      const activeId = findActiveSessionId(sessionsState)
      const sessionCount = sessionsState?.ids?.length ?? Object.keys(sessionsState?.byId || {}).length
      const readyNow = Boolean(
        sessionsState
        && sessionsState.phase === 'ready'
        && (activeId !== null || activePanel !== null || sessionCount === 0),
      )

      React.useEffect(() => {
        if (readyNow && !hydrated) setHydrated(true)
      }, [readyNow, hydrated])

      const commitTabs = React.useCallback((updater) => {
        setTabState((prev) => {
          const next = typeof updater === 'function' ? updater(prev) : updater
          if (next !== prev) writeStoredState(next)
          return next
        })
      }, [])

      const closePopover = React.useCallback(() => {
        const gid = popoverGroupIdRef.current
        setPopoverGroupId(null)
        if (!gid) return
        commitTabs((s) => {
          const grp = s.groups.find((g) => g.id === gid)
          if (!grp) return s
          const trimmed = grp.name.trim().slice(0, 24)
          return trimmed === grp.name ? s : updateGroup(s, gid, { name: trimmed })
        })
      }, [commitTabs])

      const clearAnchorDismiss = React.useCallback(() => {
        const cur = anchorDismissRef.current
        if (cur.cleanup) {
          cur.cleanup()
          cur.cleanup = null
        }
        if (cur.timer !== null) {
          clearTimeout(cur.timer)
          cur.timer = null
        }
      }, [])

      const handleAnchorDismiss = React.useCallback((groupId) => {
        clearAnchorDismiss()
        suppressChipClickRef.current = groupId
        closePopover()
        if (typeof window === 'undefined') return
        const upEvent = 'onpointerup' in window ? 'pointerup' : 'mouseup'
        const removeListeners = () => {
          window.removeEventListener(upEvent, clear, { capture: true })
          if (upEvent === 'pointerup') window.removeEventListener('pointercancel', clear, { capture: true })
        }
        const clear = () => {
          removeListeners()
          anchorDismissRef.current.cleanup = null
          if (anchorDismissRef.current.timer !== null) clearTimeout(anchorDismissRef.current.timer)
          anchorDismissRef.current.timer = setTimeout(() => {
            anchorDismissRef.current.timer = null
            if (suppressChipClickRef.current === groupId) suppressChipClickRef.current = null
          }, 0)
        }
        anchorDismissRef.current.cleanup = removeListeners
        window.addEventListener(upEvent, clear, { once: true, capture: true })
        if (upEvent === 'pointerup') window.addEventListener('pointercancel', clear, { once: true, capture: true })
      }, [clearAnchorDismiss, closePopover])

      React.useEffect(() => {
        mountedRef.current = true
        return () => {
          mountedRef.current = false
          clearAnchorDismiss()
          if (popoverRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(popoverRafRef.current)
            popoverRafRef.current = null
          }
        }
      }, [clearAnchorDismiss])

      React.useEffect(() => {
        if (popoverGroupId && !tabState.groups.some((g) => g.id === popoverGroupId)) {
          setPopoverGroupId(null)
        }
      }, [popoverGroupId, tabState.groups])

      React.useEffect(() => {
        const missing = dragSource && (dragSource.kind === 'tab'
          ? !tabState.tabs.includes(dragSource.id)
          : !tabState.groups.some((g) => g.id === dragSource.id))
        if (missing) {
          dragSourceRef.current = null
          setDragSource(null)
          setDropTarget(null)
        }
      }, [dragSource, tabState.tabs, tabState.groups])

      useIsoLayoutEffect(() => {
        const doc = typeof document !== 'undefined' ? document : null
        if (!doc) return undefined
        if (!hydrated) {
          hostRef.current = null
          removeHostNodes(doc)
          setHost(null)
          return undefined
        }
        ensureStyleNode(doc)
        let observedRoot = null
        let observedParent = null
        let watchingBody = false
        let obs = null

        const attach = () => {
          if (
            observedRoot?.isConnected
            && hostRef.current?.isConnected
            && Boolean(observedRoot.querySelector(':scope > [data-slot="root"]'))
          ) return
          const res = ensureHostNode(doc)
          const node = res?.host || null
          if (hostRef.current && hostRef.current !== node && hostRef.current.isConnected) {
            hostRef.current.parentNode?.removeChild(hostRef.current)
          }
          hostRef.current = node
          setHost((prev) => (prev === node ? prev : node))
          if (!obs) return
          if (res?.hasRootSlot) {
            // Watch parent childList without subtree so root replacement re-attaches without observing streaming DOM.
            const parent = res.shellRoot !== doc.body
              && res.shellRoot.parentElement
              && doc.body?.contains(res.shellRoot.parentElement)
              ? res.shellRoot.parentElement
              : null
            if (observedRoot !== res.shellRoot || observedParent !== parent) {
              obs.disconnect()
              obs.observe(res.shellRoot, { childList: true })
              if (parent) obs.observe(parent, { childList: true })
              observedRoot = res.shellRoot
              observedParent = parent
              watchingBody = false
            }
          } else if (!watchingBody && doc.body) {
            obs.disconnect()
            obs.observe(doc.body, { childList: true, subtree: true })
            observedRoot = null
            observedParent = null
            watchingBody = true
          }
        }

        obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(attach) : null
        attach()
        return () => {
          obs?.disconnect()
          hostRef.current = null
          removeHostNodes(doc)
          setHost(null)
        }
      }, [hydrated])

      React.useEffect(() => {
        if (!sessionsState) return
        const activeChanged = activeId !== prevActiveIdRef.current
        prevActiveIdRef.current = activeId
        commitTabs((prev) => {
          let next = pruneTabState(prev, sessionsState)
          if (activeId && activeId !== closingRef.current) {
            const summary = sessionsState.byId?.[activeId]
            if (!summary || isTabbableSession(summary)) {
              next = ensureTab(next, activeId, 24, activeChanged)
            }
          }
          if (activeId !== closingRef.current) closingRef.current = null
          return next
        })
      }, [activeId, sessionsState, commitTabs])

      if (!hydrated || !host || typeof ReactDOM?.createPortal !== 'function') return null

      const getWorkspace = () => scope.get?.('uiWorkspace')
      const getSessions = () => scope.get?.('sessions')

      const handleClose = (id, event) => {
        event?.stopPropagation?.()
        if (tabState.tabs.length <= 1) return
        closingRef.current = id
        const result = closeTab(tabState, id, activeId)
        commitTabs(result.state)
        if (result.nextActiveId) getWorkspace()?.openSession?.(result.nextActiveId)
      }

      const resolveCreateOpts = () => {
        const wsItems = scope.get?.('workspaces')?.list?.getSnapshot?.()?.items
        if (Array.isArray(wsItems) && wsItems.length) {
          const hit = (activeId && wsItems.find((w) => w?.sessionIds?.includes?.(activeId)))
            || wsItems.find((w) => tabState.tabs.some((id) => w?.sessionIds?.includes?.(id)))
            || wsItems[0]
          if (hit?.workspaceId) return { workspaceId: hit.workspaceId }
        }
        const activeSummary = activeId ? sessionsState?.byId?.[activeId] : null
        if (activeSummary?.workspaceId) return { workspaceId: activeSummary.workspaceId }
        if (activeSummary?.cwd) return { cwd: activeSummary.cwd }
        for (const id of tabState.tabs) {
          const s = sessionsState?.byId?.[id]
          if (s?.workspaceId) return { workspaceId: s.workspaceId }
          if (s?.cwd) return { cwd: s.cwd }
        }
        return null
      }

      const createSessionTab = (onCreated) => {
        const ws = getWorkspace()
        const sessions = getSessions()
        const opts = resolveCreateOpts()
        if (sessions?.create && opts) {
          void Promise.resolve().then(() => sessions.create(opts)).then((id) => {
            if (!mountedRef.current) return
            if (!id) {
              ws?.startSession?.()
              return
            }
            onCreated(id)
            ws?.openSession?.(id)
          }).catch(() => {
            if (!mountedRef.current) return
            ws?.startSession?.()
          })
          return
        }
        ws?.startSession?.()
      }

      const handleNew = () => {
        createSessionTab((id) => commitTabs((prev) => ensureTab(prev, id)))
      }

      const handleNewInGroup = (groupId) => {
        closePopover()
        createSessionTab((id) => commitTabs((prev) => {
          const withTab = ensureTab(prev, id)
          const grp = withTab.groups.find((g) => g.id === groupId)
          if (!grp) return withTab
          const expanded = grp.collapsed ? updateGroup(withTab, groupId, { collapsed: false }) : withTab
          return assignTabGroup(expanded, id, groupId)
        }))
      }

      const handleCloseGroup = (groupId) => {
        closePopover()
        const groupIds = tabState.tabs.filter((id) => tabState.tabGroup[id] === groupId)
        if (groupIds.length === 0 || groupIds.length >= tabState.tabs.length) return
        if (groupIds.includes(activeId)) closingRef.current = activeId
        const result = closeGroupTabs(tabState, groupId, activeId)
        commitTabs(result.state)
        if (result.nextActiveId) getWorkspace()?.openSession?.(result.nextActiveId)
      }

      const handleToggleGroupCollapse = (groupId) => {
        const grp = tabState.groups.find((g) => g.id === groupId)
        if (!grp) return
        const collapsing = !grp.collapsed
        const next = toggleGroupCollapsed(tabState, groupId)
        commitTabs((s) => toggleGroupCollapsed(s, groupId))
        if (!collapsing || !activeId || tabState.tabGroup[activeId] !== groupId) return
        const collapsedIds = new Set(next.groups.filter((g) => g.collapsed).map((g) => g.id))
        const isVisible = (id) => !collapsedIds.has(next.tabGroup[id])
        const activeIdx = next.tabs.indexOf(activeId)
        let nextVisibleId = null
        if (activeIdx !== -1) {
          for (let i = activeIdx + 1; i < next.tabs.length; i += 1) {
            if (isVisible(next.tabs[i])) {
              nextVisibleId = next.tabs[i]
              break
            }
          }
          if (!nextVisibleId) {
            for (let i = activeIdx - 1; i >= 0; i -= 1) {
              if (isVisible(next.tabs[i])) {
                nextVisibleId = next.tabs[i]
                break
              }
            }
          }
        }
        if (nextVisibleId) getWorkspace()?.openSession?.(nextVisibleId)
      }

      const onWheel = (event) => {
        const el = stripRef.current
        if (!el || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
        el.scrollLeft += event.deltaY
      }

      const schedulePopover = (groupId) => {
        if (popoverRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(popoverRafRef.current)
          popoverRafRef.current = null
        }
        const open = () => {
          popoverRafRef.current = null
          if (mountedRef.current) setPopoverGroupId(groupId)
        }
        if (typeof requestAnimationFrame === 'function') popoverRafRef.current = requestAnimationFrame(open)
        else open()
      }

      const openTabMenu = (id, event) => {
        event.preventDefault()
        closePopover()
        setMenu({ id, point: { x: event.clientX, y: event.clientY } })
      }

      const openGroupPopover = (id, event) => {
        event.preventDefault()
        setMenu(null)
        setPopoverGroupId(id)
      }

      const handleMenuSelect = (action) => {
        const current = menu
        setMenu(null)
        if (!current) return
        if (action === 'pin') commitTabs((s) => togglePinTab(s, current.id))
        else if (action === 'new-group') {
          const next = createGroupForTab(tabState, current.id, '')
          const newGid = next.tabGroup[current.id] || null
          commitTabs(next)
          if (newGid) schedulePopover(newGid)
        } else if (action.startsWith('edit-group:')) {
          schedulePopover(action.slice(11))
        } else if (action === 'ungroup-tab') commitTabs((s) => assignTabGroup(s, current.id, null))
        else if (action.startsWith('group:')) commitTabs((s) => assignTabGroup(s, current.id, action.slice(6)))
        else if (action === 'close') handleClose(current.id)
        else if (action === 'close-others') {
          if (activeId && activeId !== current.id && !tabState.pinned.includes(activeId)) {
            closingRef.current = activeId
          }
          commitTabs((s) => closeOtherTabs(s, current.id))
          if (activeId !== current.id) getWorkspace()?.openSession?.(current.id)
        }
      }

      const buildContextItems = () => {
        if (!menu) return []
        const pinned = tabState.pinned.includes(menu.id)
        const gid = tabState.tabGroup[menu.id]
        const grp = gid ? tabState.groups.find((g) => g.id === gid) : null
        const items = [{ id: 'pin', label: pinned ? 'Unpin' : 'Pin' }]
        if (!pinned) {
          items.push({ type: 'separator', id: 'sep:g' })
          if (grp) {
            items.push({
              id: `edit-group:${grp.id}`,
              label: 'Edit group...',
              icon: renderColorDot(h, groupColorHex(grp.color)),
            })
          }
          items.push({ id: 'new-group', label: 'Add to new group' })
          for (const g of tabState.groups) {
            if (g.id !== gid) {
              const gLabel = g.name.trim()
              items.push({
                id: `group:${g.id}`,
                label: gLabel ? `Move to ${gLabel}` : 'Move to unnamed group',
                icon: renderColorDot(h, groupColorHex(g.color)),
              })
            }
          }
          if (gid) items.push({ id: 'ungroup-tab', label: 'Remove from group' })
        }
        if (tabState.tabs.length > 1) {
          items.push({ type: 'separator', id: 'sep:c' })
          if (!pinned) items.push({ id: 'close', label: 'Close tab' })
          items.push({ id: 'close-others', label: 'Close other tabs' })
        }
        return items
      }

      const PlusIcon = ui.IconPlusOutlineRegular
      const CloseIcon = ui.IconCloseOutlineRegular
      const pinnedSet = new Set(tabState.pinned)
      const groupMap = new Map(tabState.groups.map((g) => [g.id, g]))
      const groupCounts = new Map()
      for (const gid of Object.values(tabState.tabGroup)) {
        groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1)
      }

      const clearDrag = () => {
        dragSourceRef.current = null
        setDragSource(null)
        setDropTarget(null)
      }

      const readDragSource = (event) => {
        if (dragSourceRef.current) return dragSourceRef.current
        const raw = event.dataTransfer?.getData?.('text/plain') || ''
        if (raw.startsWith('group:')) return { kind: 'group', id: raw.slice(6) }
        if (raw.startsWith('tab:')) return { kind: 'tab', id: raw.slice(4) }
        return null
      }

      const onTabDragStart = (id, event) => {
        if (typeof Element !== 'undefined' && event.target instanceof Element && event.target.closest('.dsh-tab-close')) {
          event.preventDefault()
          return
        }
        setMenu(null)
        closePopover()
        const src = { kind: 'tab', id }
        dragSourceRef.current = src
        setDragSource(src)
        setDropTarget(null)
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', `tab:${id}`)
        }
      }

      const onGroupDragStart = (groupId, event) => {
        setMenu(null)
        closePopover()
        const src = { kind: 'group', id: groupId }
        dragSourceRef.current = src
        setDragSource(src)
        setDropTarget(null)
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', `group:${groupId}`)
        }
      }

      const onTabDragOver = (targetId, event) => {
        const src = dragSourceRef.current
        if (!src) return
        if (src.kind === 'tab' && src.id === targetId) return
        if (src.kind === 'group' && tabState.tabGroup[targetId] === src.id) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
        const rect = event.currentTarget.getBoundingClientRect()
        const position = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
        setDropTarget((prev) => (
          prev?.kind === 'tab' && prev.id === targetId && prev.position === position
            ? prev
            : { kind: 'tab', id: targetId, position }
        ))
      }

      const onTabDragLeave = (targetId, event) => {
        if (typeof Node !== 'undefined' && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setDropTarget((prev) => (prev?.kind === 'tab' && prev.id === targetId ? null : prev))
      }

      const onTabDrop = (targetId, event) => {
        event.preventDefault()
        const src = readDragSource(event)
        const rect = event.currentTarget.getBoundingClientRect()
        const position = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
        clearDrag()
        if (!src) return
        if (src.kind === 'tab' && src.id !== targetId) {
          commitTabs((s) => moveTab(s, src.id, targetId, position))
        } else if (src.kind === 'group' && tabState.tabGroup[targetId] !== src.id) {
          commitTabs((s) => moveGroup(s, src.id, 'tab', targetId, position))
        }
      }

      const onGroupDragOver = (groupId, event) => {
        const src = dragSourceRef.current
        if (!src) return
        if (src.kind === 'tab') {
          if (pinnedSet.has(src.id) || tabState.tabGroup[src.id] === groupId) return
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
          setDropTarget((prev) => (
            prev?.kind === 'group' && prev.id === groupId && !prev.position
              ? prev
              : { kind: 'group', id: groupId, position: null }
          ))
          return
        }
        if (src.kind === 'group' && src.id !== groupId) {
          event.preventDefault()
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
          const rect = event.currentTarget.getBoundingClientRect()
          const position = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
          setDropTarget((prev) => (
            prev?.kind === 'group' && prev.id === groupId && prev.position === position
              ? prev
              : { kind: 'group', id: groupId, position }
          ))
        }
      }

      const onGroupDragLeave = (groupId, event) => {
        if (typeof Node !== 'undefined' && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setDropTarget((prev) => (prev?.kind === 'group' && prev.id === groupId ? null : prev))
      }

      const onGroupDrop = (groupId, event) => {
        event.preventDefault()
        const src = readDragSource(event)
        const rect = event.currentTarget.getBoundingClientRect()
        const position = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
        clearDrag()
        if (!src) return
        if (src.kind === 'tab' && !pinnedSet.has(src.id)) {
          commitTabs((s) => moveTabToGroup(s, src.id, groupId))
        } else if (src.kind === 'group' && src.id !== groupId) {
          commitTabs((s) => moveGroup(s, src.id, 'group', groupId, position))
        }
      }

      const stripNodes = []
      let renderedPinned = false
      const renderedGroups = new Set()

      for (let i = 0; i < tabState.tabs.length; i += 1) {
        const id = tabState.tabs[i]
        const isPinned = pinnedSet.has(id)
        const gid = tabState.tabGroup[id]
        const grp = gid ? groupMap.get(gid) : null

        if (!isPinned && renderedPinned) {
          stripNodes.push(h('span', { key: 'sep:pinned', className: 'dsh-tabs-sep', 'aria-hidden': 'true' }))
          renderedPinned = false
        }
        if (isPinned) renderedPinned = true

        if (grp && !renderedGroups.has(grp.id)) {
          renderedGroups.add(grp.id)
          const hex = groupColorHex(grp.color)
          const isGroupDragging = dragSource?.kind === 'group' && dragSource.id === grp.id
          const groupDrop = dropTarget?.kind === 'group' && dropTarget.id === grp.id ? dropTarget : null
          const isGroupDropInto = Boolean(groupDrop && !groupDrop.position)
          const groupDropPos = groupDrop?.position || null
          const trimmedName = grp.name.trim()
          const isUnnamed = !trimmedName
          const count = groupCounts.get(grp.id) || 0
          const countLabel = `${count} ${count === 1 ? 'tab' : 'tabs'}`
          const chipClasses = [
            'dsh-tab-grp',
            isUnnamed ? 'is-unnamed' : '',
            grp.collapsed ? 'is-collapsed' : '',
            isGroupDragging ? 'is-dragging' : '',
            isGroupDropInto ? 'is-drop-target' : '',
            groupDropPos === 'before' ? 'is-drop-before' : '',
            groupDropPos === 'after' ? 'is-drop-after' : '',
          ].filter(Boolean).join(' ')
          const chipLabel = trimmedName || 'Tab group'
          stripNodes.push(
            h('button', {
              key: `grp:${grp.id}`,
              'data-group-id': grp.id,
              type: 'button',
              className: chipClasses,
              style: { '--dsh-tab-grp': hex, '--dsh-tab-grp-fg': groupChipFg(grp.color) },
              'aria-label': chipLabel,
              title: `${chipLabel} (${countLabel}, click to ${grp.collapsed ? 'expand' : 'collapse'}, right-click to edit)`,
              draggable: true,
              onClick: () => {
                if (suppressChipClickRef.current === grp.id) {
                  suppressChipClickRef.current = null
                  return
                }
                handleToggleGroupCollapse(grp.id)
              },
              onContextMenu: (e) => openGroupPopover(grp.id, e),
              onDragStart: (e) => onGroupDragStart(grp.id, e),
              onDragOver: (e) => onGroupDragOver(grp.id, e),
              onDragLeave: (e) => onGroupDragLeave(grp.id, e),
              onDrop: (e) => onGroupDrop(grp.id, e),
              onDragEnd: clearDrag,
            },
              trimmedName ? h('span', { className: 'dsh-tab-grp-name' }, trimmedName) : null,
              isUnnamed && grp.collapsed ? h('span', { className: 'dsh-tab-grp-count' }, String(count)) : null,
            ),
          )
        }

        if (grp?.collapsed) continue

        const summary = sessionsState?.byId?.[id]
        const title = tabTitle(summary)
        const isActive = activePanel === null && id === activeId
        const isRunning = Boolean(statusMap?.get?.(id)?.running)
        const showClose = !isPinned && tabState.tabs.length > 1
        const isDragging = (dragSource?.kind === 'tab' && dragSource.id === id)
          || Boolean(gid && dragSource?.kind === 'group' && dragSource.id === gid)
        const dropPos = dropTarget?.kind === 'tab' && dropTarget.id === id ? dropTarget.position : null
        const nextGid = i < tabState.tabs.length - 1 ? tabState.tabGroup[tabState.tabs[i + 1]] : null
        const isGroupEnd = Boolean(grp && nextGid !== gid)
        const classes = [
          'dsh-tab',
          isActive ? 'is-active' : '',
          isPinned ? 'is-pinned' : '',
          grp ? 'in-group' : '',
          isGroupEnd ? 'is-group-end' : '',
          showClose ? 'has-close' : '',
          isDragging ? 'is-dragging' : '',
          dropPos === 'before' ? 'is-drop-before' : '',
          dropPos === 'after' ? 'is-drop-after' : '',
        ].filter(Boolean).join(' ')

        stripNodes.push(
          h('div', {
            key: id,
            role: 'tab',
            tabIndex: isActive ? 0 : -1,
            'aria-selected': isActive,
            'aria-label': isPinned ? title : undefined,
            className: classes,
            style: grp ? { '--dsh-tab-grp': groupColorHex(grp.color) } : undefined,
            title,
            draggable: true,
            onClick: () => getWorkspace()?.openSession?.(id),
            onContextMenu: (e) => openTabMenu(id, e),
            onMouseDown: (e) => { if (e.button === 1) e.preventDefault() },
            onAuxClick: (e) => { if (e.button === 1 && !isPinned && tabState.tabs.length > 1) { e.preventDefault(); handleClose(id, e) } },
            onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); getWorkspace()?.openSession?.(id) } },
            onDragStart: (e) => onTabDragStart(id, e),
            onDragOver: (e) => onTabDragOver(id, e),
            onDragLeave: (e) => onTabDragLeave(id, e),
            onDrop: (e) => onTabDrop(id, e),
            onDragEnd: clearDrag,
          },
            isActive ? renderTabEar(h, 'left', Boolean(grp)) : null,
            isActive ? renderTabEar(h, 'right', Boolean(grp)) : null,
            isPinned ? renderPinnedIcon(h) : null,
            isRunning ? h('span', { className: 'dsh-tab-dot', 'aria-hidden': 'true' }) : null,
            !isPinned ? h('span', { className: 'dsh-tab-title' }, title) : null,
            showClose ? h('button', {
              type: 'button',
              className: 'dsh-tab-close',
              draggable: false,
              'aria-label': `Close ${title}`,
              onMouseDown: (e) => e.stopPropagation(),
              onClick: (e) => handleClose(id, e),
            }, CloseIcon ? h(CloseIcon, { size: 12, 'aria-hidden': 'true' }) : 'x') : null,
          ),
        )
      }

      const popoverGroup = popoverGroupId ? groupMap.get(popoverGroupId) : null
      const popoverTabCount = popoverGroup ? (groupCounts.get(popoverGroup.id) || 0) : 0
      const bar = h(React.Fragment, null,
        h('div', { className: 'dsh-tabs-bar', role: 'tablist', 'aria-label': 'Conversation tabs' },
          h('div', { className: 'dsh-tabs-strip', ref: stripRef, onWheel }, ...stripNodes),
          h('button', {
            type: 'button',
            className: 'dsh-tabs-add',
            title: 'New conversation',
            'aria-label': 'New conversation',
            onClick: handleNew,
          }, PlusIcon ? h(PlusIcon, { size: 14, 'aria-hidden': 'true' }) : '+'),
        ),
        ui.Menu && menu ? h(ui.Menu, {
          open: true,
          anchor: null,
          portal: true,
          contextual: true,
          anchorPoint: menu.point,
          items: buildContextItems(),
          onSelect: handleMenuSelect,
          onClose: () => setMenu(null),
        }) : null,
        popoverGroup ? h(GroupPopover, {
          group: popoverGroup,
          getAnchor: () => {
            const strip = stripRef.current
            if (!strip) return null
            const id = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
              ? CSS.escape(popoverGroup.id)
              : popoverGroup.id.replace(/["\\]/g, '\\$&')
            return strip.querySelector(`.dsh-tab-grp[data-group-id="${id}"]`)
          },
          getStrip: () => stripRef.current,
          canClose: popoverTabCount > 0 && popoverTabCount < tabState.tabs.length,
          onRename: (nextName) => commitTabs((s) => updateGroup(s, popoverGroup.id, { name: nextName })),
          onColor: (colorId) => commitTabs((s) => updateGroup(s, popoverGroup.id, { color: colorId })),
          onNewTab: () => handleNewInGroup(popoverGroup.id),
          onToggleCollapse: () => {
            closePopover()
            handleToggleGroupCollapse(popoverGroup.id)
          },
          onUngroup: () => {
            closePopover()
            commitTabs((s) => ungroup(s, popoverGroup.id))
          },
          onCloseGroup: () => handleCloseGroup(popoverGroup.id),
          onAnchorDismiss: () => handleAnchorDismiss(popoverGroup.id),
          onClose: closePopover,
        }) : null,
      )

      return ReactDOM.createPortal(bar, host)
    }

    scope.effect(() => slots.inject('shell.overlay', () => slots.register(
      { name: 'shell.overlay', id: PLUGIN_ID },
      TabsOverlay,
    )))
  })
}

module.exports = { name, apply }
return module.exports; } });
