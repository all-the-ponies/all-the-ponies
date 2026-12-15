import { maxWebPSeconds } from './webp-timing'

/** Selection is independent of playback, menu expansion and display names. */
export function allSelected(selected: ReadonlySet<string>, ids: readonly string[]) {
    return ids.length > 0 && ids.every(id => selected.has(id))
}

export function toggleSelection(selected: ReadonlySet<string>, ids: readonly string[]) {
    const next = new Set(selected), remove = allSelected(selected, ids)
    for (const id of ids) { if (remove) next.delete(id); else next.add(id) }
    return next
}

export function selectionSeconds(animations: readonly {duration: number}[]) {
    return animations.reduce((total, animation) => total + animation.duration, 0)
}

export function toggleWebPAnimation<T extends {id: string, duration: number}>(queue: readonly T[], animation: T) {
    if (queue.some(item => item.id === animation.id)) return queue.filter(item => item.id !== animation.id)
    if (Math.round((selectionSeconds(queue) + animation.duration) * 1000) > maxWebPSeconds * 1000) return undefined
    return [...queue, animation]
}
