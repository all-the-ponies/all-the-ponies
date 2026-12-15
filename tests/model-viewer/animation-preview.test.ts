import assert from 'node:assert/strict'
import { test } from 'node:test'
import { previewFrameIndex, previewDimensions } from '../../src/components/model-viewer/animation-preview'

test('plays every other export frame at its timestamp, including the short last frame and loop boundary', () => {
    const durationMs = 1041, frames = 32
    assert.deepEqual([0, 32, 33, 66, 67, 1000, 1033, 1040, 1041, 1074, 3156].map(ms => previewFrameIndex(ms, durationMs, frames)),
        [0, 0, 1, 1, 2, 30, 31, 31, 0, 1, 1])
})

test('fits the preview inside a 512 pixel square without enlarging a small export', () => {
    assert.deepEqual(previewDimensions(1570, 1276), [512, 416])
    assert.deepEqual(previewDimensions(180, 810), [114, 512])
    assert.deepEqual(previewDimensions(58, 31), [58, 31])
})
