const { applyDefaultName, DEFAULT_NAMES } = require('../../../main/ui/defaultName')

function applied(resource, id, body) {
    applyDefaultName(resource, id, body)
    return body
}

describe('applyDefaultName', () => {
    test.each(['visualizations', 'surveyDesigns'])('names a new %s created without a name', (resource) => {
        expect(applied(resource, undefined, {})).toEqual({ name: DEFAULT_NAMES[resource] })
    })

    test('names a new survey design created with a blank name', () => {
        expect(applied('surveyDesigns', undefined, { name: '   ' })).toEqual({ name: 'Untitled Survey' })
    })

    test('keeps a name that was given', () => {
        expect(applied('surveyDesigns', undefined, { name: 'Wildfire risk' })).toEqual({ name: 'Wildfire risk' })
    })

    // Survey Settings posts title, introText and conclusionText only
    test('does not rename a survey design when saving its settings', () => {
        const settings = { title: 'Wildfire survey', introText: 'Hi', conclusionText: 'Thanks' }

        expect(applied('surveyDesigns', '4', { ...settings })).toEqual(settings)
    })

    test('names a survey design renamed to a blank name', () => {
        expect(applied('surveyDesigns', '4', { name: '' })).toEqual({ name: 'Untitled Survey' })
    })

    test('names a survey published with a blank name', () => {
        const body = { name: '', openDateTime: '2026-12-12T10:00' }

        expect(applied('surveyDesigns', '4', body).name).toBe('Untitled Survey')
    })

    test('leaves other actions on a survey design alone, such as adding a question', () => {
        expect(applied('surveyDesigns', '4', { openInEditor: 'true' })).toEqual({ openInEditor: 'true' })
    })

    test('leaves resources without a default name alone', () => {
        expect(applied('questions', undefined, {})).toEqual({})
    })
})
