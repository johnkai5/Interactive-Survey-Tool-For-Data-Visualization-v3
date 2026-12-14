// Names given to a visualization or survey design left without one, so lists never show a blank entry.

const DEFAULT_NAMES = {
    visualizations: 'Untitled Visualization',
    surveyDesigns: 'Untitled Survey'
}

/**
 * Fills in a default name on a request body bound for the generic resource route, in place.
 * A name is filled in only when the resource is being created (no id) or the form sent a blank name.
 * Other updates, such as Survey Settings, do not send a name at all, and filling one in there would
 * rename the resource.
 * @param {string} resource the route's :resource, e.g. "surveyDesigns"
 * @param {string|undefined} id the route's :id
 * @param {object} body the request body
 */
function applyDefaultName(resource, id, body) {
    const defaultName = DEFAULT_NAMES[resource]
    if (!defaultName) return

    const creating = id === undefined
    const blank = typeof body.name !== 'string' || body.name.trim() === ''
    if (blank && (creating || 'name' in body)) {
        body.name = defaultName
    }
}

module.exports = { applyDefaultName, DEFAULT_NAMES }
