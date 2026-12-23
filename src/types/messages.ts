// PLAN §5.1: typed discriminated union, validated at runtime. Unknown messages are dropped.
import type { AxeMeta, AxeRuleSlice } from './a11y';
import type { ElementSnapshot, FrameMeta } from './snapshot';
import { DEBOUNCE_MAX_MS, DEBOUNCE_MIN_MS, type LiveDelta } from './live';
import { MAX_MOTION_ITEMS, type MotionProbeResult } from './motion';
import { HANDLER_ROLES, MAX_HANDLER_TARGETS, type HandlerProbeResult } from './handlers';
import { CONTROL_EDGES, MAX_FORCED_CONTROLS, type ForcedColorsResult } from './forced-colors';
import { MAX_TABBABLE, MAX_WALK_STOPS, type KeyboardWalk } from './keyboard';
import { MAX_PROBE_TARGETS, PROBE_STATES, type StateProbeResult, type StateTarget } from './states';
import { COLOR_SCHEMES, MAX_VIEWPORT, MIN_VIEWPORT, type CdpFailure, type CdpState, type ColorScheme, type ViewportPreset } from './viewport';

export const PORT_NAME = 'uilint-panel';

export type OverlaySeverity = 'critical' | 'warning' | 'info';

/** One box to draw on the page. The label is a short, already-redacted issue title. */
export interface OverlayItem {
  elementId: string;
  severity: OverlaySeverity;
  label: string;
}

export const MAX_OVERLAY_ITEMS = 100;

/**
 * Viewport-first scanning (PLAN §9.1a). A scan or axe request without a phase does everything in one pass. With phases, the
 * 'viewport' request handles what is on screen and the 'rest' request the remainder; both carry the same `sessionId`, which is how the
 * page knows which elements the first one already reported.
 */
export type ScanPhase = 'viewport' | 'rest';
export interface PhaseInfo {
  phase?: ScanPhase;
  sessionId?: string;
}

export type PanelToWorker =
  | { kind: 'ping'; tabId: number }
  | { kind: 'permission/check'; tabId: number; origin: string }
  | { kind: 'permission/register'; tabId: number; origin: string }
  | ({ kind: 'scan/start'; tabId: number; requestId: string } & PhaseInfo)
  | ({ kind: 'axe/start'; tabId: number; requestId: string } & PhaseInfo)
  | { kind: 'overlay/highlight'; tabId: number; items: OverlayItem[]; scroll: boolean }
  | { kind: 'overlay/clear'; tabId: number }
  /** Show the page at this screen size through the debugger (PLAN §8.7). The session stays open until `cdp/release`. */
  | { kind: 'cdp/emulate'; tabId: number; preset: ViewportPreset }
  /** Show the page with this color scheme preferred (PLAN §8.7b), through the same session. */
  | { kind: 'cdp/scheme'; tabId: number; scheme: ColorScheme }
  /** Look at how these elements change when hovered, keyboard-focused and pressed (PLAN §8.7c). Answered with `cdp/states`. */
  | { kind: 'cdp/probe-states'; tabId: number; targets: StateTarget[] }
  /** Press Tab through the page and record where focus goes (PLAN §8.6). Answered with `cdp/keyboard`. */
  | { kind: 'cdp/walk-keyboard'; tabId: number }
  /** List what keeps moving, with and without "reduce motion" asked for (PLAN §8.7b). Answered with `cdp/motion`. */
  | { kind: 'cdp/probe-motion'; tabId: number }
  /** Look at what marks the edge of each button and field, with and without forced colors (PLAN §8.7b). Answered with `cdp/forced-colors`. */
  | { kind: 'cdp/probe-forced-colors'; tabId: number }
  /** Ask which events the custom controls and what is above them listen for (PLAN §8.6). Answered with `cdp/listeners`. */
  | { kind: 'cdp/probe-listeners'; tabId: number }
  | { kind: 'cdp/release'; tabId: number }
  /** Watch the scanned page and report what changes (PLAN §9.3). `watchId` is the session id of the scan that is on screen. */
  | { kind: 'watch/start'; tabId: number; watchId: string; debounceMs: number; axe: boolean }
  | { kind: 'watch/stop'; tabId: number };

export type WorkerToPanel =
  | { kind: 'pong'; at: number }
  | { kind: 'permission/status'; origin: string; granted: boolean; registered: boolean }
  | { kind: 'scan/progress'; requestId: string; frameId: number; scanned: number }
  | { kind: 'scan/chunk'; requestId: string; frameId: number; elements: ElementSnapshot[]; done: boolean; meta?: FrameMeta }
  | { kind: 'axe/chunk'; requestId: string; frameId: number; rules: AxeRuleSlice[]; done: boolean; meta?: AxeMeta; error?: string }
  | { kind: 'error'; message: string; requestId?: string }
  | { kind: 'cdp/state'; tabId: number; state: CdpState; presetId?: string; failure?: CdpFailure; message?: string }
  | { kind: 'cdp/states'; tabId: number; result: StateProbeResult }
  | { kind: 'cdp/keyboard'; tabId: number; result: KeyboardWalk }
  | { kind: 'cdp/motion'; tabId: number; result: MotionProbeResult }
  | { kind: 'cdp/forced-colors'; tabId: number; result: ForcedColorsResult }
  | { kind: 'cdp/listeners'; tabId: number; result: HandlerProbeResult }
  | { kind: 'live/delta'; watchId: string; frameId: number; delta: LiveDelta }
  /** The page changes faster than it can be read: watching has stopped until the next scan. */
  | { kind: 'live/busy'; watchId: string };

export type WorkerToContent =
  | ({ kind: 'scan/request'; requestId: string } & PhaseInfo)
  | ({ kind: 'axe/request'; requestId: string } & PhaseInfo)
  | { kind: 'overlay/highlight'; items: OverlayItem[]; scroll: boolean }
  | { kind: 'overlay/clear' }
  | { kind: 'watch/start'; watchId: string; debounceMs: number; axe: boolean }
  | { kind: 'watch/stop' }
  /** Answered with `true` once a frame's content script is listening. */
  | { kind: 'content/ping' };

export type ContentToWorker =
  | { kind: 'scan/chunk'; requestId: string; frameId: number; elements: ElementSnapshot[]; done: boolean; meta?: FrameMeta }
  | { kind: 'axe/chunk'; requestId: string; frameId: number; rules: AxeRuleSlice[]; done: boolean; meta?: AxeMeta; error?: string }
  | { kind: 'scan/progress'; requestId: string; frameId: number; scanned: number }
  | { kind: 'live/delta'; watchId: string; frameId: number; delta: LiveDelta }
  | { kind: 'live/busy'; watchId: string };

export type UiLintMessage = PanelToWorker | WorkerToPanel | WorkerToContent | ContentToWorker;

type Kind = UiLintMessage['kind'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

function isFrameMeta(v: unknown): v is FrameMeta {
  return (
    isRecord(v) &&
    isStr(v.origin) &&
    isStr(v.url) &&
    isStr(v.context) &&
    isRecord(v.viewport) && isNum(v.viewport.width) && isNum(v.viewport.height) &&
    isRecord(v.documentScroll) && isNum(v.documentScroll.scrollWidth) && isNum(v.documentScroll.clientWidth) &&
    isNum(v.closedShadowRootsScanned) &&
    isNum(v.excludedSubtrees) &&
    (v.coversPage === undefined || isBool(v.coversPage)) &&
    (v.stylesheets === undefined || isStylesheetMeta(v.stylesheets)) &&
    (v.skippedFrames === undefined || (Array.isArray(v.skippedFrames) && v.skippedFrames.length <= MAX_SKIPPED_FRAMES && v.skippedFrames.every((o) => isStr(o) && o.length < 300)))
  );
}

const MAX_COLOR_VARS = 500;
const MAX_SKIPPED_FRAMES = 50;

function isStylesheetMeta(v: unknown): boolean {
  if (!isRecord(v) || !isNum(v.rules) || !isNum(v.unreadableSheets) || !isRecord(v.colorVars)) return false;
  const entries = Object.entries(v.colorVars);
  return entries.length <= MAX_COLOR_VARS && entries.every(([k, c]) => k.length < 200 && isStr(c) && /^#[0-9a-f]{6}$/.test(c));
}

function isChunk(v: Record<string, unknown>): boolean {
  return isStr(v.requestId) && isNum(v.frameId) && Array.isArray(v.elements) && isBool(v.done) && (v.meta === undefined || isFrameMeta(v.meta));
}

const IMPACTS = new Set(['minor', 'moderate', 'serious', 'critical']);
const KINDS = new Set(['violation', 'incomplete', 'pass']);

function isAxeNode(v: unknown): boolean {
  if (!isRecord(v) || !isStr(v.elementId)) return false;
  if (v.reason !== undefined && !isStr(v.reason)) return false;
  const c = v.contrast;
  return c === undefined || (isRecord(c) && isNum(c.ratio) && isNum(c.expected) && isStr(c.fg) && isStr(c.bg) && isStr(c.fontSize) && isStr(c.fontWeight));
}

function isAxeRule(v: unknown): boolean {
  return (
    isRecord(v) && isStr(v.ruleId) && isStr(v.kind) && KINDS.has(v.kind) &&
    (v.impact === null || (isStr(v.impact) && IMPACTS.has(v.impact))) &&
    isStr(v.help) && isStr(v.description) && isStr(v.helpUrl) &&
    Array.isArray(v.tags) && v.tags.every(isStr) && Array.isArray(v.nodes) && v.nodes.every(isAxeNode)
  );
}

function isAxeChunk(v: Record<string, unknown>): boolean {
  const meta = v.meta;
  return (
    isStr(v.requestId) && isNum(v.frameId) && isBool(v.done) && Array.isArray(v.rules) && v.rules.every(isAxeRule) &&
    (v.error === undefined || isStr(v.error)) &&
    (meta === undefined || (isRecord(meta) && isNum(meta.axeMs) && isNum(meta.elementsChecked) && isNum(meta.containerPasses)))
  );
}

const MAX_DELTA_IDS = 200_000;
const isIds = (v: unknown): boolean => Array.isArray(v) && v.length <= MAX_DELTA_IDS && v.every((id) => isStr(id) && id.length <= 100);
const isWatchId = (v: unknown): v is string => isStr(v) && v.length > 0 && v.length <= 100;

function isMoved(v: unknown): boolean {
  return isRecord(v) && isStr(v.id) && isNum(v.x) && isNum(v.y) && isNum(v.width) && isNum(v.height) && isNum(v.scrollX) && isNum(v.scrollY) && isBool(v.visible);
}

function isDelta(v: unknown): v is LiveDelta {
  return (
    isRecord(v) && isIds(v.replaced) && isIds(v.gone) && Array.isArray(v.elements) && Array.isArray(v.moved) && v.moved.every(isMoved) &&
    isRecord(v.documentScroll) && isNum(v.documentScroll.scrollWidth) && isNum(v.documentScroll.clientWidth) &&
    isRecord(v.viewport) && isNum(v.viewport.width) && isNum(v.viewport.height) &&
    (v.axe === undefined || (Array.isArray(v.axe) && v.axe.every(isAxeRule)))
  );
}

const isWatchStart = (v: Record<string, unknown>): boolean => isWatchId(v.watchId) && isNum(v.debounceMs) && v.debounceMs >= DEBOUNCE_MIN_MS && v.debounceMs <= DEBOUNCE_MAX_MS && isBool(v.axe);

function isOverlayItem(v: unknown): v is OverlayItem {
  return isRecord(v) && isStr(v.elementId) && isStr(v.label) && (v.severity === 'critical' || v.severity === 'warning' || v.severity === 'info');
}

function isOverlayItems(v: unknown): v is OverlayItem[] {
  return Array.isArray(v) && v.length <= MAX_OVERLAY_ITEMS && v.every(isOverlayItem);
}

const CDP_STATES = new Set(['applied', 'released', 'detached', 'failed']);
const CDP_FAILURES = new Set(['conflict', 'permission', 'error']);

function isPreset(v: unknown): v is ViewportPreset {
  const inRange = (n: unknown) => isNum(n) && n >= MIN_VIEWPORT && n <= MAX_VIEWPORT;
  return isRecord(v) && isStr(v.id) && v.id.length <= 40 && isStr(v.label) && v.label.length <= 80 && inRange(v.width) && inRange(v.height) && isNum(v.deviceScaleFactor) && v.deviceScaleFactor >= 1 && v.deviceScaleFactor <= 4 && isBool(v.mobile);
}

function isStateTarget(v: unknown): v is StateTarget {
  return isRecord(v) && isStr(v.elementId) && v.elementId.length <= 100 && isStr(v.selector) && v.selector.length > 0 && v.selector.length <= 2000 && isStr(v.group) && v.group.length <= 200 && isStr(v.kind) && v.kind.length <= 40 && (v.ownText === undefined || isBool(v.ownText));
}

function isTextInfo(v: unknown): boolean {
  if (!isRecord(v) || !isNum(v.fontSizePx) || !isNum(v.fontWeight) || !isRecord(v.looks)) return false;
  const looks = v.looks;
  const isLook = (l: unknown) => isRecord(l) && isStr(l.color) && l.color.length <= 100 && isStr(l.background) && l.background.length <= 100 && isBool(l.unclear);
  return isLook(looks.rest) && PROBE_STATES.every((st) => isLook(looks[st]));
}

function isStateProbe(p: unknown): boolean {
  if (!isStateTarget(p)) return false;
  const rest = p as unknown as { disabled?: unknown; changes?: unknown; text?: unknown; look?: unknown };
  if (rest.text !== undefined && !isTextInfo(rest.text)) return false;
  if (rest.look !== undefined && !(isStr(rest.look) && rest.look.length <= 2000)) return false;
  const names = (c: unknown) => Array.isArray(c) && c.length <= 40 && c.every((n) => isStr(n) && n.length <= 40);
  return isBool(rest.disabled) && isRecord(rest.changes) && PROBE_STATES.every((st) => names((rest.changes as Record<string, unknown>)[st]));
}

function isStateProbeResult(v: unknown): v is StateProbeResult {
  return isRecord(v) && isNum(v.unresolved) && Array.isArray(v.probes) && v.probes.length <= MAX_PROBE_TARGETS && v.probes.every(isStateProbe);
}

const MOTION_KINDS = new Set(['css-animation', 'css-transition', 'script']);

function isMotionItem(v: unknown): boolean {
  return isRecord(v) && isStr(v.path) && v.path.length <= 600 && isStr(v.kind) && MOTION_KINDS.has(v.kind) && isStr(v.name) && v.name.length <= 60 && isBool(v.infinite) && isNum(v.durationMs);
}

function isMotionResult(v: unknown): v is MotionProbeResult {
  const list = (l: unknown) => Array.isArray(l) && l.length <= MAX_MOTION_ITEMS && l.every(isMotionItem);
  return isRecord(v) && list(v.before) && list(v.after);
}

function isForcedControl(v: unknown): boolean {
  return isRecord(v) && isStr(v.path) && v.path.length <= 600 && isStr(v.tag) && v.tag.length <= 60 && isStr(v.edge) && (CONTROL_EDGES as readonly string[]).includes(v.edge);
}

function isForcedColorsResult(v: unknown): v is ForcedColorsResult {
  const list = (l: unknown) => Array.isArray(l) && l.length <= MAX_FORCED_CONTROLS && l.every(isForcedControl);
  return isRecord(v) && list(v.normal) && list(v.forced);
}

function isHandlerTarget(v: unknown): boolean {
  return isRecord(v) && isStr(v.path) && v.path.length <= 600 && isStr(v.tag) && v.tag.length <= 60 && isStr(v.role) && (HANDLER_ROLES as readonly string[]).includes(v.role) && isBool(v.ownClick) && isBool(v.ownKey) && isBool(v.aboveClick) && isBool(v.aboveKey);
}

function isHandlerResult(v: unknown): v is HandlerProbeResult {
  return isRecord(v) && Array.isArray(v.targets) && v.targets.length <= MAX_HANDLER_TARGETS && v.targets.every(isHandlerTarget);
}

const WALK_ENDS = new Set(['cycle', 'left-page', 'stuck', 'limit']);

function isKeyStop(v: unknown): boolean {
  if (!isRecord(v)) return false;
  const r = v.rect;
  return (
    isNum(v.index) && isStr(v.tag) && v.tag.length <= 40 && (v.role === null || (isStr(v.role) && v.role.length <= 40)) && isStr(v.label) && v.label.length <= 200 && isStr(v.path) && v.path.length <= 600 &&
    (v.tabindex === null || isNum(v.tabindex)) && isRecord(r) && isNum(r.x) && isNum(r.y) && isNum(r.width) && isNum(r.height) &&
    isBool(v.hidden) && isBool(v.offscreen) && isNum(v.coveredPoints) && isNum(v.sampledPoints) && isBool(v.inFrame) &&
    (v.focusRing === undefined || v.focusRing === 'shown' || v.focusRing === 'none')
  );
}

function isKeyboardWalk(v: unknown): v is KeyboardWalk {
  return (
    isRecord(v) && isStr(v.ended) && WALK_ENDS.has(v.ended) && isBool(v.modalOpen) &&
    Array.isArray(v.stops) && v.stops.length <= MAX_WALK_STOPS && v.stops.every(isKeyStop) &&
    Array.isArray(v.tabbable) && v.tabbable.length <= MAX_TABBABLE && v.tabbable.every((p) => isStr(p) && p.length <= 600)
  );
}

function isPhaseInfo(v: Record<string, unknown>): boolean {
  return (v.phase === undefined || v.phase === 'viewport' || v.phase === 'rest') && (v.sessionId === undefined || (isStr(v.sessionId) && v.sessionId.length <= 100));
}

export function isPanelToWorker(v: unknown): v is PanelToWorker {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'ping':
      return isNum(v.tabId);
    case 'permission/check':
    case 'permission/register':
      return isNum(v.tabId) && isStr(v.origin);
    case 'scan/start':
    case 'axe/start':
      return isNum(v.tabId) && isStr(v.requestId) && isPhaseInfo(v);
    case 'overlay/highlight':
      return isNum(v.tabId) && isOverlayItems(v.items) && isBool(v.scroll);
    case 'overlay/clear':
      return isNum(v.tabId);
    case 'cdp/emulate':
      return isNum(v.tabId) && isPreset(v.preset);
    case 'cdp/scheme':
      return isNum(v.tabId) && COLOR_SCHEMES.includes(v.scheme as ColorScheme);
    case 'cdp/probe-states':
      return isNum(v.tabId) && Array.isArray(v.targets) && v.targets.length <= MAX_PROBE_TARGETS && v.targets.every(isStateTarget);
    case 'cdp/walk-keyboard':
    case 'cdp/probe-motion':
    case 'cdp/probe-forced-colors':
    case 'cdp/probe-listeners':
    case 'cdp/release':
    case 'watch/stop':
      return isNum(v.tabId);
    case 'watch/start':
      return isNum(v.tabId) && isWatchStart(v);
    default:
      return false;
  }
}

export function isWorkerToPanel(v: unknown): v is WorkerToPanel {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'pong':
      return isNum(v.at);
    case 'permission/status':
      return isStr(v.origin) && isBool(v.granted) && isBool(v.registered);
    case 'scan/progress':
      return isStr(v.requestId) && isNum(v.frameId) && isNum(v.scanned);
    case 'scan/chunk':
      return isChunk(v);
    case 'axe/chunk':
      return isAxeChunk(v);
    case 'error':
      return isStr(v.message) && (v.requestId === undefined || isStr(v.requestId));
    case 'cdp/state':
      return (
        isNum(v.tabId) && CDP_STATES.has(v.state as string) &&
        (v.presetId === undefined || (isStr(v.presetId) && v.presetId.length <= 40)) &&
        (v.failure === undefined || CDP_FAILURES.has(v.failure as string)) &&
        (v.message === undefined || (isStr(v.message) && v.message.length <= 500))
      );
    case 'cdp/states':
      return isNum(v.tabId) && isStateProbeResult(v.result);
    case 'cdp/keyboard':
      return isNum(v.tabId) && isKeyboardWalk(v.result);
    case 'cdp/motion':
      return isNum(v.tabId) && isMotionResult(v.result);
    case 'cdp/forced-colors':
      return isNum(v.tabId) && isForcedColorsResult(v.result);
    case 'cdp/listeners':
      return isNum(v.tabId) && isHandlerResult(v.result);
    case 'live/delta':
      return isWatchId(v.watchId) && isNum(v.frameId) && isDelta(v.delta);
    case 'live/busy':
      return isWatchId(v.watchId);
    default:
      return false;
  }
}

export function isWorkerToContent(v: unknown): v is WorkerToContent {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'scan/request':
    case 'axe/request':
      return isStr(v.requestId) && isPhaseInfo(v);
    case 'overlay/highlight':
      return isOverlayItems(v.items) && isBool(v.scroll);
    case 'overlay/clear':
    case 'content/ping':
    case 'watch/stop':
      return true;
    case 'watch/start':
      return isWatchStart(v);
    default:
      return false;
  }
}

export function isContentToWorker(v: unknown): v is ContentToWorker {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'scan/chunk':
      return isChunk(v);
    case 'axe/chunk':
      return isAxeChunk(v);
    case 'scan/progress':
      return isStr(v.requestId) && isNum(v.frameId) && isNum(v.scanned);
    case 'live/delta':
      return isWatchId(v.watchId) && isNum(v.frameId) && isDelta(v.delta);
    case 'live/busy':
      return isWatchId(v.watchId);
    default:
      return false;
  }
}

export const MESSAGE_KINDS: readonly Kind[] = [
  'ping', 'permission/check', 'permission/register', 'scan/start', 'pong', 'permission/status', 'scan/progress', 'error', 'scan/request', 'scan/chunk', 'axe/start', 'axe/request', 'axe/chunk', 'overlay/highlight', 'overlay/clear', 'content/ping', 'cdp/emulate', 'cdp/scheme', 'cdp/release', 'cdp/state', 'cdp/probe-states', 'cdp/states', 'cdp/walk-keyboard', 'cdp/keyboard', 'cdp/probe-motion', 'cdp/motion', 'cdp/probe-forced-colors', 'cdp/forced-colors', 'cdp/probe-listeners', 'cdp/listeners', 'watch/start', 'watch/stop', 'live/delta', 'live/busy',
];
