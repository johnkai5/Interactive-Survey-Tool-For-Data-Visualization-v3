import questionTypes, { SELECT_DROPDOWN_TYPE } from "./questionTypes.mjs"
import { createAutosaver, postForm, saveStatusCallbacks } from "./autosave.js"

// Saving a type other than Select Elements + Dropdown makes the API delete the element questions,
// and autosave saves the type change right away.
export const LEAVE_DROPDOWN_WARNING = "Changing the question type will delete the questions on this visualization's elements. Continue?"

document.addEventListener('DOMContentLoaded', () => {
    const questionType = document.getElementById("type")
    const minLabel = document.getElementById("min-label")
    const maxLabel = document.getElementById("max-label")
    const multiChoiceSection = document.getElementById("multiple-choice-section")
    const minLine = document.getElementById("min-line")
    const maxLine = document.getElementById("max-line")
    const requiredLine = document.getElementById("required-line")
    const requiredElement = document.getElementById("required")
    const commentElement = document.getElementById("allowComment")
    const minElement = document.getElementById("min")
    const maxElement = document.getElementById("max")
    const typeDescription = document.getElementById("type-description")
    const commentDiv = document.getElementById("commentDiv")
    const commentText = document.getElementById("commentText")
    let typeInfo = null

    const form = document.getElementById("question-form")

    // Created once the page has set up its fields, so the load-time updates below are not saved
    let autosaver = null
    function onChange() {
        autosaver?.schedule()
    }

    // making min connected to required
    // if not required min should be 0 and the input field is readonly
    function updateMinReadOnlyStatus() {
        if (!requiredElement.checked) {
            minElement.value = 0
            minElement.setAttribute("readonly", "true")
        } else {
            minElement.removeAttribute("readonly")
        }
        onChange()
    }

    // update on page load
    updateMinReadOnlyStatus()

    // update whenever required box is checked/unchecked
    requiredElement.addEventListener("change", updateMinReadOnlyStatus)
    commentElement.addEventListener("change", (event) =>{
        if (event.target.checked){
            commentDiv.removeAttribute("hidden")
        } else {
            commentDiv.setAttribute("hidden", "true")
        }
        onChange()
    })
    // hide on initiation
    if (!commentElement.checked){
        commentDiv.setAttribute("hidden", "true")
    }

    // "input" saves while the user types; "change" alone waits for the field to lose focus
    commentText.addEventListener("input", onChange)

    // update the min and max when out of bounds
    minElement.addEventListener('input', (event) => {
        const setValue = Math.floor(event.target.value)
        minElement.value = setValue
        if (maxElement.value < setValue){
            maxElement.value = setValue
        }
        if (setValue < 0){
            minElement.value = 0
        }
        onChange()
    })

    maxElement.addEventListener('input', (event) => {
        const setValue = Math.floor(event.target.value)
        maxElement.value = setValue
        if (minElement.value > setValue){
            minElement.value = setValue
        }
        if (setValue< 0){
            maxElement.value = 0
        }
        onChange()
    })


    // show appropriate content based on specified question type
    function updateContent() {
        // get info about question type
        typeInfo = questionTypes.filter(type => type.name == questionType.value)[0]
        onChange()

        // update description
        typeDescription.textContent = typeInfo.description

        // update min/max section
        if (typeInfo.hasMinMax) {
            minLine.removeAttribute("hidden")
            maxLine.removeAttribute("hidden")
            minLabel.textContent = typeInfo.minText + ": "
            maxLabel.textContent = typeInfo.maxText + ": "
        } else {
            minLine.setAttribute("hidden", "true")
            maxLine.setAttribute("hidden", "true")
        }
        
        // show choices section?
        if (typeInfo.hasChoices)
            multiChoiceSection.removeAttribute("hidden")
        else
            multiChoiceSection.setAttribute("hidden", "true")

        // show required line?
        if (typeInfo.hasRequired) 
            requiredLine.removeAttribute("hidden")
        else {
           requiredLine.setAttribute("hidden", "true") 
           requiredElement.checked = false
           updateMinReadOnlyStatus()
        }
    }

    // update on page load
    updateContent()
        
    // Messages to the visual editor below the form, if the question has a visual. The visual queues
    // messages until its SVG loads, so sending early is safe.
    const visualFrame = document.getElementById("displayedImage")
    function postToVisual(message) {
        if (visualFrame?.contentWindow) {
            visualFrame.contentWindow.postMessage(message, new URL(visualFrame.src).origin)
        }
    }

    function sendEditorMode() {
        if (typeInfo.editorMode) postToVisual({ setEditorMode: typeInfo.editorMode })
    }
    visualFrame?.addEventListener("load", sendEditorMode)
    sendEditorMode()

    // The visual keeps its own copy of the SVG, so after the API strips the element questions it must
    // reload, or its next save would write them back.
    function reloadVisual() {
        if (visualFrame) visualFrame.src = visualFrame.src
    }

    // Leaving Select Elements + Dropdown hides its tool at once. The API deletes the element questions
    // when the new type is saved, which autosave does right away, so the user confirms first.
    let previousType = typeInfo
    questionType.addEventListener("change", () => {
        const leavingDropdown = previousType.name === SELECT_DROPDOWN_TYPE && questionType.value !== SELECT_DROPDOWN_TYPE
        if (leavingDropdown && visualFrame && !window.confirm(LEAVE_DROPDOWN_WARNING)) {
            questionType.value = previousType.name
            return
        }
        updateContent()
        if (leavingDropdown) {
            postToVisual({ hideDropdownEditor: true })
        }
        if (previousType.editorMode === "pointWriteInEditor" && typeInfo.editorMode !== previousType.editorMode) {
            postToVisual({ hidePointWriteInEditor: true })
        }
        sendEditorMode()
        previousType = typeInfo
        if (leavingDropdown && visualFrame) {
            autosaver.flush().then(reloadVisual)
        }
    })

    const textEntry = document.getElementById("text")
    textEntry.addEventListener("input", onChange)

    // Importing a visualization still submits the whole form, because the page must reload to show it.
    // The submit carries every field, so autosave stops rather than send a save alongside it.
    const visualizationDropdown = document.getElementById("visualizationId")
    visualizationDropdown.addEventListener("change", (event) => {
        if (event.target.value != ""){
            autosaver.detach()
            form.submit()
        }
    })

    // save button behavior
    const saveQuestionButton = document.getElementById("save-question-button")
    saveQuestionButton.addEventListener("click", (event) => {
        event.preventDefault()
        autosaver.detach()
        // save without resending the import
        document.getElementById("visualizationId").value = ""
        form.submit()
    })
    
    // removing a visual
    const removeVisualButton = document.getElementById("remove-visualization-button")
    if (removeVisualButton) {
        removeVisualButton.addEventListener("click", (event) => {
            // negative number removes visualization
            event.preventDefault()
            autosaver.detach()
            visualizationDropdown.value = "-1"
            form.submit()
        })
    }

    function updateChoices() {
        const items = [...document.querySelectorAll("#choice-list li")].map(li =>
            li.textContent.trim()
        )
        const choices = items.join("|")
        document.getElementById("choices").value = choices
        onChange()
    }

    function createChoice(value){
        const li = document.createElement("li")
        li.className = "list-group-item d-flex align-items-center col ltr"
        li.textContent = value

        // choice remove
        const removeBtn = document.createElement("div")
        removeBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>'
        removeBtn.className = "btn-outline-danger mr-3"
        removeBtn.onclick = () => {li.remove(); updateChoices()}

        li.prepend(removeBtn)
        document.getElementById("choice-list").appendChild(li)
    }

    // recreate saved choices
    const savedChoices = document.getElementById("choices").value
    if (savedChoices != ""){
        const listChoices = savedChoices.split("|")
        for (const choice of listChoices){
            createChoice(choice)
        }
    }

    function addChoice() {
        const input = document.getElementById("choice-input")
        const value = input.value.trim().replace("|", "")
        if (value === "") return

        createChoice(value)
        input.value = ""
        input.focus()
        updateChoices()
    }

    // adding/removing choices (multiple choice/radio)
    document.getElementById("add-choice-btn").addEventListener("click", () => {
        addChoice()
    })

    // capture enter on add choice and add choice instead
    document.getElementById("choice-input").addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
            event.preventDefault()
            addChoice()
        }
    })
    
    // Matches what a native submit of the form sends, so the UI server treats both the same.
    // visualizationId is always empty: a selected value would re-import the visualization over this
    // question's edited copy, and -1 would delete it.
    function serializeForm() {
        const body = new URLSearchParams(new FormData(form))
        body.set("visualizationId", "")
        return body.toString()
    }

    // On failure the unsaved-changes warnings replace the status, since then the edits really are unsaved
    autosaver = createAutosaver({
        serialize: serializeForm,
        send: (body, options) => postForm(form.action, body, options),
        ...saveStatusCallbacks({
            status: document.getElementById("save-status"),
            button: saveQuestionButton,
            warnings: document.getElementsByClassName("unsaved")
        })
    })

    // Saves edits made inside the debounce window when the user leaves, e.g. via the back link
    window.addEventListener("pagehide", () => autosaver.flushOnLeave())
})

