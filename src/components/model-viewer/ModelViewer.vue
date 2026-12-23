<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, shallowRef, useId, useTemplateRef, watch, watchPostEffect } from 'vue';
import { useI18n } from 'vue-i18n';
import type { AnimationRef, ModelRef } from './assets';
import { buildAnimationMenu } from './animation-menu';
import { allSelected, selectionSeconds, toggleSelection, toggleWebPAnimation } from './download-selection';
import { playAnimationPreview, type AnimationPreview } from './animation-preview';
import { maxWebPSeconds, turntableSeconds, webpFrameCount } from './webp-timing';
import AnimationSelectionButton from './AnimationSelectionButton.vue';
import CostumeBonus from '../CostumeBonus.vue';
import Loading from '../Loading.vue';
import SidebarSubmenu from '../sidebar/SidebarSubmenu.vue';
import SidebarItem from '../sidebar/SidebarItem.vue';
import type { mountViewer, ViewerState } from './runtime';
import { wardrobeSetOrder, type WardrobeProfile, type WardrobeSlot } from './wardrobe';
import { createAssetUrl } from '../../scripts/assets';
import { getObject, loaded as gameDataLoaded, translateName } from '../../scripts/gameData';
import { useLocalStorage, useMediaQuery, useResizeObserver } from '@vueuse/core';
import { formatTime } from '@/scripts/timeFunctions.ts';

const props = defineProps<{model: ModelRef, identity?: string, controlsTarget?: HTMLElement | null}>()
const emit = defineEmits<{close: []}>()
const { t } = useI18n()
const wardrobeOpen = useLocalStorage('model-viewer-wardrobe-open', false)
const animationMenu = computed(() => buildAnimationMenu(props.model.animations, props.model.preferredAnimations))
const animationsOpen = shallowRef(false)
const animationPanelId = useId()
const narrowScreen = useMediaQuery('(max-width: 640px)')
const selectedAnimations = shallowRef(new Set<string>())
const allAnimationIds = computed(() => props.model.animations.map(animation => animation.id))
const exportMode = shallowRef<'glb' | 'webp'>()
const downloadEntry = useTemplateRef('download-entry')
const webpEntry = useTemplateRef('webp-entry')
const exportButton = useTemplateRef('export-button')
const webpQueue = shallowRef<AnimationRef[]>([])
const webpOrder = computed(() => new Map(webpQueue.value.map((animation, index) => [animation.id, index + 1])))
const turntable = computed(() => !webpQueue.value.length && state.autoRotate)
const webpDuration = computed(() => turntable.value ? turntableSeconds : selectionSeconds(webpQueue.value))
const totalFrames = computed(() => webpFrameCount(webpDuration.value))
const webpResult = shallowRef<{blob: Blob, preview: AnimationPreview}>()
const previewCanvas = useTemplateRef('webp-canvas')
watchPostEffect(onCleanup => {
    if (previewCanvas.value && webpResult.value) {
        onCleanup(playAnimationPreview(previewCanvas.value, webpResult.value.preview, error => {
            exportError.value = error.message
        }))
    }
})
const exporting = shallowRef(false)
const webpLocked = computed(() => exportMode.value === 'webp' && (exporting.value || !!webpResult.value))
const exportProgress = shallowRef('')
const webpProgress = useTemplateRef('webp-progress')
const exportError = shallowRef('')
let downloadAbort: AbortController | undefined
const toggle = (ids: string[]) => { selectedAnimations.value = toggleSelection(selectedAnimations.value, ids) }
function groupSelection(ids: string[], name: string) {
    const selected = allSelected(selectedAnimations.value, ids)
    return {selected, label: t(selected ? 'model_viewer.remove_export' : 'model_viewer.add_export', {name})}
}
function toggleWebP(animation: AnimationRef) {
    const next = toggleWebPAnimation(webpQueue.value, animation)
    if (!next) {
        exportError.value = t('model_viewer.webp_limit', {duration: formatTime(maxWebPSeconds, {units: 'seconds'})})
        return
    }
    webpQueue.value = next
    exportError.value = ''
}
function openExportMode(mode: 'glb' | 'webp') {
    animationsOpen.value = true
    if (mode === exportMode.value) return
    selectedAnimations.value = new Set()
    webpQueue.value = []
    exportError.value = ''
    exportMode.value = mode
    if (mode === 'webp' && !(state.timeline?.status === 'paused' && state.autoRotate)) {
        const active = props.model.animations.find(animation => animation.id === state.activeAnimation)
        if (active) toggleWebP(active)
    }
}
function selectionButton(animation: AnimationRef) {
    const order = webpOrder.value.get(animation.id)
    const isSelected = exportMode.value === 'webp' ? !!order : selectedAnimations.value.has(animation.id)
    const label = t(isSelected ? 'model_viewer.remove_export' : 'model_viewer.add_export', {name: animation.name})
    return {selected: isSelected, order, label: order ? `${order}. ${label}` : label}
}
function toggleAnimation(animation: AnimationRef) {
    if (exportMode.value === 'webp') toggleWebP(animation)
    else toggle([animation.id])
}
async function closeExport(destination: 'selection' | 'viewer') {
    const entry = exportMode.value === 'webp' ? webpEntry : downloadEntry
    downloadAbort?.abort()
    downloadAbort = undefined
    exporting.value = false
    webpResult.value = undefined
    exportError.value = ''
    exportProgress.value = ''
    if (destination === 'viewer') {
        exportMode.value = undefined
        webpQueue.value = []
        selectedAnimations.value = new Set()
    }
    await nextTick()
    const focusTarget = destination === 'selection' ? exportButton.value : entry.value
    focusTarget?.focus({preventScroll: true})
}
function saveFile(blob: Blob, extension: string) {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = (props.identity || 'pony').replace(/[^A-Za-z0-9_-]/g, '_') + extension
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const strip = useTemplateRef('pose-strip')
const playhead = useTemplateRef('playhead')
const playbackLabel = computed(() => state.playing ? t('model_viewer.pause') : t('model_viewer.play'))
const cameraButton = useTemplateRef('camera-button')
const preview = useTemplateRef('photo-preview')
const capturing = shallowRef(false)

// Playback and scrubbing move the thumb without re-rendering the animation list.
function updatePlayhead(frame: number) {
    if (playhead.value) playhead.value.valueAsNumber = frame
}

function redrawThumbnails() {
    if (strip.value) controller?.thumbnails(strip.value)
}
useResizeObserver(strip, redrawThumbnails)
function beginScrub() {
    if (state.playing) void controller?.togglePlayback()
}
function selectLastFrame() {
    // At the end, picking the same frame again produces no range input event.
    if (state.timeline?.status === 'ended') controller?.selectFrame(state.timeline.last)
}
function screenshot() {
    if (!controller) return
    capturing.value = true
    controller.capturePNG(async image => {
        try {
            if (!image) return
            await previewPhoto(image)
            saveFile(image, '.png')
        } finally {
            capturing.value = false
        }
    })
}
async function previewPhoto(blob: Blob) {
    const photo = new Image()
    photo.alt = ''
    photo.src = URL.createObjectURL(blob)
    try {
        await photo.decode()
        if (!preview.value) return
        preview.value.appendChild(photo)
        const box = photo.getBoundingClientRect()
        const button = cameraButton.value!.getBoundingClientRect()
        const x = button.left + button.width / 2 - box.left - box.width / 2
        const y = button.top + button.height / 2 - box.top - box.height / 2
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const duration = reduced ? 180 : 680
        const fade = preview.value.animate([
            {opacity: 1, offset: reduced ? 0 : .58},
            {opacity: 0},
        ], {duration})
        if (!reduced) photo.animate([
            {transform: 'scale(1)', offset: 0, easing: 'ease-out'},
            {transform: 'scale(1.09)', offset: .32, easing: 'ease-in-out'},
            {transform: `translate(${x}px, ${y}px) scale(.025)`, offset: 1},
        ], {duration})
        await fade.finished
    } finally {
        photo.remove()
        URL.revokeObjectURL(photo.src)
    }
}
async function download() {
    if (!controller || exporting.value) return
    const request = new AbortController()
    downloadAbort = request
    exporting.value = true
    exportError.value = ''
    try {
        if (exportMode.value === 'webp') {
            const result = await controller.exportWebP(webpQueue.value, request.signal, showWebPProgress)
            request.signal.throwIfAborted()
            webpResult.value = result
            return
        }
        exportProgress.value = t('model_viewer.preparing_download')
        const source = controller.downloadSource()
        const animations = props.model.animations.filter(animation => selectedAnimations.value.has(animation.id))
        const { downloadModel } = await import('./download')
        const bytes = await downloadModel(source.model, source.visible, animations, request.signal,
            (completed, total) => { exportProgress.value = total ? t('model_viewer.export_progress', {completed, total}) : t('model_viewer.preparing_download') },
            props.model.additionalActor)
        request.signal.throwIfAborted()
        saveFile(new Blob([bytes], {type: 'model/gltf-binary'}), '.glb')
        void closeExport('viewer')
    } catch (error) {
        if (!request.signal.aborted) exportError.value = `${t('info_card.error')}: ${error instanceof Error ? error.message : String(error)}`
    } finally {
        if (downloadAbort === request) {
            exporting.value = false
            exportProgress.value = ''
            if (!webpResult.value) downloadAbort = undefined
        }
    }
}
function showWebPProgress(completed: number, total: number) {
    // Update the counter without rerendering the entire action list on each frame.
    const output = webpProgress.value
    if (!output) return
    output.textContent = t('model_viewer.webp_frame_progress', {completed, total}, {missingWarn: false, fallbackWarn: false})
    output.setAttribute('aria-valuenow', String(completed))
}
function downloadWebP() {
    if (!webpResult.value) return
    saveFile(webpResult.value.blob, '.webp')
    void closeExport('viewer')
}
const host = useTemplateRef('model-host')
const state = reactive<ViewerState>({ready: false, loading: true, playing: false, loop: false, free: false, autoRotate: false, activeAnimation: '', error: ''})
watch(() => state.wardrobe, redrawThumbnails, {flush: 'post'})
let controller: ReturnType<typeof mountViewer> | undefined
let disposed = false
const slots: WardrobeSlot[] = ['Mane', 'Body', 'Tail']
const wardrobe = shallowRef<WardrobeProfile>()
const focusedSet = shallowRef('')
const outfitList = useTemplateRef('outfit-list')
const wardrobeBack = useTemplateRef('wardrobe-back')
let outfitScroll = 0
let focusedCard: HTMLButtonElement | undefined

// Rebuild only when a new model profile is installed. Names remain reactive to
// language changes; selection never scans the full game catalogue.
const wardrobeOptions = computed(() => {
    const profile = wardrobe.value
    if (!profile) return undefined
    const pageSets = props.identity && gameDataLoaded ? getObject(props.identity, 'pony')?.costumes : undefined
    const sets = wardrobeSetOrder(profile.sets, pageSets).map(id => {
        const object = gameDataLoaded ? getObject(id, 'costume') : null
        const name = translateName(object)
        return {
            id, image: createAssetUrl(object?.image?.main?.path), bonus: object?.bonus,
            name: computed(() => name.value || id),
            parts: slots.flatMap(slot => profile.sets[id][slot] ? [{slot, id: profile.sets[id][slot]!}] : []),
        }
    })
    const parts = Object.fromEntries(Object.keys(profile.parts).map(id => {
        const object = gameDataLoaded ? getObject(id, 'costume_part') : null
        return [id, {image: createAssetUrl(object?.image?.main?.path), outfit: undefined as typeof sets[number] | undefined}]
    }))
    for (const set of sets) for (const part of set.parts) {
        parts[part.id].outfit ??= set
        const linked = profile.parts[part.id].linked
        if (linked) parts[linked].outfit ??= set
    }
    return {sets, parts}
})
const focusedOutfit = computed(() => wardrobeOptions.value?.sets.find(set => set.id === focusedSet.value))
function partName(id: string | undefined) {
    return id && (wardrobeOptions.value?.parts[id]?.outfit?.name.value || id)
}
async function focusOutfit(id: string, event: MouseEvent) {
    outfitScroll = outfitList.value?.scrollTop ?? 0
    focusedCard = event.currentTarget as HTMLButtonElement
    focusedSet.value = id
    await nextTick()
    wardrobeBack.value?.focus({preventScroll: true})
}
async function backToOutfits() {
    focusedSet.value = ''
    await nextTick()
    if (outfitList.value) outfitList.value.scrollTop = outfitScroll
    focusedCard?.focus({preventScroll: true})
}
function updateState(value: ViewerState) {
    if (value.error) { emit('close'); return }
    Object.assign(state, value)
    wardrobe.value = controller?.wardrobe
    if (props.model.wardrobe && state.ready && wardrobeOpen.value && !wardrobe.value) void openWardrobe()
}
async function openWardrobe() {
    if (!controller || !state.ready || state.wardrobeLoading || wardrobe.value) return
    await controller.openWardrobe()
}
function toggleWardrobe(event: Event) {
    wardrobeOpen.value = (event.target as HTMLDetailsElement).open
    if (wardrobeOpen.value) void openWardrobe()
}

onMounted(async () => {
    try {
        const { mountViewer } = await import('./runtime')
        if (disposed) return
        controller = mountViewer(host.value!, props.model, updateState, updatePlayhead)
        host.value!.querySelector('canvas')?.setAttribute('aria-label', t('model_viewer.canvas'))
    } catch {
        if (!disposed) emit('close')
    }
})
onBeforeUnmount(() => {
    disposed = true
    downloadAbort?.abort()
    controller?.dispose()
})
</script>

<template>
    <div class="model-viewer" :class="{'export-selecting': exportMode, 'glb-selecting': exportMode === 'glb'}" :aria-busy="state.loading">
        <div class="model-host" ref="model-host" :inert="exportMode === 'webp' && exporting">
            <Loading v-if="!state.ready" role="status" :aria-label="t('model_viewer.loading')" />
            <Teleport :to="props.controlsTarget ?? 'body'" :disabled="!props.controlsTarget || !narrowScreen">
            <div class="preview-tools" :inert="webpLocked">
            <button
                class="preview-control rotation button-circle button-blue"
                :disabled="!state.ready"
                :aria-pressed="state.free"
                :aria-label="t(state.free ? 'model_viewer.lock_rotation' : 'model_viewer.unlock_rotation')"
                :title="t(state.free ? 'model_viewer.lock_rotation' : 'model_viewer.unlock_rotation')"
                @click="controller?.setFree(!state.free)"
            >
                <svg aria-hidden="true" viewBox="0 0 24 24">
                    <path v-if="!state.free" d="M7 10V7a5 5 0 0 1 10 0v3" />
                    <path v-else d="M7 10V7a5 5 0 0 1 9-3" />
                    <rect x="4" y="10" width="16" height="12" rx="2" />
                    <path d="M12 15v3" />
                </svg>
            </button>
            <button class="preview-control auto-rotate button-circle button-blue"
                :disabled="!state.ready" :aria-pressed="state.autoRotate"
                :aria-label="t('model_viewer.auto_rotate')" :title="t('model_viewer.auto_rotate')"
                @click="controller?.setAutoRotate(!state.autoRotate)">
                <img src="@/assets/images/ui/icons/reset-view-icon.png" alt="">
            </button>
            <button class="preview-control reset-view button-circle button-blue"
                :disabled="!state.ready" :aria-label="t('model_viewer.reset')" :title="t('model_viewer.reset')"
                @click="controller?.reset()">
                <img src="@/assets/images/ui/icons/reset.png" alt="">
            </button>
            </div>
            </Teleport>
            <div class="export-tools" :inert="webpLocked">
                <button ref="camera-button" class="preview-control screenshot button-circle button-blue"
                    :disabled="!state.ready || capturing" :aria-label="t('model_viewer.screenshot')" :title="t('model_viewer.screenshot')"
                    @click="screenshot">
                    <img src="@/assets/images/ui/icons/screenshot.png" alt="">
                </button>
                <button ref="webp-entry" class="preview-control record-animation button-circle button-blue"
                    :disabled="!state.ready || exporting" :aria-pressed="exportMode === 'webp'"
                    :aria-label="t('model_viewer.export_animation')" :title="t('model_viewer.export_animation')" @click="openExportMode('webp')">
                    <img src="@/assets/images/ui/icons/animation.png" alt="">
                </button>
                <button ref="download-entry" class="preview-control download-entry button-circle button-blue"
                    :disabled="!state.ready || exporting" :aria-pressed="exportMode === 'glb'"
                    :aria-label="t('model_viewer.choose_export')" :title="t('model_viewer.choose_export')"
                    @click="openExportMode('glb')">
                    <img class="download-icon" src="@/assets/images/ui/icons/download-icon.png" alt="">
                    <span v-if="selectedAnimations.size" class="export-count button-circle button-red" aria-hidden="true">{{ selectedAnimations.size }}</span>
                </button>
            </div>
            <div v-if="props.model.animations.length" class="pose-strip" :inert="webpLocked">
                <button class="resume-motion button-circle button-blue" :aria-label="playbackLabel"
                    :title="playbackLabel" :disabled="!state.timeline" @click="controller?.togglePlayback()">
                    <svg aria-hidden="true" viewBox="0 0 32 32" fill="currentColor">
                        <path v-if="state.playing" d="M10.5 9h4v14h-4zM17.5 9h4v14h-4z" />
                        <path v-else d="M11.5 9.25 23.5 16.25 11.5 23.25Z" />
                    </svg>
                </button>
                <button class="repeat-motion button-circle button-blue" :aria-pressed="state.loop"
                    :aria-label="t('model_viewer.repeat')" :title="t('model_viewer.repeat')"
                    @click="controller?.toggleRepeat()">
                    <svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.75">
                        <path d="M11 12C15 12 17 20 21 20a4 4 0 0 0 0-8C17 12 15 20 11 20a4 4 0 0 1 0-8Z" />
                    </svg>
                </button>
                <div class="pose-track">
                    <canvas v-if="state.timeline" :key="state.timeline.id" ref="pose-strip" aria-hidden="true"></canvas>
                    <input ref="playhead" type="range" min="0" :max="state.timeline?.last ?? 0"
                        :step="state.playing ? 'any' : 1" :disabled="!state.timeline"
                        @pointerdown="beginScrub" @keydown.left.right.up.down.home.end.page-up.page-down="beginScrub"
                        @click="selectLastFrame" @keyup.end="selectLastFrame"
                        :aria-label="t('model_viewer.frame')" dir="ltr"
                        @input="controller?.selectFrame(($event.target as HTMLInputElement).valueAsNumber)">
                </div>
            </div>
            <div ref="photo-preview" class="photo-preview" aria-hidden="true"></div>
            <div v-if="webpResult" class="webp-preview">
                <canvas ref="webp-canvas" role="img" :aria-label="t('model_viewer.preview')"></canvas>
            </div>
        </div>
        <div class="model-panels">
        <div class="model-actions" :class="{expanded: animationsOpen}">
            <button class="animation-header" :aria-expanded="animationsOpen" :aria-controls="animationPanelId" :disabled="webpLocked"
                @click="animationsOpen = !animationsOpen">
                {{ t('model_viewer.animations') }}
            </button>
            <div class="animation-content" :id="animationPanelId">
            <div v-if="exportMode === 'glb'" class="animation-select-all">
                <AnimationSelectionButton v-bind="groupSelection(allAnimationIds, t('model_viewer.select_all'))"
                    :disabled="!allAnimationIds.length" @toggle="toggle(allAnimationIds)" />
                <span>{{ t('model_viewer.select_all') }}</span>
            </div>
            <ul class="model-animations" :aria-label="t('model_viewer.animations')" :inert="webpLocked">
                <template v-for="entry in animationMenu" :key="entry.id">
                    <SidebarSubmenu v-if="entry.choices.length > 1" class="animation-group"
                        :class="{preferred: entry.preferred}">
                        <template #prefix>
                            <AnimationSelectionButton v-if="exportMode === 'glb'" class="group-selection" v-bind="groupSelection(entry.ids, entry.name)"
                                @toggle="toggle(entry.ids)" />
                        </template>
                        <template #title>{{ entry.name }}</template>
                        <SidebarItem v-for="choice in entry.choices" :key="choice.animation.id" class="animation-row">
                            <AnimationSelectionButton v-if="exportMode" v-bind="selectionButton(choice.animation)" @toggle="toggleAnimation(choice.animation)" />
                            <button class="animation-choice" :title="choice.animation.name"
                                :disabled="!state.ready" :class="{preferred: choice.preferred}"
                                :aria-pressed="state.timeline?.id === choice.animation.id"
                                @click="controller?.play(choice.animation)">{{ choice.label }}</button>
                        </SidebarItem>
                    </SidebarSubmenu>
                    <SidebarItem v-else class="animation-row">
                        <AnimationSelectionButton v-if="exportMode" v-bind="selectionButton(entry.choices[0].animation)" @toggle="toggleAnimation(entry.choices[0].animation)" />
                        <button class="animation-choice" :title="entry.name"
                            :disabled="!state.ready" :class="{preferred: entry.preferred}"
                            :aria-pressed="state.timeline?.id === entry.choices[0].animation.id"
                            @click="controller?.play(entry.choices[0].animation)">{{ entry.name }}</button>
                    </SidebarItem>
                </template>
            </ul>
            <small v-if="exportMode === 'webp' && !webpLocked" class="webp-duration">
                {{ t('model_viewer.webp_duration', {seconds: Number(webpDuration.toFixed(2)), limit: maxWebPSeconds}) }}
            </small>
            <div v-if="exportMode" class="export-actions">
                <button v-if="webpResult" class="button button-blue webp-download" @click="downloadWebP">{{ t('model_viewer.webp_download') }}</button>
                <button v-else ref="export-button" class="button button-blue" :class="{'webp-export': exportMode === 'webp'}"
                    :disabled="!state.ready || state.wardrobeLoading || exporting || (exportMode === 'webp' && (state.loading || (!webpQueue.length && !turntable)))"
                    @click="download">{{ t(exportMode === 'webp' ? 'model_viewer.preview' : 'common.export') }}</button>
                <button class="button button-blue" :class="{'webp-cancel': exportMode === 'webp'}"
                    @click="closeExport(webpLocked ? 'selection' : 'viewer')">{{ t('button.cancel') }}</button>
            </div>
            <small v-if="exportMode === 'webp' && exporting" ref="webp-progress" class="webp-progress"
                role="progressbar" :aria-label="t('model_viewer.export_animation')" aria-valuemin="0" :aria-valuemax="totalFrames" aria-valuenow="0">
                {{ t('model_viewer.webp_frame_progress', {completed: 0, total: totalFrames}) }}
            </small>
            <small v-else-if="exportMode && exporting" role="status">{{ exportProgress }}</small>
            <small v-if="exportMode && exportError" role="alert">{{ exportError }}</small>
            </div>
        </div>
        <details v-if="props.model.wardrobe" class="model-wardrobe" :open="wardrobeOpen" :inert="webpLocked" @toggle="toggleWardrobe">
            <summary class="wardrobe-header" :aria-disabled="!state.ready" @click="!state.ready && $event.preventDefault()">
                <span class="wardrobe-label">{{ t('model_viewer.wardrobe') }}</span>
                <strong v-if="wardrobeOpen && focusedOutfit" class="wardrobe-header-name" :title="focusedOutfit.name.value">{{ focusedOutfit.name.value }}</strong>
                <span v-if="wardrobeOpen && focusedOutfit" class="wardrobe-header-actions">
                    <button ref="wardrobe-back" class="wardrobe-back button-circle button-blue" :aria-label="t('model_viewer.back_to_outfits')" :title="t('model_viewer.back_to_outfits')" @click.stop.prevent="backToOutfits">←</button>
                </span>
            </summary>
            <div class="wardrobe-content">
                <Loading v-if="state.wardrobeLoading" class="wardrobe-loading" role="status" />
                <template v-if="wardrobeOptions">
                    <div v-show="!focusedOutfit" ref="outfit-list" class="wardrobe-outfits" role="group" :aria-label="t('model_viewer.choose_outfit')" tabindex="0">
                        <button
                            v-for="set in wardrobeOptions.sets"
                            :key="set.id"
                            :class="{'without-image': !set.image}"
                            :title="set.id"
                            @click="focusOutfit(set.id, $event)"
                        >
                            <img v-if="set.image" class="outfit-preview" :src="set.image" alt="" loading="lazy">
                            <span class="outfit-info">
                                <strong>{{ set.name.value }}</strong>
                                <CostumeBonus v-if="set.bonus?.type" :bonus="set.bonus" class="outfit-bonus" />
                            </span>
                            <span class="outfit-slots">
                                <template v-for="part in set.parts" :key="part.id">
                                    <img v-if="wardrobeOptions.parts[part.id].image" :src="wardrobeOptions.parts[part.id].image" :alt="t(`model_viewer.slot_${part.slot.toLowerCase()}`)" :title="t(`model_viewer.slot_${part.slot.toLowerCase()}`)" loading="lazy">
                                    <span v-else>{{ t(`model_viewer.slot_${part.slot.toLowerCase()}`) }}</span>
                                </template>
                            </span>
                        </button>
                    </div>
                    <div v-if="focusedOutfit" class="wardrobe-outfit-detail">
                        <div class="wardrobe-parts" role="group" :aria-label="t('model_viewer.outfit_parts')">
                            <button
                                v-for="part in focusedOutfit.parts"
                                :key="part.id"
                                :aria-pressed="state.wardrobe?.[part.slot] === part.id"
                                :title="part.id"
                                @click="controller?.selectPart(part.id)"
                            >
                                <img v-if="wardrobeOptions.parts[part.id].image" :src="wardrobeOptions.parts[part.id].image" alt="" loading="lazy">
                                <span>
                                    {{ t(`model_viewer.slot_${part.slot.toLowerCase()}`) }}
                                </span>
                            </button>
                        </div>
                    </div>
                    <div class="wardrobe-current" role="group" :aria-label="t('model_viewer.current_appearance')">
                        <dl aria-live="polite">
                            <div v-for="slot in slots" :key="slot">
                                <dt>{{ t(`model_viewer.slot_${slot.toLowerCase()}`) }}:</dt>
                                <dd :title="state.wardrobe?.[slot]">
                                    {{ partName(state.wardrobe?.[slot]) }}
                                </dd>
                            </div>
                        </dl>
                    </div>
                </template>
            </div>
        </details>
        </div>
    </div>
</template>

<style scoped>
.model-viewer {
    --wardrobe-height: min(38dvh, 20rem);
    --wardrobe-header-height: 2.35rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(8rem, 11rem);
    /* Leave room for the three view controls above the export buttons. */
    grid-template-rows: minmax(10.5rem, 1fr);
    gap: var(--model-gap);
    width: 100%;
    max-width: 100%;
    height: 100%;
}
.model-host {
    position: relative;
    --strip-height: clamp(2.75rem, 8dvh, 4rem);
    --track-height: clamp(2rem, min(12cqh, 11cqw), var(--strip-height));
    container-type: size;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: white url('../../assets/images/ui/native-ponybook-paper.png') center / 100% 100% no-repeat;
    border-radius: .3rem;
}
.model-host > :deep(canvas) {
    display: block;
    width: 100%;
    height: 100%;
    outline: none;
}
.preview-tools {
    position: absolute;
    z-index: 1;
    top: var(--model-control-gap);
    right: var(--model-control-gap);
    display: flex;
    flex-direction: column;
    gap: var(--model-control-gap);
}
.preview-control {
    display: grid;
    place-items: center;
    margin: 0;
    padding: .2em;
    font-size: 2rem;
}
.auto-rotate { padding: 0; }
.auto-rotate:active,
.auto-rotate[aria-pressed="true"],
.repeat-motion[aria-pressed="true"],
.record-animation[aria-pressed="true"] {
    background-image: linear-gradient(var(--bottom-color), var(--top-color));
}
/* The native crop has more transparent space below the arrows. */
.auto-rotate img { translate: 0 2px; }
.reset-view img { translate: 1px 0; }
/* Both 50px camera assets have a 28×22 mark centered at (25, 26). */
.screenshot img,
.record-animation img {
    transform: scale(2) translateY(-2%);
}
.record-animation:disabled { cursor: default; }
.export-tools {
    display: flex;
    gap: var(--model-control-gap);
    position: absolute;
    z-index: 1;
    right: var(--model-control-gap);
    bottom: var(--model-control-gap);
}
.model-host:has(.pose-strip) .export-tools { bottom: calc(var(--strip-height) + 1rem); }
.pose-strip {
    position: absolute;
    inset: auto var(--model-control-gap) var(--model-control-gap);
    height: var(--strip-height);
    display: flex;
    align-items: center;
    gap: var(--model-control-gap);
}
.pose-strip > button {
    flex: none;
    width: 2rem;
    height: 2rem;
    margin: 0;
    padding: 0;
}
.pose-strip svg { display: block; width: 100%; height: 100%; }
.pose-track {
    position: relative;
    flex: 1;
    min-width: 0;
    height: var(--track-height);
    border-radius: .4rem;
    background: rgb(255 255 255 / 85%);
    box-shadow: inset 0 0 0 1px var(--light-blue);
}
.pose-track canvas {
    display: block;
    width: 100%;
    height: 100%;
    border-radius: inherit;
}
.pose-track input {
    position: absolute;
    inset: 50% 0 auto;
    translate: 0 -50%;
    appearance: none;
    width: 100%;
    height: var(--strip-height);
    margin: 0;
    background: transparent;
    cursor: ew-resize;
    touch-action: none;
}
.pose-track input:disabled,
.resume-motion:disabled { cursor: default; opacity: .5; }
.pose-track input::-webkit-slider-thumb {
    appearance: none;
    width: .75rem;
    height: var(--track-height);
    border: 2px solid white;
    border-radius: .35rem;
    background: var(--pink);
    box-shadow: 0 0 3px #0008;
}
.pose-track input::-moz-range-thumb {
    box-sizing: border-box;
    width: .75rem;
    height: var(--track-height);
    border: 2px solid white;
    border-radius: .35rem;
    background: var(--pink);
    box-shadow: 0 0 3px #0008;
}
@container (height < 15rem) {
    .pose-strip { bottom: .25rem; height: var(--track-height); }
    .pose-track input {
        inset: auto 0 0;
        translate: none;
        box-sizing: border-box;
        padding-top: calc(var(--strip-height) - var(--track-height));
    }
}
@container (height < 10rem) {
    /* The dialog's Reset button reaches the last frame on short screens. */
    .pose-strip { right: calc(2rem + 2 * var(--model-control-gap)); }
    .model-host:has(.pose-strip) .export-tools { left: var(--model-control-gap); right: auto; }
}
@container (10rem <= height < 15rem) {
    .model-host .export-tools,
    .model-host:has(.pose-strip) .export-tools {
        inset: var(--model-control-gap) auto auto var(--model-control-gap);
        flex-direction: column;
    }
}
.photo-preview:empty { display: none; }
.photo-preview, .webp-preview {
    position: absolute;
    inset: 0;
    z-index: 3;
    overflow: hidden;
    border-radius: inherit;
    background: inherit;
}
.webp-preview canvas { width: 100%; height: 100%; object-fit: contain; display: block; }
.photo-preview :deep(img) {
    display: block;
    width: 100%;
    height: 100%;
    filter: drop-shadow(0 .2rem .4rem #183e5733);
}
.export-count {
    position: absolute;
    top: -.2rem;
    right: -.2rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    margin: 0;
    font-size: .85rem;
    line-height: 1;
    background: var(--red);
    box-shadow: none;
    text-shadow: none;
    overflow: visible;
    pointer-events: none;
}
.preview-control svg,
.preview-control img {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    object-fit: contain;
    pointer-events: none;
}
.preview-control svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
}
.model-panels { display: contents; }
.model-actions {
    display: flex;
    flex-direction: column;
    gap: .3rem;
    min-height: 0;
    min-width: 0;
    /* Both upper panels share a bounded row; only the animation list scrolls. */
    contain: size;
}
.animation-content {
    display: flex;
    flex-direction: column;
    gap: .3rem;
    flex: 1;
    min-height: 0;
}
.model-animations {
    --padding-inline: .5rem;
    --font-size: .85rem;
    --font-family: inherit;
    font-size: var(--font-size);
    margin: 0;
    padding: 0;
    min-height: 0;
    flex: 1;
    overflow-y: auto;
    background: var(--pink);
    border-radius: .3rem;
}
.animation-select-all, .animation-row {
    display: flex;
    align-items: center;
    gap: .2rem;
}
.animation-select-all { font-size: .85rem; }
.export-selecting .animation-row { padding-inline-start: .25rem; }
.animation-group { position: relative; }
.group-selection { position: absolute; z-index: 1; left: .25rem; top: .1rem; }
.glb-selecting .animation-group :deep(.menu-title) { padding-inline-start: 1.5rem; min-height: 1.65rem; }
.export-actions { display: flex; flex-wrap: wrap; gap: .3rem; }
.export-actions .button { flex: 1 0 auto; margin: 0; font-size: .8rem; }
.webp-progress {
    font-size: min(.833em, .98rem);
    white-space: nowrap;
}
.model-animations .animation-choice {
    display: block;
    width: 100%;
    padding: .2rem .5rem;
    border: 0;
    background: transparent;
    color: white;
    font: inherit;
    text-align: start;
    text-shadow: var(--text-shadow);
    overflow-wrap: anywhere;
    cursor: pointer;
}
.model-animations :deep(.menu-title) {
    overflow-wrap: anywhere;
}
.model-animations :deep(.submenu:not(.expanded)) {
    visibility: hidden;
}
.animation-group.preferred :deep(.menu-title),
.model-animations .animation-choice.preferred {
    font-weight: 700;
}
.animation-group:has(.animation-choice[aria-pressed="true"]) :deep(.menu-title),
.model-animations .animation-choice:hover,
.model-animations .animation-choice:focus-visible,
.model-animations .animation-choice[aria-pressed="true"] {
    background: rgba(0, 0, 0, .2);
}
.model-wardrobe {
    container-type: inline-size;
    grid-column: 1 / -1;
    min-width: 0;
}
.animation-header,
.wardrobe-header {
    display: flex;
    align-items: center;
    gap: .35rem;
    height: var(--wardrobe-header-height);
    cursor: pointer;
    font-weight: bold;
    list-style: none;
}
.animation-header { display: none; }
.wardrobe-header::-webkit-details-marker {
    display: none;
}
.animation-header::before,
.wardrobe-label::before {
    content: '▸';
}
.model-actions.expanded > .animation-header::before,
.model-wardrobe[open] > .wardrobe-header .wardrobe-label::before {
    content: '▾';
}
.wardrobe-header[aria-disabled="true"] {
    opacity: .5;
    cursor: default;
}
.wardrobe-label { display: inline-flex; gap: inherit; align-items: center; }
.wardrobe-header:has(.wardrobe-header-name) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) minmax(0, 1fr);
}
.wardrobe-header-name {
    overflow: hidden;
    color: var(--pink);
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.wardrobe-header-actions {
    display: flex;
    align-items: center;
    gap: .45rem;
    margin-inline-start: auto;
    padding-inline-end: 2px;
}
.model-wardrobe .button {
    margin: 0;
    font-size: .85rem;
}
.wardrobe-back {
    flex-shrink: 0;
    margin: 0;
    font-size: 2rem;
}
.wardrobe-content {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: .25rem;
    height: calc(var(--wardrobe-height) - var(--wardrobe-header-height));
    min-height: 0;
    overflow: hidden;
}
.wardrobe-loading {
    inset: 0;
}
.wardrobe-outfits {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    grid-auto-rows: max-content;
    gap: .2rem;
    align-content: start;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 2px 1px .4rem;
}
.wardrobe-outfits button,
.wardrobe-parts button {
    min-width: 0;
    min-height: 2.75rem;
    padding: .35rem;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: .85rem;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
}
.wardrobe-outfits button {
    border: 0;
    border-radius: 0;
    background: transparent url('../../assets/images/ui/native-wardrobe-set-card.png') center / 100% 100% no-repeat;
    padding: .35rem .7rem;
    display: grid;
    grid-template-columns: 3.5rem minmax(0, 1fr) auto;
    align-items: center;
    gap: .4rem;
}
.wardrobe-outfits button.without-image {
    grid-template-columns: minmax(0, 1fr) auto;
}
.outfit-preview {
    width: 3.5rem;
    height: 5rem;
    object-fit: contain;
}
.outfit-info {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: .2rem;
    min-width: 0;
}
.outfit-info strong {
    color: var(--pink);
}
.outfit-bonus,
.outfit-slots {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .25rem;
    font-size: .75rem;
}
.outfit-slots {
    flex-direction: column;
    flex-wrap: nowrap;
    justify-self: end;
}
.outfit-bonus :deep(img) {
    width: 1.1rem;
    height: 1.1rem;
    object-fit: contain;
}
.outfit-slots img {
    width: 1.4rem;
    height: 1.4rem;
    object-fit: contain;
}
.wardrobe-outfit-detail {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 .2rem;
}
.wardrobe-parts {
    display: flex;
    gap: .4rem;
    flex: 1;
    min-height: 0;
    padding: .2rem 1rem;
    /* Fill the panel past the transparent edge of the scroll artwork. */
    background: url('../../assets/images/ui/native-wardrobe-set-card.png') center / 100% 104% no-repeat;
}
.wardrobe-parts button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: .3rem;
    flex: 1;
    text-align: center;
}
.wardrobe-parts img {
    width: min(100%, 6rem, 14dvh);
    height: auto;
    aspect-ratio: 1;
    flex-shrink: 0;
    border-radius: 50%;
    object-fit: contain;
}
.wardrobe-outfits button:hover {
    filter: brightness(1.03);
}
.wardrobe-parts button[aria-pressed="true"] img {
    outline: .25rem solid #37cdcc;
    outline-offset: .05rem;
    box-shadow: 0 0 .7rem .25rem #66ffff;
}

.wardrobe-current {
    flex-shrink: 0;
    overflow: hidden;
    margin-top: .15rem;
    font-size: .75rem;
    white-space: nowrap;
}
.wardrobe-current dl {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: .7rem;
    margin: 0;
}
.wardrobe-current dl > div {
    display: flex;
    gap: .2rem;
    min-width: 0;
}
.wardrobe-current dt {
    flex-shrink: 0;
    font-weight: bold;
}
.wardrobe-current dd {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}
.model-viewer .model-wardrobe button:focus-visible,
.animation-header:focus-visible,
.model-wardrobe summary:focus-visible,
.wardrobe-outfits:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: -2px;
}
@media (max-width: 640px) {
    .model-viewer {
        --wardrobe-height: min(30dvh, 18rem);
        --animations-height: min(25dvh, 14rem);
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: minmax(8rem, 1fr) minmax(0, max-content);
        grid-auto-rows: max-content;
    }
    .model-viewer:has(.model-actions.expanded):has(.model-wardrobe[open]) {
        --wardrobe-height: 25dvh;
        --animations-height: 20dvh;
    }
    .model-actions {
        contain: none;
        font-size: .85rem;
    }
    .model-panels {
        display: flex;
        flex-direction: column;
        gap: var(--model-gap);
        min-height: 0;
        overflow-y: auto;
    }
    .model-actions,
    .model-wardrobe {
        flex-shrink: 0;
    }
    .animation-header {
        display: flex;
        padding: 0;
        margin: 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        font-weight: bold;
        text-align: start;
    }
    .animation-content {
        height: var(--animations-height);
        flex: none;
    }
    .model-actions:not(.expanded) .animation-content {
        display: none;
    }
    .animation-header,
    .model-wardrobe {
        font-size: .9rem;
    }
    .animation-header,
    .wardrobe-header {
        gap: .25rem;
    }
    .wardrobe-header-actions {
        gap: .3rem;
    }
    .model-wardrobe {
        --wardrobe-header-height: 2rem;
    }
    .wardrobe-content:has(.wardrobe-outfit-detail) {
        height: auto;
        min-height: calc(var(--wardrobe-height) - var(--wardrobe-header-height));
    }
    .wardrobe-outfit-detail {
        container-type: inline-size;
    }
    .wardrobe-parts {
        flex: 1 0 auto;
    }
    .wardrobe-parts button {
        gap: .2rem;
        padding: .25rem;
    }
    .wardrobe-parts img { width: min(18cqi, 6rem, 14dvh); }
    .wardrobe-parts button > span { translate: 0 -.25rem; }
    .wardrobe-outfits {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .wardrobe-outfits button {
        grid-template-columns: 2.5rem minmax(0, 1fr) auto;
        gap: .25rem;
        font-size: .8rem;
    }
    .outfit-preview {
        width: 2.5rem;
        height: 4.5rem;
    }
    .outfit-slots img {
        width: 1.2rem;
        height: 1.2rem;
    }
}
</style>
