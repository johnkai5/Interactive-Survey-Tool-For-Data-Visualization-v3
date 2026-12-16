/**
 * @jest-environment jsdom
 */

jest.mock('../../../visualization/ui/public/src/visualizer.js', () => ({
    wrapper: globalThis.document.createElement('div'),
    visualContainer: globalThis.document.createElement('div'),
    svgElement: null,
    staticvis: false,
    sourceType: jest.fn(() => null),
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

    visualizer.wrapper.addEventListener('mousedown', pan)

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