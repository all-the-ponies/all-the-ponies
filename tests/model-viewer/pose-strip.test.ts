import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { VisibilityTrack } from '../../src/components/model-viewer/animation'
import { drawPoseStrip, visibleBounds } from '../../src/components/model-viewer/pose-strip'

test('bounds follow the current pose and only the vertices used by its index buffer', () => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([1, 0, 0, 4, 0, 0, 20, 0, 0], 3))
    geometry.setIndex([0, 1, 0])
    const mesh = new THREE.Mesh(geometry)
    assert.equal(visibleBounds(mesh).max.x, 4)
    mesh.position.x = 2
    assert.equal(visibleBounds(mesh).max.x, 6)
    geometry.setIndex([2, 1, 2])
    assert.equal(visibleBounds(mesh).min.x, 6)
    geometry.setIndex(null)
    assert.equal(visibleBounds(mesh).min.x, 3)
})

test('filmstrip samples both endpoints without touching the displayed pose or blink track', () => {
    const scene = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
    const prop = body.clone()
    const eye = body.clone()
    eye.visible = false
    scene.add(body, prop, eye)
    body.position.x = 7
    const blink = new VisibilityTrack(prop.uuid + '.visible', [0, 7 / 30], [false, true])
    Object.assign(blink, {createInterpolant() { throw new Error('live blink state touched') }})
    const clip = Object.assign(new THREE.AnimationClip('move', 1, [
        new THREE.VectorKeyframeTrack(body.uuid + '.position', [0, 1], [0, 0, 0, 3, 0, 0]), blink,
    ]), {nativeFPS: 30, nativeVisibility: {owns: () => false},
        nativeEvents: [{type: 'EyeSet', frame: 7, state: 'Closed'}]})
    const samples: Array<[number, boolean, boolean]> = []
    let target: THREE.WebGLRenderTarget | null = null
    const mainCamera = new THREE.PerspectiveCamera()
    mainCamera.position.z = 100
    mainCamera.updateMatrixWorld()
    const sortedMesh = new THREE.SkinnedMesh(undefined, new THREE.MeshBasicMaterial({transparent: true}))
    sortedMesh.userData.atpNativeMeshIndex = 0
    const owner = new THREE.Group()
    owner.add(sortedMesh)
    const native = {id: sortedMesh.id, object: sortedMesh, material: sortedMesh.material, groupOrder: 0, renderOrder: 0, z: 0} as THREE.RenderItem
    const particle = {...native, object: new THREE.Mesh(), z: 20}
    let sort: (a: THREE.RenderItem, b: THREE.RenderItem) => number
    const renderer = {
        setTransparentSort(compare: typeof sort) { sort = compare },
        getRenderTarget: () => target,
        setRenderTarget(value: THREE.WebGLRenderTarget | null) { target = value },
        render(copy: THREE.Scene, view: THREE.Camera) {
            view.updateMatrixWorld()
            assert.ok(sort(native, particle) > 0)
            const [actor, item, expression] = copy.children[0].children
            samples.push([actor.position.x, item.visible, expression.visible])
        },
        readRenderTargetPixels() {},
    }
    const canvas = {clientWidth: 240, clientHeight: 48, getContext: () => ({
        createImageData: (w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4)}),
        putImageData() {},
    })}
    const parser = {
        associations: new Map([[eye, {nodes: 0}]]),
        json: {nodes: [{extras: {atpNativeMeshIndex: 1, atpDefaultVisible: true}}],
            extras: {atpInteractions: {eyes: {Open: [1], Closed: []}}}},
    }
    drawPoseStrip(canvas as any, renderer as any, mainCamera, {scene, parser} as any, clip as any)
    assert.deepEqual(samples[0], [0, false, true])
    assert.deepEqual(samples[1].slice(1), [true, false], 'authored visibility and eye events take effect on frame seven')
    const [x, shown, open] = samples.at(-1)!
    assert.ok(Math.abs(x - 2.9) < 1e-6)
    assert.deepEqual([shown, open], [true, false])
    assert.equal(body.position.x, 7)
    assert.equal(prop.visible, true)
    assert.equal(eye.visible, false)
    assert.equal(target, null)
    assert.ok(sort!(native, particle) < 0, 'use the live camera again after sampling')
})
