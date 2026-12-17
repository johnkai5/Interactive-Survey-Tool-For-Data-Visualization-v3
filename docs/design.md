# Technical Design

This document describes the system as it exists at this commit. The
requirements it serves are in [requirements.md](requirements.md). Older decision
records live in `documents/adr/`.

## Context

```text
 Researcher (browser) ──┐                    ┌── Participant (browser, no account)
                        ▼                    ▼
                 ┌──────────────────────────────────┐
                 │ main-ui :5000 (Express+Handlebars)│
                 └───────┬──────────────────┬────────┘
                         │ REST + JWT       │ iframe / image fetch
                         ▼                  ▼
          ┌──────────────────────┐   ┌──────────────────────┐
          │ main-api :5050       │   │ visual-ui :8000      │
          │ users, designs,      │   │ visualization editor │
          │ questions, published │   │ and viewer           │
          └─────────┬────────────┘   └─────────┬────────────┘
                    ▼                          ▼
          ┌──────────────────────┐   ┌──────────────────────┐
          │ mysql-main           │   │ visual-api :8080     │
          │ (MySQL, volume)      │   │ SVG storage          │
          └──────────────────────┘   └─────────┬────────────┘
                                               ▼
                                     ┌──────────────────────┐
                                     │ mysql-visual         │
                                     │ (MySQL, volume)      │
                                     └──────────────────────┘
```

There are four Node.js services and two MySQL databases, all defined in
`docker-compose.yml`. Every Node service is built from the same `Dockerfile`
and the same source tree. Only the start command differs. An older diagram is
in `documents/archictecture.png`.

| Service | Entry point | Role |
| --- | --- | --- |
| `main-ui` | `main/ui/server.js` | Renders all researcher and participant pages with Handlebars. Calls `main-api` with the user's JWT, which is kept in an `access_token` cookie. Builds the Excel and ZIP results exports. |
| `main-api` | `main/api/server.js` | REST API for users, visualizations (metadata), survey designs, questions, and published surveys. Issues and checks JWTs. |
| `visual-ui` | `visualization/ui/server.js` | Serves the visualization editor and viewer (`visualization/ui/public/src/`). Stores uploaded PNG and JPEG files, and TIFF tile pyramids built in the uploader's browser, on disk in `visualization/ui/uploads/` (`visualization/ui/lib/rasterRoutes.js`). Renders marked responses to PNG with `@resvg/resvg-js`. |
| `visual-api` | `visualization/api/server.js` | Stores SVG content and display settings. Has no authentication. It is meant to be reached only from inside the Compose network. |

## Interfaces and Contracts

### main-api

All routes except register, login, logout, and the participant routes need an
`Authorization: Bearer <JWT>` header. The token's `sub` is the user's ID and
it expires after 24 hours (`main/api/lib/auth.js`). Requests for another
user's resource return `401`.

| Method and path | Purpose |
| --- | --- |
| `POST /users`, `POST /users/login`, `POST /users/logout` | Register, log in, log out |
| `GET /users/:id/{visualizations,surveyDesigns,publishedSurveys}` | List a user's resources |
| `POST/GET/PATCH/DELETE /visualizations[/:id]` | Visualization metadata |
| `POST /visualizations/content/:contentId/touch` | Update a visualization's last-modified time after the engine changes its content |
| `POST/GET/PATCH/DELETE /surveyDesigns[/:id]`, `POST /surveyDesigns/:id/duplicate` | Survey designs |
| `GET/POST /surveyDesigns/:id/questions` | List or add questions |
| `GET/PATCH/DELETE /questions/:id`, `POST /questions/:id/{moveUp,moveDown}` | Edit and reorder questions |
| `POST /surveyDesigns/:id/publishedSurveys` | Publish a snapshot of a design |
| `GET/PATCH/DELETE /publishedSurveys/:id` | Manage a published survey |
| `GET /takeSurvey/:hash`, `PATCH /takeSurvey/:hash` | Participant: load a survey, submit a response. No authentication. |

`documents/API_spec.txt` is the inherited API description. Where it disagrees
with the routes above, the routes are right.

### visual-api

| Method and path | Purpose |
| --- | --- |
| `GET /:id` | Get SVG content and settings |
| `POST /` | Create an empty visualization |
| `POST /:id/upload/{init,chunk,finalize}` | Chunked upload for large SVGs |
| `PUT /:id` | Replace SVG content or settings |
| `DELETE /:id` | Delete |

`visual-api` has no authentication, so it must not be reachable from outside
the Compose network: `docker-compose.prod.yml` publishes no port for it, and
`docker-compose.yml` binds it to `127.0.0.1` only. `visual-ui` checks edit
tokens in front of it (see visual-ui below). A chunked upload's `uploadId` is
random and belongs to the visualization it was started for, so `chunk` and
`finalize` answer 404 for it under any other id.

### visual-ui

`visual-ui` serves the editor at `GET /:id` and proxies uploads to `visual-api`.
It also serves `/:id/photo` (uploaded raster images), `/:id/svg-data`, and
`/:id/marked.png` and `/:id/marked-region.png` (a participant's marks drawn
onto the visual, used by the ZIP export).

**Who may write.** Reads (GET, HEAD, OPTIONS) need no authentication, because
participants have no account and load visuals through them. Every other
request needs an edit token for the visualization named by the path's first
segment, checked by one middleware before any route
(`visualization/ui/lib/editToken.js`):

- **Token:** a JWT signed with `SECRET_KEY`, with audience `visual-edit`, the
  content id in `cid`, and a 12-hour lifetime. The audience keeps a login JWT
  from being accepted as an edit token. The other way round, `main-api`
  accepts only tokens with a `sub` and no audience as logins
  (`main/api/lib/auth.js`), so an edit token is not a login.
- **Issuing:** `main-ui` signs one (`main/ui/editToken.js`) when it renders
  `GET /visualizations/:id` or `GET /questions/:id`, only after `main-api` has
  returned that visualization or question for the logged-in user. That is the
  ownership check. It holds because clients cannot set a visualization's
  `contentId` or a question's `visualizationContentId`: `PATCH` drops both
  from the body, and a question's visual is set only by importing or removing
  one. Importing answers 401 for a visualization the user does not own. It is
  passed as `editToken` in the editor iframe's URL. The
  login cookie is not used, because the browser does not send `main-ui`'s
  cookie to `visual-ui` when the two are on different hosts.
- **Using:** `GET /:id` renders the token into `#edit-token` only if it is
  valid for that id, and answers with `Referrer-Policy: no-referrer`. The
  editor sends it as `Authorization: Bearer` on every save and upload
  (`public/src/editAuth.js`). The token stays in the URL because the editor
  reloads itself when switching between TIFF and other images.
- **Refusals:** no token, or one that is forged, expired or not an edit token,
  gets 401. A token for another visualization gets 403. `POST /` names no
  visualization, so it always gets 403; `main-api` creates visualizations
  through `visual-api` directly.
- **Expiry:** an editor left open past 12 hours shows "Error while saving!"
  until the page is reloaded, which issues a new token.

`POST /:id/photo` accepts one PNG or JPEG of at most `PHOTO_MAX_BYTES` (50 MB
by default). Anything else gets 415, a larger file 413. The file is written
under a temporary name and stored as `{id}.png` or `{id}.jpg`, never under the
client's file name. The previous picture and any TIFF tiles are removed only
once the new file is complete.

TIFFs never reach the server as TIFFs. The editor's browser tiles them in a
worker (`public/src/raster/tiffWorker.js`) and uploads the result:

| Route | Purpose |
| --- | --- |
| `POST /:id/raster/uploads` | Start an upload; returns `{ uploadId }` |
| `PUT /:id/raster/uploads/:uploadId/:file?offset=N` | Write up to 16 MB of `level-N.bin`, `index.json` or `preview.png` at an offset, streamed to disk |
| `POST /:id/raster/uploads/:uploadId/commit` | Check `index.json` against the level files, replace the previous upload, copy the preview to `{id}.png`; returns `{ version }` |
| `DELETE /:id/raster/uploads/:uploadId` | Abort an upload |
| `GET /:id/raster/:file` | Serve a stored file, with Range support and long-lived caching (URLs carry `?v=`) |

An upload over `RASTER_MAX_BYTES` (2 GB by default) gets 413. Temporary
upload folders older than a day are removed when `visual-ui` starts. The
browser builds of `geotiff` and `proj4` are served at `/vendor/geotiff/` and
`/vendor/proj4/`.

### Front-end extension points

- **Question types** are defined in one place,
  `main/ui/public/src/questionTypes.mjs`. A new type is one object in that
  array.
- **Select Elements + Dropdown** questions are set per element. The code is in
  `visualization/ui/public/src/features/dropdownQuestions.js` (page wiring)
  and `dropdownQuestionData.js` (pure helpers).
  - **Storage:** each question and its answers are attributes on the SVG
    element, `dropdown-question` and `dropdown-choices` (a JSON array), saved
    with the visual like `label`. There is no database or API change.
  - **Editing:** the visual editor's Element Questions tool edits them. It is
    hidden until the question editor page opens it by posting
    `{setEditorMode}` (the type's `editorMode`). The visual editor only accepts
    modes listed in `EDITOR_MODES_FROM_PARENT`.
  - **Trusted messages:** the visual editor ignores `{setEditorMode}` and
    `{hideDropdownEditor}` unless they come from the window embedding it and
    from the main app's origin (`parentMessages.js`). `visualization/ui`
    renders that origin into the page from `MAIN_UI_URL`. If `MAIN_UI_URL` is
    unset, both messages are ignored and the Element Questions tool never
    appears.
  - **Answering:** participants run in the `selectDropdown` mode, where
    clicking a marked element opens a popup with its question and a dropdown
    of answers. The survey page reads the answers with the `dropdownAnswers`
    message and restores a draft with `{loadDropdownAnswers}`.
  - **Responses:** saved as JSON,
    `[{"id": "<visualId>", "question": "<text>", "choice": "<text>"}]`.
    `main/ui/responseFormat.js` turns them into readable text for the results
    preview and the Excel and ZIP exports.
  - **Publishing** does not snapshot the SVG, so editing element questions
    after publishing changes them for later participants. Each answer keeps
    the question text it answered for this reason.
  - **Changing type:** the question editor asks the researcher to confirm,
    then posts `{hideDropdownEditor}`, which hides the Element Questions tool,
    and autosaves the new type at once. `PATCH /questions/:id` strips the
    element questions (`main/api/lib/dropdownQuestions.js`), logging rather
    than failing if the visual API cannot be reached. The editor then reloads
    the visual, whose copy of the SVG still has them and would write them back
    on its next save.
- **Question editor autosave** (`main/ui/public/src/autosave.js`, wired in
  `questionEdit.js`) posts the whole form to the existing
  `POST /questions/:id/PATCH` UI route 800 ms after the last edit,
  and with `keepalive` on `pagehide`. It sends one save at a time, always
  sends an empty `visualizationId` so the question's edited visual is not
  re-imported, and fetches with `redirect: 'manual'`. Only the route's
  redirect counts as success, because the UI server's error handler answers
  200 with an error page. Importing or removing a visualization and Save
  Changes still submit the form, because the page must reload.
  `saveStatusCallbacks` drives the `#save-status` live region beside the
  heading ("Saving…", then "Changes saved at" the time, the same wording as
  the visualization editor). Save Changes and the `.unsaved` warnings are
  hidden until a save fails.
- **Survey Settings autosave** (`main/ui/public/src/surveySettingsEdit.js`)
  uses the same autosaver to post the settings form to
  `POST /surveyDesigns/:id/PATCH`. That form sends no `name`, so the generic
  UI route must not fill in a default one (`main/ui/defaultName.js` only does
  so on create or for a blank name). The same `#save-status` line sits beside
  the Survey Details heading. It shows "Changes could not be saved" on
  failure, when Save Settings also appears. The script also updates the
  server-rendered Preview tab as the settings change.
- **Element sounds** play when a participant clicks an element. The code is in
  `visualization/ui/public/src/features/elementSounds.js` (page wiring) and
  `elementSoundData.js` (pure helpers).
  - **Storage:** the sound is a base64 data URL in the element's
    `element-sound` attribute, with the file name in `element-sound-name`,
    saved with the visual like `dropdown-question`. There is no database or
    API change, and sounds are exported and imported with the SVG.
  - **Limits:** MP3, WAV, or OGG, at most 25 MB per file. Base64 makes the
    stored text about a third larger, and every autosave sends the whole SVG
    (in 1 MB chunks above 1 MB), so a visual with large sounds saves more
    slowly. Copying a question or survey design sends the SVG in one request,
    which the visual API caps at 50 MB, and each save is one MySQL row capped
    by `max_allowed_packet` (64 MB). So Save refuses a sound that would take
    the serialized SVG past `MAX_VISUAL_CHARS` (45 MB): in practice one 25 MB
    sound per visual, or several smaller ones.
  - **Safety:** an imported SVG can carry any attribute value, so a sound
    plays only if it is base64 audio of an allowed type
    (`isSafeSoundSource`). Remote URLs are refused, so an imported SVG cannot
    make participants' browsers fetch anything.
  - **Editing:** the Add Sound tool (`soundEditor` mode) is added by
    `selectElements.js` with the other element tools, right below Create
    Lasso, so it appears in the editor and on the debug page for every visual
    except TIFFs. Its name and mode are in `elementSoundData.js`. Clicking an
    element opens a popup to pick, preview, save, or remove its sound. The
    element being edited gets the `sound-editing` class, which is removed on
    close and whenever an SVG loads so it is never stored.
  - **Speaker icons:** clicking empty space, or an uploaded picture's
    background, places a `<text class="speaker-icon">🔊</text>` drawn element
    (`custom`) and opens its popup. A speaker is never selectable:
    `setSelectable` skips it, so Set Selectable and Make All Elements
    Selectable leave it out, and loading clears `selectable` from speakers
    stored before this rule. In Mark Points a click on a speaker plays it
    without placing a point. A speaker without a sound
    is removed when its popup closes, so Cancel and Remove speaker both delete
    it. While the popup is open, a click on empty space only closes it. In the
    tool a speaker can be dragged; its `mousedown` listener on
    `visualContainer` stops the event so the wrapper does not pan. An SVG with
    a full-size background shape has no empty space, so speakers can only be
    placed on visuals with gaps between elements. The popup's Size slider
    sets the icon's `font-size` as a percentage of the visual's full width
    (`SPEAKER_SIZE_RANGE`); the icon is centred on its `x` and `y`, so it grows
    in place, and a speaker that has a sound is saved when the slider is
    released. While the slider is held the popup stops following the icon,
    and it catches up on release (`change`, or `pointerup` when the size did
    not change). Speakers always show as the plain emoji: `style.css` turns off
    the fading, glow, and highlight animation that other elements get in
    every mode.
  - **Reloading:** loading a visual re-marks visual elements by tag, and
    `<text>` is not one of those tags, so `ExtractVisualElements` in
    `visualizationElement.js` also re-marks every drawn (`custom`) element.
    Without that, a reloaded speaker was no longer clickable or heard.
    Elements with a sound other than speakers keep their normal role: they
    can still be selected or marked as well as heard.
  - **Playing:** in the participant role, clicking an element with a sound
    plays it in every mode, without stopping the click's other effects.
    Static previews (`?static=true`) and drags do not play. One player is
    shared, so a new sound or a mode change stops the previous one, and
    clicking the element whose sound is playing stops it. Sounds go
    through one Web Audio `GainNode` each and fade in over 10 ms and out over
    40 ms, because cutting a waveform part-way through a cycle pops. Where
    the Web Audio API is missing they play and stop without fading.
  - **Volume:** the popup's Volume slider stores a percentage (5 to 200,
    `SOUND_VOLUME_RANGE`) in `element-sound-volume`, left off at 100. It is
    heard at once if the sound is playing and saved on release. Above 100
    needs the Web Audio gain; without it a sound can only be made quieter.
    There is no 0, because the participant's volume multiplies it and a
    silent sound could never be turned up; an imported 0 reads as 5.
    Participants get a volume control (`#participant-volume-control`, in
    `#button-header` before Options, Undo and Redo, so it never covers them)
    whenever the visual has a playable sound. It
    multiplies every sound's own volume and is kept in `localStorage`
    (`elementSoundVolume`), so it carries over to the next question. Editors
    and static previews do not get it.
  - **Participant marking:** elements with a sound get a green glow for
    participants, so it is not mistaken for the blue of a selected element.
    The rule uses `:where()` and comes before the mode rules, so hover,
    selection, and other marks still show over it. Speakers stay plain
    because the speaker rule turns off every glow.
  - **Not tied to question type:** sounds belong to the visual, so changing a
    question's type keeps them, unlike element dropdown questions.
- **Editor features** (zoom and pan, select elements, mark points, region
  select, tooltips, export) are modules in
  `visualization/ui/public/src/features/`. Start from
  `00_NEW_FEATURE_TEMPLATE.js`. Element events use one delegated listener
  (`elementEvents.js`) instead of a listener per SVG element, so large SVGs
  stay fast.
- **TIFF visualizations** are marked with `data-source-type="tiff"` and
  `data-raster` (the tile URL) on the root SVG, so no database column is
  needed. `raster/tileRenderer.js` draws only the visible tiles, at the
  coarsest level with at least one stored pixel per screen pixel, into a
  temporary layer marked `data-transient` that `svgSerialize.js` leaves out of
  saves and exports. It redraws from loaded tiles in the same frame as each
  zoom or pan, and loads a ring of tiles around the view ahead of time. The
  layer is sized in whole canvas pixels and placed with a `transform`, because
  browsers round a `foreignObject`'s own position and size. `pixelTooltip.js` shows the hovered pixel's exact values
  and coordinates (`raster/projections.js` converts projected ones), and
  `selectElements.js` skips the element editing tools for them.

## Data Model

### mysql-main (Sequelize models in `main/api/model/`)

| Table | Key fields | Relations |
| --- | --- | --- |
| `users` | `name` (unique), `password` (bcrypt hash) | Has many visualizations, survey designs, and published surveys |
| `visualizations` | `name`, `contentId` | Belongs to a user. `contentId` is the ID of the row in `mysql-visual`. This is not a foreign key. |
| `surveyDesigns` | `name`, `title`, `introText`, `conclusionText` | Belongs to a user. Has many questions. |
| `questions` | `number`, `text`, `type`, `required`, `allowComment`, `commentText`, `min`, `max`, `choices`, `disableZoom`, `disablePan`, `visualizationContentId` | Belongs to a survey design |
| `publishedSurveys` | `name`, `openDateTime`, `closeDateTime`, `status`, `linkHash`, `surveyDesign` (JSON), `questions` (JSON), `results` (JSON) | Belongs to a user |

`status` is worked out from the open and close times every time it is read.
`linkHash` is the SHA-256 of the published survey's ID, and it is the
participant's link. Responses are appended to `results.participants`.

### mysql-visual (`visualization/api/model/Visualization.js`)

| Table | Key fields |
| --- | --- |
| `visualizations` | `svg` (LONGTEXT), `detailsOnHover` |

Uploaded PNG and JPEG files are not stored in either database. They are files
in `visualization/ui/uploads/` inside the `visual-ui` container. A TIFF upload
is stored there as a `{id}.raster/` folder plus a preview `{id}.png` of at
most 2048 px; the original TIFF is not kept. The folder holds `index.json`
(size, pixel type, nodata, value range, georeferencing, and the offset and
length of every tile) and one `level-N.bin` per zoom level. Level N keeps
every 2^N-th pixel, so values such as fuel-model codes stay exact. Each tile is
256 x 256 values per band, deflate-compressed. The format is described in
`public/src/raster/rasterFormat.js`.

Both APIs call `sequelize.sync({ alter: true })` on startup, so model changes
alter tables directly. There are no migrations.

## Deployment

### Today

- **Local development:** `docker compose up --build` with the values in
  `.env`, as described in the README. Source is bind-mounted into the
  containers.
- **Production shape:** `docker-compose.prod.yml` runs the same six services
  without bind mounts and with fixed internal URLs. It is kept for a possible
  live server later and is not used while the target is local hosting.
- **CI:** `.github/workflows/docker-compose-build.yml` builds and starts the
  stack, then runs `npm test`, on every pull request and push to `main`.

### Production target (walking skeleton for fall week 10)

**Target: local hosting.** This project will not run on a live server in the
near future. "Deployed" here means the full stack runs from a tagged or named
commit on `main` on the machine of whoever hosts it, by following the README
quickstart (`docker compose up --build`), and serves the main app at
`http://localhost:5000/` and visual-ui at `http://localhost:8000/`. There is no
public production URL.

**Status (2026-12-03): met.** The walking skeleton, the thinnest slice that
crosses every service, runs this way: a researcher registers, uploads an SVG,
adds one Select Elements question, and publishes, and a participant answers
through the link. CI builds and starts the same Compose stack and runs
`npm test` against it on every pull request and push to `main`.

Because the app is reachable only from the hosting machine, participants must
take surveys on that machine or on its local network. Moving to a live server
later would need a host, a domain, and TLS; those prerequisites stay listed in
[risks.md](risks.md) as not needed for now.

Partner agreement: the project partner, Yue Zhang, agreed to local hosting as
the production target.

### Staging and rollback

- **Where changes are exercised first:** every pull request builds and starts
  the full Compose stack in CI and runs `npm test` against it. Locally,
  visualizations can be viewed on the visual-ui test endpoint
  (`http://localhost:8000/{VisualizationID}`). It cannot save without an edit
  token, so editing is tried through the main app's editor pages.
  Developers run the stack on their own machines with their own databases, so
  a change is exercised there before anyone hosting real surveys updates.
- **Gate before the hosted copy changes:** the `main` ruleset requires a pull
  request with one approving review and blocks force-pushes and deletion. It
  does not yet list the CI build as a required status check, so a pull
  request with red CI can still be merged; adding that check is tracked as R9
  in [risks.md](risks.md).
- **Rollback path:** whoever hosts the app updates only to tagged commits. To
  roll back, check out the previous tag and run `docker compose up --build`
  again. Because the schema changes through `sync({ alter: true })` and a code
  rollback will not undo it, both databases are backed up with `mysqldump`
  before every update and restored from that backup when a rollback must also
  undo data changes (see R4 in [risks.md](risks.md)).

## Decisions Deferred on Purpose

- **Authentication changes.** Token revocation on logout, login rate limits,
  and third-party login are proposed in
  `documents/adr/Xiyuan-Liang-RFC-Draft.md` and not yet decided.
- **Migrations.** Replacing `sync({ alter: true })` with Sequelize migrations
  waits until the production database exists.

## Open Technical Questions

- Should uploaded images move from the `visual-ui` container's disk to a
  volume or object storage? Today they are lost if the container is rebuilt
  without a volume.
- Will storing results as JSON in one row still work for surveys with
  thousands of participants?
