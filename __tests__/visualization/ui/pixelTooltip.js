/**
 * @jest-environment jsdom
 */
// visualizer.js reads page elements as soon as it loads, so it is replaced with
// the few exports these features use.
jest.mock('../../../visualization/ui/public/src/visualizer.js', () => ({
    get visualContainer() { return globalThis.document.getElementById('visual-container') },
    get wrapper() { return globalThis.document.getElementById('wrapper') },
    staticvis: false,
    debug: false,
    sourceType: jest.fn(),
    page: { mode: '', addTool: jest.fn(), addOption: jest.fn() },
    autosave: { save: jest.fn() }
}))

const visualizer = require('../../../visualization/ui/public/src/visualizer.js')
const {
    pixelTooltip,
    openRaster,
    pixelIndex,
    pixelCoordinates,
    formatPixelInfo,
    imageFraction,
    handlePointerMove,
    setRasterForTesting
} = require('../../../visualization/ui/public/src/features/pixelTooltip.js')
const { TileSource } = require('../../../visualization/ui/public/src/raster/tileRenderer.js')
const { selectElements } = require('../../../visualization/ui/public/src/features/selectElements.js')

const geographic = { origin: [-120, 45], resolution: [0.5, -0.5], epsg: 4326, geographic: true, pixelIsPoint: false }
const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

beforeEach(() => {
    document.body.innerHTML = `
        <div id="wrapper" class="editor">
            <div id="visual-container">
                <svg data-raster="http://localhost:8000/42/raster?v=1"><foreignObject id="fo"><img id="img" src="http://localhost:8000/42/photo"></foreignObject></svg>
            </div>
            <div id="tooltip-container" hidden>
                <div id="tooltip-setting"></div>
                <p id="tooltip-detail" hidden></p>
                <div id="groupTooltip"></div>
            </div>
        </div>`
    setRasterForTesting(null)
    jest.clearAllMocks()
    visualizer.sourceType.mockReturnValue('tiff')
})

// jsdom has no SVG geometry, so the foreignObject's transform and size are faked.
function fakeForeignObject(inverse = identity, box = { x: 0, y: 0, width: 100, height: 50 }) {
    const fo = document.getElementById('fo')
    fo.getScreenCTM = () => ({ inverse: () => inverse })
    for (const key of ['x', 'y', 'width', 'height']) {
        Object.defineProperty(fo, key, { value: { baseVal: { value: box[key] } }, configurable: true })
    }
    return fo
}

// A raster whose tiles are already in memory (or arrive when asked for).
function fakeRaster(index, values, { loaded = true } = {}) {
    let ready = loaded
    return {
        toLatLon: null,
        imageFo: document.getElementById('fo'),
        source: {
            index,
            valuesAt: jest.fn((col, row) => ready ? values(col, row) : null),
            ensurePixel: jest.fn(async () => { ready = true })
        }
    }
}

const detail = () => document.getElementById('tooltip-detail').textContent

describe('pixelIndex', () => {
    test('maps fractions of the image to pixels, including the last row and column', () => {
        expect(pixelIndex(0, 0, 4, 2)).toEqual({ col: 0, row: 0 })
        expect(pixelIndex(0.999, 0.999, 4, 2)).toEqual({ col: 3, row: 1 })
    })

    test('returns null outside the image', () => {
        expect(pixelIndex(-0.01, 0.5, 4, 2)).toBeNull()
        expect(pixelIndex(0.5, 1, 4, 2)).toBeNull()
        expect(pixelIndex(NaN, 0.5, 4, 2)).toBeNull()
    })
})

describe('pixelCoordinates', () => {
    test('uses the pixel centre for PixelIsArea and the tiepoint for PixelIsPoint', () => {
        expect(pixelCoordinates(geographic, 0, 0)).toEqual({ x: -119.75, y: 44.75 })
        expect(pixelCoordinates({ ...geographic, pixelIsPoint: true }, 2, 1)).toEqual({ x: -119, y: 44.5 })
        expect(pixelCoordinates(null, 0, 0)).toBeNull()
    })
})

describe('formatPixelInfo', () => {
    test('shows a value with latitude and longitude', () => {
        const meta = { nodata: null, geo: geographic }
        const toLatLon = (x, y) => ({ lat: y, lon: x })

        expect(formatPixelInfo(meta, [1342.5], 0, 0, toLatLon)).toEqual(['Value: 1342.5', 'Lat: 44.750000, Lon: -119.750000'])
    })

    test('shows projected X/Y with the EPSG code when it cannot convert', () => {
        const geo = { origin: [500000, 4000000], resolution: [30, -30], epsg: 32610, geographic: false, pixelIsPoint: false }

        expect(formatPixelInfo({ nodata: null, geo }, [3], 0, 0)).toEqual(['Value: 3', 'X: 500015, Y: 3999985 (EPSG:32610)'])
    })

    test('lists every band and omits coordinates without georeferencing', () => {
        expect(formatPixelInfo({ nodata: null, geo: null }, [0.1, 2], 0, 0)).toEqual(['Band 1: 0.1', 'Band 2: 2'])
    })

    test('returns null for nodata and NaN pixels', () => {
        expect(formatPixelInfo({ nodata: 32767, geo: null }, [32767], 0, 0)).toBeNull()
        expect(formatPixelInfo({ nodata: null, geo: null }, [NaN], 0, 0)).toBeNull()
    })
})

describe('imageFraction', () => {
    test('undoes zoom and pan', () => {
        const fo = fakeForeignObject({ a: 0.5, b: 0, c: 0, d: 0.5, e: -5, f: -5 })

        expect(imageFraction(fo, 110, 60)).toEqual({ u: 0.5, v: 0.5 })
    })

    test('returns null when the element is not rendered', () => {
        const fo = document.getElementById('fo')
        fo.getScreenCTM = () => null

        expect(imageFraction(fo, 0, 0)).toBeNull()
    })
})

describe('handlePointerMove', () => {
    const index = { width: 2, height: 1, nodata: 0, geo: null }

    test('shows the hovered pixel at full resolution', () => {
        fakeForeignObject()
        const raster = fakeRaster(index, col => [col === 1 ? 9 : 5])
        setRasterForTesting(raster)

        handlePointerMove({ target: document.getElementById('img'), clientX: 75, clientY: 10 })

        expect(detail()).toBe('Value: 9')
        expect(raster.source.valuesAt).toHaveBeenCalledWith(1, 0)
    })

    test('shows Loading… until the tile arrives, then the value', async () => {
        fakeForeignObject()
        const raster = fakeRaster(index, () => [7], { loaded: false })
        setRasterForTesting(raster)

        handlePointerMove({ target: document.getElementById('img'), clientX: 10, clientY: 10 })
        expect(detail()).toBe('Loading…')
        await Promise.resolve()
        await Promise.resolve()

        expect(raster.source.ensurePixel).toHaveBeenCalledWith(0, 0)
        expect(detail()).toBe('Value: 7')
    })

    test('ignores a tile that arrives after the mouse has moved on', async () => {
        fakeForeignObject()
        const raster = fakeRaster(index, col => [col === 0 ? 7 : 8], { loaded: false })
        setRasterForTesting(raster)

        handlePointerMove({ target: document.getElementById('img'), clientX: 10, clientY: 10 })
        raster.source.valuesAt.mockImplementation(col => col === 1 ? [8] : null)
        handlePointerMove({ target: document.getElementById('img'), clientX: 75, clientY: 10 })
        await Promise.resolve()
        await Promise.resolve()

        expect(detail()).toBe('Value: 8')
    })

    test('does nothing more while the mouse stays on the same pixel', () => {
        fakeForeignObject()
        const raster = fakeRaster(index, () => [5])
        setRasterForTesting(raster)

        handlePointerMove({ target: document.getElementById('img'), clientX: 10, clientY: 10 })
        handlePointerMove({ target: document.getElementById('img'), clientX: 12, clientY: 11 })

        expect(raster.source.valuesAt).toHaveBeenCalledTimes(1)
    })

    test('says when the hovered pixel has no data', () => {
        fakeForeignObject()
        setRasterForTesting(fakeRaster(index, () => [0]))

        handlePointerMove({ target: document.getElementById('img'), clientX: 1, clientY: 1 })

        expect(detail()).toBe('No data')
    })

    test('still reads the pixel under a mark drawn on top of the image', () => {
        fakeForeignObject()
        const mark = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
        document.querySelector('#visual-container svg').appendChild(mark)
        setRasterForTesting(fakeRaster(index, () => [5]))

        handlePointerMove({ target: mark, clientX: 10, clientY: 10 })

        expect(detail()).toBe('Value: 5')
    })

    test('ignores movement outside the image or before the raster loads', () => {
        fakeForeignObject()
        handlePointerMove({ target: document.getElementById('img'), clientX: 1, clientY: 1 })
        setRasterForTesting(fakeRaster(index, () => [4]))
        handlePointerMove({ target: document.getElementById('img'), clientX: 500, clientY: 1 })

        expect(detail()).toBe('')
    })
})

describe('openRaster', () => {
    test('opens the tiles, converts coordinates and attaches a renderer', async () => {
        const source = { index: { geo: geographic } }
        const attach = jest.fn().mockReturnThis()
        const Renderer = jest.fn(function() { this.attach = attach })
        const opened = await openRaster('http://h/42/raster', null, null, {
            open: async () => source,
            convert: async () => 'toLatLon',
            Renderer
        })

        expect(opened.source).toBe(source)
        expect(opened.toLatLon).toBe('toLatLon')
        expect(opened.imageFo).toBeNull()
        expect(attach).toHaveBeenCalled()
    })

    test('falls back to X/Y when coordinates cannot be converted', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        const Renderer = jest.fn(function() { this.attach = () => this })
        const opened = await openRaster('u', null, null, {
            open: async () => ({ index: {} }),
            convert: async () => { throw new Error('proj4 failed to load') },
            Renderer
        })

        expect(opened.toLatLon).toBeNull()
        error.mockRestore()
    })
})

describe('pixelTooltip decorator', () => {
    const base = { onLoadSvg: jest.fn(), onFirstLoadSvg: jest.fn() }
    afterEach(() => jest.restoreAllMocks())

    test('swaps the detail settings for the pixel readout and opens the raster', async () => {
        const open = jest.spyOn(TileSource, 'open').mockRejectedValue(new Error('offline'))
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})

        pixelTooltip(base).onLoadSvg()

        expect(open).toHaveBeenCalledWith('http://localhost:8000/42/raster?v=1')
        expect(document.getElementById('tooltip-container').hidden).toBe(false)
        expect(document.getElementById('tooltip-setting').hidden).toBe(true)
        expect(document.getElementById('groupTooltip').hidden).toBe(true)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(detail()).toBe('Pixel values could not be loaded')
        expect(error).toHaveBeenCalled()
    })

    test('explains when an image has no tiles', () => {
        document.querySelector('svg').removeAttribute('data-raster')

        pixelTooltip(base).onLoadSvg()

        expect(detail()).toBe('Pixel values are not available for this image')
    })

    test('detaches the previous renderer when the SVG reloads', () => {
        const detach = jest.fn()
        setRasterForTesting({ renderer: { detach } })
        visualizer.sourceType.mockReturnValue(null)

        pixelTooltip(base).onLoadSvg()

        expect(detach).toHaveBeenCalled()
        expect(document.getElementById('tooltip-container').hidden).toBe(true)
    })
})

describe('selectElements editing tools', () => {
    test('are not added for a TIFF', () => {
        selectElements({ onFirstLoadSvg: jest.fn() }).onFirstLoadSvg()

        expect(visualizer.page.addTool).not.toHaveBeenCalled()
        expect(visualizer.page.addOption).not.toHaveBeenCalled()
    })
})
