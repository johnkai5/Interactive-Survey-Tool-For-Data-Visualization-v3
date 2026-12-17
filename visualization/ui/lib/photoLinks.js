const fs = require('fs')
const path = require('path')
const { PHOTO_EXTENSIONS } = require('./rasterRoutes')

// Picture visuals used to store the full address of the page they were uploaded
// on, such as http://localhost:8000/35/photo or a temporary tunnel's address. That
// address breaks as soon as the app is reached at another one, so stored links are
// served relative to the visual app, which serves every /:id/photo and /:id/raster.
// Copied questions point at the original upload's id, so the id in the link is kept
// rather than replaced with the visual's own.
const ID = '[A-Za-z0-9_-]+'
const ABSOLUTE_LINK = new RegExp(
    `(\\s(?:src|data-raster)=)(["'])https?://[^/"'\\s]+/(${ID}/(?:photo|raster)(?:\\?[^"']*)?)\\2`,
    'gi'
)
// The id becomes a file path, so it is limited to characters that cannot leave the uploads folder.
const PHOTO_LINK = new RegExp(`(?:^|/)(${ID})/photo(?:\\?.*)?$`)

const CONTENT_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }

/** Rewrites absolute picture and tile links in an SVG to /<id>/photo and /<id>/raster. */
function relativizePhotoLinks(svg) {
    if (typeof svg !== 'string') return svg
    return svg.replace(ABSOLUTE_LINK, (match, attribute, quote, rest) => `${attribute}${quote}/${rest}${quote}`)
}

/** The visualization id a stored picture link (absolute or relative) points at, or null. */
function photoIdFromLink(link) {
    if (typeof link !== 'string') return null
    let linkPath = link
    try {
        linkPath = new URL(link, 'http://visual-ui').pathname
    } catch {
        return null
    }
    const match = linkPath.match(PHOTO_LINK)
    return match ? match[1] : null
}

/**
 * Reads the picture a stored link points at from the uploads folder, as a data URI.
 * The server reads it from disk instead of fetching the link, because the link's
 * host may be an address this server cannot reach, or no longer exists.
 * Returns null when the link is not a picture link or the file is missing.
 */
function readPhotoDataUri(uploadsDir, link) {
    const id = photoIdFromLink(link)
    if (!id) return null
    for (const ext of PHOTO_EXTENSIONS) {
        const file = path.join(uploadsDir, id + ext)
        if (fs.existsSync(file)) {
            return `data:${CONTENT_TYPES[ext]};base64,${fs.readFileSync(file).toString('base64')}`
        }
    }
    return null
}

module.exports = { relativizePhotoLinks, photoIdFromLink, readPhotoDataUri }
