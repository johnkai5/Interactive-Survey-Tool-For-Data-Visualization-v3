// Elements marked data-transient exist only while the page is open (for
// example the TIFF tile layer) and must not be saved or exported.
export function serializeSvg(svg) {
    const serializer = new XMLSerializer()
    // Autosave runs on every edit, so most SVGs skip the copy.
    if (!svg.querySelector("[data-transient], .spotlight-focus")) {
        return serializer.serializeToString(svg)
    }
    const clone = svg.cloneNode(true)
    for (const element of clone.querySelectorAll("[data-transient]")) element.remove()

    // The Highlight tool's focus is a view state, like the tile layer, so saved files never carry it
    for (const element of clone.querySelectorAll(".spotlight-focus")) {
        element.classList.remove("spotlight-focus")
        // Otherwise an element whose only class was the focus is saved with class=""
        if (element.classList.length === 0) element.removeAttribute("class")
    }

    return serializer.serializeToString(clone)
}
