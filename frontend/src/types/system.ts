export interface SystemOverview {
  hostName: string;
  osName: string;
  osVersion: string;
  kernelVersion: string;
  cpuBrand: string;
  cpuCores: number;
  cpuUsage: number;
  memoryTotal: number;
  memoryUsed: number;
  swapTotal: number;
  swapUsed: number;
  uptimeSeconds: number;
  processCount: number;
  isAdmin: boolean;
  primaryDiskTotal: number;
  primaryDiskUsed: number;
  netRxBytes: number;
  netTxBytes: number;
}

export interface DiskInfo {
  name: string;
  mountPoint: string;
  fileSystem: string;
  diskKind: string;
  totalSpace: number;
  availableSpace: number;
  usedSpace: number;
  isRemovable: boolean;
}

export interface StorageSegment {
  id: string;
  label: string;
  color: string;
  sizeBytes: number;
  path: string;
}

export interface LargeFileItem {
  name: string;
  path: string;
  sizeBytes: number;
  extension: string;
  modifiedTs: number;
}

export interface DuplicateGroup {
  hash: string;
  sizeEach: number;
  wastedBytes: number;
  files: string[];
}

export interface CleanerCategory {
  id: string;
  name: string;
  description: string;
  group: string;
  safety: string;
  sizeBytes: number;
  fileCount: number;
  paths: string[];
  requiresAdmin: boolean;
  defaultSelected: boolean;
}

export interface CleanCategoryResult {
  id: string;
  name: string;
  freedBytes: number;
  removedFiles: number;
  error: string | null;
}

export interface CleanReport {
  freedBytes: number;
  removedFiles: number;
  skippedFiles: number;
  details: CleanCategoryResult[];
}

export interface InstalledApp {
  id: string;
  name: string;
  publisher: string;
  version: string;
  installDate: string;
  sizeBytes: number;
  uninstallString: string;
  installLocation: string;
  appType: "win32" | "uwp";
  bloatLevel: "bloat" | "optional" | "normal" | "system";
  category: string;
  isRemovable: boolean;
}

export interface LeftoverFolder {
  name: string;
  path: string;
  sizeBytes: number;
}

export interface StartupItem {
  id: string;
  name: string;
  command: string;
  source: string;
  enabled: boolean;
  hive: string;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  cpuUsage: number;
  memoryBytes: number;
  exePath: string;
}

export interface NetworkInterfaceInfo {
  name: string;
  rxBytes: number;
  txBytes: number;
  totalRx: number;
  totalTx: number;
  macAddress: string;
  ipAddresses: string[];
}

export interface PowerPlan {
  guid: string;
  name: string;
  active: boolean;
}

export interface WindowsTweaks {
  appsDarkMode: boolean;
  systemDarkMode: boolean;
  transparencyEnabled: boolean;
  taskbarLeft: boolean;
  taskbarSearchMode: number;
  taskbarWidgets: boolean;
  taskbarTaskView: boolean;
  taskbarSeconds: boolean;
  showFileExtensions: boolean;
  showHiddenFiles: boolean;
  explorerThisPc: boolean;
  classicContextMenu: boolean;
  windowAnimations: boolean;
  startBingSearch: boolean;
  startRecommendations: boolean;
  clipboardHistory: boolean;
  accentColorHex: string;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface WingetUpgradeItem {
  name: string;
  id: string;
  currentVersion: string;
  availableVersion: string;
  source: string;
}

export interface PrivacyTweaks {
  advertisingId: boolean;
  syncProviderAds: boolean;
  settingsSuggestions: boolean;
  lockScreenTips: boolean;
  welcomeExperience: boolean;
  feedbackPrompts: boolean;
  tailoredExperiences: boolean;
  copilotButton: boolean;
  copilotDisabled: boolean;
  trackAppsLaunched: boolean;
  backgroundAppsDisabled: boolean;
  bingSearch: boolean;
}

export interface RestorePoint {
  sequenceNumber: number;
  description: string;
  creationTime: string;
  eventType: string;
}

export interface RamOptimizeResult {
  beforeBytes: number;
  afterBytes: number;
  freedBytes: number;
  trimmedProcesses: number;
}

export interface DiskHealthInfo {
  friendlyName: string;
  mediaType: string;
  busType: string;
  healthStatus: string;
  sizeBytes: number;
  temperatureC: number | null;
  wearPercent: number | null;
  powerOnHours: number | null;
  trimEnabled: boolean | null;
}

export interface BrokenShortcut {
  name: string;
  path: string;
  target: string;
  location: string;
}

export interface SmartCareReport {
  junkFreedBytes: number;
  junkRemovedFiles: number;
  ramFreedBytes: number;
  ramTrimmedProcesses: number;
  dnsFlushed: boolean;
  brokenShortcutsFound: number;
}

export interface MacosTweaks {
  hideShortcutSuffix: boolean;
  taskbarAutoHide: boolean;
  hideExplorerGallery: boolean;
  hideExplorerHome: boolean;
}

export interface StacksReport {
  movedCount: number;
  foldersUsed: string[];
  canUndo: boolean;
}

export interface AudioEndpoint {
  id: string;
  name: string;
  flow: "output" | "input";
  isDefault: boolean;
  isDefaultComm: boolean;
  isBluetooth: boolean;
  isHandsFree: boolean;
  isAirpods: boolean;
}

export interface BluetoothAudioProfile {
  friendlyName: string;
  className: string;
  status: string;
  instanceId: string;
  profileKind: "a2dp" | "hfp" | "device";
  isDisabled: boolean;
}

export interface AudioSnapshot {
  outputs: AudioEndpoint[];
  inputs: AudioEndpoint[];
  bluetoothProfiles: BluetoothAudioProfile[];
  handsFreeBlocked: boolean;
  btagServiceStatus: string;
}

export interface RecorderCapabilities {
  ffmpegFound: boolean;
  ffmpegPath: string;
  hasH264Nvenc: boolean;
  hasHevcNvenc: boolean;
  hasLibx264: boolean;
  hasLibx265: boolean;
  hasDdagrab: boolean;
  nvidiaDriver: string;
  microphones: string[];
  outputDir: string;
  note: string;
}

export interface RecorderConfig {
  audioMode: "silent" | "system" | "mic" | "both";
  micName?: string;
  areaMode: "fullscreen" | "region";
  regionX?: number;
  regionY?: number;
  regionW?: number;
  regionH?: number;
  resolution: "native" | "1440p" | "1080p" | "720p";
  fps: 24 | 30 | 60;
  quality: "compact" | "balanced" | "high";
  container: "mp4" | "mkv";
  drawMouse: boolean;
  outputDir?: string;
}

export interface RecorderStatus {
  isRecording: boolean;
  isFinalizing: boolean;
  elapsedSeconds: number;
  activeEncoder: string;
  activeFile: string;
}

export interface RecordingItem {
  name: string;
  path: string;
  sizeBytes: number;
  modifiedTs: number;
}

export interface VideoInfo {
  path: string;
  name: string;
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
  videoBitrateKbps?: number | null;
  audioBitrateKbps?: number | null;
  audioSampleRate?: number | null;
  audioChannels?: number | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  pixFmt?: string | null;
  colorSpace?: string | null;
  colorPrimaries?: string | null;
  colorTransfer?: string | null;
  colorRange?: string | null;
  rotation?: number | null;
}

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: WordTiming[];
}

export interface EditSegment {
  id: string;
  start: number;
  end: number;
}

export type GlassMode = "solid" | "mica" | "acrylic";

export type RouteId =
  | "overview"
  | "storage"
  | "cleaner"
  | "apps"
  | "updates"
  | "maintenance"
  | "recorder"
  | "editor"
  | "startup"
  | "tweaks"
  | "privacy"
  | "audio"
  | "network"
  | "settings";

export type ThemeMode = "light" | "dark" | "auto";
