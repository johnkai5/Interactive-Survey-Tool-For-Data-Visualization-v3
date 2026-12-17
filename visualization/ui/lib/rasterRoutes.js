// Storage for TIFF tile pyramids (format: public/src/raster/rasterFormat.js).
// The uploader's browser builds the tiles; the server only writes the bytes it
// receives and serves them back, so large TIFFs cost it no decoding or memory.
const express = require('express')
const fs = require('fs')
const path = require('path')
const crypto = require('node:crypto')

const RASTER_DIR_SUFFIX = '.raster'
const TMP_PREFIX = '.tmp-raster-'
// Picture uploads (POST /:id/photo in server.js) are written here until complete.
const PHOTO_TMP_PREFIX = '.tmp-photo-'
const FILE_PATTERN = /^(level-\d{1,2}\.bin|index\.json|preview\.png)$/
const ID_PATTERN = /^[A-Za-z0-9_-]+$/
// Image types a visualization can be stored as; a TIFF's preview is a PNG.
const PHOTO_EXTENSIONS = ['.png', '.jpg', '.jpeg']
const UPLOAD_ID_PATTERN = /^[a-f0-9]{16}$/
const PART_MAX_BYTES = 16 * 1024 * 1024
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000

function rasterDir(uploadsDir, id) {
    return path.join(uploadsDir, id + RASTER_DIR_SUFFIX)
}

function tmpUploadDir(uploadsDir, id, uploadId) {
    return path.join(uploadsDir, `${TMP_PREFIX}${id}-${uploadId}`)
}

/** Deletes everything stored for a visualization, its photo and any TIFF tiles, except the file named `keep`. */
function removeUploads(uploadsDir, id, keep) {
    for (const ext of PHOTO_EXTENSIONS) {
        if (id + ext !== keep) fs.rmSync(path.join(uploadsDir, id + ext), { force: true })
    }
    fs.rmSync(rasterDir(uploadsDir, id), { recursive: true, force: true })
}

// The id becomes part of file paths, so it is restricted to characters that
// cannot escape the uploads folder.
function requireSafeId(req, res, next) {
    if (!ID_PATTERN.test(req.params.id)) return res.status(400).send({ error: 'Invalid visualization id.' })
    next()
}

// Abandoned uploads (closed tab, network loss, a server stopped mid-upload)
// would otherwise fill the disk.
function removeStaleUploads(uploadsDir, now = Date.now()) {
    if (!fs.existsSync(uploadsDir)) return
    for (const name of fs.readdirSync(uploadsDir)) {
        if (!name.startsWith(TMP_PREFIX) && !name.startsWith(PHOTO_TMP_PREFIX)) continue
        const dir = path.join(uploadsDir, name)
        if (now - fs.statSync(dir).mtimeMs > STALE_UPLOAD_MS) fs.rmSync(dir, { recursive: true, force: true })
    }
}

function directorySize(dir) {
    return fs.readdirSync(dir).reduce((sum, name) => sum + fs.statSync(path.join(dir, name)).size, 0)
}

// Checks that index.json describes the level files exactly, so a viewer never
// requests bytes that are not there.
function validateIndex(dir) {
    let index
    try {
        index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'))
    } catch {
        return 'index.json is missing or not valid JSON.'
    }
    if (!Array.isArray(index.levels) || index.levels.length === 0) return 'index.json has no levels.'
    if (!fs.existsSync(path.join(dir, 'preview.png'))) return 'preview.png is missing.'
    for (const [i, level] of index.levels.entries()) {
        if (level.file !== `level-${i}.bin`) return `Level ${i} names the wrong file.`
        const file = path.join(dir, level.file)
        if (!fs.existsSync(file)) return `${level.file} is missing.`
        if (!Array.isArray(level.tiles) || level.tiles.length !== level.cols * level.rows) return `${level.file} has the wrong number of tiles.`
        let expected = 0
        for (const tile of level.tiles) {
            if (!Array.isArray(tile) || tile[0] !== expected || !(tile[1] > 0)) return `${level.file} has a tile at the wrong offset.`
            expected += tile[1]
        }
        if (fs.statSync(file).size !== expected) return `${level.file} is not the size index.json says.`
    }
    return null
}

/**
 * @param {object} options
 * @param {string} options.uploadsDir folder that holds every visualization's uploads
 * @param {number} options.maxBytes largest total size of one TIFF's stored files
 */
function rasterRoutes({ uploadsDir, maxBytes }) {
    const router = express.Router()
    removeStaleUploads(uploadsDir)

    router.param('id', requireSafeId)
    router.param('uploadId', (req, res, next, uploadId) => {
        if (!UPLOAD_ID_PATTERN.test(uploadId)) return res.status(400).send({ error: 'Invalid upload id.' })
        req.uploadDir = tmpUploadDir(uploadsDir, req.params.id, uploadId)
        if (!fs.existsSync(req.uploadDir)) return res.status(404).send({ error: 'Upload not found.' })
        next()
    })
    router.param('file', (req, res, next, file) => {
        if (!FILE_PATTERN.test(file)) return res.status(400).send({ error: 'Invalid file name.' })
        next()
    })

    router.post('/:id/raster/uploads', (req, res) => {
        const uploadId = crypto.randomBytes(8).toString('hex')
        fs.mkdirSync(tmpUploadDir(uploadsDir, req.params.id, uploadId), { recursive: true })
        res.status(201).send({ uploadId })
    })

    // Bodies are streamed straight to disk at the given offset, never buffered.
    router.put('/:id/raster/uploads/:uploadId/:file', (req, res, next) => {
        const length = Number(req.get('content-length'))
        if (!Number.isInteger(length)) return res.status(411).send({ error: 'Content-Length is required.' })
        if (length > PART_MAX_BYTES) return res.status(413).send({ error: `Each request must be ${PART_MAX_BYTES} bytes or smaller.` })

        const target = path.join(req.uploadDir, req.params.file)
        const current = fs.existsSync(target) ? fs.statSync(target).size : 0
        const offset = Number(req.query.offset || 0)
        // Writing past the end would leave a hole of zeros in the file.
        if (!Number.isInteger(offset) || offset < 0 || offset > current) return res.status(400).send({ error: 'Invalid offset.' })

        const others = directorySize(req.uploadDir) - current
        if (others + Math.max(current, offset + length) > maxBytes) {
            return res.status(413).send({ error: `A TIFF upload must be ${maxBytes} bytes or smaller once processed.` })
        }

        let received = 0
        const out = fs.createWriteStream(target, { flags: current > 0 ? 'r+' : 'w', start: offset })
        req.on('data', chunk => { received += chunk.length })
        req.pipe(out)
        out.on('error', next)
        out.on('finish', () => {
            if (received !== length) return res.status(400).send({ error: 'The request body was incomplete.' })
            res.status(204).send()
        })
    })

    router.post('/:id/raster/uploads/:uploadId/commit', (req, res) => {
        const problem = validateIndex(req.uploadDir)
        if (problem) return res.status(400).send({ error: problem })

        const { id } = req.params
        removeUploads(uploadsDir, id)
        fs.renameSync(req.uploadDir, rasterDir(uploadsDir, id))
        // /:id/photo serves this preview, which keeps exports and thumbnails working.
        fs.copyFileSync(path.join(rasterDir(uploadsDir, id), 'preview.png'), path.join(uploadsDir, id + '.png'))
        res.status(200).send({ version: Date.now().toString(36) })
    })

    router.delete('/:id/raster/uploads/:uploadId', (req, res) => {
        fs.rmSync(req.uploadDir, { recursive: true, force: true })
        res.status(204).send()
    })

    // Viewers fetch tiles with HTTP Range requests, which sendFile supports.
    // URLs carry ?v=<version>, so the files can be cached for good.
    router.get('/:id/raster/:file', (req, res, next) => {
        const file = path.join(rasterDir(uploadsDir, req.params.id), req.params.file)
        // The cache options apply only to a file that is found, so a 404 is never cached.
        res.sendFile(file, { maxAge: '1y', immutable: true }, error => {
            if (!error || res.headersSent) return
            if (error.status === 404) return res.status(404).send({ error: 'No TIFF data for this visualization.' })
            next(error)
        })
    })

    return router
}

module.exports = { rasterRoutes, removeUploads, removeStaleUploads, requireSafeId, PHOTO_EXTENSIONS, TMP_PREFIX, PHOTO_TMP_PREFIX }
