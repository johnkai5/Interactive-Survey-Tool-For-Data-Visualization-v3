// Covers the server side of the question editor's Previous and Next / + New Question buttons (issue #65).
const { takeNavigationRequest, findNeighbors, navigationTarget } = require('../../../main/ui/questionNavigation')

describe('takeNavigationRequest', () => {
    test.each(["previous", "next"])('returns %p and removes the field', (direction) => {
        const body = { text: "Q1", nextAction: direction }
        expect(takeNavigationRequest(body)).toBe(direction)
        expect(body).toEqual({ text: "Q1" })
    })

    test.each(["", undefined, "newQuestion", "somewhere"])('treats nextAction %p as a plain save', (nextAction) => {
        const body = { text: "Q1", nextAction }
        expect(takeNavigationRequest(body)).toBeNull()
        expect(body).not.toHaveProperty("nextAction")
    })
})

describe('findNeighbors', () => {
    // Deliberately out of order: neighbors follow question number, not list position or id
    const questions = [
        { id: 30, number: 3 },
        { id: 10, number: 1 },
        { id: 20, number: 2 }
    ]

    test('finds both neighbors of a middle question', () => {
        expect(findNeighbors(questions, 20)).toEqual({ previous: { id: 10, number: 1 }, next: { id: 30, number: 3 } })
    })

    test('the first question has no previous', () => {
        expect(findNeighbors(questions, 10).previous).toBeNull()
    })

    test('the last question has no next', () => {
        expect(findNeighbors(questions, 30).next).toBeNull()
    })

    test('matches an id given as a string, as it comes from the URL', () => {
        expect(findNeighbors(questions, "20").next).toEqual({ id: 30, number: 3 })
    })

    test('a question missing from the list has no neighbors', () => {
        expect(findNeighbors(questions, 99)).toEqual({ previous: null, next: null })
    })
})

describe('navigationTarget', () => {
    const auth = { headers: { Authorization: "Bearer token" } }

    function fakeApi(questions) {
        return {
            get: jest.fn(async (url) => url.startsWith("/questions/")
                ? { data: { id: Number(url.split("/")[2]), surveyDesignId: 9 } }
                : { data: { questions } }),
            post: jest.fn().mockResolvedValue({ data: { id: 50 } })
        }
    }
    const questions = [{ id: 10, number: 1 }, { id: 20, number: 2 }]

    test('next opens the following question', async () => {
        const api = fakeApi(questions)
        await expect(navigationTarget(api, 10, "next", auth)).resolves.toBe("/questions/20")
        expect(api.get).toHaveBeenCalledWith("/surveyDesigns/9/questions", auth)
        expect(api.post).not.toHaveBeenCalled()
    })

    test('previous opens the question before', async () => {
        const api = fakeApi(questions)
        await expect(navigationTarget(api, 20, "previous", auth)).resolves.toBe("/questions/10")
    })

    test('next on the last question creates one in the same survey', async () => {
        const api = fakeApi(questions)
        await expect(navigationTarget(api, 20, "next", auth)).resolves.toBe("/questions/50")
        expect(api.post).toHaveBeenCalledWith("/surveyDesigns/9/questions", {}, auth)
    })

    test('previous on the first question stays on it', async () => {
        const api = fakeApi(questions)
        await expect(navigationTarget(api, 10, "previous", auth)).resolves.toBe("/questions/10")
        expect(api.post).not.toHaveBeenCalled()
    })

    test('creates nothing when the saved question cannot be read', async () => {
        const api = fakeApi(questions)
        api.get.mockRejectedValue(new Error("401"))
        await expect(navigationTarget(api, 20, "next", auth)).rejects.toThrow("401")
        expect(api.post).not.toHaveBeenCalled()
    })
})
