// Helpers for per-element sounds (features/elementSounds.js). Kept free of visualizer.js imports, which
// read the DOM on import, so they can be unit tested.
//
// A sound is stored on its SVG element as a base64 data URL, like the dropdown question attributes,
// so it is saved and exported with the visual and needs no database or API change.

export const TOOLTEXT_SOUND_EDITOR = "Add Sound"
export const MODELABEL_SOUND_EDITOR = "soundEditor"

export const SOUND_ATTRIBUTE = "element-sound"
// Only for showing the survey maker which file is attached; playback never reads it
export const SOUND_NAME_ATTRIBUTE = "element-sound-name"
// Percentage of the file's own loudness; left off at 100
export const SOUND_VOLUME_ATTRIBUTE = "element-sound-volume"
// Above 100 makes a quiet file louder, which the Web Audio gain in elementSounds.js allows. There is
// no 0: participants' volume multiplies this, so a silent sound could never be turned up.
export const SOUND_VOLUME_RANGE = { min: 5, max: 200, step: 5 }
const DEFAULT_VOLUME = 100

// Per file. Base64 makes a 25 MB file about 33 MB of text, and the whole SVG is re-sent on every autosave.
export const MAX_SOUND_BYTES = 25 * 1024 * 1024

// Largest SVG, in characters, that a sound may grow a visual to. The visual API takes at most 50 MB in
// one request, which is how a question or survey copy sends the SVG, and MySQL's max_allowed_packet
// (64 MB) caps each save, so this leaves room for the rest of the visual.
export const MAX_VISUAL_CHARS = 45 * 1024 * 1024

// Browsers and operating systems report the same format under several MIME types, so the extension
// is accepted as well. Every listed format plays in current Chrome, Firefox, Edge and Safari, apart
// from Ogg in older Safari.
const SOUND_TYPES = {
    mp3: ["audio/mpeg", "audio/mp3"],
    wav: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
    ogg: ["audio/ogg", "application/ogg"]
}
const ALLOWED_MIME_TYPES = new Set(Object.values(SOUND_TYPES).flat())
const ALLOWED_EXTENSIONS = new Set(Object.keys(SOUND_TYPES))

// For the file picker's accept attribute
export const SOUND_ACCEPT = [...[...ALLOWED_EXTENSIONS].map(ext => `.${ext}`), ...ALLOWED_MIME_TYPES].join(",")

// The attribute arrives from stored or imported SVG, so anything other than base64 audio of an allowed
// type is refused: a remote URL would let an imported SVG make participants' browsers fetch it.
const SAFE_SOURCE = new RegExp(`^data:(?:${[...ALLOWED_MIME_TYPES].map(escapeRegExp).join("|")});base64,[A-Za-z0-9+/]+=*$`)

/**
 * Checks a picked file before it is read. Returns a message for the survey maker, or null if it is fine.
 * @param {{name?: string, type?: string, size?: number}} file
 * @returns {string|null}
 */
export function validateSoundFile(file) {
    if (!file) return "Choose a sound file."
    if (!isAllowedFormat(file)) return "Choose an MP3, WAV or OGG file."
    if (!(file.size > 0)) return "That file is empty."
    if (file.size > MAX_SOUND_BYTES) return `Choose a file of ${MAX_SOUND_BYTES / (1024 * 1024)} MB or less.`
    return null
}

/**
 * Whether a visual still fits in one save after an element's sound changes from oldSrc to newSrc.
 * @param {number} svgChars length of the serialized SVG now, which includes oldSrc
 * @param {string|null|undefined} oldSrc sound the element has now, if any
 * @param {string} newSrc sound it would get
 * @returns {boolean}
 */
export function soundFitsInVisual(svgChars, oldSrc, newSrc) {
    return svgChars - (oldSrc?.length || 0) + newSrc.length <= MAX_VISUAL_CHARS
}

/**
 * True when src is base64 audio of an allowed type, and so is safe to play.
 * @param {*} src
 * @returns {boolean}
 */
export function isSafeSoundSource(src) {
    return typeof src === "string" && SAFE_SOURCE.test(src)
}

/**
 * Reads an element's sound. Returns null when there is none or it is not safe to play.
 * @param {Element|null} element
 * @returns {{src: string, name: string, volume: number}|null} volume is 1 for the file's own loudness
 */
export function readElementSound(element) {
    const src = element?.getAttribute(SOUND_ATTRIBUTE)
    if (!isSafeSoundSource(src)) return null
    return { src, name: element.getAttribute(SOUND_NAME_ATTRIBUTE) || "Sound", volume: readElementVolume(element) / 100 }
}

/**
 * An element's volume as a percentage, kept inside SOUND_VOLUME_RANGE and on its steps. Imported SVGs
 * can hold any value, so anything unreadable counts as 100.
 * @param {Element|null} element
 * @returns {number}
 */
export function readElementVolume(element) {
    return clampStep(parseFloat(element?.getAttribute(SOUND_VOLUME_ATTRIBUTE)), SOUND_VOLUME_RANGE, DEFAULT_VOLUME)
}

/**
 * Sets an element's volume as a percentage. 100 removes the attribute, so the stored SVG stays short.
 * @param {Element} element
 * @param {number} percent kept inside SOUND_VOLUME_RANGE
 */
export function writeElementVolume(element, percent) {
    const volume = clampStep(percent, SOUND_VOLUME_RANGE, DEFAULT_VOLUME)
    if (volume === DEFAULT_VOLUME) {
        element.removeAttribute(SOUND_VOLUME_ATTRIBUTE)
    } else {
        element.setAttribute(SOUND_VOLUME_ATTRIBUTE, String(volume))
    }
}

/**
 * Stores a sound on an element. Returns false, leaving the element unchanged, if src is not safe.
 * @param {Element} element
 * @param {string} src base64 data URL
 * @param {string} name file name shown to the survey maker
 * @returns {boolean}
 */
export function writeElementSound(element, src, name) {
    if (!element || !isSafeSoundSource(src)) return false
    element.setAttribute(SOUND_ATTRIBUTE, src)
    const trimmed = typeof name === "string" ? name.trim() : ""
    if (trimmed) {
        element.setAttribute(SOUND_NAME_ATTRIBUTE, trimmed)
    } else {
        element.removeAttribute(SOUND_NAME_ATTRIBUTE)
    }
    return true
}

/**
 * Removes an element's sound.
 * @param {Element|null} element
 */
export function clearElementSound(element) {
    element?.removeAttribute(SOUND_ATTRIBUTE)
    element?.removeAttribute(SOUND_NAME_ATTRIBUTE)
    element?.removeAttribute(SOUND_VOLUME_ATTRIBUTE)
}

/**
 * Reads a file as a data URL. Some systems report an empty or generic MIME type for audio files that
 * passed validateSoundFile on their extension, so the type in the URL is replaced with one worked out
 * from the extension; otherwise isSafeSoundSource would refuse it.
 * @param {File} file
 * @param {typeof FileReader} Reader replaceable in tests
 * @returns {Promise<string>}
 */
export function readSoundFile(file, Reader = FileReader) {
    return new Promise((resolve, reject) => {
        const reader = new Reader()
        reader.onload = () => resolve(withSoundType(String(reader.result), file))
        reader.onerror = () => reject(reader.error || new Error("Could not read the sound file"))
        reader.readAsDataURL(file)
    })
}

/**
 * Sets the MIME type of a data URL to the standard one for the file's format, worked out from its
 * type, or from its extension when the type is missing or not an allowed audio type. Aliases such as
 * audio/x-wav become audio/wav, so every stored sound uses a type all browsers recognise.
 * @param {string} dataUrl
 * @param {{name?: string, type?: string}} file
 * @returns {string}
 */
export function withSoundType(dataUrl, file) {
    const comma = dataUrl.indexOf(",")
    if (!dataUrl.startsWith("data:") || comma < 0) return dataUrl
    const format = Object.keys(SOUND_TYPES).find(key => SOUND_TYPES[key].includes(file?.type)) || extension(file?.name)
    const type = SOUND_TYPES[format]?.[0]
    if (!type) return dataUrl
    return `data:${type};base64,${dataUrl.slice(comma + 1)}`
}

// Speaker icons hold a sound for survey makers who do not want to put it on an existing element
const SPEAKER_CLASS = "speaker-icon"
export const SPEAKER_TEXT = "\u{1F50A}"
// Icon size as a share of the visible width when it is placed, so it looks the same size at any zoom
const SPEAKER_SIZE_RATIO = 0.05
// Range of the popup's size slider, as a percentage of the visual's full width
export const SPEAKER_SIZE_RANGE = { min: 0.5, max: 20, step: 0.5 }

/**
 * Makes a speaker icon centred on point. The caller adds it to the SVG as a visual element.
 * @param {Document} doc
 * @param {{x: number, y: number}} point centre, in SVG coordinates
 * @param {number} viewWidth visible width of the visual, in SVG units
 * @returns {SVGTextElement}
 */
export function createSpeakerIcon(doc, point, viewWidth) {
    const icon = doc.createElementNS("http://www.w3.org/2000/svg", "text")
    icon.classList.add(SPEAKER_CLASS)
    icon.setAttribute("text-anchor", "middle")
    icon.setAttribute("dominant-baseline", "central")
    icon.setAttribute("font-size", String(roundTo(Math.max(viewWidth, 1) * SPEAKER_SIZE_RATIO)))
    moveSpeakerIcon(icon, point)
    icon.textContent = SPEAKER_TEXT
    return icon
}

/**
 * @param {Element|null} element
 * @returns {boolean}
 */
export function isSpeakerIcon(element) {
    return Boolean(element?.classList?.contains(SPEAKER_CLASS))
}

/**
 * Centres a speaker icon on point.
 * @param {Element} icon
 * @param {{x: number, y: number}} point in SVG coordinates
 */
export function moveSpeakerIcon(icon, point) {
    icon.setAttribute("x", String(roundTo(point.x)))
    icon.setAttribute("y", String(roundTo(point.y)))
}

/**
 * An icon's size for the popup's slider: a percentage of the visual's full width, kept inside
 * SPEAKER_SIZE_RANGE and on its steps.
 * @param {Element} icon
 * @param {number} fullWidth full width of the visual, in SVG units
 * @returns {number}
 */
export function speakerSizePercent(icon, fullWidth) {
    const fontSize = parseFloat(icon.getAttribute("font-size")) || 0
    return clampSize(fullWidth > 0 ? (fontSize / fullWidth) * 100 : SPEAKER_SIZE_RANGE.min)
}

/**
 * Sets an icon's size from the slider. The icon is centred on its x and y, so it grows in place.
 * @param {Element} icon
 * @param {number} percent of the visual's full width; kept inside SPEAKER_SIZE_RANGE
 * @param {number} fullWidth full width of the visual, in SVG units
 */
export function resizeSpeakerIcon(icon, percent, fullWidth) {
    icon.setAttribute("font-size", String(roundTo((clampSize(percent) / 100) * Math.max(fullWidth, 1))))
}

/**
 * Where a dragged icon goes: its start position moved by how far the pointer has moved, so it does not
 * jump to centre on the pointer when the drag starts off-centre.
 * @param {{x: number, y: number}} start icon position when the drag began
 * @param {{x: number, y: number}} from pointer position when the drag began, in SVG coordinates
 * @param {{x: number, y: number}} to pointer position now, in SVG coordinates
 * @returns {{x: number, y: number}}
 */
export function dragPosition(start, from, to) {
    return { x: start.x + to.x - from.x, y: start.y + to.y - from.y }
}

function clampSize(percent) {
    return clampStep(percent, SPEAKER_SIZE_RANGE, SPEAKER_SIZE_RANGE.min)
}

// Keeps a slider value inside its range and on its steps; fallback is used for anything not a number
function clampStep(value, { min, max, step }, fallback) {
    const number = Number.isFinite(value) ? value : fallback
    return Math.min(max, Math.max(min, Math.round(number / step) * step))
}

// Two decimals is finer than a screen pixel at any zoom that is usable, and keeps the stored SVG short
function roundTo(value) {
    return Math.round(value * 100) / 100
}

function isAllowedFormat(file) {
    return ALLOWED_MIME_TYPES.has(file.type) || ALLOWED_EXTENSIONS.has(extension(file.name))
}

function extension(name) {
    if (typeof name !== "string") return ""
    const dot = name.lastIndexOf(".")
    return dot < 0 ? "" : name.slice(dot + 1).toLowerCase()
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
}
