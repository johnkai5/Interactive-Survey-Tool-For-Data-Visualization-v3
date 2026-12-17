// Edit tokens let the visualization editor save one visualization.
//
// main-ui signs one only after main-api has returned the visualization or
// question for the logged-in user, which is main-api's ownership check. The
// login cookie cannot be used here: visual-ui runs on another host when the
// app is tunnelled, so the browser does not send main-ui's cookie to it, and
// putting the 24-hour login JWT in a URL would expose the whole account.
//
// The audience keeps a login JWT from being accepted as an edit token. An edit
// token carries no `sub`, so main-api's per-user ownership checks never match it.
const jwt = require('jsonwebtoken')

const EDIT_AUDIENCE = 'visual-edit'
const EDIT_TOKEN_LIFETIME = '12h'

// Read on every call so a missing secret always fails closed, and tests can set it.
function secret() {
    return process.env.SECRET_KEY
}

/** Returns a token that allows writes to one visualization's content id. */
function signEditToken(contentId) {
    if (!secret()) throw new Error('SECRET_KEY is not set, so edit tokens cannot be signed.')
    return jwt.sign({ cid: String(contentId) }, secret(), {
        audience: EDIT_AUDIENCE,
        expiresIn: EDIT_TOKEN_LIFETIME
    })
}

/** Returns the content id the token allows, or null if it is missing, forged, expired or not an edit token. */
function verifyEditToken(token) {
    if (!token || !secret()) return null
    try {
        const payload = jwt.verify(token, secret(), { audience: EDIT_AUDIENCE })
        return typeof payload.cid === 'string' ? payload.cid : null
    } catch {
        return null
    }
}

function bearerToken(req) {
    const [scheme, token] = (req.get('Authorization') || '').split(' ')
    return scheme === 'Bearer' ? token : null
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Express middleware: every write must carry an edit token for the
 * visualization named by the first path segment. Reads stay open because
 * survey participants, who have no account, load visuals through them.
 * Deny by default, so a new write route is protected without remembering to.
 */
function requireEditToken(req, res, next) {
    if (READ_METHODS.has(req.method)) return next()
    const allowedId = verifyEditToken(bearerToken(req))
    if (!allowedId) return res.status(401).send({ error: 'A valid edit token is required.' })
    const targetId = req.path.split('/')[1]
    if (!targetId || targetId !== allowedId) {
        return res.status(403).send({ error: 'This edit token is for a different visualization.' })
    }
    next()
}

module.exports = { signEditToken, verifyEditToken, requireEditToken, EDIT_AUDIENCE }
