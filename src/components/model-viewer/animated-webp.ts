export type EncodedWebPFrame = {x: number, y: number, width: number, height: number, buffer: ArrayBuffer}

export class AnimatedWebP {
    private readonly file: WebPFile
    private worker?: Worker
    private readonly surface: CanvasRenderingContext2D
    private releasePending?: () => void

    constructor(private readonly width: number, private readonly height: number) {
        this.file = new WebPFile(width, height)
        const surface = document.createElement('canvas')
        surface.width = width
        surface.height = height
        this.surface = surface.getContext('2d', {willReadFrequently: true})!
        this.surface.globalCompositeOperation = 'copy'
    }

    async addFrame(canvas: HTMLCanvasElement, durationMs: number) {
        if (canvas.width !== this.width || canvas.height !== this.height)
            throw new RangeError('WebP frame dimensions changed')
        this.surface.drawImage(canvas, 0, 0)
        const pixels = this.surface.getImageData(0, 0, this.width, this.height)
        const frame = await new Promise<EncodedWebPFrame>((resolve, reject) => {
            // Install the startup error handler in the same turn that creates the worker.
            const worker = this.worker ??= new Worker(new URL('./webp-encoder.worker.ts', import.meta.url), {type: 'module'})
            this.releasePending = () => reject(new DOMException('WebP export cancelled', 'AbortError'))
            worker.onerror = event => reject(new Error(event.message || 'WebP encoder failed to load'))
            worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data)
            worker.postMessage(pixels, [pixels.data.buffer])
        }).finally(() => { this.releasePending = undefined })
        this.file.addFrame(frame, durationMs)
    }

    finish() { return this.file.finish() }

    dispose() {
        this.releasePending?.()
        this.worker?.terminate()
        this.worker = undefined
        this.surface.canvas.width = this.surface.canvas.height = 0
        this.file.frames.length = 0
    }
}

export class WebPFile {
    readonly frames: Blob[] = []

    constructor(private readonly width: number, private readonly height: number) {
        if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 16383))
            throw new RangeError('Invalid WebP dimensions')
    }

    addFrame(patch: EncodedWebPFrame, durationMs: number) {
        if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > 0xffffff)
            throw new RangeError('Invalid WebP frame duration')
        const header = new Uint8Array(16)
        write24(header, 0, patch.x / 2)
        write24(header, 3, patch.y / 2)
        write24(header, 6, patch.width - 1)
        write24(header, 9, patch.height - 1)
        write24(header, 12, durationMs)
        header[15] = 2 // Replace the rectangle, including pixels that have become transparent.
        this.frames.push(chunk('ANMF', [header, losslessChunk(patch.buffer)]))
    }

    finish() {
        if (!this.frames.length) throw new Error('Cannot export an empty WebP')
        const header = new Uint8Array(10)
        header[0] = 0x12 // Alpha and animation.
        write24(header, 4, this.width - 1)
        write24(header, 7, this.height - 1)
        const body = new Blob(['WEBP', chunk('VP8X', [header]), chunk('ANIM', [new Uint8Array(6)]), ...this.frames])
        return new Blob(['RIFF', size32(body.size), body], {type: 'image/webp'})
    }
}

function losslessChunk(encoded: ArrayBuffer) {
    const bytes = new DataView(encoded)
    for (let pos = 12; pos < encoded.byteLength;) {
        const name = String.fromCharCode(...new Uint8Array(encoded, pos, 4))
        const size = bytes.getUint32(pos + 4, true)
        const end = pos + 8 + size + size % 2
        if (name === 'VP8L') return encoded.slice(pos, end)
        pos = end
    }
    throw new Error('Cannot encode a lossless WebP frame')
}

function chunk(name: string, parts: BlobPart[]) {
    const body = new Blob(parts)
    return new Blob([name, size32(body.size), body, new Uint8Array(body.size % 2)])
}

function size32(value: number) {
    const bytes = new Uint8Array(4)
    new DataView(bytes.buffer).setUint32(0, value, true)
    return bytes
}

function write24(bytes: Uint8Array, offset: number, value: number) {
    bytes[offset] = value
    bytes[offset + 1] = value >>> 8
    bytes[offset + 2] = value >>> 16
}
