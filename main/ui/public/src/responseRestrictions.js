import saveAnswer from "./responseSave.js"
import questionTypes from "./questionTypes.mjs"

document.addEventListener('DOMContentLoaded', () => {
    const requirements = document.getElementById("requirements")
    const required = requirements.getAttribute("required")
    const min = requirements.getAttribute("min")
    const max = requirements.getAttribute("max")
    const questionType = requirements.getAttribute("questionType")
    
    const nextButton = document.getElementById("next-button")
    const prevButton = document.getElementById("prev-button")

    const typeInfo = questionTypes.filter(type => type.name == questionType)[0]
    typeInfo.onPageLoaded?.()

    const iframe = document.getElementById("displayedImage")
    if (iframe) {
        iframe.addEventListener("load", () => {
            typeInfo.onVisualLoaded?.(max)
        })
    }
    
    function goToNextPage() {
        saveAnswer(() => {
            const questionNumber = document.getElementById("questionNumber").getAttribute("number")
            const questionTotal = document.getElementById("questionTotal").getAttribute("total")

            if (questionNumber == questionTotal) {
                const style = document.createElement('style')
                style.innerHTML = '*{cursor: wait !important;}'
                document.head.appendChild(style)
                setTimeout(() => {window.location.href = nextButton.getAttribute("href")}, 3000)
            } else {
                window.location.href = nextButton.getAttribute("href")
            }
        })
    }

    function goToPrevPage() {
        const previousUrl = prevButton.getAttribute("href")

        saveAnswer(() => {
            window.location.href = previousUrl
        }, message => {
            document.getElementById("error-text").textContent = message

            if (window.confirm(`${message}\n\nGo back without saving changes to this question?`)) {
                window.location.href = previousUrl
            }
        })
    }

    prevButton.addEventListener('click', goToPrevPage)

    // on clicking the next button, check for restrictions
    nextButton.addEventListener('click', () => {
        typeInfo.checkRequirement(min, max, required, (failText) => { document.getElementById("error-text").textContent = failText }, goToNextPage)
    })
})
