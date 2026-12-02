// Uploads a TIFF as a tile pyramid. A worker (tiffWorker.js) does the decoding
// and tiling; this side buffers tiles per level file, sends them to the server
// in chunks, then sends index.json and the preview and commits the upload.
import { FORMAT_VERSION, TILE_SIZE } from './rasterFormat.js'

// Server routes accept at most 16 MB per request; 8 MB leaves headroom.
export const CHUNK_BYTES = 8 * 1024 * 1024
export const WORKER_URL = '/src/raster/tiffWorker.js'

/** Resolves to the response if it succeeded; otherwise throws the server's error message. */
export async function expectOk(response, action) {
    if (response.ok) return response
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || `${action} failed (${response.status})`)
}

async function putPart(fetchImpl, url, offset, body) {
    await expectOk(await fetchImpl(`${url}?offset=${offset}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body
    }), 'Upload')
}

/** Sends one file in chunks at increasing offsets. An empty file is still sent once. */
export async function putFile(fetchImpl, url, blob, chunkBytes = CHUNK_BYTES) {
    let offset = 0
    do {
        await putPart(fetchImpl, url, offset, blob.slice(offset, offset + chunkBytes))
        offset += chunkBytes
    } while (offset < blob.size)
}

/** Collects one level's tiles and records where each lands in its file. */
export class LevelWriter {
    constructor(level, cols, rows) {
        this.file = `level-${level}.bin`
        this.tiles = new Array(cols * rows)
        this.written = 0
        this.pending = []
        this.pendingBytes = 0
    }

    add(index, bytes) {
        this.tiles[index] = [this.written + this.pendingBytes, bytes.length]
        this.pending.push(bytes)
        this.pendingBytes += bytes.length
    }

    async flush(fetchImpl, partUrl) {
        if (this.pendingBytes === 0) return
        await putPart(fetchImpl, partUrl(this.file), this.written, new Blob(this.pending))
        this.written += this.pendingBytes
        this.pending = []
        this.pendingBytes = 0
    }
}

export function buildIndex(meta, stats, levels, writers) {
    return {
        version: FORMAT_VERSION,
        ...meta,
        min: stats.min,
        max: stats.max,
        tileSize: TILE_SIZE,
        compression: 'deflate',
        levels: levels.map((level, i) => ({ ...level, file: writers[i].file, tiles: writers[i].tiles }))
    }
}

function previewToPng({ width, height, rgba }) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0)
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Preview could not be drawn')), 'image/png'))
}

/**
 * @param {File} file the TIFF picked by the user
 * @param {string} baseUrl the visualization's URL, e.g. http://host/42
 * @returns {Promise<{version: string, width: number, height: number}>}
 */
export async function uploadTiff(file, baseUrl, {
    onProgress = () => {},
    fetchImpl = (...args) => fetch(...args),
    createWorker = () => new Worker(WORKER_URL, { type: 'module' }),
    toPng = previewToPng
} = {}) {
    const { uploadId } = await (await expectOk(await fetchImpl(`${baseUrl}/raster/uploads`, { method: 'POST' }), 'Starting the upload')).json()
    const uploadUrl = `${baseUrl}/raster/uploads/${uploadId}`
    const partUrl = name => `${uploadUrl}/${name}`
    const worker = createWorker()

    try {
        const result = await new Promise((resolve, reject) => {
            let meta
            let levels
            let writers
            // Worker messages are handled one at a time so tiles are written in order.
            let queue = Promise.resolve()

            const handle = async message => {
                if (message.type === 'meta') {
                    meta = message.meta
                    levels = message.levels
                    writers = levels.map(l => new LevelWriter(l.level, l.cols, l.rows))
                } else if (message.type === 'tiles') {
                    for (const tile of message.tiles) writers[tile.level].add(tile.index, tile.bytes)
                    for (const writer of writers) {
                        if (writer.pendingBytes >= CHUNK_BYTES) await writer.flush(fetchImpl, partUrl)
                    }
                    // Tiling takes most of the time; the last 5% covers index, preview and commit.
                    onProgress(message.progress * 0.95)
                    worker.postMessage({ type: 'ack' })
                } else if (message.type === 'done') {
                    for (const writer of writers) await writer.flush(fetchImpl, partUrl)
                    const index = buildIndex(meta, message.stats, levels, writers)
                    await putFile(fetchImpl, partUrl('index.json'), new Blob([JSON.stringify(index)]))
                    await putFile(fetchImpl, partUrl('preview.png'), await toPng(message.preview))
                    const { version } = await (await expectOk(await fetchImpl(`${uploadUrl}/commit`, { method: 'POST' }), 'Saving the upload')).json()
                    onProgress(1)
                    resolve({ version, width: meta.width, height: meta.height })
                } else if (message.type === 'error') {
                    throw new Error(`This TIFF could not be read: ${message.message}`)
                }
            }

            worker.onmessage = event => {
                queue = queue.then(() => handle(event.data)).catch(reject)
            }
            worker.onerror = event => reject(new Error(event.message || 'The TIFF worker failed'))
            worker.postMessage({ type: 'start', file })
        })
        return result
    } catch (error) {
        await fetchImpl(uploadUrl, { method: 'DELETE' }).catch(() => {})
        throw error
    } finally {
        worker.terminate()
    }
}
