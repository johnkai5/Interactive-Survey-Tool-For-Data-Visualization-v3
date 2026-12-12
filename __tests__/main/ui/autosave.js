/**
 * @jest-environment jsdom
 */
const {
    createAutosaver,
    postForm,
    saveStatusCallbacks,
    savedStatusText,
    AUTOSAVE_DELAY_MS,
    SAVING_TEXT
} = require('../../../main/ui/public/src/autosave.js')

// Resolves pending promise callbacks without advancing fake timers
const settle = () => new Promise(jest.requireActual('timers').setImmediate)

function deferred() {
    let resolve, reject
    const promise = new Promise((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
}

let state
let send
let autosaver

function makeAutosaver(options = {}) {
    autosaver = createAutosaver({ serialize: () => state, send, ...options })
}

beforeEach(() => {
    jest.useFakeTimers()
    state = "initial"
    send = jest.fn(() => Promise.resolve())
})

afterEach(() => {
    jest.useRealTimers()
})

describe('createAutosaver', () => {
    test('does not save the state the page opened with', async () => {
        makeAutosaver()

        autosaver.schedule()
        jest.runAllTimers()
        await settle()

        expect(send).not.toHaveBeenCalled()
    })

    test('saves once the debounce delay passes after the last change', async () => {
        makeAutosaver()

        state = "a"
        autosaver.schedule()
        jest.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1)
        state = "ab"
        autosaver.schedule()
        jest.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1)
        expect(send).not.toHaveBeenCalled()

        jest.advanceTimersByTime(1)
        await settle()

        expect(send).toHaveBeenCalledTimes(1)
        expect(send).toHaveBeenCalledWith("ab")
    })

    test('does not resend a state that is already saved', async () => {
        makeAutosaver()
        state = "a"
        await autosaver.flush()

        await autosaver.flush()

        expect(send).toHaveBeenCalledTimes(1)
    })

    test('waits for an in-flight save, then sends the latest state once', async () => {
        const first = deferred()
        send.mockReturnValueOnce(first.promise)
        makeAutosaver()

        state = "a"
        autosaver.flush()
        state = "ab"
        const second = autosaver.flush()
        state = "abc"
        autosaver.flush()
        expect(send).toHaveBeenCalledTimes(1)

        first.resolve()
        await second

        expect(send.mock.calls).toEqual([["a"], ["abc"]])
    })

    test('reports a failed save', async () => {
        const onError = jest.fn()
        const onSaved = jest.fn()
        send.mockRejectedValueOnce(new Error("offline"))
        makeAutosaver({ onError, onSaved })

        state = "a"
        await autosaver.flush()

        expect(onError).toHaveBeenCalledWith(new Error("offline"))
        expect(onSaved).not.toHaveBeenCalled()
    })

    test('retries a failed state on the next change', async () => {
        send.mockRejectedValueOnce(new Error("offline"))
        makeAutosaver()
        state = "a"
        await autosaver.flush()

        await autosaver.flush()

        expect(send.mock.calls).toEqual([["a"], ["a"]])
    })

    test('reports each save as it starts', async () => {
        const onSaving = jest.fn()
        makeAutosaver({ onSaving })

        await autosaver.flush()
        expect(onSaving).not.toHaveBeenCalled()

        state = "a"
        autosaver.flush()
        expect(onSaving).toHaveBeenCalledTimes(1)
    })

    test('reports a successful save', async () => {
        const onSaved = jest.fn()
        makeAutosaver({ onSaved })

        state = "a"
        await autosaver.flush()

        expect(onSaved).toHaveBeenCalledTimes(1)
    })

    test('detach stops pending, later and leave-page saves', async () => {
        makeAutosaver()

        state = "a"
        autosaver.schedule()
        autosaver.detach()
        autosaver.schedule()
        jest.runAllTimers()
        await settle()
        autosaver.flushOnLeave()

        expect(send).not.toHaveBeenCalled()
    })

    test('flushOnLeave sends unsaved changes at once with keepalive', () => {
        makeAutosaver()

        state = "a"
        autosaver.schedule()
        autosaver.flushOnLeave()

        expect(send).toHaveBeenCalledWith("a", { keepalive: true })
        jest.runAllTimers()
        expect(send).toHaveBeenCalledTimes(1)
    })

    test('flushOnLeave sends nothing when everything is saved', () => {
        makeAutosaver()

        autosaver.flushOnLeave()

        expect(send).not.toHaveBeenCalled()
    })

    test('flushOnLeave does not wait for an in-flight save', () => {
        send.mockReturnValueOnce(new Promise(() => {}))
        makeAutosaver()
        state = "a"
        autosaver.flush()

        state = "ab"
        autosaver.flushOnLeave()

        expect(send).toHaveBeenLastCalledWith("ab", { keepalive: true })
    })
})

describe('postForm', () => {
    afterEach(() => {
        delete global.fetch
    })

    test('posts the form body without following the redirect', async () => {
        global.fetch = jest.fn().mockResolvedValue({ type: "opaqueredirect", status: 0 })

        await postForm("/questions/1/PATCH", "text=hi", { keepalive: true })

        expect(global.fetch).toHaveBeenCalledWith("/questions/1/PATCH", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: "text=hi",
            redirect: "manual",
            keepalive: true
        })
    })

    test('treats the error page the UI server answers with as a failure', async () => {
        global.fetch = jest.fn().mockResolvedValue({ type: "basic", status: 200, ok: true })

        await expect(postForm("/questions/1/PATCH", "text=hi")).rejects.toThrow("status 200")
        expect(global.fetch.mock.calls[0][1].keepalive).toBe(false)
    })
})

describe('savedStatusText', () => {
    test('says when the changes were saved', () => {
        // \s, because newer ICU versions put a narrow no-break space before PM
        expect(savedStatusText(new Date(2026, 11, 12, 15, 42), "en-US")).toMatch(/^Changes saved at 3:42\sPM$/)
    })
})

describe('saveStatusCallbacks', () => {
    let status, button, warnings

    beforeEach(() => {
        document.body.innerHTML = `
            <small id="status" class="text-muted" hidden></small>
            <button id="button" hidden></button>
            <div class="warning" hidden></div>
            <div class="warning" hidden></div>
        `
        status = document.getElementById("status")
        button = document.getElementById("button")
        warnings = document.getElementsByClassName("warning")
        jest.spyOn(console, "error").mockImplementation(() => {})
        jest.setSystemTime(new Date(2026, 11, 12, 15, 42))
    })

    afterEach(() => {
        jest.restoreAllMocks()
    })

    const shown = (element) => !element.hidden

    test('shows that a save is running', () => {
        saveStatusCallbacks({ status, button }).onSaving()

        expect(shown(status)).toBe(true)
        expect(status.textContent).toBe(SAVING_TEXT)
        expect(shown(button)).toBe(false)
    })

    test('shows when the changes were saved', () => {
        saveStatusCallbacks({ status, button, warnings }).onSaved()

        expect(status.textContent).toBe(savedStatusText(new Date(2026, 11, 12, 15, 42)))
        expect(status.classList.contains("text-muted")).toBe(true)
        expect(shown(button)).toBe(false)
        expect([...warnings].map(shown)).toEqual([false, false])
    })

    test('a failure shows the button and warnings in place of the status', () => {
        saveStatusCallbacks({ status, button, warnings }).onError(new Error("offline"))

        expect(shown(status)).toBe(false)
        expect(shown(button)).toBe(true)
        expect([...warnings].map(shown)).toEqual([true, true])
        expect(console.error).toHaveBeenCalledWith(new Error("offline"))
    })

    test('a failure on a page without warnings shows it in the status', () => {
        saveStatusCallbacks({ status, button, failedText: "Not saved" }).onError(new Error("offline"))

        expect(shown(status)).toBe(true)
        expect(status.textContent).toBe("Not saved")
        expect(status.classList.contains("text-danger")).toBe(true)
        expect(status.classList.contains("text-muted")).toBe(false)
        expect(shown(button)).toBe(true)
    })

    test('a retry keeps the button until it succeeds', () => {
        const callbacks = saveStatusCallbacks({ status, button, warnings })
        callbacks.onError(new Error("offline"))

        callbacks.onSaving()
        expect(shown(button)).toBe(true)
        expect([...warnings].map(shown)).toEqual([true, true])

        callbacks.onSaved()
        expect(shown(button)).toBe(false)
        expect([...warnings].map(shown)).toEqual([false, false])
        expect(status.classList.contains("text-danger")).toBe(false)
    })
})
