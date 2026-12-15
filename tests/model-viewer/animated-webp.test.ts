import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedWebPPixels } from '../../src/components/model-viewer/webp-pixels'
import { AnimatedWebP, WebPFile } from '../../src/components/model-viewer/animated-webp'

// Lossless encodings of two 3×2 RGBA images, one with a half-transparent pixel.
const frames = [
    'UklGRiAAAABXRUJQVlA4TBMAAAAvAkAAEA8w/wM4AgMY8BiBiP5HAA==',
    'UklGRhoAAABXRUJQVlA4TA0AAAAvAkAAEAcQERGIiP4HAA==',
]

test('reports a worker startup failure even when the first frame takes time to render', {timeout: 1000}, async () => {
    const savedDocument = globalThis.document, savedWorker = globalThis.Worker
    const surface = {width: 1, height: 1, getContext: () => ({
        canvas: surface, drawImage() {}, getImageData: () => ({data: new Uint8ClampedArray(4)}),
    })}
    globalThis.document = {createElement: () => surface} as unknown as Document
    globalThis.Worker = class {
        onerror?: (event: {message: string}) => void
        constructor() { queueMicrotask(() => this.onerror?.({message: 'Worker script unavailable'})) }
        postMessage() {}
        terminate() {}
    } as unknown as typeof Worker
    try {
        const writer = new AnimatedWebP(1, 1)
        try {
            await Promise.resolve()
            await assert.rejects(writer.addFrame(surface as unknown as HTMLCanvasElement, 17), /Worker script unavailable/)
        } finally { writer.dispose() }
    } finally {
        globalThis.document = savedDocument
        globalThis.Worker = savedWorker
    }
})

test('retains the alpha payload and replaces the previous frame at exact millisecond timestamps', async () => {
    const writer = new WebPFile(7, 6)
    for (const [index, frame] of frames.entries()) {
        const buffer = Uint8Array.from(Buffer.from(frame, 'base64')).buffer
        writer.addFrame({x: index * 2, y: index * 4, width: 3, height: 2, buffer}, index ? 16 : 17)
    }
    const image = writer.finish()
    assert.equal(image.type, 'image/webp')
    const bytes = Buffer.from(await image.arrayBuffer())
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
    assert.equal(bytes.toString('ascii', 8, 16), 'WEBPVP8X')
    assert.equal(bytes[20], 0x12)
    assert.equal(bytes.readUIntLE(24, 3), 6)
    assert.equal(bytes.readUIntLE(27, 3), 5)
    assert.equal(bytes.toString('ascii', 30, 34), 'ANIM')
    assert.equal(bytes.readUInt32LE(38), 0)
    assert.equal(bytes.readUInt16LE(42), 0)
    let offset = 44
    for (const [index, frame] of frames.entries()) {
        assert.equal(bytes.toString('ascii', offset, offset + 4), 'ANMF')
        assert.equal(bytes.readUIntLE(offset + 20, 3), index ? 16 : 17)
        assert.equal(bytes.readUIntLE(offset + 8, 3), index)
        assert.equal(bytes.readUIntLE(offset + 11, 3), index * 2)
        assert.equal(bytes.readUIntLE(offset + 14, 3), 2)
        assert.equal(bytes.readUIntLE(offset + 17, 3), 1)
        assert.equal(bytes[offset + 23], 2)
        const end = offset + 8 + bytes.readUInt32LE(offset + 4)
        const source = Buffer.from(frame, 'base64')
        assert.deepEqual(bytes.subarray(offset + 24, end), source.subarray(12))
        offset = end + end % 2
    }
    assert.equal(offset, bytes.length)
})

test('rejects empty movies and invalid canvas sizes', () => {
    assert.throws(() => new WebPFile(0, 10))
    assert.throws(() => new WebPFile(2, 2).finish())
})

test('round-trips partial transparency, erased pixels, odd bounds and identical frames', () => {
    const first = new Uint32Array(24)
    first[9] = 0x7f123456
    const next = first.slice()
    next[9] = 0
    next[23] = 0xffabcdef
    const canvas = new Uint32Array(24)
    let previous: Uint32Array | undefined
    for (const pixels of [first, next, next]) {
        const patch = changedWebPPixels(pixels, 6, 4, previous)
        assert.equal(patch.x % 2, 0)
        assert.equal(patch.y % 2, 0)
        if (pixels === previous) assert.deepEqual([patch.width, patch.height], [1, 1])
        for (let y = 0; y < patch.height; y++) {
            canvas.set(patch.pixels.subarray(y * patch.width, (y + 1) * patch.width), (patch.y + y) * 6 + patch.x)
        }
        assert.deepEqual(canvas, pixels)
        previous = pixels
    }
})
