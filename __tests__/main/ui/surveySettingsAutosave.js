/**
 * @jest-environment jsdom
 */
// Covers autosave on the survey design page's Survey Settings tab.
const { AUTOSAVE_DELAY_MS, SAVING_TEXT } = require('../../../main/ui/public/src/autosave.js')

const SAVED = { type: "opaqueredirect", status: 0 }

const settle = () => new Promise(jest.requireActual('timers').setImmediate)

// Mirrors the settings form and preview cards of editsurveydesign.handlebars
function renderPage() {
    document.body.innerHTML = `
        <small id="save-status" class="text-muted" hidden></small>
        <form id="survey-settings" action="/surveyDesigns/4/PATCH" method="POST">
            <input id="title" name="title" value="Wildfire survey">
            <textarea id="introText" name="introText">Welcome</textarea>
            <textarea id="conclusionText" name="conclusionText"></textarea>
            <button type="submit" id="save-settings-button" hidden>Save Settings</button>
        </form>
        <div class="preview-section preview-welcome">
            <h2 class="preview-title">Wildfire survey</h2>
            <div class="preview-intro"><p>Welcome</p></div>
        </div>
        <div class="preview-section preview-conclusion">
            <div class="preview-conclusion-text">
                <p class="preview-placeholder"><em>No conclusion text set</em></p>
            </div>
        </div>
    `
    jest.isolateModules(() => require('../../../main/ui/public/src/surveySettingsEdit.js'))
    document.dispatchEvent(new Event("DOMContentLoaded"))
}

function edit(id, value) {
    const field = document.getElementById(id)
    field.value = value
    field.dispatchEvent(new Event("input", { bubbles: true }))
}

function sentBodies() {
    return global.fetch.mock.calls.map(([, options]) => new URLSearchParams(options.body))
}

function preview(selector) {
    return document.querySelector(selector).innerHTML.trim()
}

const saveStatus = () => document.getElementById("save-status")
const saveButtonShown = () => !document.getElementById("save-settings-button").hidden

let listeners

// Each test loads the script again, so earlier pages' listeners are removed to keep them from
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
    jest.spyOn(console, "error").mockImplementation(() => {})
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

test('editing a setting saves every setting after a pause, without a name', async () => {
    renderPage()

    edit("introText", "Thanks for helping")
    jest.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1)
    expect(global.fetch).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    await settle()

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(global.fetch.mock.calls[0][0]).toBe("http://localhost/surveyDesigns/4/PATCH")
    expect(Object.fromEntries(sentBodies()[0])).toEqual({
        title: "Wildfire survey",
        introText: "Thanks for helping",
        conclusionText: ""
    })
})

test('the preview follows the settings as they are typed', () => {
    renderPage()

    edit("title", "Fire risk <b>survey</b>")
    edit("introText", "")
    edit("conclusionText", "Thank you")

    expect(document.querySelector(".preview-title").textContent).toBe("Fire risk <b>survey</b>")
    expect(preview(".preview-intro")).toBe('<p class="preview-placeholder"><em>No introduction text set</em></p>')
    expect(preview(".preview-conclusion-text")).toBe("<p>Thank you</p>")
})

test('an empty title shows the same placeholder as the server', () => {
    renderPage()

    edit("title", "")

    expect(preview(".preview-title")).toBe("<em>No title set</em>")
})

test('leaving the page sends unsaved edits right away', () => {
    renderPage()

    edit("title", "New title")
    window.dispatchEvent(new Event("pagehide"))

    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(global.fetch.mock.calls[0][1].keepalive).toBe(true)
    expect(sentBodies()[0].get("title")).toBe("New title")
})

test('Save Settings submits without a second autosave', async () => {
    renderPage()
    edit("title", "New title")

    document.getElementById("survey-settings").dispatchEvent(new Event("submit"))
    window.dispatchEvent(new Event("pagehide"))
    jest.runAllTimers()
    await settle()

    expect(global.fetch).not.toHaveBeenCalled()
})

test('the status says when settings were saved, with no Save Settings button', async () => {
    renderPage()

    edit("title", "New title")
    jest.runAllTimers()
    expect(saveStatus().textContent).toBe(SAVING_TEXT)
    await settle()

    expect(saveStatus().textContent).toMatch(/^Changes saved at /)
    expect(saveButtonShown()).toBe(false)
})

test('a failed save says so and shows Save Settings until a save succeeds', async () => {
    global.fetch.mockResolvedValueOnce({ type: "basic", status: 200 })
    renderPage()

    edit("title", "New title")
    jest.runAllTimers()
    await settle()
    expect(saveStatus().textContent).toBe("\u26a0 Changes could not be saved")
    expect(saveButtonShown()).toBe(true)

    edit("title", "Newer title")
    jest.runAllTimers()
    await settle()
    expect(saveStatus().textContent).toMatch(/^Changes saved at /)
    expect(saveButtonShown()).toBe(false)
})
