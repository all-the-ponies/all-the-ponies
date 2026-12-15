import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { bindAnimation as bindNativeAnimation, prepareActor } from '../../src/components/model-viewer/animation'
import { nativeTransparentSort, nativeUVClock } from '../../src/components/model-viewer/native-materials'
import { lastFrame, visibleBounds } from '../../src/components/model-viewer/pose-strip'
import { prepareWardrobe } from '../../src/components/model-viewer/wardrobe'
import { nativeEventPlayback, nativeGestures, prepareNativeEyes as prepareEyes } from '../../src/components/model-viewer/interactions'

// Execute the actual runtime and attachment bodies with real Three.js math and
// AnimationMixer. Only browser, asset I/O and metadata boundaries are replaced;
// this is a lifecycle test, not a WebGL or native-format validation test.
function sourceModule(filename: string, imports: Record<string, unknown>) {
    const url = new URL(`../../src/components/model-viewer/${filename}`, import.meta.url)
    const source = ts.createSourceFile(filename, readFileSync(url, 'utf8'), ts.ScriptTarget.ES2022, true)
    const body = ts.factory.updateSourceFile(source, source.statements.filter(statement => !ts.isImportDeclaration(statement)))
    const code = ts.transpileModule(ts.createPrinter().printFile(body), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    const exports: Record<string, any> = {}
    runInNewContext(code, { exports, AbortController, console, Math, ...imports }, { filename })
    return exports
}

function model(name: string) {
    const scene = new THREE.Group()
    const bone = new THREE.Bone()
    bone.name = `${name}-root`
    scene.add(bone, new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    return { name, scene, bone, scenes: [scene], animations: [] }
}

function fixture(mode: 'normal' | 'static' | 'pending-child' | 'pending-pet-clip' | 'eventful' | 'pending-effects' | 'visibility' | 'overlap' | 'wardrobe' | 'pending-wardrobe' | 'failed-wardrobe' | 'mane' = 'normal', holdAnimation = false, duration = 1) {
    const parent = model('parent')
    const child = model('child')
    const clothing = model('wardrobe')
    if (mode === 'mane') {
        const material = new THREE.MeshBasicMaterial({map: new THREE.Texture()})
        material.map!.offset.y = .528
        material.userData.atpNativeMane = 1
        material.userData.atpNativeUVClock = {version: 1, initial: 1, speed: .5, min: -2, max: 2}
        const shape = new THREE.BoxGeometry()
        const count = shape.attributes.position.count * 4
        const joints = new THREE.Uint16BufferAttribute(new Uint16Array(count), 4)
        const weights = new THREE.Float32BufferAttribute(new Float32Array(count).fill(.25), 4)
        shape.setAttribute('skinIndex', joints)
        shape.setAttribute('skinWeight', weights)
        shape.setAttribute('_native_joints', joints)
        shape.setAttribute('_native_weights', weights)
        const mesh = new THREE.SkinnedMesh(shape, material)
        mesh.bind(new THREE.Skeleton([parent.bone]))
        parent.scene.add(mesh)
    }
    clothing.bone.position.set(1, 4, 2)
    const outfit = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    clothing.scene.add(outfit)
    const clothingMeshes = clothing.scene.children.filter(object => object instanceof THREE.Mesh)
    Object.assign(clothing, {parser: {
        json: {nodes: clothingMeshes.map((_, index) => ({extras: {atpNativeMeshIndex: index}})), extras: {atpWardrobe: {
            version: 1, defaults: {Body: 'body', Mane: 'mane', Tail: 'tail'},
            sets: {normal: {Body: 'body', Mane: 'mane', Tail: 'tail'}, outfit: {Body: 'outfit'}},
            parts: {body: {slot: 'Body', meshes: [0]}, outfit: {slot: 'Body', meshes: [1]},
                mane: {slot: 'Mane', meshes: []}, tail: {slot: 'Tail', meshes: []}},
        }}},
        associations: new Map(clothingMeshes.map((mesh, index) => [mesh, {nodes: index}])),
    }})
    let wardrobeRequested = 0
    let completeAnimation: (() => void) | undefined
    const prop = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    prop.visible = false
    parent.scene.add(prop)
    let nativeSource: any
    if (mode === 'overlap') {
        const body = parent.scene.children.find(object => object instanceof THREE.Mesh)!
        const rig = {version: 1, key: 'a'.repeat(64), parents: [-1], jointNodes: [1], coordinateSystem: 'glTF'}
        const json = {nodes: [{children: [1, 2]}, {}, {name: 'NativeMesh_0', mesh: 0, extras: {atpNativeMeshIndex: 0, atpDefaultVisible: true}},
            {name: 'NativeMesh_1', mesh: 1, extras: {atpNativeMeshIndex: 1, atpDefaultVisible: false}}], meshes: [{name: 'eye_open'}, {name: 'eye_closed'}], scenes: [{nodes: [0]}],
            extras: {atpRig: rig, atpInteractions: {version: 1, hiddenNodes: [3], subObjects: [0, 1], blink: true, eyes: {Open: [0], Closed: [1]}, effects: {stars: {}}}}}
        Object.assign(parent, {parser: {json, associations: new Map<THREE.Object3D, {nodes: number}>([[parent.scene, {nodes: 0}], [parent.bone, {nodes: 1}], [body, {nodes: 2}], [prop, {nodes: 3}]]),
            getDependency: async (_: string, index: number) => [parent.scene, parent.bone, body, prop][index]}})
        const bone = new THREE.Bone(); bone.name = 'source_root'
        const sourceScene = new THREE.Group(); sourceScene.add(bone)
        const times = Array.from({length: 31}, (_, i) => i / 30)
        const tracks = [new THREE.VectorKeyframeTrack('source_root.position', times, times.flatMap(() => [0, 0, 0]), THREE.InterpolateDiscrete),
            new THREE.QuaternionKeyframeTrack('source_root.quaternion', times, times.flatMap(() => [0, 0, 0, 1]), THREE.InterpolateDiscrete)]
        nativeSource = {name: 'native-source', scene: sourceScene, animations: [new THREE.AnimationClip('overlap', 1, tracks)], parser: {
            json: {nodes: [{children: [1]}, {}], accessors: [{count: 31}, {count: 31}],
                extras: {atpRig: rig, atpClip: {frameCount: 30, fps: 30, duration: 1}},
                animations: [{channels: ['translation', 'rotation'].map(path => ({sampler: 0, target: {node: 1, path}})), samplers: [{input: 0, output: 1, interpolation: 'STEP'}]}]},
            associations: new Map([[bone, {nodes: 1}]]), getDependency: async () => bone,
        }}
    }
    parent.bone.position.set(1, 4, 2)
    const disposed: string[] = []
    const frames = new Map<number, FrameRequestCallback>()
    const listeners = new Map<string, () => void>()
    const changes: any[] = []
    const renders: { parent: number[], childMatrix?: number[] }[] = []
    let frameId = 0
    let childRequested = false
    let childAborted = false
    const eventLog: any[] = []
    let effectRequested = false, effectsDisposed = 0, effectAge = -1
    let completeEffects!: () => void
    let expression = 'Open'
    const effectController = {
        get active() { return effectAge >= 0 && effectAge < 2 },
        trigger(name: string, elapsed: number) { eventLog.push({name, elapsed}); effectAge = 0 },
        update(delta: number) { if (effectAge >= 0) effectAge += delta },
        render() {}, reset() { effectAge = -1 }, dispose() { effectsDisposed++ }, snapshot() { return {effectAge} },
    }
    const document = {
        hidden: false,
        addEventListener(name: string, listener: () => void) { listeners.set(name, listener) },
        removeEventListener(name: string) { listeners.delete(name) },
    }
    let keydown!: (event: KeyboardEvent) => void
    const canvas = {tabIndex: 0, style: {}, clientWidth: 400, clientHeight: 300, getRootNode: () => document, ownerDocument: document,
        addEventListener(name: string, handler: typeof keydown) { if (name === 'keydown') keydown = handler },
        removeEventListener() {}, remove() {}}
    class Renderer {
        domElement = canvas
        setPixelRatio() {}
        setTransparentSort() {}
        setSize(width: number, height: number) { canvas.clientWidth = width; canvas.clientHeight = height }
        render() {
            renders.push({ parent: parent.bone.position.toArray(), childMatrix: child.scene.parent?.matrix.toArray() })
        }
        dispose() {}
        forceContextLoss() {}
    }
    let controls!: OrbitControls
    let panControls!: OrbitControls
    class Controls extends OrbitControls {
        constructor(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, element: HTMLElement) {
            super(camera, element)
            if (camera instanceof THREE.OrthographicCamera) panControls = this
            else controls = this
        }
    }
    const animation = { id: 'move', name: 'Move', duration: 1, sha256: 'parent-animation' }
    if (mode === 'overlap') Object.assign(animation, {rigKey: 'a'.repeat(64), eventBinding: {version: 2, visibility: [
        {meshName: 'eye_open', times: [0, .5], values: [true, true]},
        {meshName: 'eye_closed', times: [0, .5], values: [true, true]},
    ], events: [
        {frame: 0, type: 'EyeSet', state: 'Closed', enableBlink: true},
        {frame: 0, type: 'Emitter', effect: 'stars'},
        {frame: 3, type: 'Emitter', effect: 'stars'},
    ]}})
    const secondAnimation = {...animation, id: 'other', name: 'Other'}
    const childAnimation = { id: 'idle', name: 'Idle', duration: 1, sha256: 'child-animation' }
    const secondPetClip = {...childAnimation, id: 'fly', sha256: 'pet-fly'}
    const childRef = { rigKey: 'child-rig', animations: mode === 'pending-pet-clip' ? [childAnimation, secondPetClip] : [childAnimation] }
    let finishPetClip!: () => void
    const ref = {
        rigKey: 'parent-rig', animations: [animation, secondAnimation],
        wardrobe: {rigKey: 'parent-rig'},
        additionalActor: mode === 'static' ? undefined : {
            model: childRef, parentRoot: 0, controller: 'native-first-then-random-v1',
            transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1],
        },
    }
    async function loadGLB(asset: unknown, signal: AbortSignal) {
        signal.throwIfAborted()
        if (holdAnimation && asset === secondAnimation) await new Promise<void>(resolve => { completeAnimation = resolve })
        if (asset === secondPetClip) await new Promise<void>(resolve => { finishPetClip = resolve })
        if (asset === ref) return parent
        if (asset === ref.wardrobe) {
            wardrobeRequested++
            if (mode === 'failed-wardrobe') throw new Error('Wardrobe unavailable')
            if (mode === 'pending-wardrobe') return await new Promise((_resolve, reject) =>
                signal.addEventListener('abort', () => reject(signal.reason), {once: true}))
            return clothing
        }
        if (asset === childRef) {
            childRequested = true
            if (mode === 'pending-child') {
                return await new Promise((_resolve, reject) => signal.addEventListener('abort', () => {
                    childAborted = true
                    reject(signal.reason)
                }, { once: true }))
            }
            return child
        }
        return { name: asset === animation ? 'parent-animation' : 'child-animation' }
    }
    const injected = {
        THREE: { ...THREE, WebGLRenderer: Renderer },
        loadGLB,
        disposeGLTF(value: { name: string }) { disposed.push(value.name) },
        async loadActor(asset: unknown, signal: AbortSignal) {
            const value = await loadGLB(asset, signal) as typeof parent
            if (mode === 'overlap' && value === parent) return prepareActor(value as any, 'a'.repeat(64))
            return Object.assign(value, {joints: [value.bone]})
        },
        prepareNativeDraw() {},
        nativeTransparentSort, lastFrame, visibleBounds,
        nativeUVClock,
        nativeEventPlayback, nativeGestures,
        prepareWardrobe,
        async prepareNativeEyes() {
            if (mode === 'overlap') return prepareEyes(parent as any, new AbortController().signal)
            if (mode === 'visibility') return {
                active: false, update() {}, useVisibility() {}, resetPlayback() {},
                set() { throw new Error('SubObject must be played only by its track') },
                reset() { prop.visible = false }, snapshot() { return {propVisible: prop.visible} },
            }
            return mode !== 'eventful' ? undefined : {
            active: true, update() {}, useVisibility() {}, resetPlayback() { expression = 'Open' }, set(event: any) { expression = event.state; eventLog.push(event) },
            reset() { expression = 'Open' }, snapshot() { return {expression} },
        } },
        async createNativeEmitters() {
            effectRequested = true
            if (mode === 'pending-effects') await new Promise<void>(resolve => { completeEffects = resolve })
            return effectController
        },
        async bindAnimation(value: typeof parent, _source: unknown, selected: typeof animation) {
            if (mode === 'overlap' && value === parent) return bindNativeAnimation(parent as any, nativeSource, selected as any, true)
            const track = new THREE.VectorKeyframeTrack(`${value.bone.uuid}.position`, [0, 1],
                value !== child ? [3, 9, 5, 3, 9, 5] : [0, 0, 0, 1, 0, 0], THREE.InterpolateLinear)
            const tracks: THREE.KeyframeTrack[] = [track]
            if (mode === 'visibility' && value === parent) tracks.push(new THREE.BooleanKeyframeTrack(`${prop.uuid}.visible`, [0, .5], [selected.id === 'move', selected.id !== 'move']))
            return Object.assign(new THREE.AnimationClip(value === parent ? 'Move' : 'Idle', duration, tracks), {
                nativeFPS: 30, nativeEvents: mode !== 'eventful' || value === child ? [] : [
                    {frame: 0, type: 'EyeSet', state: 'Happy', enableBlink: false},
                    {frame: 1, type: 'EyeSet', state: 'Frown', enableBlink: false},
                    {frame: 2, type: 'Emitter', effect: 'stars'},
                ],
            })
        },
    }
    const playback = sourceModule('playback.ts', {...injected, LoopOnce: THREE.LoopOnce, LoopRepeat: THREE.LoopRepeat})
    const additional = sourceModule('additional.ts', {...injected,
        Math: mode === 'pending-pet-clip' ? Object.assign(Object.create(Math), {random: () => .9}) : Math})
    let pet: ReturnType<typeof additional.loadAdditionalActor>
    const host = { clientWidth: 400, clientHeight: 300, appendChild() {} }
    let onResize!: () => void
    const progress: number[] = []
    const runtime = sourceModule('runtime.ts', {
        ...injected, ...playback, turntableDegreesPerSecond: 36,
        async loadAdditionalActor(...args: unknown[]) { return pet = await additional.loadAdditionalActor(...args) },
        OrbitControls: Controls, document, devicePixelRatio: 1,
        ResizeObserver: class {
            constructor(callback: () => void) { onResize = callback }
            observe() {}
            disconnect() {}
        },
        requestAnimationFrame(callback: FrameRequestCallback) { frames.set(++frameId, callback); return frameId },
        cancelAnimationFrame(id: number) { frames.delete(id) },
    })
    const viewer = runtime.mountViewer(host, ref, (state: unknown) => changes.push(state), (frame: number) => progress.push(frame))
    return {
        progress, get pet() { return pet }, finishPetClip: () => finishPetClip(),
        resize(width: number, height: number) { host.clientWidth = width; host.clientHeight = height; onResize() },
        completeAnimation: () => completeAnimation?.(),
        wardrobeRequested: () => wardrobeRequested, clothing, clothingMeshes,
        viewer, controls, panControls, parent, child, animation, secondAnimation, prop, disposed, frames, changes, renders, listeners,
        childRequested: () => childRequested,
        childAborted: () => childAborted,
        eventLog, effectRequested: () => effectRequested, effectsDisposed: () => effectsDisposed,
        completeEffects: () => completeEffects(),
        key(key: string) { keydown({key, preventDefault() {}} as KeyboardEvent) },
        tick(time: number) {
            assert.equal(frames.size, 1, 'the viewer must own exactly one animation frame')
            const [id, callback] = frames.entries().next().value!
            frames.delete(id)
            callback(time)
        },
        hidden(value: boolean) { document.hidden = value; listeners.get('visibilitychange')!() },
        close() {
            viewer.dispose()
            for (const value of [parent, child, clothing]) value.scene.traverse(object => {
                if (object instanceof THREE.Mesh) { object.geometry.dispose(); (object.material as THREE.Material).dispose() }
            })
        },
    }
}

test('active mane phase advances during action switching, loading and the return to rest', async () => {
    const f = fixture('mane', true)
    try {
        await f.viewer.ready
        const phase = () => f.viewer.snapshot().nativeMaterial.clock
        assert.deepEqual(f.viewer.snapshot().nativeMaterial.offsets, [.528])
        f.tick(100)
        await f.viewer.play(f.animation)
        const pending = f.viewer.play(f.secondAnimation)
        f.tick(140)
        assert.ok(Math.abs(phase() - 1.02) < 1e-8)
        f.completeAnimation()
        await pending
        f.tick(180)
        assert.ok(Math.abs(phase() - 1.04) < 1e-8)
        f.viewer.seek(1)
        assert.equal(f.viewer.snapshot().playing, false)
        f.tick(220)
        assert.ok(Math.abs(phase() - 1.06) < 1e-8)
        f.hidden(true)
        f.hidden(false)
        f.tick(5000)
        assert.ok(Math.abs(phase() - 1.06) < 1e-8)
    } finally { f.close() }
})

test('switching directly out of a paused animation does not advance the mane by the paused time', async () => {
    const f = fixture('mane')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        f.tick(100)
        f.tick(140)
        await f.viewer.togglePlayback()
        const frozen = f.viewer.snapshot().nativeMaterial.clock
        f.tick(4000)
        await f.viewer.play(f.secondAnimation)
        f.tick(4100)
        assert.equal(f.viewer.snapshot().nativeMaterial.clock, frozen)
        f.tick(4140)
        assert.ok(Math.abs(f.viewer.snapshot().nativeMaterial.clock - frozen - .02) < 1e-8)
    } finally { f.close() }
})

test('a companion clip arriving while its pose is held is applied once after release', async () => {
    const f = fixture('pending-pet-clip')
    try {
        await f.viewer.ready
        for (let ms = 0; ms <= 1100; ms += 100) f.tick(ms)
        assert.equal(f.pet.snapshot().loading, true)
        const pose = f.child.bone.position.toArray()
        const resume = f.pet.holdPose()
        f.finishPetClip()
        await new Promise(resolve => setImmediate(resolve))
        assert.deepEqual(f.child.bone.position.toArray(), pose)
        assert.equal(f.pet.snapshot().currentId, 'idle')
        resume()
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(f.pet.snapshot().currentId, 'fly')
        assert.equal(f.pet.snapshot().transitions, 2)
    } finally { f.close() }
})

test('opening view sees the right flank of a forward-facing glTF model', async () => {
    const f = fixture()
    try {
        await f.viewer.ready
        const {position, target} = f.viewer.snapshot()
        const azimuth = Math.atan2(position[0] - target[0], position[2] - target[2])
        assert.ok(Math.abs(azimuth + Math.PI / 3) < 1e-6)
    } finally { f.close() }
})

test('rotating the viewport and resetting both fit the current canvas', async () => {
    const rotated = fixture(), portrait = fixture()
    try {
        portrait.resize(300, 600)
        await Promise.all([rotated.viewer.ready, portrait.viewer.ready])
        const expected = portrait.viewer.snapshot()
        const wide = rotated.viewer.snapshot().distance
        assert.ok(expected.distance > wide)
        rotated.resize(300, 600)
        const resized = rotated.viewer.snapshot()
        rotated.viewer.reset()
        assert.deepEqual(rotated.viewer.snapshot().position, expected.position)
        assert.ok(Math.abs(resized.distance - expected.distance) < 1e-7)
        rotated.resize(400, 300)
        assert.ok(Math.abs(rotated.viewer.snapshot().distance - wide) < 1e-7)
    } finally { rotated.close(); portrait.close() }
})

test('a static preview coasts to a stop and Reset clears both rotation and pan momentum', async () => {
    const f = fixture('static')
    try {
        await f.viewer.ready
        const home = f.viewer.snapshot()
        assert.equal(f.panControls.enablePan, true)
        assert.equal(f.controls.dampingFactor, .1)
        assert.equal(f.panControls.dampingFactor, .1)
        f.controls.rotateLeft(.8)
        const firstStep = Math.abs(f.viewer.snapshot().azimuth - home.azimuth)
        assert.ok(Math.abs(firstStep - .08) < 1e-7)
        f.tick(16)
        const secondStep = Math.abs(f.viewer.snapshot().azimuth - home.azimuth) - firstStep
        assert.ok(secondStep > 0 && secondStep < firstStep)
        for (let step = 2; f.frames.size && step <= 180; step++) f.tick(step * 16)
        assert.equal(f.frames.size, 0)

        f.panControls.pan(45, 12)
        f.controls.rotateLeft(.4)
        f.tick(3000)
        assert.ok(f.panControls.target.lengthSq() > 0)
        f.viewer.reset()
        for (let step = 1; f.frames.size && step <= 5; step++) f.tick(3000 + step * 16)
        assert.equal(f.frames.size, 0)
        assert.deepEqual(f.viewer.snapshot().target, home.target)
        assert.equal(f.panControls.target.lengthSq(), 0)
        assert.ok(Math.abs(f.viewer.snapshot().azimuth - home.azimuth) < 1e-7)
        assert.ok(Math.abs(f.viewer.snapshot().distance - home.distance) < 1e-7)
    } finally { f.close() }
})

test('orbit and zoom keep the model at its panned position in the viewport', async () => {
    const f = fixture('static')
    try {
        await f.viewer.ready
        const camera = f.controls.object as THREE.PerspectiveCamera
        const pivot = f.controls.target.clone()
        let time = 0
        function screenPosition() {
            camera.updateMatrixWorld()
            const {x, y} = pivot.clone().project(camera)
            return new THREE.Vector2(x, y)
        }
        function settle() {
            for (let i = 0; f.frames.size && i < 180; i++) f.tick(time += 16)
            assert.equal(f.frames.size, 0)
        }
        f.viewer.setFree(true)
        f.panControls.pan(80, -40)
        settle()
        const panned = screenPosition()
        assert.ok(panned.x > .35 && panned.y > .2, 'pan moves the model right and up')
        f.controls.rotateLeft(Math.PI / 2)
        f.controls.rotateUp(.4)
        settle()
        assert.ok(screenPosition().distanceTo(panned) < .001, `model center moves from ${panned.toArray()} to ${screenPosition().toArray()} during orbit`)
        f.controls.dollyIn(1.5)
        settle()
        assert.ok(screenPosition().distanceTo(panned) < .001, 'zoom keeps the same screen center')
        f.resize(300, 600)
        assert.ok(screenPosition().distanceTo(panned) < .001, 'resize preserves relative framing')
        f.viewer.reset()
        settle()
        assert.ok(screenPosition().length() < 1e-7, 'Reset recenters the model')
        f.resize(400, 300)
        f.panControls.pan(80, -40)
        f.controls.rotateLeft(Math.PI / 2)
        settle()
        assert.ok(screenPosition().distanceTo(panned) < .001, 'orbiting during pan inertia keeps its screen direction')
    } finally { f.close() }
})

test('parent frame zero moves the additional actor before the first render, following only root X/Z', async () => {
    const f = fixture()
    try {
        await f.viewer.ready
        assert.equal(f.viewer.snapshot().ready, true)
        assert.equal(f.viewer.snapshot().additional.matrix[12], 10)
        await f.viewer.play(f.animation)
        assert.deepEqual(f.parent.bone.position.toArray(), [3, 9, 5])
        // Rest root [1,4,2] -> frame zero [3,9,5], so the child's translation
        // changes by [2,0,3] immediately, without waiting for the next RAF.
        assert.deepEqual(f.renders.at(-1)!.childMatrix!.slice(12, 15), [12, 0, 3])
        f.tick(100)
        assert.deepEqual(f.renders.at(-1)!.childMatrix!.slice(12, 15), [12, 0, 3])
    } finally { f.close() }
    assert.equal(f.frames.size, 0)
})

test('disposing during a child model request aborts it and releases the parent exactly once', async () => {
    const f = fixture('pending-child')
    try {
        for (let attempts = 0; attempts < 100 && !f.childRequested(); attempts++) await Promise.resolve()
        assert.equal(f.childRequested(), true, 'the asynchronous child request must have started')
        f.viewer.dispose()
        await f.viewer.ready
        assert.equal(f.childAborted(), true)
        assert.equal(f.disposed.filter(name => name === 'parent').length, 1)
        assert.equal(f.changes.some(state => state.ready), false)
        assert.equal(f.frames.size, 0)
        assert.equal(f.listeners.size, 0)
    } finally { f.close() }
    assert.equal(f.disposed.filter(name => name === 'parent').length, 1)
})

test('runtime dispatches frame zero and all crossed events, restoring eyes but preserving the finite effect tail', async () => {
    const f = fixture('eventful')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        assert.equal(f.viewer.snapshot().eyes.expression, 'Happy')
        f.tick(0)
        f.tick(100)
        assert.equal(f.viewer.snapshot().eyes.expression, 'Frown')
        assert.equal(f.eventLog.length, 3)
        assert.equal(f.eventLog[2].name, 'stars')
        assert.ok(Math.abs(f.eventLog[2].elapsed - 1 / 30) < 1e-12)
        f.hidden(true)
        const age = f.viewer.snapshot().effects.effectAge
        f.hidden(false); f.tick(5000)
        assert.equal(f.viewer.snapshot().effects.effectAge, age)
        for (let i = 1; i <= 11; i++) f.tick(5000 + i * 100)
        assert.equal(f.viewer.snapshot().playing, false)
        assert.equal(f.viewer.snapshot().atRest, true)
        assert.equal(f.viewer.snapshot().eyes.expression, 'Open')
        assert.ok(f.viewer.snapshot().effects.effectAge >= 0, 'natural completion must not discard active particles')
        f.viewer.reset()
        assert.equal(f.viewer.snapshot().effects.effectAge, -1)
        assert.equal(f.eventLog.length, 3, 'completed events must not replay on reset')
    } finally { f.close() }
    assert.equal(f.effectsDisposed(), 1)
})

test('disposing during effect dependency preparation releases the late result without reviving the viewer', async () => {
    const f = fixture('pending-effects')
    try {
        for (let attempts = 0; attempts < 100 && !f.effectRequested(); attempts++) await Promise.resolve()
        assert.equal(f.effectRequested(), true)
        f.viewer.dispose()
        assert.equal(f.disposed.filter(name => name === 'parent').length, 0, 'pending preparation retains ownership until its dependency finishes')
        f.completeEffects()
        await f.viewer.ready
        assert.equal(f.effectsDisposed(), 1)
        assert.equal(f.disposed.filter(name => name === 'parent').length, 1)
        assert.equal(f.changes.some(state => state.ready), false)
        assert.equal(f.frames.size, 0)
    } finally { f.close() }
})


test('runtime restores props on restart, reset, switch and idle with distinct bindings for the same skeletal SHA', async () => {
    const f = fixture('visibility')
    try {
        await f.viewer.ready
        assert.equal(f.prop.visible, false)
        await f.viewer.play(f.animation)
        assert.equal(f.prop.visible, true)
        await f.viewer.play(f.animation)
        assert.equal(f.prop.visible, true, 'restart must replay frame zero after restoring defaults')
        assert.equal(f.animation.sha256, f.secondAnimation.sha256)
        await f.viewer.play(f.secondAnimation)
        assert.equal(f.prop.visible, false, 'same skeletal bytes must not reuse a different per-model event binding')
        assert.equal(f.viewer.snapshot().cachedAnimations, 2)
        await f.viewer.play(f.animation)
        assert.equal(f.prop.visible, true)
        f.viewer.reset()
        assert.equal(f.prop.visible, false)
        await f.viewer.play(f.animation)
        f.tick(0)
        for (let i = 1; i <= 11; i++) f.tick(i * 100)
        assert.equal(f.viewer.snapshot().playing, false)
        assert.equal(f.prop.visible, false, 'natural completion must restore default visibility')
    } finally { f.close() }
})


test('controller seeks, loops and replays, including after natural completion', async () => {
    const f = fixture('visibility')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        assert.equal(typeof f.viewer.seek, 'function')
        assert.equal(typeof f.viewer.setLoop, 'function')
        assert.equal(typeof f.viewer.replay, 'function')
        f.viewer.seek(.75)
        assert.equal(f.prop.visible, false)
        f.viewer.seek(0)
        assert.equal(f.prop.visible, true)
        f.viewer.setLoop(true)
        f.tick(0)
        for (let i = 1; i <= 23; i++) f.tick(i * 100)
        assert.equal(f.viewer.snapshot().playing, true)
        assert.ok(f.viewer.snapshot().cycle >= 2)
        f.viewer.seek(0)
        assert.equal(f.prop.visible, true)
        f.viewer.setLoop(false)
        for (let i = 24; i <= 35; i++) f.tick(i * 100)
        assert.equal(f.viewer.snapshot().playing, false)
        assert.equal(f.prop.visible, false)
        f.viewer.seek(.25)
        assert.equal(f.viewer.snapshot().playing, true, 'seek must re-enable a finished LoopOnce action')
        assert.equal(f.prop.visible, true)
        f.viewer.seek(1)
        assert.equal(f.viewer.snapshot().playing, false)
        await f.viewer.replay()
        assert.equal(f.viewer.snapshot().playing, true)
        assert.equal(f.prop.visible, true)
        assert.throws(() => f.viewer.seek(NaN), /time/)
        assert.throws(() => f.viewer.seek(-1), /time/)
    } finally { f.close() }
})


test('actual runtime composes overlapping eye tracks, blinking, seeks and loop restoration', async () => {
    const f = fixture('overlap')
    const body = f.parent.scene.children.find(object => object instanceof THREE.Mesh && object !== f.prop)!
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        assert.equal(f.viewer.snapshot().error, '')
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
        f.tick(0) // native first blink tick updates expression via track only
        assert.deepEqual([body.visible, f.prop.visible], [false, true])
        const phase = f.viewer.snapshot().eyes.remaining
        f.viewer.seek(0)
        assert.equal(f.viewer.snapshot().eyes.remaining, phase, 'seek retains native blink timer/phase')
        assert.deepEqual([body.visible, f.prop.visible], [true, true], 'same-time seek clears blink override')
        f.eventLog.length = 0
        f.viewer.seek(.5)
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
        assert.equal(f.eventLog.filter(event => event.name === 'stars').length, 2)
        assert.ok(Math.abs(f.eventLog.at(-1).elapsed - .4) < 1e-12)
        f.viewer.seek(.25)
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
        f.viewer.setLoop(true)
        f.viewer.seek(2.25)
        assert.equal(f.viewer.snapshot().cycle, 2)
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
        f.tick(0)
        for (let i = 1; i <= 9; i++) f.tick(i * 100)
        assert.equal(f.viewer.snapshot().cycle, 3)
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
        f.viewer.reset()
        assert.deepEqual([body.visible, f.prop.visible], [true, false])
        await f.viewer.replay()
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
        f.viewer.setLoop(false)
        f.viewer.seek(1)
        assert.deepEqual([body.visible, f.prop.visible], [true, false])
        const count = f.eventLog.length
        f.viewer.seek(.25)
        assert.equal(f.eventLog.length, count + 2, 'seeking an ended action emits each reconstructed event once')
        assert.deepEqual([body.visible, f.prop.visible], [true, true])
    } finally { f.close() }
})


test('wardrobe upgrade is lazy and reuses camera and companion; failed or cancelled loads preserve lifecycle', async () => {
    const f = fixture('wardrobe')
    try {
        await f.viewer.ready
        assert.equal(f.wardrobeRequested(), 0)
        await f.viewer.play(f.animation)
        const before = f.viewer.snapshot()
        await Promise.all([f.viewer.openWardrobe(), f.viewer.openWardrobe()])
        const after = f.viewer.snapshot()
        assert.equal(f.wardrobeRequested(), 1)
        assert.equal(after.error, '')
        assert.deepEqual(after.position, before.position)
        assert.equal(after.additional.currentId, before.additional.currentId)
        assert.equal(after.additional.transitions, before.additional.transitions)
        assert.equal(after.additional.cachedAnimations, before.additional.cachedAnimations)
        assert.equal(f.disposed.filter(name => name === 'parent').length, 1)
        assert.equal(f.disposed.includes('child'), false)
        await f.viewer.play(f.animation)
        assert.deepEqual(f.clothing.bone.position.toArray(), [3, 9, 5])
        assert.deepEqual(f.viewer.snapshot().additional.matrix.slice(12, 15), [12, 0, 3])
        f.viewer.reset()
        assert.deepEqual(f.clothing.bone.position.toArray(), [1, 4, 2])
        await f.viewer.openWardrobe()
        assert.equal(f.wardrobeRequested(), 1)
    } finally { f.close() }
    assert.equal(f.disposed.filter(name => name === 'wardrobe').length, 1)
    const failed = fixture('failed-wardrobe')
    try {
        await failed.viewer.ready
        await failed.viewer.openWardrobe()
        assert.equal(failed.viewer.snapshot().ready, true)
        assert.match(failed.viewer.snapshot().error, /Wardrobe unavailable/)
        assert.equal(failed.disposed.includes('parent'), false)
        await failed.viewer.play(failed.animation)
        assert.equal(failed.viewer.snapshot().playing, true)
    } finally { failed.close() }
    const pending = fixture('pending-wardrobe')
    await pending.viewer.ready
    const request = pending.viewer.openWardrobe()
    pending.close()
    await request
    assert.equal(pending.viewer.snapshot().disposed, true)
    assert.equal(pending.frames.size, 0)
})


test('failed wardrobe preserves a pending animation load and does not resume the previous clip on seek', async () => {
    const f = fixture('failed-wardrobe', true)
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        const pending = f.viewer.play(f.secondAnimation)
        assert.equal(f.viewer.snapshot().loading, true)
        await f.viewer.openWardrobe()
        assert.equal(f.viewer.snapshot().loading, true)
        f.viewer.seek(.2)
        assert.equal(f.viewer.snapshot().playing, false, 'seek must not resume the cached previous clip while another loads')
        f.completeAnimation()
        await pending
        assert.equal(f.viewer.snapshot().activeAnimation, 'other')
        assert.equal(f.viewer.snapshot().loading, false)
    } finally { f.completeAnimation(); f.close() }
})


test('clothing changes keep the current animation, native events and pending animation load running', async () => {
    const f = fixture('eventful', true)
    try {
        await f.viewer.ready
        await f.viewer.openWardrobe()
        await f.viewer.play(f.animation)
        f.tick(0); f.tick(40)
        const before = f.viewer.snapshot()
        for (const change of [
            () => f.viewer.selectPart('outfit'),
            () => f.viewer.selectPart('outfit'),
        ]) {
            change()
            const after = f.viewer.snapshot()
            for (const key of ['playing', 'time', 'activeAnimation', 'eyes', 'effects', 'additional']) {
                assert.deepEqual(after[key], before[key], `clothing must preserve ${key}`)
            }
            assert.equal(f.clothingMeshes[1].visible, after.wardrobe.Body === 'outfit')
            assert.equal(f.clothingMeshes[0].visible, after.wardrobe.Body === 'body')
        }
        f.viewer.selectPart('outfit')
        f.tick(80)
        assert.ok(f.viewer.snapshot().time > before.time)
        assert.equal(f.eventLog.filter(event => event.name === 'stars').length, 1)
        assert.equal(f.eventLog.filter(event => event.type === 'EyeSet').length, 2)
        f.viewer.seek(1)
        assert.equal(f.viewer.snapshot().playing, false)
        assert.equal(f.viewer.snapshot().atRest, true)
        assert.equal(f.clothingMeshes[1].visible, true, 'the finished action keeps the chosen clothing')
        const pending = f.viewer.play(f.secondAnimation)
        f.viewer.selectPart('outfit')
        assert.equal(f.viewer.snapshot().loading, true, 'clothing must not cancel an animation request')
        f.completeAnimation()
        await pending
        assert.equal(f.viewer.snapshot().activeAnimation, 'other')
        assert.equal(f.clothingMeshes[0].visible, true)
    } finally { f.completeAnimation(); f.close() }
})

test('auto rotation keeps the orbit axis through pan and playback and coasts like a drag', async () => {
    const f = fixture('static')
    try {
        await f.viewer.ready
        const home = f.viewer.snapshot()
        assert.equal(home.autoRotate, false)
        f.viewer.setAutoRotate(true)
        f.tick(0)
        f.panControls.pan(45, 12)
        await f.viewer.play(f.animation)
        for (let i = 1; i <= 30; i++) f.tick(i * 1000 / 60)
        const moving = f.viewer.snapshot()
        assert.ok(moving.playing && moving.autoRotate && moving.azimuth !== home.azimuth)
        assert.deepEqual(moving.target, home.target)
        assert.ok(f.panControls.target.lengthSq() > 0)
        assert.ok(Math.abs(moving.polar - home.polar) < 1e-7)
        assert.equal(moving.spins, 0)
        f.viewer.setAutoRotate(false)
        f.tick(517)
        const first = f.viewer.snapshot().azimuth
        f.tick(534)
        const second = f.viewer.snapshot().azimuth
        assert.ok(Math.abs(first - moving.azimuth) > .001)
        assert.ok(Math.abs((second - first) / (first - moving.azimuth) - (1 - f.controls.dampingFactor)) < 1e-6)
        for (let i = 1; f.frames.size && i <= 180; i++) f.tick(534 + i * 17)
        assert.equal(f.frames.size, 0)
        f.viewer.setAutoRotate(true)
        f.tick(4000)
        f.tick(4020)
        f.viewer.reset()
        assert.equal(f.viewer.snapshot().autoRotate, false)
        assert.ok(Math.abs(f.viewer.snapshot().azimuth - home.azimuth) < 1e-7)
    } finally { f.close() }
})

test('auto rotation turns toward the front at 36 degrees per second across refresh rates', async () => {
    for (const fps of [30, 60, 120]) {
        const f = fixture('static')
        try {
            await f.viewer.ready
            f.viewer.setAutoRotate(true)
            for (let i = 0; i <= 120; i++) f.tick(i * 1000 / fps)
            const start = f.viewer.snapshot().azimuth
            for (let i = 121; i <= 120 + fps; i++) f.tick(i * 1000 / fps)
            const end = f.viewer.snapshot().azimuth
            assert.ok(Math.abs(end - start - Math.PI / 5) < 1e-5)
            f.hidden(true)
            f.hidden(false)
            f.tick(32000)
            assert.ok(Math.abs(f.viewer.snapshot().azimuth - end) < .03)
        } finally { f.close() }
    }
})

test('PNG capture redraws the current pose before reading the canvas without advancing playback', async () => {
    const f = fixture()
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        f.viewer.setAutoRotate(true)
        f.tick(0)
        f.tick(50)
        const pose = f.viewer.snapshot()
        const previous = f.renders.length
        let captured = false
        const canvas = f.controls.domElement as HTMLCanvasElement
        canvas.toBlob = (callback: BlobCallback) => {
            assert.equal(f.renders.length, previous + 1)
            assert.deepEqual(f.renders.at(-1), f.renders.at(-2))
            callback(new Blob([], {type: 'image/png'}))
        }
        f.viewer.capturePNG((image: Blob) => { captured = image.type === 'image/png' })
        assert.ok(captured)
        assert.deepEqual(f.viewer.snapshot(), pose)
    } finally { f.close() }
})

test('pausing freezes the exact pose and effects while the camera remains interactive', async () => {
    const f = fixture('eventful')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        f.tick(0)
        f.tick(95)
        await f.viewer.togglePlayback()
        const frozen = f.viewer.snapshot()
        assert.deepEqual({...frozen.timeline}, {id: 'move', frame: 2, last: 29, status: 'paused'})
        assert.equal(frozen.time, .095)
        f.viewer.setAutoRotate(true)
        f.controls.dollyIn(1.3)
        f.panControls.pan(40, 10)
        f.tick(200)
        f.tick(300)
        const moved = f.viewer.snapshot()
        assert.notEqual(moved.azimuth, frozen.azimuth)
        assert.notEqual(moved.distance, frozen.distance)
        assert.ok(f.panControls.target.lengthSq() > 0)
        assert.equal(moved.time, frozen.time)
        assert.deepEqual(moved.effects, frozen.effects)
        assert.deepEqual(moved.eyes, frozen.eyes)
        f.viewer.selectFrame(29)
        assert.equal(f.viewer.snapshot().time, 29 / 30)
        assert.equal(f.viewer.snapshot().eyes.expression, 'Frown')
        f.viewer.selectFrame(0)
        assert.equal(f.viewer.snapshot().effects.effectAge, -1)
        assert.equal(f.viewer.snapshot().eyes.expression, 'Happy')
        await f.viewer.togglePlayback()
        assert.equal(f.viewer.snapshot().timeline.status, 'playing')
        f.tick(4000)
        f.tick(4100)
        assert.equal(f.viewer.snapshot().time, .1)
    } finally { f.close() }
})

test('scrubbing a paused clip updates the playhead and draws once per display frame', async () => {
    const f = fixture('static')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        await f.viewer.togglePlayback()
        const changes = f.changes.length
        const draws = f.renders.length
        f.viewer.selectFrame(3)
        f.viewer.selectFrame(12)
        f.tick(16)
        assert.equal(f.viewer.snapshot().time, .4)
        assert.equal(f.progress.at(-1), 12)
        assert.equal(f.changes.length, changes)
        assert.equal(f.renders.length, draws + 1)
    } finally { f.close() }
})

test('the last animation frame keeps its props and selection ends on reset or a new clip', async () => {
    const f = fixture('visibility')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        await f.viewer.togglePlayback()
        f.viewer.selectFrame(29)
        assert.equal(f.prop.visible, false)
        assert.equal(f.viewer.snapshot().timeline.frame, 29)
        f.viewer.setFree(true)
        f.viewer.setFree(false)
        assert.equal(f.viewer.snapshot().timeline.frame, 29)
        f.viewer.selectFrame(0)
        assert.equal(f.prop.visible, true)
        await f.viewer.play(f.secondAnimation)
        assert.equal(f.viewer.snapshot().timeline.id, 'other')
        await f.viewer.togglePlayback()
        f.viewer.reset()
        assert.equal(f.viewer.snapshot().timeline, undefined)
    } finally { f.close() }
})

test('vertical arrow nudges match horizontal steps only when tilt is unlocked', async () => {
    const f = fixture('static')
    try {
        await f.viewer.ready
        const home = f.viewer.snapshot()
        f.key('ArrowUp')
        assert.equal(f.viewer.snapshot().polar, home.polar)
        f.viewer.setFree(true)
        f.key('ArrowUp')
        const up = f.viewer.snapshot().polar - home.polar
        assert.ok(up > 0)
        f.key('ArrowLeft')
        assert.ok(Math.abs(f.viewer.snapshot().azimuth - home.azimuth - up) < 1e-7)
        f.viewer.reset()
        f.key('ArrowDown')
        assert.ok(Math.abs(f.viewer.snapshot().polar - home.polar + up) < 1e-7)
    } finally { f.close() }
})

test('the timeline stays available after completion and replays from the start', async () => {
    const f = fixture('eventful')
    try {
        await f.viewer.ready
        assert.equal(f.viewer.snapshot().timeline, undefined)
        await f.viewer.play(f.animation)
        assert.equal(f.viewer.snapshot().timeline?.status, 'playing')
        f.tick(0)
        f.tick(50)
        assert.equal(f.progress.at(-1), 1.5)
        for (let ms = 150; ms < 1050; ms += 100) f.tick(ms)
        f.progress.length = 0
        f.tick(1050)
        assert.deepEqual(f.progress, [29])
        const ended = f.viewer.snapshot()
        assert.equal(ended.atRest, true)
        assert.equal(ended.timeline.status, 'ended')
        assert.equal(ended.timeline.frame, 29)
        f.viewer.selectFrame(29)
        assert.equal(f.viewer.snapshot().timeline.status, 'paused')
        assert.equal(f.viewer.snapshot().eyes.expression, 'Frown')
        f.viewer.selectFrame(0)
        assert.equal(f.viewer.snapshot().eyes.expression, 'Happy')
        f.viewer.selectFrame(29)
        await f.viewer.togglePlayback()
        f.tick(11000)
        f.tick(11100)
        assert.equal(f.viewer.snapshot().timeline.status, 'ended', 'resuming must not force repeat')
        await f.viewer.togglePlayback()
        assert.equal(f.viewer.snapshot().time, 0)
        assert.equal(f.viewer.snapshot().timeline.status, 'playing')
        assert.equal(f.viewer.snapshot().cachedAnimations, 1)
    } finally { f.close() }
})

test('short and long clips keep their native frame range until reset', async () => {
    for (const [duration, last] of [[.4, 11], [3, 89]]) {
        const f = fixture('static', false, duration)
        try {
            await f.viewer.ready
            await f.viewer.play(f.animation)
            f.viewer.seek(duration)
            assert.equal(f.viewer.snapshot().timeline?.last, last)
            f.viewer.selectFrame(last)
            assert.equal(f.viewer.snapshot().time, last / 30)
            f.viewer.reset()
            assert.equal(f.viewer.snapshot().timeline, undefined)
        } finally { f.close() }
    }
})

test('repeat changes the current action in place and stops at the end of the current cycle', async () => {
    const f = fixture('eventful')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        assert.equal(f.changes.at(-1).loop, false)
        f.tick(0)
        f.tick(100)
        const before = f.viewer.snapshot()
        const events = f.eventLog.length
        await f.viewer.toggleRepeat()
        assert.equal(f.changes.at(-1).loop, true)
        assert.equal(f.viewer.snapshot().time, before.time)
        assert.equal(f.eventLog.length, events)
        for (let time = 200; time <= 2200; time += 100) f.tick(time)
        assert.equal(f.viewer.snapshot().cycle, 2)
        assert.equal(f.eventLog.filter(e => e.name === 'stars').length, 3)
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().playing, true)
        for (let time = 2300; time <= 3100; time += 100) f.tick(time)
        assert.equal(f.viewer.snapshot().timeline.status, 'ended')
        assert.equal(f.viewer.snapshot().atRest, true)
        f.viewer.setLoop(true)
        assert.equal(f.viewer.snapshot().timeline.status, 'ended')
    } finally { f.close() }
})

test('scrubbing keeps the current cycle and setting loop mode alone preserves pause', async () => {
    const f = fixture('eventful')
    try {
        await f.viewer.ready
        f.viewer.setLoop(true)
        await f.viewer.play(f.animation)
        f.viewer.selectFrame(29)
        await f.viewer.togglePlayback()
        f.tick(0)
        f.tick(50)
        assert.equal(f.viewer.snapshot().cycle, 1)
        assert.ok(Math.abs(f.progress.at(-1)! - .5) < 1e-6)
        await f.viewer.togglePlayback()
        f.viewer.selectFrame(2)
        assert.equal(f.viewer.snapshot().cycle, 1)
        f.viewer.setLoop(false)
        assert.equal(f.changes.at(-1).loop, false)
        assert.equal(f.viewer.snapshot().timeline.status, 'paused')
        assert.equal(f.viewer.snapshot().time, 2 / 30)
    } finally { f.close() }
})

test('turning Repeat off preserves the paused pose and turning it on resumes from that pose', async () => {
    const f = fixture('eventful')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        f.viewer.selectFrame(0)
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().playing, true)
        assert.equal(f.viewer.snapshot().loop, true)
        f.tick(0)
        f.tick(95)
        await f.viewer.togglePlayback()
        const paused = f.viewer.snapshot()
        const count = f.eventLog.length
        await f.viewer.toggleRepeat()
        const off = f.viewer.snapshot()
        assert.equal(off.loop, false)
        assert.equal(off.timeline.status, 'paused')
        assert.equal(off.time, paused.time)
        assert.equal(off.timeline.frame, paused.timeline.frame)
        assert.equal(f.eventLog.length, count)
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().playing, true)
        assert.equal(f.viewer.snapshot().loop, true)
        assert.equal(f.viewer.snapshot().time, paused.time)
        assert.equal(f.eventLog.length, count)
        f.viewer.selectFrame(12)
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().timeline.status, 'paused')
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().time, .4)
        assert.equal(f.viewer.snapshot().playing, true)
        assert.equal(f.viewer.snapshot().loop, true)
    } finally { f.close() }
})

test('Repeat restarts a finished action, but never revives one cleared by Reset', async () => {
    const f = fixture('static')
    try {
        await f.viewer.ready
        await f.viewer.play(f.animation)
        f.viewer.seek(1)
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().time, 0)
        for (let t = 0; t <= 1100; t += 100) f.tick(t)
        assert.equal(f.viewer.snapshot().cycle, 1)
        f.viewer.reset()
        await f.viewer.toggleRepeat()
        assert.equal(f.viewer.snapshot().timeline, undefined)
        assert.equal(f.viewer.snapshot().loop, false)
    } finally { f.close() }
})
