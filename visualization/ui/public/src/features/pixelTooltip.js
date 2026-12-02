// For TIFF visualizations: draws the tile pyramid with raster/tileRenderer.js
// and shows the exact value(s) and map coordinates of the pixel under the
// mouse. Values come from full-resolution tiles, loaded only when hovered.

import { visualContainer, staticvis, sourceType } from "../visualizer.js"
import { TileSource, TileRenderer, foreignObjectFrame } from "../raster/tileRenderer.js"
import { latLonConverter } from "../raster/projections.js"
import { isNoData } from "../raster/rasterFormat.js"

// { source, toLatLon, renderer, imageFo } for the TIFF currently shown, or null.
let raster = null
let listenersAdded = false
// The pixel last hovered, so a tile that arrives late only updates the
// tooltip if the mouse is still over it.
let hovered = null

export const pixelTooltip = (visualizer) => {
    const decoratedVisualizer = Object.create(visualizer)

    decoratedVisualizer.onLoadSvg = function() {
        visualizer.onLoadSvg()
        if (raster && raster.renderer) raster.renderer.detach()
        raster = null
        hovered = null
        // Static previews only show the preview image, which /photo serves.
        if (sourceType() !== "tiff" || staticvis) return

        showPixelTooltipPanel()
        const svg = visualContainer.querySelector("svg")
        const imageFo = svg && svg.querySelector("foreignObject")
        const rasterUrl = svg && svg.getAttribute("data-raster")
        if (!rasterUrl || !imageFo) {
            setTooltipLines(["Pixel values are not available for this image"])
            return
        }

        openRaster(rasterUrl, svg, imageFo)
            .then(opened => {
                raster = opened
                enableHoverListeners()
            })
            .catch(error => {
                console.error("Could not load TIFF tiles:", error)
                setTooltipLines(["Pixel values could not be loaded"])
            })
    }

    return decoratedVisualizer
}

export async function openRaster(rasterUrl, svg, imageFo, { open = TileSource.open, convert = latLonConverter, Renderer = TileRenderer } = {}) {
    const source = await open(rasterUrl)
    // Tiles start drawing while the projection library loads.
    const renderer = new Renderer({ svg, imageFo, container: visualContainer, source }).attach()
    const toLatLon = await convert(source.index.geo).catch(error => {
        console.error("Coordinates cannot be converted to latitude/longitude:", error)
        return null
    })
    return { source, toLatLon, renderer, imageFo }
}

// Maps a position inside the image, as fractions of its width and height, to a
// pixel. Returns null outside the image so the tooltip can clear.
export function pixelIndex(u, v, width, height) {
    if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return null
    return { col: Math.floor(u * width), row: Math.floor(v * height) }
}

export function pixelCoordinates(geo, col, row) {
    if (!geo) return null
    // PixelIsArea origins are a pixel's corner, so its centre is half a pixel in.
    const offset = geo.pixelIsPoint ? 0 : 0.5
    return {
        x: geo.origin[0] + (col + offset) * geo.resolution[0],
        y: geo.origin[1] + (row + offset) * geo.resolution[1]
    }
}

function formatNumber(value) {
    if (Number.isInteger(value)) return String(value)
    return String(Number(value.toPrecision(7)))
}

/** Tooltip lines for one pixel's band values, or null for nodata pixels. */
export function formatPixelInfo(meta, values, col, row, toLatLon = null) {
    if (values.every(v => isNoData(v, meta.nodata))) return null

    const lines = values.length === 1
        ? [`Value: ${formatNumber(values[0])}`]
        : values.map((v, b) => `Band ${b + 1}: ${formatNumber(v)}`)

    const coords = pixelCoordinates(meta.geo, col, row)
    if (coords && toLatLon) {
        const { lat, lon } = toLatLon(coords.x, coords.y)
        lines.push(`Lat: ${lat.toFixed(6)}, Lon: ${lon.toFixed(6)}`)
    } else if (coords) {
        const crs = meta.geo.epsg ? ` (EPSG:${meta.geo.epsg})` : ""
        lines.push(`X: ${formatNumber(coords.x)}, Y: ${formatNumber(coords.y)}${crs}`)
    }
    return lines
}

// The existing detail tooltip panel is reused so no new styling is needed; the
// Details-on-Hover setting and label editor are hidden because they edit SVG
// element labels, which a TIFF does not have.
function showPixelTooltipPanel() {
    document.getElementById("tooltip-setting")?.setAttribute("hidden", "true")
    document.getElementById("groupTooltip")?.setAttribute("hidden", "true")
    document.getElementById("tooltip-container")?.removeAttribute("hidden")
    document.getElementById("tooltip-detail")?.removeAttribute("hidden")
    setTooltipLines(["Hover over the image to see pixel values"])
}

function setTooltipLines(lines) {
    const detail = document.getElementById("tooltip-detail")
    if (!detail) return
    detail.replaceChildren()
    lines.forEach((line, i) => {
        if (i > 0) detail.appendChild(document.createElement("br"))
        detail.appendChild(document.createTextNode(line))
    })
}

/** Converts a mouse position into fractions of the image's width and height. */
export function imageFraction(foreignObject, clientX, clientY) {
    const frame = foreignObjectFrame(foreignObject)
    if (!frame) return null
    const [localX, localY] = frame.toLocal(clientX, clientY)
    return { u: (localX - frame.x) / frame.width, v: (localY - frame.y) / frame.height }
}

function showPixel({ source, toLatLon }, col, row) {
    const values = source.valuesAt(col, row)
    if (!values) return false
    setTooltipLines(formatPixelInfo(source.index, values, col, row, toLatLon) || ["No data"])
    return true
}

export function handlePointerMove(evt) {
    if (!raster) return
    // Measured against the image rather than the event target, so pixel values
    // still show while the pointer is over marks or regions drawn on top of it.
    const { index } = raster.source
    const fraction = imageFraction(raster.imageFo, evt.clientX, evt.clientY)
    const pixel = fraction && pixelIndex(fraction.u, fraction.v, index.width, index.height)
    if (!pixel) return
    // Zoomed in, many mouse moves land on the same pixel.
    if (hovered && hovered.col === pixel.col && hovered.row === pixel.row) return

    hovered = pixel
    if (showPixel(raster, pixel.col, pixel.row)) return

    setTooltipLines(["Loading…"])
    const current = raster
    current.source.ensurePixel(pixel.col, pixel.row).then(() => {
        if (raster === current && hovered === pixel) showPixel(current, pixel.col, pixel.row)
    }).catch(error => console.error("Could not load pixel values:", error))
}

function enableHoverListeners() {
    // visualContainer outlives SVG reloads, so the delegated listener only needs adding once.
    if (listenersAdded) return
    listenersAdded = true
    visualContainer.addEventListener("mousemove", handlePointerMove)
}

// Lets tests install a raster without going through fetch.
export function setRasterForTesting(value) {
    raster = value
    hovered = null
}
