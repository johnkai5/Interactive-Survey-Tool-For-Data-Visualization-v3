/**
 * @jest-environment jsdom
 */
const {
    validateSoundFile,
    isSafeSoundSource,
    readElementSound,
    writeElementSound,
    clearElementSound,
    readSoundFile,
    withSoundType,
    SOUND_ATTRIBUTE,
    SOUND_NAME_ATTRIBUTE,
    SOUND_ACCEPT,
    MAX_SOUND_BYTES
} = require('../../../visualization/ui/public/src/features/elementSoundData.js')

const MP3 = "data:audio/mpeg;base64,SUQzAwAAAAAA"

function element(src, name) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", "rect")
    if (src !== undefined) el.setAttribute(SOUND_ATTRIBUTE, src)
    if (name !== undefined) el.setAttribute(SOUND_NAME_ATTRIBUTE, name)
    return el
}

describe('validateSoundFile', () => {
    test.each([
        ["an mp3", { name: "a.mp3", type: "audio/mpeg", size: 10 }],
        ["a wav reported as audio/x-wav", { name: "a.wav", type: "audio/x-wav", size: 10 }],
        ["an ogg", { name: "a.ogg", type: "audio/ogg", size: 10 }],
        ["an allowed extension with no type", { name: "Clip.MP3", type: "", size: 10 }],
        ["an allowed type with no extension", { name: "clip", type: "audio/wav", size: 10 }],
        ["a file exactly at the limit", { name: "a.mp3", type: "audio/mpeg", size: MAX_SOUND_BYTES }]
    ])('accepts %s', (_, file) => {
        expect(validateSoundFile(file)).toBeNull()
    })

    test('allows 25 MB', () => {
        expect(MAX_SOUND_BYTES).toBe(25 * 1024 * 1024)
    })

    test.each([
        ["no file", null, /Choose a sound file/],
        ["another format", { name: "a.m4a", type: "audio/mp4", size: 10 }, /MP3, WAV or OGG/],
        ["a non-audio file", { name: "a.svg", type: "image/svg+xml", size: 10 }, /MP3, WAV or OGG/],
        ["an empty file", { name: "a.mp3", type: "audio/mpeg", size: 0 }, /empty/],
        ["a file over the limit", { name: "a.mp3", type: "audio/mpeg", size: MAX_SOUND_BYTES + 1 }, /25 MB or less/]
    ])('refuses %s', (_, file, message) => {
        expect(validateSoundFile(file)).toMatch(message)
    })
})

describe('soundFitsInVisual', () => {
    const { soundFitsInVisual, MAX_VISUAL_CHARS } = require('../../../visualization/ui/public/src/features/elementSoundData.js')

    test('keeps a whole visual under what one copy or save can carry', () => {
        expect(MAX_VISUAL_CHARS).toBeLessThan(50 * 1024 * 1024)
    })

    test('allows a sound that keeps the visual within the limit', () => {
        expect(soundFitsInVisual(1000, null, "x".repeat(MAX_VISUAL_CHARS - 1000))).toBe(true)
    })

    test('refuses a sound that would take the visual over the limit', () => {
        expect(soundFitsInVisual(1000, undefined, "x".repeat(MAX_VISUAL_CHARS - 999))).toBe(false)
    })

    test('counts a replaced sound as freed', () => {
        const old = "x".repeat(MAX_VISUAL_CHARS)
        expect(soundFitsInVisual(MAX_VISUAL_CHARS + 500, old, "x".repeat(MAX_VISUAL_CHARS - 500))).toBe(true)
    })
})

describe('isSafeSoundSource', () => {
    test.each([
        MP3,
        "data:audio/wav;base64,UklGRg==",
        "data:audio/ogg;base64,T2dnUw=="
    ])('accepts base64 audio %s', (src) => {
        expect(isSafeSoundSource(src)).toBe(true)
    })

    test.each([
        ["a remote URL", "https://example.com/a.mp3"],
        ["a relative URL", "a.mp3"],
        ["script", "javascript:alert(1)"],
        ["another data type", "data:text/html;base64,PGI+"],
        ["audio that is not base64", "data:audio/mpeg,hello"],
        ["trailing markup", `${MP3}"><script>`],
        ["an unlisted audio type", "data:audio/mp4;base64,AAAA"],
        ["an empty payload", "data:audio/mpeg;base64,"],
        ["a non-string", 42],
        ["null", null]
    ])('refuses %s', (_, src) => {
        expect(isSafeSoundSource(src)).toBe(false)
    })
})

describe('readElementSound', () => {
    test('reads the sound and its name', () => {
        expect(readElementSound(element(MP3, "bell.mp3"))).toEqual({ src: MP3, name: "bell.mp3", volume: 1 })
    })

    test('names a sound with no stored name', () => {
        expect(readElementSound(element(MP3))).toEqual({ src: MP3, name: "Sound", volume: 1 })
    })

    test.each([
        ["no sound", element()],
        ["an unsafe sound from an imported SVG", element("https://example.com/a.mp3", "a.mp3")],
        ["a missing element", null]
    ])('returns null for %s', (_, el) => {
        expect(readElementSound(el)).toBeNull()
    })
})

describe('writeElementSound', () => {
    test('stores the sound and trimmed name', () => {
        const el = element()

        expect(writeElementSound(el, MP3, "  bell.mp3 ")).toBe(true)
        expect(el.getAttribute(SOUND_ATTRIBUTE)).toBe(MP3)
        expect(el.getAttribute(SOUND_NAME_ATTRIBUTE)).toBe("bell.mp3")
    })

    test('replaces an earlier sound and drops a stale name', () => {
        const el = element("data:audio/wav;base64,UklGRg==", "old.wav")

        writeElementSound(el, MP3, "")

        expect(readElementSound(el)).toEqual({ src: MP3, name: "Sound", volume: 1 })
    })

    test('leaves the element unchanged when the source is unsafe', () => {
        const el = element(MP3, "bell.mp3")

        expect(writeElementSound(el, "https://example.com/a.mp3", "a.mp3")).toBe(false)
        expect(readElementSound(el)).toEqual({ src: MP3, name: "bell.mp3", volume: 1 })
    })

    test('returns false without an element', () => {
        expect(writeElementSound(null, MP3, "a.mp3")).toBe(false)
    })

    test('survives being saved and loaded with the SVG', () => {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
        const el = element()
        svg.appendChild(el)
        writeElementSound(el, MP3, 'say "hi".mp3')

        const saved = new XMLSerializer().serializeToString(svg)
        const loaded = new DOMParser().parseFromString(saved, "image/svg+xml").documentElement.firstElementChild

        expect(readElementSound(loaded)).toEqual({ src: MP3, name: 'say "hi".mp3', volume: 1 })
    })
})

describe('element volume', () => {
    const { readElementVolume, writeElementVolume, SOUND_VOLUME_ATTRIBUTE } =
        require('../../../visualization/ui/public/src/features/elementSoundData.js')

    test('is 100% when none is stored', () => {
        expect(readElementVolume(element(MP3))).toBe(100)
        expect(readElementSound(element(MP3)).volume).toBe(1)
    })

    test('is read as a fraction with the sound', () => {
        const el = element(MP3)
        writeElementVolume(el, 150)
        expect(el.getAttribute(SOUND_VOLUME_ATTRIBUTE)).toBe("150")
        expect(readElementSound(el).volume).toBe(1.5)
    })

    test('stores nothing at 100%, so the SVG stays short', () => {
        const el = element(MP3)
        writeElementVolume(el, 40)
        writeElementVolume(el, 100)
        expect(el.hasAttribute(SOUND_VOLUME_ATTRIBUTE)).toBe(false)
    })

    test.each([
        ["above the range", "900", 200],
        ["below the range", "-5", 5],
        ["of 0, which a participant could never turn up", "0", 5],
        ["off the steps", "52", 50],
        ["not a number", "loud", 100]
    ])('keeps an imported value %s inside the range', (_, stored, expected) => {
        const el = element(MP3)
        el.setAttribute(SOUND_VOLUME_ATTRIBUTE, stored)
        expect(readElementVolume(el)).toBe(expected)
    })

    test('is removed with the sound', () => {
        const el = element(MP3, "bell.mp3")
        writeElementVolume(el, 50)
        clearElementSound(el)
        expect(el.hasAttribute(SOUND_VOLUME_ATTRIBUTE)).toBe(false)
    })
})

describe('clearElementSound', () => {
    test('removes the sound and its name', () => {
        const el = element(MP3, "bell.mp3")

        clearElementSound(el)

        expect(el.hasAttribute(SOUND_ATTRIBUTE)).toBe(false)
        expect(el.hasAttribute(SOUND_NAME_ATTRIBUTE)).toBe(false)
    })

    test('ignores a missing element', () => {
        expect(() => clearElementSound(null)).not.toThrow()
    })
})

describe('withSoundType', () => {
    test.each([
        ["a generic type, from the extension", { name: "a.mp3", type: "" }, "data:application/octet-stream;base64,AAAA", "data:audio/mpeg;base64,AAAA"],
        ["an alias, to the standard type", { name: "a", type: "audio/x-wav" }, "data:audio/x-wav;base64,AAAA", "data:audio/wav;base64,AAAA"],
        ["an unusual type, from the extension", { name: "a.ogg", type: "video/ogg" }, "data:video/ogg;base64,AAAA", "data:audio/ogg;base64,AAAA"]
    ])('fixes %s', (_, file, input, expected) => {
        expect(withSoundType(input, file)).toBe(expected)
    })

    test('leaves a URL it cannot type unchanged', () => {
        expect(withSoundType("data:x/y;base64,AAAA", { name: "a.txt", type: "text/plain" })).toBe("data:x/y;base64,AAAA")
    })

    test('leaves something that is not a data URL unchanged', () => {
        expect(withSoundType("nope", { name: "a.mp3" })).toBe("nope")
    })
})

describe('readSoundFile', () => {
    test('reads a file to a safe, typed data URL', async () => {
        const file = new File([new Uint8Array([1, 2, 3])], "bell.mp3", { type: "" })

        const src = await readSoundFile(file)

        expect(src).toBe("data:audio/mpeg;base64,AQID")
        expect(isSafeSoundSource(src)).toBe(true)
    })

    test('rejects when the file cannot be read', async () => {
        class FailingReader {
            readAsDataURL() {
                this.error = new Error("boom")
                this.onerror()
            }
        }

        await expect(readSoundFile({ name: "a.mp3" }, FailingReader)).rejects.toThrow("boom")
    })
})

test('the file picker accepts the allowed extensions and types', () => {
    for (const part of [".mp3", ".wav", ".ogg", "audio/mpeg", "audio/wav", "audio/ogg"]) {
        expect(SOUND_ACCEPT.split(",")).toContain(part)
    }
})

describe('speaker icons', () => {
    const { createSpeakerIcon, isSpeakerIcon, moveSpeakerIcon, dragPosition, SPEAKER_TEXT } =
        require('../../../visualization/ui/public/src/features/elementSoundData.js')

    test('makes a centred speaker sized to the visible width', () => {
        const icon = createSpeakerIcon(document, { x: 10.123, y: 20.987 }, 300)

        expect(icon.namespaceURI).toBe("http://www.w3.org/2000/svg")
        expect(icon.tagName).toBe("text")
        expect(icon.textContent).toBe(SPEAKER_TEXT)
        expect(icon.getAttribute("x")).toBe("10.12")
        expect(icon.getAttribute("y")).toBe("20.99")
        expect(icon.getAttribute("font-size")).toBe("15")
        expect(icon.getAttribute("text-anchor")).toBe("middle")
        expect(icon.getAttribute("dominant-baseline")).toBe("central")
        expect(isSpeakerIcon(icon)).toBe(true)
    })

    test('never makes a zero-size speaker', () => {
        expect(Number(createSpeakerIcon(document, { x: 0, y: 0 }, 0).getAttribute("font-size"))).toBeGreaterThan(0)
    })

    test('tells speakers from other elements', () => {
        expect(isSpeakerIcon(element())).toBe(false)
        expect(isSpeakerIcon(null)).toBe(false)
    })

    test('moves a speaker', () => {
        const icon = createSpeakerIcon(document, { x: 0, y: 0 }, 100)
        moveSpeakerIcon(icon, { x: 5, y: -7 })
        expect([icon.getAttribute("x"), icon.getAttribute("y")]).toEqual(["5", "-7"])
    })

    describe('size', () => {
        const { speakerSizePercent, resizeSpeakerIcon, SPEAKER_SIZE_RANGE } =
            require('../../../visualization/ui/public/src/features/elementSoundData.js')

        test('reads the size as a percentage of the full width, on the slider steps', () => {
            const icon = createSpeakerIcon(document, { x: 0, y: 0 }, 1000)
            icon.setAttribute("font-size", "52")
            expect(speakerSizePercent(icon, 1000)).toBe(5)
        })

        test('keeps a size read outside the slider range inside it', () => {
            const icon = createSpeakerIcon(document, { x: 0, y: 0 }, 1000)
            icon.setAttribute("font-size", "1")
            expect(speakerSizePercent(icon, 1000)).toBe(SPEAKER_SIZE_RANGE.min)
            icon.setAttribute("font-size", "900")
            expect(speakerSizePercent(icon, 1000)).toBe(SPEAKER_SIZE_RANGE.max)
            icon.removeAttribute("font-size")
            expect(speakerSizePercent(icon, 1000)).toBe(SPEAKER_SIZE_RANGE.min)
        })

        test('resizes in place', () => {
            const icon = createSpeakerIcon(document, { x: 40, y: 60 }, 1000)
            resizeSpeakerIcon(icon, 12.5, 1000)
            expect(icon.getAttribute("font-size")).toBe("125")
            expect([icon.getAttribute("x"), icon.getAttribute("y")]).toEqual(["40", "60"])
        })

        test('keeps a new size inside the slider range', () => {
            const icon = createSpeakerIcon(document, { x: 0, y: 0 }, 1000)
            resizeSpeakerIcon(icon, 500, 1000)
            expect(icon.getAttribute("font-size")).toBe(String(SPEAKER_SIZE_RANGE.max * 10))
            resizeSpeakerIcon(icon, NaN, 1000)
            expect(icon.getAttribute("font-size")).toBe(String(SPEAKER_SIZE_RANGE.min * 10))
        })
    })

    test('drags by the pointer movement, not to the pointer', () => {
        expect(dragPosition({ x: 100, y: 50 }, { x: 105, y: 55 }, { x: 145, y: 105 })).toEqual({ x: 140, y: 100 })
    })

    test('a speaker with a sound survives being saved and loaded', () => {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
        const icon = createSpeakerIcon(document, { x: 1, y: 2 }, 100)
        writeElementSound(icon, MP3, "chime.mp3")
        svg.appendChild(icon)

        const loaded = new DOMParser().parseFromString(new XMLSerializer().serializeToString(svg), "image/svg+xml").documentElement.firstElementChild

        expect(isSpeakerIcon(loaded)).toBe(true)
        expect(loaded.textContent).toBe(SPEAKER_TEXT)
        expect(readElementSound(loaded)).toEqual({ src: MP3, name: "chime.mp3", volume: 1 })
    })
})
