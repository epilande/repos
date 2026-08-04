import { useEffect } from "react";
import { useInput } from "ink";
import { isInteractive } from "../lib/tty.js";

interface CommandLifecycleConfig {
  canCancel: boolean;
  isDone: boolean;
  onCancel: () => void;
  onComplete?: () => void;
}

export function useCommandLifecycle({
  canCancel,
  isDone,
  onCancel,
  onComplete,
}: CommandLifecycleConfig): void {
  useInput(
    (_, key) => {
      if (key.escape) {
        if (canCancel) {
          onCancel();
        } else if (isDone && onComplete) {
          onComplete();
        }
      } else if (key.delete && isDone && onComplete) {
        onComplete();
      }
    },
    { isActive: isInteractive() },
  );

  useEffect(() => {
    if (!onComplete && isDone) {
      const timer = setTimeout(() => process.exit(0), 100);
      return () => clearTimeout(timer);
    }
  }, [isDone, onComplete]);
}
