export const PLUGIN_ID = 'dsh-tabs'
export const STORAGE_KEY = 'dsh-tabs:state:v2'

export const GROUP_COLORS = Object.freeze([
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

export function emptyTabState() {
  return { tabs: [], pinned: [], groups: [], tabGroup: {} }
}

export function normalizeTabState(raw) {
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

export function orderTabs(state) {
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

export function findActiveSessionId(listState) {
  const byId = listState?.byId
  if (!byId || typeof byId !== 'object') return null
  for (const item of Object.values(byId)) {
    if (item && (item.retainedBy?.mainView || 0) > 0) return item.id
  }
  return null
}

export function isTabbableSession(summary) {
  if (!summary || typeof summary.id !== 'string' || !summary.id) return false
  return !(summary.origin === 'subagent' || summary.subagent)
}

export function ensureTab(state, sessionId, maxTabs = 24, expandGroup = true) {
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

export function closeTab(state, targetId, activeId) {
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

export function closeOtherTabs(state, keepId) {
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

export function togglePinTab(state, targetId) {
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

export function assignTabGroup(state, targetId, groupId) {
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

export function createGroupForTab(state, targetId, name = '', color) {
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

export function toggleGroupCollapsed(state, groupId) {
  return {
    ...state,
    groups: state.groups.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g)),
  }
}

export function updateGroup(state, groupId, patch) {
  return {
    ...state,
    groups: state.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
  }
}

export function ungroup(state, groupId) {
  const tabGroup = {}
  for (const [sid, gid] of Object.entries(state.tabGroup)) {
    if (gid !== groupId) tabGroup[sid] = gid
  }
  const groups = state.groups.filter((g) => g.id !== groupId)
  return orderTabs({ ...state, groups, tabGroup })
}

export function closeGroupTabs(state, groupId, activeId) {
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

export function moveTab(state, sourceId, targetId, position = 'before') {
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

export function moveTabToGroup(state, sourceId, groupId) {
  if (!sourceId || !state.tabs.includes(sourceId)) return state
  if (state.pinned.includes(sourceId)) return state
  const targetGid = groupId || null
  if (targetGid && !state.groups.some((g) => g.id === targetGid)) return state
  if ((state.tabGroup[sourceId] || null) === targetGid) return state
  if (targetGid) return assignTabGroup(state, sourceId, targetGid)
  const tabs = [...state.tabs.filter((id) => id !== sourceId), sourceId]
  return assignTabGroup({ ...state, tabs }, sourceId, null)
}

export function moveGroup(state, groupId, targetKind, targetId, position = 'before') {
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

export function pruneTabState(state, listState) {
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

export function groupColorHex(colorId) {
  return (GROUP_COLORS.find((c) => c.id === colorId) || GROUP_COLORS[0]).hex
}

export function tabTitle(summary) {
  if (!summary) return 'New chat'
  const title = typeof summary.title === 'string' ? summary.title.trim() : ''
  if (title) return title
  if (summary.blank) return 'New chat'
  const raw = typeof summary.displayTitle === 'string' ? summary.displayTitle.trim() : ''
  if (raw) return raw
  return typeof summary.id === 'string' && summary.id ? summary.id.slice(0, 8) : 'New chat'
}
