import { wrapper, visualContainer, svgElement, visualizationElement, staticvis, sourceType, page } from "../visualizer.js"
import { findVisualElement } from "./elementEvents.js"
import { toggleElementSound } from "./elementSounds.js"
import { MODELABEL_SOUND_EDITOR } from "./elementSoundData.js"
import { isDrag } from "./dropdownQuestionData.js"

// crypto.randomUUID exists only in secure contexts, so a page served over plain HTTP from a LAN
// address would throw. Ids only need to be unique within this page.
let nextMaskId = 0

export function spotlight(visualizer) {
    const decorated = Object.create(visualizer)

    let active = false
    let focus = null
    let pressedAt = null
    let button = null
    let overlay = null

    // The viewBox follows panning and zooming, so it is the visible area, not the drawing.
    // VisualizationElement resets the view to 0 0 defaultWidth defaultHeight, which makes that the
    // drawing's extent.
    function contentBox() {
        const width = visualizationElement?.defaultWidth
        const height = visualizationElement?.defaultHeight
        if (width && height) return { x: 0, y: 0, width, height }

        const viewBox = svgElement.viewBox?.baseVal
        if (viewBox?.width && viewBox.height) return viewBox
        return null
    }

    // Maps an element's own coordinates into the root SVG's, so shapes inside transformed groups
    // line up. Null where layout is unavailable (jsdom, or an element that is not rendered).
    function toRootMatrix(element) {
        const rootMatrix = svgElement.getScreenCTM?.()
        const shapeMatrix = element.getScreenCTM?.()
        if (!rootMatrix || !shapeMatrix) return null
        return rootMatrix.inverse().multiply(shapeMatrix)
    }

    // A transparent region over a picture has nothing of its own to brighten, so instead everything
    // else is shaded and the picture shows through a hole cut in the region's shape.
    function createSpotlightMask(element) {
        const ns = "http://www.w3.org/2000/svg"
        const box = contentBox()

        if (!box) return false

        overlay = document.createElementNS(ns, "g")
        overlay.setAttribute("data-transient", "true")
        overlay.setAttribute("pointer-events", "none")

        const mask = document.createElementNS(ns, "mask")
        const maskId = "spotlight-mask-" + nextMaskId++

        mask.setAttribute("id", maskId)
        mask.setAttribute("maskUnits", "userSpaceOnUse")

        const background = document.createElementNS(ns, "rect")

        for (const key of ["x", "y", "width", "height"]) {
            background.setAttribute(key, box[key])
            mask.setAttribute(key, box[key])
        }

        background.setAttribute("fill", "white")

        // The copy keeps only the geometry: its own styling would change what the mask lets through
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

        // The overlay sits at the root, outside the element's groups and their transforms
        const matrix = toRootMatrix(element)

        if (matrix) {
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

    function setFocus(element) {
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

        // Without a picture behind it, dimming the other elements is enough to stand the focus out
        visualContainer.classList.add("spotlight-focused")
    }

    function setActive(enabled) {
        active = enabled
        pressedAt = null
        button?.setAttribute("aria-pressed", String(active))
        setFocus(null)
    }

    // Highlighting a picture or a chart's full-size background rect would dim everything else,
    // which is never what a click on empty-looking space means.
    function isBackground(element) {
        if (!element) return true

        if (element.closest("foreignObject, image")) return true

        if (!element.matches("rect:not(.custom)")) return false

        const box = contentBox()

        if (!box || typeof element.getBBox !== "function") return false

        const rect = element.getBBox()
        const matrix = toRootMatrix(element)
        const corners = [
            [rect.x, rect.y],
            [rect.x + rect.width, rect.y],
            [rect.x, rect.y + rect.height],
            [rect.x + rect.width, rect.y + rect.height],
        ].map(([x, y]) => matrix
            ? [matrix.a * x + matrix.c * y + matrix.e, matrix.b * x + matrix.d * y + matrix.f]
            : [x, y])

        const xs = corners.map(([x]) => x)
        const ys = corners.map(([, y]) => y)

        return Math.min(...xs) <= box.x &&
            Math.min(...ys) <= box.y &&
            Math.max(...xs) >= box.x + box.width &&
            Math.max(...ys) >= box.y + box.height
    }

    decorated.onPageLoadAsParticipant = function() {
        visualizer.onPageLoadAsParticipant()

        if (staticvis) return

        button = document.createElement("button")
        button.type = "button"
        button.id = "spotlight-toggle"
        button.textContent = "Highlight"
        button.hidden = true

        const header = document.getElementById("button-header")
        header.append(button)

        // The button is outside visualContainer, so this click also reaches the document listeners
        // that close an open question or sound popup; none can open again while Highlight is on.
        button.onclick = () => setActive(!active)

        // regionSelect starts drawing from wrapper.onpointerdown
        wrapper.addEventListener("pointerdown", event => {
            if (!active || !svgElement?.contains(event.target)) return

            event.stopImmediatePropagation()
        }, true)

        // Box and lasso drawing, speaker dragging and mark placement all start from mousedown, and
        // any of them would change the answer. Only the mode's default action, which zoomPan keeps
        // in wrapper.onmousedown (panning, or nothing in box and lasso modes), is allowed to run.
        wrapper.addEventListener("mousedown", event => {
            if (!active || !svgElement?.contains(event.target)) return

            pressedAt = {
                x: event.clientX,
                y: event.clientY
            }

            event.stopImmediatePropagation()
            wrapper.onmousedown?.call(wrapper, event)
        }, true)

        // Captured on the wrapper so no answer handler on visualContainer sees the click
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

            // In the sound editor a click means edit this sound, not play it
            if (page.mode !== MODELABEL_SOUND_EDITOR) toggleElementSound(element)

            // Speakers are not answers, so there is nothing about them to look at more closely
            if (element.matches(".speaker-icon")) return

            setFocus(element === focus ? null : element)
        }, true)
    }

    // An autosave made while an element was highlighted could have stored the class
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
