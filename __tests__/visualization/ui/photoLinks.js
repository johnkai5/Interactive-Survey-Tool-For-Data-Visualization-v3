// Picture visuals saved the full address they were uploaded on. These tests cover
// serving those links relative to the visual app, and rendering PNGs without the old host.

// visual-api is not running in unit tests, so its client is mocked.
jest.mock('axios', () => {
    const instance = { get: jest.fn(), post: jest.fn(), put: jest.fn() }
    return { create: jest.fn(() => instance), get: jest.fn(), instance }
})

const fs = require('fs')
const path = require('path')
const request = require('supertest')
const axios = require('axios')
const app = require('../../../visualization/ui/server')
const { relativizePhotoLinks, photoIdFromLink, readPhotoDataUri } = require('../../../visualization/ui/lib/photoLinks')

const uploadsDir = path.join(__dirname, '../../../visualization/ui/uploads')
const ID = 'jest-photo-links'
const DEAD_HOST = 'https://old-tunnel.trycloudflare.com'
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

// The SVG the editor saves for a picture visual
function pictureSvg(src, raster) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"${raster ? ` data-raster="${raster}"` : ''}>` +
        `<foreignObject x="0" y="0" width="1" height="1"><img xmlns="http://www.w3.org/1999/xhtml" src="${src}" /></foreignObject></svg>`
}

function cleanUp() {
    for (const name of fs.readdirSync(uploadsDir)) {
        if (name.includes(ID)) fs.rmSync(path.join(uploadsDir, name), { recursive: true, force: true })
    }
}

beforeEach(() => {
    cleanUp()
    jest.clearAllMocks()
})
afterAll(cleanUp)

describe('relativizePhotoLinks', () => {
    test.each([
        ['a tunnel address', `${DEAD_HOST}/35/photo`],
        ['localhost', 'http://localhost:8000/35/photo'],
        ['an address that is already relative', '/35/photo']
    ])('serves a picture link saved with %s as /<id>/photo', (_, src) => {
        expect(relativizePhotoLinks(pictureSvg(src))).toBe(pictureSvg('/35/photo'))
    })

    test('keeps the id of the original upload in a copied visual', () => {
        expect(relativizePhotoLinks(pictureSvg(`${DEAD_HOST}/35/photo`))).toContain('src="/35/photo"')
    })

    test('makes TIFF tile links relative and keeps their version', () => {
        const svg = pictureSvg(`${DEAD_HOST}/35/photo`, `${DEAD_HOST}/35/raster?v=mxp552vv`)

        expect(relativizePhotoLinks(svg)).toBe(pictureSvg('/35/photo', '/35/raster?v=mxp552vv'))
    })

    test('leaves other links alone', () => {
        const svg = '<svg><image href="https://example.com/35/photo"/><img src="https://example.com/logo.png"/></svg>'

        expect(relativizePhotoLinks(svg)).toBe(svg)
    })

    test.each([undefined, null, ''])('passes %p through', svg => {
        expect(relativizePhotoLinks(svg)).toBe(svg)
    })
})

describe('photoIdFromLink', () => {
    test.each([
        [`${DEAD_HOST}/35/photo`, '35'],
        ['/35/photo', '35'],
        ['http://localhost:8000/abc_1-2/photo?x=1', 'abc_1-2']
    ])('reads the id from %s', (link, id) => {
        expect(photoIdFromLink(link)).toBe(id)
    })

    test.each([
        ['a link that is not a picture', `${DEAD_HOST}/35/raster`],
        ['a path that tries to leave the uploads folder', '/..%2F..%2Fsecret/photo'],
        ['nothing', undefined]
    ])('returns null for %s', (_, link) => {
        expect(photoIdFromLink(link)).toBeNull()
    })
})

describe('readPhotoDataUri', () => {
    test('reads the picture from the uploads folder whatever host the link names', () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), Buffer.from(PNG_BASE64, 'base64'))

        expect(readPhotoDataUri(uploadsDir, `${DEAD_HOST}/${ID}/photo`)).toBe(`data:image/png;base64,${PNG_BASE64}`)
    })

    test('labels a JPEG as one', () => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.jpg`), Buffer.from('jpeg'))

        expect(readPhotoDataUri(uploadsDir, `/${ID}/photo`)).toMatch(/^data:image\/jpeg;base64,/)
    })

    test('returns null when the picture is missing', () => {
        expect(readPhotoDataUri(uploadsDir, `/${ID}/photo`)).toBeNull()
    })
})

describe('routes', () => {
    test('GET /:id/svg-data serves picture links relative to the visual app', async () => {
        axios.instance.get.mockResolvedValue({ data: { svg: pictureSvg(`${DEAD_HOST}/35/photo`), detailsOnHover: true } })

        const res = await request(app).get('/40/svg-data')

        expect(res.status).toBe(200)
        expect(res.body).toEqual({ svg: pictureSvg('/35/photo'), detailsOnHover: true })
    })

    test.each([
        ['marked.png', 'points='],
        ['marked-region.png', 'regions=']
    ])('GET /:id/%s renders the picture without contacting the saved host', async (route, query) => {
        fs.writeFileSync(path.join(uploadsDir, `${ID}.png`), Buffer.from(PNG_BASE64, 'base64'))
        axios.instance.get.mockResolvedValue({ data: { svg: pictureSvg(`${DEAD_HOST}/${ID}/photo`) } })

        const res = await request(app).get(`/${ID}/${route}?${query}`)

        expect(res.status).toBe(200)
        expect(res.headers['content-type']).toBe('image/png')
        expect(axios.get).not.toHaveBeenCalled()
    })

    test.each(['marked.png', 'marked-region.png'])('GET /:id/%s answers 404 when the picture is missing', async route => {
        axios.instance.get.mockResolvedValue({ data: { svg: pictureSvg(`/${ID}/photo`) } })

        const res = await request(app).get(`/${ID}/${route}`)

        expect(res.status).toBe(404)
    })
})
