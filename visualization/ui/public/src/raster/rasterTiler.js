// Turns a TIFF into the tile pyramid described in rasterFormat.js. It runs in
// the uploader's browser (raster/tiffWorker.js), so the server never decodes
// large TIFFs. Rows are processed one band of tileSize rows at a time, which
// keeps memory flat however large the file is.
import { TILE_SIZE, fillValueFor, isNoData, typedArrayFor, renderRGBA } from './rasterFormat.js'

// The preview is the image /photo serves, used by exports and as a placeholder
// while tiles load.
export const PREVIEW_MAX = 2048

// GeoTIFF key values from the GeoTIFF 1.1 spec.
const MODEL_TYPE_GEOGRAPHIC = 2
const RASTER_PIXEL_IS_POINT = 2
const USER_DEFINED = 32767

/** Level n keeps every 2^n-th pixel; levels stop once the image fits one tile. */
export function levelDims(width, height, tileSize = TILE_SIZE) {
    const levels = []
    for (let level = 0; ; level++) {
        const step = 2 ** level
        const w = Math.ceil(width / step)
        const h = Math.ceil(height / step)
        levels.push({ level, step, width: w, height: h, cols: Math.ceil(w / tileSize), rows: Math.ceil(h / tileSize) })
        if (w <= tileSize && h <= tileSize) return levels
    }
}

export function previewLevelIndex(levels) {
    return levels.findIndex(l => Math.max(l.width, l.height) <= PREVIEW_MAX)
}

const SAMPLE_FORMATS = { 1: 'Uint', 2: 'Int', 3: 'Float' }

export function dtypeOf(image) {
    const format = SAMPLE_FORMATS[image.getSampleFormat ? image.getSampleFormat() : 1] || 'Uint'
    const bits = image.getBitsPerSample()
    const dtype = `${format}${bits}`
    typedArrayFor(dtype)
    return dtype
}

export function readGeo(image) {
    const keys = image.getGeoKeys()
    if (!keys) return null
    let origin
    let resolution
    try {
        origin = image.getOrigin()
        resolution = image.getResolution()
    } catch {
        // Geo keys without a tiepoint or transform cannot place pixels on the map.
        return null
    }
    const projected = keys.ProjectedCSTypeGeoKey
    const geographic = keys.GeographicTypeGeoKey
    const isGeographic = projected === undefined &&
        (keys.GTModelTypeGeoKey === MODEL_TYPE_GEOGRAPHIC || geographic !== undefined)
    const code = projected !== undefined ? projected : geographic
    return {
        origin: [origin[0], origin[1]],
        resolution: [resolution[0], resolution[1]],
        epsg: code !== undefined && code !== USER_DEFINED ? code : null,
        geographic: isGeographic,
        // PixelIsPoint tiepoints mark pixel centres; PixelIsArea (the default) mark corners.
        pixelIsPoint: keys.GTRasterTypeGeoKey === RASTER_PIXEL_IS_POINT
    }
}

/** Reads what the pyramid needs from a geotiff.js image (first IFD only). */
export function describeImage(image) {
    return {
        width: image.getWidth(),
        height: image.getHeight(),
        bandCount: image.getSamplesPerPixel(),
        dtype: dtypeOf(image),
        nodata: image.getGDALNoData(),
        geo: readGeo(image)
    }
}

export class PyramidBuilder {
    constructor({ width, height, bandCount, dtype, nodata, tileSize = TILE_SIZE }) {
        this.width = width
        this.height = height
        this.bandCount = bandCount
        this.dtype = dtype
        this.nodata = nodata
        this.tileSize = tileSize
        this.Type = typedArrayFor(dtype)
        this.fill = fillValueFor(dtype, nodata)
        this.min = Infinity
        this.max = -Infinity

        this.levels = levelDims(width, height, tileSize).map(dims => ({
            ...dims,
            tileRow: 0,
            // One tile row of the level, per band, filled as source rows arrive.
            buffer: this.newBuffers(tileSize * dims.width)
        }))
        this.previewLevel = previewLevelIndex(this.levels)
        const preview = this.levels[this.previewLevel]
        this.previewBands = this.newBuffers(preview.width * preview.height)
    }

    newBuffers(length) {
        return Array.from({ length: this.bandCount }, () => new this.Type(length).fill(this.fill))
    }

    get stats() {
        if (this.min === Infinity) return { min: null, max: null }
        return { min: this.min, max: this.max }
    }

    // Value range of band 1 at full resolution, used to stretch grayscale.
    track(values, start, end) {
        for (let i = start; i < end; i++) {
            const v = values[i]
            if (isNoData(v, this.nodata)) continue
            if (v < this.min) this.min = v
            if (v > this.max) this.max = v
        }
    }

    /**
     * Adds rows y0..y0+rowCount-1. `bands` holds one array per band, each
     * width * rowCount values. Rows must arrive in order. Returns the tiles
     * that these rows completed, in row-major order per level.
     */
    addRows(y0, rowCount, bands) {
        const finished = []
        for (let r = 0; r < rowCount; r++) {
            const y = y0 + r
            const srcStart = r * this.width
            this.track(bands[0], srcStart, srcStart + this.width)

            for (let li = 0; li < this.levels.length; li++) {
                const level = this.levels[li]
                if (y % level.step !== 0) continue
                const ly = y / level.step
                const local = ly - level.tileRow * this.tileSize
                for (let b = 0; b < this.bandCount; b++) {
                    const src = bands[b]
                    const dst = level.buffer[b]
                    const dstStart = local * level.width
                    if (level.step === 1) {
                        dst.set(src.subarray(srcStart, srcStart + this.width), dstStart)
                    } else {
                        for (let x = 0; x < level.width; x++) dst[dstStart + x] = src[srcStart + x * level.step]
                    }
                    if (li === this.previewLevel) {
                        this.previewBands[b].set(dst.subarray(dstStart, dstStart + level.width), ly * level.width)
                    }
                }
                if (local === this.tileSize - 1 || ly === level.height - 1) {
                    finished.push(...this.flush(level))
                }
            }
        }
        return finished
    }

    flush(level) {
        const ts = this.tileSize
        const tiles = []
        for (let col = 0; col < level.cols; col++) {
            const data = new this.Type(ts * ts * this.bandCount).fill(this.fill)
            const x0 = col * ts
            const w = Math.min(ts, level.width - x0)
            for (let b = 0; b < this.bandCount; b++) {
                const src = level.buffer[b]
                const bandOffset = b * ts * ts
                for (let ty = 0; ty < ts; ty++) {
                    const start = ty * level.width + x0
                    data.set(src.subarray(start, start + w), bandOffset + ty * ts)
                }
            }
            tiles.push({ level: level.level, row: level.tileRow, col, index: level.tileRow * level.cols + col, data })
        }
        for (const band of level.buffer) band.fill(this.fill)
        level.tileRow++
        return tiles
    }

    preview() {
        const level = this.levels[this.previewLevel]
        const meta = { bandCount: this.bandCount, dtype: this.dtype, nodata: this.nodata, ...this.stats }
        const count = level.width * level.height
        return { width: level.width, height: level.height, rgba: renderRGBA(this.previewBands, count, meta) }
    }

}

/** Row reader for buildPyramid over a geotiff.js image. */
export function geotiffRowSource(image) {
    const width = image.getWidth()
    return {
        readRows: async (y0, count) => Array.from(await image.readRasters({ window: [0, y0, width, y0 + count] }))
    }
}

/**
 * Feeds a whole image through a PyramidBuilder. `source.readRows(y0, count)`
 * returns one typed array per band. `onTiles(tiles, progress)` is awaited
 * before the next rows are read, so a slow consumer slows reading down instead
 * of letting tiles pile up in memory.
 */
export async function buildPyramid(source, meta, { onTiles, tileSize = TILE_SIZE }) {
    const builder = new PyramidBuilder({ ...meta, tileSize })
    for (let y0 = 0; y0 < meta.height; y0 += tileSize) {
        const count = Math.min(tileSize, meta.height - y0)
        const bands = await source.readRows(y0, count)
        const tiles = builder.addRows(y0, count, bands)
        await onTiles(tiles, (y0 + count) / meta.height)
    }
    return builder
}
