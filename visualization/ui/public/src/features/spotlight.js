import { wrapper, visualContainer, svgElement, staticvis, sourceType } from "../visualizer.js"
import { findVisualElement } from "./elementEvents.js"

export function spotlight(visualizer) {
    const decorated = Object.create(visualizer)

    decorated.onPageLoadAsParticipant = function() {
        visualizer.onPageLoadAsParticipant()

        if (staticvis) return

        // Create the Highlight button
        const button = document.createElement("button")
        button.type = "button"
        button.id = "spotlight-toggle"
        button.textContent = "Highlight"
        button.hidden = true

        const header = document.getElementById("button-header")
        header.append(button)

        let active = false
        let focus = null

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

        // Enable or disable Highlight mode
        function setActive(enabled) {
            active = enabled
            button.setAttribute("aria-pressed", String(active))
            setFocus(null)
        }

        button.onclick = () => setActive(!active)

        // Prevent other interactions while highlighting
        function handleEvent(event) {
            if (!active || !svgElement?.contains(event.target)) return

            const element = findVisualElement(event.target, svgElement)

            if (element?.matches(".speaker-icon")) return

            event.stopImmediatePropagation()

            if (event.type !== "click") return

            setFocus(element === focus ? null : element)
        }

        for (const type of ["pointerdown", "mousedown", "click"]) {
            wrapper.addEventListener(type, handleEvent, true)
        }

        // Reset Highlight when loading a visualization
        decorated.onLoadSvg = function() {
            visualizer.onLoadSvg()

            setActive(false)

            button.hidden = sourceType() === "tiff" ||
                !svgElement.querySelector(
                    ".visual-element:not(.speaker-icon, defs *)"
                )

            if (!button.hidden) header.hidden = false
        }
    }

    return decorated
}