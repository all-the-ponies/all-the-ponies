import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Box2, Box3, PerspectiveCamera, Vector2, Vector3} from 'three'
import {captureOrbit, captureWindow, fitWebP, includePose, measureAlpha, probeWindow} from '../../src/components/model-viewer/webp-framing'

test('a turntable follows the frozen pose without tilting the selected view', () => {
    const view = new PerspectiveCamera()
    view.position.set(3, 5, 4)
    const rest = new Vector3(0, 5, 0)
    const pose = new Box3(new Vector3(1, 120, -3), new Vector3(5, 130, 3))
    const {target, direction} = captureOrbit(view, rest, pose)
    assert.deepEqual(target, new Vector3(3, 125, 0))
    assert.deepEqual(direction, new Vector3(3, 0, 4).normalize())
    assert.deepEqual(captureOrbit(view, rest).target, new Vector3(0, 5, 0))
})

test('a frozen pose keeps its world bounds throughout a turntable orbit', () => {
    const view = new PerspectiveCamera()
    const target = new Vector3(1, 0, 0)
    const pose = new Box3(new Vector3(2, 1, -3), new Vector3(4, 3, 5))
    const original = pose.clone()
    const envelope = new Box3(), expected = new Box3()
    for (let frame = 0; frame < 600; frame++) {
        const angle = frame * Math.PI / 300
        view.position.set(12 * Math.cos(angle), 4, 12 * Math.sin(angle))
        view.lookAt(target)
        includePose(expected, original.clone(), view, target)
        includePose(envelope, pose, view, target)
    }
    assert.deepEqual(pose, original)
    assert.deepEqual(envelope, expected)
})

test('all poses, including a detached object at the side of a later frame, fit one perspective window', () => {
    const view = new PerspectiveCamera(35, 3, 0.1, 2000)
    view.position.z = 10
    view.setViewOffset(800, 300, 160, -80, 800, 300)
    const target = new Vector3()
    const envelope = new Box3()
    includePose(envelope, new Box3(new Vector3(-1,-1,-1), new Vector3(1,1,1)), view, target)
    includePose(envelope, new Box3(new Vector3(17,-4,9), new Vector3(18,-3,10)), view, target)
    const fit = probeWindow(envelope, 5)
    assert.ok(fit.distance > 10)
    view.position.z = fit.distance
    view.updateMatrixWorld()
    captureWindow(view, fit.window)
    for (const point of [new Vector3(-1,-1,-1), new Vector3(18,-4,10)]) {
        const p = point.project(view)
        assert.ok(Math.abs(p.x)<1 && Math.abs(p.y)<1)
    }
})

test('union alpha includes faint edges and a distant particle, and uses the reference subject pixel density', () => {
    const pixels = new Uint8ClampedArray(16*16*4)
    for (const [x,y,a] of [[4,7,1],[9,9,255],[13,7,2]]) pixels[(y*16+x)*4+3]=a
    const basis = new Box2(new Vector2(-1,-1),new Vector2(1,1))
    const result = fitWebP(measureAlpha(pixels,16,16),16,16,basis,1.5 / 512,16383)
    assert.equal(result.width,512)
    assert.ok(result.height<=230)
    assert.ok(result.window.min.x < -.5 && result.window.max.x > .75)
    assert.ok(result.window.min.y < -.25 && result.window.max.y > .125)
    const a = result.window.getSize(new Vector2())
    assert.ok(Math.abs(a.x/a.y-result.width/result.height)<1e-7)
})

test('a remote particle expands the picture without scaling down its subject', () => {
    const field = new Box2(new Vector2(0,0), new Vector2(8,2))
    const result = fitWebP(new Box2(new Vector2(0,0),new Vector2(800,200)),800,200,field,2/512,16383)
    assert.ok(result.width > 2048)
    const size = result.window.getSize(new Vector2())
    assert.ok(Math.abs(2 * result.width / size.x - 512) < 1e-8)
    const limited = fitWebP(new Box2(new Vector2(0,0),new Vector2(800,200)),800,200,field,2/512,1024)
    assert.equal(limited.width,1024)
    assert.ok(limited.window.containsBox(field))
})
