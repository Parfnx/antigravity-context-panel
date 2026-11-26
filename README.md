# Antigravity Context & Memory Panel

Standalone `Memory` button in the Antigravity left sidebar (above `MCP` / `Fast switch` / `Settings`) with a popover to browse, search, and clean Cascade memories, rules, skills, and workflows.

## Features
- **Memories** (`GetCascadeMemories`, `DeleteCascadeMemory`): inspect saved Cascade memories, filter by text/path, expand full content, and delete with two-step confirmation.
- **Rules** (`GetAllRules`): browse active global and workspace rules and open rule files directly.
- **Skills** (`GetAllSkills`) & **Flows** (`GetAllWorkflows`): search installed skills (`SKILL.md`) and workflows and open local files.
- Theme-adaptive UI; compatible with `antigravity-mcp-panel`, `antigravity-fast-switch`, and `antigravity-ascii-wallpapers`.

## Requirements
- Windows 10/11
- Python 3
- Node.js (`node --check` during `app.asar` verification)

## Install
```powershell
git clone https://github.com/Parfnx/antigravity-context-panel.git
cd antigravity-context-panel
powershell -ExecutionPolicy Bypass -File .\apply.ps1
```

## Rollback
```powershell
powershell -ExecutionPolicy Bypass -File .\unpatch.ps1
```

## Note
Re-apply with `.\apply.ps1` after Antigravity auto-updates.
