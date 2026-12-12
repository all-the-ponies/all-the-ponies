import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadActor, type ActorModel, type BoundAnimation } from './animation';
import { disposeGLTF, type AnimationRef, type ModelRef } from './assets';
import { loadAdditionalActor, type AdditionalActor } from './additional';
import { prepareNativeDraw, nativeTransparentSort, nativeUVClock } from './native-materials';
import { hitsModel, nativeEventPlayback, nativeGestures, prepareNativeEyes } from './interactions';
import { createNativeEmitters } from './emitter';
import { drawPoseStrip, lastFrame, visibleBounds } from './pose-strip';
import { prepareWardrobe, type WardrobeProfile } from './wardrobe';
import { loadBoundClip, startNativeClip } from './playback';
import { turntableDegreesPerSecond } from './webp-timing';

export type ViewerState = {
    ready: boolean,
    loading: boolean,
    playing: boolean,
    free: boolean,
    autoRotate: boolean,
    activeAnimation: string,
    error: string,
    wardrobeLoading?: boolean,
    wardrobe?: WardrobeProfile['defaults'],
    pose?: {frame: number, last: number, playing: boolean},
}

/** Created only after Vue mounts; this module performs no work during SSR. */
export function mountViewer(host: HTMLElement, ref: ModelRef, changed: (state: ViewerState) => void,
    photoProgress?: (frame: number) => void) {
    const state: ViewerState = {ready: false, loading: true, playing: false, free: false, autoRotate: false, activeAnimation: '', error: ''}
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(35, 1, .01, 1000)
    const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true})
    renderer.setTransparentSort(nativeTransparentSort(camera))
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
    const canvas = renderer.domElement
    canvas.tabIndex = 0
    host.appendChild(canvas)
    const controls = new OrbitControls(camera, canvas)
    controls.enablePan = false
    // A fixed camera measures pan in viewport percentages, even while the model turns.
    const panCamera = new THREE.OrthographicCamera(-50, 50, 50, -50)
    panCamera.position.z = 1
    const panControls = new OrbitControls(panCamera, canvas)
    panControls.enableRotate = false
    panControls.enableZoom = false
    panControls.touches.ONE = null // End the two-finger pan when one finger lifts.
    for (const control of [controls, panControls]) {
        control.enableDamping = true
        control.dampingFactor = .1
        control.touches.TWO = THREE.TOUCH.DOLLY_PAN
    }
    const viewport = new THREE.Vector2()
    let disposed = false
    let exportSignal: AbortSignal | undefined
    let model: ActorModel | undefined
    let additional: AdditionalActor | undefined
    let wardrobe: ReturnType<typeof prepareWardrobe>
    let wardrobeRequest: Promise<void> | undefined
    let materialClock: ReturnType<typeof nativeUVClock> | undefined
    let eyes: Awaited<ReturnType<typeof prepareNativeEyes>>
    let effects: Awaited<ReturnType<typeof createNativeEmitters>> | undefined
    let mixer: THREE.AnimationMixer | undefined
    let rest: {object: THREE.Object3D, position: THREE.Vector3, quaternion: THREE.Quaternion, scale: THREE.Vector3}[] = []
    let initial: {target: THREE.Vector3, radius: number} | undefined
    let frameId = 0
    let lastTime: number | undefined
    let lastOrbitTime: number | undefined
    let lastManeTime: number | undefined
    let finished = false
    let photoUntil = 0
    const modelAbort = new AbortController()
    let animationAbort: AbortController | undefined
    const clips = new Map<string, BoundAnimation>()
    let action: THREE.AnimationAction | undefined
    let selected: AnimationRef | undefined
    let loop = false, cycle = 0
    let eventPlayback: ReturnType<typeof nativeEventPlayback> | undefined
    const gestures = nativeGestures()
    const notify = () => changed({...state})
    const render = () => { if (!disposed && !exportSignal && model) { effects?.render(camera, host.clientHeight); renderer.render(scene, camera) } }

    function cancelFrame() {
        cancelAnimationFrame(frameId)
        frameId = 0
        lastTime = undefined
    }
    function restore() {
        for (const item of rest) {
            item.object.position.copy(item.position)
            item.object.quaternion.copy(item.quaternion)
            item.object.scale.copy(item.scale)
        }
        model?.scene.updateMatrixWorld(true)
        additional?.place()
        eyes?.reset()
    }
    function stop(keepEffects = false) {
        photoUntil = 0
        if (state.pose && !state.pose.playing) lastManeTime = undefined
        animationAbort?.abort()
        animationAbort = undefined
        cancelFrame()
        mixer?.stopAllAction()
        eyes?.useVisibility()
        action = undefined
        restore()
        cycle = 0
        eventPlayback = undefined
        if (!keepEffects) effects?.reset()
        state.playing = false
        state.pose = undefined
        state.loading = !state.ready
        state.activeAnimation = ''
        finished = false
        resume()
    }
    function applyEvents() { if (action) eventPlayback?.update(action.time, cycle) }
    function complete() {
        if (!finished) return
        const short = action!.getClip().duration <= 2
        stop(true)
        if (short) photoUntil = performance.now() + 3000
        notify()
    }
    const ticking = () => state.autoRotate || state.playing || additional?.running() || materialClock?.active || eyes?.active || effects?.active
    function frame(time: number) {
        frameId = 0
        if (disposed || document.hidden) return
        const delta = lastTime === undefined ? 0 : Math.min((time - lastTime) / 1000, .1)
        lastTime = time
        if (state.autoRotate) {
            // Clip changes reset the mixer clock. Keep orbit time independent and
            // feed the same damped rotation as dragging, including its release.
            const seconds = (time - (lastOrbitTime ?? time)) / 1000
            lastOrbitTime = time
            controls.rotateLeft(-THREE.MathUtils.degToRad(turntableDegreesPerSecond) * seconds)
        } else controls.update()
        panControls.update()
        if (state.pose && !state.pose.playing) {
            render()
            if (state.autoRotate) resume()
            return
        }
        effects?.update(delta)
        if (state.playing) {
            mixer!.update(delta)
            applyEvents()
            if (state.pose) photoProgress?.(action!.time * (action!.getClip() as BoundAnimation).nativeFPS)
        }
        // Restore after mixer.update has applied its bindings, not from inside
        // the mixer's finished event, where it is still updating this frame.
        complete()
        additional?.update(delta)
        if (materialClock?.animatedMane) {
            // Seeking or replacing an action resets the mixer clock, not the mane.
            materialClock.update(lastManeTime === undefined ? 0 : Math.min((time - lastManeTime) / 1000, .1))
            lastManeTime = time
        } else {
            materialClock?.update(delta)
        }
        if (eyes?.update(delta) && state.playing) mixer!.update(0)
        render()
        if (ticking()) resume()
        else lastTime = undefined
    }
    function resume() {
        if (!disposed && !exportSignal && state.ready && !document.hidden && !frameId) {
            frameId = requestAnimationFrame(frame)
        }
    }
    function applyPan() {
        const {x: width, y: height} = viewport
        camera.setViewOffset(width, height,
            panControls.target.x * width / 100, -panControls.target.y * height / 100, width, height)
        resume()
    }
    function visibility() {
        if (document.hidden) { cancelFrame(); lastOrbitTime = undefined; lastManeTime = undefined; gestures.clear() }
        else { resume(); render() }
    }
    function fitDistance(radius: number, aspect: number) {
        const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.min(1, aspect))
        return radius / Math.sin(halfFov) * 1.12
    }
    function resize() {
        const width = Math.max(1, host.clientWidth)
        const height = Math.max(1, host.clientHeight)
        viewport.set(width, height)
        renderer.setSize(width, height, false)
        const previousAspect = camera.aspect
        camera.aspect = width / height
        camera.updateProjectionMatrix()
        if (initial && camera.aspect !== previousAspect) {
            const scale = fitDistance(initial.radius, camera.aspect) / fitDistance(initial.radius, previousAspect)
            camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target)
            controls.update()
        }
        render()
    }
    function resetCamera() {
        if (!initial) return
        // Flush pending pan and rotation before restoring the framing.
        for (const control of [controls, panControls]) {
            control.enableDamping = false
            control.update()
            control.enableDamping = true
        }
        panControls.reset()
        const polar = THREE.MathUtils.degToRad(76)
        controls.minPolarAngle = state.free ? 0 : polar
        controls.maxPolarAngle = state.free ? Math.PI : polar
        controls.target.copy(initial.target)
        camera.position.setFromSphericalCoords(fitDistance(initial.radius, camera.aspect), polar,
            THREE.MathUtils.degToRad(-60)).add(controls.target)
        controls.update()
    }
    function setAutoRotate(enabled: boolean) {
        state.autoRotate = enabled
        lastOrbitTime = undefined
        resume()
        notify()
    }
    function reset() {
        state.autoRotate = false
        stop()
        gestures.clear(true)
        state.error = ''
        additional?.restart()
        resetCamera()
        render()
        notify()
    }
    function setFree(free: boolean) {
        gestures.clear(true)
        state.free = free
        if (free) {
            controls.minPolarAngle = 0
            controls.maxPolarAngle = Math.PI
            controls.update()
        } else if (state.pose) {
            controls.minPolarAngle = controls.maxPolarAngle = THREE.MathUtils.degToRad(76)
            controls.update()
        } else {
            stop()
            resetCamera()
        }
        render()
        notify()
    }
    function keydown(event: KeyboardEvent) {
        switch (event.key) {
            case 'ArrowLeft': controls.rotateLeft(-.1); break
            case 'ArrowRight': controls.rotateLeft(.1); break
            case 'ArrowUp': if (state.free) controls.rotateUp(-.1); break
            case 'ArrowDown': if (state.free) controls.rotateUp(.1); break
            default: return
        }
        event.preventDefault()
    }
    function pointerdown(event: PointerEvent) {
        if (!state.ready || disposed || document.hidden) return
        gestures.down(event, controls.enabled && controls.enableRotate)
    }
    function pointermove(event: PointerEvent) {
        if (controls.enabled) gestures.move(event, canvas.clientHeight, controls.rotateSpeed)
    }
    function pointerup(event: PointerEvent) {
        const intent = gestures.up(event, canvas.clientHeight, controls.rotateSpeed,
            state.ready && !disposed && !document.hidden && controls.enabled)
        if (state.pose || !intent || !model || !ref.interactions) return
        if (intent === 'dizzy') {
            const animation = ref.animations.find(item => item.id === ref.interactions!.dizzyAnimation)
            if (animation) void play(animation)
        } else if (hitsModel(model, camera, canvas, event)) {
            let candidates = ref.animations.filter(item => ref.interactions!.clickAnimations.includes(item.id))
            if (candidates.length > 1) candidates = candidates.filter(item => item.id !== state.activeAnimation)
            const animation = candidates[Math.floor(Math.random() * candidates.length)]
            if (animation) void play(animation)
        }
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    controls.addEventListener('change', resume)
    panControls.addEventListener('change', applyPan)
    canvas.addEventListener('keydown', keydown)
    canvas.addEventListener('pointerdown', pointerdown)
    canvas.addEventListener('pointermove', pointermove)
    canvas.addEventListener('pointerup', pointerup)
    canvas.addEventListener('pointercancel', pointerup)
    document.addEventListener('visibilitychange', visibility)
    const onFinished = () => { finished = true }
    const onLoop = (event: {loopDelta: number}) => {
        cycle += event.loopDelta
        // Three dispatches loop before evaluating tracks. Clear blink overrides
        // here, so the new cycle cannot inherit the preceding cycle's eye pose.
        eventPlayback?.reset(cycle)
    }
    function start(clip: BoundAnimation, animation: AnimationRef) {
        selected = animation
        state.loading = false
        state.playing = true
        state.activeAnimation = animation.id
        const playback = startNativeClip(mixer!, clip, eyes, effects, {repeat: loop})
        action = playback.action
        eventPlayback = playback.events
    }
    function seek(time: number) {
        if (!Number.isFinite(time) || time < 0) throw new Error('Invalid animation seek time')
        if (disposed || state.loading || !selected) return
        const clip = clips.get(selected.id)
        if (!clip) return
        if (!state.playing) start(clip, selected)
        if (!state.pose) cycle = loop ? Math.floor(time / clip.duration) : 0
        eventPlayback!.reset(cycle)
        finished = false
        action!.reset().setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1).play()
        action!.time = loop ? time % clip.duration : Math.min(time, clip.duration)
        mixer!.update(0)
        applyEvents()
        additional?.place()
        if (!loop && time >= clip.duration) finished = true
        complete()
        lastTime = undefined
        notify(); render(); resume()
    }
    function pauseForPhoto() {
        if (!action) {
            if (performance.now() >= photoUntil) return false
            const recent = clips.get(selected!.id)!
            seek(lastFrame(recent) / recent.nativeFPS)
        }
        const clip = action!.getClip() as BoundAnimation
        const last = lastFrame(clip)
        const frame = THREE.MathUtils.clamp(Math.floor(action!.time * clip.nativeFPS + 1e-7), 0, last)
        state.pose = {frame, last, playing: false}
        notify()
        return true
    }
    function togglePhotoPlayback() {
        if (state.pose!.playing) return pauseForPhoto()
        action!.setLoop(THREE.LoopRepeat, Infinity)
        state.pose = {...state.pose!, playing: true}
        lastTime = lastManeTime = undefined
        notify()
        resume()
    }
    function selectFrame(frame: number) {
        const clip = action!.getClip() as BoundAnimation
        state.pose = {...state.pose!, frame, playing: false}
        seek(frame / clip.nativeFPS)
    }
    function resumeFromPhoto() {
        action!.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1)
        state.pose = undefined
        lastTime = lastManeTime = undefined
        notify()
        resume()
    }
    function thumbnails(strip: HTMLCanvasElement) {
        drawPoseStrip(strip, renderer, camera, model!, action!.getClip() as BoundAnimation, additional)
    }
    function setLoop(enabled: boolean) {
        loop = enabled
        if (action) seek(action.time)
    }
    async function replay() { if (selected) await play(selected) }

    async function play(animation: AnimationRef) {
        if (!model || disposed) return
        stop()
        const abort = new AbortController()
        animationAbort = abort
        state.error = ''
        state.loading = true
        notify()
        try {
            const clip = clips.get(animation.id) ?? await loadBoundClip(model, animation, abort.signal, effects)
            if (abort.signal.aborted) return
            clips.set(animation.id, clip)
            start(clip, animation)
            mixer!.update(0)
            applyEvents()
            additional?.place()
            notify()
            render()
            resume()
        } catch (error) {
            if (abort.signal.aborted) return
            stop()
            state.error = error instanceof Error ? error.message : String(error)
            notify()
            render()
        } finally {
            if (animationAbort === abort) animationAbort = undefined
        }
    }

    function releaseModel() {
        effects?.dispose()
        effects = undefined
        eyes = undefined
        wardrobe = undefined
        state.wardrobe = undefined
        materialClock = undefined
        lastManeTime = undefined
        mixer?.removeEventListener('finished', onFinished)
        mixer?.removeEventListener('loop', onLoop)
        if (model) { mixer?.uncacheRoot(model.scene); disposeGLTF(model); scene.remove(model.scene); model = undefined }
        mixer = undefined
        clips.clear()
        rest = []
    }
    function dispose() {
        if (disposed) return
        disposed = true
        stop()
        modelAbort.abort()
        additional?.dispose()
        releaseModel()
        gestures.clear(true)
        observer.disconnect()
        controls.removeEventListener('change', resume)
        panControls.removeEventListener('change', applyPan)
        controls.dispose()
        panControls.dispose()
        canvas.removeEventListener('keydown', keydown)
        canvas.removeEventListener('pointerdown', pointerdown)
        canvas.removeEventListener('pointermove', pointermove)
        canvas.removeEventListener('pointerup', pointerup)
        canvas.removeEventListener('pointercancel', pointerup)
        document.removeEventListener('visibilitychange', visibility)
        renderer.dispose()
        renderer.forceContextLoss()
        canvas.remove()
    }
    function snapshot() {
        return {
            ...state, disposed, cachedAnimations: clips.size, time: action?.time ?? 0, loop, cycle,
            ...(additional ? { additional: additional.snapshot() } : {}),
            ...(materialClock?.active ? { nativeMaterial: materialClock.snapshot() } : {}),
            ...(eyes ? {eyes: eyes.snapshot()} : {}),
            ...(effects ? {effects: effects.snapshot()} : {}),
            spins: gestures.spins,
            polar: controls.getPolarAngle(), azimuth: controls.getAzimuthalAngle(), distance: controls.getDistance(),
            position: camera.position.toArray(), target: controls.target.toArray(),
            atRest: rest.every(item => item.object.position.distanceTo(item.position) < 1e-7
                && 1 - Math.abs(item.object.quaternion.dot(item.quaternion)) < 1e-7
                && item.object.scale.distanceTo(item.scale) < 1e-7),
        }
    }
    // Prepare the optional bundle while the existing model keeps rendering.
    // Both paths use the same material, interaction and animation setup.
    async function installModel(wardrobeBundle = false) {
        let preparing: ActorModel | undefined
        let preparingEffects: Awaited<ReturnType<typeof createNativeEmitters>> | undefined
        try {
            const loaded = await loadActor(wardrobeBundle ? ref.wardrobe! : ref, modelAbort.signal)
            preparing = loaded
            const nativeEyes = await prepareNativeEyes(loaded, modelAbort.signal)
            const nativeWardrobe = wardrobeBundle ? prepareWardrobe(loaded) : undefined
            if (wardrobeBundle && !nativeWardrobe) throw new Error('Wardrobe data is absent')
            prepareNativeDraw(loaded)
            const clock = nativeUVClock(loaded)
            const joints = loaded.joints.map(object => ({
                object, position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(),
            }))
            preparingEffects = await createNativeEmitters(loaded, scene, camera, ref.princessReward)
            modelAbort.signal.throwIfAborted()
            if (wardrobeBundle) {
                stop()
                additional?.rebindParent(loaded)
                releaseModel()
                selected = undefined
                gestures.clear(true)
            }
            model = loaded
            preparing = undefined
            eyes = nativeEyes
            wardrobe = nativeWardrobe
            state.wardrobe = wardrobe?.snapshot()
            effects = preparingEffects
            preparingEffects = undefined
            materialClock = clock
            rest = joints
            scene.add(model.scene)
            mixer = new THREE.AnimationMixer(model.scene)
            mixer.addEventListener('finished', onFinished)
            mixer.addEventListener('loop', onLoop)
            if (!wardrobeBundle && ref.additionalActor) {
                additional = await loadAdditionalActor(ref.additionalActor, model, modelAbort.signal,
                    () => { if (state.ready) { resume(); render() } },
                    error => {
                        if (disposed) return
                        stop()
                        state.error = error instanceof Error ? error.message : String(error)
                        notify()
                        render()
                    })
                if (disposed) { additional.dispose(); return }
                scene.add(additional.group)
            }
            if (!wardrobeBundle) {
                const box = visibleBounds(model.scene)
                if (additional) box.union(visibleBounds(additional.group))
                const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, .001)
                initial = {target: box.getCenter(new THREE.Vector3()), radius}
                camera.near = radius / 1000
                camera.far = radius * 1000
                camera.updateProjectionMatrix()
                controls.minDistance = radius * .5
                controls.maxDistance = radius * 12
                resetCamera()
            }
            state.ready = true
            state.loading = false
            state.error = ''
            notify()
            render()
            resume()
        } catch (error) {
            if (!wardrobeBundle) { additional?.dispose(); releaseModel() }
            if (disposed || modelAbort.signal.aborted) return
            if (!wardrobeBundle) state.loading = false
            state.error = error instanceof Error ? error.message : String(error)
            notify()
        } finally {
            preparingEffects?.dispose()
            if (preparing) disposeGLTF(preparing)
        }
    }
    async function openWardrobe() {
        if (disposed || !state.ready || !ref.wardrobe || wardrobe) return
        if (wardrobeRequest) return wardrobeRequest
        state.wardrobeLoading = true
        notify()
        wardrobeRequest = installModel(true).finally(() => {
            wardrobeRequest = undefined
            state.wardrobeLoading = false
            if (!disposed) notify()
        })
        return wardrobeRequest
    }
    function changeWardrobe(change: (value: NonNullable<typeof wardrobe>) => void) {
        if (disposed || !wardrobe) return
        change(wardrobe)
        state.wardrobe = wardrobe.snapshot()
        render()
        notify()
    }
    resize()
    notify()
    const ready = installModel()
    function capturePNG(receive: BlobCallback) {
        // WebGL may discard the previous frame after compositing.
        render()
        canvas.toBlob(receive, 'image/png')
    }
    async function exportWebP(animations: AnimationRef[], signal: AbortSignal, progress: (done: number, total: number) => void) {
        if (!state.ready || state.loading || state.wardrobeLoading || !model) throw new Error('Model is not ready for export')
        const view = camera.clone()
        const target = controls.target.clone()
        const autoRotate = state.autoRotate
        const displayView = autoRotate || !animations.length ? camera.clone() : camera
        const options = {
            ref, view, target, neutralDistance: fitDistance(initial!.radius, 1), subject: model.scene,
            autoRotate, scene, effects, outfit: wardrobe?.snapshot(), mane: materialClock?.snapshot(),
            companion: additional?.phase(), blink: eyes?.snapshot(),
            display(subject: THREE.Scene, particles: typeof effects, seconds: number, pivot: THREE.Vector3) {
                if (displayView !== camera) {
                    displayView.copy(camera, false)
                    if (!animations.length) displayView.clearViewOffset()
                    displayView.position.sub(target).applyAxisAngle(displayView.up,
                        THREE.MathUtils.degToRad(turntableDegreesPerSecond * seconds)).add(pivot)
                    displayView.lookAt(pivot)
                    displayView.updateMatrixWorld()
                }
                particles?.render(displayView, host.clientHeight)
                renderer.render(subject, displayView)
            },
        }
        const request = AbortSignal.any([signal, modelAbort.signal])
        request.throwIfAborted()
        exportSignal = request
        const releasePet = additional?.holdPose()
        canvas.inert = true
        cancelFrame()
        renderer.setTransparentSort(nativeTransparentSort(displayView))
        function resumeViewer() {
            request.removeEventListener('abort', resumeViewer)
            if (exportSignal !== request) return
            exportSignal = undefined
            releasePet?.()
            canvas.inert = false
            renderer.setTransparentSort(nativeTransparentSort(camera))
            lastOrbitTime = lastManeTime = undefined
            render()
            resume()
        }
        request.addEventListener('abort', resumeViewer, {once: true})
        try {
            const {renderWebP} = await import('./render-webp')
            // The result covers the live canvas until the selection is reopened or downloaded.
            return await renderWebP(options, animations, request, progress)
        } catch (error) {
            resumeViewer()
            throw error
        }
    }
    function downloadSource() {
        if (!model || !state.ready || state.wardrobeLoading) throw new Error('Model is not ready for download')
        const json = model.parser.json
        const owned = new Set<number>(Object.values(wardrobe?.profile.parts ?? {}).flatMap(part => part.meshes))
        const equipped = new Set<number>(Object.values(wardrobe?.snapshot() ?? {}).flatMap(id => wardrobe!.profile.parts[id].meshes))
        // Snapshot the outfit, not whichever eyes/props happen to be visible mid-animation.
        const visible = new Set<number>(json.nodes.flatMap((node: any, index: number) => {
            if (node.mesh === undefined) return []
            const native = node.extras?.atpNativeMeshIndex
            const shown = owned.has(native) ? equipped.has(native)
                : node.extras?.atpDefaultVisible ?? json.scenes[json.scene ?? 0].nodes.includes(index)
            return shown ? [index] : []
        }))
        return {model, visible}
    }
    return {ready, play, seek, setLoop, replay, reset, setAutoRotate, setFree, dispose, snapshot, openWardrobe,
        pauseForPhoto, togglePhotoPlayback, selectFrame, resumeFromPhoto, thumbnails, capturePNG, exportWebP, downloadSource,
        get wardrobe() { return wardrobe?.profile },
        selectPart: (id: string) => changeWardrobe(value => value.selectPart(id)),
    }
}
