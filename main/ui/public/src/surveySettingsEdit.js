import { createAutosaver, postForm, saveStatusCallbacks } from "./autosave.js"

// The Preview tab is rendered once by the server (editsurveydesign.handlebars). These match its
// placeholders for an empty field, so the preview reads the same before and after an edit.
const PREVIEW_FIELDS = [
    { field: "title", target: ".preview-welcome .preview-title", placeholder: "No title set", inline: true },
    { field: "introText", target: ".preview-welcome .preview-intro", placeholder: "No introduction text set" },
    { field: "conclusionText", target: ".preview-conclusion .preview-conclusion-text", placeholder: "No conclusion text set" }
]

function previewContent(value, placeholder, inline) {
    const em = document.createElement("em")
    em.textContent = placeholder
    if (inline) return value ? document.createTextNode(value) : em

    const p = document.createElement("p")
    if (value) {
        p.textContent = value
    } else {
        p.className = "preview-placeholder"
        p.append(em)
    }
    return p
}

function updatePreview(form) {
    for (const { field, target, placeholder, inline } of PREVIEW_FIELDS) {
        document.querySelector(target).replaceChildren(previewContent(form.elements[field].value, placeholder, inline))
    }
}

document.addEventListener("DOMContentLoaded", () => {
    const form = document.getElementById("survey-settings")

    const autosaver = createAutosaver({
        serialize: () => new URLSearchParams(new FormData(form)).toString(),
        send: (body, options) => postForm(form.action, body, options),
        ...saveStatusCallbacks({
            status: document.getElementById("save-status"),
            button: document.getElementById("save-settings-button"),
            failedText: "⚠ Changes could not be saved"
        })
    })

    form.addEventListener("input", () => {
        updatePreview(form)
        autosaver.schedule()
    })

    // Save Settings still submits the form, which saves every field, so autosave stops rather than
    // send a second save alongside it
    form.addEventListener("submit", () => autosaver.detach())

    // Saves edits made inside the debounce window when the user leaves
    window.addEventListener("pagehide", () => autosaver.flushOnLeave())
})
