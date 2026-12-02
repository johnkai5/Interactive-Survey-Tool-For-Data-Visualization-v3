// Elements marked data-transient exist only while the page is open (for
// example the TIFF tile layer) and must not be saved or exported.
export function serializeSvg(svg) {
    const serializer = new XMLSerializer()
    // Autosave runs on every edit, so most SVGs skip the copy.
    if (!svg.querySelector("[data-transient]")) return serializer.serializeToString(svg)
    const clone = svg.cloneNode(true)
    for (const element of clone.querySelectorAll("[data-transient]")) element.remove()
    return serializer.serializeToString(clone)
}
