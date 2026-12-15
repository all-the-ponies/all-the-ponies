import { changedWebPPixels } from './webp-pixels'
import makeEncoder from '@jsquash/webp/codec/enc/webp_enc.js'
import binary from '@jsquash/webp/codec/enc/webp_enc.wasm?url'
import { defaultOptions } from '@jsquash/webp/meta.js'

const encoder = makeEncoder({locateFile: () => binary})
// In lossless mode quality controls compression effort, including at the fastest method.
const options = {...defaultOptions, lossless: 1, exact: 1, method: 0, quality: 100}

let previous: Uint32Array | undefined

self.onmessage = async ({data}: MessageEvent<ImageData>) => {
    try {
        const module = await encoder
        const current = new Uint32Array(data.data.buffer, data.data.byteOffset, data.width * data.height)
        const {x, y, width, height, pixels} = changedWebPPixels(current, data.width, data.height, previous)
        previous = current
        const rgba = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength)
        const compressed = module.encode(rgba, width, height, options)
        if (!compressed) throw new Error('Cannot encode WebP frame')
        self.postMessage({x, y, width, height, buffer: compressed.buffer}, {transfer: [compressed.buffer]})
    } catch (error) {
        self.postMessage({error: String(error)})
    }
}
