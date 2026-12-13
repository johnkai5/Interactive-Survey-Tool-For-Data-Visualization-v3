/**
 * @jest-environment jsdom
 */
// Covers what the question editor submits for Save Changes, Previous Question and
// Next Question / + New Question (issue #65).

// Mirrors the parts of editquestion.handlebars that questionEdit.js reads
function renderPage({ hasPrevious = true } = {}) {
    document.body.innerHTML = `
        <form id="question-form">
            <textarea id="text"></textarea>
            <select id="type"><option value="Multiple Choice">Multiple Choice</option></select>
            <small id="type-description"></small>
            <section id="multiple-choice-section" hidden>
                <button id="add-choice-btn" type="button"></button>
                <input id="choice-input">
                <ul id="choice-list"></ul>
                <textarea id="choices"></textarea>
            </section>
            <div id="required-line"><input type="checkbox" id="required"></div>
            <input type="checkbox" id="allowComment">
            <div id="commentDiv"><input id="commentText"></div>
            <div id="min-line"><label id="min-label"></label><input type="number" id="min" value="0"></div>
            <div id="max-line"><label id="max-label"></label><input type="number" id="max" value="0"></div>
            <select id="visualizationId" name="visualizationId">
                <option value=""></option>
                <option value="3">Chart</option>
            </select>
            <input type="hidden" id="next-action" name="nextAction" value="">
            ${hasPrevious ? '<button id="previous-question-button" type="button"></button>' : ''}
            <button id="save-question-button"></button>
            <button id="next-question-button" type="button"></button>
        </form>
    `
    // Runs only this load's setup: earlier tests' listeners stay on the shared document, and firing
    // DOMContentLoaded again would attach their click handlers to this page too
    const addListener = jest.spyOn(document, "addEventListener")
    jest.isolateModules(() => require('../../../main/ui/public/src/questionEdit.js'))
    const [, setUpPage] = addListener.mock.calls.find(([type]) => type === "DOMContentLoaded")
    addListener.mockRestore()
    setUpPage()

    // jsdom does not implement form navigation, so record what would have been sent
    const submitted = []
    const form = document.getElementById("question-form")
    jest.spyOn(form, "submit").mockImplementation(() => {
        submitted.push(Object.fromEntries(new FormData(form)))
    })
    return submitted
}

test.each([
    ["next-question-button", "next"],
    ["previous-question-button", "previous"]
])('%s saves the question and asks for the %s question', (buttonId, direction) => {
    const submitted = renderPage()
    document.getElementById("visualizationId").value = "3"

    document.getElementById(buttonId).click()

    expect(submitted).toHaveLength(1)
    expect(submitted[0].nextAction).toBe(direction)
    // the visualization is not imported again on save
    expect(submitted[0].visualizationId).toBe("")
})

test('the first question has no Previous button and the page still works', () => {
    const submitted = renderPage({ hasPrevious: false })

    document.getElementById("next-question-button").click()

    expect(submitted).toEqual([expect.objectContaining({ nextAction: "next" })])
})

test('Save Changes stays on the question', () => {
    const submitted = renderPage()
    // as if the browser restored the field after going back from another question
    document.getElementById("next-action").value = "next"

    document.getElementById("save-question-button").click()

    expect(submitted).toHaveLength(1)
    expect(submitted[0].nextAction).toBe("")
})

test('importing a visualization stays on the question', () => {
    const submitted = renderPage()
    document.getElementById("next-action").value = "next"

    const dropdown = document.getElementById("visualizationId")
    dropdown.value = "3"
    dropdown.dispatchEvent(new Event("change"))

    expect(submitted).toHaveLength(1)
    expect(submitted[0].nextAction).toBe("")
    expect(submitted[0].visualizationId).toBe("3")
})
