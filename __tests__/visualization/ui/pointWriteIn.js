/** @jest-environment jsdom */

jest.mock("../../../visualization/ui/public/src/visualizer.js", () => ({
    visualizationElement: {},
    visualContainer: globalThis.document.createElement("div"),
    wrapper: globalThis.document.createElement("div"),
    page: { mode: "selectPointsWriteIn", addOption: jest.fn(), addTool: jest.fn(() => ({})) },
    autosave: { save: jest.fn() },
    sourceType: () => "image"
}))

import { pointWriteIn } from "../../../visualization/ui/public/src/features/pointWriteIn.js"
import { actionHistory } from "../../../visualization/ui/public/src/features/actionHistory.js"
import { visualizationElement, visualContainer, wrapper, page, autosave } from "../../../visualization/ui/public/src/visualizer.js"

const decorated = pointWriteIn({ onFirstLoadSvg() {}, onChangeMode() {} })
let panel
let first
let second
let background

beforeAll(() => {
    document.body.appendChild(wrapper)
    wrapper.appendChild(visualContainer)
    panel = document.createElement("div")
    panel.id = "point-write-in-answers"
    panel.innerHTML = '<div class="card-body"></div>'
    wrapper.appendChild(panel)
    decorated.onFirstLoadSvg()
})

beforeEach(() => {
    visualContainer.innerHTML = `<svg>
        <rect class="visual-element selectable" visualId="1"></rect>
        <rect class="visual-element selectable" visualId="2"></rect>
        <rect class="visual-element" visualId="3"></rect>
    </svg>`
    const svg = visualContainer.firstElementChild
    const elements = Array.from(svg.children)
    ;[first, second, background] = elements
    elements.forEach((element, index) => element.setAttribute("visualId", String(index + 1)))

    Object.assign(visualizationElement, {
        svg,
        visualElements: elements,
        getElementById: id => elements.find(element => element.getAttribute("visualId") === id),
        isSelectable: element => element.classList.contains("selectable")
    })
    first.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    first.setAttribute("data-write-in-prompts", '["Why?"]')
    second.setAttribute("data-write-in-prompts", '["What did you see?","How?"]')
    decorated.loadPointWriteInAnswers({ points: [], max: 2 })
})

test("only selectable areas can be selected and the popup shows that area's saved answer", () => {
    background.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(decorated.getPointWriteInAnswers()).toEqual([])
    expect(panel.hidden).toBe(true)

    first.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    const input = panel.querySelector("textarea")
    input.value = "First area"
    input.dispatchEvent(new Event("change"))
    second.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(panel.querySelector("textarea").value).toBe("")
    expect(Array.from(panel.querySelectorAll("label"), label => label.textContent))
        .toEqual(["What did you see?", "How?"])

    first.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(panel.querySelector("textarea").value).toBe("First area")
    expect(first.classList.contains("selected")).toBe(true)
    expect(second.classList.contains("selected")).toBe(true)
    expect(visualContainer.querySelector(".mark")).toBeNull()

    const clear = page.addOption.mock.calls[0][2]
    clear()
    expect(first.classList.contains("selected")).toBe(false)
    actionHistory.undo()
    expect(first.classList.contains("selected")).toBe(true)
    expect(decorated.getPointWriteInAnswers()[0].answers[0].text).toBe("First area")
})

test("dragging over a selectable area does not select it", () => {
    first.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    first.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }))
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(decorated.getPointWriteInAnswers()).toEqual([])

    first.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(decorated.getPointWriteInAnswers()[0].id).toBe("1")
})

test("a single selection with zero prompts has no popup", () => {
    first.removeAttribute("data-write-in-prompts")
    decorated.loadPointWriteInAnswers({ points: [], max: 1 })
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    second.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(decorated.getPointWriteInAnswers()).toEqual([{ id: "1", answers: [] }])
    expect(panel.hidden).toBe(true)
})

test("loaded text is restored by element ID and invalid or old coordinates are ignored", () => {
    const area = { id: "2", answers: [{ prompt: "What did you see?", text: "Saved" }] }
    decorated.loadPointWriteInAnswers({
        points: [{ id: "3", answers: [] }, { x: 10, y: 20 }, area],
        max: 2
    })
    expect(decorated.getPointWriteInAnswers()).toEqual([{
        ...area, answers: [...area.answers, { prompt: "How?", text: "" }]
    }])
    second.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    expect(panel.querySelector("textarea").value).toBe("Saved")
})

test("the editor saves prompts on the clicked element only", () => {
    wrapper.classList.add("editor")
    page.mode = "pointWriteInEditor"
    decorated.onChangeMode()
    first.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    const input = panel.querySelector("textarea")
    expect(input.value).toBe("Why?")
    input.value = "First question?\n\nSecond question?"
    panel.querySelector("button").click()

    expect(JSON.parse(first.getAttribute("data-write-in-prompts")))
        .toEqual(["First question?", "Second question?"])
    expect(JSON.parse(second.getAttribute("data-write-in-prompts")))
        .toEqual(["What did you see?", "How?"])
    expect(autosave.save).toHaveBeenCalledTimes(1)
    decorated.hidePointWriteInEditor()
    expect(page.mode).toBe("detailEditor")
    wrapper.classList.remove("editor")
    page.mode = "selectPointsWriteIn"
})