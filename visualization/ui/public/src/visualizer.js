import {VisualizationElement} from "./visualizationElement.js"
import {visualizerDecorator} from "./features/visualizerDecorator.js"
import {getDropdownAnswers, loadDropdownAnswers, hideDropdownEditor} from "./features/dropdownQuestions.js"
import {originOf, isFromTrustedParent} from "./parentMessages.js"
import {createSaveProgressGate, formatSavedStatus, setProgressVisible, setSavingIndicator} from "./saveIndicator.js"
import {expectOk, uploadTiff} from "./raster/rasterUpload.js"
import {progressLabel, startUploadStatus} from "./raster/uploadStatus.js"
import {serializeSvg} from "./svgSerialize.js"

export let debug = false
let visualizer
export let visualizationElement
export let svgElement
let pendingMessages = []
export const wrapper = document.getElementById("wrapper")                      // container that covers entire page
export const visualContainer = document.getElementById("visual-container")     // container for the visual
export const staticvis = (document.getElementById("static-visualization").value == "true")
export const hoverDetails = {enabled: false}
// What the visualization was uploaded as ("tiff" or null). It is stored on the
// root SVG, which keeps the type without a database column, and read from
// there so it always matches whichever SVG is loaded.
export function sourceType() {
    return svgElement ? svgElement.getAttribute("data-source-type") : null
}

const visualizerBase = {
    // called when the page loads regardless of role
    onPageLoad: function() {
        if (staticvis){
            document.getElementById("zoom-container").setAttribute("hidden", "true")
            document.getElementById("file-toolbar").setAttribute("hidden", "true")
            wrapper.setAttribute("static",true)
        } else {
            document.getElementById("zoom-container").removeAttribute("hidden")
            document.getElementById("file-toolbar").removeAttribute("hidden")
        }
    },
    
    // called when the page loads as an editor
    onPageLoadAsEditor: function() {
        // Attach file upload handler (element may load asynchronously)
        const uploader = document.getElementById("svg-uploader");
        if (uploader) {
            uploader.addEventListener("change", handleSvgUpload);
            uploader.dataset.listenerAttached = "true";
        }

        setupDragAndDrop()

        // help button
        document.getElementById("help-button").removeAttribute("hidden")
        document.getElementById("help-button").addEventListener("click", () => {
            document.getElementById("help-window").removeAttribute("hidden")
        })
        document.getElementById("close-help-window-button").addEventListener("click", () => {
            document.getElementById("help-window").setAttribute("hidden", "true")
        })
    },
    
    // called when the page loads as a participant
    onPageLoadAsParticipant: function() {
        document.getElementById("file-toolbar").setAttribute("hidden", "true")
    },
    
    // called when the page loads in debug mode
    onPageLoadDebug: function() {
        debug = true

        // Attach file upload handler (element may load asynchronously)
        const uploader = document.getElementById("svg-uploader");
        if (uploader) {
            uploader.addEventListener("change", handleSvgUpload);
            uploader.dataset.listenerAttached = "true";
        }

        setupDragAndDrop()

        // create debug mode buttons
        document.getElementById("editor-button").removeAttribute("hidden")
        document.getElementById("participant-button").removeAttribute("hidden")
    
        document.getElementById("editor-button").addEventListener("click", (evt) => {
            wrapper.classList.remove("participant") 
            wrapper.classList.add("editor") 
        })
    
        document.getElementById("participant-button").addEventListener("click", (evt) => {
            wrapper.classList.remove("editor") 
            wrapper.classList.add("participant") 
        })
    },

    // called when the SVG loads for the first time
    onFirstLoadSvg: function() {
        if (wrapper.classList.contains("editor") || debug) {
            

            page.addFileButton("Save", () => {
                // fetch(window.location.href, { 
                //     method: "PUT",
                //     body: JSON.stringify({
                //         svg: svgElement.outerHTML
                //     }),
                //     headers: {
                //         "Content-type": "application/json",
                //     },    
                // })
                autosave.save()
            })

            document.getElementById("uploader-container").setAttribute("hidden", "true")

            page.addFileButton("Import", () => {
                document.getElementById("svg-uploader").click()
            })
        }
    },

    // called each time the SVG loads
    onLoadSvg: function() {
		// set visualization toolbar to show
		wrapper.dataset.hasVisual = "true"
        // send scale factor to CSS
        document.body.style.setProperty("--visual-scale", visualizationElement.scale / 80 + "px")
        document.body.style.setProperty("--zoom-scale", visualizationElement.scale / 80 + "px")
    },

    // called when the page mode changes
    onChangeMode: function() {

    }
}

export const page = {
    changeModeListeners: [],
    mode: "",
    set mode(s) {
        // change class in wrapper for CSS
        wrapper.classList.remove(this.value)
        wrapper.classList.add(s)

        // set the mode
        this.value = s

        // call listeners after changing the mode
        for (const listener of this.changeModeListeners) {
            listener()
        }
    },
    get mode() {
        return this.value
    },

    // takes a function listener
    // makes it so function listener will be called when the page mode changes
    addChangeModeListener: function(listener) {
        this.changeModeListeners.push(listener)
    },

    addTool: function(toolName, toolMode) {
        // tools dropdown is hidden by default, remove
        document.getElementsByClassName("tools")[0].removeAttribute("hidden")
        //except options
        document.getElementById("options-dropdown").hidden = true;

        // create the button element
        const newTool = document.createElement("button")
        newTool.textContent = toolName

        // clicking the button will change the mode accordingly
        newTool.addEventListener("click", () => {
            this.mode = toolMode;
            if (this.mode == "detailEditor") {
                document.getElementById("groupTooltip").removeAttribute("hidden")
            } else {
                document.getElementById("groupTooltip").hidden = true;
            }

            if (this.mode == "highlightTool" || this.mode == "setSelectable"){
                document.getElementById("options-dropdown").removeAttribute("hidden")
            } else {
                document.getElementById("options-dropdown").hidden = true;
            }
        })

        // add button to DOM
        const toolButtons = document.getElementsByClassName("tool-buttons")[0]
        toolButtons.appendChild(newTool)
        return newTool
    },

    addOption: function(optionName, mode, onClick) {
        // options dropdown is hidden by default, remove
        document.getElementsByClassName("options")[0].removeAttribute("hidden")

        // create the button
        const newOption = document.createElement("button")
        newOption.textContent = optionName
        newOption.addEventListener("click", onClick)

        // button will only be visible in the right mode
        if (this.mode != mode)
            newOption.setAttribute("hidden", "true")
        this.addChangeModeListener(() => {
            if (this.mode == mode) {
                newOption.removeAttribute("hidden")
            } else {
                newOption.setAttribute("hidden", "true")
            }
        })

        // add button to DOM
        const optionButtons = document.getElementsByClassName("option-buttons")[0]
        optionButtons.appendChild(newOption)
    },

    addFileButton: function(buttonText, onClick) {
        // file dropdown is hidden by default, remove
        document.getElementsByClassName("file")[0].removeAttribute("hidden")

        // create the button
        const newFileButton = document.createElement("button")
        newFileButton.textContent = buttonText
        newFileButton.addEventListener("click", onClick)

        // add button to DOM
        const fileButtons = document.getElementsByClassName("file-buttons")[0]
        fileButtons.appendChild(newFileButton)
    }
}

export const autosave = {
    statusText: "",
    set statusText(s) {
        this.value = s
        const saveStatus = document.getElementById("save-status-text") || document.getElementById("save-status")
        if (saveStatus) {
            saveStatus.textContent = s
        }
    },
    lastSaveDurationMs: null,
    // Only the newest save may update the bar and status, so an older save
    // finishing late cannot hide a newer save's bar or claim it is done.
    saveSeq: 0,
    progressGate: null,
    hideTimer: null,

    save: async function() {
        const seq = ++this.saveSeq
        const isLatest = () => seq === this.saveSeq
        const startedAt = performance.now()

        const progressContainer = document.getElementById("upload-progress-container")
        const progressFill = document.getElementById("upload-progress-fill")
        const progressText = document.getElementById("upload-progress-text")
        const savingIndicator = document.getElementById("save-indicator")
        const progressElements = { progress: progressContainer, status: document.getElementById("save-status") }

        if (!progressContainer || progressContainer.hidden) setProgressVisible(progressElements, false)
        setSavingIndicator(savingIndicator, true)

        const setProgress = (percent, text) => {
            if (!isLatest() || !progressFill || !progressText) return
            progressFill.style.width = percent + "%"
            progressText.textContent = text
        }

        if (this.progressGate) this.progressGate.settle()
        clearTimeout(this.hideTimer)
        this.hideTimer = null

        setProgress(0, "Saving...")
        const gate = createSaveProgressGate({
            lastDurationMs: this.lastSaveDurationMs,
            show: () => {
                if (isLatest()) setProgressVisible(progressElements, true)
            }
        })
        this.progressGate = gate

        const finishSuccess = (completeText) => {
            gate.settle()
            if (!isLatest()) return
            this.lastSaveDurationMs = performance.now() - startedAt
            this.statusText = formatSavedStatus(new Date())
            setSavingIndicator(savingIndicator, false)

            if (progressContainer && !progressContainer.hidden) {
                setProgress(100, completeText)
                this.hideTimer = setTimeout(() => {
                    setProgressVisible(progressElements, false)
                    if (progressFill) progressFill.style.width = "0%"
                    this.hideTimer = null
                }, 2000)
            }
        }

        try {
            // Serialize SVG with XMLSerializer to ensure proper XML formatting
            // (e.g., HTML img tags inside foreignObject are properly closed)
            let svgData = serializeSvg(svgElement)

            const svgSizeBytes = new Blob([svgData]).size
            const svgSizeMB = (svgSizeBytes / 1024 / 1024).toFixed(2)

            const savingText = `Saving ${svgSizeMB}MB...`
            const completeText = `Complete! (${svgSizeMB}MB)`
            setProgress(5, savingText)

            // Use chunked upload for files > 1MB
            const CHUNK_SIZE = 1 * 1024 * 1024
            const useChunking = svgSizeBytes > CHUNK_SIZE
            const baseUrl = window.location.origin + window.location.pathname

            if (!useChunking) {
                // Small file - use direct PUT upload
                setProgress(50, savingText)

                const requestBody = { svg: svgData, detailsOnHover: hoverDetails["enabled"] }

                const response = await fetch(baseUrl, {
                    method: "PUT",
                    body: JSON.stringify(requestBody),
                    headers: { "Content-type": "application/json" }
                })

                if (response.ok) {
                    finishSuccess(completeText)
                } else {
                    const errorText = await response.text()
                    console.error("PUT upload error:", response.status, errorText)
                    throw new Error(`Upload failed: ${response.status}`)
                }
                return
            }

            // Large file - use chunked upload for better progress tracking
            const totalChunks = Math.ceil(svgSizeBytes / CHUNK_SIZE)

            // Initialize chunked upload session
            setProgress(10, savingText)

            const initResponse = await fetch(`${baseUrl}/upload/init`, {
                method: "POST",
                body: JSON.stringify({ totalChunks, fileSize: svgSizeBytes }),
                headers: { "Content-type": "application/json" }
            })

            if (!initResponse.ok) throw new Error("Failed to initialize upload")
            const { uploadId } = await initResponse.json()

            // Upload chunks sequentially
            for (let i = 0; i < totalChunks; i++) {
                const start = i * CHUNK_SIZE
                const end = Math.min(start + CHUNK_SIZE, svgSizeBytes)
                const chunk = svgData.substring(start, end)

                const chunkResponse = await fetch(`${baseUrl}/upload/chunk`, {
                    method: "POST",
                    body: JSON.stringify({
                        uploadId,
                        chunkIndex: i,
                        data: chunk
                    }),
                    headers: { "Content-type": "application/json" }
                })

                if (!chunkResponse.ok) {
                    throw new Error(`Failed to upload chunk ${i + 1}/${totalChunks}`)
                }

                // Update progress: 10% init + 80% chunks + 10% finalize
                const chunkProgress = 10 + (80 * (i + 1) / totalChunks)
                setProgress(chunkProgress, savingText)
            }

            // Finalize upload and save to database
            setProgress(95, savingText)

            const finalizeResponse = await fetch(`${baseUrl}/upload/finalize`, {
                method: "POST",
                body: JSON.stringify({ uploadId }),
                headers: { "Content-type": "application/json" }
            })

            if (!finalizeResponse.ok) {
                const errorText = await finalizeResponse.text()
                console.error("Finalize error response:", finalizeResponse.status, errorText)
                throw new Error(`Failed to finalize upload: ${finalizeResponse.status}`)
            }

            finishSuccess(completeText)

        } catch (error) {
            gate.settle()
            console.error("Save error:", error)
            console.error("Error stack:", error.stack)
            if (!isLatest()) return
            this.statusText = "Error while saving!"
            setSavingIndicator(savingIndicator, false)
            setProgressVisible(progressElements, false)
            if (progressFill) progressFill.style.width = "0%"
            alert(`Upload failed: ${error.message}. Check console for details.`)
        }
    }
}


// Load SVG asynchronously to prevent UI blocking
async function loadSVGAsync() {
    const svgLoaded = visualContainer.getAttribute('data-svg-loaded') === 'true'

    if (!svgLoaded) {
        // SVG not embedded - fetch it via AJAX
        try {
            const baseUrl = window.location.origin + window.location.pathname
            const response = await fetch(`${baseUrl}/svg-data`)

            if (!response.ok) throw new Error('Failed to load SVG')

            const data = await response.json()
            hoverDetails["enabled"] = data.detailsOnHover
            document.getElementById("checkTooltip").checked = hoverDetails["enabled"] 
            // Handle empty visualization state
            if (!data.svg || data.svg.trim() === '') {
                const spinner = document.getElementById('svg-loading-spinner')
                if (spinner) spinner.remove()

                visualContainer.innerHTML = '<p style="text-align: center; color: #666;">No visualization uploaded yet. Upload one to get started.</p>'

                // Show file uploader in editor/debug mode
                const uploaderContainer = document.getElementById('uploader-container')
                if (uploaderContainer && (wrapper.classList.contains('editor') || wrapper.classList.contains('debug'))) {
                    uploaderContainer.hidden = false

                    // Attach event listener if not already attached
                    const uploader = document.getElementById("svg-uploader")
                    if (uploader && !uploader.dataset.listenerAttached) {
                        uploader.addEventListener("change", handleSvgUpload)
                        uploader.dataset.listenerAttached = "true"
                    }
                }
                return true
            }

            // Parse and validate SVG
            const parser = new DOMParser()
            const svgDoc = parser.parseFromString(data.svg, 'image/svg+xml')
            const svgElement = svgDoc.documentElement

            // Validate SVG was parsed successfully
            const parserError = svgDoc.querySelector('parsererror')
            if (parserError) {
                console.error('SVG parsing error:', parserError.textContent)
                const spinner = document.getElementById('svg-loading-spinner')
                if (spinner) spinner.remove()
                visualContainer.innerHTML = '<p style="color: red; text-align: center;">Failed to parse SVG: Invalid XML format</p>'
                return false
            }

            // Insert SVG into DOM
            const spinner = document.getElementById('svg-loading-spinner')
            if (spinner) spinner.remove()
            visualContainer.appendChild(svgElement)

            // Convert legacy SVG image elements to foreignObject for better raster image support
            const images = svgElement.querySelectorAll('image')
            if (images.length > 0) {
                setTimeout(() => {
                    images.forEach((img) => {
                        const href = img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || img.getAttribute('href')
                        const x = parseFloat(img.getAttribute('x') || '0')
                        const y = parseFloat(img.getAttribute('y') || '0')
                        const width = parseFloat(img.getAttribute('width') || '500')
                        const height = parseFloat(img.getAttribute('height') || '500')

                        if (href) {
                            // Use foreignObject with HTML img for better raster image rendering
                            const foreignObject = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject')
                            foreignObject.setAttributeNS(null, 'x', x.toString())
                            foreignObject.setAttributeNS(null, 'y', y.toString())
                            foreignObject.setAttributeNS(null, 'width', width.toString())
                            foreignObject.setAttributeNS(null, 'height', height.toString())

                            const htmlImg = document.createElement('img')
                            htmlImg.src = href
                            htmlImg.style.width = '100%'
                            htmlImg.style.height = '100%'
                            htmlImg.style.objectFit = 'contain'
                            htmlImg.style.display = 'block'

                            htmlImg.addEventListener('error', (e) => {
                                console.error('Failed to load image:', href, e)
                            })

                            foreignObject.appendChild(htmlImg)
                            img.parentNode.replaceChild(foreignObject, img)
                        }
                    })
                }, 100)
            }

            // Show UI elements after SVG loads
            const buttonHeader = document.getElementById('button-header')
            if (buttonHeader) buttonHeader.hidden = false

            const progressContainer = document.getElementById('upload-progress-container')
            if (progressContainer) progressContainer.hidden = true

            const uploaderContainer = document.getElementById('uploader-container')
            if (uploaderContainer && (wrapper.classList.contains('editor') || wrapper.classList.contains('debug'))) {
                uploaderContainer.hidden = false
            }

        } catch (error) {
            console.error('Error loading SVG:', error)
            visualContainer.innerHTML = '<p style="color: red; text-align: center;">Failed to load visualization</p>'
            return false
        }
    } else {
        // SVG was pre-rendered in HTML - convert any legacy image elements
        const svgElement = visualContainer.firstElementChild
        if (svgElement && svgElement.tagName.toLowerCase() === 'svg') {
            const images = svgElement.querySelectorAll('image')

            images.forEach((img) => {
                const href = img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || img.getAttribute('href')
                const x = parseFloat(img.getAttribute('x') || '0')
                const y = parseFloat(img.getAttribute('y') || '0')
                const width = parseFloat(img.getAttribute('width') || '500')
                const height = parseFloat(img.getAttribute('height') || '500')

                if (href) {
                    // Convert to foreignObject for better raster image rendering
                    const foreignObject = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject')
                    foreignObject.setAttributeNS(null, 'x', x.toString())
                    foreignObject.setAttributeNS(null, 'y', y.toString())
                    foreignObject.setAttributeNS(null, 'width', width.toString())
                    foreignObject.setAttributeNS(null, 'height', height.toString())

                    const htmlImg = document.createElement('img')
                    htmlImg.src = href
                    htmlImg.style.width = '100%'
                    htmlImg.style.height = '100%'
                    htmlImg.style.objectFit = 'contain'
                    htmlImg.style.display = 'block'

                    foreignObject.appendChild(htmlImg)
                    img.parentNode.replaceChild(foreignObject, img)
                }
            })
        }

        // Show UI elements
        const buttonHeader = document.getElementById('button-header')
        if (buttonHeader) buttonHeader.hidden = false

        const progressContainer = document.getElementById('upload-progress-container')
        if (progressContainer) progressContainer.hidden = true

        const uploaderContainer = document.getElementById('uploader-container')
        if (uploaderContainer && (wrapper.classList.contains('editor') || wrapper.classList.contains('debug'))) {
            uploaderContainer.hidden = false
        }
    }

    return true
}

// start loading svg once page has loaded
addEventListener("DOMContentLoaded", async () => {
    // ===== CONNECT ICONS TO EXISTING FILE BUTTONS =====
    function triggerFileAction(action) {
        const buttons = document.querySelectorAll(".file-buttons button");

        for (let btn of buttons) {
            if (btn.textContent.toLowerCase().includes(action)) {
                btn.click();
                return;
            }
        }

        console.warn("File action not found:", action);
    }

    document.getElementById("icon-save").onclick = () => triggerFileAction("save");
    document.getElementById("icon-import").onclick = () => triggerFileAction("import");
    document.getElementById("icon-export").onclick = () => triggerFileAction("export");

    // Rotate buttons
    function rotateImage(degrees) {
        if (!svgElement) return;

        // Find the main visual element to rotate
        let targetElement = svgElement.querySelector("foreignObject");

        // If not found, look for a group element
        if (!targetElement) {
            const group = svgElement.querySelector("g");
            if (group) {
                targetElement = group;
            } else {
                // Group all visual content together
                const children = Array.from(svgElement.children).filter(
                    child => !child.classList.contains('custom') &&
                             child.tagName !== 'defs' &&
                             child.tagName !== 'style'
                );
                if (children.length === 0) return;

                // Wrap content in a group for rotation
                const wrapper = document.createElementNS("http://www.w3.org/2000/svg", "g");
                wrapper.setAttribute("id", "rotation-wrapper");
                children.forEach(child => wrapper.appendChild(child));
                svgElement.insertBefore(wrapper, svgElement.firstChild);
                targetElement = wrapper;
            }
        }

        if (!targetElement) return;

        const bbox = targetElement.getBBox();
        const cx = bbox.x + bbox.width / 2;
        const cy = bbox.y + bbox.height / 2;

        const currentTransform = targetElement.getAttribute("transform") || "";
        const rotateMatch = currentTransform.match(/rotate\(([^,)]+)/);
        const currentRotation = rotateMatch ? parseFloat(rotateMatch[1]) : 0;
        const newRotation = currentRotation + degrees;

        let newTransform;
        if (rotateMatch) {
            newTransform = currentTransform.replace(/rotate\([^)]+\)/, `rotate(${newRotation}, ${cx}, ${cy})`);
        } else {
            newTransform = `rotate(${newRotation}, ${cx}, ${cy}) ${currentTransform}`.trim();
        }

        targetElement.setAttribute("transform", newTransform);
        autosave.save();
    }

    document.getElementById("icon-rotate-left").onclick = () => rotateImage(-90);
    document.getElementById("icon-rotate-right").onclick = () => rotateImage(90);

    visualizer = visualizerDecorator(visualizerBase)

    page.addChangeModeListener(visualizer.onChangeMode)

    visualizer.onPageLoad()

    if (wrapper.classList.contains("editor")) {
        visualizer.onPageLoadAsEditor()
    } else {
        // debug mode
        if (wrapper.classList.contains("debug")) {
            visualizer.onPageLoadDebug()
        }

        page.mode = wrapper.className
        visualizer.onPageLoadAsParticipant()
    }

    // Load SVG asynchronously if not embedded
    await loadSVGAsync()

    if (visualContainer.firstElementChild && visualContainer.firstElementChild.tagName.toLowerCase() === 'svg') {
        svgElement = visualContainer.firstElementChild
        try {
            visualizationElement = new VisualizationElement(svgElement)
            visualizer.onLoadSvg();
            visualizer.onFirstLoadSvg();
            processPendingMessages()
        } catch (error) {
            console.error('Error creating VisualizationElement:', error)
        }
    }

});


// Handler for the file input change event
function handleSvgUpload(event){
    const file = event.target.files[0];
    if (file) processFile(file);
}

// Validates and loads an image file (SVG, PNG, JPG) into the editor.
function processFile(file) {
    if (!file) return;

    // Validate file type (case-insensitive)
    const fileName = file.name.toLowerCase();
    if (debug) {
        if (!fileName.endsWith('.svg')) return;
    } else {
        if (!/\.(svg|jpe?g|png|tiff?)$/.test(fileName)) return;
    }

    if (fileName.endsWith('.svg')) {
        const reader = new FileReader();
        reader.onload = async function(e) {
            await loadSvgFromText(e.target.result);
        }
        reader.onerror = function(e) {
            console.error("FileReader error:", e);
            alert("Failed to read file: " + e);
        }
        reader.readAsText(file);
    } else {
        loadRaster(file)
    }
}

// Sets up drag and drop file upload for the visualization editor.
function setupDragAndDrop() {
    const overlay = document.getElementById("drop-zone-overlay");
    let dragCounter = 0;

    wrapper.addEventListener("dragenter", (e) => {
        e.preventDefault();
        dragCounter++;
        if (overlay) overlay.removeAttribute("hidden");
    });

    // Required to allow drop
    wrapper.addEventListener("dragover", (e) => {
        e.preventDefault();
    });

    wrapper.addEventListener("dragleave", (e) => {
        e.preventDefault();
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            if (overlay) overlay.setAttribute("hidden", "true");
        }
    });

    wrapper.addEventListener("drop", (e) => {
        e.preventDefault();
        dragCounter = 0;
        if (overlay) overlay.setAttribute("hidden", "true");

        const file = e.dataTransfer.files[0];
        if (file) processFile(file);
    });
}

async function loadSvgFromText(svgText) {
    let firstUpload = true
    const parser = new DOMParser();
    const svgDoc = parser.parseFromString(svgText, "image/svg+xml");

    // Validate SVG was parsed successfully
    if (svgDoc.documentElement.nodeName === "parsererror") {
      console.error("Error parsing SVG:", svgDoc.documentElement);
      alert("Failed to parse SVG file. Invalid XML format.");
      return;
    }

    // Clear existing content
    if (svgElement && visualizationElement) {
      visualContainer.removeChild(visualizationElement.svg);
      firstUpload = false
    } else {
      // Remove placeholder message if present
      visualContainer.innerHTML = '';
    }

    // Insert SVG and initialize visualization
    svgElement = visualContainer.appendChild(svgDoc.documentElement);
    visualizationElement = new VisualizationElement(svgElement)

    // Show editor toolbar
    const buttonHeader = document.getElementById('button-header')
    if (buttonHeader) buttonHeader.hidden = false;

    // Hide progress bar (only shown during save operations)
    const progressContainer = document.getElementById('upload-progress-container')
    if (progressContainer) progressContainer.hidden = true

    // Auto-save in non-debug mode
    if (!debug) {
        await autosave.save()
    }

    // Initialize pan/zoom and editor controls
    if (visualizer) {
        visualizer.onLoadSvg();
        if (firstUpload) {
            visualizer.onFirstLoadSvg();
        }
    }
}

// helper: wait for an <img> to load so we can read naturalWidth/Height
function loadImageSize(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = reject;
    img.src = url;
  });
}

// Shows TIFF processing in the save progress bar, which is otherwise idle while uploading.
function showRasterProgress(fraction) {
    const progress = document.getElementById("upload-progress-container")
    const fill = document.getElementById("upload-progress-fill")
    const text = document.getElementById("upload-progress-text")
    setProgressVisible({ progress, status: document.getElementById("save-status") }, fraction < 1)
    if (fill) fill.style.width = Math.round(fraction * 100) + "%"
    if (text) text.textContent = progressLabel(fraction)
}

async function loadRaster(file) {
    const pageUrl = window.location.href.split('?')[0]
    // The links below are saved in the SVG, so they leave out the host: a full address
    // stops working once the app is reached at another one (see lib/photoLinks.js).
    const pagePath = window.location.pathname.replace(/\/$/, '')
    const fileUrl = pagePath + "/photo"
    const isTiff = /\.tiff?$/i.test(file.name)
    let rasterInfo = null

    if (isTiff) {
        // TIFFs are tiled in this browser and stored as a tile pyramid, so the
        // server never has to decode them (see raster/rasterUpload.js).
        const status = startUploadStatus()
        try {
            showRasterProgress(0)
            rasterInfo = await uploadTiff(file, pageUrl, {
                onProgress: fraction => {
                    showRasterProgress(fraction)
                    status.update(fraction)
                }
            })
            status.done()
        } catch (error) {
            console.error("TIFF upload failed:", error)
            showRasterProgress(1)
            status.fail()
            alert(error.message || "Upload failed.")
            return
        }
    } else {
        const formData = new FormData()
        const urlParts = window.location.href.split('/')
        const fileParts = file.name.split('.')
        formData.append('file', file, urlParts[urlParts.length-1].split('?')[0] + '.' + fileParts[fileParts.length-1]);

        const uploadResponse = await fetch(fileUrl, {
            method: "POST",
            body: formData
        })
        try {
            await expectOk(uploadResponse, "Upload")
        } catch (error) {
            alert(error.message)
            return
        }
    }
    const previousType = sourceType()
    const newType = isTiff ? "tiff" : null

    // Remove old SVG if one is already present
    let firstUpload = true
    if (svgElement && visualizationElement) {
        visualContainer.removeChild(visualizationElement.svg);
        firstUpload = false
    } else {
        visualContainer.innerHTML = '';
    }

    // Create SVG wrapper with foreignObject for raster image
    const MAX = 500;

    // A TIFF's preview is downsampled, so its full size comes from the upload instead.
    const { w: rawW, h: rawH } = rasterInfo
        ? { w: rasterInfo.width, h: rasterInfo.height }
        : await loadImageSize(fileUrl);

    // scale so the longer side is MAX
    const scale = MAX / Math.max(rawW, rawH);
    const w = Math.round(rawW * scale);
    const h = Math.round(rawH * scale);

    // Create SVG wrapper with foreignObject for raster image
    const newSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    newSvg.setAttributeNS(null, "width", String(w));
    newSvg.setAttributeNS(null, "height", String(h));
    newSvg.setAttributeNS(null, "viewBox", `0 0 ${w} ${h}`);
    newSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    if (newType) newSvg.setAttribute("data-source-type", newType);
    // Copied questions and survey designs keep this, so they read the original upload's tiles.
    if (rasterInfo) newSvg.setAttribute("data-raster", `${pagePath}/raster?v=${rasterInfo.version}`);

    const foreignObject = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
    foreignObject.setAttributeNS(null, 'x', '0');
    foreignObject.setAttributeNS(null, 'y', '0');
    foreignObject.setAttributeNS(null, 'width', String(w));
    foreignObject.setAttributeNS(null, 'height', String(h));

    const htmlImg = document.createElement('img');
    htmlImg.src = fileUrl;
    htmlImg.style.width = '100%';
    htmlImg.style.height = '100%';

    // once the container matches the image ratio, you can fill without distortion
    htmlImg.style.objectFit = 'fill';   // or keep 'contain' (it won't letterbox now)
    htmlImg.style.display = 'block';

    foreignObject.appendChild(htmlImg);
    newSvg.appendChild(foreignObject);

    svgElement = visualContainer.appendChild(newSvg);

    visualizationElement = new VisualizationElement(svgElement)

    // Show editor toolbar
    const buttonHeader = document.getElementById('button-header')
    if (buttonHeader) buttonHeader.hidden = false;

    // Hide progress bar (only shown during save operations)
    const progressContainer = document.getElementById('upload-progress-container')
    if (progressContainer) progressContainer.hidden = true

    // Auto-save
    console.log("Calling autosave.save()...")
    await autosave.save()
    console.log("autosave.save() completed")

    // The editing tools are added once per page load and depend on the source
    // type, so switching between TIFF and other images reloads to rebuild them.
    if (!firstUpload && previousType !== newType) {
        window.location.reload()
        return
    }

    // Re-initialize pan/zoom
    visualizer.onLoadSvg();
    if (firstUpload)
        visualizer.onFirstLoadSvg();
}


// The following function was adapted from stackoverflow user "inna" (Jan 19, 2018)
// Adapted from function transformPoint() (name was taken from Paul LeBeau's answer) 
// Sourced on 1/30/2025
// Source URL: https://stackoverflow.com/questions/48343436/how-to-convert-svg-element-coordinates-to-screen-coordinates
// export const screenToSVG = function(screenX, screenY) {
//     const p = DOMPoint.fromPoint(svgElement)
//     p.x = screenX
//     p.y = screenY
//     return p.matrixTransform(svgElement.getScreenCTM().inverse());
// }
export const screenToSVG = function(screenX, screenY, svg = visualizationElement?.svg || svgElement) {
  if (!svg) return { x: 0, y: 0 };

  const pt = svg.createSVGPoint();
  pt.x = screenX;
  pt.y = screenY;

  const ctm = svg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };

  const out = pt.matrixTransform(ctm.inverse());
  return { x: out.x, y: out.y };
};

// Editor tools the question editor page may switch to (see editorMode in questionTypes.mjs). Kept to a
// short list even though the message is origin-checked, so a parent can never open an unexpected tool.
const EDITOR_MODES_FROM_PARENT = ["dropdownEditor"]

// Main app origin rendered by visualization/ui/server.js from MAIN_UI_URL. Messages that change the editor
// are ignored unless they come from that origin and from the window embedding this frame.
const TRUSTED_PARENT_ORIGIN = originOf(document.getElementById("parent-origin")?.content)
if (wrapper?.classList.contains("editor") && !TRUSTED_PARENT_ORIGIN) {
    console.warn("MAIN_UI_URL is not set for the visualization UI, so the question editor page cannot control this editor")
}

function fromTrustedEditorParent(event) {
    return wrapper.classList.contains("editor") && isFromTrustedParent(event, window, TRUSTED_PARENT_ORIGIN)
}

// Processes a message from the parent window
function processMessage(event) {
    if (event.data == "count") {
        event.source.postMessage({ type: "count", count: visualizationElement.getNumberOfSelectedElements() }, "*")
    } else if (event.data == "ids") {
        event.source.postMessage({ type: "ids", ids: visualizationElement.getSelectedIds() }, "*")
    } else if (event.data == "dropdownAnswers") {
        event.source.postMessage({ type: "dropdownAnswers", ...getDropdownAnswers() }, "*")
    } else if (event.data?.loadDropdownAnswers) {
        loadDropdownAnswers(event.data.loadDropdownAnswers)
    } else if (event.data?.hideDropdownEditor) {
        // Sent by the question editor when a question stops being Select Elements + Dropdown
        if (fromTrustedEditorParent(event)) hideDropdownEditor()
    } else if (event.data?.setEditorMode) {
        if (fromTrustedEditorParent(event) && EDITOR_MODES_FROM_PARENT.includes(event.data.setEditorMode)) {
            page.mode = event.data.setEditorMode
        }
    } else if (event.data == "coordinates") {
        let coordinates = []
        const markContainer = document.getElementsByClassName("mark-container")[0]
        if (markContainer) {
            for (const mark of markContainer.getElementsByClassName("mark")) {
                coordinates.push("x:" + mark.cx.baseVal.value + "y:" + mark.cy.baseVal.value)
            }
        }
        event.source.postMessage({ type: "coordinates", coordinates: coordinates }, "*")
    } else if (event.data.selectIds) {
        for (const id of event.data.selectIds) {
            const elementToSelect = visualizationElement.getElementById(id)
            if (elementToSelect)
                visualizationElement.select(elementToSelect)
        }
    } else if (event.data.markCoordinates) {
        const markContainer = document.createElementNS("http://www.w3.org/2000/svg", "g")
        visualizationElement.svg.appendChild(markContainer)
        markContainer.classList.add("mark-container")

        for (const coordinate of event.data.markCoordinates) {
            if (!coordinate) continue
            const x = coordinate.split(":")[1]?.slice(0,-1)
            const y = coordinate.split(":")[2]
            if (x && y) {
                const point = document.createElementNS("http://www.w3.org/2000/svg", "circle")
                markContainer.appendChild(point)
                point.outerHTML = `<circle cx=\"${x}\" cy=\"${y}\" class=\"mark\"></circle>`
            }
        }
    }
    // --- NEW: region support ---
    else if (event.data === "region") {
        const region = (visualizer?.getRegionAnswer) ? visualizer.getRegionAnswer() : null
        event.source.postMessage({ type: "region", region }, "*")
    } else if (event.data?.setRegionMode) {
        page.mode = event.data.setRegionMode
    } else if (event.data?.clearRegion) {
        if (visualizer?.clearRegion) visualizer.clearRegion()
    } else if (event.data?.loadRegion) {
        if (visualizer?.loadRegion) visualizer.loadRegion(event.data.loadRegion)
    } else if (event.data.setMax) {
        document.getElementById("question-max").value = event.data.setMax
    }
}

// Processes any messages that arrived before the visualization was ready
export function processPendingMessages() {
    for (const event of pendingMessages) {
        processMessage(event)
    }
    pendingMessages = []
}

// Handles incoming messages from the parent window
window.addEventListener('message', (event) => {
    if (!visualizationElement) {
        pendingMessages.push(event)
        return
    }
    processMessage(event)
})