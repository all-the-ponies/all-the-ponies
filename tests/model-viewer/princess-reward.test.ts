import {test} from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import {createPrincessReward, readPrincessRewardProfile} from '../../src/components/model-viewer/princess-reward'
import {startNativeClip} from '../../src/components/model-viewer/playback'

const frame = {rect:[0,0,8,8],offset:[-4,-4],uv:[0,0,1,1],ticks:1}
const particle = {texture:0,uv:[0,0,1,1],blend:'add',rate:4,lifetime:.5,timeWarp:1,speed:1,scale:1,
    capacity:4,force:[0,0,0,0],min:[[0,0,0,0,1,1,1,1,8,8],[0,0,0,0,1,1,1,0,8,8]],max:[[0,0,0,0,1,1,1,1,8,8],[0,0,0,0,1,1,1,0,8,8]]}
const profile = {revision:'native-princess-reward-v1',coordinateSpace:'native-world-2d',
    anchor:{reference:'pony-position',offsetScale:'pony-model-scale',offset:[0,-30]},
    trajectory:{directionX:[-1,1],minimumAbsX:.5,directionY:[-.5,-1],normalizeDirection:true,speed:17,timeScale:4,
        gravityY:13,horizontalMultiplier:.8,groundOffsetInteger:[-2,2],bounceY:-.7,bounceX:.3,stopAfterBounces:5,integration:'semi-implicit-euler',rotation:0,alpha:1},
    lifecycle:{autoRemoveSeconds:[1.1,1.2],removal:'instant',persistsAfterClip:true},
    firework:{...particle,particleCount:4,ownerLifetime:1},sparkle:{...particle,particleCount:-1,anchor:'shard-position'},
    shadow:{...frame,texture:1,heightDivisor:34,heightRatioClamp:[.01,1],scaleMultiplier:2.6},
    shards:[{id:'Gem',count:2,sprite:{texture:2,frames:[frame,{...frame,uv:[0,0,.5,1]}],ticksPerSecond:24,totalTicks:2,loop:true},scale:{nativeGraphic:1,divideByCameraScale:true,maximum:1.5}}]}
test('the same native currency callback renders its shards, shadows and sparks, catches up on seeks and expires',()=>{
    const parent = new THREE.Scene(), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35,1,.1,1000)
    camera.position.z = 100
    const reward = createPrincessReward(profile, new Map([0,1,2].map(i=>[i,new THREE.Texture()])),1,parent,scene,()=>.5)
    parent.position.set(10,0,-12)
    reward.trigger(0)
    reward.render(camera,512)
    const group = scene.children[0]!
    const shards=()=>group.children.filter(o=>o.visible&&o.renderOrder===102)
    parent.position.z += 32
    camera.rotation.y += .5
    reward.render(camera,512)
    assert.deepEqual(group.position.toArray(),[10,0,-12])
    assert.ok(group.quaternion.angleTo(camera.quaternion)<1e-6)
    assert.equal(shards().length,2)
    assert.equal(shards()[0].position.y,30)
    assert.deepEqual(group.children.filter(o=>o.visible).map(o=>o.renderOrder).sort(),[100,100,102,102])
    const samples=[]
    for(let i=0;i<30;i++)reward.update(1/60)
    reward.render(camera,512)
    assert.ok(group.children.some(o=>o.visible&&o.renderOrder===103))
    assert.ok(group.children.some(o=>o.visible&&o.renderOrder===101), 'each shard emits its continuous sparkle')
    samples.push(...shards()[0].position.toArray())
    reward.reset();reward.trigger(.5);reward.render(camera,512)
    assert.ok(shards()[0].position.distanceTo(new THREE.Vector3(...samples))<1e-8)
    for(let i=0;i<90;i++)reward.update(1/60)
    assert.equal(reward.active,false)
    reward.dispose()
    assert.equal(scene.children.length,0)
})

test('a photo seek reuses the reward for this cycle, while a loop or replay draws a new one', () => {
    let draw = .1
    const owner = new THREE.Group(), scene = new THREE.Scene()
    const reward = createPrincessReward(profile, new Map(), 1, owner, scene, () => draw)
    const mixer = new THREE.AnimationMixer(owner)
    const clip = Object.assign(new THREE.AnimationClip('reward', 2, []), {
        nativeEvents: [{frame: 15, type: 'PrincessReward'}], nativeFPS: 15,
    })
    const play = () => startNativeClip(mixer, clip as any, undefined, {reward, reset: reward.reset} as any, {repeat: true}).events
    try {
        const events = play()
        events.update(1.5)
        const first = reward.snapshot().shards
        assert.ok(first[0].x < 0)
        draw = .9
        events.reset()
        events.update(.5)
        assert.equal(reward.active, false)
        events.update(1.5)
        assert.deepEqual(reward.snapshot().shards, first)
        events.update(1.5, 1)
        const second = reward.snapshot().shards
        assert.ok(second[0].x > 0)
        draw = .1
        events.update(1.25, 1)
        events.reset()
        events.update(1.5, 1)
        assert.deepEqual(reward.snapshot().shards, second)
        play().update(1.5)
        assert.deepEqual(reward.snapshot().shards, first)
    } finally { reward.dispose() }
})

test('reward physics and particle emission agree across refresh rates and photo seeks', () => {
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    const reward = createPrincessReward(profile, new Map(), 1, new THREE.Group(), scene, () => .5)
    function pose() {
        reward.render(camera, 512)
        return scene.children[0]!.children.filter(mesh => mesh.visible).map(mesh => mesh.position.toArray())
    }
    try {
        reward.trigger(8 / 15)
        const target = pose()
        for (const hz of [30, 60, 120]) {
            reward.trigger(0)
            for (let i = 0; i < 8 * hz / 15; i++) reward.update(1 / hz)
            assert.deepEqual(pose(), target, `${hz} Hz`)
        }
    } finally { reward.dispose() }
})

test('either reward emitter can use a finite count or the native continuous sentinel', () => {
    const changed = structuredClone(profile)
    changed.firework.particleCount = -1
    changed.sparkle.particleCount = 1
    changed.sparkle.capacity = 1
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    const textures = new Map([0, 1, 2].map(index => [index, new THREE.Texture()]))
    const reward = createPrincessReward(readPrincessRewardProfile(changed), textures, 1, new THREE.Group(), scene, () => .5)
    try {
        reward.trigger(0)
        for (let i = 0; i < 45; i++) reward.update(1 / 60)
        reward.render(camera, 512)
        const visible = scene.children[0]!.children.filter(mesh => mesh.visible)
        assert.ok(visible.some(mesh => mesh.renderOrder === 103), 'the active firework keeps emitting')
        assert.ok(visible.every(mesh => mesh.renderOrder !== 101), 'each shard has exhausted its one sparkle')
    } finally { reward.dispose(); textures.forEach(texture => texture.dispose()) }

    for (const invalid of [-2, 0, 1.5, 2 ** 31]) {
        changed.sparkle.particleCount = invalid
        assert.throws(() => readPrincessRewardProfile(changed), /Invalid native princess reward/)
    }
})

test('rate-based effects retain due emissions until a native pool slot is free', () => {
    const changed = structuredClone(profile)
    Object.assign(changed.firework, {rate: 1, lifetime: 1.5, capacity: 1, ownerLifetime: 5})
    for (const row of changed.firework.max) row[0] = 10
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera()
    const textures = new Map([0, 1, 2].map(index => [index, new THREE.Texture()]))
    let draw = .1
    const reward = createPrincessReward(readPrincessRewardProfile(changed), textures, 1, new THREE.Group(), scene, () => draw)
    function fireworkPositions() {
        reward.render(camera, 512)
        return scene.children[0]!.children.filter(mesh => mesh.visible && mesh.renderOrder === 103).map(mesh => mesh.position.x)
    }
    try {
        reward.trigger(0)
        reward.update(1.25)
        assert.deepEqual(fireworkPositions(), [1])
        draw = .9
        reward.update(.5)
        assert.deepEqual(fireworkPositions(), [9])
    } finally { reward.dispose(); textures.forEach(texture => texture.dispose()) }
})
