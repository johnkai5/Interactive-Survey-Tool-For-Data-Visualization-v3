// Shows that a TIFF upload is under way. Processing a large TIFF takes tens of
// seconds, and the save progress bar lives in a header that is hidden until a
// visualization exists, so without this nothing on screen would change.
//
// It reuses the page's existing loading spinner (#svg-loading-spinner in
// visualizer.handlebars and style.css), so no new styling is needed.

const SVG_NS = 'http://www.w3.org/2000/svg'

export function progressLabel(fraction) {
    return `Processing file ${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`
}

/**
 * Hides the file picker and whatever is in the visualization area, and shows
 * the spinner. Returns `update(fraction)`, `done()` and `fail()`; `fail()`
 * puts everything back so the user can try again.
 */
export function startUploadStatus(doc = document) {
    const uploader = doc.getElementById('uploader-container')
    const uploaderWasVisible = !!uploader && !uploader.hidden
    if (uploader) uploader.hidden = true

    const container = doc.getElementById('visual-container')
    // The current SVG stays in place but hidden, since the page keeps
    // references to it; anything else (the empty-state message) is set aside.
    const hiddenSvgs = []
    const detached = []
    for (const child of [...container.childNodes]) {
        if (child.namespaceURI === SVG_NS && child.localName === 'svg') {
            hiddenSvgs.push([child, child.getAttribute('display')])
            child.setAttribute('display', 'none')
        } else {
            detached.push(child)
            child.remove()
        }
    }

    const spinner = doc.createElement('div')
    spinner.id = 'svg-loading-spinner'
    spinner.setAttribute('role', 'status')
    spinner.setAttribute('aria-live', 'polite')
    const wheel = doc.createElement('div')
    wheel.className = 'spinner'
    const label = doc.createElement('p')
    label.textContent = progressLabel(0)
    spinner.append(wheel, label)
    container.appendChild(spinner)

    return {
        update(fraction) {
            label.textContent = progressLabel(fraction)
        },
        done() {
            spinner.remove()
            for (const [svg, display] of hiddenSvgs) {
                if (display === null) svg.removeAttribute('display')
                else svg.setAttribute('display', display)
            }
        },
        fail() {
            this.done()
            for (const child of detached) container.appendChild(child)
            if (uploader && uploaderWasVisible) uploader.hidden = false
        }
    }
}
