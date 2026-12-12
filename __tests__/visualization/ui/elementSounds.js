/**
 * @jest-environment jsdom
 */

// visualizer.js reads page elements as soon as it is imported, so it is replaced with the pieces
// elementSounds uses. The page markup is built first so the mock can point at it.
const fs = require('fs')
const path = require('path')

const MP3 = "data:audio/mpeg;base64,SUQzAwAAAAAA"

// The sound card is copied from the real template so the test fails if its ids change
const template = fs.readFileSync(path.join(__dirname, '../../../visualization/ui/views/visualizer.handlebars'), 'utf8')
const cardMarkup = template.match(/<div id="sound-card"[\s\S]*?\r?\n {4}<\/div>\r?\n/)[0]
const volumeMarkup = template.match(/<div id="participant-volume-control"[\s\S]*?\r?\n {4}<\/div>\r?\n/)[0]

// The tools selectElements.js adds before this feature loads, in the order the Tools menu shows them
const EARLIER_TOOLS = ["Highlight Elements", "Set Selectable", "Create Box", "Create Lasso", "Delete Added Elements", "Edit Details"]

function buildPage(tools = EARLIER_TOOLS) {
    document.body.innerHTML = `
        <div id="wrapper">
            <div class="tool-buttons">${tools.map(tool => `<button>${tool}</button>`).join("")}</div>
            <div id="visual-container">
                <svg xmlns="http://www.w3.org/2000/svg">
                    <rect id="el-1" class="visual-element"></rect>
                    <rect id="el-2" class="visual-element"></rect>
                    <foreignObject id="el-3" class="visual-element"></foreignObject>
                </svg>
            </div>
            ${cardMarkup}
            ${volumeMarkup}
        </div>`
}

let visualizer, elementSounds, decorated, players

function load({ editor = false, tiff = false, staticvis = false, debug = false, tools } = {}) {
    jest.resetModules()
    buildPage(tools)
    const svg = document.querySelector("svg")
    jest.doMock('../../../visualization/ui/public/src/visualizer.js', () => ({
        wrapper: document.getElementById("wrapper"),
        visualContainer: document.getElementById("visual-container"),
        visualizationElement: {
            svg,
            viewW: 400,
            defaultWidth: 1000,
            addVisualElement: jest.fn(el => el.classList.add("visual-element", "custom", "selectable")),
            setNotSelectable: jest.fn(el => el.classList.remove("selectable")),
            removeVisualElement: jest.fn(el => el.remove())
        },
        // Appends a button like the real addTool, so the menu order can be checked
        page: {
            mode: "",
            addTool: jest.fn(name => {
                const button = document.createElement("button")
                button.textContent = name
                document.querySelector(".tool-buttons").appendChild(button)
                return button
            })
        },
        autosave: { save: jest.fn() },
        sourceType: () => (tiff ? "tiff" : null),
        // Screen and SVG coordinates are the same in these tests
        screenToSVG: (x, y) => ({ x, y }),
        staticvis,
        debug
    }))
    visualizer = require('../../../visualization/ui/public/src/visualizer.js')
    elementSounds = require('../../../visualization/ui/public/src/features/elementSounds.js').elementSounds

    const base = {
        onPageLoadAsEditor: jest.fn(),
        onFirstLoadSvg: jest.fn(),
        onLoadSvg: jest.fn(),
        onChangeMode: jest.fn()
    }
    decorated = elementSounds(base)
    if (editor) decorated.onPageLoadAsEditor()
    decorated.onLoadSvg()
    decorated.onFirstLoadSvg()
}

function rect(id) {
    return document.getElementById(`el-${id}`)
}

function click(target) {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 10, clientY: 10 }))
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }))
}

function setMode(mode) {
    visualizer.page.mode = mode
    decorated.onChangeMode()
}

function card() {
    return document.getElementById("sound-card")
}

async function pickFile(file) {
    const input = document.getElementById("sound-file-input")
    Object.defineProperty(input, "files", { value: [file], configurable: true })
    input.dispatchEvent(new Event("change"))
    // FileReader finishes on a later task
    for (let i = 0; i < 20 && document.getElementById("sound-save").disabled; i++) {
        await new Promise(resolve => setTimeout(resolve, 0))
    }
}

beforeEach(() => {
    window.localStorage.clear()
    players = []
    global.Audio = jest.fn(function(src) {
        this.src = src
        this.play = jest.fn(() => Promise.resolve())
        this.pause = jest.fn()
        this.addEventListener = jest.fn()
        players.push(this)
    })
})

describe('participants', () => {
    test('clicking an element with a sound plays it, in any question type', () => {
        load()
        rect("1").setAttribute("element-sound", MP3)

        for (const mode of ["selectElements", "selectDropdown", "markPoints", "highlight"]) {
            visualizer.page.mode = mode
            click(rect("1"))
        }

        expect(players.map(player => player.src)).toEqual([MP3, MP3, MP3, MP3])
        expect(players.every(player => player.play.mock.calls.length === 1)).toBe(true)
    })

    test('clicking an element without a sound plays nothing', () => {
        load()

        click(rect("2"))

        expect(global.Audio).not.toHaveBeenCalled()
    })

    test('an unsafe sound in an imported SVG is not played', () => {
        load()
        rect("1").setAttribute("element-sound", "https://example.com/track.mp3")

        click(rect("1"))

        expect(global.Audio).not.toHaveBeenCalled()
    })

    test('a new sound stops the one already playing', () => {
        load()
        rect("1").setAttribute("element-sound", MP3)
        rect("2").setAttribute("element-sound", "data:audio/wav;base64,UklGRg==")

        click(rect("1"))
        click(rect("2"))

        expect(players[0].pause).toHaveBeenCalled()
        expect(players[1].pause).not.toHaveBeenCalled()
    })

    describe('fading', () => {
        let gains

        beforeEach(() => {
            gains = []
            const param = () => ({ value: 0, cancelScheduledValues: jest.fn(), setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() })
            window.AudioContext = jest.fn(function() {
                this.state = "running"
                this.currentTime = 2
                this.destination = {}
                this.createGain = jest.fn(() => {
                    const gain = { gain: param(), connect: jest.fn(node => node), disconnect: jest.fn() }
                    gains.push(gain)
                    return gain
                })
                this.createMediaElementSource = jest.fn(() => ({ connect: jest.fn(node => node) }))
            })
        })

        afterEach(() => {
            delete window.AudioContext
            jest.useRealTimers()
        })

        test('a new sound fades the old one out instead of cutting it off, so it does not pop', () => {
            jest.useFakeTimers()
            load()
            rect("1").setAttribute("element-sound", MP3)

            click(rect("1"))
            click(rect("1"))

            expect(gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 2.04)
            expect(players[0].pause).not.toHaveBeenCalled()
            jest.advanceTimersByTime(100)
            expect(players[0].pause).toHaveBeenCalled()
            expect(gains[0].disconnect).toHaveBeenCalled()
            expect(players[1].pause).not.toHaveBeenCalled()
        })

        test('a sound starts silent and fades in once it is playing', () => {
            load()
            rect("1").setAttribute("element-sound", MP3)
            const listeners = {}
            global.Audio = jest.fn(function(src) {
                this.src = src
                this.play = jest.fn(() => Promise.resolve())
                this.pause = jest.fn()
                this.addEventListener = jest.fn((type, listener) => { listeners[type] = listener })
                players.push(this)
            })

            click(rect("1"))

            expect(gains[0].gain.value).toBe(0)
            expect(gains[0].gain.linearRampToValueAtTime).not.toHaveBeenCalled()
            listeners.playing()
            expect(gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 2.01)
        })

        test('one audio context is shared by every sound', () => {
            load()
            rect("1").setAttribute("element-sound", MP3)

            click(rect("1"))
            click(rect("1"))

            expect(window.AudioContext).toHaveBeenCalledTimes(1)
        })

        test('a sound still plays, without fading, if the audio context refuses', () => {
            const warn = jest.spyOn(console, "warn").mockImplementation(() => {})
            window.AudioContext = jest.fn(() => { throw new Error("no audio") })
            load()
            rect("1").setAttribute("element-sound", MP3)

            click(rect("1"))
            click(rect("1"))

            expect(players[1].play).toHaveBeenCalled()
            expect(players[0].pause).toHaveBeenCalled()
            warn.mockRestore()
        })
    })

    test('dragging to pan does not play the sound', () => {
        load()
        rect("1").setAttribute("element-sound", MP3)

        rect("1").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 0, clientY: 0 }))
        rect("1").dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 50 }))

        expect(global.Audio).not.toHaveBeenCalled()
    })

    test('static previews do not play sounds', () => {
        load({ staticvis: true })
        rect("1").setAttribute("element-sound", MP3)

        click(rect("1"))

        expect(global.Audio).not.toHaveBeenCalled()
    })

    test('changing mode stops the sound', () => {
        load()
        rect("1").setAttribute("element-sound", MP3)
        click(rect("1"))

        setMode("selectElements")

        expect(players[0].pause).toHaveBeenCalled()
    })

    test('a sound that cannot play does not throw', async () => {
        load()
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {})
        global.Audio = jest.fn(function() {
            this.play = () => Promise.reject(new Error("NotAllowedError"))
            this.pause = jest.fn()
        })
        rect("1").setAttribute("element-sound", MP3)

        expect(() => click(rect("1"))).not.toThrow()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(warn).toHaveBeenCalled()
        warn.mockRestore()
    })
})

describe('editor', () => {
    test('adds the Add Sound tool for SVG and image visuals', () => {
        load({ editor: true })

        expect(visualizer.page.addTool).toHaveBeenCalledWith("Add Sound", "soundEditor")
    })

    test('puts the tool right below Create Lasso in the Tools menu', () => {
        load({ editor: true })

        const names = Array.from(document.querySelectorAll(".tool-buttons button"), button => button.textContent)
        expect(names).toEqual(["Highlight Elements", "Set Selectable", "Create Box", "Create Lasso", "Add Sound", "Delete Added Elements", "Edit Details"])
    })

    test('leaves the tool at the end of the menu when there is no Create Lasso tool', () => {
        load({ editor: true, tools: ["Highlight Elements", "Edit Details"] })

        const names = Array.from(document.querySelectorAll(".tool-buttons button"), button => button.textContent)
        expect(names).toEqual(["Highlight Elements", "Edit Details", "Add Sound"])
    })

    test('does not add the tool for a TIFF', () => {
        load({ editor: true, tiff: true })

        expect(visualizer.page.addTool).not.toHaveBeenCalled()
    })

    test('does not add the tool for participants', () => {
        load()

        expect(visualizer.page.addTool).not.toHaveBeenCalled()
    })

    test('clicking in other tools neither opens the card nor plays', () => {
        load({ editor: true })
        rect("1").setAttribute("element-sound", MP3)
        setMode("highlightTool")

        click(rect("1"))

        expect(card().hidden).toBe(true)
        expect(global.Audio).not.toHaveBeenCalled()
    })

    test('clicking an element opens the card with Save disabled until a file is picked', () => {
        load({ editor: true })
        setMode("soundEditor")

        click(rect("2"))

        expect(card().hidden).toBe(false)
        expect(document.getElementById("sound-current").textContent).toBe("No sound yet.")
        expect(document.getElementById("sound-label").textContent).toBe("Sound for this element")
        expect(document.getElementById("sound-save").disabled).toBe(true)
        expect(document.getElementById("sound-play").disabled).toBe(true)
        expect(document.getElementById("sound-remove").hidden).toBe(true)
    })

    test('picking a file and saving stores the sound and autosaves', async () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))

        await pickFile(new File([new Uint8Array([1, 2, 3])], "bell.mp3", { type: "audio/mpeg" }))
        document.getElementById("sound-save").click()

        expect(rect("2").getAttribute("element-sound")).toBe("data:audio/mpeg;base64,AQID")
        expect(rect("2").getAttribute("element-sound-name")).toBe("bell.mp3")
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
        expect(card().hidden).toBe(true)
    })

    test('a sound that would make the visual too large to save is refused', async () => {
        const { MAX_VISUAL_CHARS } = require('../../../visualization/ui/public/src/features/elementSoundData.js')
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))
        await pickFile(new File([new Uint8Array([1, 2, 3])], "bell.mp3", { type: "audio/mpeg" }))
        // Standing in for a visual that already holds large sounds
        const serialize = jest.spyOn(XMLSerializer.prototype, "serializeToString").mockReturnValue({ length: MAX_VISUAL_CHARS })

        document.getElementById("sound-save").click()
        serialize.mockRestore()

        expect(rect("2").hasAttribute("element-sound")).toBe(false)
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
        expect(card().hidden).toBe(false)
        expect(document.getElementById("sound-error").textContent).toMatch(/too large to save/)
    })

    test('the size slider is only for speakers', () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))

        expect(document.getElementById("sound-size-group").hidden).toBe(true)
    })

    test('Play previews the picked file before it is saved', async () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))

        await pickFile(new File([new Uint8Array([1, 2, 3])], "bell.mp3", { type: "audio/mpeg" }))
        document.getElementById("sound-play").click()

        expect(players[0].src).toBe("data:audio/mpeg;base64,AQID")
        expect(rect("2").hasAttribute("element-sound")).toBe(false)
    })

    test('a file in the wrong format shows an error and saves nothing', async () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))

        await pickFile(new File(["x"], "notes.txt", { type: "text/plain" }))

        expect(document.getElementById("sound-error").hidden).toBe(false)
        expect(document.getElementById("sound-error").textContent).toMatch(/MP3, WAV or OGG/)
        expect(document.getElementById("sound-save").disabled).toBe(true)
    })

    test('an element with a sound shows it and can play or remove it', () => {
        load({ editor: true })
        rect("1").setAttribute("element-sound", MP3)
        rect("1").setAttribute("element-sound-name", "bell.mp3")
        setMode("soundEditor")
        click(rect("1"))

        expect(document.getElementById("sound-current").textContent).toBe("Current sound: bell.mp3")
        document.getElementById("sound-play").click()
        expect(players[0].src).toBe(MP3)

        document.getElementById("sound-remove").click()
        expect(rect("1").hasAttribute("element-sound")).toBe(false)
        expect(rect("1").hasAttribute("element-sound-name")).toBe(false)
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
    })

    test('Cancel and Escape close the card without saving', async () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))
        await pickFile(new File([new Uint8Array([1])], "bell.mp3", { type: "audio/mpeg" }))

        document.getElementById("sound-cancel").click()
        expect(card().hidden).toBe(true)

        click(rect("2"))
        card().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
        expect(card().hidden).toBe(true)

        expect(rect("2").hasAttribute("element-sound")).toBe(false)
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
    })

    test('the debug page gets the tool, edits in it and plays sounds elsewhere', async () => {
        load({ debug: true })
        expect(visualizer.page.addTool).toHaveBeenCalledWith("Add Sound", "soundEditor")

        setMode("soundEditor")
        click(rect("2"))
        await pickFile(new File([new Uint8Array([1, 2, 3])], "bell.mp3", { type: "audio/mpeg" }))
        document.getElementById("sound-save").click()
        expect(global.Audio).not.toHaveBeenCalled()

        setMode("debug")
        click(rect("2"))
        expect(players[0].src).toBe("data:audio/mpeg;base64,AQID")
        expect(card().hidden).toBe(true)
    })

    test('switching tools closes the card', () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))

        setMode("highlightTool")

        expect(card().hidden).toBe(true)
    })

    test('the element being edited is marked, and the mark is gone once the card closes', () => {
        load({ editor: true })
        setMode("soundEditor")

        click(rect("2"))
        expect(rect("2").classList.contains("sound-editing")).toBe(true)

        document.getElementById("sound-cancel").click()
        expect(rect("2").classList.contains("sound-editing")).toBe(false)
    })
})

describe('speaker icons', () => {
    const svg = () => document.querySelector("svg")
    const speakers = () => document.querySelectorAll(".speaker-icon")

    function clickAt(target, x, y) {
        target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: x, clientY: y }))
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }))
    }

    async function placeWithSound(x = 120, y = 80) {
        clickAt(svg(), x, y)
        await pickFile(new File([new Uint8Array([1, 2, 3])], "chime.mp3", { type: "audio/mpeg" }))
        document.getElementById("sound-save").click()
        return speakers()[0]
    }

    test('clicking empty space places a speaker there and opens its card', () => {
        load({ editor: true })
        setMode("soundEditor")

        clickAt(svg(), 120, 80)

        const [icon] = speakers()
        expect(speakers()).toHaveLength(1)
        expect(icon.textContent).toBe("\u{1F50A}")
        expect(icon.getAttribute("x")).toBe("120")
        expect(icon.getAttribute("y")).toBe("80")
        expect(icon.getAttribute("font-size")).toBe("20")
        expect(icon.classList.contains("selectable")).toBe(false)
        expect(card().hidden).toBe(false)
        expect(document.getElementById("sound-current").textContent).toBe("Choose a sound for this speaker.")
        expect(document.getElementById("sound-label").textContent).toBe("Sound for this speaker")
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
    })

    test('clicking an uploaded picture background also places a speaker', () => {
        load({ editor: true })
        setMode("soundEditor")

        clickAt(rect("3"), 50, 50)

        expect(speakers()).toHaveLength(1)
    })

    test('cancelling a new speaker removes it', () => {
        load({ editor: true })
        setMode("soundEditor")
        clickAt(svg(), 120, 80)

        document.getElementById("sound-cancel").click()

        expect(speakers()).toHaveLength(0)
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
    })

    test('switching tools before choosing a sound removes the new speaker', () => {
        load({ editor: true })
        setMode("soundEditor")
        clickAt(svg(), 120, 80)

        setMode("highlightTool")

        expect(speakers()).toHaveLength(0)
    })

    test('saving a sound keeps the speaker and autosaves', async () => {
        load({ editor: true })
        setMode("soundEditor")

        const icon = await placeWithSound()

        expect(icon.isConnected).toBe(true)
        expect(icon.getAttribute("element-sound")).toBe("data:audio/mpeg;base64,AQID")
        expect(icon.classList.contains("sound-editing")).toBe(false)
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
    })

    test('with a card open, clicking empty space only closes it', () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("2"))

        clickAt(svg(), 120, 80)

        expect(card().hidden).toBe(true)
        expect(speakers()).toHaveLength(0)
    })

    test('Remove speaker deletes the icon', async () => {
        load({ editor: true })
        setMode("soundEditor")
        const icon = await placeWithSound()

        click(icon)
        expect(document.getElementById("sound-remove").textContent).toBe("Remove speaker")
        document.getElementById("sound-remove").click()

        expect(speakers()).toHaveLength(0)
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(2)
    })

    test('dragging a speaker moves it, autosaves, and does not pan or open the card', async () => {
        load({ editor: true })
        setMode("soundEditor")
        const icon = await placeWithSound(120, 80)
        const panned = jest.fn()
        visualizer.wrapper.addEventListener("mousedown", panned)

        icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 125, clientY: 85 }))
        document.dispatchEvent(new MouseEvent("mousemove", { clientX: 165, clientY: 135 }))
        document.dispatchEvent(new MouseEvent("mouseup", { clientX: 165, clientY: 135 }))
        icon.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 165, clientY: 135 }))

        expect(panned).not.toHaveBeenCalled()
        expect(icon.getAttribute("x")).toBe("160")
        expect(icon.getAttribute("y")).toBe("130")
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(2)
        expect(card().hidden).toBe(true)
    })

    test('a press on a speaker without moving opens its card instead of dragging', async () => {
        load({ editor: true })
        setMode("soundEditor")
        const icon = await placeWithSound(120, 80)

        icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 120, clientY: 80 }))
        document.dispatchEvent(new MouseEvent("mouseup", { clientX: 120, clientY: 80 }))
        icon.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 120, clientY: 80 }))

        expect(icon.getAttribute("x")).toBe("120")
        expect(card().hidden).toBe(false)
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
    })

    test('speakers cannot be dragged outside the Add Sound tool', async () => {
        load({ editor: true })
        setMode("soundEditor")
        const icon = await placeWithSound(120, 80)
        setMode("highlightTool")

        icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 120, clientY: 80 }))
        document.dispatchEvent(new MouseEvent("mousemove", { clientX: 200, clientY: 200 }))

        expect(icon.getAttribute("x")).toBe("120")
    })

    test('participants hear a speaker when they click it', () => {
        load()
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "text")
        icon.classList.add("visual-element", "custom", "speaker-icon")
        icon.setAttribute("element-sound", MP3)
        svg().appendChild(icon)

        click(icon)

        expect(players[0].src).toBe(MP3)
    })

    test('the size slider shows the speaker size and resizes it in place', () => {
        load({ editor: true })
        setMode("soundEditor")
        clickAt(svg(), 120, 80)
        const [icon] = speakers()
        const slider = document.getElementById("sound-size")

        expect(document.getElementById("sound-size-group").hidden).toBe(false)
        // Placed at 20 units in a visual 1000 units wide
        expect(slider.value).toBe("2")

        slider.value = "8"
        slider.dispatchEvent(new Event("input"))

        expect(icon.getAttribute("font-size")).toBe("80")
        expect([icon.getAttribute("x"), icon.getAttribute("y")]).toEqual(["120", "80"])
    })

    test('resizing a speaker with a sound autosaves when the slider is released', async () => {
        load({ editor: true })
        setMode("soundEditor")
        const icon = await placeWithSound()
        visualizer.autosave.save.mockClear()
        click(icon)
        const slider = document.getElementById("sound-size")

        slider.value = "10"
        slider.dispatchEvent(new Event("input"))
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
        slider.dispatchEvent(new Event("change"))

        expect(icon.getAttribute("font-size")).toBe("100")
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
    })

    test('a new speaker keeps its size when its sound is saved', async () => {
        load({ editor: true })
        setMode("soundEditor")
        clickAt(svg(), 120, 80)
        const slider = document.getElementById("sound-size")
        slider.value = "6"
        slider.dispatchEvent(new Event("input"))
        slider.dispatchEvent(new Event("change"))
        expect(visualizer.autosave.save).not.toHaveBeenCalled()

        await pickFile(new File([new Uint8Array([1, 2, 3])], "chime.mp3", { type: "audio/mpeg" }))
        document.getElementById("sound-save").click()

        expect(speakers()[0].getAttribute("font-size")).toBe("60")
        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
    })

    test('participants cannot drag speakers', () => {
        load()
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "text")
        icon.classList.add("visual-element", "custom", "speaker-icon")
        icon.setAttribute("x", "10")
        svg().appendChild(icon)
        visualizer.page.mode = "selectElements"

        icon.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 10, clientY: 10 }))
        document.dispatchEvent(new MouseEvent("mousemove", { clientX: 90, clientY: 90 }))

        expect(icon.getAttribute("x")).toBe("10")
    })
})

describe('volume', () => {
    const control = () => document.getElementById("participant-volume-control")
    const participantSlider = () => document.getElementById("participant-volume")
    const volumeSlider = () => document.getElementById("sound-volume")

    function slide(slider, value, events = ["input", "change"]) {
        slider.value = String(value)
        for (const type of events) slider.dispatchEvent(new Event(type))
    }

    test('the popup shows the element volume, 100% by default', () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("1"))

        expect(volumeSlider().value).toBe("100")
        expect(document.getElementById("sound-volume-value").textContent).toBe("100%")
    })

    test('changing the volume of an element with a sound stores it and autosaves on release', () => {
        load({ editor: true })
        rect("1").setAttribute("element-sound", MP3)
        setMode("soundEditor")
        click(rect("1"))

        slide(volumeSlider(), 150, ["input"])
        expect(rect("1").getAttribute("element-sound-volume")).toBe("150")
        expect(document.getElementById("sound-volume-value").textContent).toBe("150%")
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
        volumeSlider().dispatchEvent(new Event("change"))

        expect(visualizer.autosave.save).toHaveBeenCalledTimes(1)
    })

    test('a volume set on an element that never gets a sound is not kept', () => {
        load({ editor: true })
        setMode("soundEditor")
        click(rect("1"))

        slide(volumeSlider(), 40)
        document.getElementById("sound-cancel").click()

        expect(rect("1").hasAttribute("element-sound-volume")).toBe(false)
        expect(visualizer.autosave.save).not.toHaveBeenCalled()
    })

    test('Play previews at the slider volume, and moving it changes the sound already playing', () => {
        load({ editor: true })
        rect("1").setAttribute("element-sound", MP3)
        setMode("soundEditor")
        click(rect("1"))
        slide(volumeSlider(), 50)

        document.getElementById("sound-play").click()
        expect(players[0].volume).toBe(0.5)
        slide(volumeSlider(), 20, ["input"])

        expect(players[0].volume).toBe(0.2)
    })

    test('participants hear an element at its own volume', () => {
        load()
        rect("1").setAttribute("element-sound", MP3)
        rect("1").setAttribute("element-sound-volume", "30")

        click(rect("1"))

        expect(players[0].volume).toBe(0.3)
    })

    test('participants get a volume control when the visual has a sound', () => {
        load()
        expect(control().hidden).toBe(true)

        rect("2").setAttribute("element-sound", MP3)
        decorated.onLoadSvg()

        expect(control().hidden).toBe(false)
    })

    test('a sound that is not safe to play does not show the control', () => {
        load()
        rect("2").setAttribute("element-sound", "https://example.com/a.mp3")
        decorated.onLoadSvg()

        expect(control().hidden).toBe(true)
    })

    test('editors and static previews get no participant control', () => {
        for (const options of [{ editor: true }, { staticvis: true }]) {
            load(options)
            rect("2").setAttribute("element-sound", MP3)
            decorated.onLoadSvg()
            expect(control().hidden).toBe(true)
        }
    })

    test('the participant volume scales every sound, including one already playing', () => {
        load()
        rect("1").setAttribute("element-sound", MP3)
        rect("1").setAttribute("element-sound-volume", "80")
        click(rect("1"))

        slide(participantSlider(), 50, ["input"])

        expect(players[0].volume).toBe(0.4)
        click(rect("1"))
        expect(players[1].volume).toBe(0.4)
    })

    test('the participant volume carries over to the next page', () => {
        load()
        slide(participantSlider(), 25, ["input"])

        load()
        rect("1").setAttribute("element-sound", MP3)
        click(rect("1"))

        expect(participantSlider().value).toBe("25")
        expect(players[0].volume).toBe(0.25)
    })

    test('pressing the participant control does not pan the visual', () => {
        load()
        const pan = jest.fn()
        visualizer.wrapper.addEventListener("mousedown", pan)

        participantSlider().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))

        expect(pan).not.toHaveBeenCalled()
    })

    test('with Web Audio, a sound louder than the file is allowed and changes are smoothed', () => {
        const gains = []
        window.AudioContext = jest.fn(function() {
            this.state = "running"
            this.currentTime = 1
            this.destination = {}
            this.createGain = () => {
                const gain = { gain: { value: 0, cancelScheduledValues: jest.fn(), setValueAtTime: jest.fn(), linearRampToValueAtTime: jest.fn() }, connect: node => node, disconnect: jest.fn() }
                gains.push(gain)
                return gain
            }
            this.createMediaElementSource = () => ({ connect: node => node })
        })
        load()
        rect("1").setAttribute("element-sound", MP3)
        rect("1").setAttribute("element-sound-volume", "200")
        click(rect("1"))

        slide(participantSlider(), 75, ["input"])

        expect(gains[0].gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(1.5, 1.05)
        delete window.AudioContext
    })
})

describe('resizing a speaker', () => {
    let frames

    beforeEach(() => {
        frames = []
        global.requestAnimationFrame = jest.fn(callback => frames.push(callback))
    })

    function nextFrame() {
        const pending = frames
        frames = []
        for (const callback of pending) callback()
    }

    test('the popup stays still while the size slider moves, then catches up when it is released', () => {
        load({ editor: true })
        setMode("soundEditor")
        const svg = document.querySelector("svg")
        svg.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 120, clientY: 80 }))
        svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 120, clientY: 80 }))
        const icon = document.querySelector(".speaker-icon")
        const slider = document.getElementById("sound-size")
        const where = () => [card().style.left, card().style.top]
        nextFrame()
        const before = where()

        // The icon grows, so its rectangle changes while the slider is held
        icon.getBoundingClientRect = () => ({ left: 50, right: 250, top: 40, bottom: 240 })
        slider.value = "10"
        slider.dispatchEvent(new Event("input"))
        nextFrame()
        expect(where()).toEqual(before)

        slider.dispatchEvent(new Event("change"))
        nextFrame()
        expect(where()).not.toEqual(before)
    })

    test('letting go without changing the size also lets the popup follow again', () => {
        load({ editor: true })
        setMode("soundEditor")
        const svg = document.querySelector("svg")
        svg.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 120, clientY: 80 }))
        svg.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 120, clientY: 80 }))
        const icon = document.querySelector(".speaker-icon")
        const slider = document.getElementById("sound-size")
        nextFrame()
        slider.dispatchEvent(new Event("input"))
        const before = [card().style.left, card().style.top]

        document.dispatchEvent(new Event("pointerup"))
        icon.getBoundingClientRect = () => ({ left: 50, right: 250, top: 40, bottom: 240 })
        nextFrame()

        expect([card().style.left, card().style.top]).not.toEqual(before)
    })
})
