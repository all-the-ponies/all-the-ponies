import assert from 'node:assert/strict';
import test from 'node:test';
import { AnimationClip, AnimationMixer, BooleanKeyframeTrack, BoxGeometry, Mesh, MeshBasicMaterial, BufferAttribute, InterpolateDiscrete, LoopOnce, Object3D, Quaternion, QuaternionKeyframeTrack, Scene, Vector3, VectorKeyframeTrack } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { bindAnimation, prepareActor, sequenceAnchor } from '../../src/components/model-viewer/animation';
import { nativeEventPlayback, prepareNativeEyes } from '../../src/components/model-viewer/interactions';
import type { AnimationRef } from '../../src/components/model-viewer/assets';

/** Synthetic GLTFLoader output with real Three.js tracks and mixers. */
function fixture() {
    const rig = {version: 1, key: 'a'.repeat(64), parents: [-1, 0], jointNodes: [1, 2], coordinateSystem: 'glTF'}
    function make() {
        const scene = new Scene()
        const root = new Object3D()
        const first = new Object3D()
        const second = new Object3D()
        first.name = 'shared_name'
        second.name = 'shared_name_2'
        root.add(first)
        first.add(second)
        scene.add(root)
        const nodes = [root, first, second]
        const associations = new Map(nodes.map((node, index) => [node, {nodes: index}]))
        const json: any = {
            nodes: [{children: [1]}, {children: [2]}, {}],
            extras: {atpRig: structuredClone(rig)},
        }
        const gltf = {scene, scenes: [scene], animations: [], parser: {json, associations, getDependency: async (_: string, index: number) => nodes[index]}} as unknown as GLTF
        return {gltf, nodes, json}
    }
    const raw = make()
    const model = {...raw, gltf: prepareActor(raw.gltf, rig.key)}
    const source = make()
    const times = new Float32Array([0, .5, 1])
    source.json.extras.atpClip = {fps: 2, frameCount: 2, duration: 1}
    source.json.accessors = [{count: 3}, {count: 3}]
    const channels = [1, 2].flatMap(node => ['translation', 'rotation'].map(path => ({sampler: 0, target: {node, path}})))
    source.json.animations = [{channels, samplers: [{input: 0, output: 1, interpolation: 'STEP'}]}]
    source.gltf.animations = [new AnimationClip('motion', 1, [1, 2].flatMap(index => [
        new VectorKeyframeTrack(`${source.nodes[index].name}.position`, times, [0, 0, 0, 1, 0, 0, 1, 0, 0], InterpolateDiscrete),
        new QuaternionKeyframeTrack(`${source.nodes[index].name}.quaternion`, times, [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], InterpolateDiscrete),
    ]))]
    const ref: AnimationRef = {path: `models/3d/${'b'.repeat(64)}.glb`, sha256: 'b'.repeat(64), bytes: 100, id: 'motion', name: 'Motion', rigKey: rig.key, duration: 1}
    return {model, source, ref}
}

function nativeFixture() {
    const f = fixture(), half = Math.SQRT1_2
    const translations = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0])
    // Unequal packed lengths, and the equivalent negative quaternion at the
    // second root sample: tests normalization order and shortest-path choice.
    const rotations = new Float32Array([0, 0, 0, .8, 0, 0, 0, .9,
        0, 0, -half * .95, -half * .95, 0, 0, 0, .9])
    f.source.json.extras.atpClip.nativeSampling = {version: 2, translations: 2, rotations: 3}
    f.source.json.accessors.push({componentType: 5126, type: 'VEC3', count: 4}, {componentType: 5126, type: 'VEC4', count: 4})
    const attributes = [new BufferAttribute(translations, 3), new BufferAttribute(rotations, 4)]
    const dependency = f.source.gltf.parser.getDependency.bind(f.source.gltf.parser)
    f.source.gltf.parser.getDependency = async (type: string, index: number) => type === 'accessor' ? attributes[index - 2] : dependency(type, index)
    const tracks = f.source.gltf.animations[0].tracks
    tracks[0].values.set([0, 0, 0, 0, 0, 0, 0, 0, 0])
    tracks[1].values.set([0, 0, 0, 1, 0, 0, half, half, 0, 0, half, half])
    tracks[2].values.set([1, 0, 0, 0, -1, 0, 0, -1, 0])
    tracks[3].values.set([0, 0, 0, 1, 0, 0, -half, half, 0, 0, -half, half])
    return {...f, translations, rotations}
}

test('binds each track to destination UUID and preserves STEP sampling', async () => {
    const {model, source, ref} = fixture()
    model.nodes[1].name = model.nodes[2].name = 'duplicate_destination_name'
    const clip = await bindAnimation(model.gltf, source.gltf, ref)
    assert.equal(clip.tracks[0].name, `${model.nodes[1].uuid}.position`)
    assert.equal(clip.tracks[2].name, `${model.nodes[2].uuid}.position`)
    assert.equal(clip.tracks[0].getInterpolation(), InterpolateDiscrete)
    assert.equal(clip.tracks[0].times, clip.tracks[1].times, 'a shared glTF time accessor stays shared in the playback cache')
    assert.notEqual(clip.tracks[0].name, source.gltf.animations[0].tracks[0].name)
    const mixer = new AnimationMixer(model.gltf.scene)
    mixer.clipAction(clip).play()
    mixer.update(.75)
    assert.equal(model.nodes[1].position.x, 1)
    assert.equal(model.nodes[2].position.x, 1)
    mixer.stopAllAction()
    assert.equal(model.nodes[1].position.x, 0)
    mixer.uncacheRoot(model.gltf.scene)
})

test('rejects a different rig even when the bone count is equal', async () => {
    const {model, source, ref} = fixture()
    source.json.extras.atpRig.key = 'c'.repeat(64)
    await assert.rejects(bindAnimation(model.gltf, source.gltf, ref), /rig is incompatible/)
})

test('binding two skeletal clips and locating the motion root reuses the installed actor joints', async () => {
    const {model, source, ref} = fixture()
    let traversals = 0
    const traverse = model.gltf.scene.traverse.bind(model.gltf.scene)
    model.gltf.scene.traverse = callback => { traversals++; traverse(callback) }
    const first = await bindAnimation(model.gltf, source.gltf, ref)
    const second = await bindAnimation(model.gltf, fixture().source.gltf, {...ref, id: 'walk'})
    sequenceAnchor(model.gltf, 0, model.gltf.scene)
    assert.equal(first.tracks[0].name, second.tracks[0].name)
    assert.equal(traversals, 0)
})

test('rejects a clip generated with the old coordinate system', async () => {
    const {model, source, ref} = fixture()
    source.json.extras.atpRig.coordinateSystem = 'native-Y-down-to-glTF-Y-up-RxPi'
    await assert.rejects(bindAnimation(model.gltf, source.gltf, ref), /Unsupported rig metadata/)
})

test('rejects untranslated native samples on a glTF-space rig', async () => {
    const {model, source, ref} = nativeFixture()
    source.json.extras.atpClip.nativeSampling.version = 1
    await assert.rejects(bindAnimation(model.gltf, source.gltf, ref), /Unsupported native sampling profile/)
})

test('native interpolation preserves short nonzero quaternion samples and rejects a zero sample', async () => {
    const {model, source, ref, rotations} = nativeFixture()
    rotations[3] = .25
    const clip = await bindAnimation(model.gltf, source.gltf, ref)
    const mixer = new AnimationMixer(model.gltf.scene)
    mixer.clipAction(clip).play()
    mixer.update(.25)
    const expected = new Quaternion(0, 0, -rotations[10], .25 - rotations[11]).normalize()
    assert.ok(1 - Math.abs(model.nodes[1].quaternion.dot(expected)) < 1e-8)
    rotations[3] = 0
    await assert.rejects(bindAnimation(model.gltf, source.gltf, ref), /Degenerate native sampling quaternion/)
})

test('supported events require an explicit controller and preserve STEP/native sampling contracts', async () => {
    for (const sampling of ['step', 'native']) {
        const {model, source, ref} = sampling === 'native' ? nativeFixture() : fixture()
        model.json.extras.atpInteractions = {version: 1, eyes: {Open: [0], Closed: [1]}}
        const events = [{frame: 0, type: 'EyeSet', state: 'Closed', enableBlink: false},
            {frame: 1, type: 'EyeSet', state: 'Open', enableBlink: true}]
        ref.eventBinding = {version: 2, events: events as any, visibility: []}
        await assert.rejects(bindAnimation(model.gltf, source.gltf, ref), /events are not supported/)
        const clip = await bindAnimation(model.gltf, source.gltf, ref, true)
        assert.deepEqual(clip.nativeEvents, events)
        assert.equal(clip.nativeFPS, 2)
        assert.notEqual(clip.nativeEvents, events)
        assert.equal(clip.tracks[0].getInterpolation(), sampling === 'native' ? undefined : InterpolateDiscrete)
        ;(ref.eventBinding.events as any[]).push({frame: 1, type: 'Sound', file: 'unhandled'})
        await assert.rejects(bindAnimation(model.gltf, source.gltf, ref, true), /Unsupported native animation event/)
    }
})

test('native sampling interpolates raw global quaternions before deriving local joints', async () => {
    const {model, source, ref, rotations} = nativeFixture()
    source.json.extras.atpClip.nativeSampling.label = 'Native poses'
    const clip = await bindAnimation(model.gltf, source.gltf, ref)
    const mixer = new AnimationMixer(model.gltf.scene)
    let finished = 0
    mixer.addEventListener('finished', () => finished++)
    const action = mixer.clipAction(clip).setLoop(LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    mixer.update(.25)
    model.gltf.scene.updateMatrixWorld(true)
    const native = new Quaternion(0, 0, -rotations[10] / 2, (.8 - rotations[11]) / 2).normalize()
    assert.ok(1 - Math.abs(model.nodes[1].quaternion.dot(native)) < 1e-10)
    assert.ok(model.nodes[2].getWorldPosition(new Vector3()).distanceTo(new Vector3(1, 0, 0)) < 1e-6,
        'Global child translation stays constant despite the rotating parent')
    assert.ok(1 - Math.abs(model.nodes[2].getWorldQuaternion(new Quaternion()).w) < 1e-6)
    assert.ok(Math.abs(model.nodes[1].quaternion.z - Math.sin(Math.PI / 8)) > .01,
        'Unequal raw lengths are preserved, not pre-normalized or local SLERP')
    mixer.update(.5)
    const tail = model.nodes[1].quaternion.clone()
    mixer.update(.25)
    assert.equal(finished, 1)
    assert.equal(action.paused, true)
    assert.ok(1 - Math.abs(tail.dot(model.nodes[1].quaternion)) < 1e-6)
    mixer.stopAllAction()
    assert.deepEqual(model.nodes[1].position.toArray(), [0, 0, 0])
    assert.deepEqual(model.nodes[1].quaternion.toArray(), [0, 0, 0, 1])
    mixer.uncacheRoot(model.gltf.scene)
})


test('per-model event bindings reuse skeletal source without leaking events between references', async () => {
    const {model, source, ref} = fixture()
    model.json.extras.atpInteractions = {version: 1, eyes: {Open: [0], Closed: [1]}}
    const closed: AnimationRef = {...ref, eventBinding: {version: 2, visibility: [], events: [
        {frame: 0, type: 'EyeSet', state: 'Closed', enableBlink: false},
    ]}}
    const opened: AnimationRef = {...ref, id: 'other', eventBinding: {version: 2, visibility: [], events: [
        {frame: 1, type: 'EyeSet', state: 'Open', enableBlink: true},
    ]}}
    const a = await bindAnimation(model.gltf, source.gltf, closed, true)
    const b = await bindAnimation(model.gltf, source.gltf, opened, true)
    assert.deepEqual(a.nativeEvents, closed.eventBinding!.events)
    assert.deepEqual(b.nativeEvents, opened.eventBinding!.events)
    assert.equal(source.json.extras.atpClip.events, undefined)
    await assert.rejects(bindAnimation(model.gltf, source.gltf, closed), /events are not supported/)
    source.json.extras.atpClip.eventProfile = 'ponybook-v1'
    source.json.extras.atpClip.events = [{frame: 0, type: 'Sound'}]
    await assert.rejects(bindAnimation(model.gltf, source.gltf, closed, true), /Embedded animation events/)
})


async function visibilityFixture(visibility: any[], fps = 30, frames = 150, events: any[] = [], closedEye = true) {
    const f = fixture()
    const meshes = [true, false, false].map((visible, index) => {
        const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial())
        mesh.name = ['eye_open', 'eye_closed', 'umbrella'][index]
        mesh.visible = visible
        return mesh
    })
    f.model.gltf.scene.add(...meshes.filter((_, index) => closedEye || index !== 1))
    const json = f.model.json
    json.meshes = meshes.map(mesh => ({name: mesh.name}))
    json.scenes = [{nodes: [0, 3]}]
    json.extras.atpInteractions = {version: 1, subObjects: closedEye ? [10, 11, 12] : [10, 12], hiddenNodes: closedEye ? [4, 5] : [5],
        blink: true, eyes: {Open: [10], Closed: closedEye ? [11] : []}, effects: {stars: {}}}
    for (let i = 0; i < meshes.length; i++) {
        json.nodes.push({name: `NativeMesh_${i + 10}`, mesh: i, extras: {atpNativeMeshIndex: i + 10, atpDefaultVisible: i === 0}})
        f.model.gltf.parser.associations.set(meshes[i], {nodes: i + 3})
    }
    const dependency = f.model.gltf.parser.getDependency.bind(f.model.gltf.parser)
    f.model.gltf.parser.getDependency = async (type, index) => index >= 3 ? meshes[index - 3] : dependency(type, index)
    const times = Array.from({length: frames + 1}, (_, i) => i / fps)
    for (const track of f.source.gltf.animations[0].tracks) {
        const width = track.getValueSize(), initial = Array.from(track.values).slice(0, width)
        track.times = new Float32Array(times)
        track.values = new Float32Array(times.flatMap(() => initial))
    }
    f.source.gltf.animations[0].duration = f.ref.duration = frames / fps
    f.source.json.accessors = [{count: frames + 1}, {count: frames + 1}]
    f.source.json.extras.atpClip = {fps, frameCount: frames, duration: frames / fps}
    f.ref.eventBinding = {version: 2, events, visibility}
    const eyes = (await prepareNativeEyes(f.model.gltf, new AbortController().signal))!
    const clip = await bindAnimation(f.model.gltf, f.source.gltf, f.ref, true)
    return {...f, meshes, eyes, clip}
}

test('generated visibility uses Boolean tracks and exact seconds, independent of callbacks', async () => {
    for (const [frame, fps] of [[1, 15], [4, 15], [101, 30], [123, 30]]) {
        const f = await visibilityFixture([
            {meshName: 'eye_open', times: [0, frame / fps], values: [true, false]},
            {meshName: 'eye_closed', times: [0, frame / fps], values: [false, true]},
        ], fps)
        const tracks = f.clip.tracks.filter(track => track.name.endsWith('.visible'))
        assert.equal(tracks.length, 2)
        assert.deepEqual(f.clip.visibility, [
            {meshName: 'eye_open', times: [0, frame / fps], values: [true, false]},
            {meshName: 'eye_closed', times: [0, frame / fps], values: [false, true]},
        ])
        for (const track of tracks) {
            assert.ok(track instanceof BooleanKeyframeTrack)
            assert.ok(track.times instanceof Float64Array)
            assert.equal(track.times[1], frame / fps)
        }
        assert.deepEqual(f.clip.nativeEvents, [], 'SubObject must not enter the callback stream')
        const mixer = new AnimationMixer(f.model.gltf.scene)
        mixer.clipAction(f.clip).play()
        const time = frame / fps
        for (const [t, expected] of [[time - 1e-10, [true, false]], [time, [false, true]],
            [time + 1e-10, [false, true]], [time - 1e-10, [true, false]]] as const) {
            mixer.setTime(t)
            assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), expected)
        }
        mixer.stopAllAction()
        assert.deepEqual(f.meshes.map(mesh => mesh.visible), [true, false, false])
        mixer.uncacheRoot(f.model.gltf.scene)
    }
})

test('generated eye visibility preserves native order and blinking has a single track writer', async () => {
    for (const eyeFirst of [false, true]) {
        const f = await visibilityFixture([
            {meshName: 'eye_open', times: [0, 1], values: [eyeFirst, true]},
            {meshName: 'eye_closed', times: [0, 1], values: [true, true]},
        ], 30, 150, [
            {frame: 0, type: 'EyeSet', state: 'Closed', enableBlink: true},
            {frame: 1, type: 'Emitter', effect: 'stars'},
        ])
        const mixer = new AnimationMixer(f.model.gltf.scene)
        const action = mixer.clipAction(f.clip).play()
        f.eyes.useVisibility(f.clip.nativeVisibility)
        const emitted: number[] = []
        const player = nativeEventPlayback(f.clip.nativeEvents, f.clip.nativeFPS, {
            reset() { f.eyes.resetPlayback(); emitted.length = 0 },
            apply(e, age) { if (e.type === 'Emitter') emitted.push(age); else f.eyes.set(e) },
        })
        mixer.update(0); player.update(0)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), eyeFirst ? [true, true] : [false, true])
        const before = f.meshes.map(mesh => mesh.visible)
        f.eyes.update(0) // native first blink tick shows expression; no callback write to tracked meshes
        assert.deepEqual(f.meshes.map(mesh => mesh.visible), before)
        mixer.update(0)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), [false, true])
        f.eyes.resetPlayback(); mixer.update(0); player.reset(); player.update(0)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), eyeFirst ? [true, true] : [false, true], 'reset at the same key must discard blink')
        mixer.setTime(.5); player.update(.5)
        assert.equal(emitted.length, 1)
        assert.ok(Math.abs(emitted[0] - (.5 - 1 / 30)) < 1e-12)
        mixer.setTime(1); player.update(1)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), [true, true], 'later SubObject supersedes blink')
        player.reset(); mixer.setTime(0); player.update(0)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), eyeFirst ? [true, true] : [false, true])
        player.update(0, 1); mixer.update(0)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), eyeFirst ? [true, true] : [false, true])
        mixer.stopAllAction(); f.eyes.useVisibility(); f.eyes.reset()
        assert.deepEqual(f.meshes.map(mesh => mesh.visible), [true, false, false])
        action.reset().play(); f.eyes.useVisibility(f.clip.nativeVisibility); mixer.update(0); player.update(0, 2)
        assert.deepEqual(f.meshes.slice(0, 2).map(mesh => mesh.visible), eyeFirst ? [true, true] : [false, true])
        mixer.stopAllAction(); mixer.uncacheRoot(f.model.gltf.scene)
    }
})


test('empty Closed state retains EyeSet, blinking and restoration with real visibility tracks', async () => {
    const f = await visibilityFixture([
        {meshName: 'eye_open', times: [0, 1, 2], values: [true, false, true]},
    ], 30, 150, [
        {frame: 30, type: 'EyeSet', state: 'Closed', enableBlink: false},
        {frame: 60, type: 'EyeSet', state: 'Open', enableBlink: true},
    ], false)
    const mixer = new AnimationMixer(f.model.gltf.scene)
    mixer.clipAction(f.clip).play()
    f.eyes.useVisibility(f.clip.nativeVisibility)
    const player = nativeEventPlayback(f.clip.nativeEvents, f.clip.nativeFPS, {
        reset() { f.eyes.resetPlayback() },
        apply(event) { if (event.type === 'EyeSet') f.eyes.set(event) },
    })
    assert.equal(f.model.gltf.scene.children.includes(f.meshes[1]), false)
    mixer.update(0); player.update(0); f.eyes.update(0); mixer.update(0)
    assert.equal(f.meshes[0].visible, true)
    f.eyes.update(5); f.eyes.update(0); mixer.update(0)
    assert.equal(f.meshes[0].visible, false, 'blink hides Open even without Closed geometry')
    f.eyes.update(.1); f.eyes.update(0); mixer.update(0)
    assert.equal(f.meshes[0].visible, true, 'blink restores Open')
    mixer.setTime(1); player.update(1)
    assert.equal(f.eyes.active, false)
    assert.equal(f.meshes[0].visible, false, 'empty EyeSet still hides other groups')
    mixer.setTime(2); player.update(2)
    assert.equal(f.eyes.active, true)
    assert.equal(f.meshes[0].visible, true)
    mixer.setTime(1); player.update(1); mixer.update(0)
    assert.equal(f.eyes.active, false)
    assert.equal(f.meshes[0].visible, false, 'backward seek replays the empty state')
    player.reset(); mixer.setTime(0); player.update(0)
    assert.equal(f.eyes.active, true)
    assert.equal(f.meshes[0].visible, true)
    mixer.stopAllAction(); f.eyes.useVisibility(); f.eyes.reset()
    assert.equal(f.meshes[0].visible, true)
    mixer.uncacheRoot(f.model.gltf.scene)
})

for (const ordinal of [0, 1]) test(`multi-clip alignment follows declared joint ${ordinal} and preserves the incoming height and rotation`, () => {
    const {model} = fixture()
    const placement = new Object3D(), companion = new Object3D(), world = new Scene()
    placement.add(model.gltf.scene, companion)
    world.add(placement)
    const anchor = sequenceAnchor(model.gltf, ordinal, placement)
    const joint = model.nodes[1 + ordinal]!
    joint.position.set(17, 7, 32)
    anchor.rememberEnd()
    joint.position.set(-5, 23, 8)
    joint.rotation.y = .75
    anchor.beginClip('another_action')
    assert.deepEqual(joint.getWorldPosition(new Vector3()).toArray(), [17, 23, 32])
    assert.equal(joint.rotation.y, .75)
    assert.deepEqual(companion.getWorldPosition(new Vector3()).toArray(), [22, 0, 24])
    joint.position.set(-9, 8, 12)
    anchor.rememberEnd()
    joint.position.set(10, -2, 20)
    anchor.beginClip('another_action')
    assert.deepEqual(joint.getWorldPosition(new Vector3()).toArray(), [13, -2, 36])
    assert.deepEqual(companion.getWorldPosition(new Vector3()).toArray(), [3, 0, 16])
})

test('the straight map takeoff keeps its forward steps when the authored root returns', () => {
    const {model} = fixture()
    const placement = new Object3D(), joint = model.nodes[1]!
    placement.position.z = 10
    placement.add(model.gltf.scene)
    const anchor = sequenceAnchor(model.gltf, 0, placement)
    joint.position.z = 3
    anchor.beginClip('gen_fly_start')
    const sample = (x: number, y: number, z: number) => {
        joint.position.set(x, y, z)
        anchor.advance()
        return joint.getWorldPosition(new Vector3()).toArray()
    }
    assert.deepEqual(sample(1, 2, 35), [1, 2, 45])
    assert.deepEqual(sample(2, 7, 9), [2, 7, 45])
    assert.deepEqual(sample(3, 5, 12), [3, 5, 48])

    // The last native frame can fall between export samples.
    joint.position.z = 3
    anchor.rememberEnd()
    joint.position.set(0, 0, -4)
    anchor.beginClip('gen_flying_start_left_45')
    assert.deepEqual(joint.getWorldPosition(new Vector3()).toArray(), [3, 0, 48])
    assert.deepEqual(sample(-1, 4, -11), [2, 4, 41])
})

test('only consecutive straight map phases consume forward steps on both sides of the cut', () => {
    function positions(first: string, second: string) {
        const {model} = fixture()
        const placement = new Object3D(), joint = model.nodes[1]!
        placement.add(model.gltf.scene)
        const anchor = sequenceAnchor(model.gltf, 0, placement)
        function sample(z: number) {
            joint.position.z = z
            anchor.advance()
            return joint.getWorldPosition(new Vector3()).z
        }
        anchor.beginClip(first, second)
        sample(12)
        const firstEnd = sample(3)
        anchor.rememberEnd()
        joint.position.z = 0
        anchor.beginClip(second, 'dance')
        sample(12)
        const secondEnd = sample(3)
        anchor.rememberEnd()
        joint.position.z = 0
        anchor.beginClip('dance')
        return [firstEnd, secondEnd, sample(-4)]
    }

    for (const [first, second] of [
        ['gen_walk_start', 'gen_walk'], ['gen_walk', 'gen_walk_end13'],
        ['gen_flying', 'gen_flying_end_0'], ['gen_flying', 'derp_flying_end_0'],
        ['gen_trot_start', 'gen_trot_end_20'], ['gen_trot', 'derp_trot_end_0'],
        ['granny_walk', 'granny_walk_end_0'],
    ] as const) assert.deepEqual(positions(first, second), [12, 24, 20], first + ' → ' + second)

    for (const [first, second] of [
        ['gen_fly', 'gen_flying_end_0'], ['gen_trot', 'gen_flying_end_0'],
        ['gen_trot', 'gen_trot_end_0'], ['gen_walk', 'gen_walk_end0'],
        ['gen_walk_start_left45', 'gen_walk'], ['gen_trot_end_60', 'gen_trot'],
        ['granny_walk', 'granny_walk_end_20'], ['gen_trot', 'gen_trot_end_60_extra'],
    ] as const) assert.deepEqual(positions(first, second), [3, 6, 2], first + ' → ' + second)
})
