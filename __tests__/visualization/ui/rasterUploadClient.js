const {
    uploadTiff,
    putFile,
    LevelWriter,
    buildIndex,
    CHUNK_BYTES
} = require('../../../visualization/ui/public/src/raster/rasterUpload.js')

// Records requests and answers like the visual-ui raster routes.
function fakeServer({ failOn } = {}) {
    const calls = []
    const fetchImpl = jest.fn(async (url, options = {}) => {
        const method = options.method || 'GET'
        const body = options.body ? new Uint8Array(await options.body.arrayBuffer()) : null
        calls.push({ url, method, body })
        if (failOn && failOn(url, method)) return { ok: false, status: 500, json: async () => ({ error: 'disk full' }) }
        if (url.endsWith('/raster/uploads')) return { ok: true, json: async () => ({ uploadId: 'abc' }) }
        if (url.endsWith('/commit')) return { ok: true, json: async () => ({ version: 'v1' }) }
        return { ok: true, status: 204, json: async () => ({}) }
    })
    return { calls, fetchImpl }
}

// Plays back worker messages, waiting for an ack after each batch of tiles.
function fakeWorker(script) {
    const worker = {
        terminate: jest.fn(),
        postMessage(message) {
            if (message.type === 'start') this.next()
            if (message.type === 'ack') this.next()
        },
        next() {
            setTimeout(() => {
                while (script.length) {
                    const message = script.shift()
                    this.onmessage({ data: message })
                    if (message.type === 'tiles') return
                }
            }, 0)
        }
    }
    return worker
}

const meta = { width: 3, height: 1, bandCount: 1, dtype: 'Int16', nodata: null, geo: null }
const levels = [{ level: 0, step: 1, width: 3, height: 1, cols: 2, rows: 1 }, { level: 1, step: 2, width: 2, height: 1, cols: 1, rows: 1 }]

function script() {
    return [
        { type: 'meta', meta, levels },
        {
            type: 'tiles',
            progress: 1,
            tiles: [
                { level: 0, index: 0, bytes: new Uint8Array([1, 2]) },
                { level: 0, index: 1, bytes: new Uint8Array([3]) },
                { level: 1, index: 0, bytes: new Uint8Array([4, 5, 6]) }
            ]
        },
        { type: 'done', stats: { min: 1, max: 9 }, preview: { width: 1, height: 1, rgba: new Uint8ClampedArray(4) } }
    ]
}

describe('uploadTiff', () => {
    test('uploads every level, the index and the preview, then commits', async () => {
        const { calls, fetchImpl } = fakeServer()
        const worker = fakeWorker(script())
        const progress = []

        const result = await uploadTiff({ name: 'dem.tif' }, 'http://host/42', {
            fetchImpl,
            createWorker: () => worker,
            toPng: async () => new Blob([new Uint8Array([137, 80])]),
            onProgress: p => progress.push(p)
        })

        expect(result).toEqual({ version: 'v1', width: 3, height: 1 })
        expect(calls.map(c => `${c.method} ${c.url.replace('http://host/42/raster/uploads', '')}`)).toEqual([
            'POST ',
            'PUT /abc/level-0.bin?offset=0',
            'PUT /abc/level-1.bin?offset=0',
            'PUT /abc/index.json?offset=0',
            'PUT /abc/preview.png?offset=0',
            'POST /abc/commit'
        ])
        expect(Array.from(calls[1].body)).toEqual([1, 2, 3])
        const index = JSON.parse(Buffer.from(calls[3].body).toString())
        expect(index).toMatchObject({ width: 3, min: 1, max: 9, tileSize: 256, compression: 'deflate' })
        expect(index.levels[0]).toMatchObject({ file: 'level-0.bin', tiles: [[0, 2], [2, 1]] })
        expect(progress[progress.length - 1]).toBe(1)
        expect(worker.terminate).toHaveBeenCalled()
    })

    test('aborts the upload when the worker cannot read the file', async () => {
        const { calls, fetchImpl } = fakeServer()
        const worker = fakeWorker([{ type: 'error', message: 'Invalid byte order value.' }])

        await expect(uploadTiff({}, 'http://host/42', { fetchImpl, createWorker: () => worker }))
            .rejects.toThrow('This TIFF could not be read: Invalid byte order value.')
        expect(calls[calls.length - 1]).toMatchObject({ method: 'DELETE', url: 'http://host/42/raster/uploads/abc' })
    })

    test('aborts the upload when the server refuses a part', async () => {
        const { calls, fetchImpl } = fakeServer({ failOn: url => url.includes('index.json') })

        await expect(uploadTiff({}, 'http://host/42', {
            fetchImpl,
            createWorker: () => fakeWorker(script()),
            toPng: async () => new Blob([])
        })).rejects.toThrow('disk full')
        expect(calls[calls.length - 1].method).toBe('DELETE')
    })

    test('reports a worker crash', async () => {
        const { fetchImpl } = fakeServer()
        const worker = { terminate: jest.fn(), postMessage() { setTimeout(() => this.onerror({ message: 'boom' }), 0) } }

        await expect(uploadTiff({}, 'http://host/42', { fetchImpl, createWorker: () => worker })).rejects.toThrow('boom')
    })
})

describe('upload helpers', () => {
    test('putFile sends large files in chunks at increasing offsets', async () => {
        const { calls, fetchImpl } = fakeServer()
        await putFile(fetchImpl, 'http://host/f', new Blob([new Uint8Array(10)]), 4)

        expect(calls.map(c => [c.url, c.body.length])).toEqual([
            ['http://host/f?offset=0', 4], ['http://host/f?offset=4', 4], ['http://host/f?offset=8', 2]
        ])
    })

    test('putFile still sends an empty file once', async () => {
        const { calls, fetchImpl } = fakeServer()
        await putFile(fetchImpl, 'http://host/f', new Blob([]))

        expect(calls).toHaveLength(1)
    })

    test('LevelWriter records offsets across flushes', async () => {
        const { calls, fetchImpl } = fakeServer()
        const writer = new LevelWriter(2, 3, 1)
        writer.add(0, new Uint8Array(5))
        await writer.flush(fetchImpl, name => `http://host/${name}`)
        writer.add(1, new Uint8Array(7))
        writer.add(2, new Uint8Array(1))
        await writer.flush(fetchImpl, name => `http://host/${name}`)
        await writer.flush(fetchImpl, name => `http://host/${name}`)

        expect(writer.tiles).toEqual([[0, 5], [5, 7], [12, 1]])
        expect(calls.map(c => c.url)).toEqual(['http://host/level-2.bin?offset=0', 'http://host/level-2.bin?offset=5'])
    })

    test('buildIndex names each level file', () => {
        const writers = levels.map(l => new LevelWriter(l.level, l.cols, l.rows))

        expect(buildIndex(meta, { min: 0, max: 1 }, levels, writers).levels.map(l => l.file)).toEqual(['level-0.bin', 'level-1.bin'])
    })

    test('chunks stay under the server limit of 16 MB per request', () => {
        expect(CHUNK_BYTES).toBeLessThanOrEqual(16 * 1024 * 1024)
    })
})
