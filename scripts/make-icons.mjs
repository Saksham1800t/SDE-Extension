// Regenerates public/icons from assets/sde-logo.png by running scripts/make-icons.ps1 (Windows PowerShell, built-in System.Drawing).
// Run: npm run store:icons
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./make-icons.ps1', import.meta.url));
const root = process.env.SystemRoot ?? 'C:\\Windows';
const exe = `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const r = spawnSync(exe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { stdio: 'inherit' });
process.exit(r.status ?? 1);
