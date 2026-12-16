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
    let overlay = null

    // Keep the original image visible inside the focused shape
    function createSpotlightMask(element) {
        const ns = "http://www.w3.org/2000/svg"
        const box = svgElement.viewBox.baseVal

        if (!box.width || !box.height) return false

        overlay = document.createElementNS(ns, "g")
        overlay.setAttribute("data-transient", "true")
        overlay.setAttribute("pointer-events", "none")

        const mask = document.createElementNS(ns, "mask")
        const maskId = "spotlight-mask-" + crypto.randomUUID()

        mask.setAttribute("id", maskId)
        mask.setAttribute("maskUnits", "userSpaceOnUse")

        const background = document.createElementNS(ns, "rect")

        for (const key of ["x", "y", "width", "height"]) {
            background.setAttribute(key, box[key])
            mask.setAttribute(key, box[key])
        }

        background.setAttribute("fill", "white")

        // Copy the selected shape to create a hole in the mask
        const cutout = element.cloneNode(false)

        cutout.removeAttribute("id")
        cutout.removeAttribute("class")
        cutout.removeAttribute("style")
        cutout.removeAttribute("filter")
        cutout.removeAttribute("opacity")
        cutout.removeAttribute("fill-opacity")
        cutout.setAttribute("fill", "black")
        cutout.setAttribute("stroke", "none")
        cutout.setAttribute("pointer-events", "none")

        // Preserve the position of shapes inside transformed groups
        const rootMatrix = svgElement.getScreenCTM()
        const shapeMatrix = element.getScreenCTM()

        if (rootMatrix && shapeMatrix) {
            const matrix = rootMatrix.inverse().multiply(shapeMatrix)

            cutout.setAttribute(
                "transform",
                `matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})`
            )
        }

        mask.append(background, cutout)

        const shade = background.cloneNode(false)

        shade.setAttribute("fill", "black")
        shade.setAttribute("opacity", "0.55")
        shade.setAttribute("mask", `url(#${maskId})`)

        overlay.append(mask, shade)
        svgElement.appendChild(overlay)

        return true
    }

    // Update the highlighted element
    function setFocus(element) {
        // Remove the previous highlight
        overlay?.remove()
        overlay = null

        focus?.classList.remove("spotlight-focus")
        visualContainer.classList.remove(
            "spotlight-focused",
            "spotlight-masked"
        )

        focus = element

        if (!focus) return

        focus.classList.add("spotlight-focus")

        // Use a mask for interactive regions over an image
        const hasImage = svgElement.querySelector(
            "image, foreignObject"
        )

        const isRegion =
            focus.classList.contains("custom") ||
            focus.getAttribute("fill") === "transparent" ||
            focus.getAttribute("fill-opacity") === "0"

        if (hasImage && isRegion && createSpotlightMask(focus)) {
            visualContainer.classList.add("spotlight-masked")
            return
        }

        // Regular SVG elements
        visualContainer.classList.add("spotlight-focused")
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