import * as THREE from 'three'
import { bindAnimation, loadActor, type ActorModel } from './animation'
import { disposeGLTF, loadGLB, type AdditionalActorRef } from './assets'
import { prepareNativeDraw } from './native-materials'

/** One native AdditionalObject actor, with its own rig and animation clock. */
export async function loadAdditionalActor(ref: AdditionalActorRef, parent: ActorModel, signal: AbortSignal,
    wake: () => void, failed: (error: unknown) => void, initial?: {id: string, time: number}, random = Math.random) {
    let root = parent.joints[ref.parentRoot]
    if (!root) throw new Error('Additional actor parent root is absent')
    const model = await loadActor(ref.model, signal)
    let disposed = false
    let request: AbortController | undefined
    let generation = 0
    let active = false
    let finished = false
    let currentId = ''
    let action: THREE.AnimationAction | undefined
    let held: Promise<void> | undefined
    let transitions = 0
    const clips = new Map<string, THREE.AnimationClip>()
    const mixer = new THREE.AnimationMixer(model.scene)
    const group = new THREE.Group()
    group.matrixAutoUpdate = false
    const restMatrix = new THREE.Matrix4().fromArray(ref.transform)
    const restRoot = new THREE.Vector3()
    const point = new THREE.Vector3()
    function parentPosition(target: THREE.Vector3) {
        root!.getWorldPosition(target)
        return parent.scene.worldToLocal(target)
    }
    parentPosition(restRoot)
    function place() {
        parentPosition(point)
        group.matrix.copy(restMatrix)
        // Both points are in the parent GLB's coordinate system.
        // Native attachment placement follows current root X/Z, not Y.
        group.matrix.elements[12] += point.x - restRoot.x
        group.matrix.elements[14] += point.z - restRoot.z
        group.matrixWorldNeedsUpdate = true
    }
    const onFinished = () => { finished = true }
    mixer.addEventListener('finished', onFinished)

    async function start(index: number, time = 0) {
        const token = ++generation
        request?.abort()
        const abort = new AbortController()
        request = abort
        active = false
        finished = false
        const animation = ref.model.animations[index]
        try {
            signal.throwIfAborted()
            let clip = clips.get(animation.sha256)
            if (!clip) {
                const source = await loadGLB(animation, abort.signal)
                try { clip = await bindAnimation(model, source, animation) }
                finally { disposeGLTF(source) }
                if (disposed || abort.signal.aborted || token !== generation) return
                clips.set(animation.sha256, clip)
            }
            // An in-flight GLB can finish while the turntable is rendering a frozen pet.
            if (held) await held
            if (disposed || abort.signal.aborted || token !== generation) return
            signal.throwIfAborted()
            mixer.stopAllAction()
            action = mixer.clipAction(clip).reset().setLoop(THREE.LoopOnce, 1)
            action.clampWhenFinished = true
            action.play()
            action.time = time
            mixer.update(0)
            currentId = animation.id
            transitions++
            active = true
            wake()
        } catch (error) {
            if (!disposed && !abort.signal.aborted && token === generation) throw error
        } finally {
            if (token === generation) request = undefined
        }
    }
    function dispose() {
        if (disposed) return
        disposed = true
        generation++
        active = false
        request?.abort()
        signal.removeEventListener('abort', dispose)
        mixer.removeEventListener('finished', onFinished)
        mixer.stopAllAction()
        mixer.uncacheRoot(model.scene)
        clips.clear()
        group.removeFromParent()
        disposeGLTF(model)
    }
    signal.addEventListener('abort', dispose, { once: true })
    try {
        signal.throwIfAborted()
        prepareNativeDraw(model)
        group.add(model.scene)
        place()
        await start(initial ? ref.model.animations.findIndex(item => item.id === initial.id) : 0, initial?.time)
        signal.throwIfAborted()
    } catch (error) { dispose(); throw error }

    const restart = () => {
        if (!disposed) void start(0).catch(failed)
    }
    return {
        group, dispose, restart,
        holdPose() {
            let resume!: () => void
            held = new Promise<void>(resolve => { resume = resolve })
            return () => { held = undefined; resume() }
        },
        get root() { return root! },
        rebindParent(next: ActorModel) {
            const nextRoot = next.joints[ref.parentRoot]
            if (!nextRoot) throw new Error('Additional actor parent root is absent')
            parent = next
            root = nextRoot
            parentPosition(restRoot)
            place()
        },
        running: () => !disposed && active,
        place,
        phase: () => currentId ? {id: currentId, time: action!.time} : undefined,
        update(delta: number) {
            if (!disposed && active) {
                mixer.update(delta)
                if (finished) {
                    // The entire unfiltered CSV index sequence was validated
                    // by game-data. Never pick from a filtered playable subset.
                    const index = Math.floor(random() * ref.model.animations.length)
                    place()
                    return start(index).catch(failed)
                }
            }
            if (!disposed) place()
        },
        snapshot: () => ({ disposed, active, loading: Boolean(request), currentId, transitions,
            cachedAnimations: clips.size, matrix: group.matrix.toArray() }),
    }
}

export type AdditionalActor = Awaited<ReturnType<typeof loadAdditionalActor>>
