// Saves and uploads must prove the researcher may edit this visualization.
// main-ui signs an edit token for the logged-in owner and passes it in the
// editor iframe's URL; visual-ui renders it into #edit-token only if it is valid
// for this visualization. Participants' pages get no token, so they cannot write.

/** Returns the page's edit token, or "" when the page may not save. */
export function readEditToken(doc = document) {
    return doc.getElementById("edit-token")?.getAttribute("content") || ""
}

/**
 * Returns fetch options with the edit token's Authorization header added.
 * Callers pass headers as a plain object, which is all this merges.
 */
export function withEditToken(options = {}, token = readEditToken()) {
    if (!token) return options
    return { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` } }
}

/** fetch() for requests that change the visualization. */
export function authFetch(url, options = {}) {
    return fetch(url, withEditToken(options))
}
