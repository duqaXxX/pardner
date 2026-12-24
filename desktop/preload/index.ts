// The sandboxed preload (design 3.2, 4.1 layer 4): built to CommonJS by `npm run build:preload`.
// One method per message of the contract and no generic call: each names its own channel, and
// `test/desktop/main.test.ts` checks them against `app/host-interface.ts`. No `ipcRenderer`
// (and no event) is in the page's reach (checklist item 20).
import { contextBridge, ipcRenderer } from "electron";
import type { HostApi } from "../../app/host-interface.ts";

/** What a page's listener gets of an event: the payload alone, never the event that names its frame. */
const hearing =
  <T>(listener: (payload: T) => void) =>
  (_event: unknown, payload: T) =>
    listener(payload);

const host: HostApi = {
  appInfo: () => ipcRenderer.invoke("app:info"),
  agentSweep: () => ipcRenderer.invoke("agent:sweep"),
  agentSwept: () => ipcRenderer.invoke("agent:swept"),
  setUp: (argument) => ipcRenderer.invoke("pairing:set-up", argument),
  retypeSecret: (argument) => ipcRenderer.invoke("pairing:retype-secret", argument),
  cancel: (argument) => ipcRenderer.invoke("pairing:cancel", argument),
  pairAgain: () => ipcRenderer.invoke("pairing:pair-again"),
  retry: () => ipcRenderer.invoke("pairing:retry"),
  join: (argument) => ipcRenderer.invoke("pairing:join", argument),
  recover: (argument) => ipcRenderer.invoke("pairing:recover", argument),
  readJoinCode: (argument) => ipcRenderer.invoke("pairing:read-code", argument),
  answerDevices: (argument) => ipcRenderer.invoke("pairing:answer-devices", argument),
  answerNewKey: (argument) => ipcRenderer.invoke("pairing:answer-new-key", argument),
  anotherKey: () => ipcRenderer.invoke("pairing:another-key"),
  quitRecovery: () => ipcRenderer.invoke("pairing:quit-recovery"),
  recoveryDone: () => ipcRenderer.invoke("pairing:recovery-done"),
  earlierKey: () => ipcRenderer.invoke("pairing:earlier-key"),
  giveUp: (argument) => ipcRenderer.invoke("pairing:give-up", argument),
  changeRelay: (argument) => ipcRenderer.invoke("pairing:change-relay", argument),
  sheetAnswer: (argument) => ipcRenderer.invoke("pairing:sheet-answer", argument),
  keyAnswer: (argument) => ipcRenderer.invoke("pairing:key-answer", argument),
  recoveryKey: () => ipcRenderer.invoke("pairing:recovery-key"),
  inspectDevice: (argument) => ipcRenderer.invoke("devices:inspect", argument),
  confirmAdd: (argument) => ipcRenderer.invoke("devices:confirm-add", argument),
  confirmRemoval: (argument) => ipcRenderer.invoke("devices:confirm-removal", argument),
  handoff: () => ipcRenderer.invoke("devices:handoff"),
  deviceQr: (argument) => ipcRenderer.invoke("devices:qr", argument),
  setBotNote: (argument) => ipcRenderer.invoke("bots:set-note", argument),
  setBotCard: (argument) => ipcRenderer.invoke("bots:set-card", argument),
  settleBotCard: (argument) => ipcRenderer.invoke("bots:card-settled", argument),
  createChannel: (argument) => ipcRenderer.invoke("channels:create", argument),
  aloneIn: (argument) => ipcRenderer.invoke("channels:alone", argument),
  ownAloneNamed: (argument) => ipcRenderer.invoke("channels:own-alone-named", argument),
  setName: (argument) => ipcRenderer.invoke("channels:set-name", argument),
  personNameFits: (argument) => ipcRenderer.invoke("channels:person-name-fits", argument),
  send: (argument) => ipcRenderer.invoke("channels:send", argument),
  deleteMessages: (argument) => ipcRenderer.invoke("channels:delete-messages", argument),
  deleteChannel: (argument) => ipcRenderer.invoke("channels:delete", argument),
  acknowledgeUndelivered: (argument) => ipcRenderer.invoke("channels:acknowledge", argument),
  setProfile: (argument) => ipcRenderer.invoke("profile:set", argument),
  arrange: (argument) => ipcRenderer.invoke("sections:arrange", argument),
  fetchFile: (argument) => ipcRenderer.invoke("files:fetch", argument),
  sync: () => ipcRenderer.invoke("link:sync"),
  page: (argument) => ipcRenderer.invoke("history:page", argument),
  floor: (argument) => ipcRenderer.invoke("history:floor", argument),
  drop: (argument) => ipcRenderer.invoke("history:drop", argument),
  searchCandidates: (argument) => ipcRenderer.invoke("search:candidates", argument),
  searchOpen: (argument) => ipcRenderer.invoke("search:open", argument),
  searchStop: (argument) => ipcRenderer.invoke("search:stop", argument),
  setupStep: (argument) => ipcRenderer.invoke("setup:step", argument),
  openWindow: (argument) => ipcRenderer.invoke("window:open", argument),
  windowContent: () => ipcRenderer.invoke("window:content"),
  windowHeld: () => ipcRenderer.invoke("window:held"),
  previewFile: (argument) => ipcRenderer.invoke("file:preview", argument),
  closePreview: () => ipcRenderer.invoke("file:preview-close"),
  fitWindow: (argument) => ipcRenderer.invoke("window:fit", argument),
  closeWindow: () => ipcRenderer.invoke("window:close"),
  attachThread: () => ipcRenderer.invoke("window:attach"),
  reportTab: (argument) => ipcRenderer.invoke("tabs:report", argument),
  selectTab: (argument) => ipcRenderer.invoke("tabs:select", argument),
  closeTab: (argument) => ipcRenderer.invoke("tabs:close", argument),
  reorderTab: (argument) => ipcRenderer.invoke("tabs:reorder", argument),
  tearTab: (argument) => ipcRenderer.invoke("tabs:tear", argument),
  joinTab: (argument) => ipcRenderer.invoke("tabs:join", argument),
  showMain: (argument) => ipcRenderer.invoke("window:show-main", argument),
  printWindow: () => ipcRenderer.invoke("window:print"),
  popMenu: (argument) => ipcRenderer.invoke("menu:pop", argument),
  writeClipboard: (argument) => ipcRenderer.invoke("clipboard:write", argument),
  shareText: (argument) => ipcRenderer.invoke("share:open", argument),
  scanCode: () => ipcRenderer.invoke("qr:scan"),
  openPanel: (argument) => ipcRenderer.invoke("dialog:open", argument),
  savePanel: (argument) => ipcRenderer.invoke("dialog:save", argument),
  convertPicture: (argument) => ipcRenderer.invoke("picture:convert", argument),
  showEmoji: () => ipcRenderer.invoke("emoji:show"),
  openLink: (argument) => ipcRenderer.invoke("link:open", argument),
  tellVersions: (argument) => ipcRenderer.invoke("versions:tell", argument),
  actVersions: (argument) => ipcRenderer.invoke("versions:act", argument),
  versionsBanner: (argument) => ipcRenderer.invoke("versions:banner", argument),
  prefs: () => ipcRenderer.invoke("prefs:get"),
  setPrefs: (argument) => ipcRenderer.invoke("prefs:set", argument),
  loginItem: () => ipcRenderer.invoke("login-item:get"),
  setLoginItem: (argument) => ipcRenderer.invoke("login-item:set", argument),
  notificationAccess: () => ipcRenderer.invoke("notifications:access"),
  panelState: (argument) => ipcRenderer.invoke("panel:state", argument),
  showNotification: (argument) => ipcRenderer.invoke("notify:show", argument),
  removeNotifications: (argument) => ipcRenderer.invoke("notify:remove", argument),
  deliveredNotifications: () => ipcRenderer.invoke("notify:delivered"),
  draft: (argument) => ipcRenderer.invoke("composer:draft", argument),
  setDraft: (argument) => ipcRenderer.invoke("composer:set", argument),
  attach: (argument) => ipcRenderer.invoke("composer:attach", argument),
  removeFile: (argument) => ipcRenderer.invoke("composer:remove", argument),
  sendDraft: (argument) => ipcRenderer.invoke("composer:send", argument),
  moveDraft: (argument) => ipcRenderer.invoke("composer:move", argument),
  tickDraft: (argument) => ipcRenderer.invoke("composer:tick", argument),
  addressDraft: (argument) => ipcRenderer.invoke("composer:address", argument),
  dismiss: (argument) => ipcRenderer.invoke("composer:dismiss", argument),
  settled: (argument) => ipcRenderer.invoke("composer:settled", argument),
  askSetup: (argument) => ipcRenderer.invoke("composer:setup", argument),
  askStart: (argument) => ipcRenderer.invoke("composer:start", argument),
  sendStart: (argument) => ipcRenderer.invoke("start:send", argument),
  onPhase: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:phase", heard);
    return () => void ipcRenderer.off("link:phase", heard);
  },
  onGate: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:gate", heard);
    return () => void ipcRenderer.off("link:gate", heard);
  },
  onLight: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:light", heard);
    return () => void ipcRenderer.off("link:light", heard);
  },
  onPresent: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:present", heard);
    return () => void ipcRenderer.off("link:present", heard);
  },
  onRelay: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:relay", heard);
    return () => void ipcRenderer.off("link:relay", heard);
  },
  onDevices: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:devices", heard);
    return () => void ipcRenderer.off("link:devices", heard);
  },
  onChannels: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:channels", heard);
    return () => void ipcRenderer.off("link:channels", heard);
  },
  onReading: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("link:reading", heard);
    return () => void ipcRenderer.off("link:reading", heard);
  },
  onContentChanged: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("window:content-changed", heard);
    return () => void ipcRenderer.off("window:content-changed", heard);
  },
  onSetupChanged: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("setup:changed", heard);
    return () => void ipcRenderer.off("setup:changed", heard);
  },
  onPrefs: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("prefs:changed", heard);
    return () => void ipcRenderer.off("prefs:changed", heard);
  },
  onComposerChanged: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("composer:changed", heard);
    return () => void ipcRenderer.off("composer:changed", heard);
  },
  onNotificationPress: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("notify:press", heard);
    return () => void ipcRenderer.off("notify:press", heard);
  },
  onDetached: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("threads:detached", heard);
    return () => void ipcRenderer.off("threads:detached", heard);
  },
  onSeen: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("window:seen", heard);
    return () => void ipcRenderer.off("window:seen", heard);
  },
  onTabbed: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("window:tabbed", heard);
    return () => void ipcRenderer.off("window:tabbed", heard);
  },
  onView: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("window:view", heard);
    return () => void ipcRenderer.off("window:view", heard);
  },
  onTabs: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("tabs:changed", heard);
    return () => void ipcRenderer.off("tabs:changed", heard);
  },
  onEdit: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("window:edit", heard);
    return () => void ipcRenderer.off("window:edit", heard);
  },
  onFind: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("window:find", heard);
    return () => void ipcRenderer.off("window:find", heard);
  },
  onVersions: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("versions:changed", heard);
    return () => void ipcRenderer.off("versions:changed", heard);
  },
  onVersionsAsk: (listener) => {
    const heard = hearing(listener);
    ipcRenderer.on("versions:ask", heard);
    return () => void ipcRenderer.off("versions:ask", heard);
  },
};

contextBridge.exposeInMainWorld("host", host);
