/**
 * @jest-environment jsdom
 */
import { readEditToken, withEditToken, authFetch } from '../../../visualization/ui/public/src/editAuth.js'

function setToken(content) {
    document.head.innerHTML = `<meta id="edit-token" content="${content}">`
}

afterEach(() => {
    document.head.innerHTML = ''
    delete global.fetch
})

describe('editor requests carry the edit token', () => {
    test('reads the token the server rendered', () => {
        setToken('abc.def.ghi')
        expect(readEditToken()).toBe('abc.def.ghi')
    })

    test('a page without a token, such as a participant view, sends no header', () => {
        expect(readEditToken()).toBe('')
        const options = { method: 'PUT' }
        expect(withEditToken(options)).toBe(options)
    })

    test('adds the header and keeps the caller\'s headers', () => {
        const options = withEditToken({ method: 'PUT', headers: { 'Content-type': 'application/json' } }, 'tok')
        expect(options).toEqual({
            method: 'PUT',
            headers: { 'Content-type': 'application/json', Authorization: 'Bearer tok' }
        })
    })

    test('authFetch sends the page token to fetch', async () => {
        setToken('tok')
        global.fetch = jest.fn().mockResolvedValue({ ok: true })
        await authFetch('/42', { method: 'POST' })
        expect(global.fetch).toHaveBeenCalledWith('/42', { method: 'POST', headers: { Authorization: 'Bearer tok' } })
    })
})
