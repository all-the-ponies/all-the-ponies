import { AnimationClip, BooleanKeyframeTrack, Interpolant, Mesh, Object3D, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import type { TypedArray } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { disposeGLTF, loadGLB, type AnimationRef, type AssetRef, type VisibilityCurve } from './assets';
import { nativeEvents, type NativeEvent, type NativeVisibility } from './interactions';

export type BoundAnimation = AnimationClip & {nativeEvents: NativeEvent[], nativeFPS: number, nativeVisibility: NativeVisibility, visibility: VisibilityCurve[]}

const coordinateSystem = 'glTF'

type Rig = {
    version: 1,
    key: string,
    parents: number[],
    jointNodes: number[],
    coordinateSystem: typeof coordinateSystem,
}

function check(value: unknown, message: string): asserts value {
    if (!value) throw new Error(message)
}

function rigMetadata(gltf: GLTF, expected?: Rig): Rig {
    const json = gltf.parser.json
    const rig = json.extras?.atpRig as Rig
    check(rig?.version === 1 && /^[a-f0-9]{64}$/.test(rig.key)
        && rig.coordinateSystem === coordinateSystem, 'Unsupported rig metadata')
    check(Array.isArray(rig.parents) && rig.parents.length > 0
        && Array.isArray(rig.jointNodes) && rig.parents.length === rig.jointNodes.length, 'Invalid rig layout')
    if (expected) check(rig.key === expected.key && rig.parents.length === expected.parents.length, 'Animation rig is incompatible')
    for (let i = 0; i < rig.parents.length; i++) {
        const parent = rig.parents[i]
        const node = rig.jointNodes[i]
        if (expected) check(parent === expected.parents[i] && node === expected.jointNodes[i], 'Animation rig is incompatible')
        else check(Number.isInteger(parent) && parent >= -1 && parent < i
            && Number.isInteger(node) && node > 0 && json.nodes[node], 'Invalid joint index')
        const expectedParent = parent < 0 ? 0 : rig.jointNodes[parent]
        check(json.nodes[expectedParent]?.children?.includes(node), 'Rig hierarchy mismatch')
    }
    return rig
}

export function prepareActor(gltf: GLTF, expectedKey: string) {
    const rig = rigMetadata(gltf)
    check(rig.key === expectedKey, 'Model rig identity mismatch')
    check(gltf.animations.length === 0, 'Static model unexpectedly contains animations')
    const jointOrdinals = new Map(rig.jointNodes.map((node, ordinal) => [node, ordinal]))
    check(jointOrdinals.size === rig.jointNodes.length, 'Duplicate joint nodes')
    const joints: Object3D[] = []
    gltf.scene.traverse(object => {
        const ordinal = jointOrdinals.get(gltf.parser.associations.get(object)?.nodes)
        if (ordinal === undefined) return
        check(!joints[ordinal], 'Ambiguous joint association')
        joints[ordinal] = object
    })
    check(joints.filter(Boolean).length === rig.jointNodes.length, 'Missing model joints')
    return Object.assign(gltf, {rig, joints, jointOrdinals})
}

export type ActorModel = ReturnType<typeof prepareActor>

export async function loadActor(ref: AssetRef, signal: AbortSignal): Promise<ActorModel> {
    const model = await loadGLB(ref, signal)
    try { return prepareActor(model, ref.rigKey) }
    catch (error) { disposeGLTF(model); throw error }
}

// The ordinary trot and walk profiles reuse their shortest moving stop for
// the zero-distance slot. The separate end_0 / end0 clips are not in those slots.
const straightMapRoutes = [
    {start: 'gen_trot_start', loop: 'gen_trot', stops: [
        'gen_trot_end_20', 'gen_trot_end_40', 'gen_trot_end_60', 'gen_trot_end_80',
        'derp_trot_end_0', 'derp_trot_end_20', 'derp_trot_end_40', 'derp_trot_end_60', 'derp_trot_end_80',
    ]},
    {start: 'gen_walk_start', loop: 'gen_walk', stops: [
        'gen_walk_end13', 'gen_walk_end26', 'gen_walk_end39', 'gen_walk_end52',
    ]},
    {start: 'gen_fly_start', loop: 'gen_flying', stops: [
        'gen_flying_end_0', 'gen_flying_end_20', 'gen_flying_end_40', 'gen_flying_end_60', 'gen_flying_end_80',
        'derp_flying_end_0', 'derp_flying_end_20', 'derp_flying_end_40', 'derp_flying_end_60', 'derp_flying_end_80',
    ]},
    {start: 'granny_walk_start', loop: 'granny_walk', stops: [
        'granny_walk_end_0', 'granny_walk_end_18', 'granny_walk_end_36',
    ]},
]

function straightMapTransition(from: string | undefined, to: string | undefined) {
    return to !== undefined && straightMapRoutes.some(route =>
        (from === route.start || from === route.loop) && (to === route.loop || route.stops.includes(to)))
}

// Only the ground position is shared between independently authored clips.
export function sequenceAnchor(model: ActorModel, ordinal: number, placement: Object3D) {
    const root = model.joints[ordinal]
    check(root, 'Unresolved native motion root')
    const point = new Vector3()
    let previousEnd: Vector3 | undefined
    let previousId: string | undefined
    let forwardZ: number | undefined
    const advance = () => {
        if (forwardZ === undefined) return
        // Consume forward steps along the straight route, keeping lateral motion and height.
        root.getWorldPosition(point)
        if (point.z < forwardZ) placement.position.z += forwardZ - point.z
        else forwardZ = point.z
    }
    return {
        advance,
        rememberEnd() {
            advance()
            previousEnd = root.getWorldPosition(previousEnd ?? new Vector3())
        },
        beginClip(id: string, nextId?: string) {
            root.getWorldPosition(point)
            if (previousEnd) {
                placement.position.x += previousEnd.x - point.x
                placement.position.z += previousEnd.z - point.z
            }
            const route = id === 'gen_fly_start' || straightMapTransition(previousId, id) || straightMapTransition(id, nextId)
            forwardZ = route ? (previousEnd?.z ?? point.z) : undefined
            previousId = id
        },
    }
}

/** v1 retains packed quaternion lengths: normalizing each key before NLERP
 * changes the native result. Interpolate model-space poses, then derive locals.
 * All tracks in one bound clip share this work for a given mixer time. */
async function nativeSampler(animation: GLTF, parents: number[], frameCount: number, fps: number) {
    const json = animation.parser.json
    const metadata = json.extras.atpClip.nativeSampling
    if (metadata === undefined) return undefined
    check(metadata?.version === 2, 'Unsupported native sampling profile')
    const count = frameCount * parents.length
    async function values(index: unknown, width: number, type: string) {
        check(Number.isInteger(index) && (index as number) >= 0, 'Invalid native sampling accessor')
        const definition = json.accessors[index as number]
        check(definition?.componentType === 5126 && definition.type === type
            && definition.count === count && !definition.normalized && !definition.sparse, 'Invalid native sampling layout')
        const attribute = await animation.parser.getDependency('accessor', index as number)
        check(attribute?.count === count && attribute.itemSize === width, 'Invalid loaded native sampling layout')
        const result = new Float32Array(count * width)
        for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) {
            const value = attribute.getComponent(i, k)
            check(Number.isFinite(value), 'Non-finite native sampling value')
            result[i * width + k] = value
        }
        return result
    }
    const translations = await values(metadata.translations, 3, 'VEC3')
    const rotations = await values(metadata.rotations, 4, 'VEC4')
    for (let i = 0; i < rotations.length; i += 4) {
        check(rotations[i] !== 0 || rotations[i + 1] !== 0 || rotations[i + 2] !== 0 || rotations[i + 3] !== 0, 'Degenerate native sampling quaternion')
    }
    const positions = parents.map(() => new Vector3())
    const quaternions = parents.map(() => new Quaternion())
    const localPositions = new Float64Array(parents.length * 3)
    const localRotations = new Float64Array(parents.length * 4)
    const inverse = new Quaternion(), local = new Quaternion(), point = new Vector3()
    const blended = new Float64Array(4)
    const result = {translation: localPositions, rotation: localRotations}
    let previousTime = NaN
    return (time: number) => {
        if (time !== previousTime) {
            previousTime = time
            // Preserve the existing inclusive clip duration and held final frame.
            const frame = Math.max(0, Math.min(time * fps, frameCount - 1))
            const first = Math.floor(frame), next = Math.min(first + 1, frameCount - 1), phase = frame - first
            for (let bone = 0; bone < parents.length; bone++) {
                const a = (first * parents.length + bone), b = (next * parents.length + bone)
                const p = positions[bone], q = quaternions[bone]
                p.fromArray(translations, a * 3)
                point.fromArray(translations, b * 3)
                p.lerp(point, phase)
                let dot = 0
                for (let k = 0; k < 4; k++) dot += rotations[a * 4 + k] * rotations[b * 4 + k]
                const sign = dot < 0 ? -1 : 1
                for (let k = 0; k < 4; k++)
                    blended[k] = (1 - phase) * rotations[a * 4 + k] + phase * sign * rotations[b * 4 + k]
                q.fromArray(blended).normalize()
            }
            for (let bone = 0; bone < parents.length; bone++) {
                const parent = parents[bone]
                if (parent < 0) {
                    positions[bone].toArray(localPositions, bone * 3)
                    quaternions[bone].toArray(localRotations, bone * 4)
                } else {
                    inverse.copy(quaternions[parent]).conjugate()
                    point.copy(positions[bone]).sub(positions[parent]).applyQuaternion(inverse).toArray(localPositions, bone * 3)
                    local.multiplyQuaternions(inverse, quaternions[bone]).toArray(localRotations, bone * 4)
                }
            }
        }
        return result
    }
}

class NativeInterpolant extends Interpolant {
    constructor(times: TypedArray, values: TypedArray, size: number, result: TypedArray | undefined,
        private sample: NonNullable<Awaited<ReturnType<typeof nativeSampler>>>,
        private bone: number, private path: 'translation' | 'rotation') {
        super(times, values, size, result)
    }
    evaluate(time: number) {
        const values = this.sample(time)[this.path]
        for (let k = 0; k < this.valueSize; k++) this.resultBuffer[k] = values[this.bone * this.valueSize + k]
        return this.resultBuffer
    }
    interpolate_(_index: number, _start: number, time: number, _end: number) { return this.evaluate(time) }
}

/** Native frame/fps boundaries must not be rounded to Float32 (e.g. 1/15).
 * These tracks are runtime-only; glTF keeps its standard skeletal channels. */
export class VisibilityTrack extends BooleanKeyframeTrack {}
Object.assign(VisibilityTrack.prototype, {TimeBufferType: Float64Array})

function visibilityTracks(model: GLTF, curves: VisibilityCurve[]) {
    const targets = new Set<number>()
    const resolved = new Set<string>()
    const groups = model.parser.json.extras?.atpInteractions?.eyes ?? {}
    const eyeMeshes = new Set<number>(Object.values(groups).flat() as number[])
    for (const curve of curves) {
        check(typeof curve.meshName === 'string' && curve.meshName.length > 0
            && Array.isArray(curve.times) && Array.isArray(curve.values) && curve.times.length > 0
            && curve.times.length === curve.values.length && curve.times[0] === 0
            && curve.times.every((time, i) => Number.isFinite(time) && (i === 0 || time > curve.times[i - 1]))
            && curve.values.every(value => typeof value === 'boolean'), 'Invalid visibility curve')
    }
    const curvesByName = new Map(curves.map(curve => [curve.meshName, curve]))
    const tracks: VisibilityTrack[] = []
    const states = new Map<number, {key: number, blink?: {key: number, visible: boolean}}>()
    if (curves.length) model.scene.traverse(mesh => {
        if (!(mesh instanceof Mesh)) return
        const node = model.parser.json.nodes[model.parser.associations.get(mesh)?.nodes]
        const index = node?.extras?.atpNativeMeshIndex
        const curve = curvesByName.get(model.parser.json.meshes?.[node?.mesh]?.name)
        if (!curve) return
        targets.add(index)
        resolved.add(curve.meshName)
        const track = new VisibilityTrack(`${mesh.uuid}.visible`, curve.times, curve.values)
        tracks.push(track)
        // Ordinary props use Three's discrete interpolant unchanged. Only eye
        // meshes need the procedural blink override.
        if (!eyeMeshes.has(index)) return
        const state: {key: number, blink?: {key: number, visible: boolean}} = {key: 0}
        states.set(index, state)
        const create = track.InterpolantFactoryMethodDiscrete.bind(track)
        Object.assign(track, {createInterpolant(result?: Parameters<typeof create>[0]) {
            const interpolant = create(result)
            const evaluate = interpolant.evaluate.bind(interpolant)
            interpolant.evaluate = (time: number) => {
                const value = evaluate(time)
                let low = 0, high = track.times.length
                while (low + 1 < high) {
                    const middle = (low + high) >>> 1
                    if (track.times[middle] <= time) low = middle
                    else high = middle
                }
                state.key = low
                if (state.blink?.key !== low) state.blink = undefined
                value[0] = state.blink ? state.blink.visible : track.values[low]
                return value
            }
            return interpolant
        }})
    })
    check(resolved.size === curvesByName.size, 'Unresolved visibility track target')
    const controller: NativeVisibility = {
        owns(index) { return targets.has(index) },
        blink(index, visible) { const state = states.get(index); if (state) state.blink = {key: state.key, visible} },
        reset() { for (const state of states.values()) state.blink = undefined },
    }
    return {tracks, controller, curves}
}

/** Bind by verified node indices, never bone names or bone count alone. */
export async function bindAnimation(model: ActorModel, animation: GLTF, ref: AnimationRef, allowNativeEvents = false): Promise<BoundAnimation> {
    const targetRig = model.rig
    rigMetadata(animation, targetRig)
    const json = animation.parser.json
    check(json.animations?.length === 1 && animation.animations.length === 1, 'Expected one independent animation')
    const metadata = json.extras?.atpClip
    check(Number.isInteger(metadata?.frameCount) && metadata.frameCount > 0
        && Number.isFinite(metadata.fps) && metadata.fps > 0, 'Invalid animation metadata')
    const binding = ref.eventBinding
    check(metadata.events === undefined && metadata.eventProfile === undefined, 'Embedded animation events are no longer supported')
    if (binding !== undefined) check(allowNativeEvents, 'Animation events are not supported by this viewer')
    const events = nativeEvents(model, binding?.events ?? [], metadata.frameCount, allowNativeEvents)
    check(Math.abs(metadata.frameCount / metadata.fps - ref.duration) < 1e-4
        && Math.abs(metadata.duration - ref.duration) < 1e-4, 'Native animation timing mismatch')
    const source = animation.animations[0]
    const definition = json.animations[0]
    const seen = new Set<string>()
    const checkedTimes = new Set<Float32Array>()
    check(source.tracks.length === definition.channels.length
        && source.tracks.length === targetRig.parents.length * 2, 'Animation track layout mismatch')
    const tracks = []
    const sample = await nativeSampler(animation, targetRig.parents, metadata.frameCount, metadata.fps)
    for (let index = 0; index < definition.channels.length; index++) {
        const channel = definition.channels[index]
        const sampler = definition.samplers[channel.sampler]
        const targetIndex = channel.target.node
        const path = channel.target.path
        const bone = model.jointOrdinals.get(targetIndex)
        check(bone !== undefined && (path === 'translation' || path === 'rotation')
            && sampler?.interpolation === 'STEP', 'Unsupported animation channel')
        const key = `${targetIndex}:${path}`
        check(!seen.has(key), 'Duplicate animation channel')
        seen.add(key)
        const sourceNode = await animation.parser.getDependency('node', targetIndex)
        check(animation.parser.associations.get(sourceNode)?.nodes === targetIndex, 'Animation target association mismatch')
        const property = path === 'translation' ? 'position' : 'quaternion'
        const track = source.tracks[index]
        // GLTFLoader emits these non-morph tracks in channel order. Verify its
        // output before replacing names with the destination object's UUID.
        check(track.name === `${sourceNode.name || sourceNode.uuid}.${property}`
            && track.getValueSize() === (path === 'translation' ? 3 : 4), 'Loader channel order mismatch')
        check(track.times.length === json.accessors[sampler.input]?.count
            && track.values.length / track.getValueSize() === json.accessors[sampler.output]?.count, 'Animation accessor mismatch')
        if (!checkedTimes.has(track.times)) {
            check(track.times.length === metadata.frameCount + 1
                && track.times.every((time, frame) => Math.abs(time - frame / metadata.fps) < 1e-4), 'Native animation sample timing mismatch')
            checkedTimes.add(track.times)
        }
        // Binding changes the target and interpolant. The glTF keyframes stay read-only.
        const Track = path === 'translation' ? VectorKeyframeTrack : QuaternionKeyframeTrack
        const bound = new Track(`${model.joints[bone].uuid}.${property}`, track.times, track.values, track.getInterpolation())
        if (sample) {
            Object.assign(bound, {createInterpolant: (result?: TypedArray) =>
                new NativeInterpolant(bound.times, bound.values, bound.getValueSize(), result, sample, bone, path)})
        }
        tracks.push(bound)
    }
    check(Math.abs(source.duration - ref.duration) < 1e-4, 'Animation duration mismatch')
    const visibility = visibilityTracks(model, binding?.visibility ?? [])
    tracks.push(...visibility.tracks)
    return Object.assign(new AnimationClip(ref.name, metadata.frameCount / metadata.fps, tracks), {
        nativeEvents: events, nativeFPS: metadata.fps, nativeVisibility: visibility.controller,
        visibility: visibility.curves,
    })
}
