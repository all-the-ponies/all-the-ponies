// WebP frame offsets must be even. Transparent pixels also participate in the
// comparison so that a moving sprite clears its old location.
export function changedWebPPixels(current: Uint32Array, width: number, height: number, previous?: Uint32Array) {
    let left = width, top = height, right = -1, bottom = -1
    for (let y = 0; y < height; y++) {
        const row = y * width
        let first = 0
        while (first < width && current[row + first] === (previous?.[row + first] ?? 0)) first++
        if (first === width) continue
        let last = width - 1
        while (last > first && current[row + last] === (previous?.[row + last] ?? 0)) last--
        left = Math.min(left, first)
        right = Math.max(right, last)
        top = Math.min(top, y)
        bottom = y
    }
    if (bottom < 0) return {x: 0, y: 0, width: 1, height: 1, pixels: current.subarray(0, 1)}
    left -= left % 2
    top -= top % 2
    const w = right - left + 1, h = bottom - top + 1
    if (w === width) return {x: left, y: top, width: w, height: h, pixels: current.subarray(top * width, (bottom + 1) * width)}
    const pixels = new Uint32Array(w * h)
    for (let y = top; y <= bottom; y++)
        pixels.set(current.subarray(y * width + left, y * width + right + 1), (y - top) * w)
    return {x: left, y: top, width: w, height: h, pixels}
}
