import { wrapper, visualContainer, svgElement, staticvis, sourceType } from "../visualizer.js"
import { findVisualElement } from "./elementEvents.js"
import { toggleElementSound } from "./elementSounds.js"
import { isDrag } from "./dropdownQuestionData.js"

export function spotlight(visualizer) {
    const decorated = Object.create(visualizer)

    let active = false
    let focus = null
    let pressedAt = null
    let button = null

    // Update the highlighted element
    function setFocus(element) {
        focus?.classList.remove("spotlight-focus")
        focus = element
        focus?.classList.add("spotlight-focus")

        visualContainer.classList.toggle(
            "spotlight-focused",
            !!focus
        )
    }

    function setActive(enabled) {
        active = enabled
        pressedAt = null
        button?.setAttribute("aria-pressed", String(active))
        setFocus(null)
    }

    // Ignore background images and full-size background rectangles
    function isBackground(element) {
        if (!element) return true

        if (element.closest("foreignObject, image")) return true

        if (!element.matches("rect:not(.custom)")) return false

        const box = svgElement.viewBox?.baseVal

        if (!box?.width || !box.height) return false

        const rect = element.getBBox()

        return rect.x <= box.x &&
            rect.y <= box.y &&
            rect.x + rect.width >= box.x + box.width &&
            rect.y + rect.height >= box.y + box.height
    }

    decorated.onPageLoadAsParticipant = function() {
        visualizer.onPageLoadAsParticipant()

        if (staticvis) return

        // Create the Highlight button
        button = document.createElement("button")
        button.type = "button"
        button.id = "spotlight-toggle"
        button.textContent = "Highlight"
        button.hidden = true

        const header = document.getElementById("button-header")
        header.append(button)

        button.onclick = () => setActive(!active)

        // Prevent region drawing while keeping mouse panning
        wrapper.addEventListener("pointerdown", event => {
            if (!active || !svgElement?.contains(event.target)) return

            event.stopImmediatePropagation()
        }, true)

        // Track the starting position without blocking panning
        wrapper.addEventListener("mousedown", event => {
            if (!active || !svgElement?.contains(event.target)) return

            pressedAt = {
                x: event.clientX,
                y: event.clientY
            }
        }, true)

        // Handle highlighting without changing survey answers
        wrapper.addEventListener("click", event => {
            if (!active || !svgElement?.contains(event.target)) return

            event.stopImmediatePropagation()

            const dragged = isDrag(pressedAt, {
                x: event.clientX,
                y: event.clientY
            })

            pressedAt = null

            if (dragged) return

            const element = findVisualElement(
                event.target,
                svgElement
            )

            if (isBackground(element)) {
                setFocus(null)
                return
            }

            // Play associated sounds
            toggleElementSound(element)

            // Speaker icons only play sounds
            if (element.matches(".speaker-icon")) return

            setFocus(element === focus ? null : element)
        }, true)
    }

    // Reset temporary highlights when loading a visualization
    decorated.onLoadSvg = function() {
        visualizer.onLoadSvg()

        setActive(false)

        for (const element of svgElement.querySelectorAll(".spotlight-focus")) {
            element.classList.remove("spotlight-focus")
        }

        if (!button) return

        button.hidden = sourceType() === "tiff" ||
            !svgElement.querySelector(
                ".visual-element:not(.speaker-icon, foreignObject, image, defs *)"
            )

        if (!button.hidden) {
            document.getElementById("button-header").hidden = false
        }
    }

    return decorated
}