# Optional 3D model viewer (draft)

This draft adds an optional entry to the existing pony, pet and costume detail pages. It reuses
ATP's `ObjectPage` action slot, translated object name, `DialogComponent`, buttons,
asset URL resolver and i18n. GLB downloads use the current appearance and bake
selected animations on the client.
Valid detail pages show the 3D button and load the catalogue when it is clicked.
Existing inventory/variant controls are unchanged. Costume entries use verified
native outfit models or standalone native part previews without inventing an owner.
Pony entries may also provide an optional wardrobe bundle with the owner's native defaults.

On narrow screens, Close, rotation lock and Reset share one vertical toolbar,
keeping their alignment and spacing while resizing or scrolling the dialog.
The export buttons sit above the timeline in the lower-right corner. On short narrow screens,
the animation and wardrobe panels scroll below the preview, keeping the model
controls clear. The narrow dialog uses the available viewport height. On wider
screens, animations sit beside the fixed-height preview and the wardrobe opens
below it. The round Reset button sits beneath the rotation lock.
The info button in the top-left corner shows controls for the device's primary
pointer. Touchscreens see gestures, while mouse users see mouse and keyboard controls.

## Review full ATP pages with local S3

Use this branch with [game-data PR #1](https://github.com/all-the-ponies/game-data/pull/1).
Start its Silo service with `docker compose up -d` from the game-data checkout.
The included Compose file creates the `all-the-ponies-assets` bucket and grants
anonymous read access. Configure game-data's upload environment (`.env.dev`
for `--env dev`) with the local endpoint:

```dotenv
S3_ENDPOINT=http://localhost:3000
S3_ACCESS_KEY=testing
S3_SECRET_KEY=testing123
S3_REGION=us-east-1
S3_BUCKET=all-the-ponies-assets
```

Run the producer's normal build with `--upload` and the actual input version,
following its [setup and source-input instructions](https://github.com/MeltyRio/game-data/blob/codex/3d-resource-association/README.md).
Use a complete output containing the normal page data, locales, images,
`models_3d.json` and its referenced `models/3d/` files. The existing uploader
publishes those binaries, the catalogue and the root manifest into this bucket.
A bucket containing only GLBs cannot provide ATP's detail pages.

In the ATP checkout, set the resource source in `.env`:

```dotenv
DEV_ASSETS_URL=http://localhost:3000/all-the-ponies-assets
```

Then use the regular application entry point:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open `http://localhost:5000` and navigate to Pony, Pet or Costume detail pages.
For a generated entry such as `/en/pony/Pony_Breezie_Fleur_Dis_Lee`, click its
3D button and exercise animations, available wardrobe parts and GLB downloads.
Use IDs actually present in the same build's page data and model catalogue.
ATP's shared asset loader selects the local source, and browser requests pass
through the application's same-origin `/game-assets/` route. Local development
uses simulated Cloudflare bindings by default and needs no Cloudflare login.
The [main development instructions](../README.md#development) cover source
selection and optional remote bindings.

For phone testing, connect the phone and development computer to the same local
network and run `pnpm dev --host 0.0.0.0`. Open the computer's Network URL printed
by Vite on the phone, using the same port and detail-page path. `localhost` on the
phone refers to the phone itself. Keep `DEV_ASSETS_URL` pointed at the computer's
local S3 service; the phone reads assets through ATP's same-origin proxy.
Narrowing a desktop browser checks the responsive layout, while a real phone
also checks touch rotation, two-finger panning and zoom, panel scrolling and downloads.

## Focused viewer demo


Use this ATP PR together with [game-data PR #1](https://github.com/all-the-ponies/game-data/pull/1)
(`MeltyRio/game-data`, branch `codex/3d-resource-association`). Conversion and
native discovery belong to game-data; ATP does not have a Python converter.

In a new review directory, check out the ATP PR branch:

```sh
git clone --branch feature/3d-model-viewer --single-branch \
  https://github.com/MeltyRio/all-the-ponies.git atp-3d-review
cd atp-3d-review
```

Use Node.js 22.12 or newer and pnpm 10.28.2. First obtain a completed local
output from that game-data branch. It must contain
`models_3d.json` and every referenced file under `models/3d/`. Existing upstream
outputs without the new catalogue cannot provide 3D models. Model and animation resources are
not included in either PR; the demo reads resources you have generated locally.
If you already have that output, you do not need Python, ARK files or an APK to
run the viewer. Otherwise follow the producer's
[review input checklist and offline build](https://github.com/MeltyRio/game-data/blob/codex/3d-resource-association/docs/3d-resource-associations.md#prepare-real-game-resources-for-local-review)
first; one isolated RK/ANIM pair is not enough for its normal pipeline.

From the ATP checkout, install with the frozen lockfile and start the demo:

```sh
pnpm install --frozen-lockfile
export MODEL_VIEWER_ASSETS="/absolute/path/to/game-data/dist"
pnpm demo:model-viewer
```

Open `http://127.0.0.1:5195` in a browser. No domain, bucket or deployment is needed.
This address refers to the computer running the command: another reviewer starts
their own local server, rather than connecting to the contributor's localhost.
The page lists the actual catalogue identities. Search for an Object ID, select
it and use the 3D button to open ATP's real viewer. Pony, Pet and pre-generated
Costume entries use their own IDs; costumes may use native names such as `SET_*`.
Only generated entries appear. An explicitly requested missing identity shows a
message and never substitutes another model. For a direct link, for example:

```text
http://127.0.0.1:5195/?identity=Pony_Twilight_Sparkle
```

The selected entry must exist in that catalogue. Animation buttons play its
supported clips once, then restore rest. Every valid clip in the verified native
library is considered; actions that need unsupported events remain excluded with
a producer diagnostic. Catalogue-preferred non-generic actions appear first,
followed by name order, with bold text. Number and direction
variants share collapsible menus styled with ATP's sidebar component; every
original clip remains independently playable. Flight variants stay separate.
The lock switches horizontal/free rotation, and Reset restores the view and pose. Supported additional actors and
native materials load with the selected resource; they do not need separate demo
switches. If the pony has a wardrobe bundle, expand **Wardrobe** to load its
parts. Browse the vertically scrolling outfit grid below the model. Selecting
an outfit replaces that grid with its head, body and available tail parts on a
single scroll background in the same bounded area. Select individual parts;
the round back control restores the grid, its scroll position and the focused card.
Cards use the native set-card background and ATP's outfit names, bonuses and
part thumbnails. Pony pages keep the page's costume order for sets present in the
bundle, then append additional sets from the same native model in bundle order.
The standalone model demo uses the bundle's order.
Browsing an outfit keeps the current mix. The demo uses native IDs when the
full ATP game-data labels and thumbnails are unavailable.

For a first check, select `Pony_Twilight_Sparkle`, open the 3D viewer and click
`gen_idle_00` if listed. The model starts at rest; parent animations do not
autoplay. This pony and that clip were verified with retained 11.4.3c inputs.
Other verified examples are `Pet_Winona`, `SET_TW_1` (a complete costume),
`Pony_Auto_Jack` (an additional actor) and `Pony_Princess_Celestia` (hair material).
They are examples, not assets bundled with the demo or a guarantee for every
input version. Use only entries and actions actually generated in your catalogue.

Keep the terminal running; Ctrl+C stops the local servers. `MODEL_VIEWER_PORT`
overrides the page port. Missing `MODEL_VIEWER_ASSETS` or an unreadable catalogue
stops startup with instructions. There is no built-in model or generated fallback.
Restart the demo after regenerating the catalogue.

The focused page loads ATP's viewer/dialog components and a model picker. Its
local Vite proxy serves the selected output through `/game-assets/` using the
same shared asset loader. It exercises catalogue serialization and component
behavior. Full-page and upload integration use the local S3 workflow above.

### Generate a local output when needed

Use game-data's [setup and build instructions](https://github.com/MeltyRio/game-data/blob/codex/3d-resource-association/README.md).
The [review input checklist](https://github.com/MeltyRio/game-data/blob/codex/3d-resource-association/docs/3d-resource-associations.md#prepare-real-game-resources-for-local-review)
includes the exact branch, native resource categories, directory layout and an
output check for Twilight and her animations. Use its local commands, not the
README's upload example or the Docker image's default upload command.
The normal build runs Transformer and then model generation. For a local review,
use complete, successfully extracted inputs for one fixed game version and an
isolated raw/output directory. For example, from the game-data checkout:

```sh
uv run --no-sync game-data --env dev build \
  --version 11.4.3c \
  --raw /absolute/path/to/isolated-raw \
  --output /absolute/path/to/new-review-dist \
  --skip download extract image_gen
```

Replace the version with the actual input version. The raw directory must contain
`extracted/` with all inputs needed by Transformer and model generation, not just
one RK/ANIM pair. The build writes its private model report under raw and clears
the specified output before Transformer, so use a new output path. Skipping
`image_gen` only skips the later image stage: Transformer can still need its
normal image/SWF tools. Do not add `--skip transform` for an empty output.
This command does not request uploads. Point `MODEL_VIEWER_ASSETS` at the resulting
`new-review-dist`, without copying game files into the ATP checkout.

If an expected identity is absent, inspect `isolated-raw/model-associations.json`
(`generation.excluded` and `identities[ObjectID]`) for its actual dependency or
support diagnostic. If the viewer reports a missing file or format error,
check that the catalogue and the entire referenced `models/3d/` tree came from
the same completed build, then restart the demo. Do not rename another model to
the missing ID or combine a new catalogue with old GLBs.

## Wardrobe

Opening a set centers its name in the Wardrobe header at every screen size,
with the back button at the right. The parts scroll fills the space between
the header and the current outfit.

The pony viewer loads `model.wardrobe` only when its controls are opened. This
optional asset uses `models/3d/<ObjectID>_wardrobe_<sha256>.glb`, matching
its owning model's Object ID and the bundle's digest. It uses the same rig and
shared animation references as the normal model. Old catalogues without it keep
working; costume pages retain their pre-generated complete previews.

The bundle's `atpWardrobe` extras contain verified sets registered for the same
native model, three owner-specific default part IDs,
and each part's slot, native mesh indices and optional linked part. Selection
uses the native Body/Mane/Tail order and LinkedPart cleanup. An undeclared set
slot stays unchanged; an explicit part with no mesh is a valid empty appearance.
Only directly declared parts become buttons. The viewer lists the sets supplied
for the selected display model. For example, Twilight's winged model includes
the alternative-mesh outfit `SET_TW_6` in its wardrobe.

Once the wardrobe is loaded, changing clothing preserves the current action,
its playback position and native events. The initial bundle replacement still
stops the current action. Animations, blinking and Reset view retain the selected clothing. Default
parts remain available from the native default outfit. Supported additional actors keep
their existing animation and follow the replacement owner model. This is a
visual preview without cross-character clothing or crafting; the download uses
the currently selected mix.

Transparent parts of an RK actor share its sort depth. Within the same draw
queue the Android 11.6.0o renderer submits visible parts in descending source
mesh order, including after a wardrobe change. Fluttershy's Seabreeze glasses
(mesh 84) illustrate why this matters. Her open eyes (95) draw first. All four
Seabreeze bodies (85, 89, 90, 92) draw before the glasses. Earlier bodies draw
after the glasses and can leave part of the lens showing the background because
the lens writes depth. Rotating the camera must preserve that outfit-dependent
result even when the parts have different bounding spheres.

ATP prepares that submission order once for each actor. Interactive and wardrobe
nodes carry their RK indices. Plain models, including additional actors, keep the
source order of the surviving meshes in the glTF primitive list. For a free orbit,
the viewer projects each actor's origin into the current camera to place separate
actors back to front. Actors at equal depth keep their scene submission order.
Particle and reward overlays retain their own draw layers.

An animated body or outfit can move outside its rest-pose bounding sphere.
ATP disables frustum culling for skinned meshes so those parts stay visible
when they enter the camera view. Rigid meshes keep normal frustum culling.

## Tests

The Node unit tests use small self-authored in-memory data and need no game assets:

```sh
pnpm test:model-viewer
```

To check a generated asset directory on demand, use the same path selected above.
The validator checks each referenced GLB's byte size and SHA-256 against the
catalogue before checking its glTF structure.

```sh
pnpm test:model-viewer:glb "$MODEL_VIEWER_ASSETS"
```

Use the demo to check appearance, animation playback, interactions and Reset in
a browser. Generated game resources stay outside the checkout. Do not run upload
tools against a partial test output.

For the full site, use ATP's normal development/build instructions and configured
data environment. Run its build and type checking separately; the demo is not a
replacement for those checks or production delivery acceptance.

## Data and hosting contract

The companion game-data change generates `models_3d.json` after Transformer,
using Luna GameObjectData and the same extracted inputs. It writes current
model objects under `models/3d/<ObjectID>.glb` and independent animations
under `models/3d/anim/<sha256>/<native-clip-name>.glb` into the existing complete `dist/`.
Model and embedded texture updates replace the same Object ID key. Animation
digest directories distinguish different native libraries with the same clip
name, and preserve an animation when its content changes. Shared clips retain the same key
across characters. Internal additional actors without a game Object ID keep
their flat `models/3d/<sha256>.glb` model key. The reader also accepts previous
flat SHA keys and SHA-directory model keys. Names use
ASCII letters, digits, underscores and hyphens. The generator reports unsupported names.

The game-data sync process validates the catalogue's local references, uploads
referenced GLBs first, then the catalogue, and finally the root manifest. The
manifest records the hash of the **uploaded, reserialized** catalogue JSON.

Valid Pony, Pet and Costume detail pages show the 3D button directly. The
launcher reads the manifest and full catalogue only when the button is clicked.
Loading remains visible during initialization. A loading failure closes the
viewer and releases its resources; the button remains available.
The loader shares one catalogue version and in-flight request, with independent
caller cancellation. It releases the parsed catalogue after 60 seconds without
a metadata request; selected model descriptions are cloned for each session.
The viewer does not compare those JSON bytes to a pre-upload digest. Each GLB
has a checked byte count and rig compatibility metadata; its SHA-256 identifies
the generated asset without being recomputed in the browser.
Embedded textures and buffers prevent hidden external GLB dependencies.

GLB requests carry their own catalogue SHA-256 in a `v` query parameter. This
changes the browser and Service Worker cache key when a fixed Object ID model
changes. Fixed model keys also use `Cache-Control: no-cache` and request cache
revalidation. Content-addressed wardrobe, animation and anonymous model keys
retain normal caching.
Publishing is not atomic: a failed upload can replace some model files while
leaving the previous catalogue. An old catalogue may then fail its size or
rig check. After publication finishes, reloading the page reads the latest
catalogue and resources. The viewer does not provide historical model snapshots
or automatically retry failed loads.
Retention and eventual deletion of old immutable GLBs remain an upstream
operational decision. ATP adds no upload,
cleanup, native-resource downloader, game-object resolver or native parser.
Production R2/CDN delivery and cache behavior have not been accepted by these tests.

The catalogue is fetched when opening the viewer with `credentials: omit`;
Three.js and WebGL initialize at that point. Requests use ATP's shared
`fetchAsset` source selection, including the development proxy. Catalogue resolution
reads the root manifest afresh and uses its published version for the catalogue. External URLs/path traversal in catalogue entries and
external buffer/image URIs inside GLBs are rejected. Hosting must allow browser
GET/CORS and deliver GLB bytes unchanged. CSP/cache/deployment policies remain
owned by ATP.

ATP reads catalogue schemas 1 through 5. Schema 2 added additional actors and
native material UV clocks, schema 3 added interactions, and schema 4 added
model-specific event bindings. Older inline animation references still work.
In schema 4, integers in an actor's `animations` list index `animationAssets`
directly. Each entry includes its optional `eventBinding`.

In schema 5 those integers index `animationBindings`. A row is either `[clip]`
or `[clip, events, targets]`. Both forms use `clip` to index `animationAssets`.
In the longer form, `events` selects a version 2 record from `animationEvents`
and `targets` lists `[meshName, curve]` pairs. Each `curve` indexes
`visibilityCurves`, so differently named meshes can share key times and values.

The browser parses the full catalogue JSON once per load. It expands animation
references only for the selected model and its additional actor, reusing
resolved bindings within that catalogue. ATP checks the referenced keys,
animation IDs and rigs, then binds tracks when the clip is loaded. It accepts
additional descriptive fields on known bindings, interactions and callbacks.

## Model and animation boundary

A model GLB contains mesh, embedded texture, material, bind matrices and rest
skeleton, but no animation. Verified PonyBook previews use the first frame of the
native Conversation idle on opening, action completion and Reset, without parent
autoplay. World previews and pets use their own producer-selected rest poses.

An animation GLB contains joints and standard STEP tracks, plus optional native
interpolation samples, but no mesh or texture. Both use ordinary glTF 2.0
structures plus small extras:

- `atpRig`: version, coordinate convention, indexed hierarchy and compatibility
  key derived from the explicitly selected native animation library content.
- `atpClip`: native FPS, frame count and duration; optional `nativeSampling`
  version 2 references glTF-space FLOAT VEC3 positions and VEC4 raw XYZW quaternion
  accessors in frame-major, joint-major order. Model-specific callbacks and
  visibility curves come from the catalogue.
- `atpInteractions`: model-side native eye and SubObject mesh indices, hidden
  node indices and any embedded finite emitter definitions/textures. Nodes outside the
  default scene are loaded explicitly with the same skeleton; their declared
  visibility is applied before material setup, camera fitting or first render.
- `atpNativeDepth`: native material depth test/write flags not represented by
  standard glTF material fields.
- `atpNativeUVClock` carries a positive speed, an initial value, a reset value
  and an upper threshold. When an update exceeds the threshold, the shared
  clock takes the declared reset value. Zero and negative source speeds keep
  the authored `KHR_texture_transform` offset and omit the clock.
- `atpNativeMane: 1`: the reviewed 11.6.0.2 ordinary hair program. ATP uses the
  same phase for UV motion and vertex displacement before skinning.

The viewer checks these records, hierarchy, node associations, track channels,
STEP interpolation and sample times before rebinding tracks to model node UUIDs.
It does not infer compatibility from a character's name or bone count. This
profile is intentionally conservative: it is not a general retargeting system.
Changing a native library invalidates its rig identity even if only one clip
changed. The caller still must establish the RK/library association from native
metadata; these formats alone do not prove that any arbitrary pair belongs
together.

For `nativeSampling` version 2, the viewer interpolates the glTF model-space
positions linearly and raw quaternions with shortest-path normalized linear
interpolation, then derives parent-local transforms for the existing Three
mixer. Quaternion endpoint lengths are retained; normalizing before mixing or
using parent-local SLERP would change the reviewed native result. Tracks share
one native pose calculation for each mixer time. The final frame
remains held through the existing clip duration, and completion/Reset behavior
is unchanged. This does not implement the game's multi-layer animation or queues.

Older clips without `nativeSampling` continue to use STEP. Version 2 sampling
records can carry extra metadata. An unsupported version or an invalid sample
accessor fails clip loading. Ordinary glTF
viewers can still read the standard STEP tracks in new files. Regenerate local
game-data output to exercise native interpolation; existing GLBs do not contain
the original compressed quaternion lengths and cannot recover them from matrices.

Each parent clip is fetched only when first selected, then reused within that viewer
session. Content-addressed assets can use ordinary HTTP caching across sessions;
there is no additional persistent application cache or large shared library
pre-download. Closing releases the session cache and GPU resources.
Loading is exposed through `aria-busy` without a flashing text message;
downloading a clip does not resize or recenter the open dialog.

## Declared additional actors

Game-data can supply one `additionalActor` from the selected native object's
`AdditionalObject` declaration. The client consumes the generated reference,
rest matrix, parent root ordinal and `native-first-then-random-v1` controller;
it does not resolve native resources or infer ownership. The child has its own
rig, mixer and original CSV clip order: first index zero, then a random index
at each completion. It may repeat an index. Clips are fetched on demand and do
not enter the parent's action menu.

The scene uses native scale/offset/LockRotate fields and parent-root X/Z motion.
These are adapted from a stationary world actor to an uncompressed free 3D
preview, as documented by game-data's `docs/3d-additional-actors.md`. This is not
a reproduction of every native UI. Orbit views the complete scene; it does not
change the native fixed-heading reference. Single-sided planar effects remain
single-sided and can appear edge-on or disappear from their reverse side.
Initial framing includes both actors, so a large or distant child can reduce
the parent's on-screen size. Motion can still exceed initial bounds.

The child plays while the parent rests and shares page-hidden pause, rendering,
cancellation and disposal. Reset view restarts its first clip. A failed initial
child load fails the complete scene and releases partial resources. A failed
later clip is reported; it never substitutes an unrelated clip. The verified
hair UV clock also runs while the parent rests and pauses when the page hides.

## Interaction and lifetime

Locked rotation keeps the initial elevation. Drag horizontally with the mouse
or one finger, or use the left/right keys, to orbit the model. The scroll wheel
and two-finger pinch zoom in both modes. Right-drag, Shift-drag or slide two
fingers together to pan. The model stays at its panned position when you orbit
or zoom. Orbit and pan coast after release with an OrbitControls damping
factor of 0.1. Unlocking also allows vertical orbit
and keeps the current view and animation. Resizing the preview preserves the
orbit and relative zoom within the zoom limits. Reset view clears the timeline,
restores the rest pose and fits the default angle to the current preview.
Locking rotation again does the same unless playback is paused. In that case
it only restores the camera elevation and keeps the selected pose.
Equipped clothing stays selected.

Models with animations show a timeline, Play/Pause and Repeat from the start.
Selecting a clip plays it once by default. Completion restores the rest pose
after the mixer update. The animation on the timeline stays highlighted in
the list, even after playback ends. Press Play to replay or drag the timeline
to select a native frame, including the final pose.
While paused, adjust the view and press Play to continue from that pose.
Turning Repeat on resumes a paused animation from the current position or
replays a finished animation from the start. Turning it off keeps a paused
animation paused and lets a playing animation finish its current cycle.
Before choosing an animation, Repeat sets the mode for the next selection.
It only affects live animation playback.
The camera saves the current view as a transparent PNG without changing playback.

Switching animations aborts the previous request. Unmounting removes controls,
listeners and observers, stops the render loop, aborts requests, releases textures,
meshes, skeletons and mixer state, and destroys the WebGL context. GPU creation
is deferred to mounted client code, so SSR does not require WebGL.

Controls retain ATP's gradient and menu dark-fill focus feedback without an
additional browser outline.

### Native PonyBook interactions

Regenerated game-data output may provide `interactions: {version: 1,
clickAnimations: [...], dizzyAnimation?: id}` for a Pony or its pre-generated
Costume. ATP does not infer these lists from names. Pets and older catalogues
keep their existing playback controls.

The model profile carries the producer's verified `blink` capability alongside
its eye groups. The viewer uses this source capability, independently of whether
all corresponding geometry survives conversion, with a 2–5 second open interval
and a 0.1 second closed interval. An empty rendered eye state still hides other
eye groups and retains `EyeSet` expression/EnableBlink changes and the native
blink timer. No eye geometry is invented. Events use integer native frames;
pose interpolation remains independent. Every crossed event runs in source
order, including frame zero.

A mouse click or single-finger tap must hit the currently visible skinned
model. Blank space, dragging, cancellation, modifier/right buttons and multiple
fingers cannot trigger an action. The viewer chooses among the supplied native
click entries, excluding the current action when another is available. This is
a viewer policy over native allowed actions, not a reproduction of the game's
remote-service random gate or directional action selection.

Four qualifying horizontal rotation releases play the supplied dizzy action.
Each release uses signed displacement modulo 360 degrees and must be strictly
over 220 degrees; its final pointerup displacement counts. Both locked and free
rotation use this rule. Reset and mode changes clear the count. There is no
fallback when the producer cannot validate that action or all of its events.

The reviewed `mlp_arena_pony_defeat_02` event renders the original embedded
texture and finite particle parameters as an additive, camera-facing effect
at the model origin. The viewer reads positive finite lifetime, time warp and
speed and particle count from the particle definition. A burst draws the live
particles as instances of one textured plane, each with its own transform and RGBA.
A native dizzy action with no such event does not acquire synthetic stars.
Normal clip completion restores the rest pose/default eyes and lets an active
particle burst finish. Reset, replacing an action and closing clear the effects.
Eligible model rows can also reference a shared `princessReward` asset. Its
callback belongs to the character controller and fires at native frame 90 of
`gen_interact_centre_01`. The real-time viewer and WebP export read the same
six shard sprites, bounce trajectories, shadows and particle artwork. Each
reward emitter reads its own particle count. A positive integer limits total
emissions and `-1` allows continuous emission during its owner’s lifetime. A shared
skeletal animation can therefore play without granting its callback to every
consumer of that clip.

Reward physics and particles advance in 1/60-second steps during playback,
timeline scrubbing and WebP export. Scrubbing within a cycle reuses its random choices
for the shards and particles. A new loop or replay draws fresh choices.
WebP reuses one sequence across its three sampling passes.

Eyes, effects, poses, material clocks and companions share the existing paused
page clock and resource lifecycle. The producer's source evidence and exclusions
are described in game-data's `docs/3d-resource-associations.md`.

## Review scope and limitations

This is a basic playback consumer. Native source discovery and default/outfit
selection belong to game-data; a missing catalogue identity closes the viewer
while leaving its 3D button available.
Full creator packages, recursive companions, general native event
execution, task scenes and character-family action sorting are outside the viewer. One explicitly declared additional actor is supported as described above.
The supported callbacks are the versioned parent EyeSet/SubObject/finite-emitter profile and the model-bound princess reward described above.
Unknown events, unresolved event dependencies and eventful independent companions
are rejected rather than silently rendered without their behavior. The inactive
horn surface uses an alpha mask. Hair uses the verified UV clock, and the
reviewed 11.6.0.2 program also displaces vertices before skinning. An unreviewed
hair program keeps the existing UV path. Unsupported material or controller
declarations still fail. Standard glTF validation checks format compliance.

The focused unit tests use synthetic inputs for the core asset, animation and
interaction contracts. Real-model visual review uses locally generated game-data
output through the demo. Physical iOS/Safari remains unverified. English strings
use ATP's usual fallback; additional translations are deferred.

The small GLB extras profile remains a review point for this Draft PR. Generation
is owned by game-data. No new registry package, independent Luna Kit PR or
resource hosting system is added. This source is GPL-3.0-only like
ATP; Luna Kit is GPL-3.0, Three.js is MIT, NumPy is BSD and Pillow is MIT-CMU.
Third-party code and model/animation resources are not vendored. The native
wardrobe scroll is a regular static UI asset at
`src/assets/images/ui/native-wardrobe-set-card.png`, referenced by component CSS
and bundled by Vite alongside ATP’s existing game-derived UI artwork. It is never
extracted during a build or fetched from the model catalogue.

The viewer's lock and export controls use ATP's `button-circle button-blue`
classes at the same 2rem diameter as the Back button. `ui/icons/download-icon.png`
is the white foreground layer from PonyBook's `MoveToInventiryBtn` (shape 297),
with transparent margins trimmed; the native blue background is excluded. It
uses the same static image reference pattern as ATP's other button icons.

The contributor adapted the Reset icon from the "Retrieve Information" icon in
the game assets. The bundled `ui/icons/reset-view-icon.png` has SHA-256
`59cdb8cfef0d4cc5a39e43f526cb15570457a7086b4f8c5fadd9b1edb10a9982`.
The contributor sourced `ui/icons/info-icon.png` from the game's CollectionFashion info button.

### Native SubObject visibility and shared clips

ATP resolves each event-bearing animation to a model-specific
`eventBinding: {version: 2, events: [...], visibility: [...]}`.
`events` contains EyeSet expression/blink settings and finite Emitter callbacks.
Each `visibility` entry names its target mesh and provides a Boolean curve.

```json
[{"meshName": "wings", "times": [0, 1.5, 3], "values": [false, true, false]}]
```

The producer resolves native SubObject and EyeSet writes against the retained
model. `meshName` is the original mesh name, `times` are seconds (`frame / fps`),
and `values` are booleans. Curves start at the model default and fold frame-zero
and same-time writes in native source order. Later keys are retained even when
their value repeats, because a native write also ends a procedural blink override.

ATP directly consumes these curves for both preview and download. At load time
it creates runtime-only `BooleanKeyframeTrack`s targeting the resolved object's
UUID `.visible` property. Float64 times retain exact native boundaries. Hidden
eye/prop nodes are attached before binding; generic readers of the source model
still see its static pose. No event-to-curve conversion runs in the frontend.
Animation GLBs contain skeletal data; model-specific visibility and callbacks
are carried by the catalogue binding.

The eye controller keeps expression and blink timing, while the mixer writes
tracked eye visibility. A blink supplies a track override until the next native
visibility key; seeks and loops clear it before sampling. Untracked eyes and
finite emitters retain their existing controllers. STEP and native transform
interpolation are unchanged; loading no longer recomputes every source pose for
comparison with the standard animation channels.

Restart, Reset, animation changes and returning to rest restore default meshes.
The runtime controller provides `seek(seconds)`, `setLoop(boolean)` and `replay()`;
button playback remains once by default. Seek reconstructs eyes/effects at the
requested local time (wrapping in repeat mode), including after completion.
Actual action-local time and loop cycles drive callback reconstruction. Completion
restores defaults after mixer evaluation while preserving the finite effect tail.
Late emitter events initialize at their original event time and advance by their
elapsed age; already-expired events allocate no particle instance. On-time events
retain native emission on the first positive update.
`preferredAnimations` is an optional model-level list of exported animation IDs.
Its non-generic entries are promoted and marked in the menu without changing
which clips are available.


## Animated WebP export

The export keeps the chosen viewing direction and samples the selected clips in
order at 60 fps. It measures the visible pixels over the entire sequence, including
companions, shader-driven hair and detached effects. It renders again at a density
of about 512 pixels across the reference pose, extending the transparent canvas as
needed for travel. Browser zoom and pan do not set the image resolution. Each
lossless frame replaces the rectangle of changed pixels, including newly transparent
ones. A frozen turntable makes one revolution around the center of the selected
pose, even when the actor has moved away from its starting point.

The selection panel shows the combined duration against the 30-second limit.
While the export is being prepared, the selected actions play in order in the
viewer. A frozen turntable displays the selected pose rotating from the chosen
view. The on-screen model advances through the same 60 Hz samples as the
download and draws at up to 30 fps. Its own clock keeps it moving through the
three export passes. The original pose stays available for framing and cancellation.

The completed preview plays every other rendered frame on a transparent canvas
at 30 fps. It selects frames by elapsed time and loops at the duration of the
60 fps WebP. While the result is visible, the covered 3D canvas suspends rendering
and input. Preview frames fit within 512 × 512 pixels. The download keeps the
full export resolution and all 60 samples per second.
Cancel during rendering or playback returns to the ordered selection and focuses
Preview. The selected clips can then be edited or rendered again. Cancel from
selection returns to the viewer.

When the catalogue identifies the model's native motion root, each clip in a
playlist starts at the preceding clip's final horizontal position. Vertical
motion, joint poses and timing come from the original clips. Companions share
the placement offset, and a princess reward stays where it appeared. Models
without a resolved motion root keep each clip's authored starting position.

For straight map travel, the 11.6.0o arm64 game library registers start,
cruise and distance-specific stop clips in its world movement setup
(`0x33cd8c`). Its route controller accepts positive steps (`0x83051c`).
Playlists use that rule along glTF +Z for neighboring map clips. A straight
start can lead into its cruise or stop, and a cruise can lead into its stop.
The supported families are trot, walk, flight and Granny's walk. Derpy's stop
variants pair with the ordinary trot or flight cruise. The ordinary trot and
walk profiles use `gen_trot_end_20` and `gen_walk_end13` for their shortest
stop. The return portion of a root track holds the forward distance already
reached. A playlist's straight takeoff (`gen_fly_start`) also keeps its
forward progress when followed by a freely selected action.

The game picks directional starts using the angle to its next waypoint and
steers the actor toward that waypoint (`0x33fb18`, `0x33fe3c`). A playlist
has no waypoints, so directional clips keep their authored turn. Single clips
keep their original trajectories. The aerial entrance path at `0x344678` issues
`gen_fly_entance` and `gen_fly`, with `gen_fly_land` used for balloon landings.
Luna's 11.6.0.2 `pony_type03_hair.csv` assigns both `gen_fly_start` and
`gen_flying` the same first 14 native samples (2360–2373). Freely combining
clips can repeat a movement or change pose at a cut.

## Client-side GLB download

The circular download icon at the preview's bottom right enters a temporary export
selection mode. The lock remains at the top right. Normal viewing hides all export
selection controls. Export mode reuses the animation list and its collapsible
groups, with the standard inventory-style green plus/red minus buttons. Selecting
an animation does not play it; clicking its name still previews it. Group and
Select All controls operate on the complete stable-ID collection, including
collapsed groups. A partial group shows a green plus without clearing its children.
The download icon shows a red count badge only when pony animations are selected;
it counts individual clip IDs, including all children of selected groups.

The Export button snapshots the currently equipped appearance and selected clip IDs.
With no selected pony animations it downloads the pony without animation; otherwise
each selected ID becomes a separate named glTF animation in one self-contained GLB.
When a companion is available, every download includes its model and complete
native animation library independently of the pony selection; no extra control is shown.
Combined downloads name clips `pony/<id>` and `companion/<id>`. Each clip retains
its own duration and targets only its actor; no combined loops or random playback
schedule are exported. The companion's fixed placement encloses both its mesh and
independent skeleton, without following the pony's animated root.
Cancel or successful export clears this temporary selection and returns to normal
viewing without changing the pose, outfit or expanded animation groups. Cancel
and closing the viewer abort pending work. Opening another identity starts fresh.
Export errors remain visible for retry. No explanatory disclosure is shown in
the viewer. The title is plain ATP blue text with compact top spacing; the
wardrobe back control appears only while the wardrobe is open on outfit parts.

The exporter is lazy-loaded on final confirmation. It reuses validated source
JSON and binary data, including original embedded textures, rather than serializing
the live renderer. Unused wardrobe nodes and unreferenced vertices are omitted;
shared geometry attributes, textures and animation samplers are reused. Pony
pages export the current mixed outfit. Individual costume pages export their
existing complete appearance. No production GLB, catalogue or producer contract
changes are needed. The exporter retains source image bytes. Only download copies of BLEND materials
with a fully opaque base-color image, unit material alpha and no RGBA vertex colors
are changed to OPAQUE. Mixed-alpha images and MASK materials retain their semantics.
Images are decoded from embedded source bytes once per export and released after
inspection, independently of preview ImageBitmap disposal.

Native custom skeletal interpolation is sampled once per pose at 60 Hz into
standard translation/rotation tracks; existing ordinary STEP tracks remain STEP.
Preview and export consume the same producer-generated `{meshName, times, values}`
array. Each original mesh name resolves to every matching glTF mesh node, retaining
the names without numeric suffixes. Every included controlled node receives its
own visibility channel. Preview binds named curves to actual scene objects and
uses discrete Boolean tracks, with a procedural blink override for eye meshes.

Explicit native SubObject and EyeSet writes become standard STEP scale channels
at their frame/fps boundaries (subject to glTF Float32 timestamp precision).
Independently controlled skinned meshes use private joint branches so hiding a
prop or eye never scales the shared body skeleton. Visibility scales target
ordinary parent nodes. Branches reuse the same skeletal animation samplers.
Every clip writes each included branch's initial visibility to avoid state
leaking from another clip. Downloads retain the generated mesh and rig coordinates, so models face the
same way as in the viewer. The rig and animation files share the glTF coordinate profile.
A shared nonzero skeleton root supports Blender import even when a part starts
hidden. No converter-specific hold keys or coordinate-root baking are applied.

This preserves supported native eye expressions and clip-specific eye changes.
Real-time hair deformation and UV motion, procedural blinking, particles and
scripted events are preview features. Companion skeletal motion uses the same
native sampling path as pony clips. Blender imports the standard clips as Actions
with stashed NLA tracks. Users choose which actions to play on each armature.
Original textures, genuine transparency and KHR_materials_unlit are retained without
converting unlit surfaces to emissive PBR materials for a particular importer.
Single-sided materials, including inverted hull outlines, require the importing
renderer to honor glTF backface culling. Blender Material Preview/EEVEE does;
Cycles does not reproduce that culling automatically and may need material setup.
The GLB does not require an ATP runtime or Blender add-on.

Focused checks cover selection semantics and native visibility boundaries.
Representative real Applejack mixed-outfit model-only, single-clip and three-clip
exports were loaded independently with Three.js and validated by Khronos with
zero errors/warnings. Blender 5.2.2 imported the three-clip file with separate
Actions, a usable armature, costume skinning and native prop/eye transitions.
Local browser interaction checks cover entry/cancel/success, keyboard focus,
selection versus playback, current outfit and independent costume downloads,
and desktop/390px layouts. These are representative checks, not a claim that all
models, large selections or physical mobile browsers have been tested.

References: [Three.js GLTFExporter](https://threejs.org/docs/pages/GLTFExporter.html)
for explicit animation selection and binary export, and the
[glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)
for supported animation targets, STEP interpolation and skin transforms. A small
source-data writer is used here to preserve original texture bytes and avoid
losing ATP's native interpolants through generic scene serialization. No new
package or copied third-party implementation is introduced. No Blender-specific extension is required for this download flow.


GLB does not store Blender's Object Mode, viewport shading or scene colour
management. Those settings belong to a .blend file. Blender's importer maps
alphaMode BLEND to its Blended surface method, which can cause sorting artifacts
when opaque surfaces and translucent accessories both use BLEND. Spike and Coiffed comparisons
confirmed that Dithered restores the texture appearance without changing the GLB.
Blender also activates the first imported action above its stashed NLA tracks;
select the intended action or solo its NLA track to preview another clip. The user
confirmed Coiffed's appearance and animations after these Blender-side adjustments. The exporter does not embed Blender-specific setup or
Apple GLB-to-USD workarounds.


### Resource processing and review boundary

The catalogue is validated when resolving an identity, including allowed asset
keys. GLB loads check the response size and format, then reject external buffers
or images before invoking the loader. Native animation
timing and rig compatibility are checked in `bindAnimation`; the playback
controller reuses that result instead of checking duration again.

Playback keeps bound clips only for the current model. Export owns its temporary
animation resources and releases them after baking. A representative two-clip
local measurement put each fetch/parse and binding step at roughly 4–5 ms, so
there is no additional persistent cache or export/preview shared ownership layer.
The exporter packs its existing chunks directly into the final GLB, avoiding an
extra full binary-buffer allocation and copy. These are local measurements, not
network or mobile performance guarantees.

### Skin weights

The viewer uses standard `JOINTS_0` and normalized `WEIGHTS_0` for CPU skinning
and ordinary GPU skinning. The shared glTF loading path uses GLTFLoader's
normalization to avoid artifacts such as Coiffed's underweighted scarf and hind
legs. Materials marked `atpNativeMane: 1` use `_NATIVE_JOINTS` and
`_NATIVE_WEIGHTS` for the hair program's GPU skinning.

Downloads retain standard skeletal animation and skinning data, including the
original joint and weight attributes when present.
The converter removes fully collapsed zero-weight triangles before export and
rejects retained zero-weight vertices rather than inventing bone influences.
