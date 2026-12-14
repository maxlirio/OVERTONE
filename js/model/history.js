// Undo / redo by snapshot. Songs and sounds are small JSON, so a full copy per
// step is cheap and cannot get out of sync with the data.

export class History {
  constructor(limit = 200) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.last = null;
    this.lastTag = null;
    this.lastAt = 0;
  }

  reset(state) {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.last = JSON.stringify(state);
    this.lastTag = null;
  }

  // Call AFTER a change. Changes with the same tag made within a second of each
  // other (dragging a slider) collapse into one undo step.
  commit(state, tag = null) {
    const now = JSON.stringify(state);
    if (now === this.last) return false;
    const t = Date.now();
    const merge = tag && tag === this.lastTag && t - this.lastAt < 1000 && this.undoStack.length;
    if (!merge) {
      this.undoStack.push(this.last);
      if (this.undoStack.length > this.limit) this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.last = now;
    this.lastTag = tag;
    this.lastAt = t;
    return true;
  }

  undo() {
    if (!this.undoStack.length) return null;
    this.redoStack.push(this.last);
    this.last = this.undoStack.pop();
    this.lastTag = null;
    return JSON.parse(this.last);
  }

  redo() {
    if (!this.redoStack.length) return null;
    this.undoStack.push(this.last);
    this.last = this.redoStack.pop();
    this.lastTag = null;
    return JSON.parse(this.last);
  }
}
