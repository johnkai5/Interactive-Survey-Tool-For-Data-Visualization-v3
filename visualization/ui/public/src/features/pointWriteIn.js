import { visualizationElement, visualContainer, page, wrapper, autosave, sourceType } from "../visualizer.js"
import { findVisualElement } from "./elementEvents.js"
import { actionHistory } from "./actionHistory.js"

export const POINT_WRITE_IN_MODE = "selectPointsWriteIn"

export const POINT_WRITE_IN_EDITOR = "pointWriteInEditor"

const PROMPTS_ATTRIBUTE = "data-write-in-prompts"

function elementPrompts(element) {
    if (!element) return []
    try {
        const prompts = JSON.parse(element.getAttribute(PROMPTS_ATTRIBUTE))
        return Array.isArray(prompts) ? prompts.filter(prompt => typeof prompt === "string") : []
    } catch {
        return []
    }
}

export const pointWriteIn = (visualizer) => {
    const decorated = Object.create(visualizer)
    let selected = []
    let activeId = null
    let max = 0
    let ready = false
    let panel
    let mouseDrag = false
    let editorTool

    function selectableElement(id) {
        const element = visualizationElement.getElementById(id)
        return element && element.localName !== "foreignObject" &&
            visualizationElement.isSelectable(element) ? element : null
    }

    function positionPanel(element) {
        const target = element.getBoundingClientRect()
        const frame = wrapper.getBoundingClientRect()
        const left = target.right - frame.left + 8
        const top = target.top - frame.top

        panel.style.left = `${Math.max(0, Math.min(left, frame.width - panel.offsetWidth))}px`
        panel.style.top = `${Math.max(0, Math.min(top, frame.height - panel.offsetHeight))}px`
    }

    function render() {
        const ids = new Set(selected.map(answer => answer.id))
        for (const element of visualizationElement.visualElements) {
            element.classList.toggle("selected", ids.has(element.getAttribute("visualId")))
        }

        const current = selected.find(answer => answer.id === activeId)
        const content = panel.querySelector(".card-body")

        content.replaceChildren()
        panel.hidden = !current?.answers.length
        if (panel.hidden) return

        for (const answer of current.answers) {
            const label = document.createElement("label")
            label.className = "d-block mb-3"
            label.textContent = answer.prompt

            const input = document.createElement("textarea")
            input.className = "form-control mt-2"
            input.value = answer.text
            input.addEventListener("change", () => {
                actionHistory.capture(receiver, () => {
                    answer.text = input.value
                })
            })

            label.appendChild(input)
            content.appendChild(label)
        }

        const deselect = document.createElement("button")
        deselect.type = "button"
        deselect.className = "btn btn-outline-secondary"
        deselect.textContent = "Deselect area"
        deselect.addEventListener("click", () => deselectArea(current.id))
        content.appendChild(deselect)

        const element = selectableElement(current.id)
        if (element) positionPanel(element)
    }

    const receiver = {
        read() {
            return selected
        },
        restore(saved) {
            selected = saved.map(entry => ({
                id: entry.id,
                answers: elementPrompts(selectableElement(entry.id)).map((prompt, index) => ({
                    prompt,
                    text: entry.answers?.[index]?.prompt === prompt
                        ? entry.answers[index].text
                        : ""
                }))
            }))
            render()
        }
    }

    function deselectArea(id) {
        if (panel.contains(document.activeElement)) document.activeElement.blur()
        activeId = null
        actionHistory.capture(receiver, () => {
            receiver.restore(selected.filter(answer => answer.id !== id))
        })
    }

    decorated.loadPointWriteInAnswers = function({ points, max: limit }) {
        max = Number(limit)
        activeId = null
        receiver.restore(points.filter(entry => typeof entry?.id === "string" && selectableElement(entry.id)))
        actionHistory.clear()
        ready = true
    }

    decorated.getPointWriteInAnswers = function() {
        if (panel.contains(document.activeElement)) document.activeElement.blur()
        return receiver.read()
    }

    decorated.onFirstLoadSvg = function() {
        visualizer.onFirstLoadSvg()
        if (page.mode !== POINT_WRITE_IN_MODE && !wrapper.classList.contains("editor")) return

        panel = document.getElementById("point-write-in-answers")
        panel.addEventListener("mousedown", event => event.stopPropagation())
        panel.addEventListener("keydown", event => {
            if (event.key !== "Escape") return
            document.activeElement.blur()
            if (page.mode === POINT_WRITE_IN_EDITOR) {
                panel.hidden = true
            } else {
                activeId = null
                render()
            }
        })

        visualContainer.addEventListener("mousedown", () => {
            mouseDrag = false
        })
        visualContainer.addEventListener("mousemove", () => {
            mouseDrag = true
        })

        visualContainer.addEventListener("click", event => {
            if (mouseDrag) return
            const element = findVisualElement(event.target, visualizationElement.svg)
            const id = element?.getAttribute("visualId")
            if (page.mode === POINT_WRITE_IN_EDITOR && sourceType() !== "tiff") {
                if (id != null && selectableElement(id)) editPrompts(element)
                return
            }
            if (!ready || page.mode !== POINT_WRITE_IN_MODE) return

            if (panel.contains(document.activeElement)) document.activeElement.blur()
            if (id == null || !selectableElement(id)) {
                activeId = null
                render()
                return
            }

            const alreadySelected = selected.some(answer => answer.id === id)
            if (!alreadySelected && max > 0 && selected.length >= max) return
            activeId = id
            if (alreadySelected && elementPrompts(element).length === 0) {
                deselectArea(id)
            } else if (alreadySelected) {
                render()
            } else {
                actionHistory.capture(receiver, () => receiver.restore([...selected, { id }]))
            }
        })

        if (page.mode !== POINT_WRITE_IN_MODE) return
        page.addOption("Clear All Selections", POINT_WRITE_IN_MODE, () => {
            if (panel.contains(document.activeElement)) document.activeElement.blur()
            activeId = null
            actionHistory.capture(receiver, () => receiver.restore([]))
        })
    }

    decorated.onChangeMode = function() {
        visualizer.onChangeMode()
        if (panel && wrapper.classList.contains("editor")) panel.hidden = true
        if (page.mode === POINT_WRITE_IN_EDITOR && !editorTool && sourceType() !== "tiff") {
            editorTool = page.addTool("Write-In Questions", POINT_WRITE_IN_EDITOR)
        }
        if (page.mode === POINT_WRITE_IN_EDITOR && editorTool) editorTool.hidden = false
    }

    decorated.hidePointWriteInEditor = function() {
        if (editorTool) editorTool.hidden = true
        if (page.mode === POINT_WRITE_IN_EDITOR) page.mode = "detailEditor"
    }

    function editPrompts(element) {
        const label = document.createElement("label")
        label.className = "d-block"
        label.textContent = "Questions for this area (one per line)"
        const input = document.createElement("textarea")
        input.className = "form-control mt-2"
        input.value = elementPrompts(element).join("\n")
        label.appendChild(input)

        const save = document.createElement("button")
        save.type = "button"
        save.className = "btn btn-primary"
        save.textContent = "Save"
        save.addEventListener("click", () => {
            const prompts = input.value.split("\n").map(prompt => prompt.trim()).filter(Boolean)
            if (prompts.length) element.setAttribute(PROMPTS_ATTRIBUTE, JSON.stringify(prompts))
            else element.removeAttribute(PROMPTS_ATTRIBUTE)
            panel.hidden = true
            autosave.save()
        })

        const cancel = document.createElement("button")
        cancel.type = "button"
        cancel.className = "btn btn-outline-secondary"
        cancel.textContent = "Cancel"
        cancel.addEventListener("click", () => { panel.hidden = true })

        const buttons = document.createElement("div")
        buttons.className = "d-flex flex-wrap gap-2 mt-3"
        buttons.append(save, cancel)

        const content = panel.querySelector(".card-body")
        content.replaceChildren(label, buttons)
        panel.hidden = false
        positionPanel(element)
        input.focus()
    }

    return decorated
}
