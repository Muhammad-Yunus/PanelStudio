<div align="center">

# ⚡ Panel Studio

**Interactive DIN-Rail Electrical Panel CAD, PLC Automation Wiring & Real-Time IEC Circuit Simulator**

[![React](https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-4.21-0F172A?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Drizzle_ORM-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://orm.drizzle.team/)
[![IEC Standard](https://img.shields.io/badge/Compliance-IEC_60364_%2F_61439-059669?style=for-the-badge)](#apps-system-architecture)

</div>

---

## 📸 Interface Showcase

<p align="center">
  <img src="docs/main-3phase-panel.png" alt="Panel Studio — Main 3-Phase Distribution Canvas (Schneider NSX250N 3P + Power Meter iEM3255 3P + MEAN WELL NDR-240-24 + MOXA MGate MB3170 + L1/L2/L3 Busbars + 3.5cm Slotted Ducting)" width="100%" />
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/plc-automation-panel.png" alt="PLC Automation, Contactors & Field Cable Routing (Mitsubishi FX5U-16MR/ES + CHINT Contactors + Acti9 MCBs)" width="100%" />
      <br />
      <sub><strong>1. PLC Automation &amp; Field Cable Routing</strong> — Mitsubishi FX5U PLC, CHINT contactors, Top/Bottom Cable In/Out &amp; NYM gland inspector</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/din-rail-inspector.png" alt="Panel Import, Multi-Rail Sizing & Interactive 35mm DIN Rail Inspector" width="100%" />
      <br />
      <sub><strong>2. Panel Import &amp; DIN Rail Inspector</strong> — Export/import <code>.panel.json</code> designs, resize 35mm DIN rails &amp; manage multi-branch feeders</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/wizard-enclosure.png" alt="Project Creation Wizard — Enclosure & Supply Setup" width="100%" />
      <br />
      <sub><strong>3. Enclosure &amp; Supply Wizard</strong> — Enclosure presets (300×400mm to 800×560mm), 1ph/3ph grid &amp; auto-ducting config</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/wizard-components.png" alt="Project Creation Wizard — Component Picker & Auto-Placement Preview" width="100%" />
      <br />
      <sub><strong>4. Multi-Brand Catalog &amp; Auto-Placement</strong> — Live DIN-module fitting preview &amp; field gland cable estimation</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/ai-panel-agent.png" alt="AI Panel Agent — Automated Routing, Top Cable Out & Undo History" width="100%" />
      <br />
      <sub><strong>5. AI Panel Agent &amp; Session Undo</strong> — Natural-language enclosure resizing, branch cable-out wiring &amp; multi-step undo</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/export-bom-schedule.png" alt="Print Specification, BOM & Field Cables Schedule Export" width="100%" />
      <br />
      <sub><strong>6. Printable BOM &amp; Cable Schedule</strong> — Equipment spec sheet, DIN rail labels, CSV/JSON export &amp; Cable In/Out schedule</sub>
    </td>
  </tr>
</table>

---

## 📁 Project Structure

```text
panel-studio/
├── docs/                                # Documentation & README screenshot assets
├── public/                              # Static public assets
├── src/
│   ├── App.tsx                          # Root workspace state, toolbar, history & canvas orchestration
│   ├── main.tsx                         # React DOM entry point
│   ├── index.css                        # Tailwind CSS v4 design tokens & global styles
│   ├── types/
│   │   └── panel.ts                     # Core domain types (Project, Rails, Components, Busbars, Cables, Wires)
│   ├── data/
│   │   ├── catalog.ts                   # Multi-brand equipment catalog (Schneider, ABB, Siemens, Mitsubishi, Moxa, MeanWell)
│   │   ├── presets.ts                   # Pre-built distribution & PLC pick-and-place panel templates
│   │   └── basPresets.ts                # Building Automation System (BAS) preset configurations
│   ├── db/
│   │   ├── schema.ts                    # Drizzle ORM PostgreSQL schema (users, sessions, projects, simulationRuns, catalog)
│   │   ├── index.ts                     # PostgreSQL pool connection & idempotent schema/seed bootstrap
│   │   └── drizzle.config.ts            # Drizzle Kit configuration
│   ├── engine/
│   │   ├── electricalSolver.ts          # Graph-based potential propagation, I²t/Zs loop impedance, ampacity & PLC continuity checks
│   │   ├── aiPanelActions.ts            # Transactional AI action executor, practitioner 3-phase flow & panel rerouter
│   │   ├── panelAutoFix.ts              # One-click Auto-Route & Auto-Fix engine (missing busbars, crowding, ampacity, overflows)
│   │   ├── antiOverlap.ts               # Bounding-box collision resolver, DIN slot solver & enclosure boundary enforcement
│   │   ├── autoRelayout.ts              # Vertical rail height & 3.5cm slotted PVC ducting generator + enclosure optimizer
│   │   ├── cables.ts                    # Field Cable In/Out model (NYFGBY/NYM/N2XY/LiYCY), gland sizing & feeder matching
│   │   ├── projectWizard.ts             # Parametric enclosure generator with per-rail height awareness
│   │   └── smartWiring.ts               # Busbar spec builder & IEC 61439 max-2-conductor branch terminal limiter
│   └── components/
│       ├── PanelCanvas.tsx              # Interactive SVG CAD viewport (rails, ducts, busbars, scaled wires & armored cables)
│       ├── DinComponentSvg.tsx          # High-fidelity parametric SVG equipment faceplates & interactive toggles
│       ├── LeftSidebar.tsx              # Searchable component palette & brand filter
│       ├── RightInspector.tsx           # Component/Cable/Panel settings, diagnostics list & PLC simulation inspector
│       ├── ProjectWizardModal.tsx       # Two-step guided enclosure & auto-placement wizard
│       ├── AiAgentDrawer.tsx            # AI Panel Engineer assistant with action changelog & undo stack
│       ├── ExportSheetView.tsx          # Printable BOM, DIN rail stickers, Field Cables Schedule, CSV & JSON export
│       └── AuthAndCloudModal.tsx        # Cloud account sign-in/register & PostgreSQL project sync modal
├── server.ts                            # Express API server, scrypt auth, AI action proxy & Vite dev/static host
├── vite.config.ts                       # Vite bundler & Tailwind CSS v4 integration
├── tsconfig.json                        # Strict TypeScript compiler configuration
├── package.json                         # NPM scripts & dependencies
├── metadata.json                        # Applet metadata & server-side capability flags
└── .env.example                         # Environment variable template
```

---

## 🏗️ App's System Architecture

```mermaid
flowchart TB
    subgraph Client ["Browser Client (React 19 + SVG CAD)"]
        UI["Workspace Shell (App.tsx)\nLeftSidebar · RightInspector · Wizard · Export"]
        Canvas["PanelCanvas.tsx & DinComponentSvg.tsx\nVector DIN Rails, 3.5cm Ducts, Busbars & Scaled NYFGBY/NYM Cables"]
        UI <--> Canvas
    end

    subgraph Engine ["Deterministic Electrical & CAD Engine (src/engine)"]
        Solver["electricalSolver.ts\nNodal Potential Propagation · Ampacity · Zs/Ik"]
        Router["aiPanelActions.ts & panelAutoFix.ts\n3-Phase Load Balancing · Auto-Route · Auto-Fix"]
        Geom["antiOverlap.ts & autoRelayout.ts\nCollision Resolution · Adaptive Enclosure Fitting"]
        CableEng["cables.ts & smartWiring.ts\nFeeder Sizing · Gland Placement · Max-2-Wire Rule"]
    end

    subgraph Server ["Node.js / Express Backend (server.ts)"]
        API["REST Endpoints\n/api/auth · /api/projects · /api/catalog · /api/ai-agent"]
        Proxy["AI Prompt Orchestrator\nValidated via Zod aiActionSchema"]
    end

    subgraph Data ["Persistence Layer"]
        PG[("PostgreSQL\n(Drizzle ORM: users, sessions, projects, simulation_runs)")]
        LLM["Upstream LLM Endpoint\n(OpenAI-compatible / Gemini)"]
    end

    Canvas <--> Solver
    UI --> Router
    Router <--> Geom
    Router <--> CableEng
    UI <-->|"Bearer Session Auth / JSON"| API
    API <--> PG
    API --> Proxy --> LLM
    Proxy --> Router
```

### Core Subsystems

1. **Parametric SVG CAD Canvas (`PanelCanvas.tsx` + `DinComponentSvg.tsx`)**: Renders true-scale enclosures (`300×400mm` to `1000×800mm`), variable-height DIN rails (accommodating tall devices such as Schneider ComPacT `NSX250N 3P` MCCBs and MeanWell `NDR-240`), slotted 3.5cm trunking channels, orthogonal rounded ducted wire routing, and conductor-scaled cross-sections (up to `6×` stroke/sheath width for `95mm²` `NYFGBY` main feeders vs `2.5mm²` branch circuits).
2. **Real-Time Electrical Solver (`electricalSolver.ts`)**: Evaluates L1/L2/L3/N/PE and `24VDC`/`COM`/`DI`/`DO` signal continuity across breaker/contactor switch states, computes fault loop impedance ($Z_s$), prospective short-circuit withstand ($I_{cu}$ vs $I_k$), IEC 60364-4-43 thermal cable ampacity, terminal crowding (>2 conductors), and enclosure boundary overflows.
3. **Auto-Route, Auto-Fix & AI Agent Pipeline (`panelAutoFix.ts` + `aiPanelActions.ts`)**: Deterministic layout and wiring engine supporting bottom-in (`NYFGBY` -> `NSX250N`) -> top-out -> `L1/L2/L3` busbars -> balanced 1P/3P branch breakers, plus multi-step session undo and Zod-validated AI mutations.
4. **Express + PostgreSQL Persistence (`server.ts` + `src/db/`)**: Serves the Vite middleware in development and static `dist/` in production alongside scrypt-hashed token auth, project cloud sync, and simulation run snapshots (falls back gracefully to demo local workspace when PostgreSQL env vars are unset).

---

## 🛠️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend UI** | React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide Icons, Motion |
| **CAD & Simulation** | Custom HTML5 SVG Renderer, Deterministic Nodal Electrical Solver, Orthogonal Duct Router |
| **Backend Server** | Node.js, Express 4, `tsx` runtime, Zod request & AI action validation |
| **Database & ORM** | PostgreSQL (`pg`), Drizzle ORM (`drizzle-orm`, `drizzle-kit`) |
| **Build Tooling** | Vite 8 (`@vitejs/plugin-react`), TypeScript 7 (`tsc --noEmit`) |
| **AI Integration** | Server-side AI Agent (`/api/ai-agent`) with structured JSON CAD action schema (`@google/genai` / OpenAI-compatible) |

---

## ⚙️ How to Build

### 1. Prerequisites
- **Node.js** `>= 20.x`
- **npm** (or `bun`)
- *(Optional)* **PostgreSQL** instance (local or Cloud SQL / Supabase) for cloud account persistence

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in the required keys:

```bash
cp .env.example .env
```

```env
# Optional PostgreSQL persistence (omit for local demo workspace mode)
DB_HOST=localhost
DB_PORT=5432
DB_NAME=postgres
DB_USER=postgres
DB_PASSWORD=your_password
DB_SSL=false

# AI Panel Agent (OpenAI-compatible or Gemini API key)
GEMINI_API_KEY=your_gemini_api_key
AI_BASE_URL=https://api.openai.com/v1
AI_SECRET=your_ai_api_key
AI_MODEL=gpt-4o-mini
```

### 3. Install Dependencies & Run Locally

```bash
# Install packages
npm install

# Typecheck
npm run lint

# Start full-stack Express + Vite dev server on http://localhost:3000
npm run dev
```

### 4. Production Build

```bash
# Bundle frontend assets into dist/
npm run build
```

---

## 🚀 How to Deploy

`server.ts` serves both the REST API (`/api/*`) and the compiled static frontend (`dist/`) on `PORT` (defaults to `3000`) when `NODE_ENV=production`.

### Node.js / Cloud Run / VPS Deployment

1. **Build the client bundle:**
   ```bash
   npm ci
   npm run build
   ```
2. *(Optional)* **Push Drizzle database schema** (if using a managed PostgreSQL database):
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
   *(Note: `server.ts` also runs idempotent `CREATE TABLE IF NOT EXISTS` bootstrap and catalog seeding on startup.)*
3. **Start the production server:**
   ```bash
   NODE_ENV=production PORT=3000 npm start
   ```
4. **Environment variables on your host** (e.g., Google Cloud Run, Railway, Render, Fly.io):
   - Set `NODE_ENV=production` and `PORT=3000` (or platform-injected `PORT`).
   - Provide `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL=true` for persistent cloud projects.
   - Provide `AI_SECRET` / `GEMINI_API_KEY` and `APP_URL` for the server-side AI Panel Agent.
