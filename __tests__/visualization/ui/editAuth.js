// Set before the server loads, which reads them once at startup.
process.env.SECRET_KEY = 'jest-edit-token-secret'
process.env.PHOTO_MAX_BYTES = '1024'

// visual-api and main-api are not running in unit tests, so both clients are mocked.
jest.mock('axios', () => {
    const instance = { get: jest.fn(), post: jest.fn(), put: jest.fn() }
    return { create: jest.fn(() => instance), get: jest.fn(), instance }
})

const fs = require('fs')
const path = require('path')
const jwt = require('jsonwebtoken')
const request = require('supertest')
const axios = require('axios')
const app = require('../../../visualization/ui/server')
const { signEditToken, verifyEditToken, EDIT_AUDIENCE } = require('../../../visualization/ui/lib/editToken')

const uploadsDir = path.join(__dirname, '../../../visualization/ui/uploads')
const ID = 'jest-edit-auth'
const OTHER_ID = 'jest-edit-auth-other'
const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)

const bearer = token => `Bearer ${token}`
const asPng = name => ({ filename: name, contentType: 'image/png' })

function cleanUp() {
    for (const name of fs.readdirSync(uploadsDir)) {
        if (name.includes(ID)) fs.rmSync(path.join(uploadsDir, name), { recursive: true, force: true })
    }
}

beforeEach(() => {
    cleanUp()
    jest.clearAllMocks()
    axios.instance.get.mockResolvedValue({ data: { svg: '<svg></svg>', detailsOnHover: false } })
    axios.instance.post.mockResolvedValue({ data: { uploadId: 'u1' } })
    axios.instance.put.mockResolvedValue({ data: {} })
})
afterAll(cleanUp)

// Every write route, as the editor's browser code calls it.
const writeRoutes = [
    ['put', `/${ID}`],
    ['post', '/'],
    ['post', `/${ID}/photo`],
    ['post', `/${ID}/upload/init`],
    ['post', `/${ID}/upload/chunk`],
    ['post', `/${ID}/upload/finalize`],
    ['post', `/${ID}/raster/uploads`],
    ['put', `/${ID}/raster/uploads/0123456789abcdef/index.json?offset=0`],
    ['post', `/${ID}/raster/uploads/0123456789abcdef/commit`],
    ['delete', `/${ID}/raster/uploads/0123456789abcdef`]
]

describe('edit tokens', () => {
    test('a signed token allows exactly its own content id', () => {
        expect(verifyEditToken(signEditToken(42))).toBe('42')
    })

    test('a login JWT, a forged token, an expired token and no token are all refused', () => {
        const login = jwt.sign({ sub: 1 }, process.env.SECRET_KEY, { expiresIn: '24h' })
        const forged = jwt.sign({ cid: ID }, 'not-the-secret', { audience: EDIT_AUDIENCE })
        const expired = jwt.sign({ cid: ID, exp: Math.floor(Date.now() / 1000) - 10 }, process.env.SECRET_KEY, { audience: EDIT_AUDIENCE })
        for (const token of [login, forged, expired, '', undefined, 'garbage']) {
            expect(verifyEditToken(token)).toBeNull()
        }
    })

    test('without SECRET_KEY no token is signed or accepted', () => {
        const token = signEditToken(ID)
        const saved = process.env.SECRET_KEY
        delete process.env.SECRET_KEY
        try {
            expect(() => signEditToken(ID)).toThrow(/SECRET_KEY/)
            expect(verifyEditToken(token)).toBeNull()
        } finally {
            process.env.SECRET_KEY = saved
        }
    })
})

describe('writes without a valid edit token', () => {
    test.each(writeRoutes)('%s %s without a token returns 401 and changes nothing', async (method, url) => {
        const res = await request(app)[method](url).send({ svg: '<svg/>' })
        expect(res.status).toBe(401)
        expect(axios.instance.put).not.toHaveBeenCalled()
        expect(axios.instance.post).not.toHaveBeenCalled()
    })

    test.each(writeRoutes)('%s %s with a login JWT returns 401', async (method, url) => {
        const login = jwt.sign({ sub: 1 }, process.env.SECRET_KEY, { expiresIn: '24h' })
        const res = await request(app)[method](url).set('Authorization', bearer(login)).send({})
        expect(res.status).toBe(401)
    })

    test.each(writeRoutes.filter(([, url]) => url !== '/'))(
        '%s %s with a token for another visualization returns 403',
        async (method, url) => {
            const res = await request(app)[method](url).set('Authorization', bearer(signEditToken(OTHER_ID))).send({})
            expect(res.status).toBe(403)
            expect(axios.instance.put).not.toHaveBeenCalled()
        }
    )

    test('POST / names no visualization, so no token allows it', async () => {
        const res = await request(app).post('/').set('Authorization', bearer(signEditToken(ID))).send({})
        expect(res.status).toBe(403)
        expect(axios.instance.post).not.toHaveBeenCalled()
    })

    test('an unauthorized photo upload leaves the current photo in place', async () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), png)
        const res = await request(app).post(`/${ID}/photo`).attach('file', png, asPng(`${ID}.png`))
        expect(res.status).toBe(401)
        expect(fs.existsSync(path.join(uploadsDir, `${ID}.png`))).toBe(true)
    })
})

describe('writes by the owner', () => {
    const auth = () => bearer(signEditToken(ID))

    test('PUT saves through visual-api and touches the main API', async () => {
        const res = await request(app).put(`/${ID}`).set('Authorization', auth()).send({ svg: '<svg/>' })
        expect(res.status).toBe(204)
        expect(axios.instance.put).toHaveBeenCalledWith(`/${ID}`, { svg: '<svg/>' })
        expect(axios.instance.post).toHaveBeenCalledWith(`/visualizations/content/${ID}/touch`)
    })

    test('chunked upload init, chunk and finalize succeed', async () => {
        const init = await request(app).post(`/${ID}/upload/init`).set('Authorization', auth()).send({ totalChunks: 1 })
        expect(init.status).toBe(200)
        expect(init.body).toEqual({ uploadId: 'u1' })
        const chunk = await request(app).post(`/${ID}/upload/chunk`).set('Authorization', auth()).send({ uploadId: 'u1', chunkIndex: 0, data: '<svg/>' })
        expect(chunk.status).toBe(200)
        const finalize = await request(app).post(`/${ID}/upload/finalize`).set('Authorization', auth()).send({ uploadId: 'u1' })
        expect(finalize.status).toBe(204)
    })

    test('a TIFF upload can be started', async () => {
        const res = await request(app).post(`/${ID}/raster/uploads`).set('Authorization', auth())
        expect(res.status).toBe(201)
    })
})

describe('photo upload', () => {
    const auth = () => bearer(signEditToken(ID))
    const stored = name => fs.existsSync(path.join(uploadsDir, name))

    test('a PNG is stored under the route id, whatever the file is called', async () => {
        const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth())
            .attach('file', png, asPng(`${OTHER_ID}.png`))
        expect(res.status).toBe(200)
        expect(stored(`${ID}.png`)).toBe(true)
        expect(stored(`${OTHER_ID}.png`)).toBe(false)
        expect(fs.readdirSync(uploadsDir).some(name => name.startsWith('.tmp-photo-'))).toBe(false)
    })

    test('a JPEG replaces an earlier PNG', async () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), png)
        const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth())
            .attach('file', png, { filename: 'photo.jpeg', contentType: 'image/jpeg' })
        expect(res.status).toBe(200)
        expect(stored(`${ID}.jpg`)).toBe(true)
        expect(stored(`${ID}.png`)).toBe(false)
    })

    test('a PNG upload removes an earlier TIFF\'s tiles', async () => {
        fs.mkdirSync(path.join(uploadsDir, `${ID}.raster`), { recursive: true })
        const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth())
            .attach('file', png, asPng('photo.png'))
        expect(res.status).toBe(200)
        expect(stored(`${ID}.png`)).toBe(true)
        expect(stored(`${ID}.raster`)).toBe(false)
    })

    test('if the new image cannot be moved into place, the current photo stays', async () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.jpg`), png)
        const rename = jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
            throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        })
        try {
            const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth())
                .attach('file', png, asPng('photo.png'))
            expect(res.status).toBe(500)
        } finally {
            rename.mockRestore()
        }
        expect(stored(`${ID}.jpg`)).toBe(true)
        expect(fs.readdirSync(uploadsDir).some(name => name.startsWith('.tmp-photo-'))).toBe(false)
    })

    test('a file that is not PNG or JPEG gets 415 and the current photo stays', async () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), png)
        const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth())
            .attach('file', Buffer.from('<html></html>'), { filename: 'page.html', contentType: 'text/html' })
        expect(res.status).toBe(415)
        expect(stored(`${ID}.png`)).toBe(true)
        expect(stored(`${ID}.html`)).toBe(false)
    })

    test('a file over PHOTO_MAX_BYTES gets 413 and the current photo stays', async () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), png)
        const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth())
            .attach('file', Buffer.alloc(2048), asPng('big.png'))
        expect(res.status).toBe(413)
        expect(fs.readFileSync(path.join(uploadsDir, `${ID}.png`))).toEqual(png)
        expect(fs.readdirSync(uploadsDir).some(name => name.startsWith('.tmp-photo-'))).toBe(false)
    })

    test('a request with no file gets 400', async () => {
        const res = await request(app).post(`/${ID}/photo`).set('Authorization', auth()).field('note', 'x')
        expect(res.status).toBe(400)
    })
})

describe('reads stay open to participants', () => {
    test('the viewer, SVG data and photo load without a token', async () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), png)
        expect((await request(app).get(`/${ID}?participant=true`)).status).toBe(200)
        expect((await request(app).get(`/${ID}/svg-data`)).status).toBe(200)
        expect((await request(app).get(`/${ID}/photo`)).status).toBe(200)
    })

    test('the editor page renders a token only when it is for this visualization', async () => {
        const token = signEditToken(ID)
        const own = await request(app).get(`/${ID}?editor=true&editToken=${token}`)
        expect(own.status).toBe(200)
        expect(own.headers['referrer-policy']).toBe('no-referrer')
        expect(own.text).toContain(`<meta id="edit-token" content="${token}">`)

        const other = await request(app).get(`/${ID}?editor=true&editToken=${signEditToken(OTHER_ID)}`)
        expect(other.text).toContain('<meta id="edit-token" content="">')

        const injected = await request(app).get(`/${ID}?editor=true&editToken="><script>`)
        expect(injected.text).toContain('<meta id="edit-token" content="">')
    })
})
