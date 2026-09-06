import { createSongPlan, applyCommand } from '../data/playlist-plan.js';
import { parseCommandLine, parseSongOnlyPlaylistScript, buildSongScript } from '../data/playlist-script-protocol.js';
import { checkCancelled } from '../data/tasks.js';

export function parseCommandFile(text) {
  if (typeof text !== 'string') throw new Error('命令文件必须是文本');
  if (text.length > 10 * 1024 * 1024) throw new Error('命令文件超过 10 MB，请拆分后导入');
  const commands = [];
  for (const [index, raw] of text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n').entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const header = line.match(/^#\s*ncm-playlist-command\s*:\s*(\S+)\s*$/i);
      if (/^#\s*ncm-playlist-command\b/i.test(line) && !header) throw new Error(`文件第 ${index + 1} 行：命令版本头格式错误`);
      if (header && !['1', '2'].includes(header[1])) throw new Error(`文件第 ${index + 1} 行：不支持的命令版本 ${header[1]}`);
      continue;
    }
    try { commands.push({ command: parseCommandLine(line), text: line, line: index + 1 }); }
    catch (error) { throw new Error(`文件第 ${index + 1} 行：${error.message}`); }
  }
  if (!commands.length) throw new Error('文件中没有可执行的命令');
  return commands;
}

export const snapshotCommands = ids => ['clear', ...ids.map(id => `song ${id}`)];
const fileText = commands => `# ncm-playlist-command: 2\n${commands.join('\n')}\n`;

export class PlaylistEditorModel {
  constructor(scriptText, { resolveCommand, resolveSongItems = async ids => ids.map(id => ({ id })), onSave = async () => {} } = {}) {
    this.ids = createSongPlan(parseSongOnlyPlaylistScript(scriptText).map(item => item.id)).songIds;
    this.initialIds = [...this.ids];
    this.items = [];
    this.resolveCommand = resolveCommand;
    this.resolveSongItems = resolveSongItems;
    this.onSave = onSave;
    this.selectedIds = new Set();
    this.anchorId = null;
    this.undoStack = [];
    this.redoStack = [];
    this.commands = snapshotCommands(this.ids);
    this.busy = false;
    this.error = null;
    this.closed = false;
    this.controller = null;
    this.progress = null;
    this.onProgress = () => {};
    this.quality = '';
    this.duplicatePolicy = 'reject';
  }
  get scriptText() { return buildSongScript(this.ids); }
  get selectedIndexes() { return this.ids.flatMap((id, index) => this.selectedIds.has(id) ? [index] : []); }
  snapshot() { return { ids: [...this.ids], commands: [...this.commands], selected: [...this.selectedIds], anchorId: this.anchorId, quality: this.quality }; }
  restore(snapshot) {
    this.ids = [...snapshot.ids]; this.commands = [...snapshot.commands];
    this.selectedIds = new Set(snapshot.selected); this.anchorId = snapshot.anchorId;
    this.quality = snapshot.quality || '';
  }
  select(id, { toggle = false, range = false } = {}) {
    if (!this.ids.includes(id)) return;
    if (range && this.anchorId && this.ids.includes(this.anchorId)) {
      const start = this.ids.indexOf(this.anchorId), end = this.ids.indexOf(id);
      this.selectedIds = new Set(this.ids.slice(Math.min(start, end), Math.max(start, end) + 1));
    } else if (toggle) {
      if (this.selectedIds.has(id)) this.selectedIds.delete(id); else this.selectedIds.add(id);
      this.anchorId = id;
    } else { this.selectedIds = new Set([id]); this.anchorId = id; }
  }
  async validate(options = {}) {
    const ids = [...this.ids];
    const signal = options.signal || this.controller?.signal;
    const items = await this.resolveSongItems(ids, { signal, onProgress: this.onProgress });
    checkCancelled(signal);
    const map = new Map(items.map(item => [String(item.id), item]));
    if (ids.some(id => !map.has(id))) throw new Error('歌曲详情不完整，不能确认此列表');
    this.items = ids.map((id, index) => ({ ...map.get(id), originalIndex: index }));
    this.error = null;
    return this.items;
  }
  async transact(action) {
    if (this.busy || this.closed) throw new Error('请等待当前命令完成');
    this.busy = true; this.error = null;
    this.controller = new AbortController();
    const before = this.snapshot();
    try {
      await action();
      await this.validate();
      if (this.closed) throw new Error('编辑器已关闭');
      await this.onSave(this.scriptText);
      this.undoStack.push(before);
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.redoStack = [];
    } catch (error) {
      this.restore(before); this.error = error.message;
      throw error;
    } finally { this.busy = false; this.controller = null; }
  }
  async apply(command, sourceText) {
    if (command.type === 'order') {
      const ids = new Set(command.ids);
      if (command.ids.length !== this.ids.length || ids.size !== this.ids.length
        || this.ids.some(id => !ids.has(id))) throw new Error('order 必须包含当前列表中每首歌曲且仅一次');
      this.ids = [...command.ids];
    } else {
      const plan = createSongPlan(this.ids, this.items);
      const selectedIndex = this.anchorId ? this.ids.indexOf(this.anchorId) : -1;
      let resolved = await this.resolveCommand(command, plan, { signal: this.controller?.signal, onProgress: this.onProgress });
      checkCancelled(this.controller?.signal);
      if (resolved.quality) this.quality = resolved.quality;
      if (resolved.type === 'insert' && this.duplicatePolicy === 'skip') {
        const seen = new Set(this.ids);
        const ids = resolved.songIds.filter(id => {
          if (seen.has(String(id))) return false;
          seen.add(String(id)); return true;
        });
        if (!ids.length) return;
        resolved = { ...resolved, songIds: ids };
      }
      const next = applyCommand(plan, resolved, { position: command.position, selectedIndex });
      // Materialize all implicit and external inputs into portable commands.
      if (resolved.type === 'insert') {
        const at = next.insertedRange.start;
        this.commands.push(...resolved.songIds.map((id, index) => `song ${id} ${at + index}`));
      } else if (command.type === 'sort') {
        this.commands.push(next.songIds.length ? `order ${next.songIds.join(' ')}` : 'clear');
      } else this.commands.push(sourceText);
      this.ids = next.songIds;
      // Selection only follows explicit user selection; rendering never selects.
      this.selectedIds = new Set([...this.selectedIds].filter(id => this.ids.includes(id)));
      if (!this.ids.includes(this.anchorId)) this.anchorId = null;
      return;
    }
    this.commands.push(sourceText);
  }
  async execute(text) {
    const command = parseCommandLine(text);
    await this.transact(() => this.apply(command, text.trim()));
  }
  async importFile(text) {
    const commands = parseCommandFile(text);
    await this.transact(async () => {
      // File replay does not depend on transient UI selection.
      this.anchorId = null; this.selectedIds.clear();
      for (let index = 0; index < commands.length; index++) {
        checkCancelled(this.controller?.signal);
        const entry = commands[index];
        try {
          if (entry.command.type === 'song' && entry.command.position == null) {
            // Snapshot files append many songs. Build the run once, rather than
            // rebuilding the entire plan and every block for each line.
            const seen = new Set(this.ids);
            const appended = [];
            for (; index < commands.length; index++) {
              const candidate = commands[index];
              if (candidate.command.type !== 'song' || candidate.command.position != null) { index--; break; }
              const id = candidate.command.id;
              if (seen.has(id)) {
                if (this.duplicatePolicy === 'skip') continue;
                throw new Error(`文件第 ${candidate.line} 行：存在重复歌曲 ${id}`);
              }
              seen.add(id); appended.push(id);
            }
            this.ids = [...this.ids, ...appended];
            this.commands.push(...appended.map(id => `song ${id}`));
          } else await this.apply(entry.command, entry.text);
        } catch (error) { throw new Error(`文件第 ${entry.line} 行：${error.message}`); }
      }
    });
  }
  async removeSelected() {
    const indexes = this.selectedIndexes.reverse();
    if (!indexes.length) throw new Error('请先选择歌曲');
    await this.transact(async () => {
      for (const index of indexes) await this.apply(parseCommandLine(`remove ${index + 1}`), `remove ${index + 1}`);
    });
  }
  async moveSelected(target) {
    const selected = this.ids.filter(id => this.selectedIds.has(id));
    if (!selected.length) throw new Error('请先选择歌曲');
    if (!Number.isSafeInteger(target) || target < 0 || target > this.ids.length) throw new Error('目标位置超出范围');
    const anchor = target === 0 ? null : this.ids[target - 1];
    if (this.selectedIds.has(anchor)) throw new Error('目标歌曲不能是选中的歌曲');
    const remaining = this.ids.filter(id => !this.selectedIds.has(id));
    const at = anchor === null ? 0 : remaining.indexOf(anchor) + 1;
    const ids = [...remaining.slice(0, at), ...selected, ...remaining.slice(at)];
    await this.execute(`order ${ids.join(' ')}`);
  }
  async sortSelected(text) {
    if (!this.selectedIds.size) return this.execute(text);
    const command = parseCommandLine(text);
    if (command.type !== 'sort') throw new Error('请选择排序命令');
    await this.transact(async () => {
      const ids = this.ids.filter(id => this.selectedIds.has(id));
      const plan = createSongPlan(ids, this.items);
      const resolved = await this.resolveCommand(command, plan, { signal: this.controller?.signal, onProgress: this.onProgress });
      checkCancelled(this.controller?.signal);
      if (resolved.quality) this.quality = resolved.quality;
      const sorted = applyCommand(plan, resolved).songIds;
      let index = 0;
      this.ids = this.ids.map(id => this.selectedIds.has(id) ? sorted[index++] : id);
      this.commands.push(`order ${this.ids.join(' ')}`);
    });
  }
  async travel(from, to) {
    if (this.busy || !from.length) return;
    const current = this.snapshot();
    const target = from.at(-1);
    this.busy = true;
    try {
      this.restore(target); await this.validate(); await this.onSave(this.scriptText);
      from.pop(); to.push(current);
    } catch (error) { this.restore(current); this.error = error.message; throw error; }
    finally { this.busy = false; }
  }
  undo() { return this.travel(this.undoStack, this.redoStack); }
  redo() { return this.travel(this.redoStack, this.undoStack); }
  cancel() { this.controller?.abort(); }
  exportSnapshot() { return fileText(snapshotCommands(this.ids)); }
  exportReplay() { return fileText(this.commands); }
}
