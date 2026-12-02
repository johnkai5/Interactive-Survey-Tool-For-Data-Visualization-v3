/**
 * @jest-environment jsdom
 */
const { startUploadStatus, progressLabel } = require('../../../visualization/ui/public/src/raster/uploadStatus.js')

const spinner = () => document.getElementById('svg-loading-spinner')
const uploader = () => document.getElementById('uploader-container')

function emptyPage() {
    document.body.innerHTML = `
        <div id="uploader-container"><input type="file"></div>
        <div id="visual-container"><p id="empty">No visualization uploaded yet.</p></div>`
}

function pageWithVisual() {
    document.body.innerHTML = `
        <div id="uploader-container" hidden><input type="file"></div>
        <div id="visual-container"><svg id="current"><circle></circle></svg></div>`
}

describe('progressLabel', () => {
    test('shows whole percentages, clamped to 0-100', () => {
        expect(progressLabel(0.424)).toBe('Processing file 42%')
        expect(progressLabel(-1)).toBe('Processing file 0%')
        expect(progressLabel(2)).toBe('Processing file 100%')
    })
})

describe('startUploadStatus on an empty visualization', () => {
    beforeEach(emptyPage)

    test('hides the file picker and replaces the empty message with the spinner', () => {
        startUploadStatus()

        expect(uploader().hidden).toBe(true)
        expect(document.getElementById('empty')).toBeNull()
        expect(spinner().querySelector('.spinner')).not.toBeNull()
        expect(spinner().textContent).toBe('Processing file 0%')
        expect(spinner().getAttribute('role')).toBe('status')
    })

    test('updates the percentage as the upload progresses', () => {
        startUploadStatus().update(0.51)

        expect(spinner().textContent).toBe('Processing file 51%')
    })

    test('removes the spinner and keeps the picker hidden when done', () => {
        startUploadStatus().done()

        expect(spinner()).toBeNull()
        expect(uploader().hidden).toBe(true)
    })

    test('puts the picker and empty message back when the upload fails', () => {
        startUploadStatus().fail()

        expect(spinner()).toBeNull()
        expect(uploader().hidden).toBe(false)
        expect(document.getElementById('empty')).not.toBeNull()
    })
})

describe('startUploadStatus over an existing visualization', () => {
    beforeEach(pageWithVisual)

    test('hides the current visualization without removing it', () => {
        startUploadStatus()

        const svg = document.getElementById('current')
        expect(svg.getAttribute('display')).toBe('none')
        expect(spinner()).not.toBeNull()
    })

    test('shows it again if the upload fails, leaving the picker hidden', () => {
        const svg = document.getElementById('current')
        svg.setAttribute('display', 'inline')
        startUploadStatus().fail()

        expect(svg.getAttribute('display')).toBe('inline')
        expect(uploader().hidden).toBe(true)
    })

    test('restores a visualization that had no display attribute', () => {
        startUploadStatus().done()

        expect(document.getElementById('current').hasAttribute('display')).toBe(false)
    })

    test('works on a page without a file picker', () => {
        uploader().remove()

        expect(() => startUploadStatus().fail()).not.toThrow()
    })
})
