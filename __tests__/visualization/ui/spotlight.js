/**
 * @jest-environment jsdom
 */

jest.mock('../../../visualization/ui/public/src/visualizer.js', () => ({
    wrapper: globalThis.document.createElement('div'),
    visualContainer: globalThis.document.createElement('div'),
    svgElement: null,
    visualizationElement: null,
    staticvis: false,
    sourceType: jest.fn(() => null),
    page: { mode: 'selectElements' },
}))

jest.mock('../../../visualization/ui/public/src/features/elementSounds.js', () => ({
    toggleElementSound: jest.fn(),
}))

const visualizer = require('../../../visualization/ui/public/src/visualizer.js')

const { spotlight } = require(
    '../../../visualization/ui/public/src/features/spotlight.js'
)

const { toggleElementSound } = require(
    '../../../visualization/ui/public/src/features/elementSounds.js'
)

const { serializeSvg } = require(
    '../../../visualization/ui/public/src/svgSerialize.js'
)

const base = {
    onPageLoadAsParticipant: jest.fn(),
    onLoadSvg: jest.fn(),
}

let feature
let button
let first
let second
let speaker
let background

function click(element) {
    element.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
    }))
}

beforeEach(() => {
    jest.clearAllMocks()

    document.body.innerHTML = '<div id="button-header"></div>'

    visualizer.wrapper = document.createElement('div')
    visualizer.visualContainer = document.createElement('div')
    visualizer.visualizationElement = { defaultWidth: 500, defaultHeight: 300 }
    visualizer.page.mode = 'selectElements'

    visualizer.visualContainer.innerHTML = `
        <svg viewBox="0 0 500 300">
            <foreignObject class="visual-element" id="background"/>
            <circle class="visual-element" id="first"/>
            <circle class="visual-element" id="second"/>
            <text class="visual-element speaker-icon" id="speaker"/>
        </svg>
    `

    visualizer.wrapper.append(visualizer.visualContainer)
    document.body.append(visualizer.wrapper)

    visualizer.svgElement =
        visualizer.visualContainer.querySelector('svg')

    feature = spotlight(base)
    feature.onPageLoadAsParticipant()
    feature.onLoadSvg()

    button = document.getElementById('spotlight-toggle')
    first = document.getElementById('first')
    second = document.getElementById('second')
    speaker = document.getElementById('speaker')
    background = document.getElementById('background')
})

test('highlights an element and restores it on a second click', () => {
    button.click()
    click(first)

    expect(first.classList.contains('spotlight-focus')).toBe(true)

    click(first)

    expect(first.classList.contains('spotlight-focus')).toBe(false)
})

test('switches highlights in one click', () => {
    button.click()
    click(first)
    click(second)

    expect(first.classList.contains('spotlight-focus')).toBe(false)
    expect(second.classList.contains('spotlight-focus')).toBe(true)
})

test('clears the highlight when disabled', () => {
    button.click()
    click(first)
    button.click()

    expect(first.classList.contains('spotlight-focus')).toBe(false)
})

test('does not highlight background images', () => {
    button.click()
    click(first)
    click(background)

    expect(background.classList.contains('spotlight-focus')).toBe(false)
    expect(first.classList.contains('spotlight-focus')).toBe(false)
})

test('allows sound playback while highlighting', () => {
    button.click()
    click(first)

    expect(toggleElementSound).toHaveBeenCalledWith(first)
})

test('speaker icons play sound without being highlighted', () => {
    button.click()
    click(speaker)

    expect(toggleElementSound).toHaveBeenCalledWith(speaker)
    expect(speaker.classList.contains('spotlight-focus')).toBe(false)
})

test('allows panning without changing the highlight', () => {
    const pan = jest.fn()

    // zoomPan keeps the pan handler in wrapper.onmousedown
    visualizer.wrapper.onmousedown = pan

    button.click()

    first.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true,
        clientX: 10,
        clientY: 10,
    }))

    first.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        clientX: 100,
        clientY: 100,
    }))

    expect(pan).toHaveBeenCalled()
    expect(first.classList.contains('spotlight-focus')).toBe(false)
})

test('does not trigger answer clicks while highlighting', () => {
    const answerClick = jest.fn()

    visualizer.visualContainer.addEventListener('click', answerClick)

    button.click()
    click(first)

    expect(answerClick).not.toHaveBeenCalled()

    button.click()
    click(first)

    expect(answerClick).toHaveBeenCalledTimes(1)
})

test('does not save temporary highlight classes', () => {
    button.click()
    click(first)

    const result = serializeSvg(visualizer.svgElement)

    expect(result).not.toContain('spotlight-focus')
    expect(first.classList.contains('spotlight-focus')).toBe(true)
})

test('removes saved highlights when reloading', () => {
    first.classList.add('spotlight-focus')

    feature.onLoadSvg()

    expect(first.classList.contains('spotlight-focus')).toBe(false)
})

function press(element) {
    element.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true,
        clientX: 10,
        clientY: 10,
    }))
}

test('does not start box or lasso drawing while highlighting', () => {
    // selectElements starts drawing from its own mousedown listener; box and lasso modes clear the
    // pan handler
    const draw = jest.fn()
    visualizer.wrapper.addEventListener('mousedown', draw)
    visualizer.wrapper.onmousedown = null

    button.click()
    press(first)

    expect(draw).not.toHaveBeenCalled()

    button.click()
    press(first)

    expect(draw).toHaveBeenCalledTimes(1)
})

test('does not start region drawing from pointerdown while highlighting', () => {
    const draw = jest.fn()
    visualizer.wrapper.onpointerdown = draw

    button.click()
    first.dispatchEvent(new Event('pointerdown', { bubbles: true }))

    expect(draw).not.toHaveBeenCalled()
})

test('does not play sounds in the sound editor', () => {
    visualizer.page.mode = 'soundEditor'

    button.click()
    click(first)

    expect(toggleElementSound).not.toHaveBeenCalled()
    expect(first.classList.contains('spotlight-focus')).toBe(true)
})

test('ignores clicks when Highlight is off', () => {
    click(first)

    expect(first.classList.contains('spotlight-focus')).toBe(false)
    expect(toggleElementSound).not.toHaveBeenCalled()
})

test('clears the highlight when clicking empty space', () => {
    button.click()
    click(first)
    click(visualizer.svgElement)

    expect(first.classList.contains('spotlight-focus')).toBe(false)
    expect(visualizer.visualContainer.classList.contains('spotlight-focused')).toBe(false)
})

test('marks the container so other elements dim', () => {
    button.click()
    click(first)

    expect(visualizer.visualContainer.classList.contains('spotlight-focused')).toBe(true)
    expect(visualizer.visualContainer.classList.contains('spotlight-masked')).toBe(false)
})

describe('regions over a picture', () => {
    let region

    beforeEach(() => {
        region = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
        region.setAttribute('class', 'visual-element custom')
        region.setAttribute('x', '10')
        region.setAttribute('y', '20')
        region.setAttribute('width', '30')
        region.setAttribute('height', '40')
        visualizer.svgElement.append(region)
        region.getBBox = () => ({ x: 10, y: 20, width: 30, height: 40 })
    })

    test('shade everything else through a transient mask', () => {
        button.click()
        click(region)

        const overlay = visualizer.svgElement.querySelector('[data-transient]')
        const mask = overlay.querySelector('mask')
        const cutout = mask.querySelector('rect:not([fill="white"])')

        expect(visualizer.visualContainer.classList.contains('spotlight-masked')).toBe(true)
        expect(mask.id).toMatch(/^spotlight-mask-\d+$/)
        expect(cutout.getAttribute('fill')).toBe('black')
        expect(cutout.hasAttribute('class')).toBe(false)
        expect(serializeSvg(visualizer.svgElement)).not.toContain('spotlight-mask')
    })

    test('works without crypto.randomUUID', () => {
        const original = globalThis.crypto
        Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true })

        try {
            button.click()
            expect(() => click(region)).not.toThrow()
            expect(visualizer.svgElement.querySelector('mask')).not.toBeNull()
        } finally {
            Object.defineProperty(globalThis, 'crypto', { value: original, configurable: true })
        }
    })

    test('cover the whole drawing rather than the zoomed view', () => {
        visualizer.svgElement.setAttribute('viewBox', '100 100 50 50')

        button.click()
        click(region)

        const shade = visualizer.svgElement.querySelector('[data-transient] > rect')

        expect(shade.getAttribute('width')).toBe('500')
        expect(shade.getAttribute('height')).toBe('300')
    })

    test('remove the mask when the highlight clears', () => {
        button.click()
        click(region)
        click(region)

        expect(visualizer.svgElement.querySelector('[data-transient]')).toBeNull()
        expect(visualizer.visualContainer.classList.contains('spotlight-masked')).toBe(false)
    })
})

describe('background rectangles', () => {
    function addRect(box) {
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
        rect.setAttribute('class', 'visual-element')
        rect.getBBox = () => box
        visualizer.svgElement.append(rect)
        return rect
    }

    test('are not highlighted when they cover the drawing', () => {
        const background = addRect({ x: 0, y: 0, width: 500, height: 300 })

        button.click()
        click(background)

        expect(background.classList.contains('spotlight-focus')).toBe(false)
    })

    test('are judged against the drawing, not the zoomed view', () => {
        // Zoomed in, a large bar covers the view but not the drawing
        visualizer.svgElement.setAttribute('viewBox', '0 0 50 50')
        const bar = addRect({ x: 0, y: 0, width: 100, height: 100 })

        button.click()
        click(bar)

        expect(bar.classList.contains('spotlight-focus')).toBe(true)
    })

    test('account for transforms', () => {
        // A 50 x 30 rect scaled by 10 covers the 500 x 300 drawing
        const scaled = addRect({ x: 0, y: 0, width: 50, height: 30 })
        visualizer.svgElement.getScreenCTM = () => ({
            inverse: () => ({ multiply: matrix => matrix }),
        })
        scaled.getScreenCTM = () => ({ a: 10, b: 0, c: 0, d: 10, e: 0, f: 0 })

        button.click()
        click(scaled)

        expect(scaled.classList.contains('spotlight-focus')).toBe(false)
    })
})

test('does not leave an empty class attribute when saving', () => {
    const plain = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    plain.setAttribute('class', 'spotlight-focus')
    visualizer.svgElement.append(plain)

    const result = serializeSvg(visualizer.svgElement)

    expect(result).not.toContain('class=""')
    expect(plain.getAttribute('class')).toBe('spotlight-focus')
})