import {test} from 'node:test'
import assert from 'node:assert/strict'
import {webpFrameCount, webpFrameTimes, turntableSeconds} from '../../src/components/model-viewer/webp-timing'

test('the 10 second turntable has 600 samples, one seamless loop and exact millisecond timing', () => {
    const frames = [...webpFrameTimes(turntableSeconds)]
    assert.equal(frames.length, 600)
    assert.equal(frames[0].seconds, 0)
    assert.equal(frames[599].seconds, 599 / 60)
    assert.deepEqual(new Set(frames.map(f => f.delay)), new Set([16, 17]))
    assert.equal(frames.reduce((sum, f) => sum + f.delay, 0), 10000)
})

test('a partial final tick ends exactly on the authored clip boundary', () => {
    const frames = [...webpFrameTimes(.111)]
    assert.equal(frames.length, 7)
    assert.equal(frames.at(-1)!.delay, 11)
    assert.equal(frames.reduce((sum, f) => sum + f.delay, 0), 111)
})

test('the progress total follows rounded WebP millisecond boundaries', () => {
    for (const [seconds, count] of [[0, 0], [.016, 1], [.017, 1], [.018, 2], [.033, 2], [.034, 3], [5.2, 312], [30, 1800]]) {
        assert.equal(webpFrameCount(seconds), count)
        assert.equal(webpFrameTimes(seconds).length, count)
    }
})
