/**
 * @jest-environment jsdom
 */
const {
    LRUCache,
    chooseLevel,
    visibleTileRange,
    rowRuns,
    TileSource,
    computeView,
    snapToDevicePixels,
    growRange,
    TileRenderer
} = require('../../../visualization/ui/public/src/raster/tileRenderer.js')
const { serializeSvg } = require('../../../visualization/ui/public/src/svgSerialize.js')

// A 4x4 image in 2x2 tiles, plus one 2x2 overview level. Values are their own
// pixel index, so each tile's contents are easy to predict.
const TS = 2
function makeIndex() {
    return {
        width: 4, height: 4, bandCount: 1, dtype: 'Uint8', nodata: null, min: 0, max: 15, tileSize: TS,
        geo: null,
        levels: [
            { level: 0, step: 1, width: 4, height: 4, cols: 2, rows: 2, file: 'level-0.bin', tiles: [[0, 4], [4, 4], [8, 4], [12, 4]] },
            { level: 1, step: 2, width: 2, height: 2, cols: 1, rows: 1, file: 'level-1.bin', tiles: [[0, 4]] }
        ]
    }
}
const files = {
    'level-0.bin': new Uint8Array([0, 1, 4, 5, 2, 3, 6, 7, 8, 9, 12, 13, 10, 11, 14, 15]),
    'level-1.bin': new Uint8Array([0, 2, 8, 10])
}

// Answers Range requests from `files`; the identity decode keeps tests free of compression.
function fakeFetch({ ignoreRange = false } = {}) {
    return jest.fn(async (url, options = {}) => {
        const name = url.split('/').pop().split('?')[0]
        const bytes = files[name]
        const range = options.headers && options.headers.Range
        if (!range || ignoreRange) return { ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer }
        const [start, end] = range.replace('bytes=', '').split('-').map(Number)
        return { ok: true, status: 206, arrayBuffer: async () => bytes.slice(start, end + 1).buffer }
    })
}
const decode = async bytes => new Uint8Array(bytes)

function source(options = {}) {
    return new TileSource('http://host/42/raster?v=7', makeIndex(), { fetchImpl: fakeFetch(options), decode })
}

describe('LRUCache', () => {
    test('evicts the least recently used entry once over its size', () => {
        const evicted = []
        const cache = new LRUCache(10, v => v.length, v => evicted.push(v))
        cache.set('a', 'aaaa')
        cache.set('b', 'bbbb')
        cache.get('a')
        cache.set('c', 'cccc')

        expect(evicted).toEqual(['bbbb'])
        expect(cache.get('a')).toBe('aaaa')
        expect(cache.get('b')).toBeUndefined()
    })

    test('replaces an existing key and clears everything', () => {
        const evicted = []
        const cache = new LRUCache(100, v => v.length, v => evicted.push(v))
        cache.set('a', 'x')
        cache.set('a', 'yy')
        cache.clear()

        expect(evicted).toEqual(['x', 'yy'])
        expect(cache.bytes).toBe(0)
    })
})

describe('chooseLevel', () => {
    test('uses full resolution when zoomed in past one image pixel per screen pixel', () => {
        expect(chooseLevel(0.25, 8)).toBe(0)
        expect(chooseLevel(1, 8)).toBe(0)
    })

    test('uses coarser levels when zoomed out, up to the last level', () => {
        expect(chooseLevel(2, 8)).toBe(1)
        expect(chooseLevel(47.9, 8)).toBe(5)
        expect(chooseLevel(10000, 8)).toBe(7)
    })
})

describe('visibleTileRange', () => {
    const level = { step: 2, cols: 10, rows: 8 }

    test('covers every tile that overlaps the rectangle', () => {
        expect(visibleTileRange(level, 256, { x0: 600, y0: 0, x1: 1100, y1: 513 })).toEqual({ c0: 1, c1: 2, r0: 0, r1: 1 })
    })

    test('clamps to the image and returns null when outside it', () => {
        expect(visibleTileRange(level, 256, { x0: -50, y0: -50, x1: 1e6, y1: 1e6 })).toEqual({ c0: 0, c1: 9, r0: 0, r1: 7 })
        expect(visibleTileRange(level, 256, { x0: 1e6, y0: 0, x1: 2e6, y1: 10 })).toBeNull()
    })
})

describe('rowRuns', () => {
    test('groups neighbouring wanted tiles into one byte range each', () => {
        const level = makeIndex().levels[0]
        const runs = rowRuns({ ...level, cols: 3, tiles: [[0, 4], [4, 5], [9, 2]] }, 0, 0, 2, index => index !== 1)

        expect(runs).toEqual([
            { start: 0, end: 3, tiles: [{ index: 0, offset: 0, length: 4 }] },
            { start: 9, end: 10, tiles: [{ index: 2, offset: 9, length: 2 }] }
        ])
    })
})

describe('TileSource', () => {
    test('loads a row with one range request and reads pixel values', async () => {
        const tiles = source()
        await tiles.loadRow(0, 1, 0, 1)

        expect(tiles.fetchImpl).toHaveBeenCalledTimes(1)
        expect(tiles.fetchImpl.mock.calls[0]).toEqual(['http://host/42/raster/level-0.bin?v=7', { headers: { Range: 'bytes=8-15' } }])
        expect(tiles.valuesAt(3, 2)).toEqual([11])
        expect(tiles.valuesAt(0, 0)).toBeNull()
    })

    test('does not refetch cached or loading tiles', async () => {
        const tiles = source()
        await Promise.all([tiles.ensurePixel(0, 0), tiles.ensurePixel(1, 1)])
        await tiles.ensurePixel(0, 1)

        expect(tiles.fetchImpl).toHaveBeenCalledTimes(1)
        expect(tiles.valuesAt(1, 1)).toEqual([5])
    })

    test('copes with a server that ignores Range', async () => {
        const tiles = source({ ignoreRange: true })
        await tiles.loadRow(0, 0, 1, 1)

        expect(tiles.valuesAt(2, 1)).toEqual([6])
    })

    test('reports failed tile requests', async () => {
        const tiles = new TileSource('http://host/42/raster', makeIndex(), { fetchImpl: async () => ({ ok: false, status: 404 }), decode })

        await expect(tiles.loadRow(0, 0, 0, 0)).rejects.toThrow('Tile request failed (404)')
    })

    test('opens a raster from its index', async () => {
        const fetchImpl = jest.fn(async () => ({ ok: true, json: async () => makeIndex() }))
        const opened = await TileSource.open('http://host/42/raster?v=7', { fetchImpl })

        expect(fetchImpl).toHaveBeenCalledWith('http://host/42/raster/index.json?v=7')
        expect(opened.index.width).toBe(4)
        await expect(TileSource.open('http://host/1/raster', { fetchImpl: async () => ({ ok: false, status: 404 }) }))
            .rejects.toThrow('TIFF index request failed (404)')
    })
})

// jsdom has no SVG geometry, so the foreignObject's transform and size are faked.
function setupSvg(inverse = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, ctm = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) {
    document.body.innerHTML = `
        <div id="visual-container">
            <svg data-source-type="tiff"><foreignObject id="fo"><img src="http://host/42/photo"></foreignObject><circle class="mark"></circle></svg>
        </div>`
    const container = document.getElementById('visual-container')
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 100 })
    const fo = document.getElementById('fo')
    fo.getScreenCTM = () => ({ ...ctm, inverse: () => inverse })
    const box = { x: 0, y: 0, width: 40, height: 40 }
    for (const key of Object.keys(box)) Object.defineProperty(fo, key, { value: { baseVal: { value: box[key] } } })
    return { svg: container.querySelector('svg'), fo, container }
}

// Moves the fake screen transform, as a pan would.
function panTo(fo, e, f = 0) {
    fo.getScreenCTM = () => ({ a: 1, b: 0, c: 0, d: 1, e, f, inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: -e, f: -f }) })
}

describe('computeView', () => {
    test('clips the screen to the image and measures scale', () => {
        const { fo } = setupSvg({ a: 0.5, b: 0, c: 0, d: 0.5, e: 0, f: 0 }, { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 })
        const view = computeView(fo, { left: 10, top: 20, right: 1000, bottom: 1000 }, { width: 4 }, 2)

        expect(view).toMatchObject({ box: { x: 5, y: 10, width: 35, height: 30 }, origin: { x: 0, y: 0 }, scale: 4, imagePerUnit: 0.1 })
    })

    test('returns null when the image is off screen or not rendered', () => {
        const { fo } = setupSvg({ a: 1, b: 0, c: 0, d: 1, e: 500, f: 0 })

        expect(computeView(fo, { left: 0, top: 0, right: 100, bottom: 100 }, { width: 4 })).toBeNull()
        fo.getScreenCTM = () => null
        expect(computeView(fo, { left: 0, top: 0, right: 100, bottom: 100 }, { width: 4 })).toBeNull()
    })
})

describe('snapToDevicePixels', () => {
    test('grows the box out to whole device pixels', () => {
        const snapped = snapToDevicePixels({ x: 0, y: 0, width: 10.2, height: 5 }, { a: 1, b: 0, c: 0, d: 1, e: 0.3, f: 0 })

        expect(snapped.width).toBe(11)
        expect(snapped.height).toBe(5)
        expect(snapped.box.x).toBeCloseTo(-0.3)
        expect(snapped.box.width).toBeCloseTo(11)
    })

    test('counts device pixels on high-density screens', () => {
        const snapped = snapToDevicePixels({ x: 1, y: 1, width: 4, height: 4 }, { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }, 2)

        expect([snapped.width, snapped.height]).toEqual([16, 16])
        expect(snapped.box).toEqual({ x: 1, y: 1, width: 4, height: 4 })
    })

    test('leaves rotated images alone', () => {
        expect(snapToDevicePixels({ x: 0, y: 0, width: 4, height: 4 }, { a: 0, b: 1, c: -1, d: 0, e: 0, f: 0 })).toBeNull()
    })
})

describe('growRange', () => {
    test('adds a ring of tiles, kept inside the level', () => {
        expect(growRange({ c0: 0, c1: 2, r0: 3, r1: 3 }, { cols: 4, rows: 4 }, 1)).toEqual({ c0: 0, c1: 3, r0: 2, r1: 3 })
    })
})

describe('TileRenderer', () => {
    let drawn
    beforeEach(() => {
        drawn = []
        global.ImageData = global.ImageData || class { constructor(data, width, height) { Object.assign(this, { data, width, height }) } }
        HTMLCanvasElement.prototype.getContext = function() {
            const canvas = this
            return { clearRect() {}, drawImage: (...args) => drawn.push({ canvas, args }) }
        }
        window.requestAnimationFrame = callback => setTimeout(callback, 0)
    })

    function renderer(tiles = source()) {
        const { svg, fo, container } = setupSvg()
        const made = []
        const r = new TileRenderer({
            svg, imageFo: fo, container, source: tiles,
            makeTileImage: image => { made.push(image); return { width: image.width, height: image.height } }
        })
        return { r, svg, fo, tiles, made }
    }

    const onScreen = r => drawn.filter(d => d.canvas === r.canvas)

    test('adds a tile layer after the image that is left out of saved SVG', () => {
        const { r, svg } = renderer()
        r.attach()

        const layer = svg.querySelector('[data-transient]')
        expect(layer.previousElementSibling.id).toBe('fo')
        expect(layer.nextElementSibling.classList.contains('mark')).toBe(true)
        expect(layer.getAttribute('pointer-events')).toBe('none')
        expect(serializeSvg(svg)).not.toContain('data-transient')
        r.detach()
        expect(svg.querySelector('[data-transient]')).toBeNull()
    })

    test('loads the visible full-resolution tiles and the next level, then draws only full resolution', async () => {
        const { r, tiles } = renderer()
        r.attach()
        await r.draw()

        // 40 units on screen hold 4 image pixels, so level 0 is used and all 4 tiles are visible.
        expect(tiles.fetchImpl.mock.calls.map(c => [c[0].split('/').pop(), c[1].headers.Range])).toEqual([
            ['level-0.bin?v=7', 'bytes=0-7'], ['level-0.bin?v=7', 'bytes=8-15'], ['level-1.bin?v=7', 'bytes=0-3']
        ])
        drawn = []
        r.paint()
        expect(onScreen(r)).toHaveLength(4)
        expect(onScreen(r)[3].args.slice(1)).toEqual([0, 0, 2, 2, 20, 20, 20, 20])
        expect([r.canvas.width, r.canvas.height]).toEqual([40, 40])
        // Sized in whole canvas pixels and moved into place by a transform,
        // because browsers round a foreignObject's own size and position.
        expect(['x', 'y', 'width', 'height'].map(a => r.layer.getAttribute(a))).toEqual(['0', '0', '40', '40'])
        expect(r.layer.getAttribute('transform')).toBe('translate(0 0) scale(1 1)')
        r.detach()
    })

    test('uses the overview level when zoomed out and copies the image rotation', async () => {
        const { r, fo, tiles } = renderer()
        fo.setAttribute('transform', 'rotate(90, 20, 20)')
        fo.getScreenCTM = () => ({ a: 0.05, b: 0, c: 0, d: 0.05, e: 0, f: 0, inverse: () => ({ a: 20, b: 0, c: 0, d: 20, e: 0, f: 0 }) })
        r.attach()
        await r.draw()

        expect(tiles.fetchImpl.mock.calls.map(c => c[0])).toEqual(['http://host/42/raster/level-1.bin?v=7'])
        expect(r.layer.getAttribute('transform')).toBe('rotate(90, 20, 20) translate(0 0) scale(20 20)')
        r.detach()
    })

    test('hides the layer when the image is off screen', async () => {
        const { r, fo } = renderer()
        fo.getScreenCTM = () => null
        r.attach()
        await r.draw()

        expect(r.layer.getAttribute('width')).toBe('0')
        r.detach()
    })

    test('reuses tile images when redrawing', async () => {
        const { r, made } = renderer()
        r.attach()
        await r.draw()
        await r.draw()

        expect(made).toHaveLength(4)
        r.detach()
    })

    test('moves the tiles in the same frame as a pan, before any animation frame', async () => {
        const { r, svg, fo } = renderer()
        r.attach()
        await r.draw()
        window.requestAnimationFrame = () => { throw new Error('a pan must not wait for a frame') }

        panTo(fo, -10)
        drawn = []
        svg.setAttribute('viewBox', '10 0 40 40')
        await Promise.resolve()

        expect(r.layer.getAttribute('transform')).toMatch(/^translate\(10 0\)/)
        expect(onScreen(r)).toHaveLength(4)
        r.detach()
    })

    test('lines the canvas up with whole screen pixels', async () => {
        const { r, fo } = renderer()
        panTo(fo, 0.4)
        r.attach()
        await r.draw()

        const [x] = r.layer.getAttribute('transform').match(/translate\(([-\d.e]+)/).slice(1).map(Number)
        expect(x).toBeCloseTo(-0.4)
        expect(r.canvas.width).toBe(41)
        r.detach()
    })

    test('draws a loaded coarser level, centred on its pixels, while full resolution loads', async () => {
        const tiles = source()
        await tiles.loadRow(1, 0, 0, 0)
        const loaded = tiles.fetchImpl
        tiles.fetchImpl = jest.fn((url, options) => url.includes('level-0') ? new Promise(() => {}) : loaded(url, options))
        const { r } = renderer(tiles)
        r.attach()

        // One level-1 pixel covers 2 image pixels (20 units) and is shifted
        // back half an image pixel (5 units), so it is centred on its source.
        expect(onScreen(r).map(d => d.args.slice(1))).toEqual([[0, 0, 2, 2, -5, -5, 40, 40]])
        r.detach()
    })

    test('rounds tile edges to whole canvas pixels so neighbours meet', async () => {
        const { r, fo } = renderer()
        // 1.3 device pixels per unit: tiles 26 units wide end at 26 * 1.3 = 33.8 pixels.
        fo.getScreenCTM = () => ({ a: 1.3, b: 0, c: 0, d: 1.3, e: 0, f: 0, inverse: () => ({ a: 1 / 1.3, b: 0, c: 0, d: 1 / 1.3, e: 0, f: 0 }) })
        r.attach()
        await r.draw()
        drawn = []
        r.paint()

        const [first, second] = onScreen(r).map(d => d.args.slice(5))
        expect(first.every(Number.isInteger) && second.every(Number.isInteger)).toBe(true)
        expect(first[0] + first[2]).toBe(second[0])
        r.detach()
    })

    test('redraws when the view box changes', async () => {
        const { r, svg } = renderer()
        r.attach()
        const draw = jest.spyOn(r, 'draw').mockResolvedValue()
        await new Promise(resolve => setTimeout(resolve, 5))
        draw.mockClear()

        svg.setAttribute('viewBox', '0 0 10 10')
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(draw).toHaveBeenCalled()
        r.detach()
    })

    test('does not redraw because of its own canvas resizing', async () => {
        const { r } = renderer()
        r.attach()
        const draw = jest.spyOn(r, 'draw').mockResolvedValue()
        await new Promise(resolve => setTimeout(resolve, 5))
        draw.mockClear()

        r.canvas.width = 123
        r.layer.setAttribute('height', '7')
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(draw).not.toHaveBeenCalled()
        r.detach()
    })

    test('stops drawing once detached', async () => {
        const { r } = renderer()
        r.attach()
        r.detach()
        drawn = []

        expect(r.paint()).toBeNull()
        expect(drawn).toHaveLength(0)
    })
})
