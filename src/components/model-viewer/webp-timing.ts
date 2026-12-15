export const webpFPS = 60
export const maxWebPSeconds = 30
export const turntableDegreesPerSecond = 36
export const turntableSeconds = 360 / turntableDegreesPerSecond

export function webpFrameCount(duration: number) {
    const end = Math.round(duration * 1000)
    const whole = Math.floor(end * webpFPS / 1000)
    return whole + Number(Math.round(whole * 1000 / webpFPS) < end)
}

/** WebP stores integral milliseconds. Round timestamps, then difference them. */
export function webpFrameTimes(duration: number) {
    const end = Math.round(duration * 1000)
    const frames: {seconds: number, delay: number}[] = []
    const count = webpFrameCount(duration)
    for (let frame = 0, start = 0; frame < count; frame++) {
        const next = Math.min(end, Math.round((frame + 1) * 1000 / webpFPS))
        frames.push({seconds: frame / webpFPS, delay: next - start})
        start = next
    }
    return frames
}
