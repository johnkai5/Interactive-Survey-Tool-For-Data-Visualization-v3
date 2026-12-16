// Elements marked data-transient exist only while the page is open (for
// example the TIFF tile layer) and must not be saved or exported.
export function serializeSvg(svg) {
    const serializer = new XMLSerializer()
    // Skip copying when there are no temporary elements or highlights
    if (!svg.querySelector("[data-transient], .spotlight-focus")) {
        return serializer.serializeToString(svg)
    }
    const clone = svg.cloneNode(true)
    for (const element of clone.querySelectorAll("[data-transient]")) element.remove()
    
    // Do not save temporary highlights
    for (const element of clone.querySelectorAll(".spotlight-focus")) {
        element.classList.remove("spotlight-focus")
    }

    return serializer.serializeToString(clone)
}
