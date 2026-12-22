// UI-01: the aisus sidebar, a webview view in its own Activity Bar container. It renders the
// HomeState it is sent and posts what the user did; this class does the work.
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import * as vscode from "vscode";
import { listCandidates } from "@aisus/core/model/discovery";
import { untrackedFiles, numstatSince } from "@aisus/core/model/git";
import { healthItems, uncoveredLines, type HealthItem, type HealthKind } from "@aisus/core/model/health";
import { listMaps, mapTree } from "@aisus/core/model/maps";
import type { MapKind } from "@aisus/core/model/runFolder";
import { MAP_DIR, CANDIDATE_FILE } from "@aisus/core/model/runFolder";
import { fileReader, readFingerprints } from "@aisus/core/model/staleness";
import type { CloudStatus, ComposerCli, HomeHostMessage, HomeState, HomeWebviewMessage, MapItem, SessionSummary } from "@aisus/core/model/messages";
import { runPreflight, type Check } from "@aisus/core/model/preflight";
import { assertWritable } from "@aisus/core/model/confine";
import { AGENTS } from "@aisus/core/model/agents";
import type { Ask } from "./ask";
import type { Practice } from "./practice";
import { changedBoxes, type FreshnessService } from "./freshness";
import { findDevinCli } from "./devin";
import { detailedEnabled, taskEstimate } from "./estimates";
import { chosenAgent, configuredRunMode, foundAgents, launchGenerate, launchNotes, launchTask, rememberAgent } from "./generate";
import { webviewHtml } from "./html";
import { installSkill } from "./install";
import { skillStatus } from "./integrity";
import { ArchitecturePanel } from "./panel";
import { branchCloudMaps, cloudAccount, cloudEnabled, cloudHost, openPulled, shareMapCommand, signInToCloud, type PulledMap } from "./cloud";
import { exportPageCommand } from "./exportPage";
import { createTourCommand } from "./tour";
import { copyPromptCommand } from "./copyPrompt";
import { countUsage } from "./usageLog";
import type { UsageEvent } from "@aisus/core/model/usageLog";
import { refreshArchitectureCommand } from "./refresh";
import type { Review } from "./review";
import type { Runs } from "./runs";
import { suggestRulesCommand } from "./ruleCommands";
import { rulesMap, type RulesService } from "./rules";
import { hotspotDays, hotspotsFor } from "./hotspots";
import { SessionPanel } from "./sessionPanel";
import { readSessionSnapshot } from "./sessionFiles";

export const HOME_VIEW = "aisus.home";
const ROOT_KEY = "aisus.homeRoot";

/** SET-05: the sidebar actions the usage log counts, by message type. */
const SIDEBAR_USAGE: Partial<Record<HomeWebviewMessage["type"], UsageEvent>> = {
  generate: "generate",
  refreshMap: "refresh",
  ask: "ask",
  review: "review",
  exportMap: "exportPage",
  practiceStart: "checkUnderstanding",
  createTour: "createTour",
  copyPromptFor: "copyPrompt",
};

/** How long the Health section's measurements are reused (ARC-05). */
const HEALTH_TTL_MS = 5_000;

export class HomeView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private setup: Check[] | null = null;
  private setupRoot: string | null = null;
  /** P-26: the detailed estimate the first Generate click planned, shown until the run starts. */
  private planned: { root: string; agent: ComposerCli; notes: string[] } | null = null;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly healthCache = new Map<string, { at: number; items: HealthItem[] }>();
  /** CLD-16: each folder's maps in aisus cloud, as last pulled. */
  private readonly cloudMaps = new Map<string, PulledMap[]>();
  /** CLD-19: each folder's cloud status, and when its maps were last pulled. */
  private readonly cloudStatus = new Map<string, CloudStatus>();
  private readonly cloudPulledAt = new Map<string, string>();
  private readonly cloudChanged = new vscode.EventEmitter<CloudStatus>();
  /** CLD-19: fires with each cloud status the sidebar records, for the status bar's warning. */
  readonly onDidChangeCloud = this.cloudChanged.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly runs: Runs,
    private readonly ask: Ask,
    private readonly freshness: FreshnessService,
    private readonly review: Review,
    private readonly rules: RulesService,
    private readonly practice: Practice,
    changes: vscode.Event<unknown>[],
  ) {
    for (const change of [runs.onDidChange, ask.onDidChange, review.onDidChange, rules.onDidChange, practice.onDidChange, ...changes]) this.disposables.push(change(() => this.send()));
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.send()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("aisus.cloud")) void this.pullCloudMaps();
        if (event.affectsConfiguration("aisus")) this.send();
      }),
      vscode.authentication.onDidChangeSessions((event) => {
        if (event.provider.id === "github") void this.pullCloudMaps();
      }),
    );
  }

  /** Whether the sidebar's webview has been created, and whether it shows. */
  get resolved(): boolean {
    return this.view !== undefined;
  }

  get visible(): boolean {
    return this.view?.visible === true;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const dist = vscode.Uri.joinPath(this.context.extensionUri, "dist");
    view.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    view.webview.html = webviewHtml({
      cspSource: view.webview.cspSource,
      nonce: randomBytes(16).toString("base64"),
      scriptUri: view.webview.asWebviewUri(vscode.Uri.joinPath(dist, "sidebar.js")).toString(),
      styleUri: view.webview.asWebviewUri(vscode.Uri.joinPath(dist, "sidebar.css")).toString(),
      title: "aisus",
    });
    view.webview.onDidReceiveMessage((message: HomeWebviewMessage) => void this.handleMessage(message), undefined, this.disposables);
    view.onDidChangeVisibility(() => {
      if (!view.visible) return;
      this.send();
      void this.pullCloudMaps();
    }, undefined, this.disposables);
    view.onDidDispose(() => {
      if (this.view === view) this.view = undefined;
    }, undefined, this.disposables);
    void this.checkSetup();
    void this.pullCloudMaps();
  }

  /**
   * CLD-16 and CLD-19: pulls the current branch's maps from aisus cloud while the sidebar shows,
   * and records whether the cloud is off, signed out, connected or unreachable. An unreachable
   * cloud keeps the last list.
   */
  async pullCloudMaps(): Promise<void> {
    const root = this.root();
    if (root === null || (!this.visible && cloudEnabled())) return;
    const status = await this.pullStatus(root);
    this.cloudStatus.set(root, status);
    this.cloudChanged.fire(status);
    this.send();
  }

  private async pullStatus(root: string): Promise<CloudStatus> {
    if (!cloudEnabled()) return { state: "off" };
    const host = cloudHost();
    const account = host === "" ? null : await cloudAccount();
    if (account === null) return { state: "signedOut" };
    try {
      const pulled = await branchCloudMaps(root);
      if (pulled !== null) {
        this.cloudMaps.set(root, pulled);
        this.cloudPulledAt.set(root, new Date().toISOString());
      }
      return { state: "connected", account, host, pulledAt: this.cloudPulledAt.get(root) ?? null };
    } catch {
      return { state: "unreachable", host, pulledAt: this.cloudPulledAt.get(root) ?? null };
    }
  }

  /** The folder the sidebar works on: the one picked last, else the first workspace folder. */
  root(): string | null {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const picked = this.context.workspaceState.get<string>(ROOT_KEY);
    return folders.find((folder) => folder.uri.fsPath === picked)?.uri.fsPath ?? folders[0]?.uri.fsPath ?? null;
  }

  /** What the sidebar shows now. */
  state(): HomeState {
    const root = this.root();
    const cloud = vscode.workspace.getConfiguration("aisus").get<boolean>("cloud.enabled", false);
    const agents = foundAgents();
    const agent = chosenAgent(this.context, agents);
    const runMode = configuredRunMode();
    let notes: string[] = [];
    let confirm = false;
    if (root !== null && agent !== null) {
      try {
        const launch = launchNotes(this.context, root, agent, runMode, agents.find((entry) => entry.cli === agent)?.headless ?? true);
        notes = launch.filter((note) => note.kind === "estimate" && agent !== "devin").map((note) => note.text);
        confirm = launch.some((note) => note.confirm === true);
        if (this.planned?.root === root && this.planned.agent === agent && detailedEnabled()) notes = this.planned.notes;
      } catch (error) {
        notes = [(error as Error).message];
      }
    }
    const maps = root === null ? [] : this.mapsOf(root);
    return {
      folders: (vscode.workspace.workspaceFolders ?? []).map((folder) => ({ name: folder.name, root: folder.uri.fsPath })),
      root,
      maps,
      mapTree: mapTree(maps),
      sequences: root === null ? [] : this.mapsOf(root, "sequence"),
      plans: root === null ? [] : this.mapsOf(root, "plan"),
      cloud,
      cloudMaps: root === null || !cloud ? [] : (this.cloudMaps.get(root) ?? []).map((pulled) => pulled.item),
      cloudStatus: root === null ? null : (this.cloudStatus.get(root) ?? null),
      composer: { agents, agent, runMode, notes, confirm },
      run: this.runs.current,
      setup: root === this.setupRoot ? this.setup : null,
      session: root === null ? null : sessionSummary(root),
      bugHunt: vscode.workspace.getConfiguration("aisus").get<boolean>("bugHunt.enabled", false) === true,
      ask: this.ask.view(root),
      review: this.review.view(root),
      practice: this.practice.view(root),
      rules: root === null ? null : (({ map, rules }) => ({ map, rules }))(this.rules.result(root) ?? { map: null, rules: [], violations: [] }),
      hotspots: root === null ? null : this.hotspots(root),
      health: root === null ? null : this.health(root),
      serverNow: new Date().toISOString(),
    };
  }

  /** ARC-05: each Health line opens its view. */
  private async openHealth(root: string, item: HealthKind): Promise<void> {
    const { map } = rulesMap(root);
    if (item === "violations") {
      await vscode.commands.executeCommand("workbench.actions.view.problems");
      return;
    }
    if (map === null) return;
    ArchitecturePanel.show(this.context.extensionUri, root, join(root, MAP_DIR, map, CANDIDATE_FILE));
    if (item === "hotspot") ArchitecturePanel.setHotspotsShown(true);
    if (item === "uncovered") await vscode.commands.executeCommand("aisus.showChanges");
  }

  /** ARC-05: the Health section for `root`'s main map, measured at most every few seconds. */
  private health(root: string): HealthItem[] | null {
    const cached = this.healthCache.get(root);
    if (cached !== undefined && Date.now() - cached.at < HEALTH_TTL_MS) return cached.items;
    const { map, components } = rulesMap(root);
    if (map === null) return null;
    const candidate = join(root, MAP_DIR, map, CANDIDATE_FILE);
    const state = this.freshness.of(root, candidate);
    const revision = readFingerprints(dirname(candidate))?.revision ?? null;
    const changes = revision === null ? null : numstatSince(root, revision);
    const read = fileReader(root);
    const untracked = untrackedFiles(root).map((path) => ({ path, lines: read(path)?.toString("utf8").split("\n").filter((line) => line !== "").length ?? 0 }));
    const rules = this.rules.result(root);
    const top = hotspotsFor(root, components).find((box) => box.commits > 0);
    const items = healthItems({
      freshness: state.revision === null && state.citations.length === 0 ? null : { changed: changedBoxes(state), total: components.length },
      uncovered: changes === null ? null : uncoveredLines(changes, untracked, components),
      violations: rules === null || rules.rules.length === 0 ? null : rules.violations.length,
      hotspot: top === undefined ? null : { label: components.find((component) => component.id === top.id)?.label ?? top.id, commits: top.commits },
      days: hotspotDays(),
    });
    this.healthCache.set(root, { at: Date.now(), items });
    return items;
  }

  /** ARC-03: the rules map's five most changed boxes, or `null` without a map. */
  private hotspots(root: string): HomeState["hotspots"] {
    const { map, components } = rulesMap(root);
    if (map === null) return null;
    const labels = new Map(components.map((component) => [component.id, component.label]));
    const boxes = hotspotsFor(root, components).filter((box) => box.commits > 0).slice(0, 5);
    return { days: hotspotDays(), boxes: boxes.map((box) => ({ id: box.id, label: labels.get(box.id) ?? box.id, commits: box.commits, lines: box.lines })) };
  }

  /** The maps list, each with its changed boxes when it has fingerprints (FRS-03). */
  private mapsOf(root: string, kind: MapKind = "architecture"): MapItem[] {
    return listMaps(root, kind).map((item) => {
      const state = this.freshness.of(root, item.file);
      return { ...item, changed: state.revision === null && state.citations.length === 0 ? null : changedBoxes(state) };
    });
  }

  /** Sends the current state when the sidebar is showing. */
  send(): void {
    if (!this.view?.visible) return;
    const message: HomeHostMessage = { type: "state", state: this.state() };
    void this.view.webview.postMessage(message);
  }

  /** Runs SET-02's checks for the current folder and shows them. */
  async checkSetup(): Promise<Check[] | null> {
    const root = this.root();
    if (root === null) return null;
    this.setupRoot = root;
    this.setup = null;
    this.send();
    let skillsIntact: boolean;
    try {
      const agent = chosenAgent(this.context, foundAgents()) ?? "claude";
      skillsIntact = skillStatus(this.context.extensionUri, root, agent, "aisus-architecture").differing === 0;
    } catch {
      skillsIntact = false;
    }
    const checks = await runPreflight({ env: process.env, root, skillsIntact, devinPath: findDevinCli(process.env) });
    if (this.setupRoot === root) {
      this.setup = checks;
      this.send();
    }
    return checks;
  }

  /** Handles a message from the sidebar (also the e2e test hook's entry point). */
  async handleMessage(message: HomeWebviewMessage): Promise<void> {
    // SET-05: the sidebar's own actions count too; those that run a command are counted there.
    const usage = SIDEBAR_USAGE[message.type];
    if (usage !== undefined) countUsage(usage);
    const root = this.root();
    switch (message.type) {
      case "ready":
        this.send();
        return;
      case "pickFolder":
        await this.context.workspaceState.update(ROOT_KEY, message.root);
        this.send();
        void this.checkSetup();
        void this.pullCloudMaps();
        return;
      case "setAgent":
        if (!foundAgents().some((agent) => agent.cli === message.agent)) return;
        await rememberAgent(this.context, message.agent);
        this.send();
        return;
      case "setRunMode":
        await vscode.workspace.getConfiguration("aisus").update("runMode", message.runMode, vscode.ConfigurationTarget.Global);
        this.send();
        return;
      case "generate": {
        if (root === null) return;
        const cli = chosenAgent(this.context, foundAgents());
        const agent = AGENTS.find((entry) => entry.cli === cli);
        if (!agent) return;
        // Above the threshold the sidebar sends a second, confirmed click (CST-03). With the detailed
        // estimate on, the first click shows the plan for the typed focus (P-26).
        const estimate = agent.cli === "devin" ? null : taskEstimate(root, agent.cli, "aisus-architecture", message.focus);
        if (estimate?.confirm === true && message.confirmed !== true) {
          if (detailedEnabled()) {
            this.planned = { root, agent: agent.cli, notes: [estimate.text, ...estimate.details] };
            this.send();
          }
          return;
        }
        this.planned = null;
        this.runs.dismiss();
        await launchGenerate(this.context, this.runs, root, agent, message.focus, configuredRunMode());
        this.send();
        return;
      }
      case "cancelRun":
        this.runs.cancel();
        return;
      case "runInTerminal": {
        const last = this.runs.lastRequest;
        const agent = AGENTS.find((entry) => entry.cli === last?.agent.cli);
        if (last && agent) await launchTask(this.context, this.runs, last.root, agent, last.task, "terminal");
        return;
      }
      case "openMap": {
        const pulled = root === null ? undefined : this.cloudMaps.get(root)?.find((entry) => entry.item.file === message.file);
        if (root !== null && pulled !== undefined) openPulled(this.context.extensionUri, root, pulled);
        else if (root !== null && this.isCandidate(root, message.file)) ArchitecturePanel.show(this.context.extensionUri, root, message.file);
        return;
      }
      case "shareMap":
        if (root !== null && this.isCandidate(root, message.file)) {
          await shareMapCommand(root, message.file);
          await this.pullCloudMaps();
        }
        return;
      case "cloudTurnOn":
        await vscode.commands.executeCommand("workbench.action.openSettings", "aisus.cloud.enabled");
        return;
      case "cloudSignIn":
        await signInToCloud();
        await this.pullCloudMaps();
        return;
      case "cloudRetry":
        await this.pullCloudMaps();
        return;
      case "deleteMap":
        if (root !== null && this.isCandidate(root, message.file)) await this.deleteMap(root, message.file);
        return;
      case "review":
        if (root !== null) await this.review.run(root);
        return;
      case "suggestRules":
        await suggestRulesCommand(this.rules, root);
        return;
      case "openHealth":
        if (root !== null) await this.openHealth(root, message.item);
        return;
      case "compareBase":
        this.review.compareBase();
        return;
      case "updateBranchMap":
        await this.review.updateBranchMap();
        return;
      case "showFiles":
        await this.review.showFiles(message.dir);
        return;
      case "addToMap":
        await this.review.addToMap(message.dir);
        return;
      case "ignoreCandidate":
        await this.review.ignore(message.dir);
        return;
      case "exportMap":
        if (root !== null && this.isCandidate(root, message.file)) await exportPageCommand(this.context.extensionUri, message.file);
        return;
      case "refreshMap":
        if (root !== null && this.isCandidate(root, message.file)) {
          this.runs.dismiss();
          await refreshArchitectureCommand(this.context, this.runs, message.file, [], chosenAgent(this.context, foundAgents()) ?? undefined);
        }
        return;
      case "fix":
        await this.fix(message.check);
        return;
      case "checkSetup":
        await this.checkSetup();
        return;
      case "openSettings":
        await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${this.context.extension.id}`);
        return;
      case "openSession":
        if (root !== null) SessionPanel.show(this.context.extensionUri, root);
        return;
      case "startLearning":
        await vscode.commands.executeCommand("aisus.startLearning");
        return;
      case "generateSequence":
        await vscode.commands.executeCommand("aisus.generateSequence", message.flow);
        return;
      case "ask":
        if (root !== null) await this.ask.ask(root, message.question, message.confirmed === true);
        return;
      case "cancelAsk":
        this.ask.cancel();
        return;
      case "clearAsk":
        if (root !== null) await this.ask.clear(root);
        return;
      case "openCitation":
        if (root !== null) await this.ask.openCitation(root, message.path, message.line, message.endLine);
        return;
      case "focusBox":
        if (root !== null) this.ask.focusBox(root, message.id);
        return;
      case "practiceStart":
        if (root !== null) await this.practice.start(root, message.scope, message.confirmed === true);
        return;
      case "practiceAnswer":
        if (root !== null) await this.practice.answer(root, message.index, message.answer);
        return;
      case "practiceCancel":
        this.practice.cancel();
        return;
      case "practiceClear":
        if (root !== null) await this.practice.clear(root);
        return;
      case "copyPromptFor":
        if (root !== null) await copyPromptCommand(this.context.extensionUri, root, message.focus);
        return;
      case "createTour":
        if (root !== null && this.isCandidate(root, message.file)) await createTourCommand(this.context, this.runs, message.file);
        return;
    }
  }

  /** Only files the maps list offered are opened or deleted. */
  private isCandidate(root: string, file: string): boolean {
    return listCandidates(root, "all").some((candidate) => candidate.file === file);
  }

  private async deleteMap(root: string, file: string): Promise<void> {
    const folder = dirname(file);
    const choice = await vscode.window.showWarningMessage(`Delete the map in ${vscode.workspace.asRelativePath(folder)}?`, { modal: true, detail: "The whole run folder goes." }, "Delete");
    if (choice !== "Delete") return;
    assertWritable(root, folder);
    rmSync(folder, { recursive: true, force: true });
    if (ArchitecturePanel.current?.file === file) ArchitecturePanel.current.showEmpty("This diagram was deleted.");
    this.send();
  }

  private async fix(id: Check["id"]): Promise<void> {
    const fix = this.setup?.find((check) => check.id === id)?.fix;
    const root = this.root();
    if (!fix || root === null) return;
    if (fix.kind === "install-skills") await installSkill(this.context.extensionUri, root);
    else if (fix.kind === "copy") {
      await vscode.env.clipboard.writeText(fix.text);
      void vscode.window.showInformationMessage(`Copied: ${fix.text}`);
    } else await vscode.env.openExternal(vscode.Uri.parse(fix.url));
    await this.checkSetup();
  }

  dispose(): void {
    for (const disposable of this.disposables.splice(0)) disposable.dispose();
    this.cloudChanged.dispose();
  }
}

/** The live learning session in `root`, or `null` when none is running. */
function sessionSummary(root: string): SessionSummary | null {
  const snapshot = readSessionSnapshot(root);
  const session = snapshot.shown?.session;
  if (snapshot.activeRun === null || snapshot.shown?.run !== snapshot.activeRun || !session) return null;
  return { phase: session.phase, stepIndex: session.stepIndex, stepsTotal: session.steps.length, score: session.score };
}
