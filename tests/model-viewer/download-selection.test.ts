import test from 'node:test'
import assert from 'node:assert/strict'
import { allSelected, toggleSelection, toggleWebPAnimation } from '../../src/components/model-viewer/download-selection'

test('item, partial group and global toggles preserve other selections and deduplicate IDs', () => {
    const empty = new Set<string>()
    const first = toggleSelection(empty, ['a'])
    assert.deepEqual([...empty], [])
    assert.equal(allSelected(first, ['a', 'b']), false)
    const group = toggleSelection(first, ['a', 'b', 'b'])
    assert.deepEqual([...group], ['a', 'b'])
    const global = toggleSelection(group, ['a', 'b', 'c'])
    const removed = toggleSelection(global, ['b'])
    assert.deepEqual([...removed], ['a', 'c'])
    assert.equal(allSelected(removed, ['a', 'b', 'c']), false)
    assert.equal(allSelected(toggleSelection(removed, ['a', 'b', 'c']), ['a', 'b', 'c']), true)
    assert.deepEqual([...toggleSelection(global, ['a', 'b'])], ['c'])
    assert.deepEqual([...toggleSelection(global, ['a', 'b', 'c'])], [])
    assert.equal(allSelected(empty, []), false)
})

test('WebP keeps click order, closes the gap on removal, and appends a reselected clip', () => {
    const bow = {id: 'bow', duration: 1}, fly = {id: 'fly', duration: 2}, walk = {id: 'walk', duration: 3}
    const first = toggleWebPAnimation([walk, bow, fly], bow)!
    assert.deepEqual(first, [walk, fly])
    assert.deepEqual(toggleWebPAnimation(first, bow), [walk, fly, bow])
})

test('the 30-second budget accepts a complete clip at the boundary and rejects one that would overflow', () => {
    const first = {id: 'first', duration: 29.5}, last = {id: 'last', duration: .5}
    const full = toggleWebPAnimation([first], last)!
    assert.deepEqual(full, [first, last])
    assert.equal(toggleWebPAnimation(full, {id: 'extra', duration: 1 / 60}), undefined)
    assert.deepEqual(toggleWebPAnimation(full, first), [last])
})
