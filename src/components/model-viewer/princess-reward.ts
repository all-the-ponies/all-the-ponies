import * as THREE from 'three'
import {loadGLB, disposeGLTF, type PrincessRewardRef} from './assets'
import {replayRandom} from './replay-random'

type Frame = {rect: number[], offset: number[], uv: number[], ticks: number}
type ParticleProfile = {texture: number, uv: number[], blend: 'alpha' | 'add', rate: number, lifetime: number,
    timeWarp: number, speed: number, scale: number, capacity: number, force: number[], min: number[][], max: number[][],
    particleCount: number}
type ShardProfile = {id: string, count: number, sprite: {texture: number, frames: Frame[], ticksPerSecond: number, totalTicks: number},
    scale: {nativeGraphic: number, maximum: number}}
type Profile = {
    revision: string, coordinateSpace: string, anchor: {offset: number[]},
    trajectory: {directionX: number[], directionY: number[], minimumAbsX: number, speed: number, timeScale: number,
        gravityY: number, horizontalMultiplier: number, groundOffsetInteger: number[], bounceY: number, bounceX: number,
        stopAfterBounces: number, rotation: number, alpha: number},
    lifecycle: {autoRemoveSeconds: number[], persistsAfterClip: boolean},
    firework: ParticleProfile & {ownerLifetime: number}, sparkle: ParticleProfile, shards: ShardProfile[],
    shadow: Frame & {texture: number, heightDivisor: number, heightRatioClamp: number[], scaleMultiplier: number},
}
type Particle = {age: number, value: number[], delta: number[], velocity: number[]}
type Source = {profile: ParticleProfile, particles: Particle[], credit: number, emitted: number}
type Shard = {definition: ShardProfile, x: number, y: number, vx: number, vy: number,
    ground: number, bounces: number, lifetime: number, sparkle: Source}

const positive = (v: number) => Number.isFinite(v) && v > 0
const vector = (v: number[], length: number) => Array.isArray(v) && v.length === length && v.every(Number.isFinite)
const textureIndex = (id: number) => Number.isSafeInteger(id) && id >= 0
const validFrame = (f: Frame) => f && vector(f.rect, 4) && vector(f.offset, 2) && vector(f.uv, 4)
    && f.rect[2] > 0 && f.rect[3] > 0
function validParticle(p: ParticleProfile) {
    return p && textureIndex(p.texture) && vector(p.uv, 4) && ['alpha', 'add'].includes(p.blend)
        && [p.rate,p.lifetime,p.timeWarp,p.speed,p.scale,p.capacity].every(positive) && Number.isSafeInteger(p.capacity)
        && (p.particleCount === -1 || Number.isInteger(p.particleCount) && p.particleCount > 0 && p.particleCount < 2 ** 31)
        && vector(p.force, 4) && [p.min,p.max].every(rows => Array.isArray(rows) && rows.length === 2 && rows.every(row => vector(row, 10)))
}
export function readPrincessRewardProfile(profile: Profile) {
    const t = profile?.trajectory, s = profile?.shadow
    if (profile?.revision !== 'native-princess-reward-v1' || profile.coordinateSpace !== 'native-world-2d'
        || !vector(profile.anchor?.offset, 2) || !vector(profile.lifecycle?.autoRemoveSeconds, 2)
        || !profile.lifecycle.autoRemoveSeconds.every(positive) || !profile.lifecycle.persistsAfterClip
        || !t || ![t.directionX,t.directionY,t.groundOffsetInteger].every(pair => vector(pair, 2))
        || ![t.minimumAbsX,t.speed,t.timeScale,t.stopAfterBounces].every(positive)
        || ![t.gravityY,t.horizontalMultiplier,t.bounceY,t.bounceX,t.rotation,t.alpha].every(Number.isFinite)
        || !validParticle(profile.firework) || !positive(profile.firework.ownerLifetime)
        || !validParticle(profile.sparkle)
        || !validFrame(s) || !textureIndex(s.texture) || !positive(s.heightDivisor)
        || !positive(s.scaleMultiplier) || !vector(s.heightRatioClamp, 2)
        || !Array.isArray(profile.shards) || !profile.shards.length || !profile.shards.every(row => {
            const sprite = row?.sprite
            return Number.isSafeInteger(row?.count) && row.count > 0 && textureIndex(sprite?.texture)
                && positive(row.scale?.nativeGraphic) && positive(row.scale.maximum) && positive(sprite.ticksPerSecond)
                && Array.isArray(sprite.frames) && sprite.frames.length > 0 && sprite.frames.every(frame =>
                    validFrame(frame) && Number.isSafeInteger(frame.ticks) && frame.ticks > 0)
                && sprite.totalTicks === sprite.frames.reduce((sum, frame) => sum + frame.ticks, 0)
        })) throw new Error('Invalid native princess reward')
    return profile
}

function particleSource(profile: ParticleProfile): Source { return {profile, particles: [], credit: 0, emitted: 0} }

function advanceSource(source: Source, seconds: number, random: () => number) {
    const p = source.profile, dt = seconds * p.timeWarp
    for (const particle of source.particles) {
        const {value, delta, velocity} = particle
        particle.age += dt
        for (let i=0; i<3; i++) velocity[i] += p.force[i] * dt
        const norm = Math.hypot(...velocity)
        if (norm > 0) for (let i=0; i<3; i++) velocity[i] += velocity[i] / norm * p.force[3] * dt
        for (let i=0; i<10; i++) value[i] += (i < 3 ? velocity[i] : delta[i]) * dt / p.lifetime
    }
    source.particles = source.particles.filter(particle => particle.age < p.lifetime)
    source.credit += dt * p.rate
    while (source.credit > 0 && source.particles.length < p.capacity &&
        (p.particleCount === -1 || source.emitted < p.particleCount)) {
        source.credit--
        const [start, end] = p.min.map((row,j) => row.map((low,i) => low + (p.max[j][i] - low) * random()))
        const delta = end.map((n,i) => n - start[i])
        source.particles.push({age: 0, value: start, delta, velocity: delta.slice(0,3).map(n => n * p.speed)})
        source.emitted++
    }
}

export function createPrincessReward(d: Profile, textures: Map<number, THREE.Texture>, modelScale: number,
    owner: THREE.Object3D, scene: THREE.Scene, draw: () => number) {
    const group = new THREE.Group()
    group.name = 'native-princess-reward'
    group.scale.setScalar(1 / modelScale)
    scene.add(group)
    const meshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = []
    const origin = new THREE.Vector3()
    let random = draw
    const sample = (range: number[]) => range[0] + (range[1] - range[0]) * random()
    const x0 = d.anchor.offset[0] * modelScale, y0 = d.anchor.offset[1] * modelScale
    const t = d.trajectory
    let age = 0, elapsed = 0, used = 0, shards: Shard[] = [], firework: Source | undefined
    // Keep the same integration steps when displaying, seeking or exporting a reward.
    const dt = 1 / 60
    function update(delta: number) {
        if (!shards.length && !firework) return
        elapsed += delta
        while (age + dt <= elapsed + 1e-10 && (shards.length || firework)) step()
    }
    function step() {
        age += dt
        shards = shards.filter(s => age < s.lifetime)
        for (const s of shards) {
            if (s.bounces < t.stopAfterBounces) {
                const step = dt * t.timeScale
                s.vy += t.gravityY * step
                s.x += s.vx * step * t.horizontalMultiplier
                s.y += s.vy * step
                if (s.y >= s.ground) { s.y = s.ground; s.vy *= t.bounceY; s.vx *= t.bounceX; s.bounces++ }
            }
            advanceSource(s.sparkle, dt, random)
        }
        if (age >= d.firework.ownerLifetime) firework = undefined
        if (firework) advanceSource(firework, dt, random)
    }
    function reset() {
        age = elapsed = 0
        random = draw
        shards = []
        firework = undefined
        for (const mesh of meshes) mesh.visible = false
    }
    function trigger(elapsed: number, choices?: number[]) {
        reset()
        if (choices) random = replayRandom(choices, draw)
        owner.getWorldPosition(group.position)
        firework = particleSource(d.firework)
        for (const definition of d.shards) for (let i=0; i<definition.count; i++) {
            let vx = sample(t.directionX)
            if (Math.abs(vx) < t.minimumAbsX) vx = (vx <= 0 ? -1 : 1) * t.minimumAbsX
            const vy = sample(t.directionY), speed = t.speed / Math.hypot(vx,vy)
            const ground = t.groundOffsetInteger
            shards.push({definition, x: x0, y: y0, vx: vx * speed, vy: vy * speed,
                ground: ground[0] + Math.floor(random() * (ground[1] - ground[0] + 1)), bounces: 0,
                lifetime: sample(d.lifecycle.autoRemoveSeconds), sparkle: particleSource(d.sparkle)})
        }
        update(elapsed)
    }
    function quad(texture: number, uv: number[], x: number, y: number, w: number, h: number, order: number,
        alpha: number, angle: number, color?: number[], additive = false) {
        let mesh = meshes[used++]
        if (!mesh) {
            mesh = new THREE.Mesh(new THREE.PlaneGeometry(1,1), new THREE.MeshBasicMaterial({
                transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
            }))
            meshes.push(mesh)
            group.add(mesh)
        }
        mesh.visible = true
        mesh.position.set(x,-y,0)
        mesh.scale.set(w,h,1)
        mesh.rotation.z = -angle
        mesh.renderOrder = order
        const mat = mesh.material
        mat.map = textures.get(texture)
        mat.opacity = THREE.MathUtils.clamp(alpha,0,1)
        mat.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending
        if (color) mat.color.setRGB(color[4],color[5],color[6], THREE.SRGBColorSpace)
        else mat.color.setHex(0xffffff)
        const attr = mesh.geometry.attributes.uv
        attr.setXY(0,uv[0],uv[1]); attr.setXY(1,uv[2],uv[1])
        attr.setXY(2,uv[0],uv[3]); attr.setXY(3,uv[2],uv[3])
        attr.needsUpdate = true
    }
    function sprite(tex: number, frame: Frame, x: number, y: number, scale: number, alpha: number, order: number) {
        const width = frame.rect[2]*scale, height = frame.rect[3]*scale
        quad(tex, frame.uv, x + frame.offset[0]*scale + width/2, y + frame.offset[1]*scale + height/2,
            width, height, order, alpha, t.rotation)
    }
    function drawParticles(source: Source, x: number, y: number, order: number) {
        const {profile} = source, scale = profile.scale
        for (const {value:v} of source.particles) {
            quad(profile.texture, profile.uv, x+v[0]*scale, y+v[1]*scale, Math.abs(v[8]*scale), Math.abs(v[9]*scale),
                order, v[7], THREE.MathUtils.degToRad(v[3]), v, profile.blend === 'add')
        }
    }
    function render(view: THREE.Camera, viewportHeight: number) {
        used = 0
        if (shards.length || firework) {
            view.getWorldQuaternion(group.quaternion)
            const depth = Math.abs(origin.copy(group.position).applyMatrix4(view.matrixWorldInverse).z)
            const camera = view as THREE.PerspectiveCamera
            const pixelsPerUnit = viewportHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * Math.max(camera.near, depth))
            for (const shard of shards) {
                const {definition, x, y} = shard, {shadow} = d
                const ratio = THREE.MathUtils.clamp(Math.abs(y - shard.ground)/shadow.heightDivisor, shadow.heightRatioClamp[0],shadow.heightRatioClamp[1])
                const scale = Math.min(definition.scale.maximum, definition.scale.nativeGraphic * modelScale / pixelsPerUnit)
                sprite(shadow.texture, shadow, x, shard.ground, scale * (1-ratio) * shadow.scaleMultiplier, 1-ratio, 100)
                drawParticles(shard.sparkle,x,y,101)
                const frames = definition.sprite.frames
                let tick = Math.floor(age * definition.sprite.ticksPerSecond + 1e-9) % definition.sprite.totalTicks, frame = 0
                while (tick >= frames[frame].ticks) tick -= frames[frame++].ticks
                sprite(definition.sprite.texture, frames[frame], x, y, scale, t.alpha, 102)
            }
            if (firework) drawParticles(firework,x0,y0,103)
        }
        for (let i=used; i<meshes.length; i++) meshes[i].visible = false
    }
    return {trigger, update, render, reset, get active() { return !!(shards.length || firework) },
        snapshot: () => ({name:group.name,age,shards:shards.map(s=>({id:s.definition.id,x:s.x,y:s.y,bounces:s.bounces}))}),
        dispose() { group.removeFromParent(); for (const mesh of meshes) { mesh.geometry.dispose(); mesh.material.dispose() } },
    }
}

/** Only the matching native interaction needs these three texture atlases. */
export function princessRewardController(ref: PrincessRewardRef, owner: THREE.Object3D, scene: THREE.Scene, random: () => number) {
    let reward: ReturnType<typeof createPrincessReward> | undefined
    const textures = new Map<number,THREE.Texture>()
    async function prepare(signal: AbortSignal) {
        if (reward) return
        const gltf = await loadGLB(ref,signal)
        const loaded = new Map<number,THREE.Texture>()
        try {
            const d = readPrincessRewardProfile(gltf.parser.json.extras?.atpPrincessReward)
            for (const index of new Set([d.firework.texture, d.sparkle.texture,d.shadow.texture,...d.shards.map(s=>s.sprite.texture)])) {
                const image = gltf.parser.json.images?.[gltf.parser.json.textures?.[index]?.source]
                if (image?.mimeType !== 'image/png' || !Number.isInteger(image.bufferView)) throw new Error('Missing native reward texture')
                const texture: THREE.Texture = await gltf.parser.getDependency('texture', index)
                loaded.set(index,texture)
                signal.throwIfAborted()
                texture.colorSpace = THREE.SRGBColorSpace
                texture.flipY = false
                texture.minFilter = texture.magFilter = THREE.LinearFilter
                texture.generateMipmaps = false
                texture.needsUpdate = true
            }
            reward = createPrincessReward(d, loaded, ref.modelScale, owner, scene, random)
            for (const [index,texture] of loaded) textures.set(index,texture)
        } catch (error) {
            disposeAtlases(loaded)
            throw error
        } finally { disposeGLTF(gltf) }
    }
    return {ref,prepare,trigger: (elapsed: number, choices?: number[]) => reward!.trigger(elapsed, choices),
        update: (delta: number) => reward?.update(delta),
        render: (camera: THREE.Camera,height: number) => reward?.render(camera,height),
        reset: () => reward?.reset(), get active() {return !!reward?.active}, snapshot: () => reward?.snapshot(),
        dispose() {reward?.dispose();disposeAtlases(textures)},
    }
}
function disposeAtlases(textures: Map<number, THREE.Texture>) {
    for (const texture of textures.values()) {
        texture.dispose()
        const image = texture.source.data as ImageBitmap | null
        image?.close?.()
    }
    textures.clear()
}
