// Backs the question editor's Previous Question and Next Question / + New Question buttons (issue #65).
// Each one saves the open question first, then opens the neighboring question, so an instructor can
// move through a survey without returning to the survey overview.

// Form field the editor sends to say where to go after the save. It is a UI instruction, not question
// data, so it is removed before the body is relayed to the API.
const NEXT_ACTION_FIELD = "nextAction"
const DIRECTIONS = ["previous", "next"]

/**
 * Removes the editor's next-action field from a submitted question form.
 * @param {object} body the parsed form body; modified in place
 * @returns {"previous"|"next"|null} where to go after saving, or null to stay on this question
 */
function takeNavigationRequest(body) {
    const direction = body[NEXT_ACTION_FIELD]
    delete body[NEXT_ACTION_FIELD]
    return DIRECTIONS.includes(direction) ? direction : null
}

/**
 * Finds the questions before and after a question, in the order participants see them.
 * @param {Array<{id: number, number: number}>} questions every question in the survey, in any order
 * @param {number|string} questionId
 * @returns {{previous: object|null, next: object|null}}
 */
function findNeighbors(questions, questionId) {
    // Same order the API and the survey overview use, so the buttons match what the instructor sees
    const ordered = [...questions].sort((a, b) => a.number - b.number || a.id - b.id)
    const index = ordered.findIndex(question => String(question.id) === String(questionId))
    if (index === -1) return { previous: null, next: null }
    return { previous: ordered[index - 1] || null, next: ordered[index + 1] || null }
}

/**
 * Loads the neighbors of a question from the API.
 * @param {import("axios").AxiosInstance} api client for the main API
 * @param {number|string} surveyDesignId the survey the question belongs to
 * @param {number|string} questionId
 * @param {object} auth axios request config carrying the user's token
 */
async function loadNeighbors(api, surveyDesignId, questionId, auth) {
    const { data } = await api.get(`/surveyDesigns/${surveyDesignId}/questions`, auth)
    return findNeighbors(data.questions || [], questionId)
}

/**
 * Works out which question to open after saving, creating one when Next is pressed on the last question.
 * The survey and its questions are read fresh after the save rather than taken from the form, so the
 * result is right even if questions were added, moved or deleted in another tab.
 * @param {import("axios").AxiosInstance} api client for the main API
 * @param {number|string} questionId the question that was just saved
 * @param {"previous"|"next"} direction
 * @param {object} auth axios request config carrying the user's token
 * @returns {Promise<string>} the editor URL to open
 */
async function navigationTarget(api, questionId, direction, auth) {
    const { data: question } = await api.get(`/questions/${questionId}`, auth)
    const neighbors = await loadNeighbors(api, question.surveyDesignId, questionId, auth)
    const target = neighbors[direction]
    if (target) return `/questions/${target.id}`

    if (direction === "next") {
        const { data: created } = await api.post(`/surveyDesigns/${question.surveyDesignId}/questions`, {}, auth)
        return `/questions/${created.id}`
    }
    // Previous on the first question has nowhere to go, so the editor reopens on the saved question
    return `/questions/${questionId}`
}

module.exports = { takeNavigationRequest, findNeighbors, loadNeighbors, navigationTarget }
