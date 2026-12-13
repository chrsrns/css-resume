# CSS Resume

A modern, responsive online resume web application with real-time updates and print-to-PDF functionality. Built with vanilla JavaScript, Tailwind CSS, and Webpack, this project dynamically fetches and displays professional resume data from a backend API.

## ✨ Features

- **📱 Responsive Design** – Optimized for all screen sizes with Tailwind CSS
- **⚡ Real-Time Updates** – WebSocket integration for live resume content changes
- **🎨 Skeleton Loading** – Smooth loading placeholders for better UX
- **🖨️ Print-Optimized** – Auto-adjusts layout for PDF export (67% zoom, limited sections)
- **🔄 Progressive Rendering** – Sections load independently for faster perceived performance
- **🔌 Auto-Reconnect** – WebSocket reconnection with linear backoff (up to 5 retries)
- **🎯 Modular Architecture** – Clean separation of API, WebSocket, and rendering logic
- **📦 Modern Tooling** – Webpack bundling, hot reload, and development proxy

## 🚀 Quick Start

### Prerequisites

- Node.js (v14 or higher recommended)
- npm or yarn
- Backend API server running on `http://localhost:8000` (for development)

### Installation

1. Clone the repository:

```bash
git clone https://github.com/chrsrns/css-resume.git
cd css-resume
```

2. Install dependencies:

```bash
npm install
```

The application will open automatically at `http://localhost:8080/css-resume/`.

## 🔧 Configuration

The application can be configured via the global `window.__CONFIG__` object, typically injected in the HTML or at runtime:

```javascript
window.__CONFIG__ = {
  API_BASE_URL: "/api", // Backend API endpoint
  RESUME_ID: "00000000-0000-0000-0000-000000000000", // Resume UUID to fetch
};
```

The `?resume_id=<uuid>` query parameter overrides `RESUME_ID` for a single
visit — handy for previewing a different public resume without changing
config. Only canonical UUID strings are accepted; anything else falls back
to `RESUME_ID`. The parameter is ignored when a JSON resume source is in use.

### Render modes

Six query parameters control how sections render. They apply in API
mode, JSON mode, on screen, and in print/PDF output.

- `?skillsInline=<0|1>` — `1` renders skills as a single bullet-separated
  string (`JavaScript • Python • Rust`); `0` renders the classic
  per-skill progress bars. Any other value (or a missing parameter)
  falls back to `SKILLS_INLINE` in `window.__CONFIG__`; `false` means
  bars, anything else means inline (the default).
- `?pillsInline=<0|1>` — `1` renders project technologies and the
  per-language framework lists as bullet-separated strings; `0` renders
  the pill-style tags. Falls back to `PILLS_INLINE` (`false` = pills,
  otherwise inline — the default).
- `?profileImageSize=<px>` — sets the profile image to a square `N`
  pixel size (width `Npx`, 1:1 aspect ratio, `object-fit: cover`). Only
  positive integers are accepted; invalid values fall back to
  `PROFILE_IMAGE_SIZE` in `window.__CONFIG__`, and when neither is
  valid the image renders at its intrinsic size capped by the layout
  width.
- `?profileImage=<0|1>` — `0` hides the profile image entirely;
  `1` enables it. Falls back to `PROFILE_IMAGE` (`false` = hidden,
  otherwise enabled — the default). With visibility enabled, a
  missing or blank `profile_image_url` still renders no image — the
  hardcoded fallback photo was removed, so `index.html` ships no
  `src` and hidden images carry no `src` at all.
- `?printProjects=<N>` — caps how many portfolio projects appear in
  print/PDF output. Only positive integers are accepted; invalid values
  fall back to `PROJECT_PRINT_LIMIT` in `window.__CONFIG__`, then to the
  default of 6. Screen rendering is controlled separately by
  `?projects` and `PROJECT_LIMIT`.
- `?printExperiences=<N>` — caps how many work-experience entries appear
  in print/PDF output. Only positive integers are accepted; invalid
  values fall back to `EXPERIENCE_PRINT_LIMIT` in `window.__CONFIG__`,
  then to the default of 2. Screen rendering always shows every entry
  regardless of this parameter.

### JSON resume documents

JSON mode accepts a schema_version: 2 payload in either of two shapes. The first is an envelope:

```json
{
  "schema_version": 2,
  "generator": "projects_backend_database",
  "document": { "resume": { "name": "Jane Doe" } }
}
```

or a bare document whose top-level object is the document itself:

```json
{
  "resume": { "name": "Jane Doe" }
}
```

A bare document is treated as schema version 2 unless it carries a different
top-level `schema_version`. Envelopes must carry `schema_version: 2`; version
1, version 3, and malformed documents show the JSON error banner instead of
rendering. Schema-v2 metadata such as `visibility` and `video` is accepted but
not rendered as page content.

JSON mode renders the supplied rows verbatim, including rows marked
`active: false`. The caller owns inactive-row filtering before invoking JSON
mode or the PDF renderer.

### Development Proxy

The webpack dev server proxies `/api` requests to `http://localhost:8000` by default. Modify `webpack.config.dev.js` to change the backend URL:

```javascript
proxy: [
  {
    context: ["/api"],
    target: "http://your-backend-server:port",
    changeOrigin: true,
  },
];
```

## 📖 Usage

### Development

Run the development server with hot reload:

```bash
npm start
```

Run the `tailwindcss` process to watch for changes:

```bash
npx tailwindcss -i ./css/input-tailwind.css -o ./css/style.css --watch
```

## 🛠️ Technologies

- **[Webpack 5](https://webpack.js.org/)** – Module bundler and dev server
- **[Tailwind CSS 3](https://tailwindcss.com/)** – Utility-first CSS framework
- **[Prettier](https://prettier.io/)** – Code formatter with Tailwind plugin
- **Vanilla JavaScript (ES6+)** – No framework dependencies
- **WebSocket API** – Real-time bidirectional communication
- **[Date Format Library](https://github.com/felixge/node-dateformat)** – Date formatting utilities

## 📁 Project Structure

```
css-resume/
├── css/
│   ├── input-tailwind.css    # Tailwind source with print styles
│   └── style.css             # Compiled Tailwind output
├── js/
│   ├── app.js                # Main application logic
│   ├── date.format.js        # Date formatting utilities
│   └── vendor/               # Third-party scripts
├── img/                      # Profile photos and project thumbnails
├── index.html                # HTML template
├── package.json              # Dependencies and scripts
├── tailwind.config.js        # Tailwind configuration
├── webpack.common.js         # Shared Webpack config
├── webpack.config.dev.js     # Development Webpack config
└── webpack.config.prod.js    # Production Webpack config
```

## 📡 API Integration

### Expected Endpoints

The application expects the following REST API endpoints, all relative to the configured `API_BASE_URL` (e.g. `/api`):

- `GET /resume/:id` – Fetch resume metadata
- `GET /resume/:id/skills` – Technical skills
- `GET /resume/:id/education` – Education history
- `GET /resume/:id/education/:educationId/key_points` – Key points for an education entry
- `GET /resume/:id/work_experiences` – Work experience
- `GET /resume/:id/work_experiences/:workExperienceId/key_points` – Key points for a work experience entry
- `GET /resume/:id/portfolio_projects` – Portfolio projects
- `GET /resume/:id/portfolio_projects/:portfolioProjectId/key_points` – Key points for a project
- `GET /resume/:id/portfolio_projects/:portfolioProjectId/technologies` – Technologies used by a project
- `GET /resume/:id/languages` – Programming languages
- `GET /resume/:id/languages/:languageId/frameworks` – Frameworks for a language

### WebSocket Events

The application subscribes to real-time updates via WebSocket:

**Client → Server:**

```json
{
  "type": "subscribe",
  "resume_id": "00000000-0000-0000-0000-000000000000",
  "token": "optional-auth-token"
}
```

**Server → Client:**

```json
{
  "type": "resume.changed",
  "resume_id": "00000000-0000-0000-0000-000000000000",
  "action": {
    "updated": "education"
  }
}
```

Supported update types: `personalinfo`, `education`, `frameworks`, `languages`, `projects`, `skills`, `experience`

## 🖨️ Print/PDF Export

Click the **"Save as PDF"** button or use your browser's print function (`Ctrl+P` / `Cmd+P`). The print layout automatically:

- Scales content to 67% zoom for optimal page fitting
- Hides navigation elements and interactive buttons
- Limits portfolio projects to first 6 entries
- Limits work experiences to the first 2 entries (override with `?printExperiences`)
- Preserves colors with `print-color-adjust: exact`

### Server-side PDF renderer

The repository includes a headless Chromium renderer for backend-generated
PDFs. Install dependencies first, then install the pinned browser revision:

```bash
npm install
npx playwright-core install chromium
```

Render a schema-version-2 JSON file through the npm wrapper:

```bash
npm run pdf -- --json <file> [--out <file>] [--print-projects <N>] [--print-experiences <N>]
```

or invoke the CLI directly:

```bash
node scripts/render-pdf.js --json <file> [--out <file>] [--print-projects <N>] [--print-experiences <N>]
```

When `--out` is absent, the input extension is replaced with `.pdf`; when the
input has no extension, `.pdf` is appended. Paths may be absolute or relative
to the caller's working directory. The renderer's own asset root is resolved
from `scripts/render-pdf.js`, so callers such as a backend service may use a
foreign working directory.

`--print-projects <N>` and `--print-experiences <N>` are optional independent
print caps with the same effect as the corresponding `printProjects` and
`printExperiences` query parameters. Each value must be a positive decimal
ASCII integer; leading zeroes are accepted when the numeric value is positive.
Missing, signed, decimal, whitespace-containing, zero, or non-digit values are
invalid, and duplicate flags are rejected. When a flag is absent, no explicit
cap is passed and the normal query/config/default behavior remains unchanged.
The backend normally passes these flags after `--out`; the renderer accepts
them in any argument order.

Exit status is `0` only after the output file is written, starts with `%PDF-`,
and parses as exactly one PDF page. The CLI uses `exit 69` only when the
renderer runtime is unavailable: `playwright-core` cannot be imported, the
pinned Chromium executable is missing, Chromium cannot launch, or the local
static server cannot bind. Print-layout overflow, including output whose
parsed page count is not one, uses `exit 70`. Argument errors, unreadable or
invalid JSON, navigation/render failures, internal timeout, indeterminate page
count, and invalid output use another nonzero status. Renderer output avoids
copying resume document content into stdout or stderr.

The renderer serves only the allowlisted local asset set on an ephemeral
`127.0.0.1` port under `/css-resume/`. Page network requests are limited to
that exact renderer origin and `data:` URLs. Remote HTTP/HTTPS images and all
other schemes or origins are blocked; a blocked image does not abort the
render. No credentials or authorization headers are added.

Print layout uses the same `@page` CSS as browser printing. Content that
overflows the fixed A4 print layout is treated as a render failure rather
than silently clipped. In tightly sandboxed containers, Chromium may need the
platform's usual `--no-sandbox` operational workaround; do not weaken network
or input validation to accommodate it.

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

Copyright (c) 2024 Christian Louise B. Aranas

## 👤 Author

**Christian Louise Aranas**

- Email: [aranaschristianlouise@gmail.com](mailto:aranaschristianlouise@gmail.com)
- GitHub: [@chrsrns](https://github.com/chrsrns)
- Location: Cabuyao, Laguna
