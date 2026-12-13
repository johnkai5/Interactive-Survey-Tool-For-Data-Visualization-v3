/** @jest-environment jsdom */

import questionTypes, { SELECT_POINTS_WRITE_IN_TYPE } from "../../../main/ui/public/src/questionTypes.mjs"

const type = questionTypes.find(question => question.name === SELECT_POINTS_WRITE_IN_TYPE)
const origin = "http://localhost:8000"

test("the survey page loads saved points and collects the current response", () => {
    document.body.innerHTML = `
        <meta id="savedResponse">
        <meta id="requirements" max="2">
        <iframe id="displayedImage" src="${origin}/1?selectPointsWriteIn=true"></iframe>
    `
    const points = [{ id: "2", answers: [{ prompt: "Why?", text: "My answer" }] }]
    document.getElementById("savedResponse").setAttribute("response", JSON.stringify(points))
    const frame = document.getElementById("displayedImage").contentWindow
    const postMessage = jest.spyOn(frame, "postMessage").mockImplementation(() => {})

    type.onVisualLoaded()
    expect(postMessage).toHaveBeenCalledWith({
        loadPointWriteInAnswers: { points, max: "2" }
    }, origin)

    const onGet = jest.fn()
    type.getResponse(onGet)
    expect(postMessage).toHaveBeenLastCalledWith("pointWriteInAnswers", origin)
    const data = { type: "pointWriteInAnswers", points }
    window.dispatchEvent(new MessageEvent("message", { source: window, origin, data }))
    expect(onGet).not.toHaveBeenCalled()
    window.dispatchEvent(new MessageEvent("message", { source: frame, origin, data }))
    expect(onGet).toHaveBeenCalledWith(JSON.stringify(points))
})