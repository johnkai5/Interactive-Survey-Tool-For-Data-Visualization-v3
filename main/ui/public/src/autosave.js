// Debounced autosave for a form whose state can be serialized to a string.
//
// Saves run one at a time: an edit made while a save is in flight is sent once that save
// finishes, so the server never receives an older state after a newer one.

export const AUTOSAVE_DELAY_MS = 800

export function createAutosaver({ serialize, send, delayMs = AUTOSAVE_DELAY_MS, onSaving = () => {}, onSaved = () => {}, onError = () => {} }) {
    // Starts as the page's initial state, so opening the page does not trigger a save
    let lastSaved = serialize()
    let timer = null
    let inFlight = null
    let queued = null
    let detached = false

    function cancel() {
        clearTimeout(timer)
        timer = null
    }

    // Resolves once the form's current state is saved (or the save has failed), so callers can act
    // on the server's copy, even when they flush while an earlier save is still in flight.
    function flush() {
        cancel()
        if (inFlight) {
            // Serializing later, not now, sends whatever the form holds once the earlier save ends
            if (!queued) {
                queued = inFlight.then(() => {
                    queued = null
                    return flush()
                })
            }
            return queued
        }
        const body = serialize()
        if (body === lastSaved) return Promise.resolve()

        onSaving()
        // send runs now, and a synchronous throw still reaches onError
        inFlight = new Promise(resolve => resolve(send(body)))
            .then(() => {
                lastSaved = body
                onSaved()
            })
            .catch(onError)
            .finally(() => {
                inFlight = null
            })
        return inFlight
    }

    function schedule() {
        cancel()
        if (!detached) timer = setTimeout(flush, delayMs)
    }

    // For a page that submits the form itself: that submit saves everything, so neither a pending
    // save nor the leave-page save may send a second, concurrent one.
    function detach() {
        cancel()
        detached = true
    }

    // A page being left cannot wait for an in-flight save, so the latest state is sent right away
    // with keepalive, which lets the request outlive the page.
    function flushOnLeave() {
        cancel()
        if (detached) return
        const body = serialize()
        if (body === lastSaved) return
        lastSaved = body
        send(body, { keepalive: true }).catch(onError)
    }

    return { schedule, flush, flushOnLeave, detach }
}

// Posts a form body to a UI route that answers a successful save with a redirect. The UI server's
// error handler replies 200 with an error page, so only the redirect counts as success; following
// it would also re-render the whole page for nothing.
export async function postForm(url, body, { keepalive = false } = {}) {
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        redirect: "manual",
        keepalive
    })
    if (response.type !== "opaqueredirect") {
        throw new Error(`Autosave failed with status ${response.status}`)
    }
}

export const SAVING_TEXT = "⏳ Saving…"

// Same wording as the visualization editor's save status. The time makes each new save visibly
// confirmed, even when the text before it was the same.
export function savedStatusText(date, locale) {
    const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    return `Changes saved at ${time}`
}

/**
 * Autosaver callbacks that keep a page's save status line, save button and unsaved-changes warnings
 * in step. The save button only appears after a failed save, as a way to retry by hand.
 * @param {Object} elements
 * @param {HTMLElement} elements.status the status line, a role="status" live region
 * @param {HTMLElement} elements.button the page's save button
 * @param {Iterable<HTMLElement>} [elements.warnings] warnings shown instead of the status on failure
 * @param {string} [elements.failedText] status text on failure, for a page without warnings
 */
export function saveStatusCallbacks({ status, button, warnings = [], failedText = "" }) {
    function setStatus(text, failed) {
        status.textContent = text
        status.hidden = !text
        status.classList.toggle("text-danger", failed)
        status.classList.toggle("text-muted", !failed)
    }

    function setFailed(failed) {
        button.hidden = !failed
        for (const warning of warnings) warning.hidden = !failed
    }

    return {
        // The button and warnings stay until the save settles, so a retry does not hide them mid-click
        onSaving: () => setStatus(SAVING_TEXT, false),
        onSaved: () => {
            setStatus(savedStatusText(new Date()), false)
            setFailed(false)
        },
        onError: (error) => {
            console.error(error)
            setStatus(failedText, true)
            setFailed(true)
        }
    }
}
