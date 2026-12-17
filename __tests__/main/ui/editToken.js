process.env.SECRET_KEY = 'jest-edit-token-secret'

const { editTokenFor } = require('../../../main/ui/editToken')
const { verifyEditToken } = require('../../../visualization/ui/lib/editToken')

describe('editTokenFor', () => {
    test('signs a token the visualization UI accepts for that content id', () => {
        expect(verifyEditToken(editTokenFor(7))).toBe('7')
    })

    test('gives no token when the page has no visualization', () => {
        for (const id of [undefined, null, '']) expect(editTokenFor(id)).toBe('')
    })

    test('gives no token, rather than failing the page, when signing fails', () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        const sign = () => { throw new Error('SECRET_KEY is not set') }
        expect(editTokenFor(7, sign)).toBe('')
        expect(error).toHaveBeenCalled()
        error.mockRestore()
    })
})
