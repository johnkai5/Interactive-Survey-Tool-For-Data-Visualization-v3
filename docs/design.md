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

### visual-ui

`visual-ui` serves the editor at `GET /:id` and proxies uploads to `visual-api`.
It also serves `/:id/photo` (uploaded raster images), `/:id/svg-data`, and
`/:id/marked.png` and `/:id/marked-region.png` (a participant's marks drawn
onto the visual, used by the ZIP export).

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
  visualizations can be tried on the visual-ui test endpoint
  (`http://localhost:8000/{VisualizationID}`), which writes to no database.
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
- Can `visual-api` stay unauthenticated in production if it is reachable only
  inside the Compose network?
- Will storing results as JSON in one row still work for surveys with
  thousands of participants?
