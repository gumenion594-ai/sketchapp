// Undo / redo: 100 steps per open document.

export interface Step {
  label: string;
  undo(): void;
  redo(): void;
}

export class History {
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  constructor(private limit = 100, private onChange: () => void = () => {}) {}

  push(step: Step) {
    this.undoStack.push(step);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.onChange();
  }

  /** Run a change now and record it. */
  run(step: Step) {
    step.redo();
    this.push(step);
  }

  undo(): string | null {
    const s = this.undoStack.pop();
    if (!s) return null;
    s.undo();
    this.redoStack.push(s);
    this.onChange();
    return s.label;
  }

  redo(): string | null {
    const s = this.redoStack.pop();
    if (!s) return null;
    s.redo();
    this.undoStack.push(s);
    this.onChange();
    return s.label;
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
}
