// Set before the server loads, which reads it once at startup.
process.env.RASTER_MAX_BYTES = '4096'
process.env.SECRET_KEY = 'jest-edit-token-secret'

const fs = require('fs')
const path = require('path')
const request = require('supertest')
const app = require('../../../visualization/ui/server')
const { removeStaleUploads, TMP_PREFIX, PHOTO_TMP_PREFIX } = require('../../../visualization/ui/lib/rasterRoutes')
const { signEditToken } = require('../../../visualization/ui/lib/editToken')

const uploadsDir = path.join(__dirname, '../../../visualization/ui/uploads')
const ID = 'jest-raster'

// Writes need an edit token for the visualization they change (__tests__/visualization/ui/editAuth.js).
function authed(id = ID) {
    const auth = `Bearer ${signEditToken(id)}`
    return {
        post: url => request(app).post(url).set('Authorization', auth),
        put: url => request(app).put(url).set('Authorization', auth),
        delete: url => request(app).delete(url).set('Authorization', auth)
    }
}

// A two-tile level file and the index describing it.
const level0 = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
const index = {
    version: 1,
    width: 2,
    height: 1,
    levels: [{ level: 0, step: 1, width: 2, height: 1, cols: 2, rows: 1, file: 'level-0.bin', tiles: [[0, 4], [4, 6]] }]
}
const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)

function cleanUp() {
    for (const name of fs.readdirSync(uploadsDir)) {
        if (name.includes(ID)) fs.rmSync(path.join(uploadsDir, name), { recursive: true, force: true })
    }
}

beforeEach(cleanUp)
afterAll(cleanUp)

async function begin() {
    const res = await authed().post(`/${ID}/raster/uploads`)
    expect(res.status).toBe(201)
    return `/${ID}/raster/uploads/${res.body.uploadId}`
}

function put(url, body, offset = 0) {
    return authed().put(`${url}?offset=${offset}`).set('Content-Type', 'application/octet-stream').send(body)
}

async function uploadValid() {
    const url = await begin()
    await put(`${url}/level-0.bin`, level0.subarray(0, 4))
    await put(`${url}/level-0.bin`, level0.subarray(4), 4)
    await put(`${url}/index.json`, Buffer.from(JSON.stringify(index)))
    await put(`${url}/preview.png`, png)
    return url
}

function binary(req) {
    return req.buffer(true).parse((res, done) => {
        const chunks = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => done(null, Buffer.concat(chunks)))
    })
}

describe('TIFF tile uploads', () => {
    test('stores a committed upload and serves its files', async () => {
        const url = await uploadValid()
        const commit = await authed().post(`${url}/commit`)

        expect(commit.status).toBe(200)
        expect(commit.body.version).toMatch(/^[a-z0-9]+$/)
        expect(fs.readdirSync(uploadsDir).filter(n => n.startsWith(TMP_PREFIX) && n.includes(ID))).toEqual([])

        const served = await request(app).get(`/${ID}/raster/index.json?v=${commit.body.version}`)
        expect(served.status).toBe(200)
        expect(served.body.levels[0].tiles).toEqual([[0, 4], [4, 6]])
        expect(served.headers['cache-control']).toMatch(/immutable/)

        const photo = await request(app).get(`/${ID}/photo`)
        expect(photo.headers['content-type']).toMatch(/image\/png/)
    })

    test('serves byte ranges of a level file', async () => {
        await authed().post(`${await uploadValid()}/commit`)
        const res = await binary(request(app).get(`/${ID}/raster/level-0.bin`).set('Range', 'bytes=4-9'))

        expect(res.status).toBe(206)
        expect(Array.from(res.body)).toEqual([5, 6, 7, 8, 9, 10])
    })

    test('replaces the previous TIFF and is cleared by a plain image upload', async () => {
        await authed().post(`${await uploadValid()}/commit`)
        await authed().post(`${await uploadValid()}/commit`)
        expect(fs.existsSync(path.join(uploadsDir, `${ID}.raster`, 'level-0.bin'))).toBe(true)

        await authed().post(`/${ID}/photo`).attach('file', png, `${ID}.png`)
        expect(fs.existsSync(path.join(uploadsDir, `${ID}.raster`))).toBe(false)
        expect((await request(app).get(`/${ID}/raster/index.json`)).status).toBe(404)
    })

    test('rejects an index that does not match the level files', async () => {
        const url = await begin()
        await put(`${url}/level-0.bin`, level0.subarray(0, 8))
        await put(`${url}/index.json`, Buffer.from(JSON.stringify(index)))
        await put(`${url}/preview.png`, png)
        const res = await authed().post(`${url}/commit`)

        expect(res.status).toBe(400)
        expect(res.body.error).toMatch(/not the size/)
    })

    test.each([
        ['no index', {}, /index.json is missing/],
        ['no levels', { levels: [] }, /no levels/],
        ['a wrong file name', { levels: [{ ...index.levels[0], file: 'level-1.bin' }] }, /wrong file/],
        ['a missing tile', { levels: [{ ...index.levels[0], tiles: [[0, 4]] }] }, /wrong number of tiles/],
        ['a gap between tiles', { levels: [{ ...index.levels[0], tiles: [[0, 4], [5, 5]] }] }, /wrong offset/]
    ])('rejects a commit with %s', async (_, override, message) => {
        const url = await begin()
        await put(`${url}/level-0.bin`, level0)
        await put(`${url}/preview.png`, png)
        if (Object.keys(override).length) await put(`${url}/index.json`, Buffer.from(JSON.stringify({ ...index, ...override })))
        const res = await authed().post(`${url}/commit`)

        expect(res.status).toBe(400)
        expect(res.body.error).toMatch(message)
    })

    test('rejects a commit without a preview', async () => {
        const url = await begin()
        await put(`${url}/level-0.bin`, level0)
        await put(`${url}/index.json`, Buffer.from(JSON.stringify(index)))

        expect((await authed().post(`${url}/commit`)).body.error).toMatch(/preview.png/)
    })

    test('rejects file names outside the format', async () => {
        const url = await begin()

        expect((await put(`${url}/evil.sh`, Buffer.from('x'))).status).toBe(400)
    })

    test('rejects offsets that would leave a hole', async () => {
        const url = await begin()

        expect((await put(`${url}/level-0.bin`, Buffer.from([1]), 5)).status).toBe(400)
        expect((await put(`${url}/level-0.bin`, Buffer.from([1]), -1)).status).toBe(400)
    })

    test('rejects an upload larger than RASTER_MAX_BYTES', async () => {
        const url = await begin()
        await put(`${url}/level-0.bin`, Buffer.alloc(3000))
        const res = await put(`${url}/level-1.bin`, Buffer.alloc(2000))

        expect(res.status).toBe(413)
    })

    test('rejects a request without a length', async () => {
        const url = await begin()
        const res = await authed().put(`${url}/level-0.bin?offset=0`).set('Transfer-Encoding', 'chunked').send('')

        expect([400, 411]).toContain(res.status)
    })

    test('aborts an upload and removes its files', async () => {
        const url = await begin()
        await put(`${url}/level-0.bin`, level0)

        expect((await authed().delete(url)).status).toBe(204)
        expect((await authed().post(`${url}/commit`)).status).toBe(404)
    })

    test('rejects unknown uploads and unsafe ids', async () => {
        expect((await authed().post(`/${ID}/raster/uploads/0123456789abcdef/commit`)).status).toBe(404)
        expect((await authed().post(`/${ID}/raster/uploads/nothex/commit`)).status).toBe(400)
        expect((await authed('bad.id').post('/bad.id/raster/uploads')).status).toBe(400)
        expect((await request(app).get('/bad.id/raster/index.json')).status).toBe(400)
    })
})

describe('stale upload cleanup', () => {
    test('removes temporary folders older than a day', () => {
        const dir = path.join(uploadsDir, `${TMP_PREFIX}${ID}-aaaaaaaaaaaaaaaa`)
        fs.mkdirSync(dir)
        removeStaleUploads(uploadsDir, Date.now())
        expect(fs.existsSync(dir)).toBe(true)

        removeStaleUploads(uploadsDir, Date.now() + 25 * 60 * 60 * 1000)
        expect(fs.existsSync(dir)).toBe(false)
    })

    test('removes picture uploads left behind older than a day', () => {
        const file = path.join(uploadsDir, `${PHOTO_TMP_PREFIX}${ID}-aaaaaaaaaaaaaaaa.png`)
        fs.writeFileSync(file, png)
        removeStaleUploads(uploadsDir, Date.now())
        expect(fs.existsSync(file)).toBe(true)

        removeStaleUploads(uploadsDir, Date.now() + 25 * 60 * 60 * 1000)
        expect(fs.existsSync(file)).toBe(false)
    })
})

describe('browser libraries', () => {
    test('serves the geotiff and proj4 browser builds', async () => {
        expect((await request(app).get('/vendor/geotiff/geotiff.js')).status).toBe(200)
        expect((await request(app).get('/vendor/proj4/proj4.js')).status).toBe(200)
    })
})
