// Per-element sounds (issue #58). Survey makers attach a sound to an element with the editor's
// Add Sound tool, or click empty space to place a speaker icon that holds one. Participants hear
// the sound when they click the element or icon, in every question type, alongside whatever else the
// click does there (selecting, opening a dropdown question, and so on).
// Storage, validation and speaker icon helpers are in ./elementSoundData.js.

import { visualizationElement, wrapper, page, visualContainer, autosave, sourceType, staticvis, debug, screenToSVG } from "../visualizer.js"
import { findVisualElement } from "./elementEvents.js"
import { placeCard, anchorCard, followCard, isDrag } from "./dropdownQuestionData.js"
import { TOOLTEXT_LASSO } from "./selectElements.js"
import {
    readElementSound,
    writeElementSound,
    clearElementSound,
    validateSoundFile,
    readSoundFile,
    createSpeakerIcon,
    isSpeakerIcon,
    moveSpeakerIcon,
    dragPosition,
    speakerSizePercent,
    resizeSpeakerIcon,
    soundFitsInVisual,
    readElementVolume,
    writeElementVolume,
    SOUND_ACCEPT,
    SOUND_ATTRIBUTE,
    SOUND_VOLUME_ATTRIBUTE,
    SOUND_VOLUME_RANGE,
    SPEAKER_SIZE_RANGE
} from "./elementSoundData.js"

const MODELABEL_EDITOR = "soundEditor"
const TOOLTEXT_EDITOR = "Add Sound"
// Removed when the popup closes and whenever an SVG loads, so it never stays in the stored SVG
const EDITING_CLASS = "sound-editing"

let isEditor = false
let ui = null
// Element the editor popup is open for
let current = null
let returnFocus = null
let anchor = null
let following = false
let pressedAt = null
// Speaker icon being dragged: { icon, start, from, moved }
let dragging = null
// True while the size slider is held; the popup stays still until it is released, then catches up
let resizing = false
// Sound picked in the popup but not yet saved
let pending = null
// Bumped each time the popup opens or closes, so a file that finishes reading afterwards is dropped
let readToken = 0
// One player, so clicking another element stops the sound already playing instead of overlapping it.
// Holds { audio, gain, volume }; gain is null where the Web Audio API is missing, and volume is the
// sound's own volume, 1 for the file's own loudness.
let player = null
// The participant's volume control, 0 to 1, applied on top of each sound's own volume. Kept in the
// browser so it carries over to the next question, which loads a new page.
let participantVolume = 1
const PARTICIPANT_VOLUME_KEY = "elementSoundVolume"
// Shared by every sound; browsers limit how many can be open
let audioContext = null
// Stopping or starting a waveform part-way through a cycle makes an audible pop, so sounds fade
// instead. Short enough that it still sounds like an instant stop.
const FADE_OUT_SECONDS = 0.04
const FADE_IN_SECONDS = 0.01
// Volume changes while a sound plays are smoothed too, or each slider step would click
const VOLUME_CHANGE_SECONDS = 0.05

export const elementSounds = (visualizer) => {
    const decoratedVisualizer = Object.create(visualizer)

    decoratedVisualizer.onPageLoadAsEditor = function() {
        visualizer.onPageLoadAsEditor()
        isEditor = true
    }

    decoratedVisualizer.onFirstLoadSvg = function() {
        visualizer.onFirstLoadSvg()
        // A TIFF is one picture with no elements to attach sounds to. Switching between TIFF and other
        // images reloads the page (visualizer.js), so checking once here is enough. The debug page gets
        // the tool too, like the other element tools in selectElements.js.
        if ((isEditor || debug) && sourceType() !== "tiff") placeAfterLasso(page.addTool(TOOLTEXT_EDITOR, MODELABEL_EDITOR))
    }

    decoratedVisualizer.onLoadSvg = function() {
        visualizer.onLoadSvg()
        // A new SVG replaces the elements the popup and the playing sound belonged to
        closeCard()
        stopSound()
        dragging = null
        // A save made while the popup was open (such as after dragging an icon) can store the class
        for (const element of visualizationElement?.svg?.querySelectorAll(`.${EDITING_CLASS}`) || []) {
            element.classList.remove(EDITING_CLASS)
        }
        enableListeners()
        updateParticipantVolume()
    }

    decoratedVisualizer.onChangeMode = function() {
        visualizer.onChangeMode()
        closeCard()
        stopSound()
        dragging = null
    }

    return decoratedVisualizer
}

function enableListeners() {
    // visualContainer outlives SVG reloads, so the delegated listeners only need adding once
    if (ui) return
    ui = {
        card: document.getElementById("sound-card"),
        label: document.getElementById("sound-label"),
        fileInput: document.getElementById("sound-file-input"),
        current: document.getElementById("sound-current"),
        error: document.getElementById("sound-error"),
        play: document.getElementById("sound-play"),
        save: document.getElementById("sound-save"),
        remove: document.getElementById("sound-remove"),
        cancel: document.getElementById("sound-cancel"),
        sizeGroup: document.getElementById("sound-size-group"),
        size: document.getElementById("sound-size"),
        volume: document.getElementById("sound-volume"),
        volumeValue: document.getElementById("sound-volume-value"),
        participantControl: document.getElementById("participant-volume-control"),
        participantVolume: document.getElementById("participant-volume")
    }
    ui.fileInput.accept = SOUND_ACCEPT
    // The ranges hold exactly min, max and step, so they set up the sliders directly
    Object.assign(ui.size, SPEAKER_SIZE_RANGE)
    Object.assign(ui.volume, SOUND_VOLUME_RANGE)
    participantVolume = loadParticipantVolume()
    ui.participantVolume.value = String(Math.round(participantVolume * 100))

    // Capture phase, so it records the press before the card or the wrapper's pan handler can stop it.
    document.addEventListener("mousedown", evt => {
        pressedAt = { x: evt.clientX, y: evt.clientY }
    }, true)

    // Pressing a speaker icon in the tool drags it instead of panning. This listener is on
    // visualContainer, inside the wrapper, so stopping the event here keeps the wrapper from panning.
    visualContainer.addEventListener("mousedown", evt => {
        if (page.mode !== MODELABEL_EDITOR || evt.button !== 0) return
        const element = findVisualElement(evt.target, visualizationElement?.svg)
        if (!isSpeakerIcon(element)) return
        evt.preventDefault()
        evt.stopPropagation()
        dragging = {
            icon: element,
            start: { x: parseFloat(element.getAttribute("x")) || 0, y: parseFloat(element.getAttribute("y")) || 0 },
            from: screenToSVG(evt.clientX, evt.clientY),
            moved: false
        }
    })

    document.addEventListener("mousemove", evt => {
        if (!dragging) return
        if (!isDrag(pressedAt, { x: evt.clientX, y: evt.clientY }) && !dragging.moved) return
        dragging.moved = true
        moveSpeakerIcon(dragging.icon, dragPosition(dragging.start, dragging.from, screenToSVG(evt.clientX, evt.clientY)))
    })

    document.addEventListener("mouseup", () => {
        if (!dragging) return
        const { icon, moved } = dragging
        dragging = null
        // An icon still waiting for its first sound is not stored yet; it is saved with its position later
        if (moved && readElementSound(icon)) autosave.save()
    })

    visualContainer.addEventListener("click", evt => {
        // Static visuals are previews on the survey design page, not something to interact with
        if (staticvis) return
        // Releasing the mouse after panning or dragging also fires a click; that should not play or open anything.
        if (isDrag(pressedAt, { x: evt.clientX, y: evt.clientY })) return

        const element = findVisualElement(evt.target, visualizationElement?.svg)

        // Checked by mode rather than role, so the debug page, which is a participant page with the
        // editor tools added, edits sounds in this tool and plays them everywhere else.
        if (page.mode === MODELABEL_EDITOR) {
            // A foreignObject wraps an uploaded picture, which is the background, so clicking it counts
            // as clicking empty space; sounds go on the elements drawn over it.
            if (element && element.tagName !== "foreignObject") {
                openEditor(element)
            } else if (current) {
                // The first click off an open popup only closes it, so a speaker is never placed by accident
                closeCard()
            } else {
                placeSpeaker(evt)
            }
            return
        }
        // Editors click elements to edit them in the other tools, not to hear them
        if (isEditor) return

        const sound = readElementSound(element)
        if (sound) playSound(sound.src, sound.volume)
    })

    // The wrapper pans on mousedown and cancels the default action, which would stop the popup's
    // buttons and file picker from working.
    ui.card.addEventListener("mousedown", evt => evt.stopPropagation())
    ui.card.addEventListener("keydown", evt => {
        if (evt.key === "Escape") closeCard()
    })

    document.addEventListener("click", evt => {
        if (isDrag(pressedAt, { x: evt.clientX, y: evt.clientY })) return
        const path = evt.composedPath()
        if (!path.includes(ui.card) && !path.includes(visualContainer)) closeCard()
    })

    ui.fileInput.addEventListener("change", async () => {
        const file = ui.fileInput.files?.[0]
        pending = null
        updateButtons()
        if (!file) return

        const problem = validateSoundFile(file)
        if (problem) {
            showError(problem)
            ui.fileInput.value = ""
            return
        }

        showError("")
        const token = ++readToken
        try {
            const src = await readSoundFile(file)
            if (token !== readToken) return
            pending = { src, name: file.name }
            ui.current.textContent = `Selected: ${file.name}`
        } catch {
            if (token !== readToken) return
            showError("That file could not be read. Try another one.")
            ui.fileInput.value = ""
        }
        updateButtons()
    })

    ui.play.addEventListener("click", () => {
        const sound = pending || readElementSound(current)
        if (sound) playSound(sound.src, readElementVolume(current) / 100)
    })

    ui.save.addEventListener("click", () => {
        if (!current || !pending) return
        // Checked before writing, so a sound too large to store is never left in the page unsaved
        const svgChars = new XMLSerializer().serializeToString(visualizationElement.svg).length
        if (!soundFitsInVisual(svgChars, current.getAttribute(SOUND_ATTRIBUTE), pending.src)) {
            showError("This visual's sounds are too large to save together. Choose a smaller file or remove another sound.")
            return
        }
        if (!writeElementSound(current, pending.src, pending.name)) {
            showError("That file could not be used. Choose an MP3, WAV or OGG file.")
            return
        }
        closeCard()
        autosave.save()
        updateParticipantVolume()
    })

    // closeCard removes a speaker icon left without a sound, so this also deletes a speaker
    ui.remove.addEventListener("click", () => {
        if (!current) return
        clearElementSound(current)
        closeCard()
        autosave.save()
        updateParticipantVolume()
    })

    ui.cancel.addEventListener("click", closeCard)

    // The icon resizes while the slider moves, like it moves while dragged, and is saved on release.
    ui.size.addEventListener("input", () => {
        if (!isSpeakerIcon(current)) return
        resizing = true
        resizeSpeakerIcon(current, Number(ui.size.value), fullWidth())
    })
    // A speaker still waiting for its first sound is saved, at its new size, with that sound
    ui.size.addEventListener("change", () => {
        resizing = false
        if (isSpeakerIcon(current) && readElementSound(current)) autosave.save()
    })
    // change does not fire when the slider is let go where it started. pointerup also covers touch,
    // which sends no mouseup after a drag.
    document.addEventListener("pointerup", () => { resizing = false })

    // Like size: heard straight away if the sound is playing, and saved on release
    ui.volume.addEventListener("input", () => {
        if (!current) return
        writeElementVolume(current, Number(ui.volume.value))
        showVolume()
        setPlayingVolume(readElementVolume(current) / 100)
    })
    ui.volume.addEventListener("change", () => {
        if (current && readElementSound(current)) autosave.save()
    })

    // The control sits over the visual, so pressing it must not start a pan, which cancels the drag
    ui.participantControl.addEventListener("mousedown", evt => evt.stopPropagation())
    ui.participantVolume.addEventListener("input", () => {
        participantVolume = Number(ui.participantVolume.value) / 100
        saveParticipantVolume(participantVolume)
        setPlayingVolume()
    })
}

// Participants get a volume control when the visual has a sound they can play. Editors and static
// previews never play sounds, so they do not.
function updateParticipantVolume() {
    const svg = visualizationElement?.svg
    const hasSound = Boolean(svg) && Array.from(svg.querySelectorAll(`[${SOUND_ATTRIBUTE}]`)).some(element => readElementSound(element))
    ui.participantControl.hidden = isEditor || staticvis || !hasSound
}

function loadParticipantVolume() {
    try {
        const stored = parseFloat(window.localStorage.getItem(PARTICIPANT_VOLUME_KEY))
        return Number.isFinite(stored) ? Math.min(1, Math.max(0, stored)) : 1
    } catch {
        // Storage can be blocked, such as in some embedded pages; the control still works for this page
        return 1
    }
}

function saveParticipantVolume(volume) {
    try {
        window.localStorage.setItem(PARTICIPANT_VOLUME_KEY, String(volume))
    } catch {
        // See loadParticipantVolume
    }
}

function showVolume() {
    ui.volumeValue.textContent = `${readElementVolume(current)}%`
}

// Full width of the visual, so a size means the same thing at any zoom
function fullWidth() {
    return visualizationElement.defaultWidth || visualizationElement.viewW
}

// addTool appends, and this tool is added after selectElements has added all of its tools, so the button
// is moved to sit right below Create Lasso. If that tool is missing it stays at the end of the menu.
function placeAfterLasso(button) {
    const lasso = Array.from(button?.parentElement?.children || [])
        .find(element => element !== button && element.textContent === TOOLTEXT_LASSO)
    lasso?.after(button)
}

function placeSpeaker(evt) {
    const svg = visualizationElement?.svg
    if (!svg) return
    const icon = createSpeakerIcon(document, screenToSVG(evt.clientX, evt.clientY), visualizationElement.viewW)
    svg.appendChild(icon)
    visualizationElement.addVisualElement(icon)
    // Drawn elements are selectable by default, but a speaker is a control, not an answer to pick
    visualizationElement.setNotSelectable(icon)
    openEditor(icon)
}

function openEditor(element) {
    if (current === element) return
    if (current) closeCard()
    returnFocus = document.activeElement
    readToken++
    stopSound()
    current = element
    current.classList.add(EDITING_CLASS)
    pending = null
    ui.fileInput.value = ""
    showError("")

    const existing = readElementSound(element)
    if (existing) {
        ui.current.textContent = `Current sound: ${existing.name}`
    } else {
        ui.current.textContent = isSpeakerIcon(element) ? "Choose a sound for this speaker." : "No sound yet."
    }
    ui.label.textContent = isSpeakerIcon(element) ? "Sound for this speaker" : "Sound for this element"
    ui.remove.textContent = isSpeakerIcon(element) ? "Remove speaker" : "Remove sound"
    ui.sizeGroup.hidden = !isSpeakerIcon(element)
    if (isSpeakerIcon(element)) ui.size.value = String(speakerSizePercent(element, fullWidth()))
    ui.volume.value = String(readElementVolume(element))
    showVolume()
    updateButtons()

    ui.card.hidden = false
    // Measured after showing, so the card has a size
    const frame = wrapper.getBoundingClientRect()
    const target = elementRect(element)
    const position = placeCard(target, { width: ui.card.offsetWidth, height: ui.card.offsetHeight }, { width: frame.width, height: frame.height })
    anchor = anchorCard(target, position)
    moveCard(position)

    if (!following) {
        following = true
        requestAnimationFrame(followElement)
    }
    ui.fileInput.focus()
}

function updateButtons() {
    const hasSaved = Boolean(readElementSound(current))
    ui.play.disabled = !pending && !hasSaved
    ui.save.disabled = !pending
    ui.remove.hidden = !hasSaved
}

function showError(message) {
    ui.error.textContent = message
    ui.error.hidden = !message
}

// Panning, zooming and dragging give no event to listen for, so the open popup re-measures its element each frame
function followElement() {
    if (!current) {
        following = false
        return
    }
    if (!resizing) moveCard(followCard(elementRect(current), anchor))
    requestAnimationFrame(followElement)
}

// Element rectangle relative to the wrapper the popup is positioned in
function elementRect(element) {
    const frame = wrapper.getBoundingClientRect()
    const target = element.getBoundingClientRect()
    return { left: target.left - frame.left, right: target.right - frame.left, top: target.top - frame.top }
}

function moveCard({ left, top }) {
    ui.card.style.left = `${left}px`
    ui.card.style.top = `${top}px`
}

function closeCard() {
    if (!ui || ui.card.hidden) return
    readToken++
    stopSound()
    ui.card.hidden = true
    current?.classList.remove(EDITING_CLASS)
    resizing = false
    // A volume set on an element that never got a sound would do nothing
    if (current && !readElementSound(current)) current.removeAttribute(SOUND_VOLUME_ATTRIBUTE)
    // A speaker without a sound would be an icon that does nothing, so it goes: one placed and then
    // cancelled, or one whose sound was just removed
    if (isSpeakerIcon(current) && !readElementSound(current)) visualizationElement.removeVisualElement(current)
    current = null
    pending = null
    anchor = null
    returnFocus?.focus?.()
    returnFocus = null
}

function playSound(src, volume = 1) {
    stopSound()
    const audio = new Audio(src)
    const gain = fadeControl(audio)
    player = { audio, gain, volume }
    if (gain) {
        // The fade in starts when sound actually starts, which can be a moment after play() for a large file
        audio.addEventListener("playing", () => rampTo(gain, loudness(), FADE_IN_SECONDS), { once: true })
    } else {
        // Without Web Audio a sound can only be made quieter, not louder than the file
        audio.volume = Math.min(1, loudness())
    }
    // play() rejects when the browser cannot decode the file or blocks playback; a missed sound
    // should not break the click's other effects, so it is only logged.
    audio.play().catch(error => console.warn("Element sound could not play:", error))
}

// The sound's own volume times the participant's
function loudness() {
    return player ? player.volume * participantVolume : 0
}

// Applies a volume change to the sound that is playing; volume is its new own volume, if that changed
function setPlayingVolume(volume) {
    if (!player) return
    if (volume !== undefined) player.volume = volume
    if (player.gain) {
        rampTo(player.gain, loudness(), VOLUME_CHANGE_SECONDS)
    } else {
        player.audio.volume = Math.min(1, loudness())
    }
}

// The old sound fades out while the new one starts, so pressing Play repeatedly does not pop
function stopSound() {
    if (!player) return
    const { audio, gain } = player
    player = null
    if (!gain) {
        audio.pause()
        return
    }
    rampTo(gain, 0, FADE_OUT_SECONDS)
    setTimeout(() => {
        audio.pause()
        gain.disconnect()
    }, FADE_OUT_SECONDS * 1000 + 20)
}

// Routes the audio through a volume control that starts silent. Returns null where the Web Audio API
// is missing or refuses, and the sound then plays and stops without fading.
function fadeControl(audio) {
    const Context = window.AudioContext || window.webkitAudioContext
    if (!Context) return null
    try {
        audioContext ??= new Context()
        // A context made outside a click starts suspended; every sound starts from a click
        if (audioContext.state === "suspended") audioContext.resume().catch(() => {})
        const gain = audioContext.createGain()
        gain.gain.value = 0
        audioContext.createMediaElementSource(audio).connect(gain).connect(audioContext.destination)
        return gain
    } catch (error) {
        console.warn("Element sound will play without fading:", error)
        return null
    }
}

function rampTo(gain, value, seconds) {
    const now = audioContext.currentTime
    gain.gain.cancelScheduledValues(now)
    // Starts from wherever it is now, which may be part-way through the fade in
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(value, now + seconds)
}
