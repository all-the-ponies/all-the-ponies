import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, NoColorSpace, PerspectiveCamera, Scene, ShaderLib, SkinnedMesh, SRGBColorSpace, Texture, Uint16BufferAttribute } from 'three'
import type { RenderItem } from 'three'
import { nativeTransparentSort, nativeUVClock, prepareNativeDraw } from '../../src/components/model-viewer/native-materials'

function fixture() {
    const scene = new Scene()
    const materials = [0,1,2].map(() => new MeshBasicMaterial({map: new Texture()}))
    for (const material of materials) scene.add(new Mesh(new BoxGeometry(), material))
    const settings = { version: 1, initial: 1, speed: .15, min: -2, max: 2 }
    for (const m of materials.slice(1)) {
        m.userData.atpNativeUVClock = {...settings}
        m.map!.offset.y = .528
    }
    return {gltf: {scene} as any, materials}
}

test('hair keeps its initial GPU offset until tick, then uses one shared CPU clock', () => {
    const {gltf, materials} = fixture()
    const clock = nativeUVClock(gltf)
    assert.equal(materials[1].map!.offset.y, .528)
    clock.update(0)
    assert.equal(materials[1].map!.offset.y, -1)
    clock.update(1)
    assert.equal(materials[1].map!.offset.y, -1.15)
    assert.equal(materials[2].map!.offset.y, -1.15)
    assert.equal(materials[0].map!.offset.y, 0)
    assert.equal(materials[1].opacity, 1)
})

test('hair resets only after crossing the threshold even when the reset value is higher', () => {
    const {gltf, materials} = fixture()
    for (const material of materials.slice(1)) {
        Object.assign(material.userData.atpNativeUVClock, {initial: -3, speed: 1, min: 2, max: -2})
    }
    const clock = nativeUVClock(gltf)
    clock.update(1)
    assert.equal(materials[1].map!.offset.y, 2)
    clock.update(.5)
    assert.equal(materials[1].map!.offset.y, -2)
    clock.update(1)
    assert.equal(materials[1].map!.offset.y, -2)
})

test('ordinary material stays static and native depth state remains independent', () => {
    const {gltf, materials} = fixture()
    for (const material of materials) {
        delete material.userData.atpNativeUVClock
        material.userData.atpNativeDepth = {write: false, test: true}
    }
    prepareNativeDraw(gltf)
    const clock = nativeUVClock(gltf)
    assert.equal(clock.active, false)
    clock.update(10)
    assert.equal(materials[0].depthWrite, false)
    assert.equal(materials[0].depthTest, true)
    assert.equal(materials[1].map!.offset.y, .528)
})

test('only skinned parts opt out of rest-pose frustum culling', () => {
    const scene = new Scene()
    const body = new SkinnedMesh(), coat = new SkinnedMesh(), prop = new Mesh()
    body.userData.atpNativeMeshIndex = 0
    coat.userData.atpNativeMeshIndex = 1
    scene.add(body, coat, prop)
    prepareNativeDraw({scene} as any)
    assert.equal(body.frustumCulled, false)
    assert.equal(coat.frustumCulled, false)
    assert.equal(prop.frustumCulled, true)
})

test('new mane phases use the texture clock without changing standard skin attributes', () => {
    const {gltf, materials} = fixture()
    const geometry = new BoxGeometry()
    const count = geometry.attributes.position.count * 4
    const weights = new Float32BufferAttribute(new Float32Array(count).fill(.25), 4)
    geometry.setAttribute('skinWeight', weights)
    geometry.setAttribute('_native_weights', new Float32BufferAttribute(new Float32Array(count).fill(.2), 4))
    geometry.setAttribute('_native_joints', new Uint16BufferAttribute(new Uint16Array(count).fill(13), 4))
    const marked = new SkinnedMesh(geometry, materials[1])
    gltf.scene.remove(gltf.scene.children[1])
    gltf.scene.add(marked)
    materials[1].map!.colorSpace = SRGBColorSpace
    materials[1].userData.atpNativeMane = 1
    const shader = { ...ShaderLib.basic, uniforms: {} } as Parameters<typeof materials[1]['onBeforeCompile']>[0]

    prepareNativeDraw(gltf)
    const clock = nativeUVClock(gltf)
    materials[1].onBeforeCompile(shader, undefined!)
    assert.equal(materials[1].map!.colorSpace, NoColorSpace)
    assert.doesNotMatch(shader.fragmentShader, /#include <colorspace_fragment>/)
    const phase = shader.uniforms.atpNativeManePhase
    assert.ok(phase)
    assert.equal(phase.value, -.528)
    assert.notEqual(materials[1].customProgramCacheKey(), materials[2].customProgramCacheKey())
    assert.match(shader.vertexShader, /#define skinWeight _native_weights\s+#include <skinning_vertex>/)
    assert.equal(geometry.attributes.skinWeight, weights)
    assert.equal(marked.frustumCulled, false)

    clock.update(0)
    assert.equal(phase.value, 1)
    clock.update(10)
    assert.equal(phase.value, -2)
    assert.equal(materials[1].map!.offset.y, 2)
    assert.equal(materials[2].map!.offset.y, 2)
    assert.equal(materials[0].map!.offset.y, 0)
})

test('RK draws both GLB layouts in native order at any angle and keeps equal-depth actors in submission order', () => {
    const camera = new PerspectiveCamera(35, 1, .1, 200)
    const scene = new Scene(), pony = new Group(), pet = new Group(), primitives = new Group()
    const associations = new Map()
    const material = new MeshBasicMaterial({transparent: true})
    const add = (group: Group, name: string, depth: number, index: number, interactive: boolean) => {
        const mesh = new SkinnedMesh(undefined, material)
        mesh.name = name
        mesh.userData.testDepth = depth
        if (interactive) mesh.userData.atpNativeMeshIndex = index
        associations.set(mesh, {meshes: interactive ? index : 0, primitives: interactive ? 0 : index})
        group.add(mesh)
        return mesh
    }
    const mane = add(pony, 'glasses', 30, 84, true)
    add(pony, 'eyes', -10, 95, true)
    add(pony, 'body', 80, 85, true)
    add(primitives, 'fur', 100, 0, false)
    add(primitives, 'wings', -50, 1, false)
    pet.add(primitives)
    const fx = new Mesh(undefined, material)
    fx.name = 'fx'
    fx.renderOrder = 101
    scene.add(pet, pony, fx) // Scene submission deliberately differs from object creation.
    for (const actor of [pony, pet]) prepareNativeDraw({scene: actor, parser: {associations}} as any)
    const sort = nativeTransparentSort(camera)
    function draws(eyeZ: number) {
        camera.position.z = eyeZ
        camera.lookAt(0, 0, 0)
        camera.updateMatrixWorld()
        scene.updateMatrixWorld()
        const items: RenderItem[] = []
        scene.traverseVisible(mesh => {
            if (mesh instanceof Mesh) items.push({id: mesh.id, object: mesh, material, z: mesh.userData.testDepth ?? 0,
                groupOrder: 0, renderOrder: mesh.renderOrder} as RenderItem)
        })
        return items.sort(sort).map(item => item.object.name)
    }
    assert.deepEqual(draws(20), ['wings', 'fur', 'eyes', 'body', 'glasses', 'fx'])
    pet.position.z = 4
    assert.deepEqual(draws(20), ['eyes', 'body', 'glasses', 'wings', 'fur', 'fx'])
    assert.deepEqual(draws(-20), ['wings', 'fur', 'eyes', 'body', 'glasses', 'fx'])
    mane.visible = false
    assert.deepEqual(draws(-20), ['wings', 'fur', 'eyes', 'body', 'fx'])
})
