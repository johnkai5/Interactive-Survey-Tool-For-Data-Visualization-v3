# Changelog

All notable user-visible changes to this project are documented in this file.

## [Unreleased]

### Added

- The question editor and the Survey Settings tab now save your changes
  automatically, shortly after you stop typing and again when you leave the
  page. Next to the page heading, a status shows "Saving…" and then "Changes
  saved at" the time, like the visualization editor. The Save Changes and Save
  Settings buttons are hidden and only appear when a save fails, together with
  a warning, so you can retry. The Survey Settings Preview tab follows your
  edits as you type. Changing a Select Elements + Dropdown question to another type now
  asks first, because saving the new type deletes its element questions.
- New question type, Select Elements + Dropdown. In the visual editor, the
  new Element Questions tool adds a question with answer choices to any
  element. Participants click each highlighted element and pick an answer
  from its dropdown. Results and exports list each element with its question
  and answer. Changing the question to another type deletes its element
  questions once the new type is saved.
- Survey makers can attach a sound to any element of a visualization with the
  new Add Sound tool in the visual editor. In the tool, every element
  highlights on hover, elements with a sound are outlined in blue, and drawn
  boxes and lassos are shown. Click an element, pick an MP3, WAV or OGG file
  of up to 25 MB, preview it with Play, set its volume, and save. To use a
  sound without an element, click empty space to place a speaker icon (🔊),
  then drag it to move it or use its Size slider to resize it. Participants
  see a green glow on elements with a sound and hear it when they click the
  element or speaker, in every question type, along with whatever else the
  click does; clicking it again while it plays stops it. Speakers are never
  answers: they cannot be selected and take no Mark Points point. A volume
  slider at the top right, beside Options, Undo and Redo, turns every sound
  up or down and is remembered for the next question. A new sound fades
  out the one playing instead of cutting it off. Sounds are saved and exported
  with the visualization. The tool is hidden for TIFF visualizations.
- Visualizations can now be uploaded as TIFF files, including large GeoTIFF
  data such as 1 GB elevation or fuel rasters. The uploader's browser cuts the
  TIFF into tiles at several zoom levels while it uploads, so the server never
  decodes it. During the upload the file picker is hidden and a loading
  spinner shows the progress. Viewers download and draw only the tiles on
  screen, at the detail the zoom level needs, so memory use stays about the
  same whatever the file size. Zoomed in, each data pixel shows as a crisp
  square, and panning and zooming stay sharp to the edges of the screen
  because nearby tiles are loaded ahead of time. Single-band data is shown in
  grayscale. Hovering over the image shows the exact value for each band and,
  for georeferenced files, the latitude and longitude (common US Albers,
  Oregon Lambert, UTM and Web Mercator projections) or projected X/Y with the
  EPSG code. The element editing tools are hidden for TIFF visualizations.
  Stored TIFF data is limited to 2 GB per upload by default; set
  `RASTER_MAX_BYTES` to change the limit.

### Fixed

- Saving a survey design's settings no longer renames it to "Untitled
  Survey".
- The CI workflow now runs `npm test` before `docker compose down`, so tests
  no longer run after the Docker stack has been shut down.
- Visualizations with many SVG elements no longer slow down each time the
  editor switches tools. Tooltip listeners used to be added to every element
  again on each tool switch, so they piled up.
- In the detail editor, labels can now be saved on the first element of a
  visualization. Before, the Modify button ignored it.
- `PATCH /questions/:id` no longer accepts `visualizationContentId` from the
  request body. A question's visual is set only by importing or removing a
  visualization, so a question can no longer be pointed at a visual that
  belongs to someone else.
- Importing a visualization into a question now checks that it is yours.
  Before, any visualization id could be imported, copying another
  researcher's visual.

### Changed

- The save progress bar in the visualization editor now appears only when a
  save takes longer than 1 second, or right away if the previous save did.
  Quick saves no longer flash the bar. When a save finishes, the status text
  shows "Changes saved at" with the time, so each save is still confirmed.
  An hourglass appears before the status text while a save is running and
  disappears when it finishes. While the progress bar is showing, it replaces
  the hourglass and status text. The bar's text reads "Saving" with the file size and then
  "Complete!" for every file size, instead of separate upload steps for large
  files. Screen readers announce the save status.
- Clicking, hovering and selecting elements now use one shared listener on the
  visualization instead of several listeners per element. This makes large
  SVGs load faster and use less memory.
- Wheel zoom and panning update the view at most once per animation frame. Fast
  trackpad scrolling gives the same zoom with fewer repaints.
- The home page and About pages now list the version 3 team. Former team
  members moved to the Past Contributors list on the home page.
- In the question editor, the Question Type field now comes before the
  Question Text field, since the type decides which other fields apply.
- Only the researcher who owns a visualization can save it or upload images
  to it. The visualization editor gets a 12-hour edit token from the page that
  opens it, so an editor left open longer shows "Error while saving!" until
  the page is reloaded. Opening `http://localhost:8000/{id}` directly, or the
  debug page at `http://localhost:8000/`, still shows a visualization but can
  no longer save it. Participants are not affected.
- Uploaded pictures must be PNG or JPEG files of at most 50 MB
  (`PHOTO_MAX_BYTES`). A rejected or failed upload now keeps the previous
  picture instead of removing it.

### Developer

- Adds the `geotiff` and `proj4` dependencies. `visual-ui` serves their
  prebuilt browser files at `/vendor/geotiff/` and `/vendor/proj4/`, because
  the front end has no build step. `jest.config.js` now transforms geotiff and
  its ES-module dependencies so tests can use it to make fixture TIFFs.
- `visualization/ui/server.js` now exports its Express app and only listens
  when run directly, so its routes can be tested with supertest.
- `visual-ui` refuses every request other than GET, HEAD and OPTIONS without
  an `Authorization: Bearer` edit token for the visualization in the path
  (401 without a valid token, 403 for another visualization's token).
  `main-ui` signs the token with `SECRET_KEY` after `main-api` has returned
  the visualization or question for the logged-in user, and passes it in the
  editor iframe's URL. `visual-ui` therefore now needs `SECRET_KEY`. See
  `visualization/ui/lib/editToken.js`.
- `main-api` no longer accepts a token without a `sub` or with an audience as
  a login, so a visualization edit token cannot be used to call it.
- `visual-api` is no longer reachable from outside the machine:
  `docker-compose.yml` binds port 8080 to `127.0.0.1`, and
  `docker-compose.prod.yml` publishes no port for it. Chunked upload ids are
  now random and only work under the visualization they were started for.
- `docker-compose.prod.yml` passes `SECRET_KEY` to `main-api`, `main-ui` and
  `visual-ui` instead of relying on a `.env` file copied into the image.

- Front-end modules can now be unit tested with Jest in a jsdom environment.
  This adds the `jest-environment-jsdom` and `@babel/preset-env` dev
  dependencies and a `babel.config.js` that only Jest uses.
- Jest now also transforms `.mjs` files, so `questionTypes.mjs` and its
  helpers can be unit tested.
- The visualization UI now reads `MAIN_UI_URL`. The visual editor only accepts
  editor-changing messages from the main app's origin, so set it wherever the
  visualization UI runs. `docker-compose.prod.yml` now passes it to the
  `visual-ui` service.
