import * as THREE from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { VisibilityTrack, type BoundAnimation } from './animation'
import { nativeTransparentSort } from './native-materials'

const referencedVertices = new WeakMap<THREE.BufferAttribute, number[]>()

/** Shared position buffers can contain unused vertices; fit rendered triangles. */
export function visibleBounds(root: THREE.Object3D, allowEmpty = false) {
    const box = new THREE.Box3()
    const point = new THREE.Vector3()
    const instanceWorld = new THREE.Matrix4()
    root.updateMatrixWorld(true)
    root.traverseVisible(object => {
        if (!(object instanceof THREE.Mesh)) return
        const position = object.geometry.attributes.position
        const indexBuffer = object.geometry.index
        let used = indexBuffer && referencedVertices.get(indexBuffer)
        if (indexBuffer && !used) {
            used = Array.from(new Set<number>(indexBuffer.array))
            referencedVertices.set(indexBuffer, used)
        }
        const count = used?.length ?? position.count
        const instances = object instanceof THREE.InstancedMesh ? object : undefined
        for (let instance = 0; instance < (instances?.count ?? 1); instance++) {
            let world = object.matrixWorld
            if (instances) {
                instances.getMatrixAt(instance, instanceWorld)
                world = instanceWorld.premultiply(world)
            }
            for (let i = 0; i < count; i++) {
                const index = used ? used[i] : i
                point.fromBufferAttribute(position, index)
                if (object instanceof THREE.SkinnedMesh) object.applyBoneTransform(index, point)
                box.expandByPoint(point.applyMatrix4(world))
            }
        }
    })
    if (!allowEmpty && box.isEmpty()) throw new Error('Model has no visible geometry')
    return box
}

// The clip duration marks the end of playback, one sample past the final pose.
export function lastFrame(clip: BoundAnimation) {
    return Math.round(clip.duration * clip.nativeFPS) - 1
}

type Companion = {group: THREE.Group, root: THREE.Object3D}

export function drawPoseStrip(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera, model: GLTF, clip: BoundAnimation, additional?: Companion) {
    const ratio = 2
    const height = Math.round(canvas.clientHeight * ratio)
    const count = Math.max(2, Math.round(canvas.clientWidth / canvas.clientHeight))
    const width = Math.round(canvas.clientWidth * ratio / count)
    const strip = new THREE.WebGLRenderTarget(width * count, height, {colorSpace: THREE.SRGBColorSpace})
    strip.scissorTest = true
    const previous = renderer.getRenderTarget()
    const view = camera.clone()
    view.clearViewOffset()
    view.aspect = width / height
    const preview = previewScene(model, clip, additional)
    const last = lastFrame(clip)
    try {
        renderer.setTransparentSort(nativeTransparentSort(view))
        for (let i = 0; i < count; i++) {
            preview.pose(Math.round(i * last / (count - 1)) / clip.nativeFPS)
            const box = visibleBounds(preview.scene, true)
            if (!box.isEmpty()) {
                const radius = box.getSize(new THREE.Vector3()).length() / 2
                const distance = radius / Math.sin(THREE.MathUtils.degToRad(view.fov / 2))
                view.position.set(0, 0, distance).applyQuaternion(view.quaternion).add(box.getCenter(new THREE.Vector3()))
                view.near = distance / 100
                view.far = distance * 3
                view.updateProjectionMatrix()
            }
            strip.viewport.set(i * width, 0, width, height)
            strip.scissor.copy(strip.viewport)
            renderer.setRenderTarget(strip)
            renderer.render(preview.scene, view)
        }
        const pixels = new Uint8Array(strip.width * height * 4)
        renderer.readRenderTargetPixels(strip, 0, 0, strip.width, height, pixels)
        canvas.width = strip.width
        canvas.height = height
        const context = canvas.getContext('2d')!
        const image = context.createImageData(strip.width, height)
        const stride = strip.width * 4
        for (let y = 0; y < height; y++) {
            image.data.set(pixels.subarray(y * stride, (y + 1) * stride), (height - y - 1) * stride)
        }
        context.putImageData(image, 0, 0)
    } finally {
        renderer.setTransparentSort(nativeTransparentSort(camera))
        renderer.setRenderTarget(previous)
        strip.dispose()
        preview.dispose()
    }
}

function previewScene(model: GLTF, clip: BoundAnimation, additional?: Companion) {
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0xe4f6fb)
    const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>()
    const copies = new Map<string, THREE.Object3D>()
    function pair(source: THREE.Object3D, copy: THREE.Object3D) {
        copies.set(source.uuid, copy)
        copy.name = source.uuid
        copy.frustumCulled = false
        // SkeletonUtils clones one skeleton per mesh even when the actor shares one rig.
        if (source instanceof THREE.SkinnedMesh && copy instanceof THREE.SkinnedMesh) {
            if (!skeletons.has(source.skeleton)) skeletons.set(source.skeleton, copy.skeleton)
            copy.skeleton = skeletons.get(source.skeleton)!
        }
        source.children.forEach((child, i) => pair(child, copy.children[i]))
    }
    const actor = clone(model.scene)
    pair(model.scene, actor)
    scene.add(actor)
    const pet = additional && clone(additional.group)
    if (pet) {
        pair(additional!.group, pet)
        scene.add(pet)
    }
    // Reuse the native skeletal interpolants. The live visibility tracks close
    // over blink state, so sample their authored keys on independent tracks.
    const tracks = clip.tracks.map(track => track instanceof THREE.BooleanKeyframeTrack
        ? new VisibilityTrack(track.name, track.times, Array.from(track.values, Boolean)) : track)
    const groups = model.parser.json.extras?.atpInteractions?.eyes
    if (groups) {
        const eyes = new Set<number>(Object.values(groups).flat() as number[])
        const events = clip.nativeEvents.filter(event => event.type === 'EyeSet')
        model.scene.traverse(mesh => {
            const node = model.parser.json.nodes[model.parser.associations.get(mesh)?.nodes]
            const index = node?.extras?.atpNativeMeshIndex
            if (!eyes.has(index) || clip.nativeVisibility.owns(index)) return
            tracks.push(new VisibilityTrack(mesh.uuid + '.visible',
                [0, ...events.map(event => event.frame / clip.nativeFPS)],
                [node.extras.atpDefaultVisible, ...events.map(event => !!groups[event.state]?.includes(index))]))
        })
    }
    const mixer = new THREE.AnimationMixer(actor)
    const action = mixer.clipAction(new THREE.AnimationClip(clip.name, clip.duration, tracks))
    action.setLoop(THREE.LoopOnce, 1).play()
    action.clampWhenFinished = true
    return {
        scene,
        pose(time: number) {
            mixer.setTime(time)
            if (pet && additional) {
                const shift = copies.get(additional.root.uuid)!.getWorldPosition(new THREE.Vector3())
                    .sub(additional.root.getWorldPosition(new THREE.Vector3()))
                pet.matrix.copy(additional.group.matrix)
                pet.matrix.elements[12] += shift.x
                pet.matrix.elements[14] += shift.z
                pet.matrixWorldNeedsUpdate = true
            }
        },
        dispose() {
            for (const skeleton of skeletons.values()) skeleton.dispose()
        },
    }
}
