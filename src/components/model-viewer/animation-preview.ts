export type AnimationPreview = {
    width: number, height: number, durationMs: number, frames: Blob[]
}

export function previewDimensions(width: number, height: number) {
    const scale = Math.min(1, 512 / Math.max(width, height))
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))] as const
}

export function captureAnimationPreview(width: number, height: number, durationMs: number) {
    const surface = document.createElement('canvas')
    ;[surface.width, surface.height] = previewDimensions(width, height)
    const context = surface.getContext('2d')!
    context.globalCompositeOperation = 'copy'
    const preview: AnimationPreview = {width: surface.width, height: surface.height, durationMs, frames: []}
    return {
        preview,
        async capture(canvas: HTMLCanvasElement) {
            context.drawImage(canvas, 0, 0, surface.width, surface.height)
            const frame = await new Promise<Blob>((resolve, reject) => surface.toBlob(blob => {
                if (blob) resolve(blob)
                else reject(new Error('Could not encode the animation preview'))
            }, 'image/png'))
            preview.frames.push(frame)
        },
    }
}

// Use the same rounded millisecond timestamps as the 60 fps WebP export.
export function previewFrameIndex(elapsedMs: number, durationMs: number, count: number) {
    const time = Math.floor(elapsedMs) % durationMs
    return Math.min(count - 1, Math.floor((time + .5) * 30 / 1000))
}

export function playAnimationPreview(canvas: HTMLCanvasElement, preview: AnimationPreview, onError: (error: Error) => void) {
    canvas.width = preview.width
    canvas.height = preview.height
    const context = canvas.getContext('2d')!
    context.globalCompositeOperation = 'copy'
    const cache = new Map<number, ImageBitmap | null>()
    let stopped = false, callback = 0, drawn = -1
    let start: number | undefined

    function stop() {
        stopped = true
        cancelAnimationFrame(callback)
        for (const bitmap of cache.values()) bitmap?.close()
        cache.clear()
    }

    function tick(now: number) {
        const index = start === undefined ? 0 : previewFrameIndex(now - start, preview.durationMs, preview.frames.length)
        const needed = [index, (index + 1) % preview.frames.length, (index + 2) % preview.frames.length]
        for (const [key, bitmap] of cache) {
            if (bitmap && !needed.includes(key)) {
                bitmap.close()
                cache.delete(key)
            }
        }
        // Pending decodes also occupy a slot so a slow or suspended tab cannot queue the whole movie.
        for (const key of needed) {
            if (cache.has(key) || cache.size === 3) continue
            cache.set(key, null)
            createImageBitmap(preview.frames[key]!).then(bitmap => {
                if (stopped) bitmap.close()
                else cache.set(key, bitmap)
            }, error => {
                if (!stopped) {
                    stop()
                    onError(error)
                }
            })
        }
        const frame = cache.get(index)
        if (frame && drawn !== index) {
            context.drawImage(frame, 0, 0)
            drawn = index
            start ??= now
        }
        callback = requestAnimationFrame(tick)
    }
    callback = requestAnimationFrame(tick)
    return stop
}
