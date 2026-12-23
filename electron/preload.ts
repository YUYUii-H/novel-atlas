import { contextBridge, ipcRenderer } from 'electron';
import type { AtlasBridge, Job } from '../core/model';
const bridge: AtlasBridge = {
  load: () => ipcRenderer.invoke('atlas:load'),
  mutate: (command, revision) => ipcRenderer.invoke('atlas:mutate', command, revision),
  history: (direction, revision) => ipcRenderer.invoke('atlas:history', direction, revision),
  newProject: (title, demo) => ipcRenderer.invoke('atlas:newProject', title, demo),
  switchProject: id => ipcRenderer.invoke('atlas:switchProject', id),
  pickText: () => ipcRenderer.invoke('atlas:pickText'),
  exportProject: () => ipcRenderer.invoke('atlas:exportProject'),
  importProject: () => ipcRenderer.invoke('atlas:importProject'),
  savePng: data => ipcRenderer.invoke('atlas:savePng', data),
  saveSettings: input => ipcRenderer.invoke('atlas:saveSettings', input),
  testApi: input => ipcRenderer.invoke('atlas:testApi', input),
  startAnalysis: input => ipcRenderer.invoke('atlas:startAnalysis', input),
  cancelAnalysis: id => ipcRenderer.invoke('atlas:cancelAnalysis', id),
  retryAnalysis: id => ipcRenderer.invoke('atlas:retryAnalysis', id),
  reviseSuggestion: (id, index, suggestion) => ipcRenderer.invoke('atlas:reviseSuggestion', id, index, suggestion),
  repairDependencies: id => ipcRenderer.invoke('atlas:repairDependencies', id),
  applySuggestions: (id, indices, revision) => ipcRenderer.invoke('atlas:applySuggestions', id, indices, revision),
  onJob: callback => { const handler = (_event: unknown, job: Job) => callback(job); ipcRenderer.on('atlas:job', handler); return () => ipcRenderer.removeListener('atlas:job', handler); },
};
contextBridge.exposeInMainWorld('atlas', bridge);
