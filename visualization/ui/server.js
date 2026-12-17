require('dotenv').config()

// set up express
const express = require('express')
const compression = require('compression')
const app = express()
const path = require('path')
const fs = require('fs')

function getResvg() {
  // Lazy load so normal visualization pages never break
  const { Resvg } = require("@resvg/resvg-js");
  return Resvg;
}


// Enable gzip compression for all responses
app.use(compression())

// Writes need an edit token from main-ui (see lib/editToken.js). This runs before
// the body parsers so an unauthorized request is refused before its up to 50 MB
// body is parsed.
const { requireEditToken, verifyEditToken } = require('./lib/editToken')
app.use(requireEditToken)

// Increase JSON body parser limit to 50MB to handle large SVG files
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, "public")))

// setup axios API interface
const axios = require('axios');
const api = axios.create({
    baseURL: process.env.VISUAL_API_URL,
    maxContentLength: 50 * 1024 * 1024, // 50MB
    maxBodyLength: 50 * 1024 * 1024, // 50MB
    timeout: 120000 // 2 minutes
})
const mainApi = axios.create({
    baseURL: process.env.MAIN_API_URL,
    maxContentLength: 50 * 1024 * 1024, // 50MB
    maxBodyLength: 50 * 1024 * 1024, // 50MB
    timeout: 120000 // 2 minutes
})

// express-handlebars setup
// this dynamically renders pages
app.set('views', path.join(__dirname, 'views'));
const exphbs = require('express-handlebars');
app.engine("handlebars", exphbs.engine({
    defaultLayout: false
}))
app.set("view engine", "handlebars")

//file upload
const multer = require("multer")
const crypto = require("node:crypto")
const { stat } = require('node:fs')
const imageTypes = {
    "image/jpeg": "jpg",
    "image/png": "png"
}
const { rasterRoutes, removeUploads, requireSafeId, PHOTO_EXTENSIONS, PHOTO_TMP_PREFIX } = require('./lib/rasterRoutes')

// The PNG or JPEG is written under a temporary name and moved into place only
// once it is complete, so a rejected or cut-off upload leaves the current photo
// alone. The stored name comes from the route's id and the file's type, never
// from the client's file name, which could name another visualization's photo.
const PHOTO_MAX_BYTES = Number(process.env.PHOTO_MAX_BYTES) || 50 * 1024 * 1024
const storage = multer.diskStorage({
    destination: (req, file, callback) => {
        callback(null, `${__dirname}/uploads`)
    },
    filename: (req, file, callback) => {
        const random = crypto.randomBytes(8).toString('hex')
        callback(null, `${PHOTO_TMP_PREFIX}${req.params.id}-${random}.${imageTypes[file.mimetype]}`)
    }
})

class UnsupportedPhotoTypeError extends Error {}

const upload = multer({
    storage,
    limits: { fileSize: PHOTO_MAX_BYTES, files: 1 },
    fileFilter: (req, file, callback) => {
        if (imageTypes[file.mimetype]) return callback(null, true)
        callback(new UnsupportedPhotoTypeError('Only PNG and JPEG images can be uploaded.'))
    }
})

// TIFFs are stored as tile pyramids built in the uploader's browser.
const uploadsDir = path.join(__dirname, 'uploads')
const RASTER_MAX_BYTES = Number(process.env.RASTER_MAX_BYTES) || 2 * 1024 * 1024 * 1024

// The browser has no bundler, so the TIFF reader and projection library are
// served straight from their packages' prebuilt browser files.
const modulesDir = path.join(__dirname, '..', '..', 'node_modules')
app.use('/vendor/geotiff', express.static(path.join(modulesDir, 'geotiff', 'dist-browser')))
app.use('/vendor/proj4', express.static(path.join(modulesDir, 'proj4', 'dist')))
app.use(rasterRoutes({ uploadsDir, maxBytes: RASTER_MAX_BYTES }))

// some browsers request this automatically, ignoring for now
app.get('/favicon.ico', (req, res, next) => {
    return
})

// The main app's URL, so the editor only takes editor-changing messages from the page that embeds it
// (see public/src/parentMessages.js). Unset means those messages are all ignored.
const PARENT_ORIGIN = process.env.MAIN_UI_URL || ""

// debug endpoint
app.get('/', function(req,res,next) {
    console.log("loading debug page")
    res.render("visualizer", {
        role: "debug",
        parentOrigin: PARENT_ORIGIN
    })
})

function extractPhotoUrlFromForeignObject(svg) {
  const m = svg.match(/<img[^>]*\ssrc="([^"]+\/photo)"[^>]*>/i);
  return m ? m[1] : null;
}

function getAttr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}="([^"]+)"`, "i"));
  return m ? m[1] : null;
}

function replaceForeignObjectWithImage(svg, dataUri) {
  if (!dataUri) return svg;

  // Find the foreignObject opening tag so we can preserve its x/y/w/h and transform
  const foOpen = svg.match(/<foreignObject\b[^>]*>/i);
  const foTag = foOpen ? foOpen[0] : null;

  const x = foTag ? (getAttr(foTag, "x") ?? "0") : "0";
  const y = foTag ? (getAttr(foTag, "y") ?? "0") : "0";
  const w = foTag ? (getAttr(foTag, "width") ?? "100%") : "100%";
  const h = foTag ? (getAttr(foTag, "height") ?? "100%") : "100%";
  const transform = foTag ? getAttr(foTag, "transform") : null;

  // Remove the whole foreignObject
  svg = svg.replace(/<foreignObject[\s\S]*?<\/foreignObject>/i, "");

  // Insert SVG <image> in the same box the foreignObject used, preserving transform
  const transformAttr = transform ? `transform="${transform}" ` : "";
  const imageTag =
    `<image id="export-base-image" href="${dataUri}" ` +
    `x="${x}" y="${y}" width="${w}" height="${h}" ${transformAttr}` +
    `preserveAspectRatio="xMidYMid meet"></image>`;

  return svg.replace(/<svg\b([^>]*)>/, `<svg$1>${imageTag}`);
}

function cropSvgToForeignObjectBox(svg) {
  const m = svg.match(/<foreignObject\b[^>]*>/i);
  if (!m) return svg;

  const tag = m[0];
  const get = (name) => {
    const mm = tag.match(new RegExp(`\\b${name}="([^"]+)"`, "i"));
    return mm ? mm[1] : null;
  };

  const x = Number(get("x") ?? 0);
  const y = Number(get("y") ?? 0);
  const w = Number(get("width"));
  const h = Number(get("height"));
  const transform = get("transform");

  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return svg;

  // If there's a rotation transform, calculate the rotated bounding box
  let viewX = x, viewY = y, viewW = w, viewH = h;
  if (transform) {
    const rotateMatch = transform.match(/rotate\(([^,)]+)/);
    if (rotateMatch) {
      const angle = parseFloat(rotateMatch[1]);
      // For 90 or 270 rotations, swap width and height
      const normalizedAngle = ((angle % 360) + 360) % 360;
      if (normalizedAngle === 90 || normalizedAngle === 270) {
        const cx = x + w / 2;
        const cy = y + h / 2;
        viewW = h;
        viewH = w;
        viewX = cx - viewW / 2;
        viewY = cy - viewH / 2;
      } else if (normalizedAngle !== 0 && normalizedAngle !== 180) {
        // For non-90 rotations, expand viewBox to fit rotated bounds
        const cx = x + w / 2;
        const cy = y + h / 2;
        const rad = (angle * Math.PI) / 180;
        const cos = Math.abs(Math.cos(rad));
        const sin = Math.abs(Math.sin(rad));
        viewW = w * cos + h * sin;
        viewH = w * sin + h * cos;
        viewX = cx - viewW / 2;
        viewY = cy - viewH / 2;
      }
    }
  }

  // ensure viewBox 
  if (/\bviewBox="/i.test(svg)) {
    svg = svg.replace(/\bviewBox="[^"]*"/i, `viewBox="${viewX} ${viewY} ${viewW} ${viewH}"`);
  } else {
    svg = svg.replace(/<svg\b([^>]*)>/i, `<svg$1 viewBox="${viewX} ${viewY} ${viewW} ${viewH}">`);
  }

  // ensure explicit width/height so Resvg canvas matches
  if (/\bwidth="/i.test(svg)) svg = svg.replace(/\bwidth="[^"]*"/i, `width="${viewW}"`);
  else svg = svg.replace(/<svg\b([^>]*)>/i, `<svg$1 width="${viewW}">`);

  if (/\bheight="/i.test(svg)) svg = svg.replace(/\bheight="[^"]*"/i, `height="${viewH}"`);
  else svg = svg.replace(/<svg\b([^>]*)>/i, `<svg$1 height="${viewH}">`);

  // keep aspect
  if (/\bpreserveAspectRatio="/i.test(svg)) {
    svg = svg.replace(/\bpreserveAspectRatio="[^"]*"/i, `preserveAspectRatio="xMidYMid meet"`);
  } else {
    svg = svg.replace(/<svg\b([^>]*)>/i, `<svg$1 preserveAspectRatio="xMidYMid meet">`);
  }

  return svg;
}

function removeCustomOverlays(svg) {
  if (!svg || typeof svg !== "string") return svg;

  // Remove any polygon/polyline/path/rect/etc created by tools (class contains "custom")
  svg = svg.replace(
    /<(polygon|polyline|path|rect|circle|ellipse|line)\b[^>]*class="[^"]*\bcustom\b[^"]*"[^>]*\/?>/gi,
    ""
  );

  // Also handle non-self-closing form: <polygon ...>...</polygon>
  svg = svg.replace(
    /<(polygon|polyline|path|rect|circle|ellipse|line)\b[^>]*class="[^"]*\bcustom\b[^"]*"[^>]*>[\s\S]*?<\/\1>/gi,
    ""
  );

  return svg;
}

function parsePointResponse(resp) {
  if (!resp || typeof resp !== "string") return [];
  return resp.split("|").map(s => {
    const mx = s.match(/x:\s*([0-9.+-eE]+)/);
    const my = s.match(/y:\s*([0-9.+-eE]+)/);
    if (!mx || !my) return null;
    return { x: Number(mx[1]), y: Number(my[1]) };
  }).filter(Boolean);
}

function injectMarksIntoSvg(svg, points) {
  const marks = points.map((p, i) => `
    <g>
      <circle cx="${p.x}" cy="${p.y}" r="8" fill="rgba(255,0,0,0.75)" stroke="white" stroke-width="2" />
      <text x="${p.x + 10}" y="${p.y - 10}" font-size="14" fill="red" font-family="Arial">${i + 1}</text>
    </g>
  `).join("");

  const layer = `<g class="export-mark-layer">${marks}</g>`;

  if (!svg.includes("</svg>")) return svg + layer;
  return svg.replace("</svg>", `${layer}</svg>`);
}

// Runs multer and turns its errors into the right status. multer deletes the
// partly written temporary file itself when it fails.
function receivePhoto(req, res, next) {
    upload.single("file")(req, res, error => {
        if (!error) {
            if (!req.file) return res.status(400).send({ error: 'No image file was sent.' })
            return next()
        }
        if (error instanceof UnsupportedPhotoTypeError) return res.status(415).send({ error: error.message })
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).send({ error: `An image must be ${PHOTO_MAX_BYTES} bytes or smaller.` })
        }
        if (error instanceof multer.MulterError) return res.status(400).send({ error: error.message })
        next(error)
    })
}

function parseRegionResponse(resp) {
  if (!resp || typeof resp !== "string") return [];

  try {
    const parsed = JSON.parse(resp);
    const items = Array.isArray(parsed) ? parsed : [parsed];

    return items.filter(r =>
      r &&
      (r.type === "rect" || r.type === "polygon")
    );
  } catch {
    return [];
  }
}

function injectRegionsIntoSvg(svg, regions) {
  const shapes = regions.map((r, i) => {
    if (r.type === "rect") {
      return `
        <g>
          <rect
            x="${Number(r.x)}"
            y="${Number(r.y)}"
            width="${Number(r.width)}"
            height="${Number(r.height)}"
            fill="rgba(255,0,0,0.18)"
            stroke="red"
            stroke-width="1"
          />
        </g>
      `;
    }

    if (r.type === "polygon" && Array.isArray(r.points)) {
      const points = r.points
        .map(p => `${Number(p.x)},${Number(p.y)}`)
        .join(" ");

      const labelPoint = r.points[0] || { x: 0, y: 0 };

      return `
        <g>
          <polygon
            points="${points}"
            fill="rgba(255,0,0,0.18)"
            stroke="red"
            stroke-width="1"
          />
        </g>
      `;
    }

    return "";
  }).join("");

  const layer = `<g class="export-region-layer">${shapes}</g>`;

  if (!svg.includes("</svg>")) return svg + layer;
  return svg.replace("</svg>", `${layer}</svg>`);
}

// ui post
app.post('/:id/photo', requireSafeId, receivePhoto, function(req,res,next) {
    try {
        // The new image is moved into place before anything old is removed, so a failed
        // move leaves the current picture. A PNG replacing a JPEG, or a TIFF's tiles,
        // are removed afterwards.
        const storedName = req.params.id + '.' + imageTypes[req.file.mimetype]
        fs.renameSync(req.file.path, path.join(uploadsDir, storedName))
        removeUploads(uploadsDir, req.params.id, storedName)
        res.send()
    } catch (e) {
        fs.rmSync(req.file.path, { force: true })
        next(e)
    }
})

app.post('/', async function(req,res,next) {
    try {
        const response = await api.post(req.originalUrl, req.body)
        res.send()
    } catch (e) {
        next(e)
    }
})

// Chunked upload endpoints
app.post('/:id/upload/init', async function(req,res,next) {
    try {
        const response = await api.post(req.originalUrl, req.body)
        res.status(200).send(response.data)
    } catch (e) {
        next(e)
    }
})

app.post('/:id/upload/chunk', async function(req,res,next) {
    try {
        const response = await api.post(req.originalUrl, req.body)
        res.status(200).send(response.data)
    } catch (e) {
        next(e)
    }
})

app.post('/:id/upload/finalize', async function(req,res,next) {
    try {
        const response = await api.post(req.originalUrl, req.body)

        // Notify main API to update the visualization's updatedAt timestamp
        try {
            await mainApi.post(`/visualizations/content/${req.params.id}/touch`)
        } catch (touchError) {
            console.error(`Failed to update visualization timestamp for contentId ${req.params.id}:`, touchError.message)
        }

        res.status(204).send()
    } catch (e) {
        next(e)
    }
})

// ui put (keep for backwards compatibility with non-chunked uploads)
app.put('/:id', async function(req,res,next) {
    try {
        await api.put(req.originalUrl, req.body)

        // Notify main API to update the visualization's updatedAt timestamp
        try {
            await mainApi.post(`/visualizations/content/${req.params.id}/touch`)
        } catch (touchError) {
            // Log error but don't fail the request if timestamp update fails
            console.error(`Failed to update visualization timestamp for contentId ${req.params.id}:`, touchError.message)
        }

        res.status(204).send()
    } catch (e) {
        console.error(`[UI Server] PUT error:`, e.message)
        next(e)
    }
})

// endpoint to load photo
app.get('/:id/photo', async function(req,res,next) {
    try {
        const basePath = path.join(uploadsDir, req.params.id);

        for (const ext of PHOTO_EXTENSIONS) {
            if (fs.existsSync(basePath + ext)) {
                return res.sendFile(basePath + ext);
            }
        }

        // Fallback to jpg path (will 404 if not found)
        res.sendFile(basePath + '.jpg')
    } catch (e) {
        console.error(`[UI Server] Error serving photo:`, e.message)
        next(e)
    }
})

// New endpoint to get SVG data only (for AJAX loading)
app.get('/:id/svg-data', async function(req,res,next) {
    try {
        const response = await api.get(`/${req.params.id}`)
        res.status(200).json({ svg: response.data.svg, detailsOnHover: response.data.detailsOnHover})
    } catch (e) {
        console.error(`[UI Server] GET svg-data error:`, e.message)
        next(e)
    }
})

// New endpoint: render PNG with marks from SVG stored in visual-api
// /:id/marked.png?points=ENCODED_STRING
app.get('/:id/marked.png', async function(req, res, next) {
  try {
    const Resvg = getResvg(); // lazy load here

    const id = req.params.id;
    const pointsStr = String(req.query.points || "");
    const points = parsePointResponse(pointsStr);

    // Same source as /svg-data
    const response = await api.get(`/${id}`);
    const svg = response?.data?.svg;

    if (!svg || typeof svg !== "string" || !svg.trim().startsWith("<svg")) {
      return res.status(404).send("No SVG found for this visualization.");
    }

    // Convert foreignObject <img src=".../photo"> into real SVG <image href="data:...">
    let svgForRender = svg;
    const photoUrl = extractPhotoUrlFromForeignObject(svgForRender);
    svgForRender = removeCustomOverlays(svgForRender);
    // crop canvas to match the raster image box (prevents “small photo in big gray canvas”)
    svgForRender = cropSvgToForeignObjectBox(svgForRender);

    if (photoUrl) {
      const photoResp = await axios.get(photoUrl, { responseType: "arraybuffer" });
      const contentType = photoResp.headers["content-type"] || "image/png";
      const b64 = Buffer.from(photoResp.data).toString("base64");
      const dataUri = `data:${contentType};base64,${b64}`;

      svgForRender = replaceForeignObjectWithImage(svgForRender, dataUri);
    }

    // Add marks
    const svgWithMarks = points.length
      ? injectMarksIntoSvg(svgForRender, points)
      : svgForRender;

    // Render SVG -> PNG
    const resvg = new Resvg(svgWithMarks, { fitTo: { mode: "original" } });
    const pngData = resvg.render().asPng();

    res.setHeader("Content-Type", "image/png");
    res.status(200).send(Buffer.from(pngData));
  } catch (e) {
    console.error(`[UI Server] GET marked.png error:`, e);
    next(e);
  }
});

app.get('/:id/marked-region.png', async function(req, res, next) {
  try {
    const Resvg = getResvg();

    const id = req.params.id;
    const regionsStr = String(req.query.regions || "");
    const regions = parseRegionResponse(regionsStr);

    const response = await api.get(`/${id}`);
    const svg = response?.data?.svg;

    if (!svg || typeof svg !== "string" || !svg.trim().startsWith("<svg")) {
      return res.status(404).send("No SVG found for this visualization.");
    }

    let svgForRender = svg;
    const photoUrl = extractPhotoUrlFromForeignObject(svgForRender);

    svgForRender = removeCustomOverlays(svgForRender);
    svgForRender = cropSvgToForeignObjectBox(svgForRender);

    if (photoUrl) {
      const photoResp = await axios.get(photoUrl, { responseType: "arraybuffer" });
      const contentType = photoResp.headers["content-type"] || "image/png";
      const b64 = Buffer.from(photoResp.data).toString("base64");
      const dataUri = `data:${contentType};base64,${b64}`;

      svgForRender = replaceForeignObjectWithImage(svgForRender, dataUri);
    }

    const svgWithRegions = regions.length
      ? injectRegionsIntoSvg(svgForRender, regions)
      : svgForRender;

    const resvg = new Resvg(svgWithRegions, { fitTo: { mode: "original" } });
    const pngData = resvg.render().asPng();

    res.setHeader("Content-Type", "image/png");
    res.status(200).send(Buffer.from(pngData));
  } catch (e) {
    console.error(`[UI Server] GET marked-region.png error:`, e);
    next(e);
  }
});


// endpoint to load specific visualization
app.get('/:id', async function(req,res,next) {
    try {
        const firstQuery = Object.keys(req.query)[0];
        // Not named "static": that is a reserved word in strict mode, which
        // Babel applies when Jest loads this file.
        const isStatic = req.query.static || false;
        // main-ui puts the edit token in the editor iframe's URL. It stays there
        // because the editor reloads itself when switching between TIFF and other
        // images; no-referrer keeps the URL, token included, out of the Referer of
        // every request the page makes (the Bootstrap CDN among them). Only a
        // token for this visualization is rendered, so arbitrary input is not echoed.
        res.set('Referrer-Policy', 'no-referrer')
        const editToken = verifyEditToken(req.query.editToken) === req.params.id ? req.query.editToken : ""
        if (firstQuery != "static"){
            res.render("visualizer", {
                role: firstQuery,
                static: isStatic,
                parentOrigin: PARENT_ORIGIN,
                editToken
                // SVG will be loaded via AJAX to prevent UI freezing
            })
        } else {
            res.render("visualizer", {
                static: isStatic,
                parentOrigin: PARENT_ORIGIN,
                editToken
            })
        }
    } catch (e) {
        next(e)
    }
})

// catch-all
app.use('*', function (req, res, next) {
    res.status(404).send({
        error: "Requested resource " + req.originalUrl + " does not exist"
    })
})

// error case
app.use('*', function (err, req, res, next) {
    console.error("== Error:", err)
    res.status(500).send({
        error: "Server error.  Please try again later."
    })
})

// start server; skipped when required by tests, which drive `app` with supertest
if (require.main === module) {
    app.listen(process.env.VISUAL_UI_PORT, function () {
        console.log("== Server is running on port", process.env.VISUAL_UI_PORT)
    })
}

module.exports = app