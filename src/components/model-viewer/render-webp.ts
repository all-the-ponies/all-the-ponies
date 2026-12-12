import * as THREE from 'three'
import { loadActor, sequenceAnchor } from './animation'
import { AnimatedWebP } from './animated-webp'
import { captureAnimationPreview } from './animation-preview'
import { selectionSeconds } from './download-selection'
import { lastFrame, visibleBounds } from './pose-strip'
import { captureOrbit, captureWindow, fitWebP, includePose, measureAlpha, probeWindow } from './webp-framing'
import { disposeGLTF, type AnimationRef, type ModelRef } from './assets'
import { loadAdditionalActor, type AdditionalActor } from './additional'
import { createNativeEmitters } from './emitter'
import { prepareNativeEyes } from './interactions'
import { prepareNativeDraw, nativeTransparentSort, nativeUVClock } from './native-materials'
import { loadBoundClip, startNativeClip } from './playback'
import { prepareWardrobe, type WardrobeProfile } from './wardrobe'
import { maxWebPSeconds, turntableDegreesPerSecond, turntableSeconds, webpFPS, webpFrameTimes } from './webp-timing'

type Effects = Awaited<ReturnType<typeof createNativeEmitters>>
type Capture = {
    ref: ModelRef, view: THREE.PerspectiveCamera, target: THREE.Vector3, neutralDistance: number, subject: THREE.Object3D, autoRotate: boolean,
    scene: THREE.Scene, effects?: Effects, outfit?: WardrobeProfile['defaults'],
    mane?: {clock: number, offsets: number[]}, companion?: {id: string, time: number},
    blink?: {open: boolean, remaining: number},
    display(scene: THREE.Scene, effects: Effects | undefined, seconds: number, target: THREE.Vector3): void,
}

export async function renderWebP(capture: Capture, animations: AnimationRef[], signal: AbortSignal,
    progress: (done: number, total: number) => void) {
    signal.throwIfAborted()
    const {view, neutralDistance} = capture
    const duration = animations.length ? selectionSeconds(animations) : turntableSeconds
    if (duration <= 0 || Math.round(duration * 1000) > maxWebPSeconds * 1000) throw new Error('Invalid WebP duration')
    const frames = webpFrameTimes(duration)
    const subjectBounds = visibleBounds(capture.subject, true)
    const {direction, target} = captureOrbit(view, capture.target, animations.length ? undefined : subjectBounds)
    const randomChoices: number[] = []
    const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true})
    renderer.setTransparentSort(nativeTransparentSort(view))
    view.clearViewOffset()
    view.aspect = 1
    view.zoom = 1
    view.updateProjectionMatrix()
    let writer: AnimatedWebP | undefined
    const lifetime = new AbortController()
    signal = AbortSignal.any([signal, lifetime.signal])
    const cancel = () => writer?.dispose()
    signal.addEventListener('abort', cancel, {once: true})
    const display = playDuringCapture(capture, animations, target, signal, error => lifetime.abort(error))
    try {
        const envelope = new THREE.Box3()
        // A held pose only changes world bounds when an effect faces the orbiting camera.
        const heldBounds = !animations.length && !capture.effects?.active
            ? capture.ref.additionalActor ? visibleBounds(capture.scene, true) : subjectBounds
            : undefined
        await walkFrames(neutralDistance, scene => {
            includePose(envelope, heldBounds ?? visibleBounds(scene, true), view, target)
        })
        const probe = probeWindow(envelope, neutralDistance)
        if (!envelope.isEmpty()) view.far = Math.max(view.far, probe.distance - envelope.min.z + neutralDistance)
        const window = probe.window
        const gl = renderer.getContext()
        const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array
        const maxSide = Math.min(16383, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), viewport[0]!, viewport[1]!)
        const span = window.getSize(new THREE.Vector2())
        const mask = document.createElement('canvas')
        const context = mask.getContext('2d')!
        setOrbit(probe.distance, 0)
        // Measure the actor alone: a distant companion, prop or particle expands the
        // final picture without spending the actor's 512-pixel detail budget.
        const body = new THREE.Box3()
        includePose(body, subjectBounds, view, target)
        const reference = probeWindow(body, probe.distance)
        const bodySize = reference.window.getSize(new THREE.Vector2())
        setOrbit(reference.distance, 0)
        captureWindow(view, reference.window)
        renderer.setSize(512, 512, false)
        mask.width = mask.height = 512
        renderer.render(capture.subject, view)
        context.drawImage(renderer.domElement, 0, 0)
        const bodyPixels = measureAlpha(context.getImageData(0, 0, 512, 512).data, 512, 512).getSize(new THREE.Vector2())
        const footprint = bodySize.multiply(bodyPixels).multiplyScalar(reference.distance / (512 * probe.distance))
        const subjectPixel = (Math.max(footprint.x, footprint.y) || Math.max(span.x, span.y)) / 512
        const probePixel = Math.max(subjectPixel, span.x / maxSide, span.y / maxSide)
        const probeWidth = Math.max(1, Math.min(maxSide, Math.ceil(span.x / probePixel)))
        const probeHeight = Math.max(1, Math.min(maxSide, Math.ceil(span.y / probePixel)))
        renderer.setSize(probeWidth, probeHeight, false)
        mask.width = probeWidth
        mask.height = probeHeight
        captureWindow(view, window)
        await walkFrames(probe.distance, scene => {
            renderer.render(scene, view)
            // Source-over accumulates the visible alpha of every frame, including
            // translucent materials, shader deformation and camera-facing particles.
            context.drawImage(renderer.domElement, 0, 0)
        })
        const pixels = new THREE.Box2()
        // Read a strip at a time even when the subject travels across a wide field.
        for (let y = 0; y < probeHeight; y += 128) {
            const height = Math.min(128, probeHeight - y)
            const strip = context.getImageData(0, y, probeWidth, height)
            const ink = measureAlpha(strip.data, probeWidth, height)
            pixels.union(ink.translate(new THREE.Vector2(0, y)))
        }
        const fit = fitWebP(pixels, probeWidth, probeHeight, window, subjectPixel, maxSide)
        mask.width = mask.height = 0
        captureWindow(view, fit.window)
        renderer.setSize(fit.width, fit.height, false)
        writer = new AnimatedWebP(fit.width, fit.height)
        const preview = captureAnimationPreview(fit.width, fit.height, Math.round(duration * 1000))
        progress(0, frames.length)
        await walkFrames(probe.distance, async (scene, i) => {
            renderer.render(scene, view)
            await Promise.all([
                writer!.addFrame(renderer.domElement, frames[i]!.delay),
                i % 2 === 0 && preview.capture(renderer.domElement),
            ])
            signal.throwIfAborted()
            progress(i + 1, frames.length)
        })
        return {blob: writer.finish(), preview: preview.preview}
    } finally {
        signal.removeEventListener('abort', cancel)
        lifetime.abort()
        await display
        writer?.dispose()
        renderer.dispose()
        renderer.forceContextLoss()
    }

    function setOrbit(distance: number, seconds: number) {
        view.position.copy(direction)
        if (capture.autoRotate || !animations.length) {
            view.position.applyAxisAngle(view.up, THREE.MathUtils.degToRad(turntableDegreesPerSecond * seconds))
        }
        view.position.multiplyScalar(distance).add(target)
        view.lookAt(target)
        view.updateMatrixWorld()
    }

    async function walkFrames(distance: number, receive: (scene: THREE.Scene, index: number) => void | Promise<void>) {
        signal.throwIfAborted()
        let choice = 0
        const random = () => {
            if (choice === randomChoices.length) randomChoices.push(Math.random())
            return randomChoices[choice++]!
        }
        const playback = animations.length ? await prepareSequence(capture, animations, signal, random) : undefined
        try {
            let lastYield = performance.now()
            for (const [i, frame] of frames.entries()) {
                signal.throwIfAborted()
                setOrbit(distance, frame.seconds)
                if (playback) await playback.sample(frame.seconds, i ? 1 / webpFPS : 0)
                const particles = playback ? playback.effects : capture.effects
                particles?.render(view, 512)
                await receive(playback?.scene ?? capture.scene, i)
                if (performance.now() - lastYield > 32) {
                    await new Promise(resolve => setTimeout(resolve, 0))
                    lastYield = performance.now()
                }
            }
        } finally { playback?.dispose() }
    }
}

// Keep the viewer's original pose available for pixel-density measurement and
// cancellation. Display time is independent of the export's three sampling passes.
async function playDuringCapture(capture: Capture, animations: AnimationRef[], target: THREE.Vector3, signal: AbortSignal,
    fail: (error: unknown) => void) {
    let playback: Awaited<ReturnType<typeof prepareSequence>> | undefined
    let frame = 0
    let pending = Promise.resolve()
    try {
        if (animations.length) {
            playback = await prepareSequence(capture, animations, signal, Math.random, true)
        }
        signal.throwIfAborted()
        const interval = 1000 / 30
        let nextSample = 0
        let last = performance.now(), nextFrame = last, seconds = 0
        function schedule() {
            frame = requestAnimationFrame(now => { pending = tick(now).catch(fail) })
        }
        async function tick(now: number) {
            if (now >= nextFrame) {
                const delta = Math.min((now - last) / 1000, .1)
                seconds += delta
                last = now
                nextFrame = now + interval - (now - nextFrame) % interval
                // Root travel accumulates forward steps, including peaks between screen refreshes.
                if (playback) {
                    const dueSample = Math.floor(seconds * webpFPS)
                    while (nextSample <= dueSample) {
                        await playback.sample(nextSample / webpFPS, nextSample ? 1 / webpFPS : 0)
                        nextSample++
                    }
                }
                if (signal.aborted) return
                capture.display(playback?.scene ?? capture.scene, playback ? playback.effects : capture.effects, seconds, target)
            }
            schedule()
        }
        schedule()
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), {once: true}))
    } catch (error) {
        if (!signal.aborted) fail(error)
    } finally {
        cancelAnimationFrame(frame)
        await pending
        playback?.dispose()
    }
}

// Animation export owns its mixer, native visibility controllers and clocks. The
// frozen turntable above instead renders the exact live pose without ticking it.
async function prepareSequence(capture: Capture, animations: AnimationRef[], signal: AbortSignal, random: () => number, repeat = false) {
    const {ref, outfit} = capture
    const scene = new THREE.Scene()
    const model = await loadActor(outfit ? ref.wardrobe! : ref, signal)
    const mixer = new THREE.AnimationMixer(model.scene)
    let effects: Effects | undefined
    let companion: AdditionalActor | undefined
    function dispose() {
        companion?.dispose()
        effects?.dispose()
        mixer.stopAllAction()
        mixer.uncacheRoot(model.scene)
        disposeGLTF(model)
    }
    try {
        const eyes = await prepareNativeEyes(model, signal, capture.blink, random)
        if (outfit) prepareWardrobe(model, outfit)
        prepareNativeDraw(model)
        const mane = nativeUVClock(model, capture.mane)
        effects = await createNativeEmitters(model, scene, capture.view, ref.princessReward, random)
        const placement = new THREE.Group()
        scene.add(placement)
        placement.add(model.scene)
        const makeAnchor = () => animations.length > 1 && ref.motionRoot !== undefined
            ? sequenceAnchor(model, ref.motionRoot, placement) : undefined
        let anchor = makeAnchor()
        if (ref.additionalActor) {
            companion = await loadAdditionalActor(ref.additionalActor, model, signal, () => {}, error => { throw error }, capture.companion, random)
            placement.add(companion.group)
        }
        let playing: ReturnType<typeof startNativeClip> | undefined
        const clips = repeat ? new Map<string, Awaited<ReturnType<typeof loadBoundClip>>>() : undefined
        let index = 0, start = 0, end = 0
        async function begin() {
            if (playing) {
                if (index === animations.length) {
                    index = 0
                    placement.position.set(0, 0, 0)
                    anchor = makeAnchor()
                    effects!.reset()
                } else if (anchor) {
                    // The last authored pose may fall between two output frames.
                    playing.action.time = lastFrame(playing.clip) / playing.clip.nativeFPS
                    mixer.update(0)
                    anchor.rememberEnd()
                }
                mixer.uncacheClip(playing.clip)
                eyes?.useVisibility()
                eyes?.reset()
                // Native princess rewards outlive their triggering action.
                effects!.finishClip()
            }
            const animation = animations[index++]!
            let clip = clips?.get(animation.id)
            if (!clip) {
                clip = await loadBoundClip(model, animation, signal, effects)
                clips?.set(animation.id, clip)
            }
            playing = startNativeClip(mixer, clip, false, eyes, effects)
            if (anchor) {
                mixer.update(0)
                anchor.beginClip(animation.id, animations[index]?.id)
            }
            start = end
            end += clip.duration
        }
        return {
            scene, effects, dispose,
            async sample(time: number, delta: number) {
                while (!playing || (repeat || index < animations.length) && time >= end - 1e-8) await begin()
                const localTime = Math.max(0, time - start)
                effects!.update(delta)
                playing.action.time = localTime
                mixer.update(0)
                anchor?.advance()
                playing.events.update(localTime)
                await companion?.update(delta)
                if (delta) {
                    mane.update(delta)
                    if (eyes?.update(delta)) mixer.update(0)
                }
            },
        }
    } catch (error) {
        dispose()
        throw error
    }
}
