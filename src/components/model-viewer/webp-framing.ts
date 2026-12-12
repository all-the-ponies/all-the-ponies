import {Box2, Box3, MathUtils, Matrix4, PerspectiveCamera, Vector2, Vector3} from 'three'

const toOrbit = new Matrix4()
const orbitBox = new Box3()

export function captureOrbit(view: PerspectiveCamera, rest: Vector3, pose?: Box3) {
    const direction = view.position.clone().sub(rest).normalize()
    const target = pose && !pose.isEmpty() ? pose.getCenter(new Vector3()) : rest
    return {direction, target}
}

/** Accumulate camera-space geometry before choosing a lens distance. This includes
 * poses behind the live camera and objects entirely outside the browser viewport. */
export function includePose(envelope: Box3, worldBox: Box3, view: PerspectiveCamera, pivot: Vector3) {
    if (worldBox.isEmpty()) return
    toOrbit.makeRotationFromQuaternion(view.quaternion).setPosition(pivot).invert()
    envelope.union(orbitBox.copy(worldBox).applyMatrix4(toOrbit))
}

export function probeWindow(envelope: Box3, neutralDistance: number) {
    const distance = Math.max(neutralDistance, envelope.max.z + neutralDistance / 2)
    const window = new Box2()
    const point = new Vector2()
    if (!envelope.isEmpty()) {
        for (const z of [envelope.min.z, envelope.max.z]) {
            for (const x of [envelope.min.x, envelope.max.x]) {
                for (const y of [envelope.min.y, envelope.max.y]) {
                    window.expandByPoint(point.set(x / (distance - z), y / (distance - z)))
                }
            }
        }
    }
    if (window.isEmpty()) window.set(new Vector2(-1, -1), new Vector2(1, 1))
    // Loose space is only for the measuring pass: the mane's vertex shader can
    // displace rendered pixels beyond the CPU skin bounds.
    window.expandByScalar(Math.max(...window.getSize(point).toArray(), .001) / 4)
    return {distance, window}
}

export function captureWindow(view: PerspectiveCamera, window: Box2) {
    const span = 2 * Math.tan(MathUtils.degToRad(view.fov) / 2)
    const size = window.getSize(new Vector2())
    view.setViewOffset(1, 1, .5 + window.min.x / span, .5 - window.max.y / span, size.x / span, size.y / span)
}

export function measureAlpha(data: Uint8ClampedArray, width: number, height: number) {
    const bounds = new Box2()
    for (let y = 0, i = 3; y < height; y++) {
        for (let x = 0; x < width; x++, i += 4) {
            if (!data[i]) continue
            bounds.min.x = Math.min(bounds.min.x, x)
            bounds.min.y = Math.min(bounds.min.y, y)
            bounds.max.x = Math.max(bounds.max.x, x + 1)
            bounds.max.y = Math.max(bounds.max.y, y + 1)
        }
    }
    return bounds
}

export function fitWebP(bounds: Box2, probeWidth: number, probeHeight: number, probe: Box2, subjectPixel: number, maxSide: number) {
    if (bounds.isEmpty()) return {width: 1, height: 1, window: probe}
    const step = probe.getSize(new Vector2()).divide(new Vector2(probeWidth, probeHeight))
    // Keep one probe texel for antialiasing at the final sampling density.
    const window = new Box2(
        new Vector2(probe.min.x + (bounds.min.x - 1) * step.x, probe.max.y - (bounds.max.y + 1) * step.y),
        new Vector2(probe.min.x + (bounds.max.x + 1) * step.x, probe.max.y - (bounds.min.y - 1) * step.y),
    )
    const size = window.getSize(new Vector2())
    const unitsPerPixel = Math.max(subjectPixel, size.x / maxSide, size.y / maxSide)
    const width = Math.min(maxSide, Math.ceil(size.x / unitsPerPixel))
    const height = Math.min(maxSide, Math.ceil(size.y / unitsPerPixel))
    const center = window.getCenter(new Vector2())
    const half = new Vector2(width, height).multiplyScalar(unitsPerPixel / 2)
    window.set(center.clone().sub(half), center.add(half))
    return {width, height, window}
}
