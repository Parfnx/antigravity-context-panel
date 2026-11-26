# Antigravity Context & Rules Panel

Standalone `Rules` button in the Antigravity left sidebar (above `MCP` / `Fast switch` / `Settings`) with a popover to browse, search, and open active rules, skills, workflows, and customization load states.

## Features
- **Rules** (`GetAllRules` + local `~/.gemini/config/GEMINI.md` fallback): inspect active global and workspace rules and open files directly.
- **Skills** (`GetAllSkills`) & **Flows** (`GetAllWorkflows`): search installed skills (`SKILL.md`) and workflows and open local files.
- **Loaded** (`GetCustomizationStates`): inspect loaded customizations and plugin/rule error details.
- Theme-adaptive UI; compatible with `antigravity-mod-manager` and all sibling sidebar panels.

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
