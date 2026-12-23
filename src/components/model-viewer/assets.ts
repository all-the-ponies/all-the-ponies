import { fetchAsset } from '../../scripts/fetchAssets'
import type { NativeEvent } from './interactions'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

export interface GlbRef {
    path: string
    sha256: string
    bytes: number
}

export interface AssetRef extends GlbRef { rigKey: string }

export interface PrincessRewardRef extends GlbRef {
    animation: string
    frame: number
    modelScale: number
}

export type VisibilityCurve = {meshName: string, times: number[], values: boolean[]}

export interface AnimationRef extends AssetRef {
    id: string
    name: string
    duration: number
    eventBinding?: {version: 2, events: NativeEvent[], visibility: VisibilityCurve[]}
}

export interface ActorRef extends AssetRef {
    animations: AnimationRef[]
}

export interface AdditionalActorRef {
    model: ActorRef
    transform: number[]
    parentRoot: number
    controller: 'native-first-then-random-v1'
}

export interface ModelRef extends ActorRef {
    motionRoot?: number
    princessReward?: PrincessRewardRef
    wardrobe?: AssetRef
    preferredAnimations?: string[]
    additionalActor?: AdditionalActorRef
    interactions?: {version: 1, clickAnimations: string[], dizzyAnimation?: string}
}

const cataloguePath = 'models_3d.json'
const digestPattern = /^[a-f0-9]{64}$/

type AnimationBinding = [clip: number] | [clip: number, events: number, targets: [string, number][]]

interface Catalogue {
    schemaVersion: number
    models: Record<string, ModelRef>
    animationAssets?: AnimationRef[]
    animationBindings?: AnimationBinding[]
    animationEvents?: Omit<NonNullable<AnimationRef['eventBinding']>, 'visibility'>[]
    visibilityCurves?: Omit<VisibilityCurve, 'meshName'>[]
    bound: Map<number, AnimationRef>
    resolved: Set<string>
}

interface CatalogueRequest {
    version: string
    controller: AbortController
    promise: Promise<Catalogue>
    users: number
    pending: boolean
    timer?: ReturnType<typeof setTimeout>
}

let catalogueRequest: CatalogueRequest | undefined

function check(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message)
}

function checkAsset(value: AssetRef, expectedName?: string, kind: 'model' | 'animation' | 'wardrobe' = 'model') {
    check(value && digestPattern.test(value.sha256), 'Invalid 3D resource identity')
    // Asset keys, never URLs: createAssetUrl also accepts absolute URLs, which
    // must not let a catalogue choose a different host or a private endpoint.
    const path = /^models\/3d\/(anim\/)?([a-f0-9]{64})\/([A-Za-z0-9_-]+)\.glb$/.exec(value.path)
    const named = path && (!path[1] || kind === 'animation') && path[2] === value.sha256
        && (kind === 'wardrobe' || expectedName === undefined || path[3] === expectedName)
    const fixedName = /^models\/3d\/([A-Za-z0-9_-]+)\.glb$/.exec(value.path)?.[1]
    const fixed = kind === 'model' && expectedName !== undefined && fixedName !== undefined && value.path === `models/3d/${fixedName}.glb`
        && fixedName === expectedName
    const wardrobe = kind === 'wardrobe' && expectedName !== undefined && expectedName.length > 0
        && fixedName === `${expectedName}_wardrobe_${value.sha256}`
    check(value.path === `models/3d/${value.sha256}.glb` || named || fixed || wardrobe, 'Invalid 3D resource path')
    check(Number.isSafeInteger(value.bytes) && value.bytes > 0, 'Invalid 3D resource size')
}

function checkActor(model: ActorRef, playable = false, identity?: string) {
    checkAsset(model, identity)
    check(digestPattern.test(model.rigKey), 'Invalid 3D resource identity')
    if (playable) check(model.animations.length > 0, 'Invalid animation list')
    const ids = new Set<string>()
    for (const animation of model.animations) {
        check(typeof animation?.id === 'string' && animation.id.length > 0 && !ids.has(animation.id), 'Invalid animation identity')
        checkAsset(animation, animation.id, 'animation')
        check(typeof animation.name === 'string' && animation.name.length > 0, 'Invalid animation name')
        check(Number.isFinite(animation.duration) && (playable ? animation.duration > 0 : animation.duration >= 0), 'Invalid animation duration')
        check(animation.rigKey === model.rigKey, 'Animation rig is incompatible')
        if (Object.prototype.hasOwnProperty.call(animation, 'eventBinding')) {
            const binding = animation.eventBinding
            check(binding?.version === 2
                && Array.isArray(binding.events) && Array.isArray(binding.visibility), 'Unsupported animation event binding')
        }
        ids.add(animation.id)
    }
    return ids
}

function checkAdditionalActor(actor: AdditionalActorRef) {
    check(actor && actor.controller === 'native-first-then-random-v1', 'Unsupported additional actor controller')
    check(Number.isSafeInteger(actor.parentRoot) && actor.parentRoot >= 0, 'Invalid parent root index')
    checkActor(actor.model, true)
    check(actor.model.path === `models/3d/${actor.model.sha256}.glb`, 'Invalid additional actor model path')
    check(!Object.prototype.hasOwnProperty.call(actor, 'additionalActor')
        && !Object.prototype.hasOwnProperty.call(actor.model, 'additionalActor'), 'Nested additional actors are unsupported')
    const m = actor.transform
    check(Array.isArray(m) && m.length === 16 && m.every(Number.isFinite), 'Invalid additional actor transform')
    check([3, 7, 11].every(i => Math.abs(m[i]) <= 1e-6) && Math.abs(m[15] - 1) <= 1e-6, 'Non-affine additional actor transform')
    const lengths = [0, 4, 8].map(i => Math.hypot(m[i], m[i+1], m[i+2]))
    check(lengths.every(v => Number.isFinite(v) && v > 0 && Math.abs(v / lengths[0] - 1) <= 1e-6), 'Invalid additional actor scale')
    const columns = [0, 4, 8].map((i, j) => [m[i], m[i+1], m[i+2]].map(v => v / lengths[j]))
    const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0)
    const [a, b, c] = columns
    const cross = [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
    check(Math.abs(dot(a,b)) <= 1e-6 && Math.abs(dot(a,c)) <= 1e-6 && Math.abs(dot(b,c)) <= 1e-6
        && Math.abs(dot(cross,c) - 1) <= 1e-6, 'Invalid additional actor rotation')
}

async function fetchJson(path: string, signal: AbortSignal, version?: string) {
    signal.throwIfAborted()
    const response = await fetchAsset(path, {
        signal, version, credentials: 'omit', redirect: 'error', cache: 'no-cache', timeout: false,
    })
    const value: unknown = await response.json()
    signal.throwIfAborted()
    return value
}

/** Use ATP's uploaded manifest version, not a pre-upload JSON byte digest.
 * game-data rewrites JSON before upload; its manifest hashes the final bytes.
 * The manifest version selects the catalogue using the normal ATP asset URL.
 */
export async function resolveModel(identity: string, signal: AbortSignal): Promise<ModelRef | null> {
    const version = await readCatalogueVersion(signal)
    if (!version) return null
    const catalogue = await loadCatalogue(version, signal)
    const model = catalogueModel(catalogue, identity)
    console.log(identity, 'model', model)
    return model ? structuredClone(model) : null
}

async function readCatalogueVersion(signal: AbortSignal) {
    const manifest = await fetchJson('manifest.json', signal) as Record<string, unknown>
    check(manifest && typeof manifest === 'object' && !Array.isArray(manifest), 'Invalid asset manifest')
    const version = manifest[cataloguePath]
    if (catalogueRequest && catalogueRequest.version !== version) forgetCatalogue(catalogueRequest)
    if (!Object.prototype.hasOwnProperty.call(manifest, cataloguePath)) return null
    check(typeof version === 'string' && digestPattern.test(version), 'Invalid 3D catalogue version')
    return version
}

async function loadCatalogue(version: string, signal: AbortSignal): Promise<Catalogue> {
    signal.throwIfAborted()
    let request = catalogueRequest
    if (!request || request.version !== version) {
        if (request) forgetCatalogue(request)
        const controller = new AbortController()
        request = {version, controller, users: 0, pending: true,
            promise: fetchJson(cataloguePath, controller.signal, version).then(readCatalogue)}
        catalogueRequest = request
        const created = request
        void request.promise.then(() => { created.pending = false }, () => {
            created.pending = false
            forgetCatalogue(created)
        })
    }
    clearTimeout(request.timer)
    request.users++
    try {
        const catalogue = await waitForCatalogue(request.promise, signal)
        signal.throwIfAborted()
        return catalogue
    } finally {
        request.users--
        if (!request.users) {
            if (request.pending) {
                request.controller.abort()
                forgetCatalogue(request)
            } else if (catalogueRequest === request) {
                // The full catalogue is large; selected session data is cloned.
                const completed = request
                request.timer = setTimeout(() => forgetCatalogue(completed), 60_000)
            }
        }
    }
}

function waitForCatalogue(promise: Promise<Catalogue>, signal: AbortSignal): Promise<Catalogue> {
    return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, {once: true})
        void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
}

function forgetCatalogue(request: CatalogueRequest) {
    if (catalogueRequest !== request) return
    clearTimeout(request.timer)
    catalogueRequest = undefined
}

function readCatalogue(value: unknown): Catalogue {
    const catalogue = value as Catalogue
    check([1, 2, 3, 4, 5].includes(catalogue?.schemaVersion) && catalogue.models && typeof catalogue.models === 'object'
        && !Array.isArray(catalogue.models), 'Unsupported 3D catalogue')
    const table = catalogue.animationAssets
    if (catalogue.schemaVersion === 5) {
        check(Array.isArray(table) && Array.isArray(catalogue.animationBindings)
            && Array.isArray(catalogue.animationEvents) && Array.isArray(catalogue.visibilityCurves),
            'Missing shared animation data')
    } else if (Object.prototype.hasOwnProperty.call(catalogue, 'animationAssets')) {
        check(catalogue.schemaVersion === 4, 'Compact animation assets require catalogue version 4')
        check(Array.isArray(table), 'Invalid animation asset table')
    }
    catalogue.resolved = new Set()
    catalogue.bound = new Map()
    return catalogue
}

function tableEntry<T>(table: T[] | undefined, index: number, label: string): T {
    check(table && Number.isSafeInteger(index) && index >= 0 && index < table.length, `Invalid ${label} reference`)
    return table[index]!
}

function animationAt(catalogue: Catalogue, index: number): AnimationRef {
    const assets = catalogue.animationAssets
    if (catalogue.schemaVersion !== 5) return tableEntry(assets, index, 'compact animation asset')
    const cached = catalogue.bound.get(index)
    if (cached) return cached
    const row = tableEntry(catalogue.animationBindings, index, 'animation binding')
    check(Array.isArray(row) && (row.length === 1 || row.length === 3), 'Invalid animation binding')
    const clip = tableEntry(assets, row[0], 'animation asset')
    if (row.length === 1) return clip
    const events = tableEntry(catalogue.animationEvents, row[1], 'animation events')
    check(Array.isArray(row[2]), 'Invalid visibility targets')
    const visibility = row[2].map(([meshName, curve]) => ({
        ...tableEntry(catalogue.visibilityCurves, curve, 'visibility curve'), meshName,
    }))
    const animation = {...clip, eventBinding: {...events, visibility}}
    catalogue.bound.set(index, animation)
    return animation
}

function catalogueModel(catalogue: Catalogue, identity: string): ModelRef | null {
    if (!Object.prototype.hasOwnProperty.call(catalogue.models, identity)) return null
    const model = catalogue.models[identity]
    if (catalogue.resolved.has(identity)) return model
    function expandAnimations(actor: ActorRef) {
        check(actor && Array.isArray(actor.animations), 'Invalid animation list')
        actor.animations = (actor.animations as unknown[]).map(item => {
            if (typeof item === 'number') return animationAt(catalogue, item)
            check(item && typeof item === 'object' && !Array.isArray(item), 'Invalid animation reference')
            check(!Object.prototype.hasOwnProperty.call(item, 'asset'), 'Invalid compact animation reference')
            return item as AnimationRef
        })
    }
    expandAnimations(model)
    const ids = checkActor(model, false, identity)
    if (model.motionRoot !== undefined) check(Number.isSafeInteger(model.motionRoot) && model.motionRoot >= 0, 'Invalid native motion root')
    if (model.wardrobe !== undefined) {
        checkAsset(model.wardrobe, identity, 'wardrobe')
        check(model.wardrobe.rigKey === model.rigKey, 'Wardrobe rig is incompatible')
    }
    if (Object.prototype.hasOwnProperty.call(model, 'additionalActor')) {
        check(catalogue.schemaVersion >= 2, 'Additional actors require catalogue version 2 or later')
        expandAnimations(model.additionalActor?.model)
        checkAdditionalActor(model.additionalActor!)
    }
    if (Object.prototype.hasOwnProperty.call(model, 'interactions')) {
        const value = model.interactions
        check(catalogue.schemaVersion >= 3 && value?.version === 1, 'Unsupported interaction controller')
        check(Array.isArray(value.clickAnimations) && new Set(value.clickAnimations).size === value.clickAnimations.length
            && value.clickAnimations.every(id => ids.has(id)), 'Invalid click animation reference')
        check(value.dizzyAnimation === undefined || ids.has(value.dizzyAnimation), 'Invalid dizzy animation reference')
    }
    if (model.princessReward !== undefined) {
        const reward = model.princessReward
        check(catalogue.schemaVersion >= 4 && reward && digestPattern.test(reward.sha256) && reward.path === `models/3d/${reward.sha256}.glb`
            && Number.isSafeInteger(reward.bytes) && reward.bytes > 0 && ids.has(reward.animation)
            && Number.isSafeInteger(reward.frame) && reward.frame >= 0
            && Number.isFinite(reward.modelScale) && reward.modelScale > 0, 'Invalid princess reward binding')
    }
    if (model.preferredAnimations !== undefined) check(Array.isArray(model.preferredAnimations)
        && new Set(model.preferredAnimations).size === model.preferredAnimations.length
        && model.preferredAnimations.every(id => ids.has(id)), 'Invalid preferred animation reference')
    if (model.animations.some(animation => animation.eventBinding !== undefined))
        check(catalogue.schemaVersion >= 4 && model.interactions !== undefined, 'Animation event bindings require the native controller and catalogue version 4 or later')
    catalogue.resolved.add(identity)
    return model
}

export async function fetchBytes(ref: GlbRef, signal: AbortSignal): Promise<ArrayBuffer> {
    signal.throwIfAborted()
    const immutable = ref.path === `models/3d/${ref.sha256}.glb`
        || ref.path.startsWith(`models/3d/${ref.sha256}/`)
        || ref.path.startsWith(`models/3d/anim/${ref.sha256}/`)
        || ref.path.endsWith(`_wardrobe_${ref.sha256}.glb`)
    const response = await fetchAsset(ref.path, {
        signal, version: ref.sha256, credentials: 'omit', redirect: 'error',
        cache: immutable ? 'default' : 'no-cache', timeout: false,
    })
    const bytes = await response.arrayBuffer()
    signal.throwIfAborted()
    check(bytes.byteLength === ref.bytes, '3D resource size mismatch')
    return bytes
}

export function disposeGLTF(gltf: GLTF) {
    const geometries = new Set<any>(), materials = new Set<any>(), textures = new Set<any>()
    const skeletons = new Set<any>(), images = new Set<ImageBitmap>()
    for (const scene of gltf.scenes) scene.traverse((object: any) => {
        if (object.geometry) geometries.add(object.geometry)
        if (object.skeleton) skeletons.add(object.skeleton)
        for (const material of [object.material].flat().filter(Boolean)) {
            materials.add(material)
            for (const value of Object.values(material) as any[]) if (value?.isTexture) textures.add(value)
        }
    })
    for (const texture of textures) {
        if (typeof texture.source?.data?.close === 'function') images.add(texture.source.data)
        texture.dispose()
    }
    for (const image of images) image.close()
    for (const item of [...geometries, ...materials, ...skeletons]) item.dispose()
}

export async function loadGLB(ref: GlbRef, signal: AbortSignal): Promise<GLTF> {
    const bytes = await fetchBytes(ref, signal)
    // This profile embeds all buffers and images. Reject external dependencies
    // before GLTFLoader can fetch anything beyond the catalogue key.
    const header = new DataView(bytes)
    check(bytes.byteLength >= 20 && header.getUint32(0, true) === 0x46546c67
        && header.getUint32(4, true) === 2 && header.getUint32(8, true) === bytes.byteLength
        && header.getUint32(16, true) === 0x4e4f534a, 'Invalid GLB header')
    const length = header.getUint32(12, true)
    check(length <= bytes.byteLength - 20, 'Truncated GLB JSON')
    const document = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
    check([...(document.buffers ?? []), ...(document.images ?? [])].every(item => item.uri === undefined),
        'External GLB resources are unsupported')
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    signal.throwIfAborted()
    const gltf = await new GLTFLoader().parseAsync(bytes, '')
    if (signal.aborted) {
        disposeGLTF(gltf)
        signal.throwIfAborted()
    }
    return gltf
}
