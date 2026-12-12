import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import validator from 'gltf-validator'

const root = path.resolve(process.argv[2] || 'tests/model-viewer/generated')
const catalogue = JSON.parse(await fs.readFile(path.join(root, 'models_3d.json'), 'utf8'))
const table = catalogue.animationAssets
if (Object.prototype.hasOwnProperty.call(catalogue, 'animationAssets')
    && (![4, 5].includes(catalogue.schemaVersion) || !Array.isArray(table))) {
    throw new Error('Invalid animation asset table')
}
function animationRef(value) {
    if (typeof value === 'number') {
        // Only the clip column of a schema 5 binding references a GLB.
        if (catalogue.schemaVersion === 5) value = catalogue.animationBindings[value]?.[0]
        if (!table || !Number.isSafeInteger(value)
            || value < 0 || value >= table.length) throw new Error('Invalid compact animation asset reference')
        value = table[value]
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.prototype.hasOwnProperty.call(value, 'asset')) throw new Error('Invalid animation reference')
    return value
}
const references = new Map()
function record(ref, name, kind = 'model') {
    const legacy = ref.path === `models/3d/${ref.sha256}.glb`
    const named = kind !== 'wardrobe' && typeof name === 'string' && name.length > 0 && !/[^A-Za-z0-9_-]/.test(name)
        && (ref.path === `models/3d/${ref.sha256}/${name}.glb`
            || kind === 'animation' && ref.path === `models/3d/anim/${ref.sha256}/${name}.glb`)
    const fixed = kind === 'model' && typeof name === 'string' && name.length > 0 && !/[^A-Za-z0-9_-]/.test(name)
        && ref.path === `models/3d/${name}.glb`
    const wardrobe = kind === 'wardrobe' && typeof name === 'string' && name.length > 0 && !/[^A-Za-z0-9_-]/.test(name)
        && ref.path === `models/3d/${name}_wardrobe_${ref.sha256}.glb`
    if (!/^[a-f0-9]{64}$/.test(ref.sha256) || (!legacy && !named && !fixed && !wardrobe)) throw new Error('Invalid resource key')
    const previous = references.get(ref.path)
    if (previous && ['sha256', 'bytes', 'rigKey'].some(field => previous[field] !== ref[field])) {
        throw new Error(`Conflicting resource reference: ${ref.path}`)
    }
    references.set(ref.path, ref)
}
for (const [identity, model] of Object.entries(catalogue.models)) {
    record(model, identity)
    if (model.wardrobe) record(model.wardrobe, identity, 'wardrobe')
    if (model.princessReward) record(model.princessReward, undefined)
    for (const value of model.animations) {
        const animation = animationRef(value)
        record(animation, animation.id, 'animation')
    }
    if (model.additionalActor) {
        record(model.additionalActor.model, undefined)
        for (const value of model.additionalActor.model.animations) {
            const animation = animationRef(value)
            record(animation, animation.id, 'animation')
        }
    }
}
if (!references.size) throw new Error('No model or animation resources to validate')
const results = []
for (const [key, ref] of references) {
    const bytes = await fs.readFile(path.join(root, key))
    if (bytes.length !== ref.bytes) throw new Error(`File size mismatch: ${key}`)
    if (createHash('sha256').update(bytes).digest('hex') !== ref.sha256) throw new Error(`SHA-256 mismatch: ${key}`)
    const report = await validator.validateBytes(bytes, { uri: key })
    results.push({ path: key, errors: report.issues.numErrors, warnings: report.issues.numWarnings, messages: report.issues.messages })
}
console.log(JSON.stringify(results, null, 2))
if (results.some(result => result.errors || result.warnings)) process.exitCode = 1
