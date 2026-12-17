const { signEditToken } = require('../../visualization/ui/lib/editToken')

/**
 * Returns an edit token for the visualization editor iframe, or "" if none can
 * be signed. Call it only after main-api has returned the visualization or
 * question for the logged-in user: that response is the proof of ownership the
 * token stands for. Without a token the editor still opens but cannot save, which
 * is safer than failing the whole page when SECRET_KEY is missing.
 */
function editTokenFor(contentId, sign = signEditToken) {
    if (contentId === undefined || contentId === null || contentId === '') return ''
    try {
        return sign(contentId)
    } catch (error) {
        console.error('Could not sign a visualization edit token:', error.message)
        return ''
    }
}

module.exports = { editTokenFor }
