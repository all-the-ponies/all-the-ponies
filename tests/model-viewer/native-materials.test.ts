import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial, NoColorSpace, Scene, ShaderLib, SkinnedMesh, SRGBColorSpace, Texture, Uint16BufferAttribute } from 'three'
import { nativeUVClock, applyNativeDepth } from '../../src/components/model-viewer/native-materials'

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

test('ordinary material stays static and native depth state remains independent', () => {
    const {gltf, materials} = fixture()
    for (const material of materials) {
        delete material.userData.atpNativeUVClock
        material.userData.atpNativeDepth = {write: false, test: true}
    }
    applyNativeDepth(gltf)
    const clock = nativeUVClock(gltf)
    assert.equal(clock.active, false)
    clock.update(10)
    assert.equal(materials[0].depthWrite, false)
    assert.equal(materials[0].depthTest, true)
    assert.equal(materials[1].map!.offset.y, .528)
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
