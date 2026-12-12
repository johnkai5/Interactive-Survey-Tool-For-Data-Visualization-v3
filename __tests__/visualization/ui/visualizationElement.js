/**
 * @jest-environment jsdom
 */

// Loading a saved visual re-marks its visual elements by tag. These tests use the real class on an SVG
// parsed the way visualizer.js parses a stored one.
const { VisualizationElement } = require('../../../visualization/ui/public/src/visualizationElement.js')
const { findVisualElement } = require('../../../visualization/ui/public/src/features/elementEvents.js')
const { readElementSound, isSpeakerIcon } = require('../../../visualization/ui/public/src/features/elementSoundData.js')

const MP3 = "data:audio/mpeg;base64,SUQzAwAAAAAA"

// As stored after a survey maker drew a box and placed a speaker
const STORED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500" class="marked-selectables">
    <rect id="bar" width="10" height="10"/>
    <text id="label">Robin</text>
    <rect id="box" class="visual-element custom selectable" visualId="1"/>
    <text id="speaker" class="speaker-icon visual-element custom" visualId="2" font-size="50" x="10" y="10"
        element-sound="${MP3}" element-sound-name="chime.mp3">\u{1F50A}</text>
</svg>`

function load(markup = STORED) {
    document.body.innerHTML = ""
    const svg = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement
    document.body.appendChild(svg)
    return { svg, visual: new VisualizationElement(svg) }
}

describe('loading a saved visual', () => {
    test('a speaker icon stays a visual element, so it can still be clicked and heard', () => {
        const { svg } = load()
        const speaker = document.getElementById("speaker")

        expect(speaker.classList.contains("visual-element")).toBe(true)
        expect(findVisualElement(speaker, svg)).toBe(speaker)
        expect(isSpeakerIcon(speaker)).toBe(true)
        expect(readElementSound(speaker)).toEqual({ src: MP3, name: "chime.mp3", volume: 1 })
    })

    test('a speaker saved without the visual element mark gets it back', () => {
        const { svg } = load(STORED.replace("speaker-icon visual-element custom", "speaker-icon custom"))
        const speaker = document.getElementById("speaker")

        expect(findVisualElement(speaker, svg)).toBe(speaker)
    })

    test('other text, such as chart labels, is still not a visual element', () => {
        const { svg } = load()
        const label = document.getElementById("label")

        expect(label.classList.contains("visual-element")).toBe(false)
        expect(findVisualElement(label, svg)).toBeNull()
    })

    test('drawn elements are counted once, so a new element never reuses their visualId', () => {
        const { visual } = load()

        expect(visual.visualElements).toHaveLength(3)
        expect(visual.nextId).toBe(3)
        expect(document.getElementById("speaker").getAttribute("visualId")).toBe("2")
    })
})
