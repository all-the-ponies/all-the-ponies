import { AnimationMixer, LoopOnce, LoopRepeat } from 'three'
import { bindAnimation, type ActorModel, type BoundAnimation } from './animation'
import { disposeGLTF, loadGLB, type AnimationRef } from './assets'
import type { createNativeEmitters } from './emitter'
import { nativeEventPlayback, type prepareNativeEyes } from './interactions'

export async function loadBoundClip(actor: ActorModel, ref: AnimationRef, signal: AbortSignal,
    effects?: Awaited<ReturnType<typeof createNativeEmitters>>) {
    const source = await loadGLB(ref, signal)
    try {
        const clip = await bindAnimation(actor, source, ref, true)
        const reward = effects?.reward
        if (reward && reward.ref.animation === ref.id) {
            if (reward.ref.frame >= Math.round(clip.duration * clip.nativeFPS)) throw new Error('Princess reward frame exceeds its clip')
            await reward.prepare(signal)
            clip.nativeEvents.push({frame: reward.ref.frame, type: 'PrincessReward'})
            clip.nativeEvents.sort((a, b) => a.frame - b.frame)
        }
        return clip
    }
    finally { disposeGLTF(source) }
}

export function startNativeClip(mixer: AnimationMixer, clip: BoundAnimation,
    eyes: Awaited<ReturnType<typeof prepareNativeEyes>>, effects: Awaited<ReturnType<typeof createNativeEmitters>> | undefined,
    {repeat = false, seekable = true} = {}) {
    eyes?.useVisibility(clip.nativeVisibility)
    let rewardChoices: number[] | undefined
    const events = nativeEventPlayback(clip.nativeEvents, clip.nativeFPS, {
        reset(newCycle) {
            if (newCycle) rewardChoices = undefined
            eyes?.resetPlayback()
            effects?.reset()
        },
        apply(event, age) {
            if (event.type === 'PrincessReward') {
                if (seekable) rewardChoices ??= []
                effects!.reward!.trigger(age, rewardChoices)
            } else if (event.type === 'Emitter') effects!.trigger(event.effect, age)
            else eyes!.set(event)
        },
    })
    const action = mixer.clipAction(clip).reset().setLoop(repeat ? LoopRepeat : LoopOnce, repeat ? Infinity : 1).play()
    return {action, events, clip}
}
