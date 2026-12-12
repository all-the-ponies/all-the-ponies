import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { visibleBounds } from '../../src/components/model-viewer/pose-strip'
import { createEmitterSimulation, createNativeEmitters, type NativeEmitterProfile } from '../../src/components/model-viewer/emitter'

// Hand-authored numeric/blank-texture fixture, not native artwork.
function fixture(): NativeEmitterProfile {
    const row = (position: number, alpha: number, rotation: number) => [position, position, 0, rotation, 1, .5, .25, alpha, 2, 2]
    return {version: 1, coordinateSpace: 'native-world-2d', anchor: 'model-origin', texture: 0,
        particle: {rate: -1, count: 3, lifetime: 3, timeWarp: 1, speed: 1, force: [0, 0, 0, 0], uv: [0, 0, 1, 1],
            min: [row(-1, 1, 0), row(-1, 1, 90), row(-1, 0, 270)],
            max: [row(1, 1, 0), row(1, 1, 90), row(1, 0, 270)],
            portions: [0, 1, 2], positionModes: [5, 6, 6], blend: 'add'}}
}
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`)

function fakeGLTF(profile = fixture()) {
    const texture = new THREE.Texture(), body = new THREE.Group()
    const calls = {dispose: 0, close: 0}
    texture.source.data = {close() { calls.close++ }}
    texture.addEventListener('dispose', () => { calls.dispose++ })
    return {texture, calls, gltf: {scene: body, scenes: [body], parser: {json: {
        extras: {atpInteractions: {version: 1, effects: {mlp_arena_pony_defeat_02: profile}}},
        nodes: [{scale: [1, 1, 1]}], textures: [{source: 0}], images: [{mimeType: 'image/png', bufferView: 0}],
    }, async getDependency() { return texture }}} as any}
}

test('burst emits once on positive update and retains native disk/ring targets and weighted durations', () => {
    const sim = createEmitterSimulation(fixture(), () => .5)
    sim.trigger(); sim.update(0)
    assert.equal(sim.snapshot().particles.length, 0)
    sim.update(1 / 60)
    assert.equal(sim.snapshot().particles.length, 3)
    const first = sim.snapshot().particles[0]!
    close(first.value[0]!, Math.sqrt(.5) / Math.sqrt(2.5))
    close(first.value[1]!, 0)
    close(first.targets[1]![0]!, Math.cos(-2.356194496154785))
    assert.deepEqual(first.durations, [1, 2])
    sim.update(1)
    assert.equal(first.segment, 1)
    close(first.value[7]!, 1)
    sim.update(1)
    close(first.value[7]!, .5)
    sim.update(1)
    assert.equal(sim.active, false)
    assert.equal(sim.snapshot().particles.length, 0)
})

test('the existing burst batches the native count and uses the supplied timing and metadata', async () => {
    const profile = fixture()
    Object.assign(profile, {label: 'Stars'})
    Object.assign(profile.particle, {label: 'Burst', count: 129, lifetime: 15, timeWarp: 5, speed: 6})
    const {gltf} = fakeGLTF(profile), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    const emitter = await createNativeEmitters(gltf, scene, camera)
    try {
        emitter.trigger('mlp_arena_pony_defeat_02', 2)
        assert.equal(emitter.snapshot()[0]!.particles.length, 129)
        emitter.render()
        const meshes: THREE.InstancedMesh[] = []
        scene.traverse(object => { if (object instanceof THREE.InstancedMesh) meshes.push(object) })
        assert.equal(meshes.length, 1)
        assert.equal(meshes[0]!.count, 129)
        close(emitter.snapshot()[0]!.particles[0]!.age, 10)
        emitter.update(1)
        assert.equal(emitter.active, false)
    } finally { emitter.dispose() }

    profile.particle.count = 2 ** 31
    await assert.rejects(createNativeEmitters(gltf, scene, camera), /Unsupported native emitter values/)
})

for (const scale of [[-1, -1, -1], [1, 2, 1]]) {
    test(`model scale [${scale}] is checked only for declared emitters`, async () => {
        const {gltf} = fakeGLTF()
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
        gltf.parser.json.nodes[0].scale = scale
        await assert.rejects(createNativeEmitters(gltf, scene, camera), /Invalid native emitter model scale/)

        for (const effects of [undefined, {}]) {
            gltf.parser.json.extras.atpInteractions.effects = effects
            const emitter = await createNativeEmitters(gltf, scene, camera)
            assert.equal(emitter.active, false)
            emitter.dispose()
        }
    })
}

test('texture ownership is checked only when releasing loaded emitter textures', async t => {
    const {gltf, texture, calls} = fakeGLTF()
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    const traverse = t.mock.method(gltf.scene, 'traverse')
    const definitions = gltf.parser.json.extras.atpInteractions
    const effects = definitions.effects
    delete definitions.effects
    const empty = await createNativeEmitters(gltf, scene, camera)
    empty.dispose()
    assert.equal(traverse.mock.callCount(), 0)

    definitions.effects = effects
    const material = new THREE.MeshBasicMaterial({map: texture})
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
    gltf.scene.add(mesh)
    const emitter = await createNativeEmitters(gltf, scene, camera)
    assert.equal(traverse.mock.callCount(), 0)
    emitter.dispose()
    emitter.dispose()
    assert.equal(traverse.mock.callCount(), 1)
    assert.deepEqual(calls, {dispose: 0, close: 0})
    mesh.geometry.dispose()
    material.dispose()
    texture.dispose()
})

test('billboard uses model origin, original particle coordinates, additive depth-free quads and releases owned dependencies', async () => {
    const {gltf, calls} = fakeGLTF(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    scene.add(gltf.scene); gltf.scene.position.set(2, 3, 4); camera.rotation.y = .4
    const emitter = await createNativeEmitters(gltf, scene, camera)
    const unrelated = new THREE.Object3D()
    gltf.scene.add(unrelated)
    unrelated.position.y = 37
    emitter.render()
    assert.equal(unrelated.matrixWorld.elements[13], 0, 'idle effect leaves renderer-owned model transforms alone')
    emitter.trigger('mlp_arena_pony_defeat_02'); emitter.update(.01); emitter.render()
    assert.equal(unrelated.matrixWorld.elements[13], 0, 'the active billboard needs only the owner origin')
    const group = scene.children.find(child => child !== gltf.scene)!
    assert.deepEqual(group.position.toArray(), [2, 3, 4])
    group.quaternion.toArray().forEach((value, i) => close(value, camera.quaternion.toArray()[i]!))
    const mesh = group as THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
    const values = emitter.snapshot()[0]!.particles[0]!.value
    const first = new THREE.Matrix4()
    mesh.getMatrixAt(0, first)
    assert.equal(first.elements[12], Math.fround(values[0]!))
    assert.equal(first.elements[13], Math.fround(-values[1]!))
    const bounds = visibleBounds(mesh)
    const local = new THREE.Box3()
    const plane = new THREE.Mesh(mesh.geometry)
    for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, first)
        plane.matrixAutoUpdate = false
        plane.matrix.multiplyMatrices(mesh.matrixWorld, first)
        plane.updateMatrixWorld(true)
        local.union(new THREE.Box3().setFromObject(plane, true))
    }
    assert.deepEqual(bounds, local)
    assert.equal(mesh.material.blending, THREE.AdditiveBlending)
    assert.equal(mesh.material.map!.colorSpace, THREE.SRGBColorSpace)
    assert.equal(mesh.material.map!.flipY, false)
    assert.equal(mesh.material.map!.generateMipmaps, false)
    assert.equal(mesh.material.depthWrite, false); assert.equal(mesh.material.depthTest, false)
    emitter.reset(); assert.equal(scene.children.length, 1)
    emitter.dispose(); assert.deepEqual(calls, {dispose: 1, close: 1})
    emitter.dispose(); assert.deepEqual(calls, {dispose: 1, close: 1})
    assert.throws(() => emitter.trigger('mlp_arena_pony_defeat_02'))
})


test('late native events age the initialized burst and expired seeks create no fresh particles', async () => {
    const profile = fixture()
    profile.particle.timeWarp = 2
    profile.particle.min[0]![0] = -4750
    const {gltf} = fakeGLTF(profile), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    scene.add(gltf.scene)
    const emitter = await createNativeEmitters(gltf, scene, camera)
    try {
        emitter.trigger('mlp_arena_pony_defeat_02', 1)
        assert.equal(emitter.active, true)
        assert.equal(emitter.snapshot()[0]!.particles.length, 3)
        for (const particle of emitter.snapshot()[0]!.particles) {
            close(particle.age, 2)
            assert.equal(particle.segment, 1)
            close(particle.value[7]!, .5)
        }
        emitter.render()
        const group = scene.children.find(child => child !== gltf.scene)!
        const mesh = group as THREE.InstancedMesh
        const colors = mesh.geometry.attributes.color!
        for (let i = 0; i < mesh.count; i++) close(colors.getW(i), .5)
        emitter.reset()
        emitter.trigger('mlp_arena_pony_defeat_02', 1.5)
        assert.equal(emitter.active, false)
        assert.equal(emitter.snapshot().flatMap(instance => instance.particles).length, 0)
        assert.equal(scene.children.length, 1, 'expired catch-up must not retain an inactive GPU instance')
        emitter.trigger('mlp_arena_pony_defeat_02', 10)
        emitter.update(.1)
        assert.equal(emitter.active, false)
        assert.equal(scene.children.length, 1)
        emitter.trigger('mlp_arena_pony_defeat_02', 0)
        assert.equal(emitter.snapshot()[0]!.particles.length, 0, 'on-time events retain first-positive-update emission')
        emitter.update(.1)
        close(emitter.snapshot()[0]!.particles[0]!.age, 0)
    } finally { emitter.dispose() }
})
