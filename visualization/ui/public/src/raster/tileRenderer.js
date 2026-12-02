// Draws a TIFF tile pyramid (see rasterFormat.js) so that only what is on
// screen is downloaded and drawn, at the coarsest level that still has at
// least one stored pixel per screen pixel. Canvas memory therefore tracks the
// screen size, not the TIFF size.
import { rafThrottle } from '../features/elementEvents.js'
import { decompressTile, renderRGBA, tileBands, typedArrayFor } from './rasterFormat.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const XHTML_NS = 'http://www.w3.org/1999/xhtml'
const MAX_CANVAS_SIDE = 8192

/** Least-recently-used cache bounded by total size in bytes. */
export class LRUCache {
    constructor(maxBytes, sizeOf, onEvict = () => {}) {
        this.maxBytes = maxBytes
        this.sizeOf = sizeOf
        this.onEvict = onEvict
        this.entries = new Map()
        this.bytes = 0
    }

    /** Whether `key` is cached, without counting as a use. */
    has(key) {
        return this.entries.has(key)
    }

    get(key) {
        if (!this.entries.has(key)) return undefined
        const value = this.entries.get(key)
        this.entries.delete(key)
        this.entries.set(key, value)
        return value
    }

    set(key, value) {
        if (this.entries.has(key)) this.delete(key)
        this.entries.set(key, value)
        this.bytes += this.sizeOf(value)
        while (this.bytes > this.maxBytes && this.entries.size > 1) {
            const oldest = this.entries.keys().next().value
            this.delete(oldest)
        }
    }

    delete(key) {
        const value = this.entries.get(key)
        this.entries.delete(key)
        this.bytes -= this.sizeOf(value)
        this.onEvict(value)
    }

    clear() {
        for (const key of [...this.entries.keys()]) this.delete(key)
    }
}

/**
 * Picks the coarsest level whose stored pixels are no bigger than a screen
 * pixel. `ratio` is full-resolution image pixels per device pixel.
 */
export function chooseLevel(ratio, levelCount) {
    if (!(ratio > 1)) return 0
    return Math.min(levelCount - 1, Math.floor(Math.log2(ratio)))
}

/** Tiles of `level` that overlap `rect` (full-resolution image pixels), or null. */
export function visibleTileRange(level, tileSize, rect) {
    const span = tileSize * level.step
    const c0 = Math.max(0, Math.floor(rect.x0 / span))
    const r0 = Math.max(0, Math.floor(rect.y0 / span))
    const c1 = Math.min(level.cols - 1, Math.ceil(rect.x1 / span) - 1)
    const r1 = Math.min(level.rows - 1, Math.ceil(rect.y1 / span) - 1)
    if (c1 < c0 || r1 < r0) return null
    return { c0, c1, r0, r1 }
}

/**
 * Groups the wanted tiles of one row into runs of neighbours, so each run is
 * a single HTTP Range request (tiles in a row are stored back to back).
 */
export function rowRuns(level, row, c0, c1, wanted = () => true) {
    const runs = []
    let run = null
    for (let col = c0; col <= c1; col++) {
        const index = row * level.cols + col
        if (!wanted(index)) {
            run = null
            continue
        }
        const [offset, length] = level.tiles[index]
        if (!run) {
            run = { start: offset, end: offset + length - 1, tiles: [] }
            runs.push(run)
        }
        run.end = offset + length - 1
        run.tiles.push({ index, offset, length })
    }
    return runs
}

const defaultFetch = (...args) => fetch(...args)

export function tileKey(level, index) {
    return `${level}/${index}`
}

/** Fetches and caches decoded tiles. Shared by the renderer and the tooltip. */
export class TileSource {
    constructor(rasterUrl, index, {
        fetchImpl = defaultFetch,
        decode = decompressTile,
        maxBytes = 32 * 1024 * 1024
    } = {}) {
        this.rasterUrl = rasterUrl
        this.index = index
        this.fetchImpl = fetchImpl
        this.decode = decode
        this.cache = new LRUCache(maxBytes, values => values.byteLength)
        this.pending = new Map()
    }

    static async open(rasterUrl, options = {}) {
        const fetchImpl = options.fetchImpl || defaultFetch
        const response = await fetchImpl(TileSource.fileUrl(rasterUrl, 'index.json'))
        if (!response.ok) throw new Error(`TIFF index request failed (${response.status})`)
        return new TileSource(rasterUrl, await response.json(), options)
    }

    static fileUrl(rasterUrl, file) {
        const [base, query] = rasterUrl.split('?')
        return `${base}/${file}${query ? `?${query}` : ''}`
    }

    tile(level, index) {
        return this.cache.get(tileKey(level, index))
    }

    /** Loads tiles c0..c1 of a row that are not cached or already loading. */
    loadRow(levelIndex, row, c0, c1) {
        const level = this.index.levels[levelIndex]
        const waits = []
        const runs = rowRuns(level, row, c0, c1, index => {
            const key = tileKey(levelIndex, index)
            if (this.pending.has(key)) waits.push(this.pending.get(key))
            return !this.cache.get(key) && !this.pending.has(key)
        })
        for (const run of runs) {
            const loading = this.fetchRun(levelIndex, level, run)
            for (const tile of run.tiles) {
                const key = tileKey(levelIndex, tile.index)
                const promise = loading.finally(() => this.pending.delete(key))
                this.pending.set(key, promise)
                waits.push(promise)
            }
        }
        return Promise.all(waits)
    }

    async fetchRun(levelIndex, level, run) {
        const response = await this.fetchImpl(TileSource.fileUrl(this.rasterUrl, level.file), {
            headers: { Range: `bytes=${run.start}-${run.end}` }
        })
        if (!response.ok) throw new Error(`Tile request failed (${response.status})`)
        let bytes = new Uint8Array(await response.arrayBuffer())
        // A server that ignores Range answers 200 with the whole file.
        if (response.status === 200) bytes = bytes.subarray(run.start, run.end + 1)
        await Promise.all(run.tiles.map(async tile => {
            const start = tile.offset - run.start
            const values = await this.decode(bytes.subarray(start, start + tile.length), this.index.dtype)
            this.cache.set(tileKey(levelIndex, tile.index), values)
        }))
    }

    tileIndexAt(col, row) {
        const ts = this.index.tileSize
        return Math.floor(row / ts) * this.index.levels[0].cols + Math.floor(col / ts)
    }

    /** Full-resolution values of every band at a pixel, or null if its tile is not loaded. */
    valuesAt(col, row) {
        const values = this.tile(0, this.tileIndexAt(col, row))
        if (!values) return null
        const ts = this.index.tileSize
        const local = (row % ts) * ts + (col % ts)
        const result = []
        for (let b = 0; b < this.index.bandCount; b++) result.push(values[b * ts * ts + local])
        return result
    }

    ensurePixel(col, row) {
        const ts = this.index.tileSize
        const tileCol = Math.floor(col / ts)
        return this.loadRow(0, Math.floor(row / ts), tileCol, tileCol)
    }
}

/**
 * Maps screen points into a foreignObject's own coordinates and reads its box.
 * The screen transform already includes zoom, pan and rotation. Null when the
 * element is not rendered.
 */
export function foreignObjectFrame(fo) {
    const ctm = fo.getScreenCTM()
    if (!ctm) return null
    const { a, b, c, d, e, f } = ctm.inverse()
    return {
        ctm,
        toLocal: (x, y) => [a * x + c * y + e, b * x + d * y + f],
        x: fo.x.baseVal.value,
        y: fo.y.baseVal.value,
        width: fo.width.baseVal.value,
        height: fo.height.baseVal.value
    }
}

/**
 * Works out what part of the image is on screen. Returns the visible box in
 * the image foreignObject's own coordinates, its screen transform, device
 * pixels per unit, and image pixels per unit; or null when nothing is visible.
 */
export function computeView(imageFo, viewport, meta, devicePixelRatio = 1) {
    const frame = foreignObjectFrame(imageFo)
    if (!frame) return null
    const { ctm, toLocal, x: fx, y: fy, width: fw, height: fh } = frame
    const corners = [
        toLocal(viewport.left, viewport.top), toLocal(viewport.right, viewport.top),
        toLocal(viewport.left, viewport.bottom), toLocal(viewport.right, viewport.bottom)
    ]
    const x0 = Math.max(fx, Math.min(...corners.map(p => p[0])))
    const y0 = Math.max(fy, Math.min(...corners.map(p => p[1])))
    const x1 = Math.min(fx + fw, Math.max(...corners.map(p => p[0])))
    const y1 = Math.min(fy + fh, Math.max(...corners.map(p => p[1])))
    if (!(x1 > x0 && y1 > y0)) return null
    return {
        box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        origin: { x: fx, y: fy },
        ctm,
        scale: Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c)) * devicePixelRatio,
        imagePerUnit: meta.width / fw
    }
}

// Rounding slack, so a box edge that is already on a pixel stays there.
const SNAP_EPSILON = 1e-6

/**
 * Grows `box` to the nearest whole device pixels on screen, so each canvas
 * pixel lands on exactly one screen pixel. Without this the canvas sits at a
 * fractional offset that changes as the view pans, and its cells shimmer by a
 * pixel. Returns null when the image is rotated (except by 0 degrees), where
 * screen pixels do not line up with the image's axes.
 */
export function snapToDevicePixels(box, ctm, devicePixelRatio = 1) {
    if (Math.abs(ctm.b) > SNAP_EPSILON || Math.abs(ctm.c) > SNAP_EPSILON || !(ctm.a > 0) || !(ctm.d > 0)) return null
    const dpr = devicePixelRatio
    const left = Math.floor((ctm.a * box.x + ctm.e) * dpr + SNAP_EPSILON)
    const right = Math.ceil((ctm.a * (box.x + box.width) + ctm.e) * dpr - SNAP_EPSILON)
    const top = Math.floor((ctm.d * box.y + ctm.f) * dpr + SNAP_EPSILON)
    const bottom = Math.ceil((ctm.d * (box.y + box.height) + ctm.f) * dpr - SNAP_EPSILON)
    if (right <= left || bottom <= top) return null
    const x = (left / dpr - ctm.e) / ctm.a
    const y = (top / dpr - ctm.f) / ctm.d
    return {
        box: { x, y, width: (right / dpr - ctm.e) / ctm.a - x, height: (bottom / dpr - ctm.f) / ctm.d - y },
        width: right - left,
        height: bottom - top
    }
}

/** Expands a tile range by `ring` tiles on every side, within the level. */
export function growRange(range, level, ring) {
    return {
        c0: Math.max(0, range.c0 - ring),
        c1: Math.min(level.cols - 1, range.c1 + ring),
        r0: Math.max(0, range.r0 - ring),
        r1: Math.min(level.rows - 1, range.r1 + ring)
    }
}

// Coarser levels drawn underneath while the right level loads.
const FALLBACK_LEVELS = 3

function defaultTileImage(imageData) {
    const canvas = document.createElement('canvas')
    canvas.width = imageData.width
    canvas.height = imageData.height
    canvas.getContext('2d').putImageData(imageData, 0, 0)
    return canvas
}

export class TileRenderer {
    /**
     * `makeTileImage(imageData)` must return something drawImage accepts
     * synchronously (a canvas by default), so a redraw from cached tiles
     * finishes in the same frame as the zoom or pan that caused it.
     */
    constructor({ svg, imageFo, container, source, makeTileImage = defaultTileImage, imageBytes = 64 * 1024 * 1024 }) {
        this.svg = svg
        this.imageFo = imageFo
        this.container = container
        this.source = source
        this.meta = source.index
        this.makeTileImage = makeTileImage
        // A canvas's memory is released once its size is set to 0.
        this.images = new LRUCache(imageBytes, image => image.width * image.height * 4, image => { image.width = 0 })
        this.detached = false
        this.repaint = rafThrottle(() => this.paint())
    }

    attach() {
        // A separate foreignObject right after the image keeps marks and
        // regions drawn later on top, and is skipped when the SVG is saved.
        this.layer = document.createElementNS(SVG_NS, 'foreignObject')
        this.layer.setAttribute('data-transient', 'true')
        this.layer.setAttribute('pointer-events', 'none')
        this.canvas = document.createElementNS(XHTML_NS, 'canvas')
        // Crisp square cells when zoomed in past one data pixel per screen pixel.
        this.canvas.style.cssText = 'display:block;width:100%;height:100%;image-rendering:pixelated'
        this.layer.appendChild(this.canvas)
        this.imageFo.after(this.layer)

        // Zoom and pan change the viewBox; rotation changes a transform. The
        // redraw runs here, before the browser paints, so the tiles move in
        // the same frame as the view. Changes inside the layer are this
        // renderer's own drawing and are ignored.
        this.observer = new MutationObserver(mutations => {
            if (mutations.some(m => !this.layer.contains(m.target))) this.update()
        })
        this.observer.observe(this.svg, { attributes: true, subtree: true, attributeFilter: ['viewBox', 'transform', 'width', 'height'] })
        this.onResize = () => this.update()
        window.addEventListener('resize', this.onResize)
        this.update()
        return this
    }

    detach() {
        this.detached = true
        if (this.observer) this.observer.disconnect()
        if (this.onResize) window.removeEventListener('resize', this.onResize)
        if (this.layer) this.layer.remove()
        this.images.clear()
    }

    viewport() {
        const rect = this.container.getBoundingClientRect()
        return {
            left: Math.max(0, rect.left),
            top: Math.max(0, rect.top),
            right: Math.min(window.innerWidth, rect.right),
            bottom: Math.min(window.innerHeight, rect.bottom)
        }
    }

    update() {
        this.draw().catch(error => console.error('TIFF tiles could not be drawn:', error))
    }

    /** Draws the current view now, then loads missing tiles; resolves once they are drawn. */
    async draw() {
        const painted = this.paint()
        if (painted) await this.fill(painted)
    }

    /**
     * Draws the current view from tiles already in memory, synchronously.
     * Returns the level and image area it wanted, or null when nothing is visible.
     */
    paint() {
        if (this.detached) return null
        const dpr = window.devicePixelRatio || 1
        const view = computeView(this.imageFo, this.viewport(), this.meta, dpr)
        if (!view) {
            this.layer.setAttribute('width', '0')
            return null
        }

        let box = view.box
        let scale = Math.min(view.scale, MAX_CANVAS_SIDE / box.width, MAX_CANVAS_SIDE / box.height)
        let width = Math.max(1, Math.round(box.width * scale))
        let height = Math.max(1, Math.round(box.height * scale))
        const snapped = scale === view.scale && snapToDevicePixels(box, view.ctm, dpr)
        if (snapped) ({ box, width, height } = snapped)

        // Chrome rounds a foreignObject's x, y, width and height to whole
        // units of its own coordinates before scaling them up, so a layer
        // sized in image units is off by up to half a unit: tens of pixels
        // when zoomed in, changing as the view moves. The layer is therefore
        // sized in canvas pixels (always whole numbers) and moved into place
        // with a transform, which is not rounded.
        const transform = this.imageFo.getAttribute('transform')
        const place = `translate(${box.x} ${box.y}) scale(${box.width / width} ${box.height / height})`
        this.layer.setAttribute('transform', transform ? `${transform} ${place}` : place)
        this.layer.setAttribute('x', 0)
        this.layer.setAttribute('y', 0)
        this.layer.setAttribute('width', width)
        this.layer.setAttribute('height', height)
        const ctx = this.canvas.getContext('2d')
        if (this.canvas.width !== width || this.canvas.height !== height) {
            this.canvas.width = width
            this.canvas.height = height
        } else {
            ctx.clearRect(0, 0, width, height)
        }
        ctx.imageSmoothingEnabled = false

        const frame = { origin: view.origin, box, imagePerUnit: view.imagePerUnit, scaleX: width / box.width, scaleY: height / box.height }
        const rect = {
            x0: (box.x - view.origin.x) * view.imagePerUnit,
            y0: (box.y - view.origin.y) * view.imagePerUnit,
            x1: (box.x + box.width - view.origin.x) * view.imagePerUnit,
            y1: (box.y + box.height - view.origin.y) * view.imagePerUnit
        }
        const levels = this.meta.levels
        const target = chooseLevel(view.imagePerUnit / frame.scaleX, levels.length)
        for (const level of this.drawOrder(target, rect)) this.drawLevel(ctx, level, rect, frame)
        return { target, rect }
    }

    // Levels to draw, bottom first. When every tile of the target level is
    // in memory only it is drawn; otherwise loaded coarser levels, then the
    // next finer one (in memory just after zooming out), fill the gaps.
    drawOrder(target, rect) {
        if (this.levelLoaded(target, rect)) return [target]
        const order = []
        for (let l = Math.min(this.meta.levels.length - 1, target + FALLBACK_LEVELS); l > target; l--) order.push(l)
        if (target > 0) order.push(target - 1)
        order.push(target)
        return order
    }

    levelLoaded(levelIndex, rect) {
        const level = this.meta.levels[levelIndex]
        const range = visibleTileRange(level, this.meta.tileSize, rect)
        if (!range) return true
        for (let row = range.r0; row <= range.r1; row++) {
            for (let col = range.c0; col <= range.c1; col++) {
                const index = row * level.cols + col
                if (!this.images.has(tileKey(levelIndex, index)) && !this.source.tile(levelIndex, index)) return false
            }
        }
        return true
    }

    /**
     * Loads the target level's visible tiles plus a ring of one tile around
     * them, so a pan reveals tiles that are already loaded, and the next
     * coarser level's visible tiles, for zooming out. Each row is drawn as
     * it arrives.
     */
    fill({ target, rect }) {
        const levels = this.meta.levels
        const ts = this.meta.tileSize
        const wanted = []
        const level = levels[target]
        const visible = visibleTileRange(level, ts, rect)
        if (visible) {
            const grown = growRange(visible, level, 1)
            const tileBytes = ts * ts * this.meta.bandCount * typedArrayFor(this.meta.dtype).BYTES_PER_ELEMENT
            const count = (grown.c1 - grown.c0 + 1) * (grown.r1 - grown.r0 + 1)
            // The ring is skipped when it would push visible tiles out of the cache.
            wanted.push([target, count * tileBytes * 2 <= this.source.cache.maxBytes ? grown : visible])
        }
        if (target + 1 < levels.length) {
            const coarser = visibleTileRange(levels[target + 1], ts, rect)
            if (coarser) wanted.push([target + 1, coarser])
        }

        const loads = []
        for (const [levelIndex, range] of wanted) {
            for (let row = range.r0; row <= range.r1; row++) {
                loads.push(this.source.loadRow(levelIndex, row, range.c0, range.c1)
                    .then(() => this.repaint(), error => console.error('TIFF tiles could not be loaded:', error)))
            }
        }
        return Promise.all(loads).then(() => { this.paint() })
    }

    drawLevel(ctx, levelIndex, rect, frame) {
        const level = this.meta.levels[levelIndex]
        const range = visibleTileRange(level, this.meta.tileSize, rect)
        if (!range) return
        for (let row = range.r0; row <= range.r1; row++) {
            for (let col = range.c0; col <= range.c1; col++) {
                const image = this.tileImage(levelIndex, row * level.cols + col)
                if (image) this.drawTile(ctx, level, col, row, image, frame)
            }
        }
    }

    tileImage(levelIndex, index) {
        const key = tileKey(levelIndex, index)
        const cached = this.images.get(key)
        if (cached) return cached
        const values = this.source.tile(levelIndex, index)
        if (!values) return null
        const ts = this.meta.tileSize
        const rgba = renderRGBA(tileBands(values, this.meta.bandCount, ts), ts * ts, this.meta)
        const image = this.makeTileImage(new ImageData(rgba, ts, ts))
        this.images.set(key, image)
        return image
    }

    drawTile(ctx, level, col, row, image, frame) {
        const ts = this.meta.tileSize
        // Edge tiles are padded; only their real pixels are drawn.
        const w = Math.min(ts, level.width - col * ts)
        const h = Math.min(ts, level.height - row * ts)
        const unitsPerStored = level.step / frame.imagePerUnit
        // A stored pixel is the top-left source pixel of its 2^n block.
        // Centring its cell on that pixel keeps coarse levels where the full
        // resolution draws them, so nothing shifts as sharper tiles arrive.
        const shift = (level.step - 1) / 2 / frame.imagePerUnit
        const x0 = (frame.origin.x + col * ts * unitsPerStored - shift - frame.box.x) * frame.scaleX
        const y0 = (frame.origin.y + row * ts * unitsPerStored - shift - frame.box.y) * frame.scaleY
        // Whole canvas pixels, so neighbouring tiles meet exactly; fractional
        // edges are blended and leave a faint seam between tiles.
        const left = Math.round(x0)
        const right = Math.round(x0 + w * unitsPerStored * frame.scaleX)
        const upper = Math.round(y0)
        const lower = Math.round(y0 + h * unitsPerStored * frame.scaleY)
        ctx.drawImage(image, 0, 0, w, h, left, upper, right - left, lower - upper)
    }
}
