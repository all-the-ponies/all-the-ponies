import { Mesh, MeshBasicMaterial, NoColorSpace, SkinnedMesh, Texture } from 'three'
import type { RenderItem } from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'

export function applyNativeDepth(model: GLTF) {
    model.scene.traverse(object => {
        if (!(object instanceof Mesh)) return
        for (const material of [object.material].flat()) {
            const depth = material.userData.atpNativeDepth
            if (depth === undefined) continue
            if (!depth || typeof depth.write !== 'boolean' || typeof depth.test !== 'boolean') {
                throw new Error('Invalid native depth state')
            }
            material.depthWrite = depth.write
            material.depthTest = depth.test
        }
    })
}

/** Preserve Three's transparent sort, using native submission order only at a tied depth. */
export function nativeTransparentSort(a: RenderItem, b: RenderItem) {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
    if (a.z !== b.z) return b.z - a.z
    const left = a.object, right = b.object
    if (a.material.transparent && b.material.transparent
        && left instanceof SkinnedMesh && right instanceof SkinnedMesh
        && left.skeleton && left.skeleton === right.skeleton) {
        const leftIndex = left.userData.atpNativeMeshIndex
        const rightIndex = right.userData.atpNativeMeshIndex
        if (Number.isInteger(leftIndex) && Number.isInteger(rightIndex) && leftIndex !== rightIndex) {
            return rightIndex - leftIndex
        }
    }
    return a.id - b.id
}

const maneVertex = `
#ifdef USE_SKINNING
attribute vec4 _native_joints;
attribute vec4 _native_weights;
uniform float atpNativeManePhase;

vec3 atpManeOffset(vec3 nativePosition) {
    vec4 anchors = vec4(equal(_native_joints, vec4(13.0))) + vec4(equal(_native_joints, vec4(15.0)));
    float freedom = clamp((1.0 - dot(_native_weights, anchors)) * (4.0 / 3.0), 0.0, 1.0);
    float loose = freedom * freedom;
    float attachment = loose * (3.0 - 2.0 * freedom);
    float cycle = atpNativeManePhase * 6.2831853;
    float travel = -0.062831853 * nativePosition.y;
    vec3 angles = vec3(2.0, 3.0, 1.0) * cycle
        - travel * vec3(1.0, 1.85, 0.5) + vec3(0.0, -0.65, 0.80);
    float tailMix = 0.35 * loose;
    float bend = 0.20 * freedom;
    float sweep = dot(sin(angles), vec3(1.0, tailMix, 0.18)) / (1.18 + tailMix);
    float roll = dot(cos(angles.xy), vec2(1.0, tailMix)) / (1.0 + tailMix);
    float amplitude = attachment * (13.5 + 1.5 * sin(cycle + 0.35)) * inversesqrt(1.0 + bend * bend);
    return vec3(0.0, roll * bend, sweep) * amplitude;
}
#endif
`

function bindMane(material: MeshBasicMaterial, map: Texture) {
    // The converter flips XYZ. Work in native space before Three skins in glTF space.
    // Scope the raw skin inputs to this program so standard glTF weights stay intact.
    // The native fragment samples the diffuse texture directly in display space.
    map.colorSpace = NoColorSpace
    material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <colorspace_fragment>', '')
        shader.uniforms.atpNativeManePhase = {get value() { return -map.offset.y }}
        shader.vertexShader = shader.vertexShader
            .replace('#include <skinning_pars_vertex>', '$&\n' + maneVertex)
            .replace('#include <skinbase_vertex>', '#define skinIndex _native_joints\n$&\n#undef skinIndex')
            .replace('#include <skinning_vertex>', `
#ifdef USE_SKINNING
transformed -= atpManeOffset(-position);
#endif
#define skinWeight _native_weights
#include <skinning_vertex>
#undef skinWeight
`)
    }
    material.customProgramCacheKey = () => 'atp-native-mane-v1'
    material.needsUpdate = true
}

/** The native Pony controller shares one CPU clock across its hair materials. */
export function nativeUVClock(model: GLTF) {
    type Clock = { version: 1, initial: number, speed: number, min: number, max: number }
    let settings: Clock | undefined
    let animatedMane = false
    const textures = new Set<Texture>()
    const manes = new Set<MeshBasicMaterial>()
    model.scene.traverse(object => {
        if (!(object instanceof Mesh)) return
        for (const material of [object.material].flat()) {
            const value = material.userData.atpNativeUVClock as Clock | undefined
            const map = (material as typeof material & { map?: Texture }).map
            if (material.userData.atpNativeMane === 1) {
                if (!(material instanceof MeshBasicMaterial) || !map?.isTexture || !(object instanceof SkinnedMesh)) {
                    throw new Error('Invalid native mane material')
                }
                const {position, _native_joints: joints, _native_weights: weights} = object.geometry.attributes
                if ([joints, weights].some(attr => attr?.itemSize !== 4 || attr.count !== position.count)) {
                    throw new Error('Native mane requires raw joint and weight attributes')
                }
                object.frustumCulled = false
                if (!manes.has(material)) {
                    bindMane(material, map)
                    manes.add(material)
                }
                animatedMane ||= value !== undefined
            }
            if (value === undefined) continue
            if (value?.version !== 1 || ![value.initial, value.speed, value.min, value.max].every(Number.isFinite)
                || value.speed <= 0 || value.min > value.max) {
                throw new Error('Invalid native material clock')
            }
            if (settings && (['initial', 'speed', 'min', 'max'] as const).some(key => settings![key] !== value[key])) {
                throw new Error('Conflicting native material clocks')
            }
            if (!map?.isTexture) throw new Error('Native material clock has no texture')
            settings = value
            textures.add(map)
        }
    })
    let clock = settings?.initial ?? 0
    return {
        active: Boolean(settings),
        animatedMane,
        update(delta: number) {
            if (!settings) return
            clock += delta * settings.speed
            if (clock > settings.max) clock = settings.min
            for (const texture of textures) texture.offset.y = -clock
        },
        snapshot: () => settings ? { clock, offsets: [...textures].map(t => t.offset.y) } : undefined,
    }
}
