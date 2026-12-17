/**
 * @jest-environment jsdom
 */
// Covers how the question editor page autosaves through the UI server's question save route.
const { SELECT_DROPDOWN_TYPE } = require('../../../main/ui/public/src/questionTypes.mjs')
const { AUTOSAVE_DELAY_MS, SAVING_TEXT } = require('../../../main/ui/public/src/autosave.js')

const VISUAL_URL = "http://localhost:8000/1?editor=true"
const OTHER_TYPE = "Multiple Choice"
const SAVED = { type: "opaqueredirect", status: 0 }

let LEAVE_DROPDOWN_WARNING

const settle = () => new Promise(jest.requireActual('timers').setImmediate)

// Mirrors the parts of editquestion.handlebars that questionEdit.js reads
function renderPage({ type = OTHER_TYPE, withVisual = true } = {}) {
    document.body.innerHTML = `
        <small id="save-status" class="text-muted" hidden></small>
        <div class="unsaved" hidden></div>
        <form id="question-form" action="/questions/7/PATCH" method="POST">
            <select name="type" id="type">
                <option value="${SELECT_DROPDOWN_TYPE}">${SELECT_DROPDOWN_TYPE}</option>
                <option value="${OTHER_TYPE}">${OTHER_TYPE}</option>
            </select>
            <small id="type-description"></small>
            <textarea id="text" name="text">Old text</textarea>
            <section id="multiple-choice-section" hidden>
                <button id="add-choice-btn" type="button"></button>
                <input id="choice-input">
                <ul id="choice-list"></ul>
                <textarea id="choices" name="choices">Red|Blue</textarea>
            </section>
            <div id="required-line"><input type="checkbox" id="required" name="required" checked></div>
            <input type="checkbox" id="allowComment" name="allowComment" value="true">
            <div id="commentDiv"><input id="commentText" name="commentText" value=""></div>
            <div id="min-line"><label id="min-label"></label><input type="number" id="min" name="min" value="1"></div>
            <div id="max-line"><label id="max-label"></label><input type="number" id="max" name="max" value="2"></div>
            <select id="visualizationId" name="visualizationId">
                <option value="">Select Visualization</option>
                <option value="3">Map</option>
                <option value="-1" hidden>Delete</option>
            </select>
            ${withVisual ? `<iframe id="displayedImage" src="${VISUAL_URL}"></iframe>` : ""}
            <button id="remove-visualization-button" type="button"></button>
            <button id="save-question-button" hidden></button>
            <div class="unsaved" hidden></div>
        </form>
    `
    document.getElementById("type").value = type
    const frame = document.getElementById("displayedImage")
    if (frame) jest.spyOn(frame.contentWindow, "postMessage").mockImplementation(() => {})

    jest.isolateModules(() => {
        LEAVE_DROPDOWN_WARNING = require('../../../main/ui/public/src/questionEdit.js').LEAVE_DROPDOWN_WARNING
    })
    document.dispatchEvent(new Event("DOMContentLoaded"))
}

function typeText(value) {
    const text = document.getElementById("text")
    text.value = value
    text.dispatchEvent(new Event("input"))
}

function changeType(type) {
    const select = document.getElementById("type")
    select.value = type
    select.dispatchEvent(new Event("change"))
}

function sentBodies() {
    return global.fetch.mock.calls.map(([, options]) => new URLSearchParams(options.body))
}

function unsavedShown() {
    return [...document.getElementsByClassName("unsaved")].map(el => !el.hidden)
}

const saveStatus = () => document.getElementById("save-status")
const saveButtonShown = () => !document.getElementById("save-question-button").hidden

let submit
let listeners

// Each test loads questionEdit.js again, so earlier pages' listeners are removed to keep them from
// reacting to this test's events
function trackListeners(target) {
    const add = target.addEventListener.bind(target)
    jest.spyOn(target, "addEventListener").mockImplementation((type, listener, options) => {
        listeners.push(() => target.removeEventListener(type, listener, options))
        add(type, listener, options)
    })
}

beforeEach(() => {
    listeners = []
    trackListeners(document)
    trackListeners(window)
    jest.useFakeTimers()
    global.fetch = jest.fn().mockResolvedValue(SAVED)
    window.confirm = jest.fn(() => true)
    jest.spyOn(console, "error").mockImplementation(() => {})
    submit = jest.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {})
})

afterEach(() => {
    listeners.forEach(remove => remove())
    jest.useRealTimers()
    jest.restoreAllMocks()
    delete global.fetch
})

test('opening the page does not save', async () => {
    renderPage()

    jest.runAllTimers()
    await settle()

    expect(global.fetch).not.toHaveBeenCalled()
})

test('typing saves the whole form after a pause', async () => {
    renderPage()

    typeText("New text")
    jest.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1)
    expect(global.fetch).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await settle()

    expect(global.fetch).toHaveBeenCalledTimes(1)
    const [url, options] = global.fetch.mock.calls[0]
    expect(url).toBe("http://localhost/questions/7/PATCH")
    expect(options.redirect).toBe("manual")
    const body = sentBodies()[0]
    expect(body.get("text")).toBe("New text")
    expect(body.get("type")).toBe(OTHER_TYPE)
    expect(body.get("choices")).toBe("Red|Blue")
    expect(body.get("required")).toBe("on")
    expect(body.has("allowComment")).toBe(false)
})

test('never sends a selected visualization, so the edited copy is not re-imported', async () => {
    renderPage()
    document.getElementById("visualizationId").value = "3"

    typeText("New text")
    jest.runAllTimers()
    await settle()

    expect(sentBodies()[0].get("visualizationId")).toBe("")
})

test('saves the comment prompt while typing', async () => {
    renderPage()
    const commentText = document.getElementById("commentText")

    commentText.value = "Why?"
    commentText.dispatchEvent(new Event("input"))
    jest.runAllTimers()
    await settle()

    expect(sentBodies()[0].get("commentText")).toBe("Why?")
})

test('saves added and removed choices', async () => {
    renderPage()

    document.getElementById("choice-input").value = "Green"
    document.getElementById("add-choice-btn").click()
    jest.runAllTimers()
    await settle()

    expect(sentBodies()[0].get("choices")).toBe("Red|Blue|Green")
})

test('saves the min forced to 0 when a question stops being required', async () => {
    renderPage()
    const required = document.getElementById("required")

    required.checked = false
    required.dispatchEvent(new Event("change"))
    jest.runAllTimers()
    await settle()

    const body = sentBodies()[0]
    expect(body.has("required")).toBe(false)
    expect(body.get("min")).toBe("0")
})

test.each([
    ["raising min above max", "min", "5", { min: "5", max: "5" }],
    ["lowering max below min", "max", "0", { min: "0", max: "0" }],
    ["a negative min", "min", "-3", { min: "0", max: "2" }]
])('saves the clamped range after %s', async (_, field, value, expected) => {
    renderPage()
    const input = document.getElementById(field)

    input.value = value
    input.dispatchEvent(new Event("input"))
    jest.runAllTimers()
    await settle()

    const body = sentBodies()[0]
    expect({ min: body.get("min"), max: body.get("max") }).toEqual(expected)
})

test.each([true, false])('saves turning taker comments %s', async (allow) => {
    renderPage()
    const allowComment = document.getElementById("allowComment")
    allowComment.checked = !allow
    allowComment.dispatchEvent(new Event("change"))
    jest.runAllTimers()
    await settle()
    global.fetch.mockClear()

    allowComment.checked = allow
    allowComment.dispatchEvent(new Event("change"))
    jest.runAllTimers()
    await settle()

    expect(sentBodies()[0].has("allowComment")).toBe(allow)
    expect(document.getElementById("commentDiv").hasAttribute("hidden")).toBe(!allow)
})

test('pressing Enter in the choice box adds the choice and saves it', async () => {
    renderPage()
    const input = document.getElementById("choice-input")

    input.value = "Green"
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }))
    jest.runAllTimers()
    await settle()

    expect(sentBodies()[0].get("choices")).toBe("Red|Blue|Green")
})

test('the status says when changes were saved, with no button or warnings', async () => {
    renderPage()
    expect(saveStatus().hidden).toBe(true)

    typeText("New text")
    jest.runAllTimers()
    expect(saveStatus().textContent).toBe(SAVING_TEXT)
    await settle()

    expect(saveStatus().hidden).toBe(false)
    expect(saveStatus().textContent).toMatch(/^Changes saved at /)
    expect(saveButtonShown()).toBe(false)
    expect(unsavedShown()).toEqual([false, false])
})

test('a failed save shows the warnings and Save Changes until a save succeeds', async () => {
    global.fetch.mockResolvedValueOnce({ type: "basic", status: 200 })
    renderPage()

    typeText("New text")
    jest.runAllTimers()
    await settle()
    expect(unsavedShown()).toEqual([true, true])
    expect(saveButtonShown()).toBe(true)
    expect(saveStatus().hidden).toBe(true)

    typeText("Newer text")
    jest.runAllTimers()
    await settle()
    expect(unsavedShown()).toEqual([false, false])
    expect(saveButtonShown()).toBe(false)
    expect(saveStatus().textContent).toMatch(/^Changes saved at /)
})

test('leaving the page sends unsaved edits right away', () => {
    renderPage()

    typeText("New text")
    window.dispatchEvent(new Event("pagehide"))

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(global.fetch.mock.calls[0][1].keepalive).toBe(true)
    expect(sentBodies()[0].get("text")).toBe("New text")
})

// The submit already saves every field, so a leave-page save would be a second, concurrent PATCH
test.each([
    ["Save Changes", () => document.getElementById("save-question-button").click()],
    ["importing a visualization", () => {
        const dropdown = document.getElementById("visualizationId")
        dropdown.value = "3"
        dropdown.dispatchEvent(new Event("change"))
    }],
    ["removing the visualization", () => document.getElementById("remove-visualization-button").click()]
])('the page left by %s is not saved again', (_, submitForm) => {
    renderPage()
    typeText("New text")

    submitForm()
    window.dispatchEvent(new Event("pagehide"))

    expect(submit).toHaveBeenCalledTimes(1)
    expect(global.fetch).not.toHaveBeenCalled()
})

describe('leaving Select Elements + Dropdown', () => {
    test('asks first, because saving the new type deletes the element questions', () => {
        renderPage({ type: SELECT_DROPDOWN_TYPE })

        changeType(OTHER_TYPE)

        expect(window.confirm).toHaveBeenCalledWith(LEAVE_DROPDOWN_WARNING)
    })

    test('keeps the type and saves nothing when the user cancels', async () => {
        window.confirm.mockReturnValue(false)
        renderPage({ type: SELECT_DROPDOWN_TYPE })

        changeType(OTHER_TYPE)
        jest.runAllTimers()
        await settle()

        expect(document.getElementById("type").value).toBe(SELECT_DROPDOWN_TYPE)
        expect(global.fetch).not.toHaveBeenCalled()
    })

    test('saves at once and reloads the visual so it drops the deleted questions', async () => {
        renderPage({ type: SELECT_DROPDOWN_TYPE })
        const frame = document.getElementById("displayedImage")
        const srcSetter = jest.spyOn(frame, "src", "set")

        changeType(OTHER_TYPE)
        await settle()

        expect(global.fetch).toHaveBeenCalledTimes(1)
        expect(sentBodies()[0].get("type")).toBe(OTHER_TYPE)
        expect(srcSetter).toHaveBeenCalledWith(VISUAL_URL)
    })

    test('does not ask when the question has no visualization', () => {
        renderPage({ type: SELECT_DROPDOWN_TYPE, withVisual: false })

        changeType(OTHER_TYPE)

        expect(window.confirm).not.toHaveBeenCalled()
    })

    test('does not ask when switching to Select Elements + Dropdown', () => {
        renderPage()

        changeType(SELECT_DROPDOWN_TYPE)

        expect(window.confirm).not.toHaveBeenCalled()
    })
})

describe('Required question checkbox for Select Elements + Dropdown', () => {
    test('is shown and keeps its value when the page loads', () => {
        renderPage({ type: SELECT_DROPDOWN_TYPE })

        expect(document.getElementById("required-line").hidden).toBe(false)
        expect(document.getElementById("required").checked).toBe(true)
    })

    test('stays shown and checked when switching to the type', () => {
        renderPage()

        changeType(SELECT_DROPDOWN_TYPE)

        expect(document.getElementById("required-line").hidden).toBe(false)
        expect(document.getElementById("required").checked).toBe(true)
    })

    test('is saved with the question', async () => {
        renderPage({ type: SELECT_DROPDOWN_TYPE })

        typeText("New text")
        jest.runAllTimers()
        await settle()

        expect(sentBodies()[0].get("required")).toBe("on")
    })
})
