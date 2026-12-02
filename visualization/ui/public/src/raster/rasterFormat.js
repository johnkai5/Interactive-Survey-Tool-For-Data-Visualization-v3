// Helpers shared by the TIFF upload worker and the tile viewer, so tiles are
// written and read the same way and the preview is drawn like the tiles.
//
// Stored layout (visualization/ui/uploads/{id}.raster/):
//   index.json     size, pixel type, nodata, value range, georeferencing, and
//                  per level the [offset, length] of each tile in row-major order
//   level-{n}.bin  deflate-compressed tiles of level n, back to back. A tile is
//                  tileSize x tileSize values per band, one band after another.
//                  Level n keeps every 2^n-th pixel of the original.

export const TILE_SIZE = 256
export const FORMAT_VERSION = 1

const TYPED_ARRAYS = {
    Int8: Int8Array,
    Uint8: Uint8Array,
    Int16: Int16Array,
    Uint16: Uint16Array,
    Int32: Int32Array,
    Uint32: Uint32Array,
    Float32: Float32Array,
    Float64: Float64Array
}

export function typedArrayFor(dtype) {
    const Type = TYPED_ARRAYS[dtype]
    if (!Type) throw new Error(`Unsupported pixel type ${dtype}`)
    return Type
}

export function isNoData(value, nodata) {
    return Number.isNaN(value) || (nodata !== null && nodata !== undefined && value === nodata)
}

// Edge tiles are padded with this, so padding reads as missing data.
export function fillValueFor(dtype, nodata) {
    if (nodata !== null && nodata !== undefined) return nodata
    return dtype.startsWith('Float') ? NaN : 0
}

// Splits one tile's planar buffer into a view per band.
export function tileBands(values, bandCount, tileSize = TILE_SIZE) {
    const perBand = tileSize * tileSize
    const bands = []
    for (let b = 0; b < bandCount; b++) bands.push(values.subarray(b * perBand, (b + 1) * perBand))
    return bands
}

/**
 * Draws pixel values as RGBA. Three or more 8-bit bands are shown as colour;
 * anything else shows band 1 in grayscale stretched between meta.min and
 * meta.max. Nodata is transparent so it reads as a hole, not a low value.
 */
export function renderRGBA(bands, pixelCount, meta, out = new Uint8ClampedArray(pixelCount * 4)) {
    if (meta.bandCount >= 3 && meta.dtype === 'Uint8') {
        const [r, g, b, a] = bands
        for (let i = 0; i < pixelCount; i++) {
            const o = i * 4
            out[o] = r[i]
            out[o + 1] = g[i]
            out[o + 2] = b[i]
            out[o + 3] = a ? a[i] : 255
        }
        return out
    }

    const values = bands[0]
    const { min, max, nodata } = meta
    const span = max - min
    for (let i = 0; i < pixelCount; i++) {
        const v = values[i]
        const o = i * 4
        if (min === null || isNoData(v, nodata)) {
            out[o + 3] = 0
            continue
        }
        // A flat raster has no range to stretch, so it is drawn mid-gray.
        const gray = span === 0 ? 128 : Math.round(((v - min) / span) * 255)
        out[o] = gray
        out[o + 1] = gray
        out[o + 2] = gray
        out[o + 3] = 255
    }
    return out
}

export async function compressTile(values) {
    const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function decompressTile(bytes, dtype) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))
    const Type = typedArrayFor(dtype)
    return new Type(await new Response(stream).arrayBuffer())
}
