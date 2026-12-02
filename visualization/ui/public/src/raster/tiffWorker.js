// Module worker that turns an uploaded TIFF into compressed pyramid tiles, so
// neither the page nor the server has to decode the whole file.
//
// Messages in:  { type: "start", file }   then { type: "ack" } after each "tiles"
// Messages out: { type: "meta", meta, levels }
//               { type: "tiles", tiles: [{ level, index, bytes }], progress }
//               { type: "done", stats, preview: { width, height, rgba } }
//               { type: "error", message }

// geotiff's browser build is a UMD bundle; imported for its side effect of
// defining globalThis.GeoTIFF.
import '/vendor/geotiff/geotiff.js'
import { buildPyramid, describeImage, geotiffRowSource, levelDims } from './rasterTiler.js'
import { compressTile } from './rasterFormat.js'

let resolveAck = null

self.onmessage = async event => {
    const message = event.data
    if (message.type === 'ack') {
        if (resolveAck) resolveAck()
        return
    }
    if (message.type !== 'start') return
    try {
        await run(message.file)
    } catch (error) {
        self.postMessage({ type: 'error', message: error.message || String(error) })
    }
}

async function run(file) {
    // fromBlob reads byte ranges on demand, so a 1 GB file is never held in memory.
    const tiff = await self.GeoTIFF.fromBlob(file)
    const image = await tiff.getImage()
    const meta = describeImage(image)
    self.postMessage({ type: 'meta', meta, levels: levelDims(meta.width, meta.height) })

    const builder = await buildPyramid(geotiffRowSource(image), meta, {
        onTiles: async (tiles, progress) => {
            const compressed = await Promise.all(tiles.map(async tile => ({
                level: tile.level,
                index: tile.index,
                bytes: await compressTile(tile.data)
            })))
            const acked = new Promise(resolve => { resolveAck = resolve })
            self.postMessage({ type: 'tiles', tiles: compressed, progress }, compressed.map(t => t.bytes.buffer))
            await acked
        }
    })

    const preview = builder.preview()
    self.postMessage({ type: 'done', stats: builder.stats, preview }, [preview.rgba.buffer])
}
