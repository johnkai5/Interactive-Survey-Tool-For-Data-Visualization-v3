const {
    levelDims,
    previewLevelIndex,
    PyramidBuilder,
    buildPyramid,
    describeImage,
    dtypeOf,
    geotiffRowSource,
    PREVIEW_MAX
} = require('../../../visualization/ui/public/src/raster/rasterTiler.js')
const {
    TILE_SIZE,
    typedArrayFor,
    isNoData,
    fillValueFor,
    tileBands,
    renderRGBA,
    compressTile,
    decompressTile
} = require('../../../visualization/ui/public/src/raster/rasterFormat.js')

// Fixtures are written at runtime so no binary files are checked in.
async function makeTiff(values, metadata) {
    const GeoTIFF = await import('geotiff')
    const buffer = await GeoTIFF.writeArrayBuffer(values, metadata)
    return (await GeoTIFF.fromArrayBuffer(buffer)).getImage()
}

// Feeds a synthetic raster through the builder and keeps every tile.
async function buildAll(values, meta, tileSize) {
    const tiles = []
    const source = {
        readRows: async (y0, count) => [values.subarray(y0 * meta.width, (y0 + count) * meta.width)]
    }
    const progress = []
    const builder = await buildPyramid(source, meta, {
        tileSize,
        onTiles: async (batch, p) => { tiles.push(...batch); progress.push(p) }
    })
    return { builder, tiles, progress }
}

describe('levelDims', () => {
    test('halves each level until the image fits one tile', () => {
        const levels = levelDims(23893, 20181)

        expect(levels).toHaveLength(8)
        expect(levels[0]).toEqual({ level: 0, step: 1, width: 23893, height: 20181, cols: 94, rows: 79 })
        expect(levels[7]).toMatchObject({ step: 128, width: 187, height: 158, cols: 1, rows: 1 })
    })

    test('has a single level for an image smaller than a tile', () => {
        expect(levelDims(10, 5)).toEqual([{ level: 0, step: 1, width: 10, height: 5, cols: 1, rows: 1 }])
    })

    test('picks the first level that fits the preview size', () => {
        const levels = levelDims(23893, 20181)

        expect(Math.max(levels[previewLevelIndex(levels)].width, levels[previewLevelIndex(levels)].height)).toBeLessThanOrEqual(PREVIEW_MAX)
        expect(previewLevelIndex(levels)).toBe(4)
    })
})

describe('PyramidBuilder via buildPyramid', () => {
    // 10 x 6 values: value = row * 100 + col, with one nodata pixel.
    const width = 10
    const height = 6
    const values = new Int16Array(width * height).map((_, i) => Math.floor(i / width) * 100 + (i % width))
    values[0] = -1
    const meta = { width, height, bandCount: 1, dtype: 'Int16', nodata: -1 }

    test('stores full-resolution tiles that pad with nodata', async () => {
        const { tiles } = await buildAll(values, meta, 4)
        const level0 = tiles.filter(t => t.level === 0)

        expect(level0.map(t => [t.row, t.col, t.index])).toEqual([
            [0, 0, 0], [0, 1, 1], [0, 2, 2], [1, 0, 3], [1, 1, 4], [1, 2, 5]
        ])
        // Tile (row 1, col 2) holds rows 4-5 and cols 8-9, padded with nodata.
        expect(Array.from(level0[5].data.subarray(0, 4))).toEqual([408, 409, -1, -1])
        expect(Array.from(level0[5].data.subarray(4, 8))).toEqual([508, 509, -1, -1])
        expect(Array.from(level0[5].data.subarray(8, 12))).toEqual([-1, -1, -1, -1])
    })

    test('keeps every 2^n-th pixel exactly in lower levels', async () => {
        const { tiles } = await buildAll(values, meta, 4)
        const level1 = tiles.filter(t => t.level === 1)

        // Level 1 is 5 x 3: rows 0, 2, 4 and cols 0, 2, 4, 6, 8 of the source.
        expect(Array.from(level1[0].data.subarray(0, 4))).toEqual([-1, 2, 4, 6])
        expect(Array.from(level1[0].data.subarray(4, 8))).toEqual([200, 202, 204, 206])
        expect(Array.from(level1[1].data.subarray(8, 12))).toEqual([408, -1, -1, -1])
    })

    test('finishes every level and reports progress', async () => {
        const { tiles, progress, builder } = await buildAll(values, meta, 4)
        const counts = builder.levels.map(l => tiles.filter(t => t.level === l.level).length)

        expect(counts).toEqual(builder.levels.map(l => l.cols * l.rows))
        expect(progress[progress.length - 1]).toBe(1)
    })

    test('tracks the value range without nodata', async () => {
        const { builder } = await buildAll(values, meta, 4)

        expect(builder.stats).toEqual({ min: 1, max: 509 })
    })

    test('reports no range when every value is missing', () => {
        const builder = new PyramidBuilder({ width: 2, height: 1, bandCount: 1, dtype: 'Float32', nodata: null })
        builder.addRows(0, 1, [new Float32Array([NaN, NaN])])

        expect(builder.stats).toEqual({ min: null, max: null })
    })

    test('draws a grayscale preview with nodata transparent', async () => {
        const { builder } = await buildAll(values, meta, 4)
        const preview = builder.preview()

        expect([preview.width, preview.height]).toEqual([10, 6])
        expect(preview.rgba[3]).toBe(0)
        expect(Array.from(preview.rgba.subarray(4, 8))).toEqual([0, 0, 0, 255])
        expect(Array.from(preview.rgba.subarray(59 * 4, 60 * 4))).toEqual([255, 255, 255, 255])
    })

    test('keeps the bands of a multi-band image apart', () => {
        const builder = new PyramidBuilder({ width: 2, height: 1, bandCount: 3, dtype: 'Uint8', nodata: null, tileSize: 2 })
        const [tile] = builder.addRows(0, 1, [new Uint8Array([1, 2]), new Uint8Array([3, 4]), new Uint8Array([5, 6])])

        expect(tileBands(tile.data, 3, 2).map(b => Array.from(b))).toEqual([[1, 2, 0, 0], [3, 4, 0, 0], [5, 6, 0, 0]])
    })
})

describe('reading a real TIFF', () => {
    test('describes size, type, nodata and georeferencing', async () => {
        const image = await makeTiff(new Int16Array([1, 2, 3, 4]), {
            width: 2,
            height: 2,
            ModelPixelScale: [30, 30, 0],
            ModelTiepoint: [0, 0, 0, -2301105, 2906925, 0],
            GTModelTypeGeoKey: 1,
            ProjectedCSTypeGeoKey: 5070,
            GDAL_NODATA: '32767'
        })

        expect(describeImage(image)).toEqual({
            width: 2,
            height: 2,
            bandCount: 1,
            dtype: 'Int16',
            nodata: 32767,
            geo: { origin: [-2301105, 2906925], resolution: [30, -30], epsg: 5070, geographic: false, pixelIsPoint: false }
        })
    })

    test('reads geographic and PixelIsPoint georeferencing', async () => {
        const image = await makeTiff(new Float32Array([1, 2]), {
            width: 2,
            height: 1,
            ModelPixelScale: [0.5, 0.5, 0],
            ModelTiepoint: [0, 0, 0, -120, 45, 0],
            GTModelTypeGeoKey: 2,
            GTRasterTypeGeoKey: 2,
            GeographicTypeGeoKey: 4326
        })

        expect(describeImage(image).geo).toEqual({ origin: [-120, 45], resolution: [0.5, -0.5], epsg: 4326, geographic: true, pixelIsPoint: true })
        expect(dtypeOf(image)).toBe('Float32')
    })

    test('has no georeferencing without geo keys or a tiepoint', () => {
        const fake = {
            getWidth: () => 1, getHeight: () => 1, getSamplesPerPixel: () => 1, getBitsPerSample: () => 8,
            getGDALNoData: () => null, getGeoKeys: () => null
        }
        expect(describeImage(fake).geo).toBeNull()
        expect(describeImage({ ...fake, getGeoKeys: () => ({}), getOrigin: () => { throw new Error('no tiepoint') } }).geo).toBeNull()
    })

    test('produces tiles that match the source values', async () => {
        const width = 300
        const height = 270
        // Uint16: geotiff's writer (used only to make this fixture) mangles Int16 data.
        const values = new Uint16Array(width * height).map((_, i) => (i * 7) % 3000)
        const image = await makeTiff(values, { width, height })
        const meta = describeImage(image)
        const tiles = []
        await buildPyramid(geotiffRowSource(image), meta, { onTiles: async batch => { tiles.push(...batch) } })

        // Pixel (col 290, row 260) is in level-0 tile (row 1, col 1) at (34, 4).
        const tile = tiles.find(t => t.level === 0 && t.row === 1 && t.col === 1)
        expect(tile.data[4 * TILE_SIZE + 34]).toBe(values[260 * width + 290])
    })
})

describe('rasterFormat helpers', () => {
    test('maps pixel type names to typed arrays', () => {
        expect(typedArrayFor('Uint16')).toBe(Uint16Array)
        expect(() => typedArrayFor('Complex64')).toThrow('Unsupported pixel type Complex64')
    })

    test('treats NaN and the nodata value as missing', () => {
        expect(isNoData(NaN, null)).toBe(true)
        expect(isNoData(5, 5)).toBe(true)
        expect(isNoData(5, null)).toBe(false)
    })

    test('pads with nodata, NaN for floats, or 0', () => {
        expect(fillValueFor('Int16', 32767)).toBe(32767)
        expect(fillValueFor('Float32', null)).toBeNaN()
        expect(fillValueFor('Uint8', null)).toBe(0)
    })

    test('renders 8-bit RGB as colour and a flat raster as mid-gray', () => {
        const rgb = renderRGBA([new Uint8Array([9]), new Uint8Array([8]), new Uint8Array([7])], 1, { bandCount: 3, dtype: 'Uint8' })
        const flat = renderRGBA([new Int16Array([4])], 1, { bandCount: 1, dtype: 'Int16', min: 4, max: 4, nodata: null })

        expect(Array.from(rgb)).toEqual([9, 8, 7, 255])
        expect(Array.from(flat)).toEqual([128, 128, 128, 255])
    })

    test('compresses tiles and restores them exactly', async () => {
        const values = new Int16Array(TILE_SIZE * TILE_SIZE).map((_, i) => i % 500 - 250)
        const compressed = await compressTile(values)

        expect(compressed.length).toBeLessThan(values.byteLength)
        expect(Array.from(await decompressTile(compressed, 'Int16'))).toEqual(Array.from(values))
    })
})
